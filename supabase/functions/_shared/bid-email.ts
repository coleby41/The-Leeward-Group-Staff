import { COMPANY_NAME, escapeHtml, formatMoney } from "./bid-common.ts";
import { type Lang, PORTAL_URL } from "./vendor-common.ts";

const C = {
  page: "#eceef1", card: "#ffffff", cardLine: "#d9dee4", text: "#1f2a37", ink: "#111a24",
  muted: "#5b6774", line: "#e3e7ec", navy: "#0b2a43", footBg: "#f6f7f9", foot: "#6b7682", link: "#0b4f82",
};
const F = "font-family:Arial,Helvetica,sans-serif";
const OFFICE_ADDRESS = "PO Box 3579, Wilmington, NC 28406";
const TZ = "America/New_York";

export interface BidPackageForEmail {
  name: string;
  scope: string | null;
  location: string | null;
  due_at: string;
  walkthrough_at: string | null;
  walkthrough_location: string | null;
  questions_due_at: string | null;
  contact_name: string;
  contact_email: string;
  contact_phone: string | null;
  project_name: string;
}

export interface InviteForEmail {
  token: string;
  company_name: string;
  contact_name: string | null;
  bid_amount?: number | string | null;
  awarded_amount?: number | string | null;
}

export type BidEmailKind = "invite" | "reminder_no_response" | "reminder_due" | "awarded" | "not_selected" | "coi_request";

export interface Rendered { subject: string; html: string; text: string }

export function formatWhen(iso: string | null | undefined, lng: Lang = "en"): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const locale = lng === "es" ? "es-US" : "en-US";
  const date = d.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: TZ });
  const time = d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone: TZ });
  return lng === "es" ? `${date}, ${time}` : `${date} at ${time}`;
}

