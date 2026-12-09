// Vendor Portal -- purchase orders, schedules of values (SOV) and pay
// requests (2026-12-05, plan: claude/purchase-orders-sov-plan.md).
// Imported by index.ts. Every handler only sees the signed-in vendor's
// own company's POs.
//
//   pos                          every PO the vendor can see (not draft / void), all projects
//   po { id }                    one PO: lines (original, changes, current, billed),
//                                change history, pay requests
//   sov_accept { id }            accept the SOV (contract POs waiting on the vendor)
//   sov_comment { id, comment?, lines: [{ id, comment }] }
//                                send comments to Leeward instead of accepting
//   pay_request_upload_url { po_id, file_name }   upload slot for the invoice PDF
//   submit_pay_request { po_id, invoice_number?, path, file_name,
//                        lines: [{ id, entered_as: 'pct' | 'amount', value }] }
//   pay_request_file_url { id }  short-lived link to their own invoice PDF

import { formatMoney, json } from "../_shared/bid-common.ts";
import { type Row, type VendorContext, STAFF_PORTAL_URL, clean, notifyStaff, safeFileName } from "../_shared/vendor-common.ts";

const DOCS_BUCKET = "project-documents";
const FIN_CATEGORY = "financial";
const FIN_SUBFOLDER = "invoices";
const BILLED = ["submitted", "pm_approved", "approved", "paid"];
const VISIBLE = ["sov_sent", "active", "closed"];

const fail = (error: string, status = 400, extra: Row = {}) => json({ ok: false, error, ...extra }, status);
const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const isId = (v: unknown) => /^[0-9a-f-]{36}$/i.test(String(v || ""));
const who = (ctx: VendorContext) => ctx.user.name || ctx.user.email;
const company = (ctx: VendorContext) => ctx.company?.Name || "Your company";

async function rows(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const res = await q;
  if (res.error) throw res.error;
  return (res.data as Row[]) || [];
}

// The PO, if it belongs to this vendor's company and the vendor may see it.
async function loadPo(ctx: VendorContext, id: unknown): Promise<Row | null> {
  if (!ctx.company || !isId(id)) return null;
  const { data } = await ctx.admin.from("purchase_orders").select("*").eq("id", String(id)).eq("company_id", ctx.company.id).maybeSingle();
  return data && VISIBLE.includes(data.status) ? data : null;
}

// Building labels for a line's group: "3, 7, 8" with qty 3 -> Bldg 3, Bldg 7,
// Bldg 8. No numbers -> Bldg #1..n, or one unit ("") for a single building /
// site-wide group / manual PO item. Same rule as the staff page.
export function buildingLabels(numbers: unknown, qty: number): string[] {
  const nums = String(numbers || "").split(/[,;.\s]+/).map((x) => x.trim()).filter(Boolean);
  if (nums.length && nums.length === qty) return nums.map((n) => "Bldg " + n);
  if (qty <= 1) return [""];
  return Array.from({ length: qty }, (_, i) => "Bldg #" + (i + 1));
}

const retPctOf = (l: Row, po: Row) => (l.retainage_pct != null ? Number(l.retainage_pct) : Number(po.retainage_pct) || 0);

