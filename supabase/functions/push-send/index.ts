// Phone push notifications (Coleby, 2026-11-20). Everything that lands in
// the notification center (the `notifications` table) is also pushed to the
// phones / computers where that staff member turned on notifications
// (push_subscriptions). Works for the portal saved to the Home Screen on
// iPhone (iOS 16.4+), Android and desktop browsers.
//
//   { action: "public_key" }            staff — the VAPID public key the
//                                       browser needs to subscribe
//   { action: "test" }                  staff — sends a test to your own devices
//   { action: "reminders" }
//       called every minute by pg_cron (sql/supabase-my-calendar-setup.sql):
//       My Calendar reminders that are due go to that person's devices only
//       (they are NOT added to the notification center).
//   { action: "summary" }
//       called every 5 minutes by pg_cron (sql/supabase-staff-calendar-setup.sql):
//       the morning summary (Calendar settings › Morning summary) — today's
//       events, tasks due and anything overdue — once a day at each person's
//       chosen time, to their devices only.
//   { action: "notify", notification_id }
//       called by the notifications insert trigger
//       (sql/supabase-push-notifications-setup.sql) with the service-role
//       key. A notification for one person (user_id) goes to their devices;
//       one with no user_id (everyone) goes to every device.
//
// Secrets (supabase secrets set ...):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY   from: npx web-push generate-vapid-keys
//   VAPID_SUBJECT                          e.g. mailto:you@example.com
//   STAFF_PORTAL_URL                       (already set) — makes relative links absolute
//
// Deploy:  supabase functions deploy push-send --no-verify-jwt
// (checks the staff session / service-role key itself, like vendor-api)

import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";
import { CORS_HEADERS, SERVICE_ROLE_KEY, SUPABASE_URL, json, serviceClient } from "../_shared/bid-common.ts";
import { addDays, occurrencesBetween, reminderAt, zonedToUtc, zonedToday } from "../_shared/my-calendar.ts";

// deno-lint-ignore no-explicit-any
type Row = any;

const PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY") || "";
const PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY") || "";
const SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:no-reply@theleewardgroup.us";
const PORTAL = (Deno.env.get("STAFF_PORTAL_URL") || "").replace(/\/+$/, "");

const fail = (error: string, status = 400) => json({ ok: false, error }, status);

// Is this the project's service-role key? (Deployed with --no-verify-jwt so
// the browser's CORS preflight works; the database sends the key it keeps in
// Vault.) Equal to our own key, or a key that can read a service-only table.
async function isServiceKey(token: string): Promise<boolean> {
  if (!token) return false;
  if (token === SERVICE_ROLE_KEY) return true;
  try {
    const probe = createClient(SUPABASE_URL, token, { auth: { persistSession: false } });
    const { error } = await probe.from("my_calendar_reminders_sent").select("event_id").limit(1);
    return !error;
  } catch { return false; }
}

async function requireStaff(req: Request, admin: Row) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return { error: fail("Please sign in again.", 401) };
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return { error: fail("Your session has expired. Please sign in again.", 401) };
  const { data: staff } = await admin.from("staff_users").select("id, full_name, active").eq("auth_user_id", data.user.id).maybeSingle();
  if (!staff || staff.active === false) return { error: fail("This account can't do that.", 403) };
  return { staff };
}

// Unread count for the app icon badge (same rule as the bell: newest 50).
async function unreadCount(admin: Row, staffId: string): Promise<number | null> {
  try {
    const { data: rows } = await admin.from("notifications").select("id")
      .or(`user_id.is.null,user_id.eq.${staffId}`).order("created_at", { ascending: false }).limit(50);
    const ids = (rows || []).map((r: Row) => r.id);
    if (!ids.length) return 0;
    const { data: reads } = await admin.from("notification_reads").select("notification_id").eq("staff_user_id", staffId).in("notification_id", ids);
    return ids.length - (reads || []).length;
  } catch { return null; }
}