const S = {
  en: {
    footerBid: "You're receiving this because The Leeward Group invited your company to bid.",
    footerPortal: "You're receiving this because of your company's Leeward Vendor Portal account.",
    rights: "All Rights Reserved.",
    tagline: "Construction &amp; Development",
    bannerInvite: "Invitation to Bid",
    bannerReminder: "Reminder · Invitation to Bid",
    bannerAward: "Bid Award",
    bannerResults: "Bid Results",
    subjInvite: (p: string, n: string) => `Invitation to Bid – ${p} – ${n}`,
    subjRemindDue: (when: string, p: string, n: string) => `Reminder: Bids due ${when} – ${p} – ${n}`,
    subjRemindNo: (p: string, n: string) => `Reminder: Invitation to Bid – ${p} – ${n}`,
    subjAward: (p: string, n: string) => `Bid Award – ${p} – ${n}`,
    subjResults: (p: string, n: string) => `Bid Results – ${p} – ${n}`,
    introInvite: (c: string, n: string, p: string) => `We are pleased to invite <b>${c}</b> to submit a bid for <b>${n}</b> on <b>${p}</b>.`,
    introDue: (n: string, p: string, when: string) => `A friendly reminder that bids for <b>${n}</b> on <b>${p}</b> are due <b>${when}</b>.`,
    introNo: (c: string, n: string, p: string) => `Just following up on our invitation for <b>${c}</b> to bid on <b>${n}</b> for <b>${p}</b>. Please let us know if you plan to bid.`,
    scope: "Scope of work:",
    review: "Please review the details below:",
    detailsHead: "Project scope, plans, and specifications",
    dueLabel: "Bid Due Date:",
    walkLabel: "Pre-Bid Site Walkthrough:",
    locLabel: "Location:",
    contactLabel: "Contact Person:",
    name: "Name", email: "Email", phone: "Phone",
    plansNote: (count: number) => count === 1 ? "1 plan/spec file is attached to this invite in the Vendor Portal." : `${count} plan/spec files are attached to this invite in the Vendor Portal.`,
    ctaLabelInvite: "Ready to bid?",
    ctaLabelRemind: "Are you bidding?",
    ctaButton: "View Invite &amp; Bid",
    ctaNote: (when: string) => `Signs you in to the Leeward Vendor Portal — no password needed. Download the plans, tell us if you're bidding, and upload your proposal there by <b>${when}</b>.`,
    questionsBy: (who: string, when: string) => `Should you have any questions or require clarification, please send all inquiries to ${who} no later than <b>${when}</b>.`,
    questionsReply: (who: string) => `Questions? Just reply to this email and ${who} will get back to you.`,
    appreciate: "We appreciate your interest in working with us and look forward to reviewing your proposal.",
    awardBody: (c: string, n: string, p: string, amount: string) => `Congratulations — we're pleased to let you know that <b>${c}</b> has been selected for <b>${n}</b> on <b>${p}</b>${amount ? ` at your bid of <b>${amount}</b>` : ""}.`,
    awardNext: (who: string) => `${who} will be in touch shortly with next steps. If you have any questions in the meantime, just reply to this email.`,
    bannerCoi: "COI Needed",
    subjCoi: (p: string, n: string) => `COI needed – ${p} – ${n}`,
    coiIntro: (c: string, n: string, p: string) => `Before work starts on <b>${n}</b> at <b>${p}</b>, we need a current Certificate of Insurance (COI) for <b>${c}</b>.`,
    coiProjectIntro: (c: string, p: string) => `The Leeward Group added <b>${c}</b> to <b>${p}</b>. Before work starts, we need a current Certificate of Insurance (COI) for this project.`,
    coiAsk: "Please upload your COI as a PDF in this project's folder in the Leeward Vendor Portal. It must be current and list the coverage required for this project.",
    coiLabel: "Upload your COI",
    coiButton: "Upload COI",
    bannerProposal: "Proposal Needed",
    subjProposal: (p: string, c: string) => `Proposal needed for your contract – ${p} – ${c}`,
    proposalIntro: (c: string, p: string) => `We're putting together the subcontract for <b>${c}</b> on <b>${p}</b>, and we need a copy of your proposal to attach to it.`,
    proposalAsk: "Please upload your proposal as a PDF on this project's page in the Leeward Vendor Portal. Once it's in, we'll finish the contract and send it to you to sign.",
    proposalReminder: (c: string, p: string) => `Just a reminder — we still need the proposal from <b>${c}</b> for <b>${p}</b> so we can finish your subcontract.`,
    proposalButton: "Upload Proposal",
    coiNote: "Signs you in to the Leeward Vendor Portal — no password needed. Questions about coverage? Just reply to this email.",
    textCoi: "Upload your COI:",
    resultsBody: (n: string, p: string) => `Thank you for submitting a bid for <b>${n}</b> on <b>${p}</b>. After careful review, we've selected another company for this scope.`,
    resultsThanks: "We appreciate the time you put into your proposal and hope to work with you on a future project.",
    textButton: "View the invite and bid:",
    bannerSignIn: "Vendor Portal Sign-In",
    subjSignIn: "Your Leeward Vendor Portal sign-in link",
    signInBody: "Use the button below to sign in to the Leeward Vendor Portal. No password needed.",
    signInButton: "Sign In",
    signInNote: (m: number) => `This link works once and expires in ${m} minutes. If you didn't ask to sign in, you can ignore this email.`,
    bannerReceived: "Request Received",
    subjReceived: "We received your Vendor Portal access request",
    receivedBody: (c: string) => `Thank you — we received the Vendor Portal access request for <b>${c}</b>. The Leeward Group reviews every request; please allow 24–48 hours. We'll email you as soon as you're approved.`,
    receivedButtonNote: "You can sign in any time to check on your request:",
    bannerApproved: "You're Approved",
    subjApproved: "You're approved — welcome to the Leeward Vendor Portal",
    approvedBody: (c: string) => `Good news — <b>${c}</b> has been approved as a Leeward Group vendor. You can now sign in to the Vendor Portal to see bid invites, submit bids, keep your company information current, and add your team.`,
    approvedNote: (h: number) => `This sign-in link works once and expires in ${h} hours. After that, sign in any time at the Vendor Portal with this email address.`,
    bannerRejected: "Request Update",
    subjRejected: "Your Vendor Portal access request",
    rejectedBody: (c: string) => `Thank you for your interest in working with The Leeward Group. We aren't able to approve the Vendor Portal access request for <b>${c}</b> at this time.`,
    rejectedReason: "Note from our team:",
    rejectedContact: "If you have questions, please contact The Leeward Group at 910-524-5130 or Info@theleewardgroup.us.",
    bannerTeam: "You've Been Added",
    subjTeam: (c: string) => `You've been added to ${c} on the Leeward Vendor Portal`,
    teamBody: (who: string, c: string) => `${who} added you to <b>${c}</b>'s account on the Leeward Vendor Portal, where you can see bid invites from The Leeward Group and submit bids.`,
    hello: (n: string) => `${n},`,
    thanks: "Thank you,",
    portalKicker: "Vendor Portal",
    dueBy: (when: string) => `Bids due ${when}`,
    rowProject: "Project", rowPackage: "Bid package", rowScope: "Scope of work", rowSite: "Site address",
    rowWalk: "Site walkthrough", rowQuestions: "Questions due", rowDue: "Bids due", rowPlans: "Plans & specs", rowContact: "Leeward contact",
    plansRow: (n: number) => (n === 1 ? "1 file in the Vendor Portal" : `${n} files in the Vendor Portal`),
    newToPortal: (url: string) => `New to the Vendor Portal? Read the <a href="${url}" style="color:#0b4f82;">Vendor FAQ</a> before you sign in.`,
    replyNote: "Reply to this email with any questions.",
  },
  es: {
    footerBid: "Recibe este correo porque The Leeward Group invitó a su empresa a presentar una oferta.",
    footerPortal: "Recibe este correo por la cuenta de su empresa en el Portal de Proveedores de Leeward.",
    rights: "Todos los derechos reservados.",
    tagline: "Construcción y Desarrollo",
    bannerInvite: "Invitación a Ofertar",
    bannerReminder: "Recordatorio · Invitación a Ofertar",
    bannerAward: "Adjudicación de Oferta",
    bannerResults: "Resultado de la Oferta",
    subjInvite: (p: string, n: string) => `Invitación a Ofertar – ${p} – ${n}`,
    subjRemindDue: (when: string, p: string, n: string) => `Recordatorio: las ofertas vencen ${when} – ${p} – ${n}`,
    subjRemindNo: (p: string, n: string) => `Recordatorio: Invitación a Ofertar – ${p} – ${n}`,
    subjAward: (p: string, n: string) => `Adjudicación de Oferta – ${p} – ${n}`,
    subjResults: (p: string, n: string) => `Resultado de la Oferta – ${p} – ${n}`,
    introInvite: (c: string, n: string, p: string) => `Nos complace invitar a <b>${c}</b> a presentar una oferta para <b>${n}</b> en <b>${p}</b>.`,
    introDue: (n: string, p: string, when: string) => `Le recordamos que las ofertas para <b>${n}</b> en <b>${p}</b> vencen el <b>${when}</b>.`,
    introNo: (c: string, n: string, p: string) => `Damos seguimiento a nuestra invitación para que <b>${c}</b> presente una oferta para <b>${n}</b> en <b>${p}</b>. Por favor, avísenos si piensa ofertar.`,
    scope: "Alcance del trabajo:",
    review: "Por favor, revise los detalles a continuación:",
    detailsHead: "Alcance, planos y especificaciones del proyecto",
    dueLabel: "Fecha límite de la oferta:",
    walkLabel: "Visita al sitio previa a la oferta:",
    locLabel: "Ubicación:",
    contactLabel: "Persona de contacto:",
    name: "Nombre", email: "Correo", phone: "Teléfono",
    plansNote: (count: number) => count === 1 ? "Hay 1 archivo de planos/especificaciones en esta invitación en el Portal de Proveedores." : `Hay ${count} archivos de planos/especificaciones en esta invitación en el Portal de Proveedores.`,
    ctaLabelInvite: "¿Listo para ofertar?",
    ctaLabelRemind: "¿Va a ofertar?",
    ctaButton: "Ver Invitación y Ofertar",
    ctaNote: (when: string) => `Inicia su sesión en el Portal de Proveedores de Leeward, sin contraseña. Descargue los planos, indíquenos si va a ofertar y suba su propuesta allí antes del <b>${when}</b>.`,
    questionsBy: (who: string, when: string) => `Si tiene preguntas o necesita aclaraciones, envíelas a ${who} a más tardar el <b>${when}</b>.`,
    questionsReply: (who: string) => `¿Preguntas? Responda a este correo y ${who} se comunicará con usted.`,
    appreciate: "Agradecemos su interés en trabajar con nosotros y esperamos revisar su propuesta.",
    awardBody: (c: string, n: string, p: string, amount: string) => `¡Felicidades! Nos complace informarle que <b>${c}</b> fue seleccionada para <b>${n}</b> en <b>${p}</b>${amount ? ` con su oferta de <b>${amount}</b>` : ""}.`,
    awardNext: (who: string) => `${who} se comunicará pronto con los siguientes pasos. Si tiene preguntas mientras tanto, responda a este correo.`,
    bannerCoi: "Se Necesita su COI",
    subjCoi: (p: string, n: string) => `Se necesita su COI – ${p} – ${n}`,
    coiIntro: (c: string, n: string, p: string) => `Antes de comenzar el trabajo de <b>${n}</b> en <b>${p}</b>, necesitamos un Certificado de Seguro (COI) vigente de <b>${c}</b>.`,
    coiProjectIntro: (c: string, p: string) => `The Leeward Group agregó a <b>${c}</b> al proyecto <b>${p}</b>. Antes de comenzar el trabajo, necesitamos un Certificado de Seguro (COI) vigente para este proyecto.`,
    coiAsk: "Suba su COI en formato PDF en la carpeta de este proyecto en el Portal de Proveedores de Leeward. Debe estar vigente e incluir la cobertura requerida para este proyecto.",
    coiLabel: "Suba su COI",
    coiButton: "Subir COI",
    bannerProposal: "Se Necesita su Propuesta",
    subjProposal: (p: string, c: string) => `Se necesita su propuesta para el contrato – ${p} – ${c}`,
    proposalIntro: (c: string, p: string) => `Estamos preparando el subcontrato de <b>${c}</b> para <b>${p}</b> y necesitamos una copia de su propuesta para adjuntarla.`,
    proposalAsk: "Suba su propuesta en formato PDF en la página de este proyecto en el Portal de Proveedores de Leeward. Cuando la recibamos, terminaremos el contrato y se lo enviaremos para firmar.",
    proposalReminder: (c: string, p: string) => `Le recordamos que todavía necesitamos la propuesta de <b>${c}</b> para <b>${p}</b> para poder terminar su subcontrato.`,
    proposalButton: "Subir Propuesta",
    coiNote: "Inicia su sesión en el Portal de Proveedores de Leeward; no necesita contraseña. ¿Preguntas sobre la cobertura? Responda a este correo.",
    textCoi: "Suba su COI:",
    resultsBody: (n: string, p: string) => `Gracias por presentar una oferta para <b>${n}</b> en <b>${p}</b>. Después de una revisión cuidadosa, seleccionamos a otra empresa para este alcance.`,
    resultsThanks: "Agradecemos el tiempo dedicado a su propuesta y esperamos trabajar con usted en un proyecto futuro.",
    textButton: "Ver la invitación y ofertar:",
    bannerSignIn: "Inicio de Sesión del Portal",
    subjSignIn: "Su enlace para iniciar sesión en el Portal de Proveedores de Leeward",
    signInBody: "Use el botón de abajo para iniciar sesión en el Portal de Proveedores de Leeward. No necesita contraseña.",
    signInButton: "Iniciar Sesión",
    signInNote: (m: number) => `Este enlace funciona una sola vez y vence en ${m} minutos. Si usted no pidió iniciar sesión, puede ignorar este correo.`,
    bannerReceived: "Solicitud Recibida",
    subjReceived: "Recibimos su solicitud de acceso al Portal de Proveedores",
    receivedBody: (c: string) => `Gracias, recibimos la solicitud de acceso al Portal de Proveedores para <b>${c}</b>. The Leeward Group revisa cada solicitud; por favor espere de 24 a 48 horas. Le enviaremos un correo en cuanto sea aprobada.`,
    receivedButtonNote: "Puede iniciar sesión en cualquier momento para ver el estado de su solicitud:",
    bannerApproved: "Solicitud Aprobada",
    subjApproved: "Su solicitud fue aprobada: bienvenido al Portal de Proveedores de Leeward",
    approvedBody: (c: string) => `Buenas noticias: <b>${c}</b> fue aprobada como proveedor de The Leeward Group. Ya puede iniciar sesión en el Portal de Proveedores para ver invitaciones a ofertar, presentar ofertas, mantener al día la información de su empresa y agregar a su equipo.`,
    approvedNote: (h: number) => `Este enlace funciona una sola vez y vence en ${h} horas. Después, puede iniciar sesión en cualquier momento en el Portal de Proveedores con este correo.`,
    bannerRejected: "Actualización de su Solicitud",
    subjRejected: "Su solicitud de acceso al Portal de Proveedores",
    rejectedBody: (c: string) => `Gracias por su interés en trabajar con The Leeward Group. Por ahora no podemos aprobar la solicitud de acceso al Portal de Proveedores para <b>${c}</b>.`,
    rejectedReason: "Nota de nuestro equipo:",
    rejectedContact: "Si tiene preguntas, comuníquese con The Leeward Group al 910-524-5130 o Info@theleewardgroup.us.",
    bannerTeam: "Fue Agregado al Portal",
    subjTeam: (c: string) => `Fue agregado a ${c} en el Portal de Proveedores de Leeward`,
    teamBody: (who: string, c: string) => `${who} lo agregó a la cuenta de <b>${c}</b> en el Portal de Proveedores de Leeward, donde puede ver las invitaciones a ofertar de The Leeward Group y presentar ofertas.`,
    hello: (n: string) => `${n}:`,
    thanks: "Gracias,",
    portalKicker: "Portal de Proveedores",
    dueBy: (when: string) => `Ofertas hasta el ${when}`,
    rowProject: "Proyecto", rowPackage: "Paquete de oferta", rowScope: "Alcance del trabajo", rowSite: "Dirección del sitio",
    rowWalk: "Visita al sitio", rowQuestions: "Preguntas hasta", rowDue: "Ofertas hasta", rowPlans: "Planos y especificaciones", rowContact: "Contacto de Leeward",
    plansRow: (n: number) => (n === 1 ? "1 archivo en el Portal de Proveedores" : `${n} archivos en el Portal de Proveedores`),
    newToPortal: (url: string) => `¿Nuevo en el Portal de Proveedores? Lea las <a href="${url}" style="color:#0b4f82;">Preguntas frecuentes</a> antes de iniciar sesión.`,
    replyNote: "Responda a este correo si tiene preguntas.",
  },
};

