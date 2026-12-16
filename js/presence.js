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
        if (error && /touch_presence|function/i.test(error.message || "")) { clearInterval(timer); timer = null; }
    }
    function start() {
        setTimeout(checkIn, 1500);
        timer = setInterval(checkIn, 60000);
        document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { active = true; checkIn(); } });
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