function absolute(url: unknown): string {
  const s = String(url || "").trim();
  if (!s) return "/pages/notifications";
  if (/^https?:\/\//i.test(s)) return s;
  return `${PORTAL}${s.startsWith("/") ? "" : "/"}${s}`;
}

// Encrypts and sends one push with fetch. Returns the HTTP status.
async function pushTo(sub: Row, payload: Row): Promise<number> {
  const details = webpush.generateRequestDetails(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    JSON.stringify(payload),
    { TTL: 60 * 60 * 24, urgency: "high", vapidDetails: { subject: SUBJECT, publicKey: PUBLIC_KEY, privateKey: PRIVATE_KEY } },
  );
  const res = await fetch(details.endpoint, { method: "POST", headers: details.headers as Record<string, string>, body: details.body });
  await res.body?.cancel();
  return res.status;
}

async function sendAll(admin: Row, subs: Row[], payloadFor: (sub: Row) => Promise<Row>) {
  let sent = 0, removed = 0;
  for (const sub of subs) {
    try {
      const status = await pushTo(sub, await payloadFor(sub));
      if (status === 404 || status === 410) {
        // The device unsubscribed or the app was removed — forget it.
        await admin.from("push_subscriptions").delete().eq("id", sub.id);
        removed++;
      } else if (status >= 200 && status < 300) {
        sent++;
        await admin.from("push_subscriptions").update({ last_sent_at: new Date().toISOString(), last_error: null }).eq("id", sub.id);
      } else {
        await admin.from("push_subscriptions").update({ last_error: `HTTP ${status}` }).eq("id", sub.id);
      }
    } catch (error) {
      console.error("push failed:", error);
      await admin.from("push_subscriptions").update({ last_error: String((error as Error)?.message || error).slice(0, 300) }).eq("id", sub.id);
    }
  }
  return { sent, removed };
}

// Account settings (2026-12-04): each person picks which kinds of
// notifications reach their phone, plus quiet hours (account_settings,
// sql/supabase-account-settings.sql). The bell always keeps everything.
// Keys match PUSH_KINDS in js/account-settings.js.
function pushKind(type: string): string {
  const t = String(type || "");
  if (t === "security") return "security";              // sign-in alerts: their own switch
  if (t === "calendar") return "calendar";
  if (t.startsWith("incident_report")) return "incident_reports";
  if (t === "project_todo_assignment" || t === "todo" || t === "task") return "tasks";
  if (t === "form_submission") return "forms";
  if (t === "timesheet") return "timesheets";
  return "other";
}

function nyClock(now = new Date()): string {
  return now.toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false });
}
function inQuietHours(s: Row, now = new Date()): boolean {
  if (!s?.quiet_on) return false;
  const t = nyClock(now), a = String(s.quiet_start || "21:00").slice(0, 5), b = String(s.quiet_end || "07:00").slice(0, 5);
  if (a === b) return false;
  return a < b ? (t >= a && t < b) : (t >= a || t < b);
}
// staff id -> their account_settings row (none if the table isn't there yet).
async function pushSettings(admin: Row, staffIds: string[]): Promise<Map<string, Row>> {
  const map = new Map<string, Row>();
  if (!staffIds.length) return map;
  const [{ data, error }, presence] = await Promise.all([
    admin.from("account_settings").select("staff_id, push_off, quiet_on, quiet_start, quiet_end").in("staff_id", staffIds),
    // Do not disturb (Staff Directory, 2026-12-04): staff_presence.dnd_until.
    admin.from("staff_presence").select("staff_id, dnd_until").in("staff_id", staffIds),
  ]);
  if (!error) (data || []).forEach((r: Row) => map.set(String(r.staff_id), r));
  if (!presence.error) (presence.data || []).forEach((r: Row) => {
    if (r.dnd_until && new Date(r.dnd_until).getTime() > Date.now()) map.set(String(r.staff_id), { ...(map.get(String(r.staff_id)) || {}), dnd: true });
  });
  return map;
}