// Lines with original, change total, current and billed-to-date -- overall
// and per building -- plus, for Retention draws, what each building can
// release now (its retainage held, once every other draw in the group is 100%).
async function poLines(ctx: VendorContext, po: Row) {
  const [lines, changes, prs] = await Promise.all([
    rows(ctx.admin.from("po_lines").select("*").eq("po_id", po.id).order("sort_order")),
    rows(ctx.admin.from("po_line_changes").select("po_line_id, kind, ref_number, amount, note, created_at").eq("po_id", po.id).order("created_at")),
    rows(ctx.admin.from("pay_requests").select("*").eq("po_id", po.id).order("request_number", { ascending: false })),
  ]);
  const prIds = prs.map((r) => r.id);
  const prl = prIds.length ? await rows(ctx.admin.from("pay_request_lines").select("pay_request_id, po_line_id, building_label, entered_as, amount, retainage_amount").in("pay_request_id", prIds)) : [];
  const counted = new Set(prs.filter((r) => BILLED.includes(r.status)).map((r) => r.id));
  const billedB = new Map<string, number>();     // line|bldg -> billed
  const heldB = new Map<string, number>();       // group|bldg -> retainage held (less released)
  const lineById = new Map(lines.map((l) => [l.id, l]));
  const gk = (l: Row) => l.group_key || l.id;
  prl.forEach((r) => {
    if (!counted.has(r.pay_request_id)) return;
    const l = lineById.get(r.po_line_id); if (!l) return;
    const k = `${r.po_line_id}|${r.building_label || ""}`;
    billedB.set(k, (billedB.get(k) || 0) + Number(r.amount));
    const hk = `${gk(l)}|${r.building_label || ""}`;
    heldB.set(hk, (heldB.get(hk) || 0) + Number(r.retainage_amount || 0) - (r.entered_as === "retention" ? Number(r.amount) : 0));
  });
  const out = lines.map((l) => {
    const history = changes.filter((c) => c.po_line_id === l.id).map((c) => ({
      ref: c.ref_number || ({ vpo: "Change order", bc: "Back charge", bc_credit: "Back charge", adjust: "Change" } as Row)[c.kind],
      kind: c.kind, amount: Number(c.amount), note: c.note, at: c.created_at,
    }));
    const change = r2(history.reduce((s, c) => s + c.amount, 0));
    const current = r2(Number(l.original_amount) + change);
    const qty = Math.max(1, Number(l.building_qty) || 1);
    const labels = buildingLabels(l.building_numbers, qty);
    const unit = r2(current / labels.length);
    const billed_by: Row = {};
    labels.forEach((b) => { billed_by[b] = r2(billedB.get(`${l.id}|${b}`) || 0); });
    return {
      id: l.id, sort_order: l.sort_order, description: l.description, cost_code: l.cost_code, qty: l.qty, unit: l.unit, unit_cost: l.unit_cost,
      group_key: gk(l), group_name: l.group_name, building_type: l.building_type, building_numbers: l.building_numbers, group_note: l.group_note,
      step_no: l.step_no, is_retention: Boolean(l.is_retention), retainage_pct: retPctOf(l, po),
      original_amount: Number(l.original_amount), change, current, unit_amount: unit, buildings: labels, billed_by,
      billed: r2(labels.reduce((s, b) => s + billed_by[b], 0)), vendor_comment: l.vendor_comment, history,
      release: {} as Row,
    };
  });
  // Retention: per building, available once the group's other draws are all 100%.
  out.filter((l) => l.is_retention).forEach((r) => {
    const steps = out.filter((l) => l.group_key === r.group_key && !l.is_retention);
    r.buildings.forEach((b) => {
      const done = steps.length > 0 && steps.every((s) => (s.billed_by[b] ?? 0) >= s.unit_amount - 0.01);
      const held = r2(heldB.get(`${r.group_key}|${b}`) || 0);
      r.release[b] = { ready: done && held > 0, held };
    });
    r.current = r2(Object.values(r.release).reduce((s: number, x: Row) => s + x.held, 0) + r.billed);
  });
  return { lines: out, prs };
}

function prOut(r: Row) {
  return {
    id: r.id, number: r.request_number, status: r.status, submitted_at: r.submitted_at, invoice_number: r.invoice_number,
    gross: Number(r.gross_amount), retainage: Number(r.retainage_amount), deduction: Number(r.deduction_amount), deduction_note: r.deduction_note,
    net: Number(r.net_amount), reject_note: r.status === "rejected" ? r.reject_note : null, paid_at: r.paid_at, check_number: r.check_number,
    has_file: Boolean(r.invoice_file_id),
  };
}

