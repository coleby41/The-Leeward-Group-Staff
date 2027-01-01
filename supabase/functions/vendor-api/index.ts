import { CORS_HEADERS, escapeHtml, formatMoney, json, sendEmail, serviceClient } from "../_shared/bid-common.ts";
import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";
import { renderAddedToCompanyEmail, renderStaffEmail, renderTeamInviteEmail } from "../_shared/bid-email.ts";
import { type InviteGroup, groupInvites, loadPackages, sendGroups, siteOf } from "../_shared/bid-group.ts";
import { paperworkState } from "../_shared/paperwork.ts";
import { COI_DATE_COLUMNS, describeDates, pickDates, readDates } from "../_shared/coi-lines.ts";
import { type ContractLayout, stampVendor } from "../_shared/contract-pdf.ts";
import { PO_ACTIONS, PO_WRITE_ACTIONS, pos as posList } from "./po.ts";
import {
  MEMBER_ACCESS, STAFF_PORTAL_URL, TEAM_INVITE_LINK_HOURS, type Row, type VendorContext, accessOf, clean, createLoginLink,
  findMembership, lang, maskTaxId, membershipsFor, normalizeEmail, notifyStaff, requireVendor, safeFileName,
  staffWithPermission,
} from "../_shared/vendor-common.ts";

const DOCS_BUCKET = "project-documents";
const BIDS_CATEGORY = "contracts_procurement";
const BIDS_SUBFOLDER = "bids";
const DOC_BUCKETS: Record<string, string> = { w9: "company-w9s", coi: "company-cois" };
const LINK_SECONDS = 60 * 10;

const fail = (error: string, status = 400, extra: Row = {}) => json({ ok: false, error, ...extra }, status);

function companyName(ctx: VendorContext): string {
  return ctx.company?.Name || "Your company";
}

function isHolder(ctx: VendorContext): boolean {
  return ctx.user.role === "holder";
}

// Roles (2026-12-29): the account holder passes everything.
function can(ctx: VendorContext, ...areas: string[]): boolean {
  const a = accessOf(ctx.user);
  return a === "holder" || areas.includes(a);
}

const SETUP_REMIND_DAYS = 14;
function setupDue(u: Row): boolean {
  if (u.role !== "holder" || u.status !== "active" || !u.company_id || u.setup_done_at) return false;
  return !u.setup_snoozed_at || Date.now() - new Date(u.setup_snoozed_at).getTime() > SETUP_REMIND_DAYS * 86400000;
}

function needsCompany(ctx: VendorContext): Response | null {
  return ctx.company ? null : fail("pending_approval", 403);
}

function must(res: { data: unknown; error: unknown }): Row[] {
  if (res.error) throw res.error;
  return (res.data as Row[]) || [];
}

const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

async function loadInvite(ctx: VendorContext, id: unknown): Promise<{ invite: Row; pkg: Row } | null> {
  if (!ctx.company || !/^[0-9a-f-]{36}$/i.test(String(id || ""))) return null;
  const { data: invite } = await ctx.admin.from("bid_invites").select("*")
    .eq("id", String(id)).eq("company_id", ctx.company.id).maybeSingle();
  if (!invite || invite.status === "pending" || invite.status === "failed") return null;
  const { data: pkg } = await ctx.admin.from("bid_packages").select("*").eq("id", invite.package_id).maybeSingle();
  if (!pkg) return null;
  return { invite, pkg };
}

async function packageLines(ctx: VendorContext, pkg: Row): Promise<Row[]> {
  const codes: string[] = Array.isArray(pkg.cost_codes) ? pkg.cost_codes : [];
  const areaIds: string[] = Array.isArray(pkg.area_ids) ? pkg.area_ids : [];
  if (!codes.length || !areaIds.length) return [];
  const [areasRes, codesRes] = await Promise.all([
    ctx.admin.from("bid_areas").select("id, kind, name, building_count, building_numbers, enabled, sort_order, created_at").in("id", areaIds),
    ctx.admin.from("bid_cost_codes").select("code, description, sort_order").in("code", codes),
  ]);
  if (areasRes.error) throw areasRes.error;
  if (codesRes.error) throw codesRes.error;
  const order: Row = { building: 0, site_work: 1, hardscape: 2, amenities: 3, general: 4 };
  const areas = (areasRes.data || []).filter((a: Row) => a.enabled !== false)
    .sort((a: Row, b: Row) => (order[a.kind] - order[b.kind]) || (a.sort_order - b.sort_order) || String(a.created_at).localeCompare(String(b.created_at)));
  const codeRows = (codesRes.data || []).sort((a: Row, b: Row) => a.sort_order - b.sort_order);
  const out: Row[] = [];
  for (const a of areas) {
    for (const c of codeRows) {
      out.push({
        area_id: a.id, area_name: a.name, site_wide: a.kind !== "building",
        building_count: a.kind === "building" ? a.building_count : 1,
        building_numbers: a.kind === "building" ? a.building_numbers || null : null,
        cost_code: c.code, description: c.description,
      });
    }
  }
  return out;
}

// A bid Leeward sent back can be fixed after the due date, until the work is given to someone.
function canFix(inv: Row, pkg: Row): boolean {
  return (canStillBid(pkg) || (pkg.status === "open" && Boolean(inv.sent_back_at))) && !inv.split_ask;
}
function canStillBid(pkg: Row): boolean {
  return pkg.status === "open" && new Date(pkg.due_at).getTime() > Date.now();
}

async function me(ctx: VendorContext) {
  const u = ctx.user;
  let holderName: string | null = null;
  if (ctx.company && !isHolder(ctx)) {
    const { data } = await ctx.admin.from("vendor_users").select("name, email").eq("company_id", ctx.company.id).eq("role", "holder").eq("status", "active").limit(1);
    holderName = data?.[0]?.name || data?.[0]?.email || null;
  }
  let application = null;
  if (u.application_id) {
    const { data } = await ctx.admin.from("vendor_applications")
      .select("status, legal_name, friendly_name, street, city, state, zip, contact_name, contact_title, contact_phone, contact_email, w9_path, created_at")
      .eq("id", u.application_id).maybeSingle();
    if (data) application = { ...data, w9_on_file: Boolean(data.w9_path), w9_path: undefined };
  }
  return json({
    ok: true,
    user: { id: u.id, name: u.name, email: u.email, title: u.title, phone: u.phone, role: u.role, status: u.status, language: u.language, access: accessOf(u), notes_seen_at: u.notes_seen_at || null, contact_for_all: Boolean(u.contact_for_all) },
    holder_name: holderName,
    setup_due: setupDue(u),
    company: ctx.company ? { id: ctx.company.id, name: ctx.company.Name, friendly_name: ctx.company.FriendlyName || null } : null,
    application,
    preview: ctx.readOnly ? { by: ctx.previewBy } : null,
    // Every company this person is on (2026-12-17): drives My Dashboard and the
    // company header. Pending = an application still waiting on Leeward.
    memberships: await (async () => {
      const list = await membershipsFor(ctx.admin, normalizeEmail(u.email));
      // Pending ones (2026-12-17): name and date from their application, so
      // "waiting for approval" can show what they applied for and when.
      const appIds = list.filter(({ user: m, company: c }) => !c && m.application_id).map(({ user: m }) => m.application_id);
      const apps = new Map<string, Row>();
      if (appIds.length) {
        const { data } = await ctx.admin.from("vendor_applications").select("id, legal_name, friendly_name, created_at").in("id", appIds);
        (data || []).forEach((a: Row) => apps.set(a.id, a));
      }
      return list.map(({ user: m, company: c }) => {
        const app: Row = m.application_id ? apps.get(m.application_id) : null;
        return {
          id: m.id, company_id: c?.id ?? null,
          name: c ? (c.FriendlyName || c.Name) : app ? (app.friendly_name || app.legal_name) : null,
          role: m.role, access: accessOf(m), status: m.status, current: m.id === u.id,
          applied_at: !c ? (app?.created_at || m.created_at) : null,
        };
      });
    })(),
  });
}

async function setLanguage(ctx: VendorContext, body: Row) {
  const language = lang(body.language);
  await ctx.admin.from("vendor_users").update({ language }).eq("id", ctx.user.id);
  return json({ ok: true, language });
}

async function updateMe(ctx: VendorContext, body: Row) {
  const name = clean(body.name, 120);
  if (!name) return fail("missing_fields", 400, { fields: ["name"] });
  const patch = { name, title: clean(body.title, 120), phone: clean(body.phone, 40) };
  await ctx.admin.from("vendor_users").update(patch).eq("id", ctx.user.id);
  if (ctx.user.contact_id != null) {
    await ctx.admin.from("Contacts").update({ Name: patch.name, Title: patch.title, MobilePhone: patch.phone }).eq("id", ctx.user.contact_id);
  }
  return json({ ok: true });
}

async function invites(ctx: VendorContext) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const rows = must(await ctx.admin.from("bid_invites")
    .select("id, status, bid_amount, decline_reason, sent_at, viewed_at, responded_at, package_id, coi_requested_at, coi_received_at, sent_back_at, bid_packages!package_id(id, name, due_at, walkthrough_at, status, project_id, projects!project_id(id, name))")
    .eq("company_id", ctx.company!.id)
    .not("status", "in", "(pending,failed)")
    .order("sent_at", { ascending: false }));
  const asked = new Set<string>();
  for (let i = 0; i < rows.length; i += 100) {
    const { data } = await ctx.admin.from("bid_split_asks").select("invite_id").in("invite_id", rows.slice(i, i + 100).map((r: Row) => r.id)).eq("status", "asked");
    (data || []).forEach((a: Row) => asked.add(a.invite_id));
  }
  return json({
    ok: true,
    invites: rows.map((r: Row) => {
      const pkg: Row = one(r.bid_packages) || {};
      const project: Row = one(pkg.projects) || {};
      return {
        id: r.id, status: r.status, bid_amount: r.bid_amount, decline_reason: r.decline_reason, sent_at: r.sent_at,
        package_name: pkg.name, due_at: pkg.due_at, walkthrough_at: pkg.walkthrough_at, package_status: pkg.status,
        project_name: project.name || "", project_id: pkg.project_id,
        open: pkg.status === "open" && (new Date(pkg.due_at).getTime() > Date.now() || Boolean(r.sent_back_at) || asked.has(r.id)),
        needs: pkg.status === "open" && asked.has(r.id) ? "price" : pkg.status === "open" && r.sent_back_at && r.status === "bid_received" ? "fix" : null,
        coi_needed: r.status === "awarded" && Boolean(r.coi_requested_at) && !r.coi_received_at,
      };
    }),
  });
}

async function invite(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const loaded = await loadInvite(ctx, body.id);
  if (!loaded) return fail("not_found", 404);
  const { invite: inv, pkg } = loaded;

  if (!inv.viewed_at && !ctx.readOnly) {
    const patch: Row = { viewed_at: new Date().toISOString() };
    if (inv.status === "sent") patch.status = "viewed";
    await ctx.admin.from("bid_invites").update(patch).eq("id", inv.id);
    Object.assign(inv, patch);
  }

  const [{ data: project }, { data: fileRows }] = await Promise.all([
    ctx.admin.from("projects").select("name, project_code, site_address, site_city, site_state, site_zip").eq("id", pkg.project_id).maybeSingle(),
    ctx.admin.from("bid_package_files").select("project_file_id, sort_order, project_files(id, file_name)").eq("package_id", pkg.id).order("sort_order"),
  ]);
  let proposal = null;
  if (inv.proposal_file_id) {
    const { data } = await ctx.admin.from("project_files").select("id, file_name").eq("id", inv.proposal_file_id).maybeSingle();
    proposal = data || null;
  }
  const site = project ? [project.site_address, [project.site_city, project.site_state].filter(Boolean).join(", "), project.site_zip].filter(Boolean).join(" ") : "";
  const lines = await packageLines(ctx, pkg);
  let myPrices: Row[] = [];
  if (lines.length) {
    const { data, error } = await ctx.admin.from("bid_invite_prices").select("area_id, cost_code, amount").eq("invite_id", inv.id);
    if (error) throw error;
    myPrices = data || [];
  }

  return json({
    ok: true,
    invite: {
      id: inv.id, status: inv.status, bid_amount: inv.bid_amount, bid_notes: inv.bid_notes,
      decline_reason: inv.decline_reason, decline_note: inv.decline_note, responded_at: inv.responded_at,
      bid_source: inv.bid_source, proposal,
      coi: inv.status === "awarded" && inv.coi_requested_at
        ? { requested_at: inv.coi_requested_at, received_at: inv.coi_received_at || null }
        : null,
    },
    company_coi: { expires_on: ctx.company!.COIExpiresOn || null, on_file: Boolean(ctx.company!.COIFilePath), exempt: Boolean(ctx.company!.COIExempt) },
    package: {
      name: pkg.name, scope: pkg.scope, location: pkg.location || site || null, due_at: pkg.due_at,
      walkthrough_at: pkg.walkthrough_at, walkthrough_location: pkg.walkthrough_location,
      questions_due_at: pkg.questions_due_at, contact_name: pkg.contact_name, contact_email: pkg.contact_email,
      contact_phone: pkg.contact_phone, status: pkg.status, can_bid: canStillBid(pkg) && !["awarded", "not_selected"].includes(inv.status),
    },
    project: { id: pkg.project_id, name: project?.name || "", code: project?.project_code || "" },
    lines: lines.map((l: Row) => {
      const mine = myPrices.find((p: Row) => p.area_id === l.area_id && p.cost_code === l.cost_code);
      return { ...l, amount: mine ? Number(mine.amount) : null };
    }),
    files: (fileRows || []).map((r: Row) => {
      const f = Array.isArray(r.project_files) ? r.project_files[0] : r.project_files;
      return f ? { id: f.id, name: f.file_name } : null;
    }).filter(Boolean),
  });
}

async function fileUrl(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const loaded = await loadInvite(ctx, body.invite_id);
  if (!loaded) return fail("not_found", 404);
  const fileId = String(body.file_id || "");
  let allowed = loaded.invite.proposal_file_id === fileId;
  // Plans open once they say Yes to the scope (2026-12-31).
  if (!allowed && !["bidding", "bid_received", "awarded", "not_selected"].includes(loaded.invite.status)) return fail("answer_first", 403);
  if (!allowed) {
    const { data } = await ctx.admin.from("bid_package_files").select("id").eq("package_id", loaded.pkg.id).eq("project_file_id", fileId).maybeSingle();
    allowed = Boolean(data);
  }
  if (!allowed) return fail("not_found", 404);
  const { data: file } = await ctx.admin.from("project_files").select("bucket, storage_path, file_name").eq("id", fileId).maybeSingle();
  if (!file) return fail("not_found", 404);
  const { data, error } = await ctx.admin.storage.from(file.bucket || DOCS_BUCKET).createSignedUrl(file.storage_path, LINK_SECONDS, { download: body.download ? file.file_name : undefined });
  if (error || !data) throw error || new Error("no url");
  return json({ ok: true, url: data.signedUrl, name: file.file_name });
}