export function strings(lng: Lang) {
  return S[lng] || S.en;
}

function p(html: string, extra = ""): string {
  return `<p style="margin:0 0 16px;${F};font-size:15px;line-height:1.6;color:${C.ink};${extra}">${html.replace(/<b>/g, "<strong>").replace(/<\/b>/g, "</strong>")}</p>`;
}

function greeting(name: string, lng: Lang): string {
  return `<p style="margin:0 0 16px;${F};font-size:15px;line-height:1.6;color:${C.text};">${escapeHtml(strings(lng).hello(name))}</p>`;
}

function detailsTable(rows: { label: string; value: string; bold?: boolean }[]): string {
  if (!rows.length) return "";
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;${F};font-size:14px;line-height:1.5;margin:8px 0 8px;">`
    + rows.map((r, i) => {
      const bottom = i === rows.length - 1 ? `border-bottom:1px solid ${C.line};` : "";
      return `<tr><td width="170" valign="top" style="width:170px;padding:11px 12px 11px 0;border-top:1px solid ${C.line};${bottom}color:${C.muted};">${escapeHtml(r.label)}</td>`
        + `<td valign="top" style="padding:11px 0;border-top:1px solid ${C.line};${bottom}color:${C.text};${r.bold ? "font-weight:700;" : ""}">${r.value}</td></tr>`;
    }).join("")
    + `</table>`;
}

function button(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" target="_blank" style="display:inline-block;background:${C.navy};color:#ffffff;text-decoration:none;${F};font-size:15px;font-weight:700;padding:14px 28px;border-radius:3px;">${label}</a>`;
}

function cta(href: string, label: string, noteHtml: string | null): string {
  return `<div style="padding:16px 0 8px;">${button(href, label)}`
    + (noteHtml ? `<p style="margin:14px 0 0;${F};font-size:13px;line-height:1.6;color:${C.muted};">${noteHtml.replace(/<b>/g, "<strong>").replace(/<\/b>/g, "</strong>")}</p>` : "")
    + `</div>`;
}

interface Head { kicker: string; title: string; sub?: string | null }

