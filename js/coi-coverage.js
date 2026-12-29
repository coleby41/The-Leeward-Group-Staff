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

    function today() {
        return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    }
    function isDay(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")); }
    function addDays(day, n) {
        const d = new Date(`${day}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + n);
        return d.toISOString().slice(0, 10);
    }
    function daysBetween(a, b) {
        return Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000) + 1;
    }
    function fmt(day) {
        if (!isDay(day)) return "";
        return new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    }

    /* ---------- the four coverages (2026-12-29) ----------
       Every COI has to show all four, each with a start and an expiration
       date, and a day counts as covered only when all four are. COIs filed
       before this only have General Liability dates: those stand in for the
       other three until the next upload. Same rules in the Edge Functions
       (_shared/coi-lines.ts) and the vendor portal (js/coi-status.js). */
    const LINES = [
        { key: "gl", label: "General Liability", long: "Commercial General Liability" },
        { key: "auto", label: "Auto", long: "Auto" },
        { key: "umb", label: "Umbrella", long: "Umbrella" },
        { key: "wc", label: "Workers' Comp", long: "Workers' Comp" },
    ];
    const FIELDS = LINES.flatMap(l => [`${l.key}_effective_on`, `${l.key}_expires_on`]);
    const from = (c, key) => c[`${key}_effective_on`];
    const to = (c, key) => c[`${key}_expires_on`];
    const isOlder = c => LINES.every(l => l.key === "gl" || (!from(c, l.key) && !to(c, l.key)));
    const isComplete = c => LINES.every(l => isDay(from(c, l.key)) && isDay(to(c, l.key)));
    // One coverage's dates on a certificate, or null.
    function lineDates(c, key) {
        const k = isOlder(c) ? "gl" : key;
        return isDay(from(c, k)) && isDay(to(c, k)) ? { from: from(c, k), to: to(c, k) } : null;
    }
    const verified = certs => (certs || []).filter(c => c.status === "verified");

    // The certificate's dates in words: one range when they all match.
    function describe(c) {
        if (isOlder(c)) return isDay(from(c, "gl")) && isDay(to(c, "gl")) ? `General Liability ${fmt(from(c, "gl"))} – ${fmt(to(c, "gl"))}` : "";
        const parts = LINES.map(l => ({ l, d: lineDates(c, l.key) }));
        const same = parts.every(p => p.d && p.d.from === parts[0].d?.from && p.d.to === parts[0].d?.to);
        if (same) return `All four coverages ${fmt(parts[0].d.from)} – ${fmt(parts[0].d.to)}`;
        return parts.map(p => `${p.l.label} ${p.d ? `${fmt(p.d.from)} – ${fmt(p.d.to)}` : "no dates"}`).join(" · ");
    }

    function lineGaps(certs, key, start, end) {
        const gaps = [];
        let cursor = start;
        verified(certs).map(c => lineDates(c, key)).filter(Boolean).sort((a, b) => a.from.localeCompare(b.from)).forEach(d => {
            if (cursor > end || d.to < cursor || d.from > end) return;
            if (d.from > cursor) gaps.push({ from: cursor, to: addDays(d.from, -1) });
            const next = addDays(d.to, 1);
            if (next > cursor) cursor = next;
        });
        if (cursor <= end) gaps.push({ from: cursor, to: end });
        return gaps;
    }

    // Days on site with a coverage missing. The same gap on several coverages
    // is listed once; `lines` names them unless it's all four.
    function coverage(certs, start, end) {
        if (!isDay(start) || !isDay(end) || end < start) return { covered: true, gaps: [] };
        const byRange = new Map();
        LINES.forEach(l => lineGaps(certs, l.key, start, end).forEach(g => {
            const k = `${g.from}|${g.to}`;
            if (!byRange.has(k)) byRange.set(k, { ...g, days: daysBetween(g.from, g.to), lines: [] });
            byRange.get(k).lines.push(l.label);
        }));
        const gaps = [...byRange.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
        gaps.forEach(g => { if (g.lines.length === LINES.length) g.lines = []; });
        return { covered: gaps.length === 0, gaps };
    }

    // null unless all four are current that day. through = the day the first
    // one runs out, first = its name(s) when they don't all end together.
    function covering(certs, day) {
        const ends = LINES.map(l => ({
            label: l.label,
            to: verified(certs).map(c => lineDates(c, l.key)).filter(d => d && d.from <= day && d.to >= day).map(d => d.to).sort().pop() || null,
        }));
        if (ends.some(e => !e.to)) return null;
        const through = ends.map(e => e.to).sort()[0];
        const first = ends.filter(e => e.to === through).map(e => e.label);
        return { through, first: first.length === LINES.length ? "" : first.join(" and ") };
    }

    // Which coverages aren't current today, and when the last one ended.
    function lapsed(certs, day) {
        return LINES.map(l => {
            const all = verified(certs).map(c => lineDates(c, l.key)).filter(Boolean);
            if (all.some(d => d.from <= day && d.to >= day)) return null;
            return { label: l.label, ended: all.map(d => d.to).filter(d => d < day).sort().pop() || null };
        }).filter(Boolean);
    }
    function lapsedText(certs, day) {
        const list = lapsed(certs, day);
        if (!list.length) return "";
        const ended = [...new Set(list.map(x => x.ended))];
        const names = list.length === LINES.length ? "" : `${list.map(x => x.label).join(", ")} `;
        if (ended.length === 1) return ended[0] ? `${names ? `${names}ended` : "Ended"} ${fmt(ended[0])}` : names ? `${names}not covered` : "";
        return list.map(x => x.ended ? `${x.label} ended ${fmt(x.ended)}` : `${x.label} not covered`).join(" · ");
    }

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
        if (now) return { key: "covered", label: "Covered", tone: "ok", note: now.first ? `${now.first} ends first, ${fmt(now.through)}` : `Covered through ${fmt(now.through)}` };
        const why = lapsedText(list, today());
        return { key: "expired", label: "Expired", tone: "bad", note: why || "No verified certificate" };
    }

    function gapText(gaps) {
        return gaps.map(g => `${(g.lines || []).length ? `${g.lines.join(", ")}: ` : ""}${g.from === g.to ? fmt(g.from) : `${fmt(g.from)} – ${fmt(g.to)}`}`).join(", ");
    }

    function group(rows, key) {
        const m = new Map();
        (rows || []).forEach(r => { const k = String(r[key]); if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
        return m;
    }

    const CERT_COLUMNS = "id, company_id, project_id, file_id, " + FIELDS.join(", ") + ", source, uploaded_at, uploaded_by_name, status, verified_at, verified_by_name, reject_reason";

    async function load(column, value, groupBy) {
        const [c, w] = await Promise.all([
            db().from(CERTS).select(CERT_COLUMNS).eq(column, value).order("uploaded_at", { ascending: false }),
            db().from(WORK).select("*").eq(column, value),
        ]);
        const ready = !c.error && !w.error;
        if (c.error) console.warn("vendor_cois:", c.error.message);
        if (w.error) console.warn("vendor_project_work:", w.error.message);
        const work = new Map((w.data || []).map(r => [String(r[groupBy]), r]));
        return { ready, certs: group(c.data, groupBy), work };
    }
    const loadProject = projectId => load("project_id", projectId, "company_id");
    const loadCompany = companyId => load("company_id", Number(companyId), "project_id");

    async function verify(cert, dates) {
        const { error } = await db().from(CERTS).update({
            ...dates,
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

    async function addCertificate({ companyId, companyName, projectId, file, dates }) {
        const safe = file.name.replace(/[^a-zA-Z0-9_.-]/g, "_");
        const path = `${projectId}/contracts_procurement/coi/${Date.now()}-coi-${companyId}-${safe}`;
        const up = await db().storage.from("project-documents").upload(path, file, { upsert: false, contentType: "application/pdf" });
        if (up.error) return { error: up.error };
        const who = staffName();
        const fileName = `${companyName || "Vendor"} - COI ${dates.gl_effective_on} to ${dates.gl_expires_on}.pdf`.replace(/[\\/]/g, "-").slice(0, 200);
        const { data: row, error: rowErr } = await db().from("project_files").insert({
            project_id: projectId, category: "contracts_procurement", subfolder: "coi", sub_subfolder: null,
            bucket: "project-documents", storage_path: path, file_name: fileName, source: "bid", uploaded_by_name: who,
        }).select("id").single();
        if (rowErr) { db().storage.from("project-documents").remove([path]).catch(() => {}); return { error: rowErr }; }
        const now = new Date().toISOString();
        const { error } = await db().from(CERTS).insert({
            company_id: Number(companyId), project_id: projectId, file_id: row.id,
            ...dates, source: "staff", uploaded_at: now, uploaded_by_name: who,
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

    /* The date fields: one row per coverage, or one row for all of them when
       "the same for all coverages" is checked. Used by every COI popup. */
    function datesHtml(values) {
        const v = values || {};
        const same = isComplete(v) && LINES.every(l => from(v, l.key) === from(v, "gl") && to(v, l.key) === to(v, "gl"));
        return `<div class="coi-dates${same ? " is-same" : ""}" data-coi-dates>
            <label class="coi-dates__same"><input type="checkbox" data-coi-same ${same ? "checked" : ""}> <span>These dates are the same for all coverages</span></label>
            ${LINES.map(l => `<fieldset class="coi-dates__row" data-line="${l.key}">
                <legend><span class="coi-dates__one">${esc(l.long)}</span>${l.key === "gl" ? `<span class="coi-dates__all">All four coverages</span>` : ""}</legend>
                <label class="auth-field">Start<input type="date" data-coi-field="${l.key}_effective_on" value="${esc(from(v, l.key) || "")}"></label>
                <label class="auth-field">Expiration<input type="date" data-coi-field="${l.key}_expires_on" value="${esc(to(v, l.key) || "")}"></label>
            </fieldset>`).join("")}
        </div>`;
    }
    // { dates, error }: all eight dates, or what's wrong.
    function readDates(root) {
        const box = root.querySelector("[data-coi-dates]");
        const same = box.querySelector("[data-coi-same]").checked;
        const dates = {};
        LINES.forEach(l => ["effective_on", "expires_on"].forEach(end => {
            dates[`${l.key}_${end}`] = box.querySelector(`[data-coi-field="${same ? "gl" : l.key}_${end}"]`).value;
        }));
        return { dates, error: datesError(dates, same) };
    }
    function datesError(dates, same) {
        const missing = LINES.filter(l => !isDay(from(dates, l.key)) || !isDay(to(dates, l.key)));
        if (missing.length) return same ? "Enter the start and expiration dates." : `Enter both dates for ${missing.map(l => l.label).join(", ")}.`;
        const bad = LINES.filter(l => to(dates, l.key) <= from(dates, l.key));
        return bad.length ? `${same ? "The" : `${bad[0].label}'s`} expiration date has to be after the start date.` : null;
    }
    document.addEventListener("change", e => {
        if (e.target.matches && e.target.matches("[data-coi-same]")) e.target.closest("[data-coi-dates]").classList.toggle("is-same", e.target.checked);
    });

    function askDates(opts) {
        const o = opts || {};
        return popup(`
            <h2>${esc(o.title || "Policy dates")}</h2>
            <form class="auth-form" novalidate>
                <p class="auth-inline-copy" style="margin:0">${esc(o.intro || "Enter each coverage's policy dates from the certificate (Policy Eff and Policy Exp on an ACORD 25).")}</p>
                ${o.withFile ? `<label class="auth-field">Certificate (PDF)<input type="file" name="file" accept="application/pdf,.pdf"></label>` : ""}
                ${datesHtml(o.dates)}
                <p class="auth-message coi-pop__msg" role="alert"></p>
                <div class="popup-buttons">
                    <button type="button" class="auth-button auth-button--secondary" data-coi-cancel>Cancel</button>
                    <button type="submit" class="auth-button">${esc(o.submit || "Save")}</button>
                </div>
            </form>`, async form => {
            const file = o.withFile ? (form.elements.file.files || [])[0] : null;
            if (o.withFile && !file) return { error: "Choose the certificate PDF." };
            if (file && !/\.pdf$/i.test(file.name)) return { error: "The certificate has to be a PDF." };
            const { dates, error } = readDates(form);
            if (error) return { error };
            if (typeof o.onSave === "function") {
                const r = await o.onSave(dates, file);
                if (r && r.error) return { error: r.error.message || String(r.error) };
            }
            return { value: { dates, file } };
        });
    }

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
        LINES, FIELDS, describe, isOlder, isComplete, lapsedText, datesHtml, readDates, datesError,
        coverage, covering, onSite, newest, projectStatus, gapText,
        loadProject, loadCompany,
        askDates, editWork, sendBack, verify, reject, saveWork, addCertificate,
    };
})();
