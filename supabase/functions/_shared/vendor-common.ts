import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { json, serviceClient } from "./bid-common.ts";

export const PORTAL_URL = (Deno.env.get("VENDOR_PORTAL_URL") || "http://localhost:8788").replace(/\/+$/, "");
export const STAFF_PORTAL_URL = (Deno.env.get("STAFF_PORTAL_URL") || "").replace(/\/+$/, "");

export const LOGIN_LINK_MINUTES = 60;
export const TEAM_INVITE_LINK_HOURS = 72;
export const SESSION_DAYS = 30;
export const INVITE_LINK_GRACE_DAYS = 14;

export type Lang = "en" | "es";
export const lang = (value: unknown): Lang => (value === "es" ? "es" : "en");

// deno-lint-ignore no-explicit-any
export type Row = any;

export function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return btoa(String.fromCharCode(...buf)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function normalizeEmail(value: unknown): string {
  return String(value || "").trim().toLowerCase();
}

export function clean(value: unknown, max = 300): string | null {
  const s = String(value ?? "").trim();
  return s ? s.slice(0, max) : null;
}

export function safeFileName(name: unknown): string {
  const base = String(name || "file.pdf").split(/[\\/]/).pop() || "file.pdf";
  return base.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(-120) || "file.pdf";
}

export function safeRedirect(value: unknown): string | null {
  const s = String(value || "").trim();
  if (!s) return null;
  if (!/^[a-z0-9-]+\.html(\?[a-zA-Z0-9=&_.%-]*)?$/.test(s)) return null;
  return s;
}

// One person (email) can be on several companies (2026-12-17): each
// vendor_users row is one membership. For signing in, pick the membership
// they most likely want: an active one with a company, the one they used
// last; then a pending application; then anything else.
export async function findVendorUserByEmail(admin: SupabaseClient, email: string): Promise<Row | null> {
  if (!email) return null;
  const { data, error } = await admin.from("vendor_users").select("*").eq("email", email);
  if (error) throw error;
  const rank = (u: Row) => (u.status === "active" && u.company_id ? 0 : u.status === "active" ? 1 : u.status === "pending" ? 2 : 3);
  const rows = (data || []).slice().sort((a: Row, b: Row) =>
    rank(a) - rank(b) || String(b.last_sign_in_at || "").localeCompare(String(a.last_sign_in_at || "")));
  return rows[0] || null;
}

// This person's row on one company (or null).
export async function findMembership(admin: SupabaseClient, email: string, companyId: number | string): Promise<Row | null> {
  if (!email || companyId == null) return null;
  const { data, error } = await admin.from("vendor_users").select("*").eq("email", email).eq("company_id", companyId).limit(1);
  if (error) throw error;
  return data?.[0] || null;
}

// Every company this person is on (active) plus companies they've applied
// for and are waiting on (pending), with each company's record.
export async function membershipsFor(admin: SupabaseClient, email: string): Promise<Row[]> {
  if (!email) return [];
  const { data, error } = await admin.from("vendor_users").select("*, Companies(*)")
    .eq("email", email).in("status", ["active", "pending"]).order("created_at", { ascending: true });
  if (error) throw error;
  return (data || []).map((u: Row) => {
    const c = Array.isArray(u.Companies) ? u.Companies[0] : u.Companies;
    const { Companies: _c, ...user } = u;
    return { user, company: u.company_id ? c || null : null };
  });
}

export async function createLoginLink(
  admin: SupabaseClient,
  vendorUserId: string,
  options: { redirectTo?: string | null; minutes?: number } = {},
): Promise<string> {
  const token = randomToken();
  const minutes = options.minutes ?? LOGIN_LINK_MINUTES;
  const { error } = await admin.from("vendor_login_tokens").insert({
    vendor_user_id: vendorUserId,
    token_hash: await sha256(token),
    redirect_to: options.redirectTo || null,
    expires_at: new Date(Date.now() + minutes * 60 * 1000).toISOString(),
  });
  if (error) throw error;
  return `${PORTAL_URL}/auth.html#t=${encodeURIComponent(token)}`;
}

export async function createSession(admin: SupabaseClient, vendorUserId: string, userAgent: string | null): Promise<string> {
  const token = randomToken();
  const { error } = await admin.from("vendor_sessions").insert({
    vendor_user_id: vendorUserId,
    token_hash: await sha256(token),
    expires_at: new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    user_agent: userAgent ? userAgent.slice(0, 300) : null,
  });
  if (error) throw error;
  await admin.from("vendor_users").update({ last_sign_in_at: new Date().toISOString() }).eq("id", vendorUserId);
  return token;
}

// Vendor Portal roles (2026-12-29). The account holder can do everything. A
// teammate has exactly one role and only gets that part of the portal; no
// role chosen yet = field (project files only).
export type Access = "holder" | "company" | "bidding" | "accounting" | "field";
export const MEMBER_ACCESS = ["company", "bidding", "accounting", "field"];
export function accessOf(user: Row): Access {
  if (user?.role === "holder") return "holder";
  return MEMBER_ACCESS.includes(user?.access) ? user.access : "field";
}

// Who gets an email about one area: the people with that role, else the
// account holder. "I am the contact for all" sends everything to the holder.
export function contactsFor(users: Row[], access: Access): Row[] {
  const holder = users.find((u) => u.role === "holder");
  if (holder?.contact_for_all) return [holder];
  const people = users.filter((u) => u.role !== "holder" && u.access === access);
  return people.length ? people : holder ? [holder] : [];
}

export interface VendorContext {
  admin: SupabaseClient;
  user: Row;
  company: Row | null;
  sessionId: string;
  readOnly: boolean;
  previewBy: string | null;
}

export const PREVIEW_MINUTES = 60;
export async function createPreviewSession(admin: SupabaseClient, vendorUserId: string, staffId: string, staffName: string): Promise<{ token: string; expires_at: string }> {
  const token = randomToken();
  const expires_at = new Date(Date.now() + PREVIEW_MINUTES * 60 * 1000).toISOString();
  const { error } = await admin.from("vendor_sessions").insert({
    vendor_user_id: vendorUserId,
    token_hash: await sha256(token),
    expires_at,
    user_agent: `Staff preview by ${staffName}`.slice(0, 300),
    read_only: true,
    preview_by_staff_id: staffId,
    preview_by_name: staffName,
  });
  if (error) throw error;
  return { token, expires_at };
}

export async function requireVendor(sessionToken: unknown): Promise<{ ctx: VendorContext; error?: undefined } | { error: Response; ctx?: undefined }> {
  const token = String(sessionToken || "");
  if (!token) return { error: json({ ok: false, error: "signed_out" }, 401) };
  const admin = serviceClient();
  const { data: session, error } = await admin
    .from("vendor_sessions")
    .select("id, vendor_user_id, expires_at, last_seen_at, read_only, preview_by_name, vendor_users(*, Companies(*))")
    .eq("token_hash", await sha256(token))
    .maybeSingle();
  if (error) throw error;
  if (!session || new Date(session.expires_at).getTime() < Date.now()) {
    if (session) await admin.from("vendor_sessions").delete().eq("id", session.id);
    return { error: json({ ok: false, error: "signed_out" }, 401) };
  }
  const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;
  const user = one(session.vendor_users);
  if (!user || (user.status !== "active" && user.status !== "pending")) {
    await admin.from("vendor_sessions").delete().eq("id", session.id);
    return { error: json({ ok: false, error: "signed_out" }, 401) };
  }
  const company = user.company_id ? one(user.Companies) || null : null;
  delete user.Companies;
  const readOnly = Boolean(session.read_only);
  if (!readOnly && Date.now() - new Date(session.last_seen_at).getTime() > 60 * 60 * 1000) {
    await admin.from("vendor_sessions").update({
      last_seen_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    }).eq("id", session.id);
  }
  return { ctx: { admin, user, company, sessionId: session.id, readOnly, previewBy: readOnly ? (session.preview_by_name || "Staff") : null } };
}

export async function staffWithPermission(admin: SupabaseClient, key: string): Promise<Row[]> {
  const [{ data: staff }, { data: groups }, { data: grants }] = await Promise.all([
    admin.from("staff_users").select("id, full_name, workgroup, active").neq("active", false),
    admin.from("workgroups").select("id, name"),
    admin.from("workgroup_permissions").select("workgroup_id, permission_key").eq("permission_key", key),
  ]);
  const allowedGroups = new Set<string>(["super admin"]);
  const grantIds = new Set((grants || []).map((g: Row) => String(g.workgroup_id)));
  (groups || []).forEach((g: Row) => { if (grantIds.has(String(g.id))) allowedGroups.add(String(g.name).trim().toLowerCase()); });
  return (staff || []).filter((s: Row) => (s.workgroup || []).some((w: string) => allowedGroups.has(String(w).trim().toLowerCase())));
}

export async function notifyStaff(
  admin: SupabaseClient,
  staffIds: string[],
  notification: { title: string; message: string; type: string; link_url?: string; link_label?: string },
): Promise<void> {
  if (!staffIds.length) return;
  const { error } = await admin.from("notifications").insert(staffIds.map((id) => ({ user_id: id, ...notification })));
  if (error) console.error("notifyStaff failed:", error.message);
}

export function maskTaxId(value: unknown): string | null {
  const raw = String(value || "").replace(/[^0-9A-Za-z]/g, "");
  if (!raw) return null;
  return `•••••${raw.slice(-4)}`;
}