function shell(lng: Lang, head: Head, inner: string, footerNote: string, signoff = "The Leeward Group"): string {
  const s = strings(lng);
  return `<!DOCTYPE html>
<html lang="${lng}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeHtml(head.title)} – ${COMPANY_NAME}</title></head>
<body style="margin:0;padding:0;background:${C.page};">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${C.page};">
<tr><td align="center" style="padding:40px 12px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;background:${C.card};border:1px solid ${C.cardLine};">
<tr><td style="${F};color:${C.text};">
  <div style="padding:36px 36px 8px;">
    <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${C.muted};">${escapeHtml(head.kicker)}</p>
    <h1 style="margin:0 0 4px;font-size:24px;line-height:1.3;font-weight:700;color:${C.ink};">${escapeHtml(head.title)}</h1>
    ${head.sub ? `<p style="margin:0;font-size:14px;color:${C.muted};font-weight:700;">${escapeHtml(head.sub)}</p>` : ""}
    <div style="height:1px;background:${C.line};margin:28px 0;line-height:1px;font-size:0;">&nbsp;</div>
  </div>
  <div style="padding:0 36px;">
${inner}
  </div>
  <div style="padding:28px 36px 36px;">
    <p style="margin:0 0 4px;font-size:15px;line-height:1.6;">${escapeHtml(s.thanks)}</p>
    <p style="margin:0;font-size:15px;line-height:1.6;font-weight:700;">${escapeHtml(signoff)}</p>
  </div>
  <div style="background:${C.footBg};border-top:1px solid ${C.line};padding:20px 36px;font-size:12px;line-height:1.6;color:${C.foot};">
    <p style="margin:0 0 6px;">The Leeward Group LLC · ${OFFICE_ADDRESS}</p>
    <p style="margin:0;">${footerNote}</p>
  </div>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

function stripTags(html: string): string {
  return html.replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ");
}

export function inviteLink(token: string): string {
  return `${PORTAL_URL}/i.html?t=${encodeURIComponent(token)}`;
}

function detailsRows(pkg: BidPackageForEmail, fileCount: number, lng: Lang): { label: string; value: string; bold?: boolean }[] {
  const s = strings(lng);
  const rows: { label: string; value: string; bold?: boolean }[] = [
    { label: s.rowProject, value: escapeHtml(pkg.project_name) },
    { label: s.rowPackage, value: escapeHtml(pkg.name) },
  ];
  if (pkg.scope) rows.push({ label: s.rowScope, value: `<span style="white-space:pre-line;">${escapeHtml(pkg.scope)}</span>` });
  if (pkg.location) rows.push({ label: s.rowSite, value: escapeHtml(pkg.location) });
  if (pkg.walkthrough_at) {
    rows.push({
      label: s.rowWalk,
      value: escapeHtml(formatWhen(pkg.walkthrough_at, lng)) + (pkg.walkthrough_location ? `<br><span style="color:${C.muted};">${escapeHtml(pkg.walkthrough_location)}</span>` : ""),
    });
  }
  if (pkg.questions_due_at) rows.push({ label: s.rowQuestions, value: escapeHtml(formatWhen(pkg.questions_due_at, lng)) });
  rows.push({ label: s.rowDue, value: escapeHtml(formatWhen(pkg.due_at, lng)), bold: true });
  if (fileCount) rows.push({ label: s.rowPlans, value: escapeHtml(s.plansRow(fileCount)) });
  rows.push({
    label: s.rowContact,
    value: `${escapeHtml(pkg.contact_name)}<br><a href="mailto:${escapeHtml(pkg.contact_email)}" style="color:${C.link};">${escapeHtml(pkg.contact_email)}</a>`
      + (pkg.contact_phone ? `<br>${escapeHtml(pkg.contact_phone)}` : ""),
  });
  return rows;
}

export function renderBidEmail(
  kind: BidEmailKind,
  pkg: BidPackageForEmail,
  invite: InviteForEmail,
  options: { lang?: Lang; fileCount?: number; coiRequest?: boolean } = {},
): Rendered {
  const lng: Lang = options.lang || "en";
  const s = strings(lng);
  const project = escapeHtml(pkg.project_name);
  const pkgName = escapeHtml(pkg.name);
  const company = escapeHtml(invite.company_name);
  const who = (invite.contact_name || "").trim() || invite.company_name;
  const link = inviteLink(invite.token);
  const due = formatWhen(pkg.due_at, lng);

  const coiBox = cta(link, s.coiButton, s.coiNote);
  if (kind === "coi_request") {
    const bodyHtml = p(s.coiIntro(company, pkgName, project)) + p(s.coiAsk);
    const html = shell(lng, { kicker: stripTags(s.bannerCoi), title: pkg.project_name, sub: pkg.name }, greeting(who, lng) + bodyHtml + coiBox, s.footerBid);
    const text = [s.hello(who), "", stripTags(bodyHtml.replace(/<\/p>/g, "\n\n")).trim(), "", s.textCoi, link, "", "The Leeward Group LLC"].join("\n");
    return { subject: s.subjCoi(pkg.project_name, pkg.name), html, text };
  }

  if (kind === "awarded" || kind === "not_selected") {
    const awarded = kind === "awarded";
    const amountValue = awarded && invite.awarded_amount != null && invite.awarded_amount !== "" ? invite.awarded_amount : invite.bid_amount;
    const amount = amountValue != null && amountValue !== "" ? formatMoney(amountValue) : "";
    const subject = awarded ? s.subjAward(pkg.project_name, pkg.name) : s.subjResults(pkg.project_name, pkg.name);
    const bodyHtml = awarded
      ? p(s.awardBody(company, pkgName, project, escapeHtml(amount))) + p(s.awardNext(escapeHtml(pkg.contact_name)))
      : p(s.resultsBody(pkgName, project)) + p(s.resultsThanks);
    const withCoi = awarded && options.coiRequest;
    const fullBody = withCoi ? bodyHtml + p(s.coiAsk) : bodyHtml;
    const html = shell(lng, { kicker: stripTags(awarded ? s.bannerAward : s.bannerResults), title: pkg.project_name, sub: pkg.name },
      greeting(who, lng) + fullBody + (withCoi ? coiBox : ""), s.footerBid);
    const text = [s.hello(who), "", stripTags(fullBody.replace(/<\/p>/g, "\n\n")).trim(), ...(withCoi ? ["", s.textCoi, link] : []), "", "The Leeward Group LLC"].join("\n");
    return { subject, html, text };
  }

  const isReminder = kind !== "invite";
  const subject = kind === "invite"
    ? s.subjInvite(pkg.project_name, pkg.name)
    : kind === "reminder_due" ? s.subjRemindDue(due, pkg.project_name, pkg.name) : s.subjRemindNo(pkg.project_name, pkg.name);
  const intro = kind === "invite"
    ? s.introInvite(company, pkgName, project)
    : kind === "reminder_due" ? s.introDue(pkgName, project, escapeHtml(due)) : s.introNo(company, pkgName, project);

  const closing = (pkg.questions_due_at
    ? p(s.questionsBy(escapeHtml(pkg.contact_name), escapeHtml(formatWhen(pkg.questions_due_at, lng))))
    : p(s.questionsReply(escapeHtml(pkg.contact_name)))) + p(s.appreciate);

  const faq = kind === "invite" ? p(s.newToPortal(`${PORTAL_URL}/faq.html`), `font-size:14px;color:${C.muted};`) : "";
  const inner = greeting(who, lng) + p(intro) + faq + p(s.review)
    + detailsTable(detailsRows(pkg, options.fileCount || 0, lng))
    + cta(link, s.ctaButton, s.ctaNote(escapeHtml(due)))
    + `<div style="height:16px;line-height:16px;font-size:0;">&nbsp;</div>` + closing;

  const html = shell(lng, { kicker: stripTags(isReminder ? s.bannerReminder : s.bannerInvite), title: pkg.project_name, sub: s.dueBy(due) }, inner, s.footerBid);

  const lines = [
    s.hello(who), "",
    stripTags(intro), "",
    `${stripTags(s.dueLabel)} ${due}`,
  ];
  if (pkg.walkthrough_at) lines.push(`${stripTags(s.walkLabel)} ${formatWhen(pkg.walkthrough_at, lng)}${pkg.walkthrough_location ? ` — ${pkg.walkthrough_location}` : ""}`);
  if (pkg.location) lines.push(`${s.locLabel} ${pkg.location}`);
  lines.push(`${s.contactLabel} ${pkg.contact_name} — ${pkg.contact_email}${pkg.contact_phone ? ` — ${pkg.contact_phone}` : ""}`);
  if (pkg.scope) lines.push("", `${s.scope} ${pkg.scope}`);
  lines.push("", s.textButton, link, "", stripTags(s.ctaNote(due)), "", "The Leeward Group LLC",
    OFFICE_ADDRESS);

  return { subject, html, text: lines.join("\n") };
}

// One email per vendor per project (2026-12-31).
export type GroupEmailKind = "invite" | "reminder_no_response" | "reminder_due" | "thanks";
export interface GroupScope { label: string; due_at: string }
export interface GroupForEmail {
  token: string; company_name: string; contact: string | null; project_name: string; description: string | null; location: string | null;
  scopes: GroupScope[]; due_at: string; walkthrough_at: string | null; walkthrough_location: string | null; questions_due_at: string | null;
  leeward_name: string; leeward_email: string; leeward_phone: string | null; files: number;
}

const COUNT = { en: ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"], es: ["", "una", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve"] };
const G = {
  en: {
    subject: (x: string) => `Invitation to bid: ${x}`,
    subjectNo: (x: string) => `Reminder: are you bidding on ${x}?`,
    subjectDue: (x: string, when: string) => `Reminder: bids for ${x} are due ${when}`,
    subjectThanks: "Thanks for letting us know",
    intro: (c: string, n: string, many: boolean) => `We're bidding a new project and would like ${many ? "prices" : "a price"} from <b>${c}</b> on ${n} ${many ? "scopes" : "scope"}.`,
    introNo: (c: string, x: string, many: boolean) => `We haven't heard yet if <b>${c}</b> is bidding on <b>${x}</b>. A quick Yes or No on ${many ? "the scopes" : "the scope"} below helps us plan.`,
    introDue: (x: string, when: string) => `Just a reminder that your bid for <b>${x}</b> is due <b>${when}</b>. We don't have it yet.`,
    project: "Project", scopes: "Your scopes", scope: "Your scope", due: "Bids due",
    many: "<b>Bidding more than one scope?</b> You can send one proposal, but it must list each cost code with its own price.",
    ask: "Would you like to bid?", yes: "Yes, send me the plans", noAll: "No to all of them", noOne: "No, not this one", open: "Open my invite",
    only: "Only want one of these? Choose Yes, then answer each scope in your Vendor Portal.",
    signs: "The buttons sign you in to the Leeward Vendor Portal. No password needed.",
    thanks: (x: string) => `Thanks for getting back to us on <b>${x}</b>. We understand this one isn't a fit.`,
    list: (s: string) => `You're still on our list for ${s}, and we'll reach out when the next project comes up.`,
    change: (when: string) => `Changed your mind? You can switch any scope to Yes in the Vendor Portal until ${when}.`,
    and: " and ",
  },
  es: {
    subject: (x: string) => `Invitación a cotizar: ${x}`,
    subjectNo: (x: string) => `Recordatorio: ¿va a cotizar ${x}?`,
    subjectDue: (x: string, when: string) => `Recordatorio: las cotizaciones de ${x} vencen ${when}`,
    subjectThanks: "Gracias por avisarnos",
    intro: (c: string, n: string, many: boolean) => `Estamos cotizando un proyecto nuevo y nos gustaría recibir ${many ? "precios" : "un precio"} de <b>${c}</b> para ${n} ${many ? "partidas" : "partida"}.`,
    introNo: (c: string, x: string, many: boolean) => `Todavía no sabemos si <b>${c}</b> va a cotizar <b>${x}</b>. Un Sí o No rápido en ${many ? "las partidas" : "la partida"} de abajo nos ayuda a planear.`,
    introDue: (x: string, when: string) => `Le recordamos que su cotización para <b>${x}</b> vence <b>${when}</b>. Todavía no la tenemos.`,
    project: "Proyecto", scopes: "Sus partidas", scope: "Su partida", due: "Cotizaciones hasta",
    many: "<b>¿Cotiza más de una partida?</b> Puede enviar una sola propuesta, pero debe mostrar cada código de costo con su propio precio.",
    ask: "¿Le gustaría cotizar?", yes: "Sí, envíenme los planos", noAll: "No a todas", noOne: "No, esta no", open: "Abrir mi invitación",
    only: "¿Solo quiere una? Elija Sí y luego responda cada partida en su Portal de Proveedores.",
    signs: "Los botones inician su sesión en el Portal de Proveedores de Leeward. No necesita contraseña.",
    thanks: (x: string) => `Gracias por respondernos sobre <b>${x}</b>. Entendemos que este proyecto no es para usted.`,
    list: (s: string) => `Sigue en nuestra lista para ${s}, y le escribiremos cuando tengamos el próximo proyecto.`,
    change: (when: string) => `¿Cambió de opinión? Puede cambiar cualquier partida a Sí en el Portal de Proveedores hasta ${when}.`,
    and: " y ",
  },
};

