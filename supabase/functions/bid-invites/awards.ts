// The bid sheet: accept a bid, ask vendors about a split, send a bid back (2027-01-01).
// The checks and saving happen in Postgres (bid_accept, bid_split_ask), all at once or not at all.
import { isValidEmail, json, pause, sendEmail, serviceClient } from "../_shared/bid-common.ts";
import { inviteLink, packageForEmail, renderBidEmail, renderPlainVendorEmail } from "../_shared/bid-email.ts";
import { type Lang, type Row, normalizeEmail } from "../_shared/vendor-common.ts";

const PROJECT = "id, name, site_address, site_city, site_state, site_zip";
const problem = (e: Row) => json({ ok: false, error: /bid_accept|bid_split|sent_back|schema cache/i.test(e.message || "") && e.code !== "P0001" ? "Run supabase-bid-sheet.sql in Supabase first." : e.message }, 400);

async function langs(admin: Row, emails: string[]): Promise<Map<string, Lang>> {
  const list = [...new Set(emails.map(normalizeEmail).filter(Boolean))];
  const { data } = list.length ? await admin.from("vendor_users").select("email, language").in("email", list) : { data: [] };
  return new Map<string, Lang>((data || []).map((u: Row) => [normalizeEmail(u.email), u.language === "es" ? "es" : "en"] as [string, Lang]));
}
async function invitesOf(admin: Row, ids: string[]): Promise<Row[]> {
  if (!ids.length) return [];
  const { data, error } = await admin.from("bid_invites").select("*").in("id", ids);
  if (error) throw error;
  const { data: pk, error: e2 } = await admin.from("bid_packages").select("*").in("id", [...new Set((data || []).map((i: Row) => i.package_id))]);
  if (e2) throw e2;
  const byId = new Map<string, Row>((pk || []).map((p: Row) => [p.id, p]));
  return (data || []).map((i: Row) => ({ ...i, pkg: byId.get(i.package_id) }));
}
// One email for each vendor contact, however many cost codes it covers.
function byVendor(list: Row[]): Row[][] {
  const m = new Map<string, Row[]>();
  for (const i of list) { const k = `${i.company_id ?? i.company_name}|${normalizeEmail(i.contact_email)}`; m.set(k, [...(m.get(k) || []), i]); }
  return [...m.values()];
}
async function mailVendors(admin: Row, list: Row[], make: (rows: Row[], lng: Lang, name: string, link: string) => Row, after?: (rows: Row[]) => Promise<void>) {
  const groups = byVendor(list), lang = await langs(admin, list.map((i) => i.contact_email)), failed: Row[] = [];
  let emailed = 0;
  for (let n = 0; n < groups.length; n++) {
    const rows = groups[n], i = rows[0], to = String(i.contact_email || "").trim();
    if (!isValidEmail(to)) { failed.push({ company_name: i.company_name, error: "No email on file" }); continue; }
    if (n) await pause();
    const mail = make(rows, lang.get(normalizeEmail(to)) || "en", String(i.contact_name || "").trim() || i.company_name, inviteLink(i.token));
    const r = await sendEmail({ to, subject: mail.subject, html: mail.html, text: mail.text, replyTo: i.pkg?.contact_email || null });
    if (!r.ok) { failed.push({ company_name: i.company_name, error: r.error || "Unknown error" }); continue; }
    emailed++;
    if (after) await after(rows);
  }
  return { emailed, failed };
}

export async function accept(body: Row, staffName: string) {
  const admin = serviceClient(), project = String(body.project_id || "");
  const args = { p_project: project, p_lines: body.round_id ? null : body.lines || null, p_round: body.round_id || null, p_way: body.way || null, p_by: staffName };
  const dry = await admin.rpc("bid_accept", { ...args, p_dry: true });
  if (dry.error) return problem(dry.error);

  const first = await invitesOf(admin, dry.data.winners.map((w: Row) => w.invite_id));
  const ids = [...new Set(first.map((i) => i.company_id).filter((x) => x != null))];
  const { data: cos } = ids.length ? await admin.from("Companies").select("id, COIExempt").in("id", ids) : { data: [] };
  const exempt = new Set((cos || []).filter((c: Row) => c.COIExempt).map((c: Row) => String(c.id)));
  const needs = (i: Row) => !exempt.has(String(i.company_id));
  if (first.some(needs)) {
    const { data: tpl } = await admin.from("project_coi_templates").select("project_id").eq("project_id", project).maybeSingle();
    if (!tpl) return json({ ok: false, error: "Post this project's COI template before accepting a bid. Vendors can't upload their COI without it.", code: "no_template" }, 409);
  }

  const done = await admin.rpc("bid_accept", { ...args, p_dry: false });
  if (done.error) return problem(done.error);
  const winners = await invitesOf(admin, done.data.winners.map((w: Row) => w.invite_id)), losers = await invitesOf(admin, done.data.losers);
  const { data: proj } = await admin.from("projects").select(PROJECT).eq("id", project).maybeSingle();
  const lang = await langs(admin, [...winners, ...losers].map((i) => i.contact_email)), failed: Row[] = [];
  const todo = [...(body.notify_winner ? winners.map((i) => ({ i, kind: "awarded" as const })) : []), ...(body.notify_others ? losers.map((i) => ({ i, kind: "not_selected" as const })) : [])];
  let emailed = 0;
  for (let n = 0; n < todo.length; n++) {
    const { i, kind } = todo[n], coi = kind === "awarded" && needs(i);
    if (n) await pause();
    const mail = renderBidEmail(kind, packageForEmail(i.pkg, proj), i, { lang: lang.get(normalizeEmail(i.contact_email)) || "en", coiRequest: coi });
    const r = isValidEmail(i.contact_email) ? await sendEmail({ to: i.contact_email, subject: mail.subject, html: mail.html, text: mail.text, replyTo: i.pkg?.contact_email }) : { ok: false, error: "No email on file" };
    if (!r.ok) { failed.push({ company_name: i.company_name, error: r.error || "Unknown error" }); continue; }
    emailed++;
    const at = new Date().toISOString();
    await admin.from("bid_invites").update({ result_emailed_at: at, ...(coi ? { coi_requested_at: at, coi_requested_by_name: "Leeward Systems", coi_received_at: null } : {}) }).eq("id", i.id);
  }
  return json({ ok: true, winners: winners.map((w) => ({ invite_id: w.id, company_name: w.company_name, amount: w.awarded_amount })), emailed, failed });
}

