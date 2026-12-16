let currentNotifications = [];

function notifyEscapeHtml(str) {
    const d = document.createElement("div");
    d.textContent = str ?? "";
    return d.innerHTML;
}

function getNotificationsStaffProfile() {
    if (window.currentSupabaseProfile) return window.currentSupabaseProfile;
    try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); }
    catch { return null; }
}

function getNotificationsStaffId() {
    const profile = getNotificationsStaffProfile();
    return profile?.id || profile?.uid || null;
}

async function loadNotifications() {
    if (!window.supabaseClient) { console.error("Supabase client not ready yet"); return; }

    const userId = getNotificationsStaffId();

    let query = window.supabaseClient
        .from("notifications")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50);

    query = userId
        ? query.or(`user_id.is.null,user_id.eq.${userId}`)
        : query.is("user_id", null);

    const { data, error } = await query;
    if (error) { console.error("Failed to load notifications:", error); return; }

    const all = data || [];

    let readIds = new Set();
    if (userId && all.length) {
        const { data: readRows, error: readError } = await window.supabaseClient
            .from("notification_reads")
            .select("notification_id")
            .eq("staff_user_id", userId)
            .in("notification_id", all.map(n => n.id));

        if (readError) console.error("Failed to load read state:", readError);
        else readIds = new Set((readRows || []).map(r => r.notification_id));
    }

    currentNotifications = all.filter(n => !readIds.has(n.id));
    renderNotifications();
    toastNewNotifications();
}

const TOASTED_KEY = "toastedNotificationIds";

function toastNewNotifications() {
    if (typeof window.showToast !== "function") return;

    let toasted;
    try { toasted = new Set(JSON.parse(localStorage.getItem(TOASTED_KEY) || "[]")); }
    catch { toasted = new Set(); }

    const fresh = currentNotifications.filter(n => !toasted.has(n.id));
    if (!fresh.length) return;

    if (window.suppressNotificationToasts) {
        fresh.forEach(n => toasted.add(n.id));
        try { localStorage.setItem(TOASTED_KEY, JSON.stringify([...toasted].slice(-200))); } catch {}
        return;
    }

    if (fresh.length > 3) {
        window.showToast(`You have ${fresh.length} new notifications.`, { type: "notification" });
    } else {
        fresh.forEach(n => window.showToast(n.title || "New notification", {
            type: "notification",
            link: n.link_url || null,
            linkLabel: n.link_label || null
        }));
    }

    fresh.forEach(n => toasted.add(n.id));
    try { localStorage.setItem(TOASTED_KEY, JSON.stringify([...toasted].slice(-200))); } catch {}
}

const DROPDOWN_LIMIT = 2;