export function renderGroupEmail(kind: GroupEmailKind, g: GroupForEmail, lng: Lang = "en"): Rendered {
  const s = strings(lng), x = G[lng] || G.en;
  const project = escapeHtml(g.project_name), company = escapeHtml(g.company_name), many = g.scopes.length > 1;
  const who = (g.contact || "").trim() || g.company_name, when = formatWhen(g.due_at, lng), link = inviteLink(g.token);

  if (kind === "thanks") {
    const names = [...new Set(g.scopes.map((c) => c.label.replace(/^\d{3,6}\s*[-–—:.]?\s*/, "")))];
    const shown = names.length > 4 ? [...names.slice(0, 3), lng === "es" ? "sus otras partidas" : "your other scopes"] : names;
    const text = shown.length > 1 ? shown.slice(0, -1).join(", ") + x.and + shown[shown.length - 1] : shown[0];
    const parts = [x.thanks(project), escapeHtml(x.list(text)), escapeHtml(x.change(when))];
    const html = shell(lng, { kicker: stripTags(s.bannerInvite), title: x.subjectThanks, sub: g.project_name }, greeting(who, lng) + parts.map((t) => p(t)).join(""), s.footerBid);
    return { subject: x.subjectThanks, html, text: textOf(who, lng, [x.thanks(g.project_name), x.list(text), x.change(when)], null, null) };
  }

  const n = COUNT[lng][g.scopes.length] || String(g.scopes.length);
  const intro = kind === "invite" ? x.intro(company, n, many) : kind === "reminder_due" ? x.introDue(project, escapeHtml(when)) : x.introNo(company, project, many);
  const mixed = new Set(g.scopes.map((c) => c.due_at)).size > 1;
  const scopeList = g.scopes.map((c) => escapeHtml(c.label) + (mixed ? ` <span style="color:${C.muted};">(${escapeHtml(formatWhen(c.due_at, lng))})</span>` : "")).join("<br>");
  const rows: { label: string; value: string; bold?: boolean }[] = [{ label: x.project, value: escapeHtml(g.description || g.project_name) }];
  if (g.location) rows.push({ label: lng === "es" ? "Ubicación" : "Location", value: escapeHtml(g.location) });
  rows.push({ label: many ? x.scopes : x.scope, value: scopeList });
  if (g.walkthrough_at) rows.push({ label: s.rowWalk, value: escapeHtml(formatWhen(g.walkthrough_at, lng)) + (g.walkthrough_location ? `<br><span style="color:${C.muted};">${escapeHtml(g.walkthrough_location)}</span>` : "") });
  if (g.questions_due_at) rows.push({ label: s.rowQuestions, value: escapeHtml(formatWhen(g.questions_due_at, lng)) });
  rows.push({ label: x.due, value: escapeHtml(when), bold: true });
  const answering = kind !== "reminder_due", no = `${link}&a=no`;
  const quiet = `<a href="${escapeHtml(no)}" target="_blank" style="display:inline-block;background:#ffffff;color:${C.navy};text-decoration:none;${F};font-size:15px;font-weight:700;padding:13px 24px;border:1px solid #9aa7b4;border-radius:3px;">${many ? x.noAll : x.noOne}</a>`;
  const buttons = answering
    ? `<p style="margin:20px 0 12px;${F};font-size:17px;font-weight:700;color:${C.ink};">${x.ask}</p><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:0 10px 10px 0;">${button(link, x.yes)}</td><td style="padding:0 0 10px;">${quiet}</td></tr></table>`
    : `<div style="padding:16px 0 8px;">${button(link, x.open)}</div>`;
  const small = (t: string) => p(t, `font-size:13px;color:${C.muted};`);
  const inner = greeting(who, lng) + p(intro) + detailsTable(rows) + `<div style="height:12px;line-height:12px;font-size:0;">&nbsp;</div>`
    + (many ? p(x.many) : "") + buttons + small((many && answering ? `${x.only} ` : "") + x.signs)
    + (kind === "invite" ? small(s.newToPortal(`${PORTAL_URL}/faq.html`)) : "") + p(s.questionsReply(escapeHtml(g.leeward_name)));
  const html = shell(lng, { kicker: stripTags(kind === "invite" ? s.bannerInvite : s.bannerReminder), title: g.project_name, sub: s.dueBy(when) }, inner, s.footerBid);
  const subject = kind === "invite" ? x.subject(g.project_name) : kind === "reminder_due" ? x.subjectDue(g.project_name, when) : x.subjectNo(g.project_name);
  const text = [s.hello(who), "", stripTags(intro), "", ...rows.map((r) => `${r.label}: ${stripTags(r.value)}`), "", ...(many ? [stripTags(x.many), ""] : []),
    ...(answering ? [x.ask, `${x.yes}: ${link}`, `${many ? x.noAll : x.noOne}: ${no}`] : [`${x.open}: ${link}`]), "", stripTags(s.questionsReply(g.leeward_name)), "", "The Leeward Group LLC", OFFICE_ADDRESS].join("\n");
  return { subject, html, text };
}

