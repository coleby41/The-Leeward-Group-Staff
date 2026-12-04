/* ===========================
   Online / idle check-in (Staff Directory, 2026-12-04). Loaded on every page
   with the bell by js/notifications.js. While the portal is open and on
   screen it checks in once a minute (touch_presence, sql/supabase-staff-directory.sql),
   saying whether you clicked, typed or scrolled since the last check-in.
   The directory turns that into Online / Idle (10 min untouched) / Offline
   (no check-in for 3 min, e.g. the portal is closed).
=========================== */
(function () {
    if (window.__leewardPresence) return;
    window.__leewardPresence = true;
    let active = true, timer = null;
    const mark = () => { active = true; };
    ["pointerdown", "keydown", "scroll", "touchstart"].forEach((e) => window.addEventListener(e, mark, { passive: true, capture: true }));

    async function checkIn() {
        if (document.visibilityState !== "visible" || !window.supabaseClient || !window.currentSupabaseProfile) return;
        const wasActive = active;
        active = false;
        const { error } = await window.supabaseClient.rpc("touch_presence", { p_active: wasActive });
        if (error && /touch_presence|function/i.test(error.message || "")) { clearInterval(timer); timer = null; } // not set up yet
    }
    function start() {
        setTimeout(checkIn, 1500);
        timer = setInterval(checkIn, 60000);
        document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { active = true; checkIn(); } });
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