const DECLINE_REASONS = new Set(["schedule_full", "outside_scope", "too_far", "other"]);

async function respond(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const loaded = await loadInvite(ctx, body.id);
  if (!loaded) return fail("not_found", 404);
  const { invite: inv, pkg } = loaded;
  if (!canStillBid(pkg) || ["awarded", "not_selected"].includes(inv.status)) return fail("closed", 409);

  const now = new Date().toISOString();
  if (body.choice === "bidding") {
    if (inv.status !== "bid_received") {
      await ctx.admin.from("bid_invites").update({ status: "bidding", responded_at: now, decline_reason: null, decline_note: null }).eq("id", inv.id);
    }
    return json({ ok: true });
  }
  if (body.choice === "not_bidding") {
    const reason = DECLINE_REASONS.has(String(body.reason)) ? String(body.reason) : "other";
    await ctx.admin.from("bid_invites").update({
      status: "not_bidding", responded_at: now, decline_reason: reason, decline_note: clean(body.note, 1000),
      bid_amount: null, bid_notes: null, bid_received_on: null, bid_source: null, proposal_file_id: null,
    }).eq("id", inv.id);
    await ctx.admin.from("bid_invite_prices").delete().eq("invite_id", inv.id);
    return json({ ok: true });
  }
  return fail("bad_choice");
}

function bidsPrefix(projectId: string): string {
  return `${projectId}/${BIDS_CATEGORY}/${BIDS_SUBFOLDER}/`;
}

async function bidUploadUrl(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const loaded = await loadInvite(ctx, body.id);
  if (!loaded) return fail("not_found", 404);
  if (!canFix(loaded.invite, loaded.pkg)) return fail("closed", 409);
  const name = safeFileName(body.file_name);
  if (!/\.pdf$/i.test(name)) return fail("pdf_only");
  const path = `${bidsPrefix(loaded.pkg.project_id)}${Date.now()}-vendor-${loaded.invite.id.slice(0, 8)}-${name}`;
  const { data, error } = await ctx.admin.storage.from(DOCS_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw error || new Error("no upload url");
  return json({ ok: true, bucket: DOCS_BUCKET, path, token: data.token, signed_url: data.signedUrl });
}

async function fileExists(ctx: VendorContext, bucket: string, path: string): Promise<boolean> {
  const folder = path.split("/").slice(0, -1).join("/");
  const name = path.split("/").pop();
  const { data } = await ctx.admin.storage.from(bucket).list(folder, { search: name });
  return (data || []).some((o: Row) => o.name === name);
}

async function submitBid(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const loaded = await loadInvite(ctx, body.id);
  if (!loaded) return fail("not_found", 404);
  const { invite: inv, pkg } = loaded;
  if (!canStillBid(pkg) || ["awarded", "not_selected"].includes(inv.status)) return fail("closed", 409);

  const lines = await packageLines(ctx, pkg);
  let amount: number;
  let priceRows: Row[] = [];
  if (lines.length) {
    const given: Row[] = Array.isArray(body.prices) ? body.prices : [];
    for (const g of given) {
      const line = lines.find((l: Row) => l.area_id === String(g.area_id) && l.cost_code === String(g.cost_code));
      if (!line) return fail("bad_line", 400);
      const raw = String(g.amount ?? "").replace(/[$,\s]/g, "");
      if (raw === "") continue;
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0 || value > 999999999999) return fail("bad_amount", 400, { fields: [`${line.area_id}|${line.cost_code}`] });
      priceRows.push({ invite_id: inv.id, area_id: line.area_id, cost_code: line.cost_code, amount: Math.round(value * 100) / 100, _count: line.building_count });
    }
    if (!priceRows.length || !priceRows.some((r: Row) => r.amount > 0)) return fail("bad_amount", 400, { fields: ["prices"] });
    amount = priceRows.reduce((s: number, r: Row) => s + r.amount * r._count, 0);
    priceRows = priceRows.map(({ _count, ...r }: Row) => r);
  } else {
    amount = Number(String(body.amount ?? "").replace(/[$,\s]/g, ""));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 999999999999) return fail("bad_amount", 400, { fields: ["amount"] });
  }
  const path = String(body.path || "");
  const marker = `-vendor-${inv.id.slice(0, 8)}-`;
  if (!path.startsWith(bidsPrefix(pkg.project_id)) || !path.includes(marker) || path.includes("..")) return fail("missing_file", 400, { fields: ["file"] });
  if (!(await fileExists(ctx, DOCS_BUCKET, path))) return fail("missing_file", 400, { fields: ["file"] });

  const { data: project } = await ctx.admin.from("projects").select("name").eq("id", pkg.project_id).maybeSingle();
  const original = safeFileName(body.file_name || path.split("/").pop());
  const fileName = `${companyName(ctx)} - Bid - ${pkg.name} - ${original}`.replace(/[\\/]/g, "-").slice(0, 200);
  const { data: fileRow, error: fileError } = await ctx.admin.from("project_files").insert({
    project_id: pkg.project_id, category: BIDS_CATEGORY, subfolder: BIDS_SUBFOLDER, sub_subfolder: null,
    bucket: DOCS_BUCKET, storage_path: path, file_name: fileName, source: "bid",
    uploaded_by_name: `${ctx.user.name || ctx.user.email} (${companyName(ctx)}, Vendor Portal)`,
  }).select("id").single();
  if (fileError) throw fileError;

  const now = new Date();
  const { error } = await ctx.admin.from("bid_invites").update({
    status: "bid_received",
    bid_amount: Math.round(amount * 100) / 100,
    bid_notes: clean(body.notes, 2000),
    bid_received_on: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now),
    bid_source: "portal",
    proposal_file_id: fileRow.id,
    submitted_by_vendor_user: ctx.user.id,
    responded_at: now.toISOString(),
    decline_reason: null, decline_note: null, sent_back_at: null,
  }).eq("id", inv.id);
  if (error) throw error;

  if (lines.length) {
    const del = await ctx.admin.from("bid_invite_prices").delete().eq("invite_id", inv.id);
    if (del.error) throw del.error;
    const ins = await ctx.admin.from("bid_invite_prices").insert(priceRows);
    if (ins.error) throw ins.error;
  }

  const amountText = formatMoney(amount);
  const projectName = project?.name || "a project";
  const staffLink = `${STAFF_PORTAL_URL}/pages/project-bids.html?id=${pkg.project_id}`;
  if (pkg.created_by) {
    await notifyStaff(ctx.admin, [pkg.created_by], {
      title: "Bid submitted",
      message: `${companyName(ctx)} submitted a bid of ${amountText} for ${pkg.name} on ${projectName}.`,
      type: "bid_submitted", link_url: staffLink, link_label: "View bids",
    });
  }
  if (pkg.contact_email) {
    const notes = clean(body.notes, 2000);
    const mail = renderStaffEmail({
      subject: `Bid submitted – ${companyName(ctx)} – ${projectName} – ${pkg.name}`,
      title: "Bid submitted",
      sub: `${projectName} · ${pkg.name}`,
      paragraphs: [`<b>${escapeHtml(companyName(ctx))}</b> submitted a bid for <b>${escapeHtml(pkg.name)}</b> on <b>${escapeHtml(projectName)}</b> through the Vendor Portal.`],
      rows: [
        { label: "Bid amount", value: amountText },
        { label: "Submitted by", value: `${ctx.user.name || ""} <${ctx.user.email}>`.trim() },
        ...(notes ? [{ label: "Notes", value: notes }] : []),
        { label: "Proposal", value: "Project Files › Contracts & Procurement › Bids" },
      ],
      link: STAFF_PORTAL_URL ? staffLink : null,
      buttonLabel: "View Bids",
      footer: "Sent from the Leeward Group Vendor Portal to the bid package contact.",
    });
    const sent = await sendEmail({ to: pkg.contact_email, subject: mail.subject, html: mail.html, text: mail.text });
    if (!sent.ok) console.error("vendor-api: bid notification email failed:", sent.error);
  }

  return json({ ok: true });
}

// ---------- every scope on a project, on one page (2026-12-31) ----------
const SAID_YES = ["bidding", "bid_received"];
const DECIDED = ["awarded", "not_selected"];
const LIVE_ASK = ["asked", "works", "new_price"];

async function loadInviteGroup(ctx: VendorContext, id: unknown): Promise<{ anchor: Row; project_id: string; scopes: { invite: Row; pkg: Row }[] } | null> {
  const loaded = await loadInvite(ctx, id);
  if (!loaded) return null;
  const pkgs = must(await ctx.admin.from("bid_packages").select("*").eq("project_id", loaded.pkg.project_id).neq("status", "draft"));
  const byId = new Map<string, Row>(pkgs.map((p: Row) => [p.id, p]));
  const ids = [...byId.keys()], invites: Row[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    invites.push(...must(await ctx.admin.from("bid_invites").select("*").eq("company_id", ctx.company!.id).in("package_id", ids.slice(i, i + 100))));
  }
  // Leeward asked if their price still works for part of the job (only after picking a split).
  const mineIds = invites.map((i) => i.id);
  for (let i = 0; i < mineIds.length; i += 100) {
    const { data } = await ctx.admin.from("bid_split_asks").select("id, invite_id, lines, new_lines, status").in("invite_id", mineIds.slice(i, i + 100)).in("status", LIVE_ASK);
    (data || []).forEach((a: Row) => { const inv = invites.find((x) => x.id === a.invite_id); if (inv) inv.split_ask = a; });
  }
  const scopes = invites.filter((i) => i.status !== "pending" && i.status !== "failed").map((invite) => ({ invite, pkg: byId.get(invite.package_id) }))
    .sort((a, b) => String(a.pkg.name).localeCompare(String(b.pkg.name), "en", { numeric: true }));
  return { anchor: loaded.invite, project_id: loaded.pkg.project_id, scopes };
}

async function inviteGroup(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const g = await loadInviteGroup(ctx, body.id);
  if (!g) return fail("not_found", 404);

  if (!ctx.readOnly) {
    const now = new Date().toISOString();
    for (const { invite: inv } of g.scopes) {
      if (inv.viewed_at) continue;
      const patch: Row = { viewed_at: now, ...(inv.status === "sent" ? { status: "viewed" } : {}) };
      await ctx.admin.from("bid_invites").update(patch).eq("id", inv.id).eq("status", inv.status);
      Object.assign(inv, patch);
    }
  }

  const ids = g.scopes.map((s) => s.invite.id), pkgIds = g.scopes.map((s) => s.pkg.id);
  const [{ data: project }, prices, links] = await Promise.all([
    ctx.admin.from("projects").select("name, project_code, site_address, site_city, site_state, site_zip").eq("id", g.project_id).maybeSingle(),
    ctx.admin.from("bid_invite_prices").select("invite_id, area_id, cost_code, amount").in("invite_id", ids).then(must),
    ctx.admin.from("bid_package_files").select("package_id, project_file_id, sort_order").in("package_id", pkgIds).order("sort_order").then(must),
  ]);
  const wanted = [...new Set([...links.map((l) => l.project_file_id), ...g.scopes.map((s) => s.invite.proposal_file_id)].filter(Boolean))];
  const names = new Map<string, string>();
  for (let i = 0; i < wanted.length; i += 100) {
    must(await ctx.admin.from("project_files").select("id, file_name").in("id", wanted.slice(i, i + 100))).forEach((f) => names.set(String(f.id), f.file_name));
  }

  const seen = new Set<string>(), files: Row[] = [];
  const scopes: Row[] = [];
  for (const { invite: inv, pkg } of g.scopes) {
    const lines = (await packageLines(ctx, pkg)).map((l: Row) => {
      const mine = prices.find((x) => x.invite_id === inv.id && x.area_id === l.area_id && x.cost_code === l.cost_code);
      return { ...l, amount: mine ? Number(mine.amount) : null };
    });
    if (SAID_YES.includes(inv.status) || DECIDED.includes(inv.status)) {
      for (const l of links) {
        const fid = String(l.project_file_id);
        if (l.package_id !== pkg.id || seen.has(fid) || !names.has(fid)) continue;
        seen.add(fid);
        files.push({ id: fid, name: names.get(fid), invite_id: inv.id });
      }
    }
    scopes.push({
      id: inv.id, name: pkg.name, scope: pkg.scope || null, status: inv.status, bid_amount: inv.bid_amount, bid_notes: inv.bid_notes, bid_source: inv.bid_source,
      responded_at: inv.responded_at, due_at: pkg.due_at, can_bid: canFix(inv, pkg) && !DECIDED.includes(inv.status), lines,
      sent_back: inv.sent_back_at && inv.status === "bid_received" ? { at: inv.sent_back_at, note: inv.sent_back_note } : null,
      ask: inv.split_ask ? { id: inv.split_ask.id, status: inv.split_ask.status, lines: askLines(inv.split_ask, lines) } : null,
      proposal: inv.proposal_file_id && names.has(String(inv.proposal_file_id)) ? { id: inv.proposal_file_id, file_name: names.get(String(inv.proposal_file_id)) } : null,
      coi: inv.status === "awarded" && inv.coi_requested_at ? { requested_at: inv.coi_requested_at, received_at: inv.coi_received_at || null } : null,
    });
  }

  const byDue = g.scopes.map((s) => s.pkg).sort((a, b) => String(a.due_at).localeCompare(String(b.due_at)));
  const live = byDue.filter(canStillBid), from = live.length ? live : byDue;
  const pick = (k: string) => from.find((p) => p[k])?.[k] || byDue.find((p) => p[k])?.[k] || null;
  return json({
    ok: true, id: g.anchor.id,
    project: { id: g.project_id, name: project?.name || "", code: project?.project_code || "", description: pick("project_description"), location: pick("location") || siteOf(project) },
    due_at: from[0].due_at, walkthrough_at: pick("walkthrough_at"), walkthrough_location: pick("walkthrough_location"), questions_due_at: pick("questions_due_at"),
    contact: { name: pick("contact_name"), email: pick("contact_email"), phone: pick("contact_phone") },
    scopes, files, files_waiting: new Set(links.map((l) => String(l.project_file_id))).size - files.length,
  });
}

// Said No to everything still open: one thank-you email, once.
async function thankIfAllNo(ctx: VendorContext, id: unknown): Promise<boolean> {
  const g = await loadInviteGroup(ctx, id);
  if (!g) return false;
  const open = g.scopes.filter((s) => canStillBid(s.pkg) && !DECIDED.includes(s.invite.status));
  if (!open.length || open.some((s) => s.invite.status !== "not_bidding")) return false;
  const { data: claimed, error } = await ctx.admin.from("bid_invites").update({ thanked_at: new Date().toISOString() })
    .in("id", open.map((s) => s.invite.id)).is("thanked_at", null).select("id");
  if (error) { console.error("vendor-api: thank-you not recorded, so not sent:", error.message); return false; }
  if (!claimed?.length) return false;
  const packages = await loadPackages(ctx.admin, open.map((s) => s.pkg.id));
  // To whoever answered, all scopes in one email.
  const mine = open.map((s) => ({ ...s.invite, contact_email: ctx.user.email, contact_name: ctx.user.name || s.invite.contact_name }));
  const groups: InviteGroup[] = groupInvites(mine, packages);
  const [r] = await sendGroups(ctx.admin, groups.map((group) => ({ group, kind: "thanks" as const })), async () => {});
  if (r?.ok) return true;
  console.error("vendor-api: thank-you email failed:", r?.error);
  await ctx.admin.from("bid_invites").update({ thanked_at: null }).in("id", claimed.map((c: Row) => c.id));
  return false;
}