const scopesOf = (rows: Row[]) => [...new Set(rows.map((r) => String(r.pkg?.name || "")).filter(Boolean))].join(", ");

export async function splitAsk(body: Row, staffName: string) {
  const admin = serviceClient(), project = String(body.project_id || "");
  const { data: round, error } = await admin.rpc("bid_split_ask", { p_project: project, p_lines: body.lines || null, p_way: body.way || null, p_by: staffName });
  if (error) return problem(error);
  const { data: asks } = await admin.from("bid_split_asks").select("invite_id").eq("round_id", round);
  const { data: proj } = await admin.from("projects").select("name").eq("id", project).maybeSingle();
  const name = proj?.name || "a project", list = await invitesOf(admin, (asks || []).map((a: Row) => a.invite_id));
  const r = await mailVendors(admin, list, (rows, lng, who, link) => lng === "es"
    ? renderPlainVendorEmail("es", who, `Nos gustaría trabajar con ustedes en ${name}`, "Confirme su precio", [`Nos gustaría que hicieran trabajo de ${scopesOf(rows)} en ${name}.`, "Abra el portal para ver qué edificios son y decirnos si su precio todavía funciona. Puede cambiarlo si es necesario."], link, "Ver el trabajo", "El botón inicia su sesión. No necesita contraseña.")
    : renderPlainVendorEmail("en", who, `We'd like to work with you on ${name}`, "Confirm your price", [`We'd like you to do work on ${scopesOf(rows)} at ${name}.`, "Open the portal to see which buildings they are, and tell us if your price still works. You can change it if you need to."], link, "See the work", "The button signs you in. No password needed."));
  return json({ ok: true, round_id: round, ...r });
}

export async function splitCancel(body: Row) {
  const admin = serviceClient();
  const { data, error } = await admin.from("bid_split_asks").update({ status: "canceled" }).eq("round_id", String(body.round_id || "")).in("status", ["asked", "works", "new_price"]).select("id");
  if (error) return problem(error);
  if (!data?.length) return json({ ok: false, error: "That split was already finished. Reload the page." }, 409);
  return json({ ok: true });
}

export async function sendBack(body: Row, staffName: string) {
  const ids: string[] = Array.isArray(body.invite_ids) ? body.invite_ids.map(String).slice(0, 200) : [], note = String(body.note || "").trim().slice(0, 1000);
  if (!ids.length) return json({ ok: false, error: "Pick a bid to send back." }, 400);
  if (!note) return json({ ok: false, error: "Tell the vendor what needs fixing." }, 400);
  const admin = serviceClient(), list = await invitesOf(admin, ids);
  const bad = list.find((i) => i.status !== "bid_received" || i.pkg?.status !== "open");
  if (bad || list.length !== ids.length) return json({ ok: false, error: `${bad?.company_name || "That vendor"}'s bid can't be sent back anymore. Reload the page.` }, 409);
  const { data: live, error: le } = await admin.from("bid_split_asks").select("id").in("invite_id", ids).in("status", ["asked", "works", "new_price"]);
  if (le) return problem(le);
  if (live?.length) return json({ ok: false, error: "This vendor is being asked about a split. Go back to one vendor first." }, 409);
  const { error } = await admin.from("bid_invites").update({ sent_back_at: new Date().toISOString(), sent_back_note: note, sent_back_by_name: staffName }).in("id", ids);
  if (error) return problem(error);
  const { data: proj } = await admin.from("projects").select("name").eq("id", list[0].pkg.project_id).maybeSingle();
  const name = proj?.name || "a project";
  const r = await mailVendors(admin, list, (rows, lng, who, link) => lng === "es"
    ? renderPlainVendorEmail("es", who, `Su cotización para ${name} necesita un cambio`, "Cotización devuelta", [`Gracias por su cotización para ${scopesOf(rows)}. Antes de seguir necesitamos un cambio:`, `“${note}”`, "Sus precios están guardados. Suba la propuesta nueva y envíela otra vez."], link, "Corregir mi cotización", "El botón inicia su sesión. No necesita contraseña.")
    : renderPlainVendorEmail("en", who, `Your bid for ${name} needs a quick fix`, "Bid sent back", [`Thanks for your bid on ${scopesOf(rows)}. We need one thing fixed before we can go on:`, `"${note}"`, "Your prices are saved. Upload the new proposal and send it again."], link, "Fix my bid", "The button signs you in. No password needed."));
  return json({ ok: true, ...r });
}
