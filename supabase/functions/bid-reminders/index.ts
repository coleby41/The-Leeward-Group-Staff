import { BUSINESS_TZ, SERVICE_ROLE_KEY, businessDate, json, serviceClient } from "../_shared/bid-common.ts";
import { groupInvites, sendGroups } from "../_shared/bid-group.ts";

const NO_RESPONSE_AFTER_DAYS = 3;

// deno-lint-ignore no-explicit-any
type Row = any;

function callerRole(req: Request): string | null {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const payload = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return payload.role || null;
  } catch {
    return null;
  }
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

Deno.serve(async (req: Request) => {
  const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const isServiceKey = (SERVICE_ROLE_KEY && bearer === SERVICE_ROLE_KEY) || callerRole(req) === "service_role";
  if (!isServiceKey) return json({ ok: false, error: "Not allowed" }, 401);

  const admin = serviceClient();
  const today = businessDate();
  const tomorrow = addDays(today, 1);
  const noResponseCutoff = new Date(Date.now() - NO_RESPONSE_AFTER_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const { data: open, error } = await admin
    .from("bid_packages")
    .select("*")
    .eq("status", "open")
    .gt("due_at", new Date().toISOString());
  if (error) return json({ ok: false, error: error.message }, 500);

  const packages = new Map<string, Row>((open || []).map((p: Row) => [p.id, p]));
  const dueSoon: Row[] = [], noAnswer: Row[] = [];
  for (const pkg of packages.values()) {
    const dueTomorrow = pkg.remind_before_due && businessDate(new Date(pkg.due_at)) === tomorrow;
    const { data: invites, error: iErr } = await admin.from("bid_invites").select("*").eq("package_id", pkg.id).in("status", ["sent", "viewed", "bidding"]);
    if (iErr) return json({ ok: false, error: iErr.message }, 500);
    for (const invite of invites || []) {
      if (dueTomorrow && !invite.due_reminder_sent_at) dueSoon.push(invite);
      else if (pkg.remind_no_response && (invite.status === "sent" || invite.status === "viewed") && (invite.reminder_count || 0) === 0
        && invite.sent_at && invite.sent_at <= noResponseCutoff) noAnswer.push(invite);
    }
  }

  let sent = 0;
  const failed: { company_name: string; error: string }[] = [];
  // One reminder per vendor per project. If something is due tomorrow, that email covers the rest today.
  const soon = groupInvites(dueSoon, packages), soonKeys = new Set(soon.map((g) => g.key));
  const list = [
    ...soon.map((group) => ({ group, kind: "reminder_due" as const })),
    ...groupInvites(noAnswer, packages).filter((g) => !soonKeys.has(g.key)).map((group) => ({ group, kind: "reminder_no_response" as const })),
  ];
  await sendGroups(admin, list, async (r) => {
    if (!r.ok) { failed.push({ company_name: r.group.invites[0].company_name, error: r.error || "Unknown error" }); return; }
    sent++;
    const now = new Date().toISOString(), due = soonKeys.has(r.group.key);
    for (const i of r.group.invites) {
      await admin.from("bid_invites").update({ reminder_count: (i.reminder_count || 0) + 1, last_reminded_at: now, ...(due ? { due_reminder_sent_at: now } : {}) }).eq("id", i.id);
    }
  });

  console.log(`bid-reminders ${today} (${BUSINESS_TZ}): sent ${sent}, failed ${failed.length}`);
  return json({ ok: true, sent, failed });
});