async function notify(admin: Row, body: Row) {
  const { data: n, error } = await admin.from("notifications").select("*").eq("id", body.notification_id).maybeSingle();
  if (error) throw error;
  if (!n) return fail("not_found", 404);
  let q = admin.from("push_subscriptions").select("*");
  if (n.user_id) q = q.eq("staff_id", n.user_id);
  const { data: allSubs, error: subError } = await q;
  if (subError) throw subError;
  const kind = pushKind(n.type);
  const prefs = await pushSettings(admin, [...new Set((allSubs || []).map((s: Row) => String(s.staff_id)))]);
  const subs = (allSubs || []).filter((s: Row) => {
    const p = prefs.get(String(s.staff_id));
    if (!p) return true;
    if (kind === "security") return true;              // sign-in alerts always go through
    if (p.dnd) return false;                           // Do not disturb: bell only
    if ((p.push_off || []).includes(kind)) return false;
    return !inQuietHours(p);
  });
  if (!subs.length) return json({ ok: true, sent: 0, skipped: (allSubs || []).length });
  const badges = new Map<string, number | null>();
  const result = await sendAll(admin, subs, async (sub) => {
    if (!badges.has(sub.staff_id)) badges.set(sub.staff_id, await unreadCount(admin, sub.staff_id));
    // Calendar invites (2026-12-02): "Root Admin invited you" on one line,
    // the day on the next, and Accept / Decline buttons where the device
    // shows them (Android, desktop; iPhone web apps don't). The service
    // worker turns a button tap into the calendar page recording the answer.
    const isCalendar = n.type === "calendar";
    const eventId = isCalendar ? (String(n.link_url || "").match(/[?&]event=([0-9a-f-]{36})/i) || [])[1] : null;
    const isInvite = isCalendar && /^Invite: /.test(n.title || "") && eventId;
    return {
      title: n.title || "The Leeward Group",
      body: isCalendar ? String(n.message || "").replace(" · ", "\n") : (n.message || ""),
      url: absolute(n.link_url),
      tag: String(n.id),
      badge: badges.get(sub.staff_id),
      ...(isInvite ? { eventId, actions: [{ action: "accepted", title: "Accept" }, { action: "declined", title: "Decline" }] } : {}),
    };
  });
  return json({ ok: true, ...result });
}

// My Calendar reminders (2026-11-20). Runs every minute; anything due in the
// last 15 minutes that hasn't gone out yet is sent (my_calendar_reminders_sent
// makes sure each reminder goes out once).
const LOOKBACK_MS = 15 * 60000;
const MAX_REMINDER_MS = 7 * 86400000;
// Short, Apple Calendar–style reminder text (2026-11-30):
//   Starts in 5 minutes
//   10:00 AM – 10:30 AM
//   Monday, November 30
// The title is the event name; the icon is the portal's app icon.
function clock(t: string | null | undefined): string {
  if (!t) return "";
  const [h, m] = String(t).slice(0, 5).split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
function startsIn(minutes: number): string {
  if (minutes === 0) return "Starting now";
  if (minutes < 60) return `Starts in ${minutes} minutes`;
  if (minutes === 60) return "Starts in 1 hour";
  if (minutes < 1440) return `Starts in ${Math.round(minutes / 60)} hours`;
  if (minutes === 1440) return "Tomorrow";
  if (minutes === 10080) return "In 1 week";
  return `In ${Math.round(minutes / 1440)} days`;
}
function reminderBody(ev: Row, date: string, minutes: number): string {
  const when = ev.all_day ? "All day" : [clock(ev.start_time), clock(ev.end_time)].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" – ");
  const day = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
  return [startsIn(minutes), when, day].join("\n");
}

