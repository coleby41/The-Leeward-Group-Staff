// One email per vendor per project (2026-12-31), listing every cost code they're
// invited to. Each code keeps its own bid_packages / bid_invites row.
import { isValidEmail, pause, sendEmail } from "./bid-common.ts";
import { type GroupEmailKind, type GroupScope, type GroupForEmail, renderGroupEmail } from "./bid-email.ts";
import { type Lang, type Row, normalizeEmail } from "./vendor-common.ts";

export interface InviteGroup { key: string; project_id: string; invites: Row[]; packages: Row[] }

export const siteOf = (p: Row): string | null =>
  p ? [p.site_address, [p.site_city, p.site_state].filter(Boolean).join(", "), p.site_zip].filter(Boolean).join(" ").trim() || null : null;

async function inChunks(ids: string[], run: (part: string[]) => PromiseLike<Row>): Promise<Row[]> {
  const out: Row[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await run(ids.slice(i, i + 100));
    if (error) throw error;
    out.push(...(data || []));
  }
  return out;
}

export function groupInvites(invites: Row[], packages: Map<string, Row>): InviteGroup[] {
  const map = new Map<string, InviteGroup>();
  for (const inv of invites) {
    const pkg = packages.get(inv.package_id);
    if (!pkg) continue;
    const key = [pkg.project_id, inv.company_id ?? `name:${inv.company_name}`, normalizeEmail(inv.contact_email)].join("|");
    if (!map.has(key)) map.set(key, { key, project_id: pkg.project_id, invites: [], packages: [] });
    const g = map.get(key)!;
    g.invites.push(inv);
    g.packages.push(pkg);
  }
  return [...map.values()];
}

export async function loadPackages(admin: Row, ids: string[]): Promise<Map<string, Row>> {
  const rows = await inChunks([...new Set(ids)], (part) => admin.from("bid_packages").select("*").in("id", part));
  return new Map(rows.map((p: Row) => [p.id, p]));
}

export interface GroupContext { projects: Map<string, Row>; langs: Map<string, Lang>; files: Map<string, string[]>; codes: Map<string, string> }

export async function loadGroupContext(admin: Row, groups: InviteGroup[]): Promise<GroupContext> {
  const pkgIds = [...new Set(groups.flatMap((g) => g.packages.map((p) => p.id)))];
  const codeIds = [...new Set(groups.flatMap((g) => g.packages.flatMap((p) => p.cost_codes || [])))] as string[];
  const emails = [...new Set(groups.map((g) => normalizeEmail(g.invites[0].contact_email)).filter(Boolean))];
  const [projects, users, links, codes] = await Promise.all([
    inChunks([...new Set(groups.map((g) => g.project_id))], (part) => admin.from("projects").select("id, name, site_address, site_city, site_state, site_zip").in("id", part)),
    inChunks(emails, (part) => admin.from("vendor_users").select("email, language").in("email", part)),
    inChunks(pkgIds, (part) => admin.from("bid_package_files").select("package_id, project_file_id").in("package_id", part)),
    inChunks(codeIds, (part) => admin.from("bid_cost_codes").select("code, description").in("code", part)),
  ]);
  const files = new Map<string, string[]>();
  links.forEach((l) => files.set(l.package_id, [...(files.get(l.package_id) || []), String(l.project_file_id)]));
  return {
    projects: new Map(projects.map((p) => [p.id, p])),
    langs: new Map(users.map((u) => [normalizeEmail(u.email), u.language === "es" ? "es" : "en"])),
    files,
    codes: new Map(codes.map((c) => [c.code, c.description])),
  };
}

export function scopesOf(pkg: Row, codes: Map<string, string>): string[] {
  const list: string[] = Array.isArray(pkg.cost_codes) ? pkg.cost_codes : [];
  return list.length > 1 ? list.map((c) => `${c} ${codes.get(c) || ""}`.trim()) : [pkg.name];
}

export function groupForEmail(g: InviteGroup, ctx: GroupContext): GroupForEmail {
  const byDue = [...g.packages].sort((a, b) => String(a.due_at).localeCompare(String(b.due_at)));
  const first = byDue[0], project = ctx.projects.get(g.project_id);
  const scopes: GroupScope[] = g.packages.flatMap((p) => scopesOf(p, ctx.codes).map((label) => ({ label, due_at: p.due_at })))
    .sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true }));
  const pick = (k: string) => byDue.find((p) => p[k])?.[k] || null;
  return {
    token: g.invites[0].token, company_name: g.invites[0].company_name, contact: g.invites[0].contact_name || null,
    project_name: project?.name || "Project", description: pick("project_description"), location: pick("location") || siteOf(project),
    scopes, due_at: first.due_at, walkthrough_at: pick("walkthrough_at"), walkthrough_location: pick("walkthrough_location"),
    questions_due_at: pick("questions_due_at"), leeward_name: first.contact_name || "The Leeward Group", leeward_email: first.contact_email || "", leeward_phone: first.contact_phone || null,
    files: new Set(g.packages.flatMap((p) => ctx.files.get(p.id) || [])).size,
  };
}

export interface GroupResult { group: InviteGroup; ok: boolean; error?: string }

// Sends one email per group and runs `after` for each, so a stopped run never re-sends what went out.
export async function sendGroups(admin: Row, list: { group: InviteGroup; kind: GroupEmailKind }[], after: (r: GroupResult) => Promise<void>): Promise<GroupResult[]> {
  const ctx = await loadGroupContext(admin, list.map((l) => l.group));
  const out: GroupResult[] = [];
  for (let i = 0; i < list.length; i++) {
    const { group, kind } = list[i];
    const to = String(group.invites[0].contact_email || "").trim();
    let r: GroupResult;
    if (!isValidEmail(to)) r = { group, ok: false, error: `"${to}" isn't a valid email address.` };
    else {
      if (i > 0) await pause();
      const info = groupForEmail(group, ctx);
      const mail = renderGroupEmail(kind, info, ctx.langs.get(normalizeEmail(to)) || "en");
      const sent = await sendEmail({ to, subject: mail.subject, html: mail.html, text: mail.text, replyTo: info.leeward_email || null });
      r = { group, ok: sent.ok, error: sent.error };
    }
    await after(r);
    out.push(r);
  }
  return out;
}
