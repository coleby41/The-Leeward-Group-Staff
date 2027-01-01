import { formatMoney, json, sendEmail, serviceClient, userClient } from "../_shared/bid-common.ts";
import { renderPlainVendorEmail } from "../_shared/bid-email.ts";
import { type Row, contactsFor, createLoginLink, lang } from "../_shared/vendor-common.ts";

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
  return contactsFor(data || [], "accounting")[0] || (data || [])[0] || null;   // Accounting handles POs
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
          paras: [`The Leeward Group sent you purchase order ${po.po_number}${po.title ? " (" + po.title + ")" : ""} for ${pn}.`, "Bill against it from the project's Billing tab in the Vendor Portal."] },
    sov
      ? { subject: `Desglose de valores para revisar – ${pn} – ${po.po_number}`, banner: "Desglose de valores", button: "Revisarlo",
          paras: [`The Leeward Group le envió el desglose de valores de ${po.title || po.po_number} en ${pn}.`, "Revise cada línea en el Portal de proveedores y acéptelo, o deje comentarios. Su contrato se genera después de que lo acepte."] }
      : { subject: `Orden de compra ${po.po_number} – ${pn}`, banner: "Nueva orden de compra", button: "Ver la orden",
          paras: [`The Leeward Group le envió la orden de compra ${po.po_number}${po.title ? " (" + po.title + ")" : ""} para ${pn}.`, "Facture contra ella desde la pestaña Facturación del proyecto en el Portal de proveedores."] },
    `po.html?id=${po.id}`);
  return json({ ok: true, sent: ok });
}

