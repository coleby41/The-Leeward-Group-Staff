/* ===========================
   STAFF DIRECTORY — pages/staff-directory.html (Coleby, 2026-12-04)

   Everyone on staff with:
     status        Online / Idle / Do not disturb / Offline (staff_presence,
                   fed by js/presence.js once a minute)
     working from  Office / Job site / Remote / Out of office — each person
                   sets their own in "Your status"; it resets each morning
     next busy     from the staff-calendar function's "busy" lookup (portal
                   calendar + linked Google calendar). Only "Busy" shows,
                   never what the event is.

   Database: sql/supabase-staff-directory.sql. Refreshes every minute.
=========================== */
(function () {
    const $ = (sel, root = document) => root.querySelector(sel);
    const sb = () => window.supabaseClient;
    const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const TZ = "America/New_York";
    const ONLINE_MS = 3 * 60000, IDLE_MS = 10 * 60000;

    const LOC = {
        office: { label: "Office", sub: "Wilmington HQ" },
        site: { label: "Job site", sub: "" },
        remote: { label: "Remote", sub: "Working from home" },
        out: { label: "Out of office", sub: "" },
    };
    const DND = [["60", "1 hour"], ["120", "2 hours"], ["eod", "Until 5:00 PM"], ["off", "Until I turn it off"]];
    const CHIPS = [["all", "Everyone"], ["online", "Online now"], ["office", "In the office"], ["site", "On a job site"], ["remote", "Remote"], ["dnd", "Do not disturb"]];
    const COLORS = ["#085c98", "#2f6db0", "#5a4bb5", "#0f7c80", "#a05a1c", "#8a3b6b", "#14263a", "#3d7a2e"];

    const state = { me: null, staff: [], presence: new Map(), busy: new Map(), projects: [], filter: "all", query: "", setupMissing: false, dndPick: "60" };

    /* ---------- time helpers ---------- */
    const nyDate = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: TZ }); // YYYY-MM-DD
    const clock = (d) => d.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
    const dayName = (d) => d.toLocaleDateString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric" });
    const sameNyDay = (a, b) => nyDate(a) === nyDate(b);
    function agoText(iso) {
        if (!iso) return "Not seen yet";
        const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
        if (m < 60) return `Last seen ${Math.max(m, 1)} min ago`;
        if (m < 1440) { const h = Math.round(m / 60); return `Last seen ${h} hour${h === 1 ? "" : "s"} ago`; }
        return `Last seen ${new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
    }
    // 5:00 PM New York today, as a Date.
    function fivePmToday() {
        const now = new Date();
        const ny = new Date(now.toLocaleString("en-US", { timeZone: TZ }));
        const diff = now.getTime() - ny.getTime();
        const target = new Date(ny); target.setHours(17, 0, 0, 0);
        return new Date(target.getTime() + diff);
    }
    const FOREVER = "2100-01-01T00:00:00Z";

    /* ---------- people ---------- */
    function initials(name) {
        const w = String(name || "").trim().split(/\s+/).filter(Boolean);
        return (w.length >= 2 ? w[0][0] + w[w.length - 1][0] : (w[0] || "?").slice(0, 2)).toUpperCase();
    }
    function colorFor(id) { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; }
    function photoFor(p) { return p.avatar_path ? window.LeewardAvatar?.urlFor(p.avatar_path, p.avatar_updated_at) || "" : ""; }
    const groupsOf = (p) => (Array.isArray(p.workgroup) ? p.workgroup : String(p.workgroup || "").split(",")).map((g) => String(g).trim()).filter(Boolean).join(", ");

    function statusOf(p) {
        const pr = state.presence.get(String(p.id)) || {};
        const now = Date.now();
        const dnd = pr.dnd_until && new Date(pr.dnd_until).getTime() > now;
        const seen = pr.last_seen_at ? now - new Date(pr.last_seen_at).getTime() : Infinity;
        const act = pr.last_active_at ? now - new Date(pr.last_active_at).getTime() : Infinity;
        if (dnd) {
            const until = new Date(pr.dnd_until);
            return { key: "dnd", label: "Do not disturb", sub: pr.dnd_until >= "2099" ? "Until they turn it off" : `Until ${sameNyDay(until, new Date()) ? clock(until) : dayName(until)}` };
        }
        if (seen < ONLINE_MS) return act < IDLE_MS ? { key: "on", label: "Online", sub: "Active now" } : { key: "idle", label: "Idle", sub: `Away ${Math.round(act / 60000)} min` };
        return { key: "off", label: "Offline", sub: agoText(pr.last_seen_at) };
    }

    function whereOf(p) {
        const pr = state.presence.get(String(p.id)) || {};
        const today = nyDate();
        if (pr.location === "out" && pr.out_until && pr.out_until >= today) {
            const back = new Date(`${pr.out_until}T12:00:00Z`); back.setUTCDate(back.getUTCDate() + 1);
            return { key: "out", label: "Out of office", sub: `Back ${back.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" })}` };
        }
        if (!pr.location || pr.location_date !== today || pr.location === "out") return { key: "", label: "Not set today", sub: "" };
        if (pr.location === "site") return { key: "site", label: "Job site", sub: pr.site_name || "" };
        return { key: pr.location, label: LOC[pr.location].label, sub: LOC[pr.location].sub };
    }

    function busyOf(p, where) {
        if (where.key === "out") return { text: "Out all day", sub: "", now: false, muted: true };
        const list = state.busy.get(String(p.id));
        if (!list) return { text: "—", sub: "", now: false, muted: true };
        const now = new Date();
        const upcoming = list.map((b) => ({ s: new Date(b.start), e: new Date(b.end) })).filter((b) => b.e > now).sort((a, b) => a.s - b.s);
        // Merge back-to-back blocks so "busy until" is the real end.
        const merged = [];
        upcoming.forEach((b) => { const last = merged[merged.length - 1]; if (last && b.s <= last.e) last.e = new Date(Math.max(last.e, b.e)); else merged.push({ ...b }); });
        const first = merged[0];
        if (!first) return { text: "Free the rest of today", sub: "Nothing on their calendar this week", now: false };
        if (first.s <= now) return { text: "Busy now", sub: `until ${clock(first.e)}`, now: true };
        if (sameNyDay(first.s, now)) return { text: `Free until ${clock(first.s)}`, sub: `Then busy ${clock(first.s)} – ${clock(first.e)}`, now: false };
        return { text: "Free the rest of today", sub: `Next: ${dayName(first.s)} ${clock(first.s)}`, now: false };
    }

    /* ---------- loading ---------- */
    async function waitForProfile() {
        for (let i = 0; i < 50; i++) { if (sb() && window.currentSupabaseProfile) return window.currentSupabaseProfile; await new Promise((r) => setTimeout(r, 100)); }
        return window.currentSupabaseProfile || null;
    }

    async function callCalendar(body) {
        const cfg = window.SUPABASE_CONFIG || window.supabaseConfig || {};
        const base = cfg.url || sb()?.supabaseUrl;
        const send = async (token) => fetch(`${base}/functions/v1/staff-calendar`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: cfg.anonKey || "" },
            body: JSON.stringify(body),
        });
        let { data } = await sb().auth.getSession();
        if (!base || !data?.session) return null;
        let res = await send(data.session.access_token);
        if (res.status === 401) { // expired token: refresh once and retry
            ({ data } = await sb().auth.refreshSession());
            if (!data?.session) return null;
            res = await send(data.session.access_token);
        }
        return res.ok ? res.json() : null;
    }

    async function loadPresence() {
        const { data, error } = await sb().from("staff_presence").select("*");
        state.setupMissing = !!error;
        $("#sdSetupNote").classList.toggle("hidden", !error);
        state.presence = new Map((data || []).map((r) => [String(r.staff_id), r]));
    }

    async function loadBusy() {
        const ids = state.staff.map((p) => p.id);
        const start = new Date(), end = new Date(Date.now() + 7 * 86400000);
        const all = new Map();
        for (let i = 0; i < ids.length; i += 50) {
            try {
                const res = await callCalendar({ action: "busy", staff_ids: ids.slice(i, i + 50), start: start.toISOString(), end: end.toISOString() });
                Object.entries(res?.busy || {}).forEach(([id, list]) => all.set(String(id), list));
            } catch (err) { console.warn("Staff Directory: busy lookup failed", err); }
        }
        state.busy = all;
    }

    async function load() {
        const me = await waitForProfile();
        if (!me) { $("#sdList").innerHTML = '<p class="sd-empty">Please sign in again.</p>'; return; }
        state.me = me;
        let staff = await sb().from("staff_users").select("id, full_name, username, workgroup, role, active, job_title, phone, avatar_path, avatar_updated_at").eq("active", true).order("full_name");
        if (staff.error) staff = await sb().from("staff_users").select("id, full_name, username, workgroup, role, active").eq("active", true).order("full_name");
        state.staff = staff.data || [];
        const projects = await sb().from("projects").select("id, name, status").in("status", ["active", "onboarding"]).order("name");
        state.projects = projects.data || [];
        await loadPresence();
        render();
        await loadBusy();
        render();
        setInterval(async () => { await loadPresence(); render(); }, 60000);
        setInterval(async () => { await loadBusy(); render(); }, 5 * 60000);
    }

    /* ---------- render ---------- */
    function avatarHtml(p, status, big) {
        const url = photoFor(p);
        return `<span class="sd-av${big ? " sd-av--big" : ""}">
            ${url ? `<img src="${esc(url)}" alt="">` : `<span style="background:${colorFor(p.id)}">${esc(initials(p.full_name || p.username))}</span>`}
            <i class="sd-dot sd-dot--${status.key}" aria-hidden="true"></i></span>`;
    }
    const LOC_ICON = {
        office: '<path d="M4 21V5l8-3v19M12 9h8v12M8 8h.01M8 12h.01M8 16h.01M16 13h.01M16 17h.01"/>',
        site: '<path d="M4 18a8 8 0 0 1 16 0z"/><path d="M12 10V7M2 18h20"/>',
        remote: '<path d="M3 11l9-7 9 7v9H3z"/><path d="M10 20v-5h4v5"/>',
        out: '<path d="M2 16l8-3 4-9 2 1-2 8 6 3-1 2-7-2-6 3z"/>',
        "": '<circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16h.01"/>',
    };
    const locIcon = (k) => `<span class="sd-loc-icon${k ? "" : " is-unset"}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LOC_ICON[k] ?? LOC_ICON[""]}</svg></span>`;

    function rows() {
        const q = state.query.trim().toLowerCase();
        return state.staff.map((p) => {
            const status = statusOf(p), where = whereOf(p);
            return { p, status, where, busy: busyOf(p, where) };
        }).filter(({ p, status, where }) => {
            const f = state.filter;
            const okF = f === "all" || (f === "online" && (status.key === "on" || status.key === "idle" || status.key === "dnd"))
                || (f === "dnd" && status.key === "dnd") || where.key === f;
            const hay = `${p.full_name || ""} ${p.username || ""} ${p.job_title || ""} ${groupsOf(p)}`.toLowerCase();
            return okF && (!q || hay.includes(q));
        }).sort((a, b) => {
            const rank = { on: 0, dnd: 1, idle: 2, off: 3 };
            if (String(a.p.id) === String(state.me.id)) return -1;
            if (String(b.p.id) === String(state.me.id)) return 1;
            return rank[a.status.key] - rank[b.status.key] || String(a.p.full_name || "").localeCompare(String(b.p.full_name || ""));
        });
    }

    function render() {
        renderCounts();
        renderMe();
        $("#sdChips").innerHTML = CHIPS.map(([id, label]) => `<button type="button" class="sd-chip${state.filter === id ? " is-on" : ""}" data-filter="${id}" aria-pressed="${state.filter === id}">${label}</button>`).join("");
        const list = rows();
        $("#sdList").innerHTML = list.length ? list.map(({ p, status, where, busy }) => `
            <div class="sd-row" role="row" data-id="${esc(p.id)}">
                <span class="sd-name" role="cell">${avatarHtml(p, status)}
                    <span class="sd-name-text"><button type="button" class="sd-open" data-id="${esc(p.id)}">${esc(p.full_name || p.username)}${String(p.id) === String(state.me.id) ? ' <em class="sd-you">You</em>' : ""}</button>
                    <small>${esc([p.job_title, groupsOf(p)].filter(Boolean).join(" · ") || "Staff")}</small></span></span>
                <span class="sd-where" role="cell">${locIcon(where.key)}<span><b>${esc(where.label)}</b>${where.sub ? `<small>${esc(where.sub)}</small>` : ""}</span></span>
                <span class="sd-status sd-status--${status.key}" role="cell"><b>${esc(status.label)}</b><small>${esc(status.sub)}</small></span>
                <span class="sd-busy${busy.now ? " is-now" : ""}${busy.muted ? " is-muted" : ""}" role="cell"><b>${esc(busy.text)}</b>${busy.sub ? `<small>${esc(busy.sub)}</small>` : ""}</span>
                <span class="sd-actions" role="cell">
                    ${p.phone ? `<a class="sd-icon-btn" href="tel:${esc(String(p.phone).replace(/[^\d+]/g, ""))}" aria-label="Call ${esc(p.full_name)}"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2"/></svg></a>` : ""}
                    <a class="sd-icon-btn" href="/pages/calendar.html?new=1" aria-label="New event with ${esc(p.full_name)}"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M12 13v5M9.5 15.5h5"/></svg></a>
                </span>
            </div>`).join("") : `<p class="sd-empty">No one matches that.</p>`;
    }

    function renderCounts() {
        const c = { on: 0, idle: 0, dnd: 0, off: 0 };
        state.staff.forEach((p) => { c[statusOf(p).key]++; });
        $("#sdCounts").innerHTML = `<span><i class="sd-dot sd-dot--on"></i>${c.on} online</span><span><i class="sd-dot sd-dot--idle"></i>${c.idle} idle</span>`
            + `<span><i class="sd-dot sd-dot--dnd"></i>${c.dnd} do not disturb</span><span><i class="sd-dot sd-dot--off"></i>${c.off} offline</span>`;
    }

    function renderMe() {
        const me = state.staff.find((p) => String(p.id) === String(state.me.id)) || state.me;
        const pr = state.presence.get(String(state.me.id)) || {};
        const status = statusOf(me), where = whereOf(me);
        const today = nyDate();
        const loc = pr.location_date === today || (pr.location === "out" && pr.out_until >= today) ? pr.location : "";
        const dndOn = status.key === "dnd";
        const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString("en-CA", { timeZone: TZ });
        $("#sdMe").innerHTML = `
            <div class="sd-me-who">${avatarHtml(me, status, true)}
                <span><strong>Your status</strong><small class="sd-status--${status.key}">${esc(where.label === "Not set today" ? "Where you're working isn't set" : where.label + (where.sub && where.key === "site" ? " · " + where.sub : ""))} · ${esc(status.label)}</small></span></div>
            <div class="sd-me-loc">
                <span class="sd-me-label">Working from today <span>· resets each morning</span></span>
                <div class="sd-me-row">
                    <div class="sd-seg" role="radiogroup" aria-label="Working from">
                        ${Object.entries(LOC).map(([k, v]) => `<button type="button" role="radio" aria-checked="${loc === k}" class="${loc === k ? "is-on" : ""}" data-loc="${k}">${v.label}</button>`).join("")}
                    </div>
                    ${loc === "site" ? `<select id="sdSite" aria-label="Which job site"><option value="">Pick the job site</option>${state.projects.map((pj) => `<option value="${esc(pj.id)}" ${String(pr.site_project_id) === String(pj.id) ? "selected" : ""}>${esc(pj.name)}</option>`).join("")}</select>` : ""}
                    ${loc === "out" ? `<label class="sd-out">Out through <input type="date" id="sdOutUntil" min="${today}" value="${esc(pr.out_until || tomorrow)}"></label>` : ""}
                </div>
            </div>
            <div class="sd-me-dnd">
                <div class="sd-me-row"><span><strong>Do not disturb</strong><small>${dndOn ? `On ${esc(status.sub.replace(/^Until/, "until"))} · phone pushes held` : "Hold your phone notifications"}</small></span>
                    <input type="checkbox" class="cal-switch sd-dnd-switch" id="sdDnd" ${dndOn ? "checked" : ""} aria-label="Do not disturb"></div>
                ${dndOn ? "" : `<div class="sd-durs" role="radiogroup" aria-label="How long">${DND.map(([k, l]) => `<button type="button" role="radio" aria-checked="${state.dndPick === k}" class="${state.dndPick === k ? "is-on" : ""}" data-dur="${k}">${l}</button>`).join("")}</div>`}
            </div>
            <p class="sd-me-msg" id="sdMeMsg" role="status"></p>`;
    }

    /* ---------- saving your status ---------- */
    async function saveMine(patch) {
        const msg = $("#sdMeMsg");
        const row = { staff_id: state.me.id, ...patch, updated_at: new Date().toISOString() };
        const { error } = await sb().from("staff_presence").upsert(row, { onConflict: "staff_id" });
        if (error) { console.error("staff_presence save failed:", error); if (msg) { msg.textContent = "Couldn't save that. Please try again."; msg.className = "sd-me-msg is-error"; } return; }
        state.presence.set(String(state.me.id), { ...(state.presence.get(String(state.me.id)) || {}), ...row });
        render();
    }

    function wire() {
        $("#sdSearch").addEventListener("input", (e) => { state.query = e.target.value; render(); });
        document.addEventListener("click", (e) => {
            const chip = e.target.closest("[data-filter]");
            if (chip) { state.filter = chip.dataset.filter; render(); return; }
            const locBtn = e.target.closest("#sdMe [data-loc]");
            if (locBtn) {
                const k = locBtn.dataset.loc, today = nyDate();
                const patch = { location: k, location_date: today };
                if (k !== "site") { patch.site_project_id = null; patch.site_name = null; }
                patch.out_until = k === "out" ? new Date(Date.now() + 86400000).toLocaleDateString("en-CA", { timeZone: TZ }) : null;
                saveMine(patch);
                return;
            }
            const dur = e.target.closest("#sdMe [data-dur]");
            if (dur) { state.dndPick = dur.dataset.dur; renderMe(); return; }
            const open = e.target.closest(".sd-open");
            if (open) { openPerson(open.dataset.id); return; }
            if (e.target.closest("[data-sd-close]") || e.target.id === "sdPersonOverlay") closePerson();
        });
        document.addEventListener("change", (e) => {
            if (e.target.id === "sdSite") {
                const pj = state.projects.find((x) => String(x.id) === e.target.value);
                saveMine({ location: "site", location_date: nyDate(), site_project_id: pj ? pj.id : null, site_name: pj ? pj.name : null });
            } else if (e.target.id === "sdOutUntil" && e.target.value) {
                saveMine({ location: "out", location_date: nyDate(), out_until: e.target.value });
            } else if (e.target.id === "sdDnd") {
                if (!e.target.checked) { saveMine({ dnd_until: null }); return; }
                const k = state.dndPick;
                const until = k === "off" ? FOREVER : k === "eod" ? fivePmToday().toISOString() : new Date(Date.now() + Number(k) * 60000).toISOString();
                if (k === "eod" && new Date(until) <= new Date()) { saveMine({ dnd_until: new Date(Date.now() + 3600000).toISOString() }); return; }
                saveMine({ dnd_until: until });
            }
        });
        document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePerson(); });
    }

    /* ---------- one person ---------- */
    function openPerson(id) {
        const p = state.staff.find((x) => String(x.id) === String(id));
        if (!p) return;
        const status = statusOf(p), where = whereOf(p), busy = busyOf(p, where);
        const now = new Date();
        const today = (state.busy.get(String(p.id)) || []).map((b) => ({ s: new Date(b.start), e: new Date(b.end) }))
            .filter((b) => b.e > now && sameNyDay(b.s, now)).sort((a, b) => a.s - b.s);
        $("#sdPersonBody").innerHTML = `
            <div class="sd-person-top">${avatarHtml(p, status, true)}
                <span><strong id="sdPersonName">${esc(p.full_name || p.username)}</strong>
                <small>${esc([p.job_title, groupsOf(p)].filter(Boolean).join(" · ") || "Staff")}</small>
                <small class="sd-status--${status.key}"><b>${esc(status.label)}</b> · ${esc(status.sub)}</small></span>
                <button type="button" class="sd-close" data-sd-close aria-label="Close"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
            </div>
            <div class="sd-person-btns">
                ${p.phone ? `<a class="auth-button" href="tel:${esc(String(p.phone).replace(/[^\d+]/g, ""))}">Call</a><a class="auth-button auth-button--secondary" href="sms:${esc(String(p.phone).replace(/[^\d+]/g, ""))}">Text</a>` : ""}
                <a class="auth-button auth-button--secondary" href="/pages/calendar.html?new=1">New event</a>
            </div>
            <div class="sd-person-line">${locIcon(where.key)}<span><small>Working from</small><b>${esc(where.label)}${where.sub ? " · " + esc(where.sub) : ""}</b></span></div>
            <div class="sd-person-today">
                <div class="sd-person-today-head"><strong>Today</strong><span class="${busy.now ? "is-now" : "is-free"}">${esc(busy.now ? `Busy now ${busy.sub}` : busy.text)}</span></div>
                ${today.length ? today.map((b) => `<div class="sd-block"><b>Busy</b><span>${esc(clock(b.s))} – ${esc(clock(b.e))}</span></div>`).join("") : `<p class="sd-empty">Nothing else on their calendar today.</p>`}
                <p class="sd-foot">Only busy times show, never what the event is.</p>
            </div>`;
        $("#sdPersonOverlay").classList.remove("hidden");
        document.body.classList.add("popup-active");
    }
    function closePerson() {
        const o = $("#sdPersonOverlay");
        if (!o || o.classList.contains("hidden")) return;
        o.classList.add("hidden");
        document.body.classList.remove("popup-active");
    }

    function start() { wire(); load(); }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