async function respondGroup(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const g = await loadInviteGroup(ctx, body.id);
  if (!g) return fail("not_found", 404);
  const answers: Row[] = Array.isArray(body.answers) ? body.answers.slice(0, 200) : [];
  if (!answers.length) return fail("bad_choice");
  const work: { invite: Row; choice: string }[] = [];
  for (const a of answers) {
    const s = g.scopes.find((x) => x.invite.id === String(a.invite_id));
    if (!s) return fail("not_found", 404);
    if (a.choice !== "bidding" && a.choice !== "not_bidding") return fail("bad_choice");
    if (!canFix(s.invite, s.pkg) || DECIDED.includes(s.invite.status)) return fail("closed", 409);
    work.push({ invite: s.invite, choice: a.choice });
  }
  const now = new Date().toISOString();
  for (const { invite: inv, choice } of work) {
    if (choice === "bidding") {
      if (SAID_YES.includes(inv.status)) continue;
      const { error } = await ctx.admin.from("bid_invites").update({ status: "bidding", responded_at: now, decline_reason: null, decline_note: null }).eq("id", inv.id);
      if (error) throw error;
    } else if (inv.status !== "not_bidding") {
      const { error } = await ctx.admin.from("bid_invites").update({
        status: "not_bidding", responded_at: now, decline_reason: null, decline_note: null,
        bid_amount: null, bid_notes: null, bid_received_on: null, bid_source: null, proposal_file_id: null, sent_back_at: null,
      }).eq("id", inv.id);
      if (error) throw error;
      const del = await ctx.admin.from("bid_invite_prices").delete().eq("invite_id", inv.id);
      if (del.error) throw del.error;
    }
  }
  const thanked = work.some((w) => w.choice === "not_bidding") ? await thankIfAllNo(ctx, body.id) : false;
  return json({ ok: true, thanked });
}

// One proposal, and a price for every scope they said Yes to.
async function submitBids(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const g = await loadInviteGroup(ctx, body.id);
  if (!g) return fail("not_found", 404);
  const given: Row[] = Array.isArray(body.bids) ? body.bids.slice(0, 200) : [];
  if (!given.length || new Set(given.map((b) => String(b.invite_id))).size !== given.length) return fail("bad_amount", 400, { fields: ["prices"] });
  if (body.itemized !== true) return fail("not_itemized", 400, { fields: ["itemized"] });
  const yes = g.scopes.filter((s) => canFix(s.invite, s.pkg) && SAID_YES.includes(s.invite.status));
  if (yes.some((s) => !given.some((b) => String(b.invite_id) === s.invite.id))) return fail("missing_scope", 400);

  // Check everything before saving anything.
  const bids: { invite: Row; pkg: Row; amount: number; prices: Row[] }[] = [];
  for (const b of given) {
    const s = g.scopes.find((x) => x.invite.id === String(b.invite_id));
    if (!s) return fail("not_found", 404);
    if (!canFix(s.invite, s.pkg) || DECIDED.includes(s.invite.status)) return fail("closed", 409);
    if (!SAID_YES.includes(s.invite.status)) return fail("answer_first", 409);
    const money = (v: unknown) => {
      const raw = String(v ?? "").replace(/[$,\s]/g, "");
      if (raw === "") return null;
      const n = /^\d+(\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN;
      return Number.isFinite(n) && n <= 999999999999 ? n : NaN;
    };
    const lines = await packageLines(ctx, s.pkg);
    let amount = 0;
    const prices: Row[] = [];
    if (lines.length) {
      const list: Row[] = Array.isArray(b.prices) ? b.prices : [];
      const used = new Set<string>();
      for (const x of list) {
        const line = lines.find((l: Row) => l.area_id === String(x.area_id) && l.cost_code === String(x.cost_code));
        const key = `${x.area_id}|${x.cost_code}`;
        if (!line || used.has(key)) return fail("bad_line", 400);
        used.add(key);
        const n = money(x.amount);
        if (n === null) continue;
        if (Number.isNaN(n)) return fail("bad_price", 400, { fields: [`${s.invite.id}|${key}`] });
        prices.push({ invite_id: s.invite.id, area_id: line.area_id, cost_code: line.cost_code, amount: n });
        amount += Math.round(n * 100) * line.building_count;
      }
      amount = amount / 100;
    } else {
      amount = money(b.amount) ?? 0;
    }
    if (!(amount > 0)) return fail("scope_price", 400, { fields: [s.invite.id], scope: s.pkg.name });
    bids.push({ invite: s.invite, pkg: s.pkg, amount, prices });
  }
  const path = String(body.path || "");
  if (!path.startsWith(bidsPrefix(g.project_id)) || path.includes("..") || !g.scopes.some((s) => path.includes(`-vendor-${s.invite.id.slice(0, 8)}-`))) return fail("missing_file", 400, { fields: ["file"] });
  if (!(await fileExists(ctx, DOCS_BUCKET, path))) return fail("missing_file", 400, { fields: ["file"] });

  const { data: project } = await ctx.admin.from("projects").select("name").eq("id", g.project_id).maybeSingle();
  const projectName = project?.name || "a project";
  const label = bids.length === 1 ? bids[0].pkg.name : `${bids.length} cost codes`;
  const { data: fileRow, error: fileError } = await ctx.admin.from("project_files").insert({
    project_id: g.project_id, category: BIDS_CATEGORY, subfolder: BIDS_SUBFOLDER, sub_subfolder: null,
    bucket: DOCS_BUCKET, storage_path: path, source: "bid",
    file_name: `${companyName(ctx)} - Bid - ${label} - ${safeFileName(body.file_name || path.split("/").pop())}`.replace(/[\\/]/g, "-").slice(0, 200),
    uploaded_by_name: `${ctx.user.name || ctx.user.email} (${companyName(ctx)}, Vendor Portal)`,
  }).select("id").single();
  if (fileError) throw fileError;

  const now = new Date(), notes = clean(body.notes, 2000);
  for (const b of bids) {
    const del = await ctx.admin.from("bid_invite_prices").delete().eq("invite_id", b.invite.id);
    if (del.error) throw del.error;
    if (b.prices.length) { const ins = await ctx.admin.from("bid_invite_prices").insert(b.prices); if (ins.error) throw ins.error; }
    const { error } = await ctx.admin.from("bid_invites").update({
      status: "bid_received", bid_amount: b.amount, bid_notes: notes,
      bid_received_on: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now),
      bid_source: "portal", proposal_file_id: fileRow.id, submitted_by_vendor_user: ctx.user.id,
      responded_at: now.toISOString(), decline_reason: null, decline_note: null, sent_back_at: null,
    }).eq("id", b.invite.id);
    if (error) throw error;
  }

  // The bids are saved. A failed notice shouldn't tell the vendor otherwise.
  try {
    const total = formatMoney(bids.reduce((t, b) => t + b.amount, 0));
    const staffLink = `${STAFF_PORTAL_URL}/pages/project-bids.html?id=${g.project_id}`;
    const makers = [...new Set(bids.map((b) => b.pkg.created_by).filter(Boolean))] as string[];
    if (makers.length) {
      await notifyStaff(ctx.admin, makers, {
        title: "Bid submitted", message: `${companyName(ctx)} submitted ${bids.length === 1 ? `a bid of ${total} for ${label}` : `bids on ${label}, ${total} total,`} on ${projectName}.`,
        type: "bid_submitted", link_url: staffLink, link_label: "View bids",
      });
    }
    for (const to of [...new Set(bids.map((b) => b.pkg.contact_email).filter(Boolean))] as string[]) {
      const mail = renderStaffEmail({
        subject: `Bid submitted – ${companyName(ctx)} – ${projectName}`, title: "Bid submitted", sub: `${projectName} · ${label}`,
        paragraphs: [`<b>${escapeHtml(companyName(ctx))}</b> submitted ${bids.length === 1 ? "a bid" : `bids on ${bids.length} cost codes`} for <b>${escapeHtml(projectName)}</b> through the Vendor Portal.`],
        rows: [
          ...bids.map((b) => ({ label: b.pkg.name, value: formatMoney(b.amount) })),
          ...(bids.length > 1 ? [{ label: "Total", value: total }] : []),
          { label: "Submitted by", value: `${ctx.user.name || ""} <${ctx.user.email}>`.trim() },
          ...(notes ? [{ label: "Notes", value: notes }] : []),
          { label: "Proposal", value: "Project Files › Contracts & Procurement › Bids" },
        ],
        link: STAFF_PORTAL_URL ? staffLink : null, buttonLabel: "View Bids", footer: "Sent from the Leeward Group Vendor Portal to the bid package contact.",
      });
      const sent = await sendEmail({ to, subject: mail.subject, html: mail.html, text: mail.text });
      if (!sent.ok) console.error("vendor-api: bid notification email failed:", sent.error);
    }
  } catch (e) { console.error("vendor-api: bid notice failed:", e); }
  return json({ ok: true });
}

// The buildings in a split, with the price they bid for one.
function askLines(ask: Row, lines: Row[]): Row[] {
  const now: Row[] = ask.new_lines || ask.lines;
  return ask.lines.map((l: Row) => {
    const at = lines.find((x) => x.area_id === l.area_id && x.cost_code === l.cost_code) || {}, n = now.find((x) => x.area_id === l.area_id && x.cost_code === l.cost_code) || l;
    return { area_id: l.area_id, cost_code: l.cost_code, area_name: at.area_name || "", site_wide: Boolean(at.site_wide), building_count: Number(l.qty) || 1, building_numbers: at.building_numbers || null, was: Number(l.amount), amount: Number(n.amount) };
  });
}

async function splitAnswer(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const g = await loadInviteGroup(ctx, body.id);
  const s = g?.scopes.find((x) => x.invite.split_ask && x.invite.split_ask.id === String(body.ask_id));
  if (!g || !s) return fail("closed", 409);
  const ask = s.invite.split_ask;
  let next: Row[] | null = null;
  if (body.works !== true) {
    const given: Row[] = Array.isArray(body.prices) ? body.prices : [];
    next = [];
    for (const l of ask.lines) {
      const x = given.find((y) => String(y.area_id) === l.area_id && String(y.cost_code) === l.cost_code), raw = String(x?.amount ?? "").replace(/[$,\s]/g, "");
      const n = /^\d+(\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN;
      if (!(n > 0) || n > 999999999999) return fail("bad_price", 400, { fields: [`${l.area_id}|${l.cost_code}`] });
      next.push({ ...l, amount: n });
    }
    if (next.every((l, i) => l.amount === Number(ask.lines[i].amount))) next = null;
  }
  const { data, error } = await ctx.admin.from("bid_split_asks").update({ status: next ? "new_price" : "works", new_lines: next, answered_at: new Date().toISOString(), answered_by_name: ctx.user.name || ctx.user.email })
    .eq("id", ask.id).in("status", LIVE_ASK).select("id");
  if (error) throw error;
  if (!data?.length) return fail("closed", 409);
  try {
    const total = formatMoney((next || ask.lines).reduce((t: number, l: Row) => t + Math.round(Number(l.amount) * 100) * (Number(l.qty) || 1), 0) / 100);
    const { data: project } = await ctx.admin.from("projects").select("name").eq("id", g.project_id).maybeSingle();
    const link = `${STAFF_PORTAL_URL}/pages/project-bids.html?id=${g.project_id}&code=${encodeURIComponent(ask.lines[0].cost_code)}`;
    const text = `${companyName(ctx)} ${next ? `gave a new price of ${total}` : `said their price of ${total} still works`} for ${s.pkg.name} on ${project?.name || "a project"}.`;
    if (s.pkg.created_by) await notifyStaff(ctx.admin, [s.pkg.created_by], { title: next ? "New price on a split" : "Price confirmed", message: text, type: "bid_submitted", link_url: link, link_label: "Open the bid sheet" });
    if (s.pkg.contact_email) {
      const mail = renderStaffEmail({ subject: `${next ? "New price" : "Price confirmed"}, ${companyName(ctx)}, ${s.pkg.name}`, title: next ? "New price" : "Price confirmed", sub: project?.name || "", paragraphs: [escapeHtml(text)], link: STAFF_PORTAL_URL ? link : null, buttonLabel: "Open the bid sheet", footer: "Sent from the Leeward Group Vendor Portal to the bid contact." });
      await sendEmail({ to: s.pkg.contact_email, subject: mail.subject, html: mail.html, text: mail.text });
    }
  } catch (e) { console.error("vendor-api: split notice failed:", e); }
  return json({ ok: true });
}

async function profile(ctx: VendorContext) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const c = ctx.company!;
  const { data: team } = await ctx.admin.from("vendor_users")
    .select("id, name, email, title, phone, role, access, status, last_sign_in_at, created_at")
    .eq("company_id", c.id).in("status", ["active"]).order("created_at");
  const { data: tagRows } = await ctx.admin.from("company_tags").select("tag_id").eq("company_id", c.id);
  const tagIds = (tagRows || []).map((r: Row) => r.tag_id);
  const { data: tags } = tagIds.length
    ? await ctx.admin.from("vendor_tags").select("id, name, category_id").in("id", tagIds)
    : { data: [] };
  const catIds = [...new Set((tags || []).map((t: Row) => t.category_id))];
  const { data: cats } = catIds.length
    ? await ctx.admin.from("vendor_tag_categories").select("id, name, sort_order").in("id", catIds)
    : { data: [] };
  const catById = new Map((cats || []).map((k: Row) => [k.id, k]));
  const tagList = (tags || []).map((t: Row) => ({ name: t.name, category: (catById.get(t.category_id) as Row)?.name || "", sort: (catById.get(t.category_id) as Row)?.sort_order ?? 0 }))
    .sort((a: Row, b: Row) => a.sort - b.sort || String(a.name).localeCompare(String(b.name)))
    .map(({ name, category }: Row) => ({ name, category }));
  // Only the account holder and Company info see the company's own details;
  // other teammates get their name, their account holder and themselves.
  const full = can(ctx, "company");
  const people = (team || []).filter((t: Row) => isHolder(ctx) || t.role === "holder" || t.id === ctx.user.id)
    .map((t: Row) => ({ ...t, access: accessOf(t), access_chosen: t.role === "holder" || Boolean(t.access), is_me: t.id === ctx.user.id }));
  if (!full) return json({ ok: true, company: { legal_name: c.Name, friendly_name: c.FriendlyName || null }, team: people, is_holder: false, limited: true });
  return json({
    ok: true,
    company: {
      legal_name: c.Name, friendly_name: c.FriendlyName || null, street: c.Street, city: c.City, state: c.State, zip: c.Zip,
      tax_id: maskTaxId(c["SSN/FID"]),
      w9: { on_file: Boolean(c.W9FilePath), updated_at: c.W9UpdatedAt || null, exempt: Boolean(c.W9Exempt) },
      coi: { on_file: Boolean(c.COIFilePath), expires_on: c.COIExpiresOn || null, exempt: Boolean(c.COIExempt) },
      tags: tagList,
    },
    team: people,
    is_holder: isHolder(ctx),
    contact_for_all: Boolean(ctx.user.contact_for_all),
  });
}