export async function payRequestNotify(req: Request, body: Row): Promise<Response> {
  const admin = serviceClient();
  const { data: pr } = await admin.from("pay_requests").select("*").eq("id", String(body.pay_request_id || "")).maybeSingle();
  if (!pr) return json({ ok: false, error: "not_found" }, 404);
  if (!(await canOnProject(req, pr.project_id, ["pm_approve", "acct_approve"]))) return json({ ok: false, error: "not_allowed" }, 403);
  if (pr.po_line_id) return await drawNotify(admin, pr);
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

// ---------- POs for one building (2027-01-01) ----------
const placeOf = (po: Row, es = false) => [po.part_name, po.building_label ? String(po.building_label).replace(/^Bldg #?/, es ? "Edificio " : "Building ") : ""].filter(Boolean).join(" - ");

async function drawNotify(admin: Row, pr: Row): Promise<Response> {
  const { data: po } = await admin.from("purchase_orders").select("*").eq("id", pr.po_id).maybeSingle();
  const { data: line } = await admin.from("po_lines").select("step_no, description, is_retention").eq("id", pr.po_line_id).maybeSingle();
  const user = po?.company_id ? await holderFor(admin, po.company_id) : null;
  if (!user || !["rejected", "answered", "paid"].includes(pr.status)) return json({ ok: true, sent: false });
  const { data: project } = await admin.from("projects").select("name").eq("id", po.project_id).maybeSingle();
  const pn = project?.name || "your project", amt = formatMoney(pr.net_amount), n = line?.step_no || "", dEn = line?.is_retention ? "Retainage" : `Draw ${n}, ${line?.description || ""}`, dEs = line?.is_retention ? "Retención" : `Pago ${n}, ${line?.description || ""}`;
  const at = `${po.po_number}, ${placeOf(po)}`, atEs = `${po.po_number}, ${placeOf(po, true)}`, note = pr.reject_note || "";
  const EN: Row = {
    rejected: { subject: `Sent back: ${dEn}, ${po.po_number}`, banner: "A draw was sent back", button: "Open the PO", paras: [`We sent back ${dEn} on ${at} (${pn}).`, `"${note}"`, "When it's fixed, open the PO and choose Approve again."] },
    answered: { subject: `About ${dEn}, ${po.po_number}`, banner: "We checked the amount", button: "Open the PO", paras: [`You said the amount was wrong on ${dEn}, ${at} (${pn}). Here's what we found:`, `"${note}"`, "Open the PO to approve it."] },
    paid: { subject: `Paid: ${amt}, ${po.po_number}`, banner: "Your check is on the way", button: "Open the PO", paras: [`We paid ${dEn} on ${at} (${pn}).`, `${amt}, check #${pr.check_number || ""}.`] },
  };
  const ES: Row = {
    rejected: { subject: `Devuelto: ${dEs}, ${po.po_number}`, banner: "Devolvimos un pago", button: "Abrir la orden", paras: [`Devolvimos ${dEs} de ${atEs} (${pn}).`, `“${note}”`, "Cuando esté corregido, abra la orden y elija Aprobar otra vez."] },
    answered: { subject: `Sobre ${dEs}, ${po.po_number}`, banner: "Revisamos el monto", button: "Abrir la orden", paras: [`Nos dijo que el monto estaba mal en ${dEs}, ${atEs} (${pn}). Esto encontramos:`, `“${note}”`, "Abra la orden para aprobarlo."] },
    paid: { subject: `Pagado: ${amt}, ${po.po_number}`, banner: "Su cheque va en camino", button: "Abrir la orden", paras: [`Pagamos ${dEs} de ${atEs} (${pn}).`, `${amt}, cheque #${pr.check_number || ""}.`] },
  };
  return json({ ok: true, sent: await mail(admin, po, user, EN[pr.status], ES[pr.status], `draw.html?id=${po.id}`) });
}

// One email for all of a vendor's new POs.
export async function posPosted(req: Request, body: Row): Promise<Response> {
  const admin = serviceClient();
  const { data: sov } = await admin.from("purchase_orders").select("*").eq("id", String(body.sov_id || "")).maybeSingle();
  if (!sov || sov.status !== "posted") return json({ ok: false, error: "not_found" }, 404);
  if (!(await canOnProject(req, sov.project_id, ["manage"]))) return json({ ok: false, error: "not_allowed" }, 403);
  const user = sov.company_id ? await holderFor(admin, sov.company_id) : null;
  if (!user) return json({ ok: true, sent: false, reason: "no_login" });
  const { count } = await admin.from("purchase_orders").select("id", { count: "exact" }).eq("sov_id", sov.id).eq("kind", "building");
  const { data: project } = await admin.from("projects").select("name").eq("id", sov.project_id).maybeSingle();
  const pn = project?.name || "your project", n = count || 0;
  return json({ ok: true, sent: await mail(admin, sov, user,
    { subject: `Your POs for ${pn} are ready`, banner: "Your POs are ready", button: "See my POs", paras: [`${n === 1 ? "Your PO" : `Your ${n} POs`} for ${pn} ${n === 1 ? "is" : "are"} in the Vendor Portal, under Billing.`, "When a draw is done, choose Approve. That's your request to be paid, so there's no invoice to send."] },
    { subject: `Sus órdenes de compra para ${pn} están listas`, banner: "Sus órdenes de compra están listas", button: "Ver mis órdenes", paras: [`${n === 1 ? "Su orden" : `Sus ${n} órdenes`} para ${pn} ${n === 1 ? "está" : "están"} en el Portal de proveedores, en Facturación.`, "Cuando termine el trabajo de un pago, elija Aprobar. Esa es su solicitud de pago, así que no tiene que enviar factura."] },
    `project.html?id=${sov.project_id}&tab=billing`) });
}

export async function vpoNotify(req: Request, body: Row): Promise<Response> {
  const admin = serviceClient();
  const { data: v } = await admin.from("po_vpos").select("*").eq("id", String(body.vpo_id || "")).maybeSingle();
  if (!v || v.status !== "sent") return json({ ok: false, error: "not_found" }, 404);
  const { data: allowed } = await userClient(req.headers.get("Authorization") || "").rpc("has_permission", { p_key: "po.make_vpo" });
  if (!allowed && !(await canOnProject(req, v.project_id, ["manage"]))) return json({ ok: false, error: "not_allowed" }, 403);
  const { data: po } = await admin.from("purchase_orders").select("*").eq("id", v.po_id).maybeSingle();
  const user = po?.company_id ? await holderFor(admin, po.company_id) : null;
  if (!user) return json({ ok: true, sent: false, reason: "no_login" });
  const { data: project } = await admin.from("projects").select("name").eq("id", v.project_id).maybeSingle();
  const pn = project?.name || "your project", no = `VPO-${String(v.number).padStart(2, "0")}`, amt = formatMoney(v.amount);
  return json({ ok: true, sent: await mail(admin, po, user,
    { subject: `${no} to sign, ${pn}`, banner: "A change to your PO", button: "Review and sign", paras: [`We have a change for ${po.po_number}, ${placeOf(po)}:`, `"${v.what}" ${amt}`, "Please review it and sign. Your PO updates as soon as you do."] },
    { subject: `${no} para firmar, ${pn}`, banner: "Un cambio en su orden", button: "Revisar y firmar", paras: [`Tenemos un cambio para ${po.po_number}, ${placeOf(po, true)}:`, `“${v.what}” ${amt}`, "Revíselo y fírmelo. Su orden se actualiza en cuanto firme."] },
    `draw.html?id=${po.id}`) });
}
