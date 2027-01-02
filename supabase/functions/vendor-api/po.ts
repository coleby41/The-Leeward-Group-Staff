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

async function loadPo(ctx: VendorContext, id: unknown): Promise<Row | null> {
  if (!ctx.company || !isId(id)) return null;
  const { data } = await ctx.admin.from("purchase_orders").select("*").eq("id", String(id)).eq("company_id", ctx.company.id).maybeSingle();
  return data && VISIBLE.includes(data.status) ? data : null;
}

export function buildingLabels(numbers: unknown, qty: number): string[] {
  const nums = String(numbers || "").split(/[,;.\s]+/).map((x) => x.trim()).filter(Boolean);
  if (nums.length && nums.length === qty) return nums.map((n) => "Bldg " + n);
  if (qty <= 1) return [""];
  return Array.from({ length: qty }, (_, i) => "Bldg #" + (i + 1));
}

const retPctOf = (l: Row, po: Row) => (l.retainage_pct != null ? Number(l.retainage_pct) : Number(po.retainage_pct) || 0);

async function poLines(ctx: VendorContext, po: Row) {
  const [lines, changes, prs] = await Promise.all([
    rows(ctx.admin.from("po_lines").select("*").eq("po_id", po.id).order("sort_order")),
    rows(ctx.admin.from("po_line_changes").select("po_line_id, kind, ref_number, amount, note, created_at").eq("po_id", po.id).order("created_at")),
    rows(ctx.admin.from("pay_requests").select("*").eq("po_id", po.id).order("request_number", { ascending: false })),
  ]);
  const prIds = prs.map((r) => r.id);
  const prl = prIds.length ? await rows(ctx.admin.from("pay_request_lines").select("pay_request_id, po_line_id, building_label, entered_as, amount, retainage_amount").in("pay_request_id", prIds)) : [];
  const counted = new Set(prs.filter((r) => BILLED.includes(r.status)).map((r) => r.id));
  const billedB = new Map<string, number>();
  const heldB = new Map<string, number>();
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
      kind: c.kind, amount: Number(c.amount), note: String(c.kind).startsWith("bc") ? null : c.note, at: c.created_at,   // a back charge note can name the other vendor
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

// An accepted schedule of values that hasn't been billed on turns into one PO for each building, so nobody bills on it.
const toPost = (p: Row, lines: Row[], prs: Row[]) => p.kind === "contract" && p.status === "active" && !prs.length && lines.every((l) => l.is_retention || (l.cost_code && l.group_key));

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
    .eq("company_id", ctx.company.id).in("kind", ["contract", "manual"]).in("status", VISIBLE).order("created_at", { ascending: false }));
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
      to_post: toPost(p, lines, prs),
      needs_you: p.status === "sov_sent" || prs.some((r) => r.status === "rejected" && r.request_number === Math.max(...prs.map((x) => x.request_number))),
      sov_sent_at: p.sov_sent_at || null,
      ...paySummary(lines, prs),
    });
  }
  const built = await builtPos(ctx);
  return json({ ok: true, pos: [...out, ...built.sums], due: built.due });
}

