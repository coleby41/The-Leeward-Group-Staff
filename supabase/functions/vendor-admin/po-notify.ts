// Purchase orders + pay requests: emails to the vendor (2026-12-05).
// Called from the staff portal (js/project-po.js) with the staff member's
// session. Allowed for anyone po_access() lets manage / approve on that
// project -- checked as the signed-in user, not with a workgroup permission,
// because the project's PM may not be in a workgroup that has po.manage.
//
//   { action: "po_notify", po_id, event: "sov_sent" | "po_sent" }
//   { action: "pay_request_notify", pay_request_id, decision: "approve" | "reject" | "paid" }

import { formatMoney, json, sendEmail, serviceClient, userClient } from "../_shared/bid-common.ts";
import { renderPlainVendorEmail } from "../_shared/bid-email.ts";
import { type Row, createLoginLink, lang } from "../_shared/vendor-common.ts";

const LINK_HOURS = 72;

async function canOnProject(req: Request, projectId: string, what: string[]): Promise<boolean> {
  const auth = req.headers.get("Authorization") || "";
  if (!auth) return false;
  const { data, error } = await userClient(auth).rpc("po_access", { p_project_id: projectId });
  if (error || !data) return false;
  return what.some((w) => (data as Row)[w] === true);
}

async function holderFor(admin: Row, companyId: number): Promise<Row | null> {
  const { data } = await admin.from("vendor_users").select("*").eq("company_id", companyId).eq("status", "active");
  return (data || []).find((u: Row) => u.role === "holder") || (data || [])[0] || null;
}

async function mail(admin: Row, po: Row, user: Row, en: Row, es: Row, redirect: string) {
  const l = lang(user.language);
  const w = l === "es" ? es : en;
  const link = await createLoginLink(admin, user.id, { redirectTo: redirect, minutes: LINK_HOURS * 60 });
  const m = renderPlainVendorEmail(l, user.name || po.vendor_name, w.subject, w.banner, w.paras, link, w.button, null);
  const sent = await sendEmail({ to: user.email, subject: m.subject, html: m.html, text: m.text });
  if (!sent.ok) console.error("po-notify email failed:", sent.error);
  return sent.ok;
}

export async function poNotify(req: Request, body: Row): Promise<Response> {
  const admin = serviceClient();
  const { data: po } = await admin.from("purchase_orders").select("*").eq("id", String(body.po_id || "")).maybeSingle();
  if (!po || !po.company_id) return json({ ok: false, error: "not_found" }, 404);
  if (!(await canOnProject(req, po.project_id, ["manage"]))) return json({ ok: false, error: "not_allowed" }, 403);
  const user = await holderFor(admin, po.company_id);
  if (!user) return json({ ok: true, sent: false, reason: "no_login" });
  const { data: project } = await admin.from("projects").select("name").eq("id", po.project_id).maybeSingle();
  const pn = project?.name || "your project";
  const sov = body.event === "sov_sent";
  const ok = await mail(admin, po, user,
    sov
      ? { subject: `Schedule of values to review – ${pn} – ${po.po_number}`, banner: "Schedule of values", button: "Review it",
          paras: [`The Leeward Group sent you the schedule of values for ${po.title || po.po_number} on ${pn}.`, "Please review each line in the Vendor Portal and accept it, or leave comments. Your contract is generated after you accept."] }
      : { subject: `Purchase order ${po.po_number} – ${pn}`, banner: "New purchase order", button: "View the PO",
          paras: [`The Leeward Group sent you purchase order ${po.po_number}${po.title ? " (" + po.title + ")" : ""} for ${pn}.`, "Bill against it from Invoices in the Vendor Portal."] },
    sov
      ? { subject: `Desglose de valores para revisar – ${pn} – ${po.po_number}`, banner: "Desglose de valores", button: "Revisarlo",
          paras: [`The Leeward Group le envió el desglose de valores de ${po.title || po.po_number} en ${pn}.`, "Revise cada línea en el Portal de proveedores y acéptelo, o deje comentarios. Su contrato se genera después de que lo acepte."] }
      : { subject: `Orden de compra ${po.po_number} – ${pn}`, banner: "Nueva orden de compra", button: "Ver la orden",
          paras: [`The Leeward Group le envió la orden de compra ${po.po_number}${po.title ? " (" + po.title + ")" : ""} para ${pn}.`, "Facture contra ella desde Facturas en el Portal de proveedores."] },
    `po.html?id=${po.id}`);
  return json({ ok: true, sent: ok });
}