async function reminders(admin: Row) {
  const now = new Date();
  // Who gets reminded about what: the organizer (their own reminders, when
  // they're attending) and everyone on the event who hasn't declined
  // (their own reminders) — Staff Calendar, 2026-11-20.
  const [own, people] = await Promise.all([
    admin.from("my_calendar_events").select("*").neq("reminders", "{}"),
    admin.from("calendar_event_people").select("staff_id, reminders, response, my_calendar_events(*)").neq("reminders", "{}").in("response", ["pending", "accepted"]),
  ]);
  if (own.error) throw own.error;
  const targets: { staffId: string; ev: Row; reminders: number[] }[] = [];
  (own.data || []).forEach((ev: Row) => { if (ev.organizer_attends !== false) targets.push({ staffId: ev.staff_id, ev, reminders: ev.reminders || [] }); });
  if (!people.error) {
    (people.data || []).forEach((p: Row) => {
      const ev = Array.isArray(p.my_calendar_events) ? p.my_calendar_events[0] : p.my_calendar_events;
      if (ev) targets.push({ staffId: p.staff_id, ev, reminders: p.reminders || [] });
    });
  }
  if (!targets.length) return json({ ok: true, sent: 0 });
  // People who turned event reminders off for their phone (Account settings).
  const reminderPrefs = await pushSettings(admin, [...new Set(targets.map((t) => String(t.staffId)))]);
  const remindersOff = (id: string) => (reminderPrefs.get(String(id))?.push_off || []).includes("reminders");
  let due = 0, sent = 0;
  const subsByStaff = new Map<string, Row[]>();
  const windowFrom = new Date(now.getTime() - 86400000), windowTo = new Date(now.getTime() + MAX_REMINDER_MS + 86400000);
  for (const t of targets) {
    for (const occ of occurrencesBetween([t.ev], windowFrom, windowTo)) {
      for (const m of t.reminders) {
        const at = reminderAt(t.ev, occ.date, Number(m));
        if (at > now || at.getTime() <= now.getTime() - LOOKBACK_MS) continue;
        // Claim it (only one run sends each reminder to each person).
        const { data: claimed, error: claimError } = await admin.from("my_calendar_reminders_sent")
          .upsert({ event_id: t.ev.id, occurrence_date: occ.date, minutes: Number(m), staff_id: t.staffId }, { onConflict: "event_id,occurrence_date,minutes,staff_id", ignoreDuplicates: true })
          .select("event_id");
        if (claimError) { console.error("reminder claim failed:", claimError); continue; }
        if (!claimed?.length) continue;
        due++;
        if (!subsByStaff.has(t.staffId)) {
          const { data } = remindersOff(t.staffId) ? { data: [] } : await admin.from("push_subscriptions").select("*").eq("staff_id", t.staffId);
          subsByStaff.set(t.staffId, data || []);
        }
        const subs = subsByStaff.get(t.staffId)!;
        if (!subs.length) continue;
        const ev = t.ev;
        const r = await sendAll(admin, subs, async () => ({
          title: ev.title || "Event",
          body: reminderBody(ev, occ.date, Number(m)),
          url: absolute(`/pages/calendar.html?event=${ev.id}`),
          tag: `cal-${ev.id}-${occ.date}-${m}`,
        }));
        sent += r.sent;
      }
    }
  }
  return json({ ok: true, due, sent });
}


