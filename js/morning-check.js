(function () {
    const lastSegment = (window.location.pathname.split("/").pop() || "").replace(/\.html$/i, "");
    if (["", "index", "login", "good-morning"].includes(lastSegment)) return;

    function officeToday() {
        return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    }
    window.getOfficeToday = officeToday;

    async function check() {
        const profile = await (window.supabaseInitialProfilePromise || Promise.resolve(null));
        if (!profile || profile.must_reset_password || !window.supabaseClient) return;

        const today = officeToday();
        const cacheKey = `morningSeen:${profile.id}`;
        try { if (localStorage.getItem(cacheKey) === today) return; } catch {}

        const { data, error } = await window.supabaseClient
            .from("morning_update_seen")
            .select("last_seen_date")
            .eq("staff_user_id", profile.id)
            .maybeSingle();

        if (error) { console.warn("morning-check: skipping, couldn't read seen state", error); return; }

        if (data && data.last_seen_date === today) {
            try { localStorage.setItem(cacheKey, today); } catch {}
            return;
        }

        const next = window.location.pathname + window.location.search + window.location.hash;
        window.location.replace(`/pages/good-morning.html?next=${encodeURIComponent(next)}`);
    }

    check().catch(err => console.warn("morning-check failed:", err));
})();
