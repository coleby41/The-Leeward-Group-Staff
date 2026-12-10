/* ===========================
   ACCOUNT SETTINGS — pages/account-settings.html (Coleby, 2026-12-04)

   Profile (photo, name, job title, phone), which notifications push to
   your phone (+ quiet hours), calendar reminders, signed-in devices and
   your start page. Everything saves on change.

   Database: sql/supabase-account-settings.sql
     staff_users.job_title / phone / avatar_path   via update_my_profile(), set_my_avatar()
     account_settings                              push_off, quiet hours, start_page, new_signin_alert
     my_sessions(), sign_out_my_session(), sign_out_my_other_sessions()
   Calendar reminders reuse calendar_settings.default_reminders (same as
   Calendar settings). push-send reads account_settings before pushing.
=========================== */
(function () {
    const $ = (sel, root = document) => root.querySelector(sel);
    const sb = () => window.supabaseClient;
    const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

    // Kinds of notifications you can keep off your phone. The bell always gets them.
    // Keep the keys in step with pushKind() in supabase/functions/push-send/index.ts.
    const PUSH_KINDS = [
        ["calendar", "Calendar invites", "Someone invites you to an event or changes one you're on."],
        ["reminders", "Event reminders", "Before your events, at the times you picked."],
        ["incident_reports", "Incident reports", "One is waiting on you, or one you sent was approved, rejected or changed."],
        ["tasks", "Tasks assigned to you", "Someone gives you a to-do or a project task."],
        ["forms", "Form submissions", "A form you watch gets a new submission."],
        ["timesheets", "Timesheets", "Timesheet submitted, approved, rejected or processed."],
        ["other", "Everything else", "Vendors, COIs, projects and general announcements."],
    ];
    const REMINDER_CHOICES = [[0, "At start"], [5, "5 min"], [15, "15 min"], [30, "30 min"], [60, "1 hour"], [1440, "1 day"], [10080, "1 week"]];
    const START_PAGES = [["dashboard", "Home"], ["projects", "Projects"], ["calendar", "Calendar"], ["my-tasks", "My Tasks"]];
    const DEFAULTS = { push_off: [], quiet_on: false, quiet_start: "21:00", quiet_end: "07:00", start_page: "dashboard", new_signin_alert: true };

    const state = { me: null, extra: {}, settings: { ...DEFAULTS }, cal: null, linked: 0, sessions: [], setupMissing: false, sessionsMissing: false };

    /* ---------- loading ---------- */

    async function waitForProfile() {
        for (let i = 0; i < 50; i++) {
            if (sb() && window.currentSupabaseProfile) return window.currentSupabaseProfile;
            await new Promise((r) => setTimeout(r, 100));
        }
        return window.currentSupabaseProfile || null;
    }

    async function load() {
        const me = await waitForProfile();
        const box = $("#acctPage");
        if (!me) { box.innerHTML = `<p class="cal-soft">Please sign in again.</p>`; return; }
        state.me = me;
        const [extra, settings, cal, linked, sessions] = await Promise.all([
            sb().from("staff_users").select("job_title, phone, avatar_path, avatar_updated_at").eq("id", me.id).maybeSingle(),
            sb().from("account_settings").select("*").eq("staff_id", me.id).maybeSingle(),
            sb().from("calendar_settings").select("default_reminders").eq("staff_id", me.id).maybeSingle(),
            sb().from("calendar_accounts").select("id", { count: "exact", head: true }).eq("user_id", me.id),
            sb().rpc("my_sessions"),
        ]);
        state.setupMissing = !!(extra.error || settings.error);
        state.extra = extra.data || {};
        state.settings = { ...DEFAULTS, ...(settings.data || {}) };
        state.cal = cal.error ? null : (cal.data || { default_reminders: [15] });
        state.linked = linked.count || 0;
        state.sessionsMissing = !!sessions.error;
        state.sessions = sessions.data || [];
        render();
    }

    /* ---------- helpers ---------- */

    function initials(name) {
        const w = String(name || "").trim().split(/\s+/).filter(Boolean);
        return (w.length >= 2 ? w[0][0] + w[w.length - 1][0] : (w[0] || "ST").slice(0, 2)).toUpperCase();
    }
    const photoUrl = () => window.LeewardAvatar?.urlFor(state.extra.avatar_path, state.extra.avatar_updated_at) || "";
    const hhmm = (t) => String(t || "").slice(0, 5);

    function deviceName(ua) {
        ua = String(ua || "");
        const device = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? (/Mobile/.test(ua) ? "Android phone" : "Android tablet")
            : /Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "Chromebook" : /Linux/.test(ua) ? "Linux" : "Unknown device";
        const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox"
            : /Safari\//.test(ua) ? "Safari" : /iPhone|iPad/.test(ua) ? "Home-screen app" : "Browser";
        return { label: `${device} · ${browser}`, phone: /iPhone|iPad|Android/.test(ua) };
    }

    function ago(iso) {
        if (!iso) return "";
        const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
        if (mins < 5) return "Active now";
        if (mins < 60) return `Last active ${mins} minutes ago`;
        if (mins < 1440) { const h = Math.round(mins / 60); return `Last active ${h} hour${h === 1 ? "" : "s"} ago`; }
        return `Last active ${new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: new Date(iso).getFullYear() === new Date().getFullYear() ? undefined : "numeric" })}`;
    }
    const day = (iso) => iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";

    let savedTimer;
    function saved(text, isError) {
        const el = $("#acctSaved");
        if (!el) return;
        el.textContent = text;
        el.classList.toggle("is-error", !!isError);
        clearTimeout(savedTimer);
        if (!isError) savedTimer = setTimeout(() => { el.textContent = "Changes save on their own."; }, 2500);
    }

    const PHONE_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/></svg>';
    const COMPUTER_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M1 20h22"/></svg>';
    const CAMERA_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';

    /* ---------- render ---------- */

    function avatarHtml() {
        const url = photoUrl();
        return url
            ? `<img src="${esc(url)}" alt="Your profile picture">`
            : `<span aria-hidden="true">${esc(initials(state.me.full_name || state.me.username))}</span>`;
    }

    function sessionsHtml() {
        if (state.sessionsMissing) return `<p class="cal-soft cal-small">Device list isn't set up yet.</p>`;
        if (!state.sessions.length) return `<p class="cal-soft cal-small">No devices found.</p>`;
        return state.sessions.map((s) => {
            const d = deviceName(s.user_agent);
            const label = s.is_current && window.matchMedia?.("(display-mode: standalone)").matches ? d.label.replace(/ · .*$/, " · Home-screen app") : d.label;
            return `<div class="acct-device">
                <span class="acct-device-icon">${d.phone ? PHONE_ICON : COMPUTER_ICON}</span>
                <span class="acct-device-text">
                    <span class="acct-device-name">${esc(label)}${s.is_current ? ' <em class="acct-badge">This device</em>' : ""}</span>
                    <small>${esc(s.is_current ? "Active now" : ago(s.last_active_at))} · Signed in ${esc(day(s.signed_in_at))}${s.ip ? ` · IP ${esc(s.ip)}` : ""}</small>
                </span>
                ${s.is_current ? "" : `<button type="button" class="cal-btn acct-signout-one" data-session="${esc(s.id)}">Sign out</button>`}
            </div>`;
        }).join("");
    }

    // "Your business card, in Apple Wallet" banner (2026-12-09). Shows the
    // person's own card on a phone. Dismiss hides it on this device.
    const PROMO_KEY = "bcardPromoHidden";
    function promoHtml() {
        let hidden = false;
        try { hidden = localStorage.getItem(PROMO_KEY) === "1"; } catch (_) { /* fine */ }
        if (hidden || !window.LeewardCard) return "";
        const card = window.LeewardCard.cardHtml({
            name: state.me.full_name || state.me.username, title: state.extra.job_title,
            photo: photoUrl(), color: "navy",
        }, { qr: false });
        return `<section class="bcard-promo" id="bcardPromo" aria-labelledby="bcardPromoTitle">
            <div class="bcard-promo-text">
                <span class="bcard-promo-kicker">New in the portal</span>
                <h2 id="bcardPromoTitle">Your business card, in Apple Wallet</h2>
                <p>Pick a Leeward color and get a QR code. Anyone who scans it can save your contact in one tap.</p>
                <div class="bcard-promo-btns">
                    <a href="/pages/business-card.html" class="auth-button bcard-promo-go">Create my card</a>
                    <button type="button" class="auth-button auth-button--secondary bcard-promo-hide" id="bcardPromoHide">Dismiss</button>
                </div>
            </div>
            <div class="bcard-promo-phone" aria-hidden="true">
                <div class="bcard-phone"><div class="bcard-phone-screen">
                    <div class="bcard-phone-island"></div>
                    <div class="bcard-phone-head"><span>Wallet</span><i>+</i></div>
                    <div class="bcard-phone-stack"><div class="bcard-phone-under"></div>${card}</div>
                </div></div>
            </div>
        </section>`;
    }

    function render() {
        const me = state.me, s = state.settings, x = state.extra;
        const groups = window.getSupabaseUserGroups ? window.getSupabaseUserGroups(me) : [];
        const off = new Set(s.push_off || []);
        const others = state.sessions.filter((v) => !v.is_current).length;
        $("#acctPage").innerHTML = `
        <div class="cal-set-head">
            <a href="/pages/dashboard.html" class="nc-back-link">← Back to Home</a>
            <h1>Account settings</h1>
            <p class="cal-soft cal-small" id="acctSaved" aria-live="polite">Changes save on their own.</p>
        </div>
        ${state.setupMissing ? `<div class="acct-setup-note">Some settings can't be saved yet. Ask IT to run <code>sql/supabase-account-settings.sql</code>.</div>` : ""}
        ${promoHtml()}
        <div class="cal-set-layout">
            <nav class="cal-set-nav" aria-label="Settings sections">
                <a href="#acctProfile">Profile</a>
                <a href="#acctNotify">Notifications</a>
                <a href="#acctCalendar">Calendar</a>
                <a href="#acctSecurity">Security</a>
                <a href="#acctPrefs">Preferences</a>
                <a href="/pages/business-card.html" class="acct-nav-new">Business card <em class="acct-badge">New</em></a>
            </nav>
            <div class="cal-set-body">

            <section class="cal-sec cal-set-card" id="acctProfile"><h3>Profile</h3>
                <p class="cal-soft cal-small">What other staff see next to your name.</p>
                <div class="acct-photo-row">
                    <div class="acct-avatar" id="acctAvatar">${avatarHtml()}
                        <button type="button" class="acct-avatar-cam" id="acctPhotoCam" aria-label="Change profile picture">${CAMERA_ICON}</button>
                    </div>
                    <div class="acct-photo-text">
                        <strong>Profile picture</strong>
                        <span class="cal-soft cal-small">JPG or PNG. You'll crop it to a circle.</span>
                        <div class="acct-photo-btns">
                            <button type="button" class="auth-button" id="acctPhotoUpload">Upload photo</button>
                            ${x.avatar_path ? `<button type="button" class="auth-button auth-button--secondary" id="acctPhotoRemove">Remove</button>` : ""}
                        </div>
                    </div>
                </div>
                <div class="acct-fields">
                    <label class="auth-field">Full name<input id="acctName" value="${esc(me.full_name || "")}" maxlength="120" autocomplete="name"></label>
                    <label class="auth-field">Job title<input id="acctTitle" value="${esc(x.job_title || "")}" maxlength="120" placeholder="e.g. Project Manager"></label>
                    <label class="auth-field">Mobile phone<input id="acctPhone" value="${esc(x.phone || "")}" maxlength="40" inputmode="tel" autocomplete="tel" placeholder="(910) 555-0100"></label>
                    <label class="auth-field">Username<input value="${esc(me.username || "")}" readonly class="acct-readonly"><small class="cal-soft">Used to sign in. Ask IT to change it.</small></label>
                </div>
                <div class="acct-groups"><span class="cal-soft cal-small">Workgroups (set by IT):</span>
                    ${groups.length ? groups.map((g) => `<span class="acct-chip">${esc(g)}</span>`).join("") : `<span class="cal-soft cal-small">None</span>`}
                </div>
            </section>

            <section class="cal-sec cal-set-card" id="acctNotify"><h3>Notifications</h3>
                <p class="cal-soft cal-small">The bell always keeps everything. Pick what also goes to your phone. <a href="/pages/notifications.html">Turn on phone notifications for a device</a></p>
                <div class="cal-set-rows">
                    ${PUSH_KINDS.map(([key, name, hint]) => `<label class="cal-set-row"><span>${esc(name)}<small>${esc(hint)}</small></span>
                        <input type="checkbox" class="cal-switch" data-push="${key}" ${off.has(key) ? "" : "checked"} aria-label="${esc(name)} on your phone"></label>`).join("")}
                    <div class="cal-set-row acct-quiet"><span>Quiet hours<small>No phone pushes in this window (reminders still come). They still land in the bell.</small></span>
                        <span class="acct-quiet-controls">
                            <input type="time" id="acctQuietStart" value="${esc(hhmm(s.quiet_start))}" aria-label="Quiet from" ${s.quiet_on ? "" : "disabled"}>
                            <span class="cal-soft">to</span>
                            <input type="time" id="acctQuietEnd" value="${esc(hhmm(s.quiet_end))}" aria-label="Quiet until" ${s.quiet_on ? "" : "disabled"}>
                            <input type="checkbox" class="cal-switch" id="acctQuietOn" ${s.quiet_on ? "checked" : ""} aria-label="Quiet hours on">
                        </span>
                    </div>
                </div>
            </section>

            <section class="cal-sec cal-set-card" id="acctCalendar"><h3>Calendar</h3>
                <div class="cal-set-rows">
                    <div class="cal-set-row"><span>${state.linked ? `${state.linked} outside calendar${state.linked === 1 ? "" : "s"} linked` : "No outside calendars linked"}<small>Google, Outlook or iCloud events shown in your portal calendar.</small></span>
                        <a href="/pages/calendar-settings.html" class="cal-text-btn">Calendar settings →</a></div>
                    ${state.cal ? `<div class="cal-set-row cal-set-row--stack"><span>Reminders on new events<small>You can still change them on each event.</small></span>
                        <div class="cal-rem" id="acctRem">${REMINDER_CHOICES.map(([m, l]) => `<button type="button" data-rem="${m}" class="${(state.cal.default_reminders || []).includes(m) ? "is-on" : ""}">${l}</button>`).join("")}</div></div>` : ""}
                </div>
            </section>

            <section class="cal-sec cal-set-card" id="acctSecurity"><h3>Security</h3>
                <div class="cal-set-rows">
                    <div class="cal-set-row"><span>Password<small>You'll need your current password.</small></span>
                        <button type="button" class="cal-btn" id="acctChangePw">Change password</button></div>
                </div>
                <div class="acct-devices-head">
                    <span><strong>Signed-in devices</strong><small class="cal-soft">Don't recognize one? Sign it out and change your password.</small></span>
                    ${others ? `<button type="button" class="cal-btn acct-danger" id="acctSignOutOthers">Sign out all other devices</button>` : ""}
                </div>
                <div class="acct-devices" id="acctDevices">${sessionsHtml()}</div>
                <p class="cal-soft cal-small" id="acctDevicesMsg" aria-live="polite"></p>
                <div class="cal-set-rows">
                    <label class="cal-set-row"><span>Alert me when I sign in on a device<small>A notification to your bell and phone, so you know right away if it wasn't you.</small></span>
                        <input type="checkbox" class="cal-switch" id="acctSigninAlert" ${s.new_signin_alert ? "checked" : ""}></label>
                </div>
            </section>

            <section class="cal-sec cal-set-card" id="acctPrefs"><h3>Preferences</h3>
                <div class="cal-set-rows">
                    <label class="cal-set-row"><span>Start page<small>Where the portal opens after you sign in.</small></span>
                        <select id="acctStart">${START_PAGES.map(([v, l]) => `<option value="${v}" ${s.start_page === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
                    <div class="cal-set-row acct-theo"><span>Theo's help tips <em class="acct-soon">Coming soon</em><small>Theo will pop up with a tip the first time you open a page.</small></span>
                        <input type="checkbox" class="cal-switch" disabled aria-label="Theo's help tips (coming soon)"></div>
                    <div class="cal-set-row acct-theo"><span>Theo AI <em class="acct-soon">Coming soon</em><small>An assistant built into the portal, planned for mid 2027. Subject to change.</small></span>
                        <input type="checkbox" class="cal-switch" disabled aria-label="Theo AI (coming soon)"></div>
                </div>
            </section>

            </div>
        </div>`;
        wire();
    }

    /* ---------- saving ---------- */

    async function saveSettings(patch) {
        Object.assign(state.settings, patch);
        const { error } = await sb().from("account_settings").upsert({ staff_id: state.me.id, ...patch, updated_at: new Date().toISOString() }, { onConflict: "staff_id" });
        saved(error ? "Couldn't save that. Please try again." : "Saved.", !!error);
        if (error) console.error("account_settings save failed:", error);
    }

    async function saveProfile() {
        const name = $("#acctName").value.trim();
        if (!name) { saved("Your name can't be blank.", true); $("#acctName").value = state.me.full_name || ""; return; }
        const title = $("#acctTitle").value.trim(), phone = $("#acctPhone").value.trim();
        if (name === (state.me.full_name || "") && title === (state.extra.job_title || "") && phone === (state.extra.phone || "")) return;
        const { error } = await sb().rpc("update_my_profile", { p_full_name: name, p_job_title: title, p_phone: phone });
        if (error) { console.error("update_my_profile failed:", error); saved(error.message || "Couldn't save your profile.", true); return; }
        state.me.full_name = name; state.extra.job_title = title || null; state.extra.phone = phone || null;
        try { localStorage.setItem("staffProfile", JSON.stringify(state.me)); } catch (_) { /* fine */ }
        const head = document.getElementById("headerUserName"); if (head) head.textContent = name;
        const tile = document.getElementById("brandInitials"); if (tile) tile.textContent = initials(name);
        if (!state.extra.avatar_path) { const av = $("#acctAvatar > span"); if (av) av.textContent = initials(name); }
        saved("Saved.");
    }

    function wire() {
        ["#acctName", "#acctTitle", "#acctPhone"].forEach((sel) => {
            const el = $(sel);
            el.addEventListener("change", saveProfile);
            el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); el.blur(); } });
        });
        $("#acctPhotoUpload").addEventListener("click", () => $("#acctPhotoInput").click());
        $("#acctPhotoCam").addEventListener("click", () => $("#acctPhotoInput").click());
        $("#acctPhotoRemove")?.addEventListener("click", removePhoto);

        document.querySelectorAll("[data-push]").forEach((cb) => cb.addEventListener("change", () => {
            const off = new Set(state.settings.push_off || []);
            cb.checked ? off.delete(cb.dataset.push) : off.add(cb.dataset.push);
            saveSettings({ push_off: [...off] });
        }));
        $("#acctQuietOn").addEventListener("change", (e) => {
            $("#acctQuietStart").disabled = $("#acctQuietEnd").disabled = !e.target.checked;
            saveSettings({ quiet_on: e.target.checked });
        });
        $("#acctQuietStart").addEventListener("change", (e) => e.target.value && saveSettings({ quiet_start: e.target.value }));
        $("#acctQuietEnd").addEventListener("change", (e) => e.target.value && saveSettings({ quiet_end: e.target.value }));

        $("#acctRem")?.addEventListener("click", async (e) => {
            const b = e.target.closest("[data-rem]"); if (!b) return;
            b.classList.toggle("is-on");
            const list = [...document.querySelectorAll("#acctRem .is-on")].map((x) => Number(x.dataset.rem));
            state.cal.default_reminders = list;
            const { error } = await sb().from("calendar_settings").upsert({ staff_id: state.me.id, default_reminders: list, updated_at: new Date().toISOString() }, { onConflict: "staff_id" });
            saved(error ? "Couldn't save your reminders." : "Saved.", !!error);
        });

        $("#acctChangePw").addEventListener("click", () => {
            if (typeof window.openChangePasswordModal === "function") window.openChangePasswordModal();
            else document.getElementById("changePasswordBtn")?.click();
        });
        document.querySelectorAll(".acct-signout-one").forEach((b) => b.addEventListener("click", () => signOutSession(b)));
        $("#acctSignOutOthers")?.addEventListener("click", signOutOthers);
        $("#acctSigninAlert").addEventListener("change", (e) => saveSettings({ new_signin_alert: e.target.checked }));
        $("#acctStart").addEventListener("change", (e) => saveSettings({ start_page: e.target.value }));
        $("#bcardPromoHide")?.addEventListener("click", () => {
            try { localStorage.setItem(PROMO_KEY, "1"); } catch (_) { /* fine */ }
            $("#bcardPromo")?.remove();
        });
    }

    async function refreshSessions(note) {
        const { data, error } = await sb().rpc("my_sessions");
        if (!error) state.sessions = data || [];
        render();
        if (note) { const m = $("#acctDevicesMsg"); if (m) m.textContent = note; $("#acctSecurity")?.scrollIntoView({ block: "start" }); }
    }

    async function signOutSession(btn) {
        if (btn.dataset.confirm !== "1") { btn.dataset.confirm = "1"; btn.textContent = "Tap again to sign out"; return; }
        btn.disabled = true; btn.textContent = "Signing out…";
        const { error } = await sb().rpc("sign_out_my_session", { p_session_id: btn.dataset.session });
        if (error) { btn.disabled = false; btn.textContent = "Sign out"; delete btn.dataset.confirm; saved("Couldn't sign that device out.", true); return; }
        refreshSessions("Signed out. That device goes to the login page the next time it opens the portal.");
    }

    async function signOutOthers(e) {
        const btn = e.currentTarget;
        if (btn.dataset.confirm !== "1") { btn.dataset.confirm = "1"; btn.textContent = "Tap again to sign out all others"; return; }
        btn.disabled = true; btn.textContent = "Signing out…";
        const { data, error } = await sb().rpc("sign_out_my_other_sessions");
        if (error) { btn.disabled = false; btn.textContent = "Sign out all other devices"; delete btn.dataset.confirm; saved("Couldn't sign the other devices out.", true); return; }
        refreshSessions(`Signed out ${data || 0} other device${data === 1 ? "" : "s"}. They go to the login page the next time they open the portal.`);
    }

    /* ---------- profile picture ---------- */

    const crop = { img: null, scale: 1, base: 1, x: 0, y: 0, size: 280, url: "" };

    function openCrop(file) {
        const msg = $("#acctCropMessage");
        msg.textContent = ""; msg.className = "auth-message";
        if (crop.url) URL.revokeObjectURL(crop.url);
        crop.url = URL.createObjectURL(file);
        const img = $("#acctCropImg");
        img.onload = () => {
            $("#acctCropOverlay").classList.remove("hidden");
            document.body.classList.add("popup-active");
            crop.size = $("#acctCropStage").clientWidth || 280;
            crop.base = Math.max(crop.size / img.naturalWidth, crop.size / img.naturalHeight);
            $("#acctCropZoom").value = "1";
            crop.scale = crop.base;
            crop.x = (crop.size - img.naturalWidth * crop.scale) / 2;
            crop.y = (crop.size - img.naturalHeight * crop.scale) / 2;
            placeCrop();
        };
        img.onerror = () => saved("That photo can't be opened here. Try a JPG or PNG.", true);
        img.src = crop.url;
    }

    function placeCrop() {
        const img = $("#acctCropImg"), S = crop.size;
        const W = img.naturalWidth * crop.scale, H = img.naturalHeight * crop.scale;
        crop.x = Math.min(0, Math.max(S - W, crop.x));
        crop.y = Math.min(0, Math.max(S - H, crop.y));
        img.style.width = `${W}px`; img.style.height = `${H}px`;
        img.style.transform = `translate(${crop.x}px, ${crop.y}px)`;
    }

    function zoomTo(z) {
        const S = crop.size, old = crop.scale, next = crop.base * z;
        const cx = (S / 2 - crop.x) / old, cy = (S / 2 - crop.y) / old; // keep the middle where it is
        crop.scale = next; crop.x = S / 2 - cx * next; crop.y = S / 2 - cy * next;
        placeCrop();
    }

    function wireCrop() {
        const stage = $("#acctCropStage");
        let drag = null;
        stage.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY, ox: crop.x, oy: crop.y }; stage.setPointerCapture(e.pointerId); });
        stage.addEventListener("pointermove", (e) => { if (!drag) return; crop.x = drag.ox + e.clientX - drag.x; crop.y = drag.oy + e.clientY - drag.y; placeCrop(); });
        const end = () => { drag = null; };
        stage.addEventListener("pointerup", end); stage.addEventListener("pointercancel", end);
        stage.addEventListener("wheel", (e) => {
            e.preventDefault();
            const z = $("#acctCropZoom"); z.value = String(Math.min(3, Math.max(1, Number(z.value) - e.deltaY * 0.002))); zoomTo(Number(z.value));
        }, { passive: false });
        $("#acctCropZoom").addEventListener("input", (e) => zoomTo(Number(e.target.value)));
        const close = () => { $("#acctCropOverlay").classList.add("hidden"); document.body.classList.remove("popup-active"); $("#acctPhotoInput").value = ""; };
        $("#acctCropCloseX").addEventListener("click", close);
        $("#acctCropPick").addEventListener("click", () => { $("#acctPhotoInput").value = ""; $("#acctPhotoInput").click(); });
        $("#acctCropSave").addEventListener("click", () => savePhoto(close));
        $("#acctPhotoInput").addEventListener("change", (e) => { const f = e.target.files?.[0]; if (f) openCrop(f); });
    }

    async function savePhoto(close) {
        const btn = $("#acctCropSave"), msg = $("#acctCropMessage");
        btn.disabled = true; btn.textContent = "Saving…";
        try {
            const img = $("#acctCropImg"), OUT = 512;
            const canvas = document.createElement("canvas"); canvas.width = canvas.height = OUT;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, OUT, OUT);
            ctx.drawImage(img, -crop.x / crop.scale, -crop.y / crop.scale, crop.size / crop.scale, crop.size / crop.scale, 0, 0, OUT, OUT);
            const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.88));
            if (!blob) throw new Error("Couldn't make the photo.");
            const path = `${state.me.id}/${Date.now()}.jpg`;
            const up = await sb().storage.from("avatars").upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000", upsert: false });
            if (up.error) throw up.error;
            const { error } = await sb().rpc("set_my_avatar", { p_path: path });
            if (error) throw error;
            const old = state.extra.avatar_path;
            if (old && old !== path) sb().storage.from("avatars").remove([old]).catch(() => {});
            state.extra.avatar_path = path; state.extra.avatar_updated_at = new Date().toISOString();
            window.LeewardAvatar?.apply(photoUrl());
            close();
            render();
            saved("Photo saved.");
        } catch (err) {
            console.error("Photo save failed:", err);
            msg.textContent = /bucket|not found/i.test(err?.message || "") ? "Photos aren't set up yet. Ask IT to run sql/supabase-account-settings.sql." : (err?.message || "Couldn't save your photo. Please try again.");
            msg.className = "auth-message error";
        } finally {
            btn.disabled = false; btn.textContent = "Save photo";
        }
    }

    async function removePhoto(e) {
        const btn = e.currentTarget;
        if (btn.dataset.confirm !== "1") { btn.dataset.confirm = "1"; btn.textContent = "Tap again to remove"; return; }
        const old = state.extra.avatar_path;
        const { error } = await sb().rpc("set_my_avatar", { p_path: null });
        if (error) { saved("Couldn't remove your photo.", true); return; }
        if (old) sb().storage.from("avatars").remove([old]).catch(() => {});
        state.extra.avatar_path = null;
        window.LeewardAvatar?.apply("");
        render();
        saved("Photo removed.");
    }

    function start() { wireCrop(); load(); }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