// Money summary for one PO, for the vendor Home page (2026-12-08).
// paid / paid_this_year: net of paid pay requests. waiting: net of requests
// Leeward hasn't paid yet. retainage_held: held on billed work, less released.
// last_paid: the newest paid request. sent_back: the newest request, if Leeward returned it.
function paySummary(lines: Row[], prs: Row[]) {
  const year = new Date().toLocaleDateString("en-US", { timeZone: "America/New_York", year: "numeric" });
  const yearOf = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", year: "numeric" });
  const paid = prs.filter((r) => r.status === "paid");
  const sum = (list: Row[]) => r2(list.reduce((s, r) => s + Number(r.net_amount || 0), 0));
  const last = paid.filter((r) => r.paid_at).sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at)))[0];
  const newest = prs.length ? prs.reduce((a, b) => (b.request_number > a.request_number ? b : a)) : null;
  const held = lines.filter((l) => l.is_retention)
    .reduce((s, l) => s + Object.values(l.release as Row).reduce((t: number, x: Row) => t + Number(x.held || 0), 0), 0);
  return {
    paid: sum(paid),
    paid_this_year: sum(paid.filter((r) => r.paid_at && yearOf(r.paid_at) === year)),
    waiting: sum(prs.filter((r) => ["submitted", "pm_approved", "approved"].includes(r.status))),
    retainage_held: r2(held),
    last_paid: last ? { number: last.request_number, amount: Number(last.net_amount || 0), at: last.paid_at, check_number: last.check_number || null } : null,
    sent_back: newest && newest.status === "rejected" ? { number: newest.request_number, note: newest.reject_note || "", at: newest.rejected_at || newest.updated_at || null } : null,
  };
}

export async function pos(ctx: VendorContext): Promise<Response> {
  if (!ctx.company) return fail("pending_approval", 403);
  const list = await rows(ctx.admin.from("purchase_orders").select("id, project_id, po_number, kind, title, status, retainage_pct, tax_pct, sov_sent_at, sov_accepted_at")
    .eq("company_id", ctx.company.id).in("status", VISIBLE).order("created_at", { ascending: false }));
  const projectIds = [...new Set(list.map((p) => p.project_id))];
  const projects = projectIds.length ? await rows(ctx.admin.from("projects").select("id, name").in("id", projectIds)) : [];
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const out = [];
  for (const p of list) {
    const { lines, prs } = await poLines(ctx, p);
    const current = r2(lines.filter((l) => !l.is_retention).reduce((s, l) => s + l.current, 0));
    const billed = r2(lines.filter((l) => !l.is_retention).reduce((s, l) => s + l.billed, 0));
    out.push({
      id: p.id, po_number: p.po_number, kind: p.kind, title: p.title, status: p.status, project_id: p.project_id, project_name: names.get(p.project_id) || "",
      current, billed, open_requests: prs.filter((r) => ["submitted", "pm_approved"].includes(r.status)).length,
      needs_you: p.status === "sov_sent" || prs.some((r) => r.status === "rejected" && r.request_number === Math.max(...prs.map((x) => x.request_number))),
      // Vendor Home (2026-12-08): what's been paid, what's waiting, retainage held.
      ...paySummary(lines, prs),
    });
  }
  return json({ ok: true, pos: out });
}

export async function po(ctx: VendorContext, body: Row): Promise<Response> {
  const p = await loadPo(ctx, body.id);
  if (!p) return fail("not_found", 404);
  const [{ lines, prs }, { data: project }] = await Promise.all([
    poLines(ctx, p),
    ctx.admin.from("projects").select("id, name, site_address, site_city, site_state").eq("id", p.project_id).maybeSingle(),
  ]);
  const current = r2(lines.filter((l) => !l.is_retention).reduce((s, l) => s + l.current, 0));
  const billed = r2(lines.filter((l) => !l.is_retention).reduce((s, l) => s + l.billed, 0));
  return json({
    ok: true,
    po: {
      id: p.id, po_number: p.po_number, kind: p.kind, title: p.title, status: p.status, retainage_pct: Number(p.retainage_pct), tax_pct: Number(p.tax_pct),
      needed_by: p.needed_by, ship_to: p.ship_to, notes: p.notes, sov_sent_at: p.sov_sent_at, sov_accepted_at: p.sov_accepted_at,
      sov_accepted_by_name: p.sov_accepted_by_name, vendor_comment: p.vendor_comment, vendor_commented_at: p.vendor_commented_at,
      original: r2(lines.filter((l) => !l.is_retention).reduce((s, l) => s + l.original_amount, 0)), current, billed,
      can_bill: p.status === "active" && !prs.some((r) => ["submitted", "pm_approved"].includes(r.status)),
      waiting_on_leeward: prs.some((r) => ["submitted", "pm_approved"].includes(r.status)),
    },
    project: project ? { id: project.id, name: project.name } : null,
    lines,
    pay_requests: prs.map(prOut),
  });
}

