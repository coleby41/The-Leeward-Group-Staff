(function () {
    const CACHE_KEY = "staffAvatarUrl";

    function apply(url) {
        window.LeewardHeaderMenu?.setPhoto(url || "");
        try { url ? localStorage.setItem(CACHE_KEY, url) : localStorage.removeItem(CACHE_KEY); } catch (_) {  }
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
        if (error) return;
        apply(urlFor(data?.avatar_path, data?.avatar_updated_at));
    }

    window.LeewardAvatar = { apply, urlFor };

    function start() {
        try { const cached = localStorage.getItem(CACHE_KEY); if (cached) apply(cached); } catch (_) {  }
        load();
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
