/* ===========================
   Profile picture in the header + "Account settings" in the bell menu
   (Coleby, 2026-12-04). Loaded on every page with the bell by
   js/notifications.js. The initials tile at the top-left (#brandInitials)
   shows your photo when you have one; the initials stay underneath for
   screen readers and as the fallback.

   Photos live in the public `avatars` bucket at <staff id>/<time>.jpg
   (sql/supabase-account-settings.sql). Account Settings calls
   window.LeewardAvatar.apply(url) after an upload so it changes at once.
=========================== */
(function () {
    const CACHE_KEY = "staffAvatarUrl";

    function apply(url) {
        const tile = document.getElementById("brandInitials");
        if (tile) {
            if (url) {
                tile.style.backgroundImage = `url("${String(url).replace(/"/g, "%22")}")`;
                tile.classList.add("has-photo");
            } else {
                tile.style.backgroundImage = "";
                tile.classList.remove("has-photo");
            }
        }
        try { url ? localStorage.setItem(CACHE_KEY, url) : localStorage.removeItem(CACHE_KEY); } catch (_) { /* fine */ }
    }

    function urlFor(path, stamp) {
        if (!path || !window.supabaseClient) return "";
        const { data } = window.supabaseClient.storage.from("avatars").getPublicUrl(path);
        return data?.publicUrl ? `${data.publicUrl}?v=${encodeURIComponent(stamp || "1")}` : "";
    }

    function addMenuLink() {
        const dropdown = document.getElementById("notificationDropdown");
        if (!dropdown || dropdown.querySelector(".notification-account-link")) return;
        const help = dropdown.querySelector(".notification-help-link");
        const a = document.createElement("a");
        a.href = "/pages/account-settings.html";
        a.className = "notification-help-link notification-account-link";
        a.innerHTML = '<span class="notification-account-link-icon" aria-hidden="true"></span>Account settings';
        if (help) help.before(a); else dropdown.append(a);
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
        addMenuLink();
        load();
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