// deno-lint-ignore no-explicit-any
export function packageForEmail(pkg: any, project: any): BidPackageForEmail {
  const siteAddress = project
    ? [project.site_address, [project.site_city, project.site_state].filter(Boolean).join(", "), project.site_zip].filter(Boolean).join(" ").trim()
    : "";
  return {
    name: pkg.name,
    scope: pkg.scope || null,
    location: pkg.location || siteAddress || null,
    due_at: pkg.due_at,
    walkthrough_at: pkg.walkthrough_at || null,
    walkthrough_location: pkg.walkthrough_location || null,
    questions_due_at: pkg.questions_due_at || null,
    contact_name: pkg.contact_name,
    contact_email: pkg.contact_email,
    contact_phone: pkg.contact_phone || null,
    project_name: project?.name || "Project",
  };
}

function simpleEmail(lng: Lang, banner: string, name: string, paragraphs: string[], buttonHref: string | null, buttonLabel: string | null, note: string | null): string {
  const inner = greeting(name, lng)
    + paragraphs.map((t) => p(t)).join("")
    + (buttonHref && buttonLabel ? cta(buttonHref, buttonLabel, note ? escapeHtml(note) : null) : "");
  return shell(lng, { kicker: strings(lng).portalKicker, title: stripTags(banner) }, inner, `${strings(lng).footerPortal} ${strings(lng).replyNote}`);
}

function textOf(name: string, lng: Lang, paragraphs: string[], link: string | null, note: string | null): string {
  const s = strings(lng);
  return [s.hello(name), "", ...paragraphs.map((t) => stripTags(t) + "\n"), ...(link ? [link, ""] : []), ...(note ? [note, ""] : []), s.thanks, "The Leeward Group", "", `The Leeward Group LLC · ${OFFICE_ADDRESS}`].join("\n");
}

export function renderSignInEmail(lng: Lang, name: string, link: string, minutes: number): Rendered {
  const s = strings(lng);
  const note = s.signInNote(minutes);
  return { subject: s.subjSignIn, html: simpleEmail(lng, s.bannerSignIn, name, [s.signInBody], link, s.signInButton, note), text: textOf(name, lng, [s.signInBody], link, note) };
}

export function renderApplicationReceivedEmail(lng: Lang, name: string, companyName: string, link: string): Rendered {
  const s = strings(lng);
  const paras = [s.receivedBody(escapeHtml(companyName)), s.receivedButtonNote];
  return { subject: s.subjReceived, html: simpleEmail(lng, s.bannerReceived, name, paras, link, s.signInButton, s.signInNote(60)), text: textOf(name, lng, paras, link, null) };
}

export function renderApprovedEmail(lng: Lang, name: string, companyName: string, link: string, hours: number): Rendered {
  const s = strings(lng);
  const paras = [s.approvedBody(escapeHtml(companyName))];
  const note = s.approvedNote(hours);
  return { subject: s.subjApproved, html: simpleEmail(lng, s.bannerApproved, name, paras, link, s.signInButton, note), text: textOf(name, lng, paras, link, note) };
}

export function renderRejectedEmail(lng: Lang, name: string, companyName: string, reason: string | null): Rendered {
  const s = strings(lng);
  const paras = [s.rejectedBody(escapeHtml(companyName))];
  if (reason) paras.push(`<b>${s.rejectedReason}</b> ${escapeHtml(reason)}`);
  paras.push(s.rejectedContact);
  return { subject: s.subjRejected, html: simpleEmail(lng, s.bannerRejected, name, paras, null, null, null), text: textOf(name, lng, paras, null, null) };
}

export function renderTeamInviteEmail(lng: Lang, name: string, inviterName: string, companyName: string, link: string, hours: number): Rendered {
  const s = strings(lng);
  const paras = [s.teamBody(escapeHtml(inviterName), escapeHtml(companyName))];
  const note = s.approvedNote(hours);
  return { subject: s.subjTeam(companyName), html: simpleEmail(lng, s.bannerTeam, name, paras, link, s.signInButton, note), text: textOf(name, lng, paras, link, note) };
}