export async function payRequestNotify(req: Request, body: Row): Promise<Response> {
  const admin = serviceClient();
  const { data: pr } = await admin.from("pay_requests").select("*").eq("id", String(body.pay_request_id || "")).maybeSingle();
  if (!pr) return json({ ok: false, error: "not_found" }, 404);
  if (!(await canOnProject(req, pr.project_id, ["pm_approve", "acct_approve"]))) return json({ ok: false, error: "not_allowed" }, 403);
  // Only tell the vendor about outcomes they act on: sent back, fully approved, paid.
  const outcome = pr.status === "rejected" ? "rejected" : pr.status === "approved" ? "approved" : pr.status === "paid" ? "paid" : null;
  if (!outcome) return json({ ok: true, sent: false });
  const { data: po } = await admin.from("purchase_orders").select("*").eq("id", pr.po_id).maybeSingle();
  if (!po || !po.company_id) return json({ ok: true, sent: false });
  const user = await holderFor(admin, po.company_id);
  if (!user) return json({ ok: true, sent: false, reason: "no_login" });
  const { data: project } = await admin.from("projects").select("name").eq("id", po.project_id).maybeSingle();
  const pn = project?.name || "your project";
  const n = pr.request_number, amt = formatMoney(pr.net_amount);
  const EN: Row = {
    rejected: { subject: `Pay request #${n} sent back – ${po.po_number}`, banner: "Pay request sent back", button: "Open the PO",
      paras: [`The Leeward Group sent back pay request #${n} on ${po.po_number} (${pn}).`, `Note from Leeward: ${pr.reject_note || ""}`, "You can submit a new pay request from the PO."] },
    approved: { subject: `Pay request #${n} approved – ${po.po_number}`, banner: "Pay request approved", button: "Open the PO",
      paras: [`Pay request #${n} on ${po.po_number} (${pn}) was approved. You'll be paid ${amt} by mailed check, within 30 days.`] },
    paid: { subject: `Payment sent – pay request #${n} – ${po.po_number}`, banner: "Payment sent", button: "Open the PO",
      paras: [`The Leeward Group mailed your payment of ${amt} for pay request #${n} on ${po.po_number} (${pn})${pr.check_number ? `, check #${pr.check_number}` : ""}.`] },
  };
  const ES: Row = {
    rejected: { subject: `Solicitud de pago #${n} devuelta – ${po.po_number}`, banner: "Solicitud de pago devuelta", button: "Abrir la orden",
      paras: [`The Leeward Group devolvió la solicitud de pago #${n} de ${po.po_number} (${pn}).`, `Nota de Leeward: ${pr.reject_note || ""}`, "Puede enviar una nueva solicitud de pago desde la orden."] },
    approved: { subject: `Solicitud de pago #${n} aprobada – ${po.po_number}`, banner: "Solicitud de pago aprobada", button: "Abrir la orden",
      paras: [`La solicitud de pago #${n} de ${po.po_number} (${pn}) fue aprobada. Recibirá ${amt} por cheque por correo, dentro de 30 días.`] },
    paid: { subject: `Pago enviado – solicitud #${n} – ${po.po_number}`, banner: "Pago enviado", button: "Abrir la orden",
      paras: [`The Leeward Group envió por correo su pago de ${amt} por la solicitud #${n} de ${po.po_number} (${pn})${pr.check_number ? `, cheque #${pr.check_number}` : ""}.`] },
  };
  const ok = await mail(admin, po, user, EN[outcome], ES[outcome], `po.html?id=${po.id}`);
  return json({ ok: true, sent: ok });
}