async function updateCompany(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const patch = {
    FriendlyName: clean(body.friendly_name, 200),
    Street: clean(body.street, 200),
    City: clean(body.city, 100),
    State: clean(body.state, 2)?.toUpperCase() || null,
    Zip: clean(body.zip, 10),
  };
  const missing = Object.entries(patch).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) return fail("missing_fields", 400, { fields: missing });
  const { error } = await ctx.admin.from("Companies").update(patch).eq("id", ctx.company!.id);
  if (error) throw error;
  return json({ ok: true });
}

async function docUploadUrl(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const bucket = DOC_BUCKETS[String(body.kind)];
  if (!bucket) return fail("bad_kind");
  const name = safeFileName(body.file_name);
  if (!/\.pdf$/i.test(name)) return fail("pdf_only");
  const path = `vendor-portal/${ctx.company!.id}/${Date.now()}-${name}`;
  const { data, error } = await ctx.admin.storage.from(bucket).createSignedUploadUrl(path);
  if (error || !data) throw error || new Error("no upload url");
  return json({ ok: true, bucket, path, token: data.token, signed_url: data.signedUrl });
}

async function saveDoc(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const kind = String(body.kind);
  const bucket = DOC_BUCKETS[kind];
  if (!bucket) return fail("bad_kind");
  if (kind === "coi") return fail("bad_kind");
  const path = String(body.path || "");
  if (!path.startsWith(`vendor-portal/${ctx.company!.id}/`) || path.includes("..")) return fail("missing_file", 400, { fields: ["file"] });
  if (!(await fileExists(ctx, bucket, path))) return fail("missing_file", 400, { fields: ["file"] });

  let patch: Row;
  if (kind === "coi") {
    const expires = String(body.expires_on || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expires)) return fail("missing_fields", 400, { fields: ["expires_on"] });
    patch = { COIFilePath: path, COIExpiresOn: expires };
  } else {
    patch = { W9FilePath: path, W9UpdatedAt: new Date().toISOString() };
    const taxId = clean(body.ssn_fid, 20);
    if (taxId) {
      if (!/^[0-9]{9}$/.test(taxId.replace(/[^0-9]/g, ""))) return fail("bad_tax_id", 400, { fields: ["ssn_fid"] });
      patch["SSN/FID"] = taxId;
    }
  }
  const { error } = await ctx.admin.from("Companies").update(patch).eq("id", ctx.company!.id);
  if (error) throw error;
  Object.assign(ctx.company!, patch);

  const label = kind === "coi" ? `a new COI (expires ${body.expires_on})` : "a new W-9";
  const editors = await staffWithPermission(ctx.admin, "vendors.add_edit_vendor");
  await notifyStaff(ctx.admin, editors.map((s: Row) => s.id), {
    title: kind === "coi" ? "Vendor uploaded a COI" : "Vendor uploaded a W-9",
    message: `${companyName(ctx)} uploaded ${label} on the Vendor Portal.`,
    type: "vendor_document",
    link_url: `${STAFF_PORTAL_URL}/pages/vendor.html?id=${ctx.company!.id}`,
    link_label: "View vendor",
  });
  if (kind === "w9") await notifyIfReady(ctx);
  return json({ ok: true });
}

async function awardedProjects(ctx: VendorContext, onlyProjectId?: string) {
  const [invRows, assigned] = await Promise.all([
    ctx.admin.from("bid_invites")
      .select("id, package_id, bid_amount, awarded_amount, proposal_file_id, coi_requested_at, coi_received_at, coi_file_id, bid_packages!package_id(id, name, project_id, awarded_at, contact_name, contact_email, contact_phone)")
      .eq("company_id", ctx.company!.id).eq("status", "awarded"),
    ctx.admin.from("vendor_project_assignments")
      .select("id, project_id, scope, created_at, coi_requested_at, coi_received_at, coi_file_id, hidden")
      .eq("company_id", ctx.company!.id),
  ]).then((rs) => rs.map(must));
  const invs = invRows.map((r: Row) => { const pkg = one(r.bid_packages); delete r.bid_packages; return { r, pkg }; });
  const pkgs = invs.map((x: Row) => x.pkg).filter(Boolean);
  const pkgById = new Map(pkgs.map((p: Row) => [p.id, p]));
  const invsOnly = invs.map((x: Row) => x.r);
  const hiddenIds = new Set(assigned.filter((a: Row) => a.hidden).map((a: Row) => a.project_id));
  const projectIds = [...new Set([
    ...pkgs.map((p: Row) => p.project_id),
    ...assigned.map((a: Row) => a.project_id),
  ])].filter((id) => id && !hiddenIds.has(id) && (!onlyProjectId || id === onlyProjectId));

  const [projects, templates, contractRows, reviewRows] = projectIds.length
    ? await Promise.all([
      ctx.admin.from("projects").select("id, name, site_address, site_city, site_state, site_zip, cover_photo_url").in("id", projectIds),
      ctx.admin.from("project_coi_templates").select("project_id, project_file_id, updated_at").in("project_id", projectIds),
      ctx.admin.from("project_vendor_contracts")
        .select("id, project_id, file_id, signed_file_id, not_needed, signed_at, signed_in_portal, signer_name, generated, layout, countersigned_file_id, countersigned_at, countersigner_name, builder, proposal_requested_at, proposal_reminded_at, proposal_received_at")
        .eq("company_id", ctx.company!.id).in("project_id", projectIds),
      ctx.admin.from("project_vendor_reviews").select("*")
        .eq("company_id", ctx.company!.id).in("project_id", projectIds),
    ]).then((rs) => rs.map(must))
    : [[], [], [], []];
  const reviewByProject = new Map(reviewRows.map((r: Row) => [r.project_id, r]));
  const templateByProject = new Map(templates.map((t: Row) => [t.project_id, t]));
  const contractByProject = new Map(contractRows.map((c: Row) => [c.project_id, c]));

  const fileIds = [...new Set([
    ...contractRows.flatMap((c: Row) => [c.file_id, c.signed_file_id, c.countersigned_file_id]),
    ...invsOnly.flatMap((r: Row) => [r.coi_file_id, r.proposal_file_id]),
    ...assigned.map((a: Row) => a.coi_file_id),
    ...templates.map((t: Row) => t.project_file_id),
  ].filter(Boolean))];
  const files = fileIds.length
    ? must(await ctx.admin.from("project_files").select("id, file_name, created_at").in("id", fileIds))
    : [];
  const fileById = new Map((files || []).map((f: Row) => [f.id, f]));

  return (projects || []).map((p: Row) => {
    const mineInv = invsOnly.filter((r: Row) => (pkgById.get(r.package_id) as Row)?.project_id === p.id);
    const mineAsg = (assigned || []).filter((a: Row) => a.project_id === p.id);
    const mine = [...mineInv, ...mineAsg];
    const withCoi = mine.filter((r: Row) => r.coi_file_id).sort((a: Row, b: Row) => String(b.coi_received_at).localeCompare(String(a.coi_received_at)))[0];
    const requested = mine.map((r: Row) => r.coi_requested_at).filter(Boolean).sort().pop() || null;
    const received = withCoi?.coi_received_at || null;
    const outstanding = mine.some((r: Row) => r.coi_requested_at && !r.coi_received_at);
    const k: Row = contractByProject.get(p.id) || null;
    const kFile = (id: unknown) => id && fileById.get(id) ? { id, name: (fileById.get(id) as Row).file_name } : null;
    const c = ctx.company!;
    const coiFileId = withCoi && fileById.get(withCoi.coi_file_id) ? withCoi.coi_file_id : null;
    const pw = paperworkState({ contract: k, company: c, coiFileId, review: reviewByProject.get(p.id) || null });
    const contract = {
      status: k?.not_needed || c.ContractExempt ? "not_needed" : pw.items.contract.state === "returned" ? "to_sign" : k?.signed_file_id ? "signed" : k?.file_id ? "to_sign" : "waiting",
      file: kFile(k?.file_id),
      signed_file: kFile(k?.signed_file_id),
      signed_at: k?.signed_at || null,
      signed_in_portal: Boolean(k?.signed_in_portal),
      signer_name: k?.signer_name || null,
      generated: Boolean(k?.generated && k?.layout),
      pages: k?.generated && k?.layout ? ((k.layout as Row).pages || []).map((pg: Row) => pg.label) : [],
      countersigned_file: kFile(k?.countersigned_file_id),
      countersigned_at: k?.countersigned_at || null,
      countersigner_name: k?.countersigner_name || null,
    };
    const proposalRequest = k?.proposal_requested_at && !k.proposal_received_at && !k.builder?.proposal_file_id
      && !k.file_id && !k.not_needed && !c.ContractExempt
      ? { requested_at: k.proposal_requested_at, reminded_at: k.proposal_reminded_at || k.proposal_requested_at }
      : null;
    const done = (key: "contract" | "w9" | "coi") => pw.items[key].state === "submitted" || pw.items[key].state === "exempt";
    const checklist = { contract: done("contract"), w9: done("w9"), coi: done("coi") };
    return {
      contract,
      proposal_request: proposalRequest,
      checklist,
      locked: pw.status !== "approved",
      review: {
        status: pw.status,
        returned: {
          contract: pw.items.contract.state === "returned" ? (pw.items.contract.note || "") : null,
          w9: pw.items.w9.state === "returned" ? (pw.items.w9.note || "") : null,
          coi: pw.items.coi.state === "returned" ? (pw.items.coi.note || "") : null,
        },
        note: pw.note,
        decided_at: pw.decided_at,
        update_requested_at: (reviewByProject.get(p.id) as Row)?.update_requested_at || null,
      },
      id: p.id,
      name: p.name,
      location: [p.site_address, [p.site_city, p.site_state].filter(Boolean).join(", "), p.site_zip].filter(Boolean).join(" "),
      cover_url: /^https:\/\//.test(String(p.cover_photo_url || "")) ? p.cover_photo_url : null,
      scopes: [
        ...mineInv.map((r: Row) => {
          const pkg: Row = pkgById.get(r.package_id) || {};
          return {
            invite_id: r.id, name: pkg.name, amount: r.awarded_amount ?? r.bid_amount, awarded_at: pkg.awarded_at,
            contact_name: pkg.contact_name, contact_email: pkg.contact_email, contact_phone: pkg.contact_phone,
            proposal: r.proposal_file_id && fileById.get(r.proposal_file_id) ? { id: r.proposal_file_id, name: (fileById.get(r.proposal_file_id) as Row).file_name } : null,
          };
        }),
        ...mineAsg.map((a: Row) => ({
          assignment_id: a.id, name: a.scope || null, amount: null, awarded_at: a.created_at,
          contact_name: null, contact_email: null, contact_phone: null, proposal: null,
        })),
      ],
      coi_template: (() => {
        const t: Row = templateByProject.get(p.id);
        const f: Row = t && fileById.get(t.project_file_id);
        return f ? { id: t.project_file_id, name: f.file_name, updated_at: t.updated_at } : null;
      })(),
      coi: {
        requested_at: requested,
        received_at: received,
        needed: outstanding,
        file: withCoi && fileById.get(withCoi.coi_file_id) ? { id: withCoi.coi_file_id, name: (fileById.get(withCoi.coi_file_id) as Row).file_name, uploaded_at: received } : null,
      },
    };
  }).sort((a: Row, b: Row) => Number(b.coi.needed) - Number(a.coi.needed) || String(a.name).localeCompare(String(b.name)));
}

// What each role gets of a project (2026-12-29). Statuses stay, so the page
// can say where things stand; amounts, files and notes only go to the role
// that handles them.
function lockedView(ctx: VendorContext, project: Row): Row {
  const p = project.locked ? { ...project, scopes: [] } : { ...project };
  if (isHolder(ctx)) return p;
  const returned = p.review?.returned || {};
  p.review = { ...p.review, note: can(ctx, "bidding", "company") ? p.review?.note ?? null : null, returned: {
    contract: can(ctx, "bidding") ? returned.contract ?? null : null,
    w9: can(ctx, "company") ? returned.w9 ?? null : null,
    coi: can(ctx, "company") ? returned.coi ?? null : null,
  } };
  if (!can(ctx, "bidding")) {
    p.contract = { status: p.contract.status, file: null, signed_file: null, signed_at: null, signed_in_portal: false, signer_name: null, generated: false, pages: [], countersigned_file: null, countersigned_at: null, countersigner_name: null };
    p.scopes = can(ctx, "field") ? [] : p.scopes.map((s: Row) => ({ ...s, amount: null, proposal: null }));
  }
  if (!can(ctx, "company")) {
    p.coi = { requested_at: null, received_at: null, needed: false, file: null, certificates: [] };
    p.work_completed_on = null;
  }
  return p;
}

async function notifyIfReady(ctx: VendorContext, onlyProjectId?: string) {
  try {
    const projects = await awardedProjects(ctx, onlyProjectId);
    for (const project of projects) {
      if (project.review.status !== "in_review") continue;
      const { data: r } = await ctx.admin.from("project_vendor_reviews").select("ready_notified_at, decided_at")
        .eq("project_id", project.id).eq("company_id", ctx.company!.id).maybeSingle();
      if (r?.ready_notified_at && (!r.decided_at || r.ready_notified_at > r.decided_at)) continue;
      const staff = await projectStaff(ctx, project);
      if (staff.length) {
        await notifyStaff(ctx.admin, staff, {
          title: "Paperwork ready for review",
          message: `${companyName(ctx)} finished their paperwork for ${project.name}. Review and approve it on the project's Bid Invites page.`,
          type: "vendor_document",
          link_url: `${STAFF_PORTAL_URL}/pages/project-bids.html?id=${project.id}`,
          link_label: "Review paperwork",
        });
      }
      await ctx.admin.from("project_vendor_reviews").upsert({
        project_id: project.id, company_id: ctx.company!.id, ready_notified_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }, { onConflict: "project_id,company_id" });
    }
  } catch (error) {
    console.error("notifyIfReady failed (non-fatal):", error);
  }
}

async function projectStaff(ctx: VendorContext, project: Row): Promise<string[]> {
  const inviteIds = project.scopes.map((sc: Row) => sc.invite_id).filter(Boolean);
  const assignmentIds = project.scopes.map((sc: Row) => sc.assignment_id).filter(Boolean);
  const { data: invRows } = inviteIds.length ? await ctx.admin.from("bid_invites").select("package_id").in("id", inviteIds) : { data: [] };
  const pkgIds = [...new Set((invRows || []).map((r: Row) => r.package_id))];
  const { data: pkgs } = pkgIds.length ? await ctx.admin.from("bid_packages").select("created_by").in("id", pkgIds) : { data: [] };
  const { data: asgRows } = assignmentIds.length
    ? await ctx.admin.from("vendor_project_assignments").select("added_by").in("id", assignmentIds)
    : { data: [] };
  return [...new Set([...(pkgs || []).map((r: Row) => r.created_by), ...(asgRows || []).map((r: Row) => r.added_by)].filter(Boolean))] as string[];
}

