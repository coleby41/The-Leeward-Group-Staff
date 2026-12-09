// Vendor COI expiration reminders -- EMPLOYEE-facing only (see
// sql/supabase-coi-notifications-setup.sql for the original design).
//
// Runs once a day (pg_cron + pg_net -- sql/supabase-coi-notifications-cron-setup.sql),
// works out which of the four phases each vendor is in today, and sends ONE
// digest email per recipient with a section per phase they're subscribed to.
//
// 2026-12-08 redesign (Coleby): uses the "Email Redesign – All Emails" staff
// template (gray page, white card, "Staff Notice" label, navy button, gray
// footer). Each vendor is its name in bold, the sites it's working on, and one
// plain sentence: when it expired / expires and who last asked for a new COI
// (a staff member, or "Leeward Systems" when the award email asked for it).
// Needs sql/supabase-coi-reminder-email-setup.sql for the "who" part; without
// it the email still works and just leaves the name out.
//
// Deploy: supabase functions deploy send-coi-reminders --no-verify-jwt
// Secrets: RESEND_API_KEY, RESEND_FROM_EMAIL, APP_URL (optional, for the button).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const FROM_EMAIL = Deno.env.get("RESEND_FROM_EMAIL") || "COI Alerts <onboarding@resend.dev>";
const APP_URL = Deno.env.get("APP_URL") || "";
const OFFICE_ADDRESS = "PO Box 3579, Wilmington, NC 28406";

const PHASES = ["expired_daily", "7_day_daily", "30_day", "60_day"] as const; // order shown in the email
type Phase = typeof PHASES[number];

const PHASE_LABEL: Record<Phase, string> = {
  "expired_daily": "Expired",
  "7_day_daily": "Expiring this week",
  "30_day": "Expiring in 30 days",
  "60_day": "Expiring in 60 days",
};

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// "Today" in the business's own timezone, not UTC.
const BUSINESS_TZ = "America/New_York";
function todayInBusinessTz(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TZ }).format(new Date());
}
function daysBetween(todayIso: string, targetIso: string): number {
  const today = new Date(`${todayIso}T00:00:00Z`);
  const target = new Date(`${targetIso}T00:00:00Z`);
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}
// "Nov 30" (adds the year when it isn't this year)
function shortDate(iso: string, todayIso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const sameYear = iso.slice(0, 4) === todayIso.slice(0, 4);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}
function longDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}
// Request times are timestamps; show the Eastern calendar day.
function dayOf(ts: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TZ }).format(new Date(ts));
}
const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const countWord = (n: number) => (n < WORDS.length ? WORDS[n] : String(n));

interface CompanyRow { id: number; Name: string | null; COIExpiresOn: string; COIExempt: boolean | null; }
interface DueItem { company: CompanyRow; daysUntil: number; }
interface WorkInfo {
  working: Set<number> | null;                       // null = work tables missing, remind everyone
  sites: Map<number, Map<string, Set<string>>>;      // company -> project id -> scopes
  projectNames: Map<string, string>;
  lastAsk: Map<number, { at: string; by: string | null }>;
  pendingCoi: Set<number>;                           // a new COI is uploaded, waiting for staff
}