function notifyTimeAgo(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    const min = Math.round((Date.now() - d.getTime()) / 60000);
    if (min < 1) return "Just now";
    if (min < 60) return `${min}m ago`;
    if (min < 60 * 24) return `${Math.round(min / 60)}h ago`;
    if (min < 60 * 24 * 7) return `${Math.round(min / 1440)}d ago`;
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function notifyIconType(n) {
    const t = `${n.title || ""} ${n.message || ""}`.toLowerCase();
    if (/reject|denied|declin|fail|overdue|expired/.test(t)) return "danger";
    if (/approv|submitted|complete|success|paid/.test(t)) return "success";
    if (/form|document|file|w-?9|w-?2|1099|coi|report/.test(t)) return "doc";
    return "bell";
}

function ensureDropdownBanner() {
    const dropdown = document.getElementById("notificationDropdown");
    const list = document.getElementById("notificationList");
    if (!dropdown || !list) return null;

    let banner = dropdown.querySelector(".notif-banner");
    if (!banner) {
        banner = document.createElement("a");
        banner.className = "notif-banner";
        banner.href = "/pages/notifications.html";
        banner.innerHTML = `
            <span class="notif-banner-icon" aria-hidden="true">i</span>
            <span class="notif-banner-text">
                <strong class="notif-banner-title"></strong>
                <span class="notif-banner-copy"></span>
            </span>`;
        list.parentNode.insertBefore(banner, list);
    }
    return banner;
}

function renderNotifications() {
    const banner = ensureDropdownBanner();
    const list = document.getElementById("notificationList");
    const empty = document.getElementById("notificationEmpty");
    const countEl = document.querySelector(".notification-count");
    const total = currentNotifications.length;

    const staffId = getNotificationsStaffId();
    if (staffId) { try { sessionStorage.setItem(`notifCount:${staffId}`, String(total)); } catch (e) {} }

    if (countEl) {
        if (total > 0) {
            countEl.style.display = "inline-flex";
            countEl.textContent = total > 9 ? "9+" : String(total);
        } else {
            countEl.style.display = "none";
        }
    }

    if (banner) {
        const title = banner.querySelector(".notif-banner-title");
        const copy = banner.querySelector(".notif-banner-copy");
        if (total > DROPDOWN_LIMIT) {
            title.textContent = `Showing your last ${DROPDOWN_LIMIT} notifications`;
            copy.innerHTML = `Only the most recent two are displayed here. You'll see the full list in your <u>notifications page</u>.`;
        } else {
            title.textContent = "Your notifications";
            copy.innerHTML = `See everything, including ones you've read, in your <u>notifications page</u>.`;
        }
    }

    if (!list) return;
    list.innerHTML = "";

    if (total === 0) {
        list.classList.remove("notif-card");
        if (empty) empty.style.display = "block";
        return;
    }
    if (empty) empty.style.display = "none";
    list.classList.add("notif-card");

    currentNotifications.slice(0, DROPDOWN_LIMIT).forEach(n => {
        const row = document.createElement("div");
        row.className = "notif-row" + (n.link_url ? " notif-row--link" : "");
        const linkHtml = n.link_url
            ? `<a class="notif-row-link" href="${notifyEscapeHtml(n.link_url)}">${notifyEscapeHtml(n.link_label || "View it here")}</a>`
            : "";
        row.innerHTML = `
            <span class="notif-icon notif-icon--${notifyIconType(n)}" aria-hidden="true"></span>
            <div class="notif-row-body">
                <div class="notif-row-top">
                    <strong>${notifyEscapeHtml(n.title)}</strong>
                    <span class="notif-row-time">${notifyTimeAgo(n.created_at)}</span>
                </div>
                <p>${notifyEscapeHtml(n.message)}</p>
                ${linkHtml}
            </div>
            ${n.link_url ? '<span class="notif-chevron" aria-hidden="true"></span>' : ""}
        `;
        if (n.link_url) {
            row.addEventListener("click", function (e) {
                if (e.target.closest("a")) return;
                window.location.href = n.link_url;
            });
        }
        list.appendChild(row);
    });
}

async function markAllNotificationsRead() {
    if (!currentNotifications.length) return;

    const userId = getNotificationsStaffId();
    if (!userId) {
        console.warn("Can't persist read state — no signed-in staff profile yet.");
        return;
    }

    const rows = currentNotifications.map(n => ({
        notification_id: n.id,
        staff_user_id: userId
    }));

    const { error } = await window.supabaseClient
        .from("notification_reads")
        .upsert(rows, { onConflict: "notification_id,staff_user_id", ignoreDuplicates: true });

    if (error) { console.error("Failed to mark notifications read:", error); return; }

    currentNotifications = [];
    renderNotifications();
}

function wireMarkReadButton() {
    const btn = document.querySelector("#notificationDropdown .mark-read-btn");
    if (!btn) return;
    btn.addEventListener("click", function (event) {
        event.preventDefault();
        markAllNotificationsRead();
    });
}

function wireBellRefresh() {
    if (typeof notificationBell !== "undefined" && notificationBell) {
        notificationBell.addEventListener("click", function () {
            loadNotifications();
        });
    }
}

function initNotifications(attempts) {
    attempts = attempts || 0;
    const clientReady = !!window.supabaseClient;
    const profileReady = !!getNotificationsStaffProfile();

    if (clientReady && (profileReady || attempts >= 25)) {
        loadNotifications();
        return;
    }
    if (attempts >= 25) {
        if (clientReady) loadNotifications();
        return;
    }
    setTimeout(function () { initNotifications(attempts + 1); }, 200);
}

function startNotifications() {
    ensureDropdownBanner();
    wireMarkReadButton();
    wireBellRefresh();
    initNotifications();
    setInterval(function () {
        if (window.supabaseClient && getNotificationsStaffProfile()) loadNotifications();
    }, 60000);
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startNotifications);
} else {
    startNotifications();
}

(function loadHeaderMenu() {
    ["/js/header-menu.js", "/js/account-avatar.js", "/js/presence.js"].forEach(function (src) {
        if (document.querySelector('script[src="' + src + '"]')) return;
        const s = document.createElement("script");
        s.src = src;
        s.async = false;
        document.head.appendChild(s);
    });
})();

(function loadPushNotifications() {
    if (document.querySelector('script[src="/js/push-notifications.js"]')) return;
    const s = document.createElement("script");
    s.src = "/js/push-notifications.js";
    s.defer = true;
    document.head.appendChild(s);
})();