async function staffFor(ctx: VendorContext, p: Row): Promise<string[]> {
  const { data: pmRows } = await ctx.admin.from("project_members").select("user_id").eq("project_id", p.project_id).in("role", ["project_manager", "project_admin"]);
  const authIds = (pmRows || []).map((r: Row) => r.user_id);
  const { data: pmStaff } = authIds.length ? await ctx.admin.from("staff_users").select("id").in("auth_user_id", authIds) : { data: [] };
  const ids = new Set<string>((pmStaff || []).map((r: Row) => r.id));
  if (p.created_by) ids.add(p.created_by);
  return [...ids];
}

export async function sovAccept(ctx: VendorContext, body: Row): Promise<Response> {
  const p = await loadPo(ctx, body.id);
  if (!p) return fail("not_found", 404);
  if (p.status !== "sov_sent") return fail("wrong_status", 409);
  const now = new Date().toISOString();
  const { error } = await ctx.admin.from("purchase_orders").update({
    status: "active", sov_accepted_at: now, sov_accepted_by_name: `${who(ctx)} (${company(ctx)})`,
  }).eq("id", p.id).eq("status", "sov_sent");
  if (error) throw error;
  // Comments are answered by accepting.
  await ctx.admin.from("po_lines").update({ vendor_comment: null, vendor_commented_at: null }).eq("po_id", p.id);
  await notifyStaff(ctx.admin, await staffFor(ctx, p), {
    title: "SOV accepted",
    message: `${company(ctx)} accepted the schedule of values on ${p.po_number}. The contract can be generated now.`,
    type: "vendor_document", link_url: `${STAFF_PORTAL_URL}/pages/project-accounting.html?id=${p.project_id}#po`, link_label: "View PO",
  });
  return json({ ok: true });
}

export async function sovComment(ctx: VendorContext, body: Row): Promise<Response> {
  const p = await loadPo(ctx, body.id);
  if (!p) return fail("not_found", 404);
  if (p.status !== "sov_sent") return fail("wrong_status", 409);
  const given: Row[] = Array.isArray(body.lines) ? body.lines : [];
  const overall = clean(body.comment, 2000);
  const ids = (await rows(ctx.admin.from("po_lines").select("id").eq("po_id", p.id))).map((l) => l.id);
  const now = new Date().toISOString();
  let count = overall ? 1 : 0;
  for (const g of given) {
    if (!ids.includes(String(g.id))) return fail("bad_line", 400);
    const text = clean(g.comment, 1000);
    const { error } = await ctx.admin.from("po_lines").update({ vendor_comment: text, vendor_commented_at: text ? now : null }).eq("id", String(g.id));
    if (error) throw error;
    if (text) count++;
  }
  if (!count) return fail("missing_fields", 400, { fields: ["comment"] });
  const { error } = await ctx.admin.from("purchase_orders").update({ vendor_comment: overall, vendor_commented_at: now }).eq("id", p.id);
  if (error) throw error;
  await notifyStaff(ctx.admin, await staffFor(ctx, p), {
    title: "SOV comments from vendor",
    message: `${company(ctx)} left ${count} comment${count === 1 ? "" : "s"} on the schedule of values for ${p.po_number}.`,
    type: "vendor_document", link_url: `${STAFF_PORTAL_URL}/pages/project-accounting.html?id=${p.project_id}#po`, link_label: "View PO",
  });
  return json({ ok: true });
}

function prPrefix(p: Row): string {
  return `${p.project_id}/${FIN_CATEGORY}/${FIN_SUBFOLDER}/`;
}