export function renderProjectCoiEmail(lng: Lang, name: string, companyName: string, projectName: string, link: string, hours: number): Rendered {
  const s = strings(lng);
  const paras = [s.coiProjectIntro(escapeHtml(companyName), escapeHtml(projectName)), s.coiAsk];
  const note = s.approvedNote(hours);
  return {
    subject: s.subjCoi(projectName, companyName),
    html: simpleEmail(lng, s.bannerCoi, name, paras, link, s.coiButton, note),
    text: textOf(name, lng, paras, link, note),
  };
}

export function renderProposalRequestEmail(lng: Lang, name: string, companyName: string, projectName: string, link: string, hours: number, reminder: boolean): Rendered {
  const s = strings(lng);
  const c = escapeHtml(companyName), pr = escapeHtml(projectName);
  const paras = [reminder ? s.proposalReminder(c, pr) : s.proposalIntro(c, pr), s.proposalAsk];
  const note = s.approvedNote(hours);
  return {
    subject: s.subjProposal(projectName, companyName),
    html: simpleEmail(lng, s.bannerProposal, name, paras, link, s.proposalButton, note),
    text: textOf(name, lng, paras, link, note),
  };
}

export function renderPaperworkEmail(
  lng: Lang,
  name: string,
  companyName: string,
  projectName: string,
  approved: boolean,
  returned: { label: string; note: string }[],
  note: string | null,
  link: string,
  hours: number,
): Rendered {
  const es = lng === "es";
  const c = escapeHtml(companyName);
  const p = escapeHtml(projectName);
  const paras: string[] = [];
  if (approved) {
    paras.push(es
      ? `The Leeward Group aprobó los documentos de <b>${c}</b> para <b>${p}</b>. El alcance, los documentos y los contactos del proyecto ya están disponibles en el Portal de Proveedores.`
      : `The Leeward Group approved <b>${c}</b>'s documentation for <b>${p}</b>. The project's scope, documents and contacts are now open in the Vendor Portal.`);
  } else {
    paras.push(es
      ? `The Leeward Group revisó los documentos de <b>${c}</b> para <b>${p}</b> y devolvió lo siguiente. Corríjalo y vuelva a subirlo en la carpeta del proyecto en el Portal de Proveedores:`
      : `The Leeward Group reviewed <b>${c}</b>'s documentation for <b>${p}</b> and returned the following. Please correct it and upload it again in the project's folder in the Vendor Portal:`);
    returned.forEach((r) => paras.push(`<b>${escapeHtml(r.label)}:</b> ${escapeHtml(r.note)}`));
  }
  if (note) paras.push(`<b>${es ? "Nota de The Leeward Group:" : "Note from The Leeward Group:"}</b> ${escapeHtml(note)}`);
  const subject = approved
    ? (es ? `Documentos aprobados – ${projectName}` : `Documentation approved – ${projectName}`)
    : (es ? `Documentos devueltos – ${projectName}` : `Documentation returned – ${projectName}`);
  const banner = approved ? (es ? "Documentos Aprobados" : "Documentation Approved") : (es ? "Documentos Devueltos" : "Documentation Returned");
  const button = es ? "Abrir el proyecto" : "Open the project";
  const linkNote = strings(lng).approvedNote(hours);
  return { subject, html: simpleEmail(lng, banner, name, paras, link, button, linkNote), text: textOf(name, lng, paras, link, linkNote) };
}