// Who's still working where, what they're doing there, and the last COI request.
// deno-lint-ignore no-explicit-any
async function loadWork(supabase: any): Promise<WorkInfo> {
  const info: WorkInfo = { working: null, sites: new Map(), projectNames: new Map(), lastAsk: new Map(), pendingCoi: new Set() };

  const work = await supabase.from("vendor_project_work").select("company_id, project_id, work_completed_on");
  const done = new Set((work.data || []).filter((r: { work_completed_on: string | null }) => r.work_completed_on)
    .map((r: { company_id: number; project_id: string }) => `${r.company_id}::${r.project_id}`));

  // coi_requested_by_name only exists once the 2026-12-08 SQL has run.
  const pickInvites = (withName: boolean) => supabase.from("bid_invites")
    .select(`company_id, coi_requested_at${withName ? ", coi_requested_by_name" : ""}, bid_packages!package_id(project_id, name)`).eq("status", "awarded");
  const pickAssignments = (withName: boolean) => supabase.from("vendor_project_assignments")
    .select(`company_id, project_id, hidden, scope, coi_requested_at${withName ? ", coi_requested_by_name" : ""}`);
  let [inv, asg] = await Promise.all([pickInvites(true), pickAssignments(true)]);
  if (inv.error) inv = await pickInvites(false);
  if (asg.error) asg = await pickAssignments(false);
  if (work.error || inv.error || asg.error) {
    console.warn("work info:", work.error?.message || inv.error?.message || asg.error?.message);
    return info;
  }

  const working = new Set<number>();
  const addSite = (companyId: number, projectId: string, scope: string | null) => {
    if (!info.sites.has(companyId)) info.sites.set(companyId, new Map());
    const byProject = info.sites.get(companyId)!;
    if (!byProject.has(projectId)) byProject.set(projectId, new Set());
    if (scope && scope.trim()) byProject.get(projectId)!.add(scope.trim());
  };
  const noteAsk = (companyId: number, at: string | null, by: string | null) => {
    if (!at) return;
    const prev = info.lastAsk.get(companyId);
    if (!prev || at > prev.at) info.lastAsk.set(companyId, { at, by: by || null });
  };

  for (const r of inv.data || []) {
    const pkg = Array.isArray(r.bid_packages) ? r.bid_packages[0] : r.bid_packages;
    const id = Number(r.company_id);
    noteAsk(id, r.coi_requested_at, r.coi_requested_by_name);
    if (pkg?.project_id && !done.has(`${r.company_id}::${pkg.project_id}`)) { working.add(id); addSite(id, pkg.project_id, pkg.name); }
  }
  for (const r of asg.data || []) {
    const id = Number(r.company_id);
    noteAsk(id, r.coi_requested_at, r.coi_requested_by_name);
    if (!r.hidden && !done.has(`${r.company_id}::${r.project_id}`)) { working.add(id); addSite(id, r.project_id, r.scope); }
  }
  info.working = working;

  const projectIds = [...new Set([...info.sites.values()].flatMap((m) => [...m.keys()]))];
  if (projectIds.length) {
    const { data } = await supabase.from("projects").select("id, name").in("id", projectIds);
    for (const p of data || []) info.projectNames.set(p.id, p.name || "Project");
  }

  const pending = await supabase.from("vendor_cois").select("company_id").eq("status", "pending");
  if (!pending.error) for (const r of pending.data || []) info.pendingCoi.add(Number(r.company_id));
  return info;
}

// "Wrightsboro Business Park (Bldg 2, Bldg 3), Riverside Lofts"
function sitesLine(info: WorkInfo, companyId: number): string {
  const byProject = info.sites.get(companyId);
  if (!byProject || !byProject.size) return "";
  return [...byProject.entries()]
    .map(([pid, scopes]) => `${info.projectNames.get(pid) || "Project"}${scopes.size ? ` (${[...scopes].join(", ")})` : ""}`)
    .sort()
    .join(", ");
}

// "Expired Nov 30. Leeward Systems last asked for a new one on Dec 1."
function statusLine(item: DueItem, info: WorkInfo, today: string): string {
  const id = Number(item.company.id);
  const when = item.daysUntil < 0
    ? `Expired ${shortDate(item.company.COIExpiresOn, today)}.`
    : item.daysUntil === 0 ? "Expires today." : `Expires ${shortDate(item.company.COIExpiresOn, today)}.`;
  const ask = info.lastAsk.get(id);
  // Only count a request made for this certificate's cycle (within ~90 days).
  const recent = ask && daysBetween(dayOf(ask.at), today) <= 90 ? ask : null;
  let asked = recent
    ? `${recent.by ? `${recent.by} last asked` : "Last asked"} for a new one on ${shortDate(dayOf(recent.at), today)}.`
    : "No one has asked for a new one yet.";
  if (info.pendingCoi.has(id)) asked += " A new COI is waiting to be checked.";
  return `${when} ${asked}`;
}