// COI certificates and work-complete dates for every project at once
// (2026-12-29), for the COI dashboard and Home's company card. Certificates
// staff filed for the whole company (no project) come back separately.
async function addCoverage(ctx: VendorContext, projects: Row[]): Promise<Row[]> {
  if (!projects.length) return [];
  const [certRes, workRes] = await Promise.all([
    ctx.admin.from("vendor_cois")
      .select(`project_id, file_id, ${COI_DATE_COLUMNS}, status, reject_reason, uploaded_at, project_files!file_id(file_name)`)
      .eq("company_id", ctx.company!.id).order("uploaded_at", { ascending: false }),
    ctx.admin.from("vendor_project_work").select("project_id, work_completed_on").eq("company_id", ctx.company!.id),
  ]);
  // Not fatal: the projects still load, just without coverage details.
  if (certRes.error) console.error("coverage certificates:", certRes.error.message);
  if (workRes.error) console.error("coverage work dates:", workRes.error.message);
  const all = (certRes.data || []).map((r: Row) => ({
    project_id: r.project_id, file_id: r.file_id, name: one(r.project_files)?.file_name || null,
    ...pickDates(r),
    status: r.status, reject_reason: r.status === "rejected" ? r.reject_reason : null, uploaded_at: r.uploaded_at,
  }));
  const done = new Map((workRes.data || []).map((w: Row) => [w.project_id, w.work_completed_on]));
  for (const p of projects) {
    p.coi.certificates = all.filter((c: Row) => c.project_id === p.id).map(({ project_id: _p, ...c }: Row) => c);
    p.work_completed_on = done.get(p.id) || null;
  }
  return all.filter((c: Row) => !c.project_id)
    .map((c: Row) => ({ ...pickDates(c), status: c.status, uploaded_at: c.uploaded_at }));
}

async function projectsList(ctx: VendorContext) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const list = await awardedProjects(ctx);
  const companyCertificates = can(ctx, "company") ? await addCoverage(ctx, list) : [];
  const projects = list.map((p: Row) => lockedView(ctx, p));
  return json({
    company_certificates: companyCertificates,
    ok: true, projects, coi_exempt: Boolean(ctx.company!.COIExempt),
    company_coi: { expires_on: ctx.company!.COIExpiresOn || null, exempt: Boolean(ctx.company!.COIExempt) },
  });
}

function validProjectId(id: unknown): string | null {
  const s = String(id || "");
  return /^[0-9a-f-]{36}$/i.test(s) ? s : null;
}

async function saveCertificate(ctx: VendorContext, projectId: string, fileId: string, dates: Row, at: string) {
  const patch = {
    ...dates,
    uploaded_by_name: `${ctx.user.name || ctx.user.email} (${companyName(ctx)})`,
  };
  const { data, error } = await ctx.admin.from("vendor_cois").update(patch).eq("file_id", fileId).select("id");
  if (error) {
    if (error.code === "42P01") { console.error("vendor_cois missing: run supabase-coi-coverage-setup.sql"); return; }
    throw error;
  }
  if (!data?.length) {
    must(await ctx.admin.from("vendor_cois").insert({
      ...patch, company_id: ctx.company!.id, project_id: projectId, file_id: fileId, source: "vendor_portal", uploaded_at: at,
    }));
  }
}

async function certificates(ctx: VendorContext, projectId: string) {
  const { data, error } = await ctx.admin.from("vendor_cois")
    .select(`id, file_id, ${COI_DATE_COLUMNS}, status, reject_reason, uploaded_at, project_files!file_id(file_name)`)
    .eq("company_id", ctx.company!.id).eq("project_id", projectId)
    .order("uploaded_at", { ascending: false });
  if (error) { console.error("certificates:", error.message); return []; }
  return (data || []).map((r: Row) => ({
    file_id: r.file_id, name: one(r.project_files)?.file_name || null,
    ...pickDates(r),
    status: r.status, reject_reason: r.status === "rejected" ? r.reject_reason : null, uploaded_at: r.uploaded_at,
  }));
}

async function projectOne(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const id = validProjectId(body.id);
  const [project] = id ? await awardedProjects(ctx, id) : [];
  if (!project) return fail("not_found", 404);
  (project.coi as Row).certificates = can(ctx, "company") ? await certificates(ctx, project.id) : [];
  if (!project.locked) {
    const [notes, schedule] = await Promise.all([
      can(ctx, "bidding") ? projectNotes(ctx, project.id) : { items: [], contacts: [], updated_at: null },
      isHolder(ctx) ? projectSchedule(ctx, project.id) : { rows: [], changes: [] },
    ]);
    (project as Row).notes = notes;
    (project as Row).schedule = schedule;
  }
  return json({
    ok: true, project: lockedView(ctx, project),
    company_coi: { expires_on: ctx.company!.COIExpiresOn || null, exempt: Boolean(ctx.company!.COIExempt) },
  });
}

async function projectNotes(ctx: VendorContext, projectId: string): Promise<Row> {
  let res = await ctx.admin.from("project_notes").select("notes, contacts, updated_at, updated_by_name").eq("project_id", projectId).maybeSingle();
  if (res.error) res = await ctx.admin.from("project_notes").select("notes, updated_at, updated_by_name").eq("project_id", projectId).maybeSingle();
  const { data, error } = res;
  if (error) return { items: [], contacts: [], updated_at: null };
  const items = (Array.isArray(data?.notes) ? data.notes : [])
    .filter((n: Row) => n && n.text)
    .map((n: Row) => ({ tag: String(n.tag || "Other").slice(0, 40), text: String(n.text).slice(0, 300) }));
  const contacts = (Array.isArray((data as Row)?.contacts) ? (data as Row).contacts : [])
    .filter((c: Row) => c && (c.name || c.reach))
    .map((c: Row) => ({ role: String(c.role || "").slice(0, 60), name: String(c.name || "").slice(0, 80), reach: String(c.reach || "").slice(0, 120) }));
  return { items, contacts, updated_at: data?.updated_at || null, updated_by_name: (data as Row)?.updated_by_name || null };
}

async function projectSchedule(ctx: VendorContext, projectId: string): Promise<Row> {
  const empty = { rows: [], changes: [] };
  const { data: all, error } = await ctx.admin.from("schedule_tasks").select("*").eq("project_id", projectId);
  if (error || !all) return empty;
  const me = String(ctx.company!.id);
  const dated = all.filter((t: Row) => t.end_date);
  const startOf = (t: Row) => String(t.start_date || t.end_date);
  const endOf = (t: Row) => String(t.end_date);
  const mine = dated.filter((t: Row) => String(t.contractor_id || "") === me);
  const work = mine.filter((t: Row) => !t.is_inspection);
  if (!mine.length) return empty;
  const out = (t: Row, role: string) => ({
    id: t.id, role, name: t.name,
    description: role === "mine" || role === "inspection" ? (t.description || null) : null,
    start: t.item_type === "milestone" ? null : (t.start_date || null), end: t.end_date,
    milestone: t.item_type === "milestone" || Boolean(t.is_inspection),
    status: t.status, progress: Number(t.progress_percent || 0),
  });
  const rows: Row[] = [];
  const others = dated.filter((t: Row) => String(t.contractor_id || "") !== me && !t.is_inspection && t.item_type !== "milestone");
  if (work.length) {
    const first = work.map(startOf).sort()[0];
    const last = work.map(endOf).sort().pop() as string;
    const before = others.filter((t: Row) => endOf(t) < first).sort((a: Row, b: Row) => endOf(b).localeCompare(endOf(a)))[0];
    const after = others.filter((t: Row) => startOf(t) > last).sort((a: Row, b: Row) => startOf(a).localeCompare(startOf(b)))[0];
    if (before) rows.push(out(before, "before"));
    work.sort((a: Row, b: Row) => startOf(a).localeCompare(startOf(b))).forEach((t: Row) => rows.push(out(t, "mine")));
    others.filter((t: Row) => t.contractor_id && work.some((w: Row) => startOf(t) <= endOf(w) && endOf(t) >= startOf(w)))
      .sort((a: Row, b: Row) => startOf(a).localeCompare(startOf(b))).slice(0, 8)
      .forEach((t: Row) => rows.push(out(t, "other")));
    if (after) rows.push(out(after, "after"));
  }
  mine.filter((t: Row) => t.is_inspection).forEach((t: Row) => rows.push(out(t, "inspection")));
  const { data: ch } = await ctx.admin.from("schedule_vendor_changes")
    .select("id, task_id, task_name, old_start, old_end, new_start, new_end, changed_at")
    .eq("project_id", projectId).eq("company_id", ctx.company!.id).is("seen_at", null).order("changed_at", { ascending: false });
  return { rows, changes: ch || [] };
}

async function scheduleSeen(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const id = validProjectId(body.project_id);
  const [project] = id ? await awardedProjects(ctx, id) : [];
  if (!project || project.locked) return fail("not_found", 404);
  const { error } = await ctx.admin.from("schedule_vendor_changes")
    .update({ seen_at: new Date().toISOString(), seen_by_name: ctx.user.name || ctx.user.email || companyName(ctx) })
    .eq("project_id", project.id).eq("company_id", ctx.company!.id).is("seen_at", null);
  if (error && error.code !== "42P01") throw error;
  return json({ ok: true });
}

const VENDOR_FILES_SUBFOLDER = "vendors";