export async function payRequestUploadUrl(ctx: VendorContext, body: Row): Promise<Response> {
  const p = await loadPo(ctx, body.po_id);
  if (!p) return fail("not_found", 404);
  if (p.status !== "active") return fail("wrong_status", 409);
  const name = safeFileName(body.file_name);
  if (!/\.pdf$/i.test(name)) return fail("pdf_only");
  const path = `${prPrefix(p)}${Date.now()}-payreq-${p.id.slice(0, 8)}-${name}`;
  const { data, error } = await ctx.admin.storage.from(DOCS_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw error || new Error("no upload url");
  return json({ ok: true, bucket: DOCS_BUCKET, path, token: data.token, signed_url: data.signedUrl });
}

async function fileThere(ctx: VendorContext, path: string): Promise<boolean> {
  const folder = path.split("/").slice(0, -1).join("/");
  const name = path.split("/").pop();
  const { data } = await ctx.admin.storage.from(DOCS_BUCKET).list(folder, { search: name });
  return (data || []).some((o: Row) => o.name === name);
}

export async function submitPayRequest(ctx: VendorContext, body: Row): Promise<Response> {
  const p = await loadPo(ctx, body.po_id);
  if (!p) return fail("not_found", 404);
  if (p.status !== "active") return fail("wrong_status", 409);
  const { lines, prs } = await poLines(ctx, p);
  if (prs.some((r) => ["submitted", "pm_approved"].includes(r.status))) return fail("one_open", 409);

  // Lines: [{ id, buildings: ['Bldg 7', ...] (blank = every building),
  //           entered_as: 'pct' | 'amount' | 'retention', value }]
  // % / $ are for ONE building and apply to each building picked.
  // 'retention' releases each picked building's retainage held on that
  // group (only once its other draws are 100%).
  const given: Row[] = Array.isArray(body.lines) ? body.lines : [];
  const out: Row[] = [];
  for (const g of given) {
    const line = lines.find((l) => l.id === String(g.id));
    if (!line) return fail("bad_line", 400);
    const picked: string[] = Array.isArray(g.buildings) && g.buildings.length ? g.buildings.map(String) : line.buildings;
    if (picked.some((b) => !line.buildings.includes(b))) return fail("bad_line", 400);
    if (line.is_retention || g.entered_as === "retention") {
      if (!line.is_retention) return fail("bad_line", 400);
      for (const b of picked) {
        const rel = line.release[b];
        if (!rel || !rel.ready) return fail("retention_not_ready", 400, { fields: [line.id] });
        out.push({ po_line_id: line.id, building_label: b, entered_as: "retention", entered_value: 100, amount: rel.held, retainage_amount: 0 });
      }
      continue;
    }
    const raw = String(g.value ?? "").replace(/[$,%\s]/g, "");
    if (raw === "") continue;
    const value = Number(raw);
    const asPct = g.entered_as === "pct";
    if (!Number.isFinite(value) || value <= 0 || (asPct ? value > 1000 : value > 999999999)) return fail("bad_amount", 400, { fields: [line.id] });
    const amount = asPct ? r2(line.unit_amount * value / 100) : r2(value);
    if (amount <= 0) continue;
    for (const b of picked) {
      out.push({ po_line_id: line.id, building_label: b, entered_as: asPct ? "pct" : "amount", entered_value: value, amount,
        retainage_amount: r2(amount * line.retainage_pct / 100) });
    }
  }
  if (!out.length) return fail("nothing_billed", 400, { fields: ["lines"] });

  const path = String(body.path || "");
  if (!path.startsWith(prPrefix(p)) || !path.includes(`-payreq-${p.id.slice(0, 8)}-`) || path.includes("..")) return fail("missing_file", 400, { fields: ["file"] });
  if (!(await fileThere(ctx, path))) return fail("missing_file", 400, { fields: ["file"] });

  let gross = r2(out.reduce((s, l) => s + l.amount, 0));
  if (p.kind === "manual" && Number(p.tax_pct)) gross = r2(gross * (1 + Number(p.tax_pct) / 100));
  // Retainage is per draw step (0% on material, 10% on labor...), worked out per row above.
  const retainage = r2(out.reduce((s, l) => s + l.retainage_amount, 0));

  // Back charges: if a line's current value is now below what was already
  // billed on it, the difference comes off this payment (plan, Dec 5).
  let deduction = 0;
  const notes: string[] = [];
  for (const l of lines.filter((x) => !x.is_retention)) {
    const overBilled = r2(l.billed - l.current);
    if (overBilled > 0 && l.history.some((h: Row) => h.kind === "bc")) {
      // Only deduct what hasn't been taken off an earlier payment already.
      deduction += overBilled; notes.push(l.description);
    }
  }
  const prevDeducted = r2(prs.filter((r) => BILLED.includes(r.status)).reduce((s, r) => s + Number(r.deduction_amount), 0));
  deduction = Math.max(0, r2(deduction - prevDeducted));
  const net = r2(gross - retainage - deduction);

  const { data: project } = await ctx.admin.from("projects").select("name").eq("id", p.project_id).maybeSingle();
  const original = safeFileName(body.file_name || path.split("/").pop());
  const number = (prs.reduce((m, r) => Math.max(m, r.request_number), 0) || 0) + 1;
  const invoiceNo = clean(body.invoice_number, 60);
  const fileName = `${project?.name || "Project"} - ${company(ctx)} - ${p.po_number} - Pay request ${number}${invoiceNo ? " - " + invoiceNo : ""}.pdf`.replace(/[\\/]/g, "-").slice(0, 200);
  const { data: fileRow, error: fileError } = await ctx.admin.from("project_files").insert({
    project_id: p.project_id, category: FIN_CATEGORY, subfolder: FIN_SUBFOLDER, sub_subfolder: null,
    bucket: DOCS_BUCKET, storage_path: path, file_name: fileName, source: "pay_request",
    uploaded_by_name: `${who(ctx)} (${company(ctx)}, Vendor Portal)`,
  }).select("id").single();
  if (fileError) throw fileError;

  const { data: pr, error } = await ctx.admin.from("pay_requests").insert({
    po_id: p.id, project_id: p.project_id, request_number: number, status: "submitted",
    invoice_number: invoiceNo, invoice_file_id: fileRow.id,
    gross_amount: gross, retainage_amount: retainage, deduction_amount: deduction,
    deduction_note: deduction ? `Back charge on ${notes.join(", ")}`.slice(0, 300) : null, net_amount: net,
    submitted_by_vendor_user: ctx.user.id, submitted_by_name: `${who(ctx)} (${company(ctx)})`,
  }).select("id").single();
  if (error) throw error;
  const ins = await ctx.admin.from("pay_request_lines").insert(out.map((l) => ({ ...l, pay_request_id: pr.id })));
  if (ins.error) { await ctx.admin.from("pay_requests").delete().eq("id", pr.id); throw ins.error; }

  await notifyStaff(ctx.admin, await staffFor(ctx, p), {
    title: "Pay request to review",
    message: `${company(ctx)} submitted pay request #${number} on ${p.po_number} for ${formatMoney(gross)} (${project?.name || "project"}).`,
    type: "vendor_document", link_url: `${STAFF_PORTAL_URL}/pages/project-accounting.html?id=${p.project_id}#payreq`, link_label: "Review",
  });
  return json({ ok: true, id: pr.id, number });
}

export async function payRequestFileUrl(ctx: VendorContext, body: Row): Promise<Response> {
  if (!ctx.company || !isId(body.id)) return fail("not_found", 404);
  const { data: r } = await ctx.admin.from("pay_requests").select("id, po_id, invoice_file_id").eq("id", String(body.id)).maybeSingle();
  if (!r || !(await loadPo(ctx, r.po_id)) || !r.invoice_file_id) return fail("not_found", 404);
  const { data: f } = await ctx.admin.from("project_files").select("bucket, storage_path, file_name").eq("id", r.invoice_file_id).maybeSingle();
  if (!f) return fail("not_found", 404);
  const { data, error } = await ctx.admin.storage.from(f.bucket || DOCS_BUCKET).createSignedUrl(f.storage_path, 600, body.download ? { download: f.file_name } : undefined);
  if (error || !data) throw error || new Error("no url");
  return json({ ok: true, url: data.signedUrl, file_name: f.file_name });
}

export const PO_ACTIONS = {
  pos, po, sov_accept: sovAccept, sov_comment: sovComment,
  pay_request_upload_url: payRequestUploadUrl, submit_pay_request: submitPayRequest, pay_request_file_url: payRequestFileUrl,
};
export const PO_WRITE_ACTIONS = ["sov_accept", "sov_comment", "pay_request_upload_url", "submit_pay_request"];
