/* ===========================
   HEADER MENU — "Hi, name" pill + account menu (Coleby, 2026-12-04)

   Loaded on every page with the bell by js/notifications.js. Rebuilds the
   header's user pill and bell dropdown from the markup every page already
   has, so no page needs an HTML edit:

     pill:  [photo/initials] Hi, Jordan Reed [2] [v]
     menu:  Hi, Jordan Reed / View your profile  -> Account settings
            Notifications [2]  (opens the list right here)
            Help Center
            Change Password
            Sign Out

   Existing pieces are MOVED, not copied, so everything already wired to
   them keeps working: #headerUserName (pages set the name), .notification-count
   (notifications.js / paint-cache.js set the number), #notificationList and
   .mark-read-btn (notifications.js), #changePasswordBtn (change-password.js),
   #signOutButton (each page), #notificationBell (script.js opens/closes the
   menu with it; it's hidden and clicked for you).
=========================== */
(function () {
    const CHEV_DOWN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
    const CHEV_RIGHT = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
    const ICON = {
        bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 20a2 2 0 0 0 4 0"/>',
        help: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
        lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/><circle cx="12" cy="16" r="1"/>',
        out: '<path d="M10 4H5v16h5"/><path d="M14 8l4 4-4 4M18 12H9"/>',
    };
    const icon = (k) => `<svg class="hm-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

    function initials(name) {
        const w = String(name || "").trim().split(/\s+/).filter(Boolean);
        if (!w.length) return "ST";
        return (w.length >= 2 ? w[0][0] + w[w.length - 1][0] : w[0].slice(0, 2)).toUpperCase();
    }

    function build() {
        const pill = document.getElementById("headerUserPill");
        const wrapper = pill?.querySelector(".notification-wrapper");
        const bell = document.getElementById("notificationBell");
        const dropdown = document.getElementById("notificationDropdown");
        const nameEl = document.getElementById("headerUserName");
        if (!pill || !wrapper || !bell || !dropdown || !nameEl || pill.classList.contains("hm-ready")) return;
        pill.classList.add("hm-ready");

        // Top-left tile: hidden (your photo is in the pill now).
        document.getElementById("brandInitials")?.classList.add("hm-logo");

        /* ---- the pill ---- */
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "hm-toggle";
        toggle.setAttribute("aria-haspopup", "true");
        toggle.setAttribute("aria-expanded", "false");
        toggle.setAttribute("aria-controls", "notificationDropdown");
        toggle.innerHTML = '<span class="hm-av-wrap" aria-hidden="true"><span class="hm-avatar"></span><i class="hm-dot"></i></span>';
        nameEl.textContent = nameEl.textContent.trim();
        toggle.append(nameEl);
        const count = bell.querySelector(".notification-count") || document.querySelector(".notification-count");
        if (count) toggle.append(count);
        toggle.insertAdjacentHTML("beforeend", `<span class="hm-chev">${CHEV_DOWN}</span>`);
        wrapper.insertBefore(toggle, wrapper.firstChild);
        bell.classList.add("hm-hidden-bell");
        bell.setAttribute("tabindex", "-1");
        bell.setAttribute("aria-hidden", "true");
        // script.js opens/closes the menu (and notifications.js refreshes it) on a bell click.
        toggle.addEventListener("click", (e) => { e.stopPropagation(); bell.click(); });

        /* ---- the menu ---- */
        dropdown.classList.add("hm-menu");
        dropdown.setAttribute("role", "menu");
        const header = dropdown.querySelector(".notification-header");
        const markRead = header?.querySelector(".mark-read-btn");
        const list = document.getElementById("notificationList");
        const empty = document.getElementById("notificationEmpty");
        const help = dropdown.querySelector(".notification-help-link:not(.notification-account-link)");
        dropdown.querySelector(".notification-account-link")?.remove();
        const changePw = document.getElementById("changePasswordBtn");
        const signOut = document.getElementById("signOutButton");
        const oldFooter = dropdown.querySelector(".notification-footer");

        const profile = document.createElement("a");
        profile.className = "hm-profile";
        profile.href = "/pages/account-settings.html";
        profile.setAttribute("role", "menuitem");
        profile.innerHTML = `<span class="hm-av-wrap" aria-hidden="true"><span class="hm-avatar hm-avatar--big"></span><i class="hm-dot hm-dot--big"></i></span>
            <span class="hm-profile-text"><strong class="hm-hi"></strong><span>View your profile</span></span>${CHEV_RIGHT}`;

        const notif = document.createElement("div");
        notif.className = "hm-notif";
        notif.innerHTML = `<button type="button" class="hm-notif-toggle" aria-expanded="false">${icon("bell")}
                <span class="hm-label">Notifications</span><span class="hm-count" hidden></span><span class="hm-chev">${CHEV_DOWN}</span></button>
            <div class="hm-notif-body" hidden></div>`;
        const body = notif.querySelector(".hm-notif-body");
        if (list) body.append(list);
        if (empty) body.append(empty);
        const foot = document.createElement("div");
        foot.className = "hm-notif-foot";
        if (markRead) { markRead.textContent = "Mark all read"; foot.append(markRead); }
        foot.insertAdjacentHTML("beforeend", '<a href="/pages/notifications.html">See all →</a>');
        body.append(foot);

        const notifToggle = notif.querySelector(".hm-notif-toggle");
        notifToggle.addEventListener("click", (e) => {
            e.stopPropagation();
            const open = body.hidden;
            body.hidden = !open;
            notif.classList.toggle("is-open", open);
            notifToggle.setAttribute("aria-expanded", String(open));
        });

        const items = [];
        if (help) {
            help.className = "hm-item";
            help.setAttribute("role", "menuitem");
            help.innerHTML = `${icon("help")}<span class="hm-label">Help Center</span>${CHEV_RIGHT}`;
            items.push(help);
        }
        if (changePw) {
            changePw.className = "hm-item";
            changePw.setAttribute("role", "menuitem");
            changePw.innerHTML = `${icon("lock")}<span class="hm-label">Change Password</span>${CHEV_RIGHT}`;
            items.push(changePw);
        }
        if (signOut) {
            signOut.className = "hm-signout";
            signOut.setAttribute("role", "menuitem");
            signOut.innerHTML = `${icon("out")}<span>Sign Out</span>`;
        }

        const rule = () => { const d = document.createElement("div"); d.className = "hm-rule"; return d; };
        const sec = document.createElement("div");
        sec.className = "hm-sec"; // "Account" label; shown on phone only
        sec.textContent = "Account";
        dropdown.replaceChildren(profile, notif, rule(), sec, ...items, ...(signOut ? [rule(), signOut] : []));
        // Anything else that was in the old menu (the old blue banner, header, footer) is gone.
        header?.remove(); oldFooter?.remove();

        /* ---- keep things in step ---- */
        const syncName = () => {
            const name = nameEl.textContent.trim() || "Staff";
            document.querySelectorAll(".hm-hi").forEach((el) => { el.textContent = `Hi, ${name}`; });
            document.querySelectorAll(".hm-avatar").forEach((el) => { if (!el.classList.contains("has-photo")) el.textContent = initials(name); });
            toggle.setAttribute("aria-label", `Account menu for ${name}`);
        };
        new MutationObserver(syncName).observe(nameEl, { childList: true, characterData: true, subtree: true });
        syncName();

        const menuCount = notif.querySelector(".hm-count");
        const syncCount = () => {
            if (!count) return;
            const shown = count.style.display && count.style.display !== "none" && count.textContent.trim() && count.textContent.trim() !== "0";
            menuCount.hidden = !shown;
            menuCount.textContent = shown ? count.textContent.trim() : "";
            toggle.classList.toggle("has-count", !!shown);
        };
        if (count) new MutationObserver(syncCount).observe(count, { attributes: true, attributeFilter: ["style"], childList: true, characterData: true, subtree: true });
        syncCount();

        const syncOpen = () => {
            const open = dropdown.classList.contains("active");
            toggle.setAttribute("aria-expanded", String(open));
            pill.classList.toggle("is-open", open);
            if (!open) { body.hidden = true; notif.classList.remove("is-open"); notifToggle.setAttribute("aria-expanded", "false"); }
        };
        new MutationObserver(syncOpen).observe(dropdown, { attributes: true, attributeFilter: ["class"] });
        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && dropdown.classList.contains("active")) { dropdown.classList.remove("active"); toggle.focus(); }
        });

        try { const cached = localStorage.getItem("staffAvatarUrl"); if (cached) window.LeewardHeaderMenu.setPhoto(cached); } catch (_) { /* fine */ }
    }

    // Your status dot on your photo (Staff Directory, 2026-12-04): green while
    // the portal is open, red with a line during Do not disturb.
    let myStatus = "on";
    function paintStatus() {
        document.querySelectorAll(".hm-dot").forEach((d) => { d.className = d.className.replace(/\bhm-dot--(on|dnd|idle|off)\b/g, "").trim() + ` hm-dot--${myStatus}`; });
        document.querySelectorAll(".hm-toggle").forEach((t) => t.setAttribute("data-status", myStatus === "dnd" ? "Do not disturb" : "Online"));
    }
    async function loadStatus(attempt = 0) {
        const me = window.currentSupabaseProfile;
        if (!window.supabaseClient || !me) { if (attempt < 25) setTimeout(() => loadStatus(attempt + 1), 200); return; }
        const { data, error } = await window.supabaseClient.from("staff_presence").select("dnd_until").eq("staff_id", me.id).maybeSingle();
        if (error) return; // not set up yet: stays green
        myStatus = data?.dnd_until && new Date(data.dnd_until).getTime() > Date.now() ? "dnd" : "on";
        paintStatus();
    }

    window.LeewardHeaderMenu = {
        // js/staff-directory.js calls this when you turn Do not disturb on or off.
        setStatus(key) { myStatus = key === "dnd" ? "dnd" : "on"; paintStatus(); },
        // js/account-avatar.js calls this with your photo's URL ("" = initials).
        setPhoto(url) {
            const name = document.getElementById("headerUserName")?.textContent || "";
            document.querySelectorAll(".hm-avatar").forEach((el) => {
                if (url) {
                    el.style.backgroundImage = `url("${String(url).replace(/"/g, "%22")}")`;
                    el.classList.add("has-photo");
                    el.textContent = "";
                } else {
                    el.style.backgroundImage = "";
                    el.classList.remove("has-photo");
                    el.textContent = initials(name);
                }
            });
        },
    };

    // Sidebar: "Staff Directory" under Vendors on every page (2026-12-04).
    function addDirectoryLink() {
        const sidebar = document.querySelector(".sidebar");
        if (!sidebar || sidebar.querySelector('a[href="/pages/staff-directory.html"]')) return;
        const after = sidebar.querySelector('a.nav-item[href="/pages/vendors.html"]') || sidebar.querySelector('a.nav-item[href="/pages/project-home.html"]');
        if (!after) return;
        const a = document.createElement("a");
        a.href = "/pages/staff-directory.html";
        a.className = "nav-item";
        if (/staff-directory/.test(location.pathname)) a.classList.add("active");
        a.innerHTML = '<span class="staff-dir-nav-icon"></span><span class="nav-text">Staff Directory</span>';
        after.after(a);
    }

    function start() { build(); addDirectoryLink(); paintStatus(); loadStatus(); setInterval(loadStatus, 60000); }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