/* ---------------- morning summary (Staff Calendar settings) ---------------- */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function summary(admin: Row) {
  const now = new Date();
  const { data: people, error } = await admin.from("calendar_settings")
    .select("staff_id, summary_time, tz, overdue_tasks, overdue_todos").eq("summary_on", true);
  if (error) throw error;
  let sent = 0, due = 0;
  for (const p of people || []) {
    const tz = p.tz || "America/New_York";
    const today = zonedToday(tz, now);
    const at = zonedToUtc(today, String(p.summary_time || "07:00").slice(0, 5), tz);
    // Its time has come today (within the last 3 hours, so a late run still sends but not at night).
    if (now < at || now.getTime() - at.getTime() > 3 * 3600000) continue;
    const { data: claimed } = await admin.from("calendar_summary_sent")
      .upsert({ staff_id: p.staff_id, day: today }, { onConflict: "staff_id,day", ignoreDuplicates: true }).select("staff_id");
    if (!claimed?.length) continue;
    due++;
    const { data: subs } = await admin.from("push_subscriptions").select("*").eq("staff_id", p.staff_id);
    if (!subs?.length) continue;

    const dayStart = zonedToUtc(today, "00:00", tz), dayEnd = zonedToUtc(addDays(today, 1), "00:00", tz);
    const yearAgo = addDays(today, -365);
    const [own, invited, linked, tasks, todos] = await Promise.all([
      admin.from("my_calendar_events").select("*").eq("staff_id", p.staff_id).eq("organizer_attends", true),
      admin.from("calendar_event_people").select("response, my_calendar_events(*)").eq("staff_id", p.staff_id).in("response", ["pending", "accepted"]),
      admin.from("calendar_events_cache").select("title, start_time, all_day").eq("user_id", p.staff_id)
        .lt("start_time", dayEnd.toISOString()).gt("end_time", dayStart.toISOString()),
      admin.from("tasks").select("due_date").eq("user_id", p.staff_id).eq("completed", false).gte("due_date", yearAgo).lte("due_date", today),
      admin.from("project_todo_subitems").select("due_date").eq("assigned_to", p.staff_id).eq("completed", false).gte("due_date", yearAgo).lte("due_date", today),
    ]);
    const evs: Row[] = [...(own.data || [])];
    (invited.data || []).forEach((r: Row) => { const e = Array.isArray(r.my_calendar_events) ? r.my_calendar_events[0] : r.my_calendar_events; if (e) evs.push(e); });
    const timed: { title: string; start: Date; ev?: Row }[] = [];
    let allDay = 0;
    for (const o of occurrencesBetween(evs, dayStart, dayEnd)) {
      if (o.event.all_day) allDay++; else timed.push({ title: o.event.title, start: o.start, ev: o.event });
    }
    (linked.data || []).forEach((r: Row) => { if (r.all_day) allDay++; else timed.push({ title: r.title || "Busy", start: new Date(r.start_time) }); });
    timed.sort((a, b) => a.start.getTime() - b.start.getTime());
    const events = timed.length + allDay;
    const tRows = [...(tasks.data || []).map((t: Row) => ({ ...t, kind: "task" })), ...(todos.data || []).map((t: Row) => ({ ...t, kind: "todo" }))];
    const dueToday = tRows.filter((t) => t.due_date === today).length;
    const overdue = tRows.filter((t) => t.due_date < today && (t.kind === "task" ? p.overdue_tasks !== false : p.overdue_todos !== false)).length;

    const parts = [plural(events, "event"), plural(dueToday, "task") + " due"];
    if (overdue) parts.push(`${overdue} overdue`);
    const first = timed.find((x) => x.start >= now) || timed[0];
    const firstText = first ? ` First up: ${first.title}, ${first.start.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz })}.` : "";
    const r = await sendAll(admin, subs, async () => ({
      title: "Your day",
      body: events || dueToday || overdue ? `${parts.join(" · ")}.${firstText}` : "Nothing on your calendar today.",
      url: absolute("/pages/calendar.html"),
      tag: `summary-${today}`,
    }));
    sent += r.sent;
  }
  return json({ ok: true, due, sent });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return fail("POST only", 405);
  let body: Row;
  try { body = await req.json(); } catch { return fail("Invalid JSON body"); }
  const admin = serviceClient();
  const action = String(body?.action || "");
  if (!PUBLIC_KEY || !PRIVATE_KEY) return fail("Push isn't set up yet (VAPID keys missing).", 503);
  try {
    if (action === "notify" || action === "reminders" || action === "summary") {
      // Only the database (trigger / cron, service-role key) can fan out pushes.
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      if (!(await isServiceKey(token))) return fail("Not allowed.", 403);
      if (action === "summary") return await summary(admin);
      return action === "notify" ? await notify(admin, body) : await reminders(admin);
    }
    const auth = await requireStaff(req, admin);
    if (auth.error) return auth.error;
    if (action === "public_key") return json({ ok: true, key: PUBLIC_KEY });
    if (action === "test") {
      const { data: subs } = await admin.from("push_subscriptions").select("*").eq("staff_id", auth.staff.id);
      if (!subs?.length) return fail("This device isn't signed up for notifications yet.", 409);
      const result = await sendAll(admin, subs, async () => ({
        title: "Notifications are on",
        body: "This is how Leeward portal notifications will show up on this device.",
        url: absolute("/pages/notifications"),
        tag: "test",
      }));
      return json({ ok: true, ...result });
    }
    return fail(`Unknown action "${action}"`);
  } catch (error) {
    console.error(`push-send ${action} failed:`, error);
    return fail("Something went wrong sending the notification.", 500);
  }
});