async function projectCoiUploadUrl(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const id = validProjectId(body.project_id);
  const [project] = id ? await awardedProjects(ctx, id) : [];
  if (!project) return fail("not_found", 404);
  if (!project.coi_template) return fail("no_template", 409);
  const name = safeFileName(body.file_name);
  if (!/\.pdf$/i.test(name)) return fail("pdf_only");
  const path = `${project.id}/${BIDS_CATEGORY}/${VENDOR_FILES_SUBFOLDER}/${Date.now()}-coi-${ctx.company!.id}-${name}`;
  const { data, error } = await ctx.admin.storage.from(DOCS_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw error || new Error("no upload url");
  return json({ ok: true, bucket: DOCS_BUCKET, path, token: data.token, signed_url: data.signedUrl });
}

async function saveProjectCoi(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const id = validProjectId(body.project_id);
  const [project] = id ? await awardedProjects(ctx, id) : [];
  if (!project) return fail("not_found", 404);
  if (!project.coi_template) return fail("no_template", 409);
  const path = String(body.path || "");
  const prefix = `${project.id}/${BIDS_CATEGORY}/${VENDOR_FILES_SUBFOLDER}/`;
  if (!path.startsWith(prefix) || !path.includes(`-coi-${ctx.company!.id}-`) || path.includes("..")) return fail("missing_file", 400, { fields: ["file"] });
  if (!(await fileExists(ctx, DOCS_BUCKET, path))) return fail("missing_file", 400, { fields: ["file"] });
  const { dates, missing, bad } = readDates(body);   // all four coverages
  if (missing.length) return fail("missing_dates", 400, { fields: missing });
  if (bad.length) return fail("bad_dates", 400, { fields: bad });
  const renewal = project.review?.status === "approved";

  const original = safeFileName(body.file_name || path.split("/").pop());
  const fileName = `${companyName(ctx)} - COI - ${original}`.replace(/[\\/]/g, "-").slice(0, 200);
  const { data: fileRow, error: fileError } = await ctx.admin.from("project_files").insert({
    project_id: project.id, category: BIDS_CATEGORY, subfolder: VENDOR_FILES_SUBFOLDER, sub_subfolder: null,
    bucket: DOCS_BUCKET, storage_path: path, file_name: fileName, source: "bid",
    uploaded_by_name: `${ctx.user.name || ctx.user.email} (${companyName(ctx)}, Vendor Portal)`,
  }).select("id").single();
  if (fileError) throw fileError;

  const now = new Date().toISOString();
  const inviteIds = project.scopes.map((sc: Row) => sc.invite_id).filter(Boolean);
  const assignmentIds = project.scopes.map((sc: Row) => sc.assignment_id).filter(Boolean);
  if (inviteIds.length) {
    const { error } = await ctx.admin.from("bid_invites").update({ coi_file_id: fileRow.id, coi_received_at: now }).in("id", inviteIds);
    if (error) throw error;
  }
  if (assignmentIds.length) {
    const { error } = await ctx.admin.from("vendor_project_assignments").update({ coi_file_id: fileRow.id, coi_received_at: now }).in("id", assignmentIds);
    if (error) throw error;
  }
  await saveCertificate(ctx, project.id, fileRow.id, dates, now);

  const { data: invRows } = await ctx.admin.from("bid_invites").select("package_id").in("id", inviteIds);
  const { data: pkgs } = await ctx.admin.from("bid_packages").select("created_by").in("id", [...new Set((invRows || []).map((r: Row) => r.package_id))]);
  const { data: asgRows } = assignmentIds.length
    ? await ctx.admin.from("vendor_project_assignments").select("added_by").in("id", assignmentIds)
    : { data: [] };
  const creators = [...new Set([...(pkgs || []).map((r: Row) => r.created_by), ...(asgRows || []).map((r: Row) => r.added_by)].filter(Boolean))];
  if (creators.length) {
    await notifyStaff(ctx.admin, creators, {
      title: renewal ? "COI renewal to verify" : "COI received",
      message: renewal
        ? `${companyName(ctx)} uploaded a renewed COI for ${project.name} (${describeDates(dates)}). Check the dates against the certificate.`
        : `${companyName(ctx)} uploaded their COI for ${project.name}.`,
      type: "vendor_document",
      link_url: inviteIds.length ? `${STAFF_PORTAL_URL}/pages/project-bids.html?id=${project.id}` : `${STAFF_PORTAL_URL}/pages/vendor.html?id=${ctx.company!.id}`,
      link_label: inviteIds.length ? "View bids" : "View vendor",
    });
  }
  await notifyIfReady(ctx, project.id);
  return json({ ok: true });
}

async function projectFileUrl(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const id = validProjectId(body.project_id);
  const [project] = id ? await awardedProjects(ctx, id) : [];
  if (!project) return fail("not_found", 404);
  const fileId = String(body.file_id || "");
  const allowed = (can(ctx, "company") && (project.coi.file?.id === fileId || project.coi_template?.id === fileId))
    || (can(ctx, "bidding") && (project.contract.file?.id === fileId || project.contract.signed_file?.id === fileId
      || project.contract.countersigned_file?.id === fileId
      || (!project.locked && project.scopes.some((sc: Row) => sc.proposal?.id === fileId))));
  if (!allowed && !can(ctx, "company")) return fail("not_found", 404);
  if (!allowed && !(await certificates(ctx, project.id)).some((c: Row) => c.file_id === fileId)) return fail("not_found", 404);
  const { data: file } = await ctx.admin.from("project_files").select("bucket, storage_path, file_name").eq("id", fileId).maybeSingle();
  if (!file) return fail("not_found", 404);
  const { data, error } = await ctx.admin.storage.from(file.bucket || DOCS_BUCKET).createSignedUrl(file.storage_path, LINK_SECONDS, { download: body.download ? file.file_name : undefined });
  if (error || !data) throw error || new Error("no url");
  return json({ ok: true, url: data.signedUrl, name: file.file_name });
}

const MAX_SIGNATURE_BYTES = 300 * 1024;

function wrapText(text: string, font: Row, size: number, width: number): string[] {
  const words = String(text || "").split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) > width && line) { lines.push(line); line = w; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

async function signContract(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const id = validProjectId(body.project_id);
  const [project] = id ? await awardedProjects(ctx, id) : [];
  if (!project) return fail("not_found", 404);
  if (project.contract.status === "signed") return fail("already_signed", 409);
  if (project.contract.status !== "to_sign" || !project.contract.file) return fail("no_contract", 409);

  const name = clean(body.name, 120);
  const title = clean(body.title, 120);
  const missing = [!name ? "name" : null, body.agree !== true ? "agree" : null].filter(Boolean);
  const png = String(body.signature_png || "");
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(png);
  if (!m) missing.push("signature");
  if (missing.length) return fail("missing_fields", 400, { fields: missing });
  const sigBytes = Uint8Array.from(atob(m![1]), (ch) => ch.charCodeAt(0));
  if (sigBytes.length > MAX_SIGNATURE_BYTES) return fail("signature_too_big", 400, { fields: ["signature"] });

  const { data: contractRow } = await ctx.admin.from("project_vendor_contracts")
    .select("id, file_id, uploaded_by, generated, layout").eq("project_id", project.id).eq("company_id", ctx.company!.id).maybeSingle();
  const layout = contractRow?.generated && contractRow?.layout ? contractRow.layout as ContractLayout : null;
  const initials = String(body.initials || "").replace(/[^A-Za-z.\- ]/g, "").trim().toUpperCase().slice(0, 6);
  if (layout) {
    const done = new Set((Array.isArray(body.initialed) ? body.initialed : []).map((n: unknown) => Number(n)));
    const allInitialed = layout.pages.every((_: unknown, i: number) => done.has(i));
    const more = [!initials ? "initials" : null, !allInitialed ? "initialed" : null].filter(Boolean) as string[];
    if (more.length) return fail("missing_fields", 400, { fields: more });
  }
  if (!contractRow?.file_id) return fail("no_contract", 409);
  const { data: original } = await ctx.admin.from("project_files").select("bucket, storage_path, file_name").eq("id", contractRow.file_id).maybeSingle();
  if (!original) return fail("no_contract", 409);
  const { data: blob, error: dlError } = await ctx.admin.storage.from(original.bucket || DOCS_BUCKET).download(original.storage_path);
  if (dlError || !blob) throw dlError || new Error("contract download failed");
  const originalBytes = new Uint8Array(await blob.arrayBuffer());
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", originalBytes))).map((b) => b.toString(16).padStart(2, "0")).join("");

  const now = new Date();
  let pdf: Row;
  try {
    pdf = layout
      ? await stampVendor(originalBytes, layout, { initials, signaturePng: sigBytes, name: name!, title: title || null, when: now })
      : await PDFDocument.load(originalBytes, { ignoreEncryption: true });
  } catch { return fail("bad_contract_pdf", 409); }
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const sig = await pdf.embedPng(sigBytes);
  const page = pdf.addPage([612, 792]);
  const when = now.toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "long", timeStyle: "long" });
  const ink = rgb(0.08, 0.15, 0.23), soft = rgb(0.37, 0.43, 0.49);
  let y = 730;
  page.drawText("Electronic Signature", { x: 56, y, size: 20, font: bold, color: ink }); y -= 28;
  for (const line of wrapText(`${companyName(ctx)} signed this contract for ${project.name} electronically in The Leeward Group Vendor Portal.`, font, 11, 500)) {
    page.drawText(line, { x: 56, y, size: 11, font, color: soft }); y -= 16;
  }
  y -= 16;
  const sigW = Math.min(260, sig.width), sigH = sigW * (sig.height / sig.width);
  page.drawImage(sig, { x: 56, y: y - sigH, width: sigW, height: sigH }); y -= sigH + 6;
  page.drawLine({ start: { x: 56, y }, end: { x: 336, y }, thickness: 1, color: soft }); y -= 16;
  page.drawText(`${name}${title ? `, ${title}` : ""}`, { x: 56, y, size: 12, font: bold, color: ink }); y -= 34;
  const rows: [string, string][] = [
    ["Company", companyName(ctx)],
    ["Project", String(project.name || "")],
    ["Document", String(original.file_name || "")],
    ["Signed by", `${name}${title ? `, ${title}` : ""}`],
    ...(layout ? [["Initials on every page", `${initials} (${layout.pages.length} pages)`] as [string, string]] : []),
    ["Email", String(ctx.user.email || "")],
    ["Date / time", when],
    ["IP address", String(body._ip || "unknown")],
    ["Document fingerprint (SHA-256 of the unsigned PDF)", digest],
  ];
  for (const [label, value] of rows) {
    page.drawText(label, { x: 56, y, size: 9, font: bold, color: soft }); y -= 13;
    for (const line of wrapText(value, font, 10, 500)) { page.drawText(line, { x: 56, y, size: 10, font, color: ink }); y -= 14; }
    y -= 6;
  }
  y -= 6;
  for (const line of wrapText(`By signing, ${name} agreed to sign this document electronically and that this electronic signature is the same as a handwritten one.`, font, 9, 500)) {
    page.drawText(line, { x: 56, y, size: 9, font, color: soft }); y -= 12;
  }
  const signedBytes = await pdf.save();

  const baseName = safeFileName(String(original.file_name || "contract.pdf").replace(/\.pdf$/i, ""));
  const path = `${project.id}/${BIDS_CATEGORY}/${VENDOR_FILES_SUBFOLDER}/${Date.now()}-contract-signed-${ctx.company!.id}-${baseName}.pdf`;
  const { error: upError } = await ctx.admin.storage.from(DOCS_BUCKET).upload(path, signedBytes, { contentType: "application/pdf", upsert: false });
  if (upError) throw upError;
  const fileName = `${companyName(ctx)} - Contract (Signed) - ${String(original.file_name || "").replace(/^.* - Contract - /, "")}`.replace(/[\\/]/g, "-").slice(0, 200);
  const { data: fileRow, error: fileError } = await ctx.admin.from("project_files").insert({
    project_id: project.id, category: BIDS_CATEGORY, subfolder: VENDOR_FILES_SUBFOLDER, sub_subfolder: null,
    bucket: DOCS_BUCKET, storage_path: path, file_name: fileName, source: "contract",
    uploaded_by_name: `${name} (${companyName(ctx)}, Vendor Portal)`,
  }).select("id").single();
  if (fileError) throw fileError;

  const { error } = await ctx.admin.from("project_vendor_contracts").update({
    signed_file_id: fileRow.id, signed_at: now.toISOString(), signed_in_portal: true,
    signer_name: name, signer_title: title, signer_email: ctx.user.email || null,
    signer_vendor_user_id: ctx.user.id, signer_ip: body._ip || null,
    ...(layout ? { vendor_initials: initials } : {}),
  }).eq("id", contractRow.id);
  if (error) throw error;

  if (contractRow.uploaded_by) {
    await notifyStaff(ctx.admin, [contractRow.uploaded_by], {
      title: "Contract signed",
      message: `${companyName(ctx)} signed their contract for ${project.name} on the Vendor Portal.${layout ? " The Project Manager signs it next." : ""}`,
      type: "vendor_document",
      link_url: `${STAFF_PORTAL_URL}/pages/project-accounts.html?id=${project.id}`,
      link_label: "View accounts",
    });
  }
  if (layout) {
    try {
      const { data: pmRows } = await ctx.admin.from("project_members").select("user_id").eq("project_id", project.id).eq("role", "project_manager");
      const authIds = (pmRows || []).map((r: Row) => r.user_id);
      const { data: pmStaff } = authIds.length ? await ctx.admin.from("staff_users").select("id").in("auth_user_id", authIds) : { data: [] };
      const ids = (pmStaff || []).map((r: Row) => r.id).filter((sid: string) => sid !== contractRow.uploaded_by);
      if (ids.length) {
        await notifyStaff(ctx.admin, ids, {
          title: "Contract ready for your signature",
          message: `${companyName(ctx)} signed their contract for ${project.name}. Sign it for Leeward on the project's Accounts page.`,
          type: "vendor_document",
          link_url: `${STAFF_PORTAL_URL}/pages/project-accounts.html?id=${project.id}`,
          link_label: "Sign contract",
        });
      }
    } catch (error) { console.error("PM notify failed (non-fatal):", error); }
  }
  await notifyIfReady(ctx, project.id);
  return json({ ok: true });
}

async function docUrl(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const kind = String(body.kind);
  const bucket = DOC_BUCKETS[kind];
  const path = kind === "coi" ? ctx.company!.COIFilePath : kind === "w9" ? ctx.company!.W9FilePath : null;
  if (!bucket || !path) return fail("not_found", 404);
  const name = `${companyName(ctx)} - ${kind === "coi" ? "COI" : "W-9"}.pdf`.replace(/[\\/]/g, "-");
  const { data, error } = await ctx.admin.storage.from(bucket).createSignedUrl(path, LINK_SECONDS, { download: body.download ? name : undefined });
  if (error || !data) throw error || new Error("no url");
  return json({ ok: true, url: data.signedUrl, name });
}

async function teamAdd(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  if (!isHolder(ctx)) return fail("holder_only", 403);
  const email = normalizeEmail(body.email);
  const name = clean(body.name, 120);
  if (!name || !email) return fail("missing_fields", 400, { fields: [!name ? "name" : null, !email ? "email" : null].filter(Boolean) });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("bad_email", 400, { fields: ["email"] });
  const access = String(body.access || "");
  if (!MEMBER_ACCESS.includes(access)) return fail("missing_fields", 400, { fields: ["access"] });

  const companyId = ctx.company!.id;
  // 2026-12-17: one login can be on several companies. Only this company's
  // row matters here; a login elsewhere just gets this company added.
  const existing = await findMembership(ctx.admin, email, companyId);
  if (existing && (existing.status === "active" || existing.status === "pending")) {
    return fail("already_on_team", 409, { fields: ["email"] });
  }
  const elsewhere = (await membershipsFor(ctx.admin, email)).some(({ user: m }) => m.status === "active" && m.company_id !== companyId);

  const { data: contacts } = await ctx.admin.from("Contacts").select("id, Email, Email2").eq("company_id", companyId);
  let contactId = (contacts || []).find((c: Row) => normalizeEmail(c.Email) === email || normalizeEmail(c.Email2) === email)?.id ?? null;
  if (contactId == null) {
    const { data: created, error } = await ctx.admin.from("Contacts").insert({
      company_id: companyId, Name: name, Title: clean(body.title, 120), Email: email, MobilePhone: clean(body.phone, 40),
    }).select("id").single();
    if (error) throw error;
    contactId = created.id;
  }

  const row = {
    email, name, title: clean(body.title, 120), phone: clean(body.phone, 40), company_id: companyId,
    contact_id: contactId, role: "member", access, status: "active", language: ctx.user.language || "en", added_by: "vendor",
    added_by_name: ctx.user.name || ctx.user.email, welcomed_at: null,
  };
  let userId: string;
  if (existing) {
    const { error } = await ctx.admin.from("vendor_users").update(row).eq("id", existing.id);
    if (error) throw error;
    userId = existing.id;
  } else {
    const { data: created, error } = await ctx.admin.from("vendor_users").insert(row).select("id").single();
    if (error) throw error;
    userId = created.id;
  }

  const link = await createLoginLink(ctx.admin, userId, { minutes: TEAM_INVITE_LINK_HOURS * 60 });
  const mail = elsewhere
    ? renderAddedToCompanyEmail(lang(row.language), name, ctx.user.name || ctx.user.email, companyName(ctx), link, TEAM_INVITE_LINK_HOURS, false)
    : renderTeamInviteEmail(lang(row.language), name, ctx.user.name || ctx.user.email, companyName(ctx), link, TEAM_INVITE_LINK_HOURS);
  const sent = await sendEmail({ to: email, subject: mail.subject, html: mail.html, text: mail.text });
  return json({ ok: true, emailed: sent.ok });
}

// A teammate the account holder may change: on this company, active, and not
// an account holder (that role only comes from an approved application).
async function teammate(ctx: VendorContext, id: unknown): Promise<Row | null> {
  const s = String(id || "");
  if (!s || s === ctx.user.id) return null;
  const { data } = await ctx.admin.from("vendor_users").select("id, company_id, contact_id, role, status, name, email, language").eq("id", s).maybeSingle();
  return data && data.company_id === ctx.company!.id && data.status === "active" && data.role !== "holder" ? data : null;
}

// Team logins page (2026-12-29): fix a teammate's name, title or phone.
async function teamUpdate(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  if (!isHolder(ctx)) return fail("holder_only", 403);
  const target = await teammate(ctx, body.id);
  if (!target) return fail("not_found", 404);
  const name = clean(body.name, 120);
  if (!name) return fail("missing_fields", 400, { fields: ["name"] });
  const access = String(body.access || "");
  if (!MEMBER_ACCESS.includes(access)) return fail("missing_fields", 400, { fields: ["access"] });
  const patch = { name, title: clean(body.title, 120), phone: clean(body.phone, 40) };
  const { error } = await ctx.admin.from("vendor_users").update({ ...patch, access }).eq("id", target.id);
  if (error) throw error;
  if (target.contact_id != null) {
    await ctx.admin.from("Contacts").update({ Name: patch.name, Title: patch.title, MobilePhone: patch.phone }).eq("id", target.contact_id).eq("company_id", ctx.company!.id);
  }
  return json({ ok: true });
}

// Team logins page (2026-12-29): email a teammate a new sign-in link, at most
// one every 10 minutes (these links all last TEAM_INVITE_LINK_HOURS).
async function teamResend(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  if (!isHolder(ctx)) return fail("holder_only", 403);
  const target = await teammate(ctx, body.id);
  if (!target) return fail("not_found", 404);
  const recent = new Date(Date.now() + (TEAM_INVITE_LINK_HOURS * 60 - 10) * 60 * 1000).toISOString();
  const { data: sentLately, error } = await ctx.admin.from("vendor_login_tokens").select("vendor_user_id").eq("vendor_user_id", target.id).gt("expires_at", recent).limit(1);
  if (error) throw error;
  if (sentLately?.length) return fail("too_soon", 429);
  const link = await createLoginLink(ctx.admin, target.id, { minutes: TEAM_INVITE_LINK_HOURS * 60 });
  const mail = renderTeamInviteEmail(lang(target.language), target.name || target.email, ctx.user.name || ctx.user.email, companyName(ctx), link, TEAM_INVITE_LINK_HOURS);
  const sent = await sendEmail({ to: target.email, subject: mail.subject, html: mail.html, text: mail.text });
  return sent.ok ? json({ ok: true }) : fail("email_failed", 502);
}

