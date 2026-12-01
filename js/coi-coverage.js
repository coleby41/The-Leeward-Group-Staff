/* ===========================================================
   COI COVERAGE (2026-11-30) — Project docs › coi-coverage-plan.md

   Shared by Project › Accounts, the vendor page and the coverage report.

   - Certificates: public.vendor_cois, one row per COI PDF, never deleted.
     Dates are the Commercial General Liability policy dates printed on the
     certificate (vendor enters them, Leeward verifies them).
   - Work dates: public.vendor_project_work, work start / work complete for
     each vendor on each project.
   - Covered = every day the vendor was on site falls inside a VERIFIED
     certificate's dates (start and end days count). Anything else is a gap.
     Once work is complete, later expirations don't matter for that project.

   Dates are plain "YYYY-MM-DD" strings everywhere here.

   API: window.CoiCoverage
     today()                              → "YYYY-MM-DD" (New York)
     fmt(day)                             → "Mar 3, 2026"
     coverage(certs, from, to)            → { covered, gaps: [{ from, to, days }] }
     covering(certs, day)                 → the verified certificate covering that day, or null
     onSite(work, rangeFrom, rangeTo)     → { from, to } the days on site inside a range, or null
     projectStatus(certs, work, exempt)   → { key, label, tone, note } for one vendor on one project
     loadProject(projectId)               → { certs: Map(companyId → [..]), work: Map(companyId → row) }
     loadCompany(companyId)               → { certs: Map(projectId → [..]), work: Map(projectId → row) }
     askDates(opts)                       → Promise<{ from, to } | null>     date popup
     editWork(opts)                       → Promise<row | null>             work dates popup
     sendBack(opts)                       → Promise<reason | null>          reason popup
     verify(cert, from, to)               → Promise<{ error }>
     reject(cert, reason)                 → Promise<{ error }>
     saveWork(companyId, projectId, start, complete) → Promise<{ data, error }>
=========================================================== */
(function () {
    "use strict";

    const CERTS = "vendor_cois";
    const WORK = "vendor_project_work";

    function db() { return window.supabaseClient; }
    function esc(str) {
        const d = document.createElement("div");
        d.textContent = str ?? "";
        return d.innerHTML;
    }
    function staffName() {
        const p = window.currentSupabaseProfile || (() => { try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch (e) { return null; } })();
        return (p && (p.full_name || p.username)) || "Staff";
    }

    /* ---------- dates ---------- */

    function today() {
        return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    }
    function isDay(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")); }
    function addDays(day, n) {
        const d = new Date(`${day}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + n);
        return d.toISOString().slice(0, 10);
    }
    function daysBetween(a, b) {   // inclusive count of days from a to b
        return Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000) + 1;
    }
    function fmt(day) {
        if (!isDay(day)) return "";
        return new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    }

    /* ---------- coverage ---------- */

    function verified(certs) {
        return (certs || []).filter(c => c.status === "verified" && isDay(c.gl_effective_on) && isDay(c.gl_expires_on));
    }

    // Days from `from` to `to` (inclusive) not inside any verified certificate.
    function coverage(certs, from, to) {
        const gaps = [];
        if (!isDay(from) || !isDay(to) || to < from) return { covered: true, gaps };
        let cursor = from;
        verified(certs).sort((a, b) => a.gl_effective_on.localeCompare(b.gl_effective_on)).forEach(c => {
            if (cursor > to || c.gl_expires_on < cursor || c.gl_effective_on > to) return;
            if (c.gl_effective_on > cursor) {
                const end = addDays(c.gl_effective_on, -1);
                gaps.push({ from: cursor, to: end, days: daysBetween(cursor, end) });
            }
            const next = addDays(c.gl_expires_on, 1);
            if (next > cursor) cursor = next;
        });
        if (cursor <= to) gaps.push({ from: cursor, to, days: daysBetween(cursor, to) });
        return { covered: gaps.length === 0, gaps };
    }

    function covering(certs, day) {
        return verified(certs).filter(c => c.gl_effective_on <= day && c.gl_expires_on >= day)
            .sort((a, b) => b.gl_expires_on.localeCompare(a.gl_expires_on))[0] || null;
    }

    // The days a vendor was on site, cut to a date range (both optional).
    function onSite(work, rangeFrom, rangeTo) {
        if (!work || !isDay(work.work_started_on)) return null;
        let from = work.work_started_on;
        let to = isDay(work.work_completed_on) ? work.work_completed_on : today();
        if (isDay(rangeFrom) && rangeFrom > from) from = rangeFrom;
        if (isDay(rangeTo) && rangeTo < to) to = rangeTo;
        return to >= from ? { from, to } : null;
    }

    function newest(certs) {
        return (certs || []).slice().sort((a, b) => String(b.uploaded_at).localeCompare(String(a.uploaded_at)))[0] || null;
    }

    // Where one vendor stands on one project's COI.
    //   tone: ok | warn | bad | missing | na   (same tones as the Accounts page badges)
    function projectStatus(certs, work, exempt) {
        if (exempt) return { key: "exempt", label: "Exempt", tone: "na", note: "" };
        const done = work && isDay(work.work_completed_on);
        const site = onSite(work);
        if (done) {
            const cov = site ? coverage(certs, site.from, site.to) : null;
            if (cov && !cov.covered) return { key: "done_gap", label: "Done · gap", tone: "bad", note: gapText(cov.gaps) };
            return { key: "done", label: "Done", tone: "na", note: `Work complete ${fmt(work.work_completed_on)}${cov ? " · covered the whole time" : ""}` };
        }
        const list = certs || [];
        if (!list.length) return { key: "missing", label: "Missing", tone: "missing", note: "No certificate yet" };
        const now = covering(list, today());
        const latest = newest(list);
        if (latest && latest.status === "pending") {
            return { key: "check", label: "Check dates", tone: "warn", note: isDay(latest.gl_expires_on) ? `Uploaded ${fmt(String(latest.uploaded_at).slice(0, 10))} · not verified yet` : "Policy dates needed" };
        }
        if (latest && latest.status === "rejected" && !now) return { key: "rejected", label: "Sent back", tone: "bad", note: latest.reject_reason || "" };
        if (now) return { key: "covered", label: "Covered", tone: "ok", note: `General Liability through ${fmt(now.gl_expires_on)}` };
        const lastEnd = verified(list).map(c => c.gl_expires_on).sort().pop();
        return { key: "expired", label: "Expired", tone: "bad", note: lastEnd ? `Ended ${fmt(lastEnd)}` : "No verified certificate" };
    }

    function gapText(gaps) {
        return gaps.map(g => g.from === g.to ? fmt(g.from) : `${fmt(g.from)} – ${fmt(g.to)}`).join(", ");
    }

    /* ---------- loading ---------- */

    function group(rows, key) {
        const m = new Map();
        (rows || []).forEach(r => { const k = String(r[key]); if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
        return m;
    }

    const CERT_COLUMNS = "id, company_id, project_id, file_id, gl_effective_on, gl_expires_on, source, uploaded_at, uploaded_by_name, status, verified_at, verified_by_name, reject_reason";

    async function load(column, value, groupBy) {
        const [c, w] = await Promise.all([
            db().from(CERTS).select(CERT_COLUMNS).eq(column, value).order("uploaded_at", { ascending: false }),
            db().from(WORK).select("*").eq(column, value),
        ]);
        // Before sql/supabase-coi-coverage-setup.sql has run, both tables are missing.
        const ready = !c.error && !w.error;
        if (c.error) console.warn("vendor_cois:", c.error.message);
        if (w.error) console.warn("vendor_project_work:", w.error.message);
        const work = new Map((w.data || []).map(r => [String(r[groupBy]), r]));
        return { ready, certs: group(c.data, groupBy), work };
    }
    const loadProject = projectId => load("project_id", projectId, "company_id");
    const loadCompany = companyId => load("company_id", Number(companyId), "project_id");

    /* ---------- saving ---------- */

    async function verify(cert, from, to) {
        const { error } = await db().from(CERTS).update({
            gl_effective_on: from, gl_expires_on: to,
            status: "verified", verified_at: new Date().toISOString(), verified_by_name: staffName(), reject_reason: null,
        }).eq("id", cert.id);
        return { error };
    }

    async function reject(cert, reason) {
        const { error } = await db().from(CERTS).update({
            status: "rejected", verified_at: new Date().toISOString(), verified_by_name: staffName(), reject_reason: reason,
        }).eq("id", cert.id);
        return { error };
    }

    // Staff add a certificate by hand, e.g. an older COI that covered a gap.
    // Files the PDF in the project's Contracts & Procurement › Vendors and adds
    // it as verified (staff read the dates off it). It does NOT become the
    // vendor's "current" COI for the project.
    async function addCertificate({ companyId, companyName, projectId, file, from, to }) {
        const safe = file.name.replace(/[^a-zA-Z0-9_.-]/g, "_");
        const path = `${projectId}/contracts_procurement/vendors/${Date.now()}-coi-${companyId}-${safe}`;
        const up = await db().storage.from("project-documents").upload(path, file, { upsert: false, contentType: "application/pdf" });
        if (up.error) return { error: up.error };
        const who = staffName();
        const fileName = `${companyName || "Vendor"} - COI ${from} to ${to}.pdf`.replace(/[\\/]/g, "-").slice(0, 200);
        const { data: row, error: rowErr } = await db().from("project_files").insert({
            project_id: projectId, category: "contracts_procurement", subfolder: "vendors", sub_subfolder: null,
            bucket: "project-documents", storage_path: path, file_name: fileName, source: "bid", uploaded_by_name: who,
        }).select("id").single();
        if (rowErr) { db().storage.from("project-documents").remove([path]).catch(() => {}); return { error: rowErr }; }
        const now = new Date().toISOString();
        const { error } = await db().from(CERTS).insert({
            company_id: Number(companyId), project_id: projectId, file_id: row.id,
            gl_effective_on: from, gl_expires_on: to, source: "staff", uploaded_at: now, uploaded_by_name: who,
            status: "verified", verified_at: now, verified_by_name: who,
        });
        return { error };
    }

    async function saveWork(companyId, projectId, start, complete) {
        return db().from(WORK).upsert({
            company_id: Number(companyId), project_id: projectId,
            work_started_on: start || null, work_completed_on: complete || null,
            updated_by_name: staffName(),
        }, { onConflict: "company_id,project_id" }).select().single();
    }

    /* ---------- popups ---------- */

    function popup(html, onSubmit) {
        return new Promise(resolve => {
            const overlay = document.createElement("div");
            overlay.className = "popup-overlay coi-pop";
            overlay.innerHTML = `<div class="popup workbook-popup" role="dialog" aria-modal="true">${html}</div>`;
            document.body.appendChild(overlay);
            document.body.classList.add("popup-active");
            const form = overlay.querySelector("form");
            const msg = overlay.querySelector(".coi-pop__msg");
            const close = result => {
                overlay.remove();
                if (!document.querySelector(".popup-overlay:not(.hidden)")) document.body.classList.remove("popup-active");
                document.removeEventListener("keydown", onKey);
                resolve(result);
            };
            const onKey = e => { if (e.key === "Escape") close(null); };
            document.addEventListener("keydown", onKey);
            overlay.addEventListener("click", e => {
                if (e.target === overlay || e.target.closest("[data-coi-cancel]")) close(null);
            });
            form.addEventListener("submit", async e => {
                e.preventDefault();
                const btn = form.querySelector("[type=submit]");
                btn.disabled = true;
                const res = await onSubmit(form);
                btn.disabled = false;
                if (res && res.error) { msg.textContent = res.error; msg.className = "auth-message error coi-pop__msg"; return; }
                close(res ? res.value : null);
            });
            const first = form.querySelector("input, textarea");
            if (first) first.focus();
        });
    }

    // General Liability dates for a certificate. opts: { title, intro, from, to, submit }
    function askDates(opts) {
        const o = opts || {};
        return popup(`
            <h2>${esc(o.title || "Policy dates")}</h2>
            <form class="auth-form" novalidate>
                <p class="auth-inline-copy" style="margin:0">${esc(o.intro || "Enter the General Liability policy dates from the certificate (Policy Eff and Policy Exp on an ACORD 25).")}</p>
                ${o.withFile ? `<label class="auth-field">Certificate (PDF)<input type="file" name="file" accept="application/pdf,.pdf"></label>` : ""}
                <div class="coi-pop__row">
                    <label class="auth-field">General Liability start<input type="date" name="from" value="${esc(o.from || "")}"></label>
                    <label class="auth-field">General Liability end<input type="date" name="to" value="${esc(o.to || "")}"></label>
                </div>
                <p class="auth-message coi-pop__msg" role="alert"></p>
                <div class="popup-buttons">
                    <button type="button" class="auth-button auth-button--secondary" data-coi-cancel>Cancel</button>
                    <button type="submit" class="auth-button">${esc(o.submit || "Save")}</button>
                </div>
            </form>`, async form => {
            const from = form.elements.from.value;
            const to = form.elements.to.value;
            const file = o.withFile ? (form.elements.file.files || [])[0] : null;
            if (o.withFile && !file) return { error: "Choose the certificate PDF." };
            if (file && !/\.pdf$/i.test(file.name)) return { error: "The certificate has to be a PDF." };
            if (!isDay(from) || !isDay(to)) return { error: "Enter both dates." };
            if (to <= from) return { error: "The end date has to be after the start date." };
            if (typeof o.onSave === "function") {
                const r = await o.onSave(from, to, file);
                if (r && r.error) return { error: r.error.message || String(r.error) };
            }
            return { value: { from, to, file } };
        });
    }

    // Work start / work complete. opts: { companyId, projectId, title, work }
    function editWork(opts) {
        const w = opts.work || {};
        return popup(`
            <h2>Work dates</h2>
            <form class="auth-form" novalidate>
                <p class="auth-inline-copy" style="margin:0">${esc(opts.title || "")}</p>
                <p class="bid-cell-sub" style="margin:0">The days this vendor is on site. The COI has to cover all of them. Once work is complete, an expired COI no longer matters for this project.</p>
                <div class="coi-pop__row">
                    <label class="auth-field">Work start<input type="date" name="start" value="${esc(w.work_started_on || "")}"></label>
                    <label class="auth-field">Work complete<input type="date" name="complete" value="${esc(w.work_completed_on || "")}"></label>
                </div>
                <p class="bid-cell-sub" style="margin:0">Leave Work complete blank while they're still working.</p>
                <p class="auth-message coi-pop__msg" role="alert"></p>
                <div class="popup-buttons">
                    <button type="button" class="auth-button auth-button--secondary" data-coi-cancel>Cancel</button>
                    <button type="submit" class="auth-button">Save</button>
                </div>
            </form>`, async form => {
            const start = form.elements.start.value;
            const complete = form.elements.complete.value;
            if (complete && !start) return { error: "Add the work start date too." };
            if (start && complete && complete < start) return { error: "Work complete can't be before work start." };
            const { data, error } = await saveWork(opts.companyId, opts.projectId, start, complete);
            if (error) return { error: error.message };
            return { value: data };
        });
    }

    // Why a certificate is being sent back. opts: { name }
    function sendBack(opts) {
        return popup(`
            <h2>Send back this COI</h2>
            <form class="auth-form" novalidate>
                <p class="auth-inline-copy" style="margin:0">${esc(opts && opts.name ? opts.name : "")}</p>
                <label class="auth-field">What needs to change?
                    <textarea name="reason" rows="3" maxlength="1000" placeholder="e.g. Additional insured must list The Leeward Group LLC"></textarea></label>
                <p class="bid-cell-sub" style="margin:0">The vendor sees this note next to the certificate in the Vendor Portal and can upload a new one.</p>
                <p class="auth-message coi-pop__msg" role="alert"></p>
                <div class="popup-buttons">
                    <button type="button" class="auth-button auth-button--secondary" data-coi-cancel>Cancel</button>
                    <button type="submit" class="auth-button">Send back</button>
                </div>
            </form>`, async form => {
            const reason = form.elements.reason.value.trim();
            if (!reason) return { error: "Say what needs to change." };
            return { value: reason };
        });
    }

    window.CoiCoverage = {
        today, fmt, isDay, addDays, daysBetween,
        coverage, covering, onSite, newest, projectStatus, gapText,
        loadProject, loadCompany,
        askDates, editWork, sendBack, verify, reject, saveWork, addCertificate,
    };
})();