// Building POs for Home and the dashboards: one line of totals for each project (built: true),
// and what needs the vendor: draws sent back or answered, and VPOs to sign.
async function builtPos(ctx: VendorContext): Promise<{ sums: Row[]; due: Row[] }> {
  const co = ctx.company!.id;
  const { data: any, error } = await ctx.admin.from("purchase_orders").select("id").eq("company_id", co).eq("kind", "building").eq("status", "active").limit(1);
  if (error || !any?.length) return { sums: [], due: [] };
  const { data: reviews } = await ctx.admin.from("project_vendor_reviews").select("project_id, approved_at").eq("company_id", co);
  const open = (reviews || []).filter((r: Row) => r.approved_at).map((r: Row) => r.project_id);
  if (!open.length) return { sums: [], due: [] };
  const { data: projects } = await ctx.admin.from("projects").select("id, name").in("id", open);
  const names = new Map((projects || []).map((p: Row) => [p.id, p.name])), due: Row[] = [], sums: Row[] = [];
  const yearOf = (v: unknown) => new Date(v as string).toLocaleDateString("en-US", { timeZone: "America/New_York", year: "numeric" });
  const add = (l: Row[]) => r2(l.reduce((s, d) => s + Number(d.asked_net || 0), 0));
  for (const id of open) {
    const list = await buildingPos(ctx, id), before = due.length;
    for (const p of list) {
      for (const v of p.vpos || []) if (v.status === "sent") due.push({ what: "vpo", po_id: p.id, number: v.number, note: v.what, at: v.made_at, project_name: names.get(id) });
      for (const d of p.draws) if (["rejected", "answered"].includes(d.state)) due.push({ what: d.state, po_id: p.id, po_number: p.po_number, draw: d.retention ? "" : d.step, note: d.note, at: d.sent_back_at, project_name: names.get(id) });
    }
    if (!list.length) continue;
    const all: Row[] = list.flatMap((p: Row) => p.draws), paid = all.filter((d) => d.state === "paid"), going = all.filter((d) => BILLED.includes(d.state) && d.state !== "paid");
    const last = paid.slice().sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at)))[0];
    sums.push({
      id: `built-${id}`, built: true, po_number: "", kind: "building", title: "", status: "active", project_id: id, project_name: names.get(id) || "",
      current: r2(list.reduce((s: number, p: Row) => s + Number(p.total || 0), 0)), billed: r2([...paid, ...going].reduce((s, d) => s + Number(d.retention ? 0 : d.asked_full || 0), 0)),
      open_requests: going.length, needs_you: due.length > before, due: due.length - before, paid: add(paid), paid_this_year: add(paid.filter((d) => d.paid_at && yearOf(d.paid_at) === yearOf(new Date().toISOString()))),
      waiting: add(going), retainage_held: r2([...paid, ...going].reduce((s, d) => s + Number(d.retention ? 0 : d.held || 0), 0)), sent_back: null,
      last_paid: last ? { number: "", amount: Number(last.asked_net || 0), at: last.paid_at, check_number: last.check || null } : null,
    });
  }
  return { sums, due };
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
      to_post: toPost(p, lines, prs),
      can_bill: p.status === "active" && !toPost(p, lines, prs) && !prs.some((r) => ["submitted", "pm_approved"].includes(r.status)),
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
  if (toPost(p, lines, prs)) return fail("not_posted", 409);
  if (prs.some((r) => ["submitted", "pm_approved"].includes(r.status))) return fail("one_open", 409);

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
  const retainage = r2(out.reduce((s, l) => s + l.retainage_amount, 0));

  let deduction = 0;
  const notes: string[] = [];
  for (const l of lines.filter((x) => !x.is_retention)) {
    const overBilled = r2(l.billed - l.current);
    if (overBilled > 0 && l.history.some((h: Row) => h.kind === "bc")) {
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

// ---------- POs for one building: approve a draw, sign a VPO (2027-01-01) ----------
// Amounts and statuses come from building_pos_raw() in Postgres, the same numbers Leeward sees.
const SAFE_DRAW = ({ budget_line_id: _b, draw_id: _d, ...d }: Row) => d;
const out = (p: Row) => ({ ...p, draws: (p.draws || []).map(SAFE_DRAW) });
async function buildingPos(ctx: VendorContext, project: string, po: string | null = null): Promise<Row[]> {
  const { data, error } = await ctx.admin.rpc("building_pos_raw", { p_project: project, p_company: ctx.company!.id, p_po: po });
  if (error) { if (/building_pos_raw/.test(error.message || "")) return []; throw error; }
  return (data || []).map(out);
}
// The project opens once Leeward approves their paperwork, signed contract included.
async function opened(ctx: VendorContext, project: string): Promise<boolean> {
  const { data } = await ctx.admin.from("project_vendor_reviews").select("approved_at").eq("project_id", project).eq("company_id", ctx.company!.id).maybeSingle();
  return Boolean(data?.approved_at);
}
const insured = (c: Row) => Boolean(c.COIExempt) || (c.COIExpiresOn && String(c.COIExpiresOn).slice(0, 10) >= new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()));

export async function billing(ctx: VendorContext, body: Row): Promise<Response> {
  if (!ctx.company) return fail("pending_approval", 403);
  if (!isId(body.project_id)) return fail("not_found", 404);
  const ok = await opened(ctx, String(body.project_id));
  return json({ ok: true, insured: insured(ctx.company), pos: ok ? await buildingPos(ctx, String(body.project_id)) : [] });
}

export async function drawPo(ctx: VendorContext, body: Row): Promise<Response> {
  if (!ctx.company || !isId(body.id)) return fail("not_found", 404);
  const { data: p } = await ctx.admin.from("purchase_orders").select("id, project_id, company_id, kind").eq("id", String(body.id)).maybeSingle();
  if (!p || p.kind !== "building" || String(p.company_id) !== String(ctx.company.id) || !(await opened(ctx, p.project_id))) return fail("not_found", 404);
  const [[po], hist, { data: project }, { data: pm }] = await Promise.all([
    buildingPos(ctx, p.project_id, p.id), ctx.admin.rpc("po_history_raw", { p_po: p.id }),
    ctx.admin.from("projects").select("id, name, site_address, site_city, site_state, site_zip").eq("id", p.project_id).maybeSingle(),
    ctx.admin.from("project_members").select("user_id").eq("project_id", p.project_id).eq("role", "project_manager").limit(1),
  ]);
  if (!po) return fail("not_found", 404);
  const { data: staff } = pm?.length ? await ctx.admin.from("staff_users").select("full_name").eq("auth_user_id", pm[0].user_id).maybeSingle() : { data: null };
  // Who did it on Leeward's side shows as the step, not the person.
  const history = (hist.data || []).map((h: Row) => ({ ...h, who: h.side === "vendor" ? h.who : null, note: h.what === "change" ? String(h.note || "").split(":")[0] : ["unpaid", "voided", "restored"].includes(h.what) ? null : h.note }));
  return json({ ok: true, po, history, insured: insured(ctx.company), company: company(ctx), contact: staff?.full_name || null,
    project: { id: project?.id, name: project?.name || "", address: [project?.site_address, [project?.site_city, project?.site_state].filter(Boolean).join(", "), project?.site_zip].filter(Boolean).join(" ") } });
}

export async function drawAsk(ctx: VendorContext, body: Row): Promise<Response> {
  if (!ctx.company || !isId(body.draw_id)) return fail("not_found", 404);
  const wrong = body.wrong === true ? clean(body.comment, 1000) : null;
  if (body.wrong === true && !wrong) return fail("missing_fields", 400, { fields: ["comment"] });
  const { data: line } = await ctx.admin.from("po_lines").select("po_id").eq("id", String(body.draw_id)).maybeSingle();
  const { data: p } = line ? await ctx.admin.from("purchase_orders").select("*").eq("id", line.po_id).maybeSingle() : { data: null };
  if (!p || p.kind !== "building" || String(p.company_id) !== String(ctx.company.id) || !(await opened(ctx, p.project_id))) return fail("not_found", 404);
  const { data, error } = await ctx.admin.rpc("draw_ask", { p_line: String(body.draw_id), p_company: ctx.company.id, p_user: ctx.user.id, p_by: `${who(ctx)} (${company(ctx)})`, p_wrong: wrong });
  if (error) return fail(["not_found", "closed", "not_ready", "vpo_first"].find((c) => (error.message || "").includes(c)) || "server_error", 409);
  const { data: project } = await ctx.admin.from("projects").select("name").eq("id", p.project_id).maybeSingle();
  const where = `${data.draw} on ${data.po_number}, ${[data.part, String(data.building || "").replace(/^Bldg #?/, "Building ")].filter(Boolean).join(" - ")} (${project?.name || "project"})`;
  await notifyStaff(ctx.admin, await staffFor(ctx, p), {
    title: wrong ? "Vendor says the amount is wrong" : "Draw to approve",
    message: wrong ? `${company(ctx)} said the amount is wrong for ${where}: "${wrong}"` : `${company(ctx)} approved ${where} for ${formatMoney(data.net)}.`,
    type: "vendor_document", link_url: `${STAFF_PORTAL_URL}/pages/project-accounting.html?id=${p.project_id}#payreq`, link_label: "Review",
  });
  return json({ ok: true });
}

export async function vpoAnswer(ctx: VendorContext, body: Row): Promise<Response> {
  if (!ctx.company || !isId(body.id)) return fail("not_found", 404);
  const sign = body.sign === true, name = clean(body.name, 120), note = clean(body.comment, 1000);
  if (sign ? !name : !note) return fail("missing_fields", 400, { fields: [sign ? "name" : "comment"] });
  const { data: v } = await ctx.admin.from("po_vpos").select("po_id, project_id").eq("id", String(body.id)).maybeSingle();
  if (!v || !(await opened(ctx, v.project_id))) return fail("not_found", 404);
  const { data, error } = await ctx.admin.rpc("vpo_answer", { p_id: String(body.id), p_company: ctx.company.id, p_by: `${sign ? name : who(ctx)} (${company(ctx)})`, p_sign: sign, p_note: note });
  if (error) return fail(["not_found", "closed", "missing_fields"].find((c) => (error.message || "").includes(c)) || "server_error", 409);
  const { data: p } = await ctx.admin.from("purchase_orders").select("*").eq("id", v.po_id).maybeSingle();
  await notifyStaff(ctx.admin, await staffFor(ctx, p), {
    title: sign ? "VPO signed" : "Vendor said no to a VPO",
    message: `${company(ctx)} ${sign ? "signed" : "said no to"} VPO-${String(data.number).padStart(2, "0")} on ${data.po_number}, ${formatMoney(data.amount)}.${note ? ` "${note}"` : ""}`,
    type: "vendor_document", link_url: `${STAFF_PORTAL_URL}/pages/project-accounting.html?id=${v.project_id}#vpos`, link_label: "View VPOs",
  });
  return json({ ok: true });
}

export const PO_ACTIONS = {
  billing, draw_po: drawPo, draw_ask: drawAsk, vpo_answer: vpoAnswer,
  pos, po, sov_accept: sovAccept, sov_comment: sovComment,
  pay_request_upload_url: payRequestUploadUrl, submit_pay_request: submitPayRequest, pay_request_file_url: payRequestFileUrl,
};
export const PO_WRITE_ACTIONS = ["draw_ask", "vpo_answer", "sov_accept", "sov_comment", "pay_request_upload_url", "submit_pay_request"];
