import { renderStaffEmail } from "../_shared/bid-email.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const FROM_EMAIL = Deno.env.get("RESEND_FROM_EMAIL") || "COI Alerts <onboarding@resend.dev>";

const PHASE_LABEL: Record<string, string> = {
  "60_day": "60 Days Before Expiration",
  "30_day": "30 Days Before Expiration",
  "7_day_daily": "Expiring Within 7 Days (sent daily)",
  "expired_daily": "COI Expired (sent daily)",
};

Deno.serve(async (req: Request) => {
  if (!RESEND_API_KEY) {
    console.error("RESEND_API_KEY is not set.");
    return new Response(JSON.stringify({ ok: false, error: "RESEND_API_KEY not configured" }), { status: 500 });
  }

  let email: string, phase: string, action: string;
  try {
    const body = await req.json();
    email = String(body.email || "").trim();
    phase = String(body.phase || "").trim();
    action = String(body.action || "added").trim().toLowerCase();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Invalid JSON body" }), { status: 400 });
  }

  if (!email || !phase) {
    return new Response(JSON.stringify({ ok: false, error: "email and phase are required" }), { status: 400 });
  }
  if (action !== "added" && action !== "removed") {
    return new Response(JSON.stringify({ ok: false, error: "action must be 'added' or 'removed'" }), { status: 400 });
  }

  const phaseLabel = PHASE_LABEL[phase] || phase;

  const subject = action === "removed"
    ? `You've been removed from COI reminders: ${phaseLabel}`
    : `You're now subscribed to COI reminders: ${phaseLabel}`;

  const removed = action === "removed";
  const mail = renderStaffEmail({
    subject,
    title: removed ? "You are off the COI reminder list" : "You are on the COI reminder list",
    sub: phaseLabel,
    paragraphs: [removed
      ? "You have been removed from the automatic vendor Certificate of Insurance (COI) reminders. You will no longer get emails for this window."
      : "You have been added to the automatic vendor Certificate of Insurance (COI) reminders. You will get an email whenever a vendor COI falls into this window."],
    rows: [{ label: "Reminder window", value: phaseLabel }],
    note: removed
      ? "If this was not intended, ask IT or a Super Admin to add you back in Vendors › More Actions › COI Notifications."
      : "If this is not right, ask IT or a Super Admin to update Vendors › More Actions › COI Notifications.",
    footer: "Sent from the Leeward Group Staff Portal to staff on the COI Notifications list. To change your notifications, ask IT or a Super Admin.",
  });

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: FROM_EMAIL,
        to: [email],
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      console.error(`Failed to send ${action} notice to ${email}:`, res.status, errText);
      return new Response(JSON.stringify({ ok: false, error: errText }), { status: 502 });
    }
  } catch (err) {
    console.error(`Failed to send ${action} notice to ${email}:`, err);
    return new Response(JSON.stringify({ ok: false, error: String(err) }), { status: 502 });
  }

  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
});