function money2(value: unknown): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatDay(value: string | null | undefined, lng: Lang = "en"): string {
  if (!value) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00Z`) : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(lng === "es" ? "es-US" : "en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: TZ });
}

export function renderPaymentSentEmail(
  lng: Lang,
  name: string,
  companyName: string,
  projectName: string,
  pay: {
    invoiceNumber: string;
    amount: number | string;
    checkNumber: string;
    mailedOn: string;
    mailingAddress: string;
    amountOwed?: number | string | null;
    expectedBy?: string | null;
  },
  link: string,
  hours: number,
): Rendered {
  const es = lng === "es";
  const c = escapeHtml(companyName);
  const p = escapeHtml(projectName);
  const inv = escapeHtml(pay.invoiceNumber);
  const owed = pay.amountOwed != null && Number(pay.amountOwed) > 0;
  const paras = [
    es
      ? `The Leeward Group envió por correo un pago a <b>${c}</b> por la factura <b>${inv}</b> de <b>${p}</b>.`
      : `The Leeward Group has mailed a payment to <b>${c}</b> for invoice <b>${inv}</b> on <b>${p}</b>.`,
    `<b>${es ? "Monto:" : "Amount:"}</b> ${escapeHtml(money2(pay.amount))}`,
    `<b>${es ? "Método:" : "Method:"}</b> ${es ? "Cheque por correo" : "Mailed check"}`,
    `<b>${es ? "Número de cheque:" : "Check number:"}</b> ${escapeHtml(pay.checkNumber)}`,
    `<b>${es ? "Enviado el:" : "Mailed on:"}</b> ${escapeHtml(formatDay(pay.mailedOn, lng))}`,
    `<b>${es ? "Enviado a:" : "Mailed to:"}</b> ${escapeHtml(pay.mailingAddress)}`,
  ];
  if (owed) {
    const by = pay.expectedBy ? ` · ${es ? "esperado para el" : "expected by"} ${escapeHtml(formatDay(pay.expectedBy, lng))}` : "";
    paras.push(`<b>${es ? "Saldo pendiente:" : "Still owed:"}</b> ${escapeHtml(money2(pay.amountOwed))}${by}`);
  }
  paras.push(es
    ? "Por favor, espere el tiempo de entrega del correo. Si el cheque no llega, responda a este correo."
    : "Please allow time for mail delivery. If the check does not arrive, reply to this email.");
  const subject = es ? `Pago enviado – ${projectName} – ${pay.invoiceNumber}` : `Payment sent – ${projectName} – ${pay.invoiceNumber}`;
  const banner = es ? "Pago Enviado" : "Payment Sent";
  const button = es ? "Ver la factura" : "View Invoice";
  const note = strings(lng).approvedNote(hours);
  return { subject, html: simpleEmail(lng, banner, name, paras, link, button, note), text: textOf(name, lng, paras, link, note) };
}

export function renderInvoiceReturnedEmail(
  lng: Lang,
  name: string,
  companyName: string,
  projectName: string,
  inv: { invoiceNumber: string; amount: number | string; returnedOn: string; note: string },
  link: string,
  hours: number,
): Rendered {
  const es = lng === "es";
  const c = escapeHtml(companyName);
  const p = escapeHtml(projectName);
  const n = escapeHtml(inv.invoiceNumber);
  const paras = [
    es
      ? `The Leeward Group revisó la factura <b>${n}</b> de <b>${c}</b> para <b>${p}</b> y la devolvió. No se pagará como fue enviada.`
      : `The Leeward Group reviewed invoice <b>${n}</b> from <b>${c}</b> for <b>${p}</b> and returned it. It will not be paid as submitted.`,
    `<b>${es ? "Monto:" : "Amount:"}</b> ${escapeHtml(money2(inv.amount))}`,
    `<b>${es ? "Devuelta el:" : "Returned on:"}</b> ${escapeHtml(formatDay(inv.returnedOn, lng))}`,
    `<b>${es ? "Nota de The Leeward Group:" : "Note from The Leeward Group:"}</b> ${escapeHtml(inv.note)}`,
    es
      ? "Corrija la factura según la nota y envíela de nuevo en el Portal de Proveedores con un número de factura nuevo."
      : "Please correct the invoice using the note above and submit it again in the Vendor Portal with a new invoice number.",
  ];
  const subject = es ? `Factura devuelta – ${projectName} – ${inv.invoiceNumber}` : `Invoice returned – ${projectName} – ${inv.invoiceNumber}`;
  const banner = es ? "Factura Devuelta" : "Invoice Returned";
  const button = es ? "Enviar factura corregida" : "Submit Corrected Invoice";
  const note = strings(lng).approvedNote(hours);
  return { subject, html: simpleEmail(lng, banner, name, paras, link, button, note), text: textOf(name, lng, paras, link, note) };
}

export function renderScheduleChangedEmail(
  lng: Lang,
  name: string,
  projectName: string,
  changes: { item: string; oldDates: string; newDates: string }[],
  contactName: string,
  link: string,
  hours: number,
): Rendered {
  const es = lng === "es";
  const p = escapeHtml(projectName);
  const paras = [
    es
      ? `Sus fechas en <b>${p}</b> cambiaron. Sus demás fechas no cambiaron.`
      : `Your dates on <b>${p}</b> have changed. Your other dates are unchanged.`,
    ...changes.map((ch) => `<b>${escapeHtml(ch.item)}:</b> ${escapeHtml(ch.newDates)} <span style="color:#8a8a8a;text-decoration:line-through;">${escapeHtml(ch.oldDates)}</span>`),
    es
      ? `¿Preguntas sobre estas fechas? Responda a este correo y ${escapeHtml(contactName)} se comunicará con usted.`
      : `Questions about these dates? Reply to this email and ${escapeHtml(contactName)} will get back to you.`,
  ];
  const textParas = [
    paras[0],
    ...changes.map((ch) => `${ch.item}: ${es ? "ahora" : "now"} ${ch.newDates} (${es ? "antes" : "was"} ${ch.oldDates})`),
    paras[paras.length - 1],
  ];
  const subject = es ? `Cambio de calendario – ${projectName}` : `Schedule change – ${projectName}`;
  const banner = es ? "Cambio de Calendario" : "Schedule Change";
  const button = es ? "Ver su calendario" : "View Your Schedule";
  const note = strings(lng).approvedNote(hours);
  return { subject, html: simpleEmail(lng, banner, name, paras, link, button, note), text: textOf(name, lng, textParas, link, note) };
}

export function renderPlainVendorEmail(
  lng: Lang, name: string, subject: string, banner: string, paragraphs: string[], link: string | null, buttonLabel: string | null, note: string | null,
): Rendered {
  return {
    subject,
    html: simpleEmail(lng, banner, name, paragraphs.map((t) => escapeHtml(t)), link, buttonLabel, note),
    text: textOf(name, lng, paragraphs, link, note),
  };
}

export function renderStaffEmail(opts: {
  subject: string; title: string; sub?: string | null; paragraphs: string[];
  rows?: { label: string; value: string }[]; link?: string | null; buttonLabel?: string | null;
  note?: string | null; footer: string; greeting?: string;
}): Rendered {
  const rows = (opts.rows || []).map((r) => ({ label: r.label, value: escapeHtml(r.value) }));
  const inner = `<p style="margin:0 0 16px;${F};font-size:15px;line-height:1.6;color:${C.text};">${escapeHtml(opts.greeting || "Hello,")}</p>`
    + opts.paragraphs.map((t) => p(t)).join("")
    + detailsTable(rows)
    + (opts.link && opts.buttonLabel ? cta(opts.link, escapeHtml(opts.buttonLabel), opts.note ? escapeHtml(opts.note) : null)
      : opts.note ? `<p style="margin:16px 0 0;${F};font-size:13px;line-height:1.6;color:${C.muted};">${escapeHtml(opts.note)}</p>` : "");
  const html = shell("en", { kicker: "Staff Notice", title: opts.title, sub: opts.sub || null }, inner, escapeHtml(opts.footer), "Leeward Group Staff Portal");
  const text = [
    opts.greeting || "Hello,", "",
    ...opts.paragraphs.map((t) => stripTags(t)), "",
    ...(opts.rows || []).map((r) => `${r.label}: ${r.value}`),
    ...(opts.link ? ["", `${opts.buttonLabel || "Open"}: ${opts.link}`] : []),
    ...(opts.note ? ["", opts.note] : []),
    "", "Thank you,", "Leeward Group Staff Portal", "", `The Leeward Group LLC · ${OFFICE_ADDRESS}`, opts.footer,
  ].join("\n");
  return { subject: opts.subject, html, text };
}

// "You have been added to <company>" for someone who ALREADY has a Vendor
// Portal login on another company (2026-12-17, design canvas "Vendor Portal —
// multiple companies" › Member email). Same template as the team invite; no
// first-time FAQ note, plus the read-only reminder for members.
export function renderAddedToCompanyEmail(lng: Lang, name: string, holderName: string, companyName: string, link: string, hours: number, isHolder: boolean): Rendered {
  const es = lng === "es";
  const h = escapeHtml(holderName), c = escapeHtml(companyName);
  const paras = [
    es ? `<b>${h}</b> lo agregó a la cuenta de <b>${c}</b> en el Portal de Proveedores de Leeward.`
       : `<b>${h}</b> added you to the <b>${c}</b> account on the Leeward Vendor Portal.`,
    es ? `Ya tiene una cuenta en el Portal de Proveedores, así que no hay nada nuevo que configurar. Use el mismo correo para iniciar sesión. <b>${c}</b> ahora aparece en Mis empresas en su panel, junto a sus otras empresas.`
       : `You already have a Vendor Portal login, so there is nothing new to set up. Use the same email to sign in. <b>${c}</b> now shows under My companies on your dashboard, next to your other companies.`,
  ];
  const readOnly = es
    ? `<b>Tiene acceso de solo lectura a ${c}.</b> Solo el titular de la cuenta, ${h}, puede actuar en nombre de la empresa.`
    : `<b>You have read-only access to ${c}.</b> Only the account holder, ${h}, can act on behalf of the company.`;
  const box = `<p style="margin:0 0 16px;background:#fdecec;border-radius:4px;padding:12px 14px;${F};font-size:13px;line-height:1.55;color:#8a1f1f;">${readOnly.replace(/<b>/g, "<strong>").replace(/<\/b>/g, "</strong>")}</p>`;
  const note = strings(lng).approvedNote(hours);
  const button = es ? `Abrir ${companyName}` : `Open ${companyName}`;
  const inner = greeting(name, lng) + paras.map((t) => p(t)).join("") + (isHolder ? "" : box) + cta(link, escapeHtml(button), escapeHtml(note));
  const title = es ? `Fue agregado a ${companyName}` : `You have been added to ${companyName}`;
  return {
    subject: es ? `Fue agregado a ${companyName} en el Portal de Proveedores de Leeward` : `You have been added to ${companyName} on the Leeward Vendor Portal`,
    html: shell(lng, { kicker: strings(lng).portalKicker, title, sub: es ? `Agregado por ${holderName}` : `Added by ${holderName}` }, inner, `${strings(lng).footerPortal} ${strings(lng).replyNote}`),
    text: textOf(name, lng, [...paras, ...(isHolder ? [] : [readOnly])], link, note),
  };
}
