/* ===========================
   Profile picture in the header (Coleby, 2026-12-04). Loaded on every page
   with the bell by js/notifications.js. Your photo shows in the "Hi, name"
   pill and at the top of its menu (js/header-menu.js); your initials show
   when you don't have one.

   Photos live in the public `avatars` bucket at <staff id>/<time>.jpg
   (sql/supabase-account-settings.sql). Account Settings calls
   window.LeewardAvatar.apply(url) after an upload so it changes at once.
=========================== */
(function () {
    const CACHE_KEY = "staffAvatarUrl";

    function apply(url) {
        window.LeewardHeaderMenu?.setPhoto(url || "");
        try { url ? localStorage.setItem(CACHE_KEY, url) : localStorage.removeItem(CACHE_KEY); } catch (_) { /* fine */ }
    }

    function urlFor(path, stamp) {
        if (!path || !window.supabaseClient) return "";
        const { data } = window.supabaseClient.storage.from("avatars").getPublicUrl(path);
        return data?.publicUrl ? `${data.publicUrl}?v=${encodeURIComponent(stamp || "1")}` : "";
    }

    async function load(attempt) {
        attempt = attempt || 0;
        const profile = window.currentSupabaseProfile;
        if (!window.supabaseClient || !profile) {
            if (attempt < 25) setTimeout(() => load(attempt + 1), 200);
            return;
        }
        const { data, error } = await window.supabaseClient.from("staff_users")
            .select("avatar_path, avatar_updated_at").eq("id", profile.id).maybeSingle();
        if (error) return; // not set up yet (SQL not run): keep the initials
        apply(urlFor(data?.avatar_path, data?.avatar_updated_at));
    }

    window.LeewardAvatar = { apply, urlFor };

    function start() {
        try { const cached = localStorage.getItem(CACHE_KEY); if (cached) apply(cached); } catch (_) { /* fine */ }
        load();
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