// First-visit setup, and the same choices later on Team logins (2026-12-29).
// { skip: true } asks again in 14 days. Otherwise { contact_for_all, roles:
// [{ id, access }] }: roles only ever land on this company's teammates.
async function setupSave(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  if (!isHolder(ctx)) return fail("holder_only", 403);
  const now = new Date().toISOString();
  if (body.skip === true) {
    const { error } = await ctx.admin.from("vendor_users").update({ setup_snoozed_at: now }).eq("id", ctx.user.id);
    if (error) throw error;
    return json({ ok: true });
  }
  const roles: Row[] = (Array.isArray(body.roles) ? body.roles : []).slice(0, 200);
  if (roles.some((r) => !MEMBER_ACCESS.includes(String(r?.access)))) return fail("missing_fields", 400, { fields: ["access"] });
  for (const r of roles) {
    const target = await teammate(ctx, r.id);
    if (!target) return fail("not_found", 404);
    const { error } = await ctx.admin.from("vendor_users").update({ access: String(r.access) }).eq("id", target.id);
    if (error) throw error;
  }
  const { error } = await ctx.admin.from("vendor_users").update({ contact_for_all: body.contact_for_all === true, setup_done_at: now }).eq("id", ctx.user.id);
  if (error) throw error;
  return json({ ok: true });
}

// They opened Notifications: everything up to now is read.
async function notesSeen(ctx: VendorContext) {
  const now = new Date().toISOString();
  const { error } = await ctx.admin.from("vendor_users").update({ notes_seen_at: now }).eq("id", ctx.user.id);
  if (error) throw error;
  return json({ ok: true, notes_seen_at: now });
}

async function teamRemove(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  if (!isHolder(ctx)) return fail("holder_only", 403);
  const id = String(body.id || "");
  if (id === ctx.user.id) return fail("cant_remove_self");
  const { data: target } = await ctx.admin.from("vendor_users").select("id, company_id").eq("id", id).maybeSingle();
  if (!target || target.company_id !== ctx.company!.id) return fail("not_found", 404);
  await ctx.admin.from("vendor_users").update({ status: "disabled" }).eq("id", id);
  await ctx.admin.from("vendor_sessions").delete().eq("vendor_user_id", id);
  return json({ ok: true });
}

const NO_PO_CATEGORY = "financial";
const NO_PO_SUBFOLDER = "invoices";

async function noPoProject(ctx: VendorContext, id: unknown): Promise<Row | null> {
  if (!ctx.company?.CanBillWithoutPO) return null;
  const pid = validProjectId(id);
  if (!pid) return null;
  const [project] = await awardedProjects(ctx, pid);
  return project && !project.locked ? project : null;
}

async function noPoInvoices(ctx: VendorContext) {
  const gate = needsCompany(ctx); if (gate) return gate;
  if (!ctx.company!.CanBillWithoutPO) return json({ ok: true, allowed: false, projects: [], invoices: [] });
  const projects = (await awardedProjects(ctx)).filter((p: Row) => !p.locked).map((p: Row) => ({ id: p.id, name: p.name }));
  const { data, error } = await ctx.admin.from("project_invoices")
    .select("id, project_id, invoice_number, total_due, invoice_date, approval_status, reject_note, paid, created_at")
    .eq("vendor_id", String(ctx.company!.id)).order("created_at", { ascending: false }).limit(100);
  if (error) throw error;
  const names = new Map(projects.map((p: Row) => [p.id, p.name]));
  return json({
    ok: true, allowed: true, projects,
    invoices: (data || []).map((r: Row) => ({ ...r, total_due: Number(r.total_due), project_name: names.get(r.project_id) || "" })),
  });
}

async function noPoUploadUrl(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const project = await noPoProject(ctx, body.project_id);
  if (!project) return fail("not_found", 404);
  const name = safeFileName(body.file_name);
  if (!/\.pdf$/i.test(name)) return fail("pdf_only");
  const path = `${project.id}/${NO_PO_CATEGORY}/${NO_PO_SUBFOLDER}/${Date.now()}-noPo-${ctx.company!.id}-${name}`;
  const { data, error } = await ctx.admin.storage.from(DOCS_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw error || new Error("no upload url");
  return json({ ok: true, bucket: DOCS_BUCKET, path, token: data.token, signed_url: data.signedUrl });
}

async function submitNoPoInvoice(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const project = await noPoProject(ctx, body.project_id);
  if (!project) return fail("not_found", 404);
  const invoiceNo = clean(body.invoice_number, 60);
  const total = Number(String(body.total ?? "").replace(/[$,\s]/g, ""));
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.invoice_date || "")) ? String(body.invoice_date) : null;
  const missing = [!invoiceNo && "invoice_number", !(Number.isFinite(total) && total > 0 && total < 1e10) && "total", !date && "invoice_date"].filter(Boolean);
  if (missing.length) return fail("missing_fields", 400, { fields: missing });
  const path = String(body.path || "");
  const prefix = `${project.id}/${NO_PO_CATEGORY}/${NO_PO_SUBFOLDER}/`;
  if (!path.startsWith(prefix) || !path.includes(`-noPo-${ctx.company!.id}-`) || path.includes("..")) return fail("missing_file", 400, { fields: ["file"] });
  if (!(await fileExists(ctx, DOCS_BUCKET, path))) return fail("missing_file", 400, { fields: ["file"] });

  const vendorName = companyName(ctx);
  const fileName = `${project.name} - ${vendorName} - ${invoiceNo}.pdf`.replace(/[\\/]/g, "-").slice(0, 200);
  const who = `${ctx.user.name || ctx.user.email} (${vendorName}, Vendor Portal)`;
  const { data: fileRow, error: fileError } = await ctx.admin.from("project_files").insert({
    project_id: project.id, category: NO_PO_CATEGORY, subfolder: NO_PO_SUBFOLDER, sub_subfolder: null,
    bucket: DOCS_BUCKET, storage_path: path, file_name: fileName, source: "invoice", uploaded_by_name: who,
  }).select("id").single();
  if (fileError) throw fileError;
  const { error } = await ctx.admin.from("project_invoices").insert({
    project_id: project.id, vendor_id: String(ctx.company!.id), vendor_name: vendorName,
    invoice_number: invoiceNo, total_due: Math.round(total * 100) / 100, invoice_date: date, paid: false,
    project_file_id: fileRow.id, approval_status: "submitted", source: "vendor_portal",
    submitted_by_vendor_user: ctx.user.id, submitted_by_name: who, created_by_name: who,
  });
  if (error) throw error;

  const { data: pmRows } = await ctx.admin.from("project_members").select("user_id").eq("project_id", project.id).in("role", ["project_manager", "project_admin"]);
  const authIds = (pmRows || []).map((r: Row) => r.user_id);
  const { data: pmStaff } = authIds.length ? await ctx.admin.from("staff_users").select("id").in("auth_user_id", authIds) : { data: [] };
  await notifyStaff(ctx.admin, (pmStaff || []).map((r: Row) => r.id), {
    title: "Invoice to review",
    message: `${vendorName} sent invoice ${invoiceNo} for ${formatMoney(total)} on ${project.name} (no PO).`,
    type: "vendor_document", link_url: `${STAFF_PORTAL_URL}/pages/project-accounting.html?id=${project.id}#invoices`, link_label: "Review",
  });
  return json({ ok: true });
}

type Access = { access: string; ids: number[]; label: string | null; at: string | null };

async function sharedFilesFor(ctx: VendorContext, projectId: string): Promise<Row[]> {
  const [files, folders] = await Promise.all([
    ctx.admin.from("project_files")
      .select("id, category, subfolder, sub_subfolder, file_name, created_at, vendor_access, vendor_company_ids, vendor_folder_label, vendor_shared_at")
      .eq("project_id", projectId),
    ctx.admin.from("project_folder_vendor_access")
      .select("category, subfolder, sub_subfolder, access, company_ids, label, updated_at")
      .eq("project_id", projectId),
  ]).then((rs) => rs.map(must));
  const byKey = new Map<string, Access>(folders.map((f: Row) => [
    `${f.category}|${f.subfolder || ""}|${f.sub_subfolder || ""}`,
    { access: f.access, ids: (f.company_ids || []).map(Number), label: f.label, at: f.updated_at },
  ]));
  const me = Number(ctx.company!.id);
  const out: Row[] = [];
  for (const f of files) {
    let rule: Access | undefined;
    if (f.vendor_access && f.vendor_access !== "inherit") {
      const folder = byKey.get(`${f.category}|${f.subfolder || ""}|${f.sub_subfolder || ""}`);
      rule = { access: f.vendor_access, ids: (f.vendor_company_ids || []).map(Number), label: f.vendor_folder_label || folder?.label || null, at: f.vendor_shared_at };
    } else {
      rule = byKey.get(`${f.category}|${f.subfolder || ""}|${f.sub_subfolder || ""}`)
        || (f.sub_subfolder ? byKey.get(`${f.category}|${f.subfolder || ""}|`) : undefined);
    }
    if (!rule) continue;
    if (!(rule.access === "all" || (rule.access === "some" && rule.ids.includes(me)))) continue;
    const created = String(f.created_at || "");
    const shared = rule.at && rule.at > created ? rule.at : created;
    out.push({ id: f.id, name: f.file_name, folder: rule.label || f.vendor_folder_label || "Files", added_at: created, shared_at: shared });
  }
  return out;
}

async function sharedFiles(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const id = validProjectId(body.project_id);
  const [project] = id ? await awardedProjects(ctx, id) : [];
  if (!project) return fail("not_found", 404);
  if (project.locked) return json({ ok: true, locked: true, folders: [], seen_at: null });
  const files = await sharedFilesFor(ctx, project.id);
  const { data: view } = await ctx.admin.from("vendor_file_views").select("seen_at")
    .eq("company_id", ctx.company!.id).eq("project_id", project.id).maybeSingle();
  if (!ctx.readOnly) {
    await ctx.admin.from("vendor_file_views").upsert({ company_id: ctx.company!.id, project_id: project.id, seen_at: new Date().toISOString() });
  }
  const seen = view?.seen_at || null;
  const groups = new Map<string, Row[]>();
  files.sort((a, b) => String(b.shared_at).localeCompare(String(a.shared_at))).forEach((f) => {
    if (!groups.has(f.folder)) groups.set(f.folder, []);
    groups.get(f.folder)!.push({ ...f, is_new: Boolean(seen) && f.shared_at > seen });
  });
  const folders = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([label, list]) => ({ label, files: list }));
  return json({ ok: true, locked: false, folders, seen_at: seen });
}

async function sharedFileUrl(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const id = validProjectId(body.project_id);
  const [project] = id ? await awardedProjects(ctx, id) : [];
  if (!project || project.locked) return fail("not_found", 404);
  const fileId = String(body.file_id || "");
  if (!(await sharedFilesFor(ctx, project.id)).some((f) => f.id === fileId)) return fail("not_found", 404);
  const { data: file } = await ctx.admin.from("project_files").select("bucket, storage_path, file_name").eq("id", fileId).eq("project_id", project.id).maybeSingle();
  if (!file) return fail("not_found", 404);
  const { data, error } = await ctx.admin.storage.from(file.bucket || DOCS_BUCKET).createSignedUrl(file.storage_path, LINK_SECONDS, { download: body.download ? file.file_name : undefined });
  if (error || !data) throw error || new Error("no url");
  return json({ ok: true, url: data.signedUrl, name: file.file_name });
}


const UPDATE_REQUEST_HOURS = 24;
async function requestUpdate(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const id = validProjectId(body.project_id);
  const [project] = id ? await awardedProjects(ctx, id) : [];
  if (!project) return fail("not_found", 404);
  if (!project.locked) return fail("already_open", 409);
  const last = project.review.update_requested_at;
  if (last && Date.now() - new Date(last).getTime() < UPDATE_REQUEST_HOURS * 3600 * 1000) {
    return json({ ok: true, already: true, update_requested_at: last });
  }
  const now = new Date().toISOString();
  const who = ctx.user.name || ctx.user.email || companyName(ctx);
  const { error } = await ctx.admin.from("project_vendor_reviews").upsert({
    project_id: project.id, company_id: ctx.company!.id,
    update_requested_at: now, update_requested_by_name: who, updated_at: now,
  }, { onConflict: "project_id,company_id" });
  if (error) throw error;
  const staff = await projectStaff(ctx, project);
  if (staff.length) {
    await notifyStaff(ctx.admin, staff, {
      title: "Vendor asked for an update",
      message: `${companyName(ctx)} (${who}) asked for an update on their paperwork for ${project.name}. If everything is done, release them on the project's Accounts page.`,
      type: "vendor_document",
      link_url: `${STAFF_PORTAL_URL}/pages/project-accounts.html?id=${project.id}`,
      link_label: "Open Accounts",
    });
  }
  return json({ ok: true, update_requested_at: now, notified: staff.length });
}