Deno.serve(async (_req: Request) => {
  if (!RESEND_API_KEY) {
    console.error("RESEND_API_KEY is not set -- nothing will be sent.");
    return new Response(JSON.stringify({ ok: false, error: "RESEND_API_KEY not configured" }), { status: 500 });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const today = todayInBusinessTz();

  // 1. Recipients per phase.
  const { data: settingsRows, error: settingsError } = await supabase
    .from("coi_notification_settings").select("phase, recipient_emails");
  if (settingsError) {
    console.error("Failed to load coi_notification_settings:", settingsError);
    return new Response(JSON.stringify({ ok: false, error: settingsError.message }), { status: 500 });
  }
  const recipientsByPhase = new Map<Phase, string[]>();
  for (const phase of PHASES) recipientsByPhase.set(phase, []);
  for (const row of settingsRows || []) recipientsByPhase.set(row.phase as Phase, (row.recipient_emails || []).filter(Boolean));

  // 2. Every vendor with a COI expiration date.
  const { data: companies, error: companiesError } = await supabase
    .from("Companies").select('id, Name, "COIExpiresOn", "COIExempt"').not("COIExpiresOn", "is", null);
  if (companiesError) {
    console.error("Failed to load Companies:", companiesError);
    return new Response(JSON.stringify({ ok: false, error: companiesError.message }), { status: 500 });
  }

  // 2b. Only vendors still working somewhere (COI coverage plan, 2026-11-30).
  const info = await loadWork(supabase);

  // 3. Bucket each vendor into at most one phase. Exempt vendors are skipped.
  const dueByPhase = new Map<Phase, DueItem[]>();
  for (const phase of PHASES) dueByPhase.set(phase, []);
  for (const company of (companies || []) as CompanyRow[]) {
    if (company.COIExempt) continue;
    if (info.working && !info.working.has(Number(company.id))) continue;
    const daysUntil = daysBetween(today, company.COIExpiresOn);
    let phase: Phase | null = null;
    if (daysUntil > 30 && daysUntil <= 60) phase = "60_day";
    else if (daysUntil > 7 && daysUntil <= 30) phase = "30_day";
    else if (daysUntil >= 0 && daysUntil <= 7) phase = "7_day_daily";
    else if (daysUntil < 0) phase = "expired_daily";
    if (phase) dueByPhase.get(phase)!.push({ company, daysUntil });
  }

  // 4. Dedupe against the log: 60/30-day once per expiration date, daily ones once a day.
  const toNotify = new Map<Phase, DueItem[]>();
  const logRowsToInsert: { company_id: number; phase: Phase; coi_expires_on: string; sent_on: string }[] = [];
  for (const phase of PHASES) {
    const candidates = dueByPhase.get(phase)!;
    if (candidates.length === 0) continue;
    if ((recipientsByPhase.get(phase) || []).length === 0) continue;
    const isDaily = phase === "7_day_daily" || phase === "expired_daily";
    const { data: existingLogs } = await supabase.from("coi_notification_log")
      .select("company_id, coi_expires_on, sent_on").eq("phase", phase)
      .in("company_id", candidates.map((c) => c.company.id));
    const already = new Set((existingLogs || [])
      .filter((r) => (isDaily ? r.sent_on === today : true))
      .map((r) => `${r.company_id}::${r.coi_expires_on}`));
    const pending = candidates.filter((c) => !already.has(`${c.company.id}::${c.company.COIExpiresOn}`));
    if (pending.length === 0) continue;
    toNotify.set(phase, pending);
    for (const item of pending) {
      logRowsToInsert.push({ company_id: item.company.id, phase, coi_expires_on: item.company.COIExpiresOn, sent_on: today });
    }
  }
  if (toNotify.size === 0) {
    return new Response(JSON.stringify({ ok: true, sent: 0, note: "Nothing due today." }), { status: 200 });
  }

  // 5. One digest per recipient, only the phases they're on.
  const digestByRecipient = new Map<string, Map<Phase, DueItem[]>>();
  for (const [phase, items] of toNotify) {
    for (const email of recipientsByPhase.get(phase) || []) {
      if (!digestByRecipient.has(email)) digestByRecipient.set(email, new Map());
      digestByRecipient.get(email)!.set(phase, items);
    }
  }

  const vendorsLink = APP_URL ? `${APP_URL.replace(/\/$/, "")}/pages/vendors.html` : "";
  const F = "font-family: Arial, Helvetica, sans-serif";
  let sentCount = 0;
  const sendErrors: string[] = [];

  for (const [email, phaseMap] of digestByRecipient) {
    const expiredCount = (phaseMap.get("expired_daily") || []).length;
    const intro = expiredCount
      ? `${countWord(expiredCount)} vendor${expiredCount === 1 ? " has an expired COI and is" : "s have an expired COI and are"} still working on our projects. Please keep them off site until we have a current one.`
      : "These vendor certificates of insurance expire soon.";

    const htmlSections: string[] = [];
    for (const phase of PHASES) {
      const items = phaseMap.get(phase);
      if (!items || items.length === 0) continue;
      const sorted = items.slice().sort((a, b) => a.daysUntil - b.daysUntil);
      const color = phase === "expired_daily" ? "#b24b4b" : "#5b6774";
      const rows = sorted.map((item, i) => {
        const name = item.company.Name || "Unnamed vendor";
        const sites = sitesLine(info, Number(item.company.id));
        const status = statusLine(item, info, today);
        return `<div style="${i ? "border-top: 1px solid #e3e7ec; " : ""}padding: 18px 0">
          <p style="margin: 0 0 4px; ${F}; font-size: 15px; line-height: 1.5; font-weight: 700; color: #111a24">${escapeHtml(name)}</p>
          ${sites ? `<p style="margin: 0 0 4px; ${F}; font-size: 14px; line-height: 1.6; color: #5b6774">${escapeHtml(sites)}</p>` : ""}
          <p style="margin: 0; ${F}; font-size: 14px; line-height: 1.6; color: #1f2a37">${escapeHtml(status)}</p>
        </div>`;
      });
      htmlSections.push(`<div style="padding: 8px 36px 20px">
        <p style="margin: 0 0 2px; ${F}; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: ${color}">${PHASE_LABEL[phase]}</p>
        ${rows.join("")}
      </div>`);
    }
    // Plain-text fallback, same content.
    const textParts: string[] = ["Hello,", intro];
    for (const phase of PHASES) {
      const items = phaseMap.get(phase);
      if (!items || items.length === 0) continue;
      const lines = items.slice().sort((a, b) => a.daysUntil - b.daysUntil).map((item) => {
        const sites = sitesLine(info, Number(item.company.id));
        return [item.company.Name || "Unnamed vendor", sites, statusLine(item, info, today)].filter(Boolean).join("\n");
      });
      textParts.push(`${PHASE_LABEL[phase].toUpperCase()}\n\n${lines.join("\n\n")}`);
    }
    if (vendorsLink) textParts.push(`View vendors: ${vendorsLink}`);
    textParts.push("Thank you,\nLeeward Group Staff Portal");
    textParts.push(`The Leeward Group LLC · ${OFFICE_ADDRESS}\nSent from the Leeward Group Staff Portal to staff on the COI Notifications list. To change your notifications, ask IT or a Super Admin.`);
    const text = textParts.join("\n\n");

    const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Vendor COI Reminder</title></head>
<body style="margin: 0; padding: 0; background: #eceef1;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background: #eceef1;">
<tr><td align="center" style="padding: 40px 12px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width: 600px; background: #ffffff; border: 1px solid #d9dee4;">
<tr><td style="${F}; color: #1f2a37;">
  <div style="padding: 40px 36px 12px">
    <p style="margin: 0 0 6px; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #5b6774">Staff Notice</p>
    <h1 style="margin: 0 0 4px; font-size: 24px; line-height: 1.3; font-weight: 700; color: #111a24">Vendor COI Reminder</h1>
    <p style="margin: 0; font-size: 14px; color: #5b6774">${escapeHtml(longDate(today))}</p>
    <div style="height: 1px; background: #e3e7ec; margin: 28px 0; line-height: 1px; font-size: 0">&nbsp;</div>
    <p style="margin: 0 0 16px; font-size: 15px; line-height: 1.7">Hello,</p>
    <p style="margin: 0 0 8px; font-size: 15px; line-height: 1.7">${escapeHtml(intro)}</p>
  </div>
  ${htmlSections.join("")}
  ${vendorsLink ? `<div style="padding: 8px 36px 8px"><a href="${escapeHtml(vendorsLink)}" style="display: inline-block; background: #0b2a43; color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 700; padding: 14px 28px; border-radius: 3px">View Vendors</a></div>` : ""}
  <div style="padding: 32px 36px 40px">
    <p style="margin: 0 0 4px; font-size: 15px; line-height: 1.6">Thank you,</p>
    <p style="margin: 0; font-size: 15px; line-height: 1.6; font-weight: 700">Leeward Group Staff Portal</p>
  </div>
  <div style="background: #f6f7f9; border-top: 1px solid #e3e7ec; padding: 20px 36px; font-size: 12px; line-height: 1.6; color: #6b7682">
    <p style="margin: 0 0 6px">The Leeward Group LLC · ${OFFICE_ADDRESS}</p>
    <p style="margin: 0">Sent from the Leeward Group Staff Portal to staff on the COI Notifications list. To change your notifications, ask IT or a Super Admin.</p>
  </div>
</td></tr>
</table>
</td></tr></table>
</body></html>`;

    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: FROM_EMAIL,
          to: [email],
          subject: `Vendor COI Reminder - ${longDate(today)}`,
          text,
          html,
        }),
      });
      if (!res.ok) { sendErrors.push(`${email}: ${res.status} ${await res.text()}`); continue; }
      sentCount++;
    } catch (err) {
      sendErrors.push(`${email}: ${String(err)}`);
    }
  }

  // 6. Log what was included so it isn't re-sent (best effort, as before).
  if (logRowsToInsert.length > 0) {
    const { error: logError } = await supabase.from("coi_notification_log")
      .upsert(logRowsToInsert, { onConflict: "company_id,phase,coi_expires_on,sent_on", ignoreDuplicates: true });
    if (logError) console.error("Failed to write coi_notification_log:", logError);
  }

  return new Response(JSON.stringify({
    ok: true, recipientsEmailed: sentCount, recipientsAttempted: digestByRecipient.size,
    vendorsNotified: logRowsToInsert.length, errors: sendErrors,
  }), { status: 200, headers: { "Content-Type": "application/json" } });
});