async function proposalUploadUrl(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const id = validProjectId(body.project_id);
  const [project] = id ? await awardedProjects(ctx, id) : [];
  if (!project) return fail("not_found", 404);
  if (!project.proposal_request) return fail("not_requested", 409);
  const name = safeFileName(body.file_name);
  if (!/\.pdf$/i.test(name)) return fail("pdf_only");
  const path = `${project.id}/${BIDS_CATEGORY}/${VENDOR_FILES_SUBFOLDER}/${Date.now()}-proposal-${ctx.company!.id}-${name}`;
  const { data, error } = await ctx.admin.storage.from(DOCS_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw error || new Error("no upload url");
  return json({ ok: true, bucket: DOCS_BUCKET, path, token: data.token, signed_url: data.signedUrl });
}

async function saveProposal(ctx: VendorContext, body: Row) {
  const gate = needsCompany(ctx); if (gate) return gate;
  const id = validProjectId(body.project_id);
  const [project] = id ? await awardedProjects(ctx, id) : [];
  if (!project) return fail("not_found", 404);
  if (!project.proposal_request) return fail("not_requested", 409);
  const path = String(body.path || "");
  const prefix = `${project.id}/${BIDS_CATEGORY}/${VENDOR_FILES_SUBFOLDER}/`;
  if (!path.startsWith(prefix) || !path.includes(`-proposal-${ctx.company!.id}-`) || path.includes("..")) return fail("missing_file", 400, { fields: ["file"] });
  if (!(await fileExists(ctx, DOCS_BUCKET, path))) return fail("missing_file", 400, { fields: ["file"] });

  const original = safeFileName(body.file_name || path.split("/").pop());
  const fileName = `${companyName(ctx)} - Proposal - ${original}`.replace(/[\\/]/g, "-").slice(0, 200);
  const { data: fileRow, error: fileError } = await ctx.admin.from("project_files").insert({
    project_id: project.id, category: BIDS_CATEGORY, subfolder: VENDOR_FILES_SUBFOLDER, sub_subfolder: null,
    bucket: DOCS_BUCKET, storage_path: path, file_name: fileName, source: "contract",
    uploaded_by_name: `${ctx.user.name || ctx.user.email} (${companyName(ctx)}, Vendor Portal)`,
  }).select("id").single();
  if (fileError) throw fileError;

  const { data: k, error: kErr } = await ctx.admin.from("project_vendor_contracts")
    .select("id, builder, proposal_requested_by").eq("project_id", project.id).eq("company_id", ctx.company!.id).maybeSingle();
  if (kErr) throw kErr;
  if (!k) return fail("not_requested", 409);
  const now = new Date().toISOString();
  const { error } = await ctx.admin.from("project_vendor_contracts").update({
    builder: { ...(k.builder || {}), proposal_file_id: fileRow.id }, proposal_received_at: now,
  }).eq("id", k.id);
  if (error) throw error;
  const inviteIds = project.scopes.map((sc: Row) => sc.invite_id).filter(Boolean);
  if (inviteIds.length) {
    const { error: invErr } = await ctx.admin.from("bid_invites").update({ proposal_file_id: fileRow.id }).in("id", inviteIds).is("proposal_file_id", null);
    if (invErr) throw invErr;
  }

  const staff = k.proposal_requested_by ? [k.proposal_requested_by] : await projectStaff(ctx, project);
  if (staff.length) {
    await notifyStaff(ctx.admin, staff, {
      title: "Proposal received",
      message: `${companyName(ctx)} uploaded their proposal for ${project.name}. It's in the contract as Exhibit E — open the contract to finish it.`,
      type: "vendor_document",
      link_url: `${STAFF_PORTAL_URL}/pages/project-accounts.html?id=${project.id}`,
      link_label: "Open Accounts",
    });
  }
  return json({ ok: true });
}

/* ---------- One login, many companies (2026-12-17) ----------
   Design canvas "Vendor Portal — multiple companies". Each vendor_users row
   is one person's membership in one company; a session points at one of
   them at a time (the "current company"). My Dashboard reads all of them.
   Members stay view only on their member companies, same as before. */

const BUSINESS_TYPES = ["llc", "corporation", "s_corporation", "partnership", "sole_proprietor"];
const DEFAULT_WIDGETS = ["companies", "actions", "invites", "pay", "projects"];
const ALL_WIDGETS = new Set([...DEFAULT_WIDGETS]);

async function readJson(res: Response): Promise<Row> {
  try { return await res.json(); } catch { return { ok: false }; }
}

// Everything My Dashboard shows, for every company this person is on.
async function dashboard(ctx: VendorContext) {
  const email = normalizeEmail(ctx.user.email);
  const list = await membershipsFor(ctx.admin, email);
  const companies = await Promise.all(list.map(async ({ user: m, company: c }) => {
    if (m.status !== "active" || !c) {
      let applied: Row = null;
      if (m.application_id) {
        const { data } = await ctx.admin.from("vendor_applications").select("legal_name, friendly_name, status, created_at").eq("id", m.application_id).maybeSingle();
        applied = data || null;
      }
      return {
        membership_id: m.id, company_id: null, status: "pending", role: m.role,
        name: applied ? (applied.friendly_name || applied.legal_name) : null, applied_at: applied?.created_at || m.created_at,
      };
    }
    const sub: VendorContext = { ...ctx, user: m, company: c };
    // Their role on THAT company decides what comes back.
    const none = Promise.resolve(json({ ok: false }));
    const [inv, proj, po] = await Promise.all([
      can(sub, "bidding") ? invites(sub) : none, projectsList(sub), can(sub, "accounting") ? posList(sub) : none,
    ].map((p) => p.then(readJson).catch(() => ({ ok: false }))));
    return {
      membership_id: m.id, company_id: c.id, status: "active", role: m.role, access: accessOf(m),
      name: c.FriendlyName || c.Name, legal_name: c.Name,
      current: m.id === ctx.user.id,
      added_by_name: m.added_by_name || null,
      new: m.role === "member" && !m.welcomed_at && Boolean(m.added_by_name),
      invites: inv.ok ? inv.invites : null,
      projects: proj.ok ? proj.projects : null,
      pos: po.ok ? po.pos : null,
      due: po.ok ? po.due || [] : [],
    };
  }));
  const { data: saved } = await ctx.admin.from("vendor_dashboard_layouts").select("widgets").eq("email", email).maybeSingle();
  const widgets = Array.isArray(saved?.widgets) ? saved!.widgets.filter((w: unknown) => ALL_WIDGETS.has(String(w))) : DEFAULT_WIDGETS;
  return json({ ok: true, companies, widgets, default_widgets: DEFAULT_WIDGETS });
}

// Point this session at another of the person's companies.
async function switchCompany(ctx: VendorContext, body: Row) {
  const companyId = Number(body.company_id);
  if (!Number.isFinite(companyId)) return fail("not_found", 404);
  if (ctx.company?.id === companyId) return json({ ok: true });
  const target = await findMembership(ctx.admin, normalizeEmail(ctx.user.email), companyId);
  if (!target || target.status !== "active") return fail("not_found", 404);
  const { error } = await ctx.admin.from("vendor_sessions").update({ vendor_user_id: target.id }).eq("id", ctx.sessionId);
  if (error) throw error;
  return json({ ok: true });
}

// Save the order of My Dashboard's widgets (per person, every device).
async function saveLayout(ctx: VendorContext, body: Row) {
  const widgets = (Array.isArray(body.widgets) ? body.widgets : []).map(String).filter((w: string) => ALL_WIDGETS.has(w));
  const unique = [...new Set(widgets)];
  const { error } = await ctx.admin.from("vendor_dashboard_layouts").upsert({
    email: normalizeEmail(ctx.user.email), widgets: unique, updated_at: new Date().toISOString(),
  });
  if (error) throw error;
  return json({ ok: true, widgets: unique });
}

// They've seen "<name> added you to <company>".
async function welcomeSeen(ctx: VendorContext, body: Row) {
  const companyId = Number(body.company_id);
  const m = Number.isFinite(companyId) ? await findMembership(ctx.admin, normalizeEmail(ctx.user.email), companyId) : null;
  if (m && !m.welcomed_at) await ctx.admin.from("vendor_users").update({ welcomed_at: new Date().toISOString() }).eq("id", m.id);
  return json({ ok: true });
}

// "Add another company": a new application with this person as its account
// holder. Leeward approves it like any new vendor (Vendor Applications).
async function addCompany(ctx: VendorContext, body: Row) {
  const u = ctx.user;
  const f = {
    legal_name: clean(body.legal_name, 200),
    friendly_name: clean(body.friendly_name, 200),
    street: clean(body.street, 200), suite: clean(body.suite, 60), city: clean(body.city, 100),
    state: clean(body.state, 2)?.toUpperCase() || null, zip: clean(body.zip, 10),
    business_type: BUSINESS_TYPES.includes(String(body.business_type)) ? String(body.business_type) : null,
    company_phone: clean(body.company_phone, 40),
    company_email: normalizeEmail(body.company_email) || null,
    website: clean(body.website, 200),
    mail_to_business: true,
    ssn_fid: clean(body.ssn_fid, 20),
    w9_path: clean(body.w9_path, 400),
    attest_authorized: body.attest_authorized === true,
    attest_accurate: body.attest_accurate === true,
  };
  const missing = Object.entries({
    legal_name: f.legal_name, friendly_name: f.friendly_name, business_type: f.business_type,
    company_phone: f.company_phone, company_email: f.company_email, street: f.street, city: f.city, state: f.state, zip: f.zip,
    ssn_fid: f.ssn_fid, w9_path: f.w9_path, attest_authorized: f.attest_authorized, attest_accurate: f.attest_accurate,
  }).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) return fail("missing_fields", 400, { fields: missing });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.company_email!)) return fail("bad_email", 400, { fields: ["company_email"] });
  if (!/^[0-9]{9}$/.test(f.ssn_fid!.replace(/[^0-9]/g, ""))) return fail("bad_tax_id", 400, { fields: ["ssn_fid"] });
  if (!f.w9_path!.startsWith("applications/") || f.w9_path!.includes("..")) return fail("missing_fields", 400, { fields: ["w9_path"] });
  const folder = f.w9_path!.split("/").slice(0, -1).join("/");
  const fileName = f.w9_path!.split("/").pop();
  const { data: listed } = await ctx.admin.storage.from("company-w9s").list(folder, { search: fileName });
  if (!(listed || []).some((o: Row) => o.name === fileName)) return fail("w9_missing", 400, { fields: ["w9_path"] });

  // One waiting application at a time per person.
  const email = normalizeEmail(u.email);
  const waiting = (await membershipsFor(ctx.admin, email)).some(({ user: m }) => m.status === "pending" && !m.company_id);
  if (waiting) return fail("already_pending", 409);

  const name = String(u.name || "").trim();
  const [first, ...rest] = name.split(/\s+/);
  const { data: application, error: appError } = await ctx.admin.from("vendor_applications").insert({
    ...f,
    contact_first_name: first || null, contact_last_name: rest.join(" ") || null, contact_name: name || null,
    contact_title: u.title || null, contact_email: email, contact_phone: u.phone || null,
    language: lang(u.language),
    terms_version: clean(body.terms_version, 40) || "accepted-with-existing-login",
    terms_accepted_at: new Date().toISOString(), terms_accepted_ip: clean(body._ip, 80),
  }).select().single();
  if (appError) throw appError;

  const { error: userError } = await ctx.admin.from("vendor_users").insert({
    email, name: u.name || null, title: u.title || null, phone: u.phone || null,
    company_id: null, application_id: application.id, role: "holder", status: "pending",
    language: lang(u.language), added_by: "add_company", welcomed_at: new Date().toISOString(),
  });
  if (userError) throw userError;

  const approvers = await staffWithPermission(ctx.admin, "vendors.approve_applications");
  await notifyStaff(ctx.admin, approvers.map((s: Row) => s.id), {
    title: "New vendor application",
    message: `${f.legal_name} applied for Vendor Portal access (${u.name || email}, ${email}). ${u.name || "This person"} already has a login on another vendor.`,
    type: "vendor_application",
    link_url: `${STAFF_PORTAL_URL}/pages/vendors.html?applications=1`,
    link_label: "Review it",
  });
  return json({ ok: true });
}


const ACTIONS: Record<string, (ctx: VendorContext, body: Row) => Promise<Response>> = {
  me, set_language: setLanguage, update_me: updateMe, invites, invite, file_url: fileUrl, respond,
  bid_upload_url: bidUploadUrl, submit_bid: submitBid, invite_group: inviteGroup, respond_group: respondGroup, submit_bids: submitBids, split_answer: splitAnswer, profile, update_company: updateCompany,
  doc_upload_url: docUploadUrl, save_doc: saveDoc,
  projects: projectsList, project: projectOne, project_coi_upload_url: projectCoiUploadUrl,
  save_project_coi: saveProjectCoi, project_file_url: projectFileUrl, sign_contract: signContract, doc_url: docUrl, team_add: teamAdd, team_remove: teamRemove, team_update: teamUpdate, team_resend: teamResend, setup_save: setupSave, notes_seen: notesSeen,
  ...PO_ACTIONS,
  no_po_invoices: noPoInvoices, no_po_upload_url: noPoUploadUrl, submit_no_po_invoice: submitNoPoInvoice,
  shared_files: sharedFiles, shared_file_url: sharedFileUrl,
  request_update: requestUpdate,
  schedule_seen: scheduleSeen,
  proposal_upload_url: proposalUploadUrl, save_proposal: saveProposal,
  dashboard, switch_company: switchCompany, save_layout: saveLayout, welcome_seen: welcomeSeen, add_company: addCompany,
};

const WRITE_ACTIONS = new Set([
  "set_language", "update_me", "respond", "bid_upload_url", "submit_bid", "respond_group", "submit_bids", "split_answer", "update_company",
  "doc_upload_url", "save_doc", "project_coi_upload_url", "save_project_coi",
  "sign_contract", "team_add", "team_remove", "team_update", "team_resend", "setup_save", "notes_seen", "request_update", "schedule_seen",
  "proposal_upload_url", "save_proposal", "save_layout", "welcome_seen", "add_company",
  ...PO_WRITE_ACTIONS, "no_po_upload_url", "submit_no_po_invoice",
]);

// Which role may call what (2026-12-29). The account holder may call
// everything. Anything not listed here is refused for a teammate, so a new
// action stays closed until someone decides who it's for.
const EVERYONE = ["company", "bidding", "accounting", "field"];
const ROLE_ACTIONS: Record<string, string[]> = {
  // The person's own things
  me: EVERYONE, set_language: EVERYONE, update_me: EVERYONE, dashboard: EVERYONE, switch_company: EVERYONE,
  save_layout: EVERYONE, welcome_seen: EVERYONE, add_company: EVERYONE, notes_seen: EVERYONE,
  // Answers trimmed to the role (lockedView, profile, projectFileUrl)
  profile: EVERYONE, projects: EVERYONE, project: EVERYONE, project_file_url: ["company", "bidding"],
  update_company: ["company"], doc_upload_url: ["company"], save_doc: ["company"], doc_url: ["company"],
  project_coi_upload_url: ["company"], save_project_coi: ["company"],
  invites: ["bidding"], invite: ["bidding"], file_url: ["bidding"], respond: ["bidding"], bid_upload_url: ["bidding"], submit_bid: ["bidding"],
  invite_group: ["bidding"], respond_group: ["bidding"], submit_bids: ["bidding"], split_answer: ["bidding"],
  sign_contract: ["bidding"], proposal_upload_url: ["bidding"], save_proposal: ["bidding"],
  request_update: ["bidding", "company"],
  ...Object.fromEntries(Object.keys(PO_ACTIONS).map((a) => [a, ["accounting"]])),
  no_po_invoices: ["accounting"], no_po_upload_url: ["accounting"], submit_no_po_invoice: ["accounting"],
  shared_files: ["field"], shared_file_url: ["field"],
};
function mayCall(ctx: VendorContext, action: string): boolean {
  const access = accessOf(ctx.user);
  return access === "holder" || (ROLE_ACTIONS[action] || []).includes(access);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);
  let body: Row;
  try { body = await req.json(); } catch { return json({ ok: false, error: "Invalid JSON body" }, 400); }
  const action = String(body?.action || "");
  const handler = ACTIONS[action];
  if (!handler) return json({ ok: false, error: `Unknown action "${action}"` }, 400);
  try {
    const auth = await requireVendor(body.session);
    if (auth.error) return auth.error;
    if (auth.ctx.readOnly && WRITE_ACTIONS.has(action)) return json({ ok: false, error: "view_only" }, 403);
    if (!mayCall(auth.ctx, action)) return json({ ok: false, error: "no_access" }, 403);
    body._ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || req.headers.get("cf-connecting-ip") || null;
    return await handler(auth.ctx, body);
  } catch (error) {
    console.error(`vendor-api ${action} failed:`, error);
    return json({ ok: false, error: "server_error" }, 500);
  }
});
