/* ===========================================================
   ACCOUNT ACTIVITY (pages/account-activity.html)

   Everyone's own page for their submitted forms + incident reports.
   Super Admin/IT additionally get a staff picker (to view anyone's
   activity). Who approves an incident report is set ONE TIME, globally,
   from a button on pages/incident-report.html (see js/incident-report.js)
   — there's no per-report assignment here anymore. Approving/rejecting is
   still only ever done by whoever's currently assigned (enforced both here
   and, for real, by the incident_reports trigger in
   sql/supabase-incident-reports-setup.sql — this file's own checks are
   just so the UI never offers a button that would fail anyway).

   The actual PDF build/merge on approval lives in
   js/incident-report-pdf.js (loaded before this file).
=========================================================== */

(function () {
    "use strict";

    const INCIDENT_REPORTS_TABLE = "incident_reports";
    const PROJECT_FILES_TABLE = "project_files";

    const state = {
        myStaffId: null,
        myName: "Staff",
        isAdmin: false,
        viewedStaffId: null,
        allStaff: [],
        allProjects: [],
        projectFilesById: new Map(),
        // Every report row rendered anywhere on the page gets cached here by
        // id (see renderReportList()) so action buttons — preview, delete —
        // can look up the FULL row (attachments included) from just the
        // data-id on their button, without a second round trip.
        reportsById: new Map(),
        // incident_report_events for the status timeline shown on each
        // report's card — keyed by report id, see loadReportEventsFor().
        eventsByReportId: new Map(),
        pendingRejectReportId: null,
        // Full form_submissions list for the currently-viewed staff member,
        // cached here so the "Show All" popup can list everything even
        // though the card itself only renders the first AA_FORMS_SHOWN (see
        // loadAndRenderViewedSections() / openFormsPopup()).
        allForms: [],
        // BC/VPO popup, opened right after an incident report is approved
        // -- see openBcVpoChoicePopup() below.
        pendingBcVpoReport: null,
        allVendors: [], // Companies, loaded lazily the first time the BC popup opens
    };

    function incidentReportsCan(permissionKey) {
        return window.Permissions ? window.Permissions.hasPermission(permissionKey) : true;
    }

    function aaEscapeHtml(str) {
        const d = document.createElement("div");
        d.textContent = str ?? "";
        return d.innerHTML;
    }

    function getAaProfile() {
        return window.currentSupabaseProfile
            || (() => { try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch { return null; } })();
    }

    /* ---------- lookups ---------- */

    function projectFor(id) { return state.allProjects.find(p => String(p.id) === String(id)); }

    function formatMoney(v) { return window.IncidentReportPdf.formatIncidentReportCurrency(v); }
    function formatDate(v) { return window.IncidentReportPdf.formatIncidentReportDate(v); }

    function formatDateTime(iso) {
        if (!iso) return "—";
        return new Date(iso).toLocaleString("en-US", {
            year: "numeric", month: "short", day: "numeric",
            hour: "numeric", minute: "2-digit",
        });
    }

    function truncate(text, max) {
        if (!text) return "";
        return text.length > max ? text.slice(0, max).trim() + "…" : text;
    }

    const STATUS_META = {
        pending_approval: { label: "Pending approval", cls: "aa-status--pending" },
        approved: { label: "Approved", cls: "aa-status--approved" },
        rejected: { label: "Rejected", cls: "aa-status--rejected" },
    };

    /* ---------- notifications ---------- */

    async function notify(userId, title, message, type, linkUrl, linkLabel) {
        if (!userId) return;
        try {
            // supabase-js returns { error } instead of throwing -- check it so a
            // failed insert (e.g. RLS) actually shows in the console.
            const { error } = await window.supabaseClient.from("notifications").insert({
                user_id: userId, title, message, type,
                link_url: linkUrl || null, link_label: linkLabel || null,
            });
            if (error) console.error("Couldn't send notification:", error);
        } catch (err) {
            console.warn("Couldn't send notification:", err);
        }
    }

    /* ---------- data loading ---------- */

    async function loadAllStaff() {
        const { data, error } = await window.supabaseClient
            .from("staff_users")
            .select("id, full_name, workgroup, active")
            .order("full_name", { ascending: true });
        if (error) { console.error("Failed to load staff:", error); return; }
        state.allStaff = data || [];
    }

    async function loadAllProjects() {
        const { data, error } = await window.supabaseClient
            .from("projects")
            .select("id, name, project_code");
        if (error) { console.error("Failed to load projects:", error); return; }
        state.allProjects = data || [];
    }

    // Batch-loads the project_files rows a set of incident reports point
    // at (project_file_id), so "View filed PDF" links don't need one query
    // per row. Merges into the shared cache rather than replacing it.
    async function loadProjectFilesFor(reports) {
        const ids = [...new Set(reports.filter(r => r.project_file_id).map(r => r.project_file_id))]
            .filter(id => !state.projectFilesById.has(id));
        if (!ids.length) return;

        const { data, error } = await window.supabaseClient
            .from(PROJECT_FILES_TABLE)
            .select("id, storage_path, file_name, bucket")
            .in("id", ids);
        if (error) { console.warn("Failed to load filed report info:", error); return; }
        (data || []).forEach(row => state.projectFilesById.set(row.id, row));
    }

    // Batch-loads the FULL status timeline (incident_report_events) behind
    // a set of reports and OVERWRITES the cache for each one every time --
    // unlike loadProjectFilesFor() above (a project_files row, once filed,
    // never changes), a report's event list keeps growing every time it's
    // rejected/resubmitted/approved, so a "skip it, already cached" guard
    // here would silently freeze the timeline at whatever it looked like
    // the first time this report was ever rendered — Coleby: "the timeline
    // needs the whole history." Always re-fetching everything currently on
    // screen is cheap enough at this app's scale to just always be correct.
    async function loadReportEventsFor(reports) {
        const ids = [...new Set(reports.map(r => r.id))];
        if (!ids.length) return;

        const { data, error } = await window.supabaseClient
            .from("incident_report_events")
            .select("id, incident_report_id, event_type, actor_name, note, created_at")
            .in("incident_report_id", ids)
            .order("created_at", { ascending: true });
        if (error) { console.warn("Failed to load report timelines:", error); return; }

        ids.forEach(id => state.eventsByReportId.set(String(id), []));
        (data || []).forEach(ev => {
            const key = String(ev.incident_report_id);
            if (!state.eventsByReportId.has(key)) state.eventsByReportId.set(key, []);
            state.eventsByReportId.get(key).push(ev);
        });
    }

    /* ---------- staff picker (Super Admin / IT only) ---------- */

    function populateStaffPicker() {
        const wrap = document.getElementById("aaStaffPickerWrap");
        const select = document.getElementById("aaStaffPicker");
        if (!wrap || !select) return;
        if (!state.isAdmin) { wrap.classList.add("hidden"); return; }

        wrap.classList.remove("hidden");
        const others = state.allStaff.filter(s => String(s.id) !== String(state.myStaffId) && s.active !== false);
        select.innerHTML =
            `<option value="${aaEscapeHtml(state.myStaffId)}">Me (${aaEscapeHtml(state.myName)})</option>` +
            others.map(s => `<option value="${aaEscapeHtml(s.id)}">${aaEscapeHtml(s.full_name || "Staff")}</option>`).join("");

        select.addEventListener("change", () => {
            state.viewedStaffId = select.value;
            loadAndRenderViewedSections();
        });
    }

    /* ---------- report row rendering ---------- */

    // Filename-style title used everywhere a report shows up (Needs Your
    // Approval, Incident Reports, and — for form_submissions — Form
    // Submissions): "Incident Report - IR-TP-001.pdf" once it has a real
    // number, or a clear "(Pending)" placeholder before it's approved.
    function reportTitle(report) {
        const project = projectFor(report.project_id);
        return report.ir_number
            ? `Incident Report - ${report.ir_number}.pdf`
            : `Incident Report - ${project?.name || "Unknown project"} (Pending)`;
    }

    const EVENT_LABELS = {
        submitted: "Form Was Submitted",
        rejected: "Form Was Rejected",
        resubmitted: "Form Was Resubmitted",
        approved: "Form Was Approved",
        date_changed: "Date Changed",
    };

    // The horizontal status timeline (Submitted -> Rejected -> Resubmitted
    // -> Approved) shown on each report's own card, built from
    // incident_report_events (see loadReportEventsFor()). Starts appearing
    // right after the first submission, and while a report is waiting on a
    // decision the last step reads "Waiting Approval" per Coleby's mockup.
    function reportTimelineHtml(report, events) {
        if (!events || !events.length) return "";

        const steps = events.map(ev => ({
            label: EVENT_LABELS[ev.event_type] || ev.event_type,
            sub: `${ev.event_type === "date_changed" && ev.note ? aaEscapeHtml(ev.note) + " &middot; " : ""}${formatDateTime(ev.created_at)} &middot; ${aaEscapeHtml(ev.actor_name || "—")}`,
            active: false,
        }));
        if (report.status === "pending_approval") {
            steps.push({
                label: "Waiting Approval",
                sub: report.assigned_approver_name ? `Assigned to ${aaEscapeHtml(report.assigned_approver_name)}` : "",
                active: true,
            });
        }

        const stepsHtml = steps.map((s, i) => `
            ${i > 0 ? `<span class="aa-timeline-arrow" aria-hidden="true">&rarr;</span>` : ""}
            <div class="aa-timeline-step${s.active ? " aa-timeline-step--active" : ""}">
                <span class="aa-timeline-dot"></span>
                <span class="aa-timeline-label">${aaEscapeHtml(s.label)}</span>
                ${s.sub ? `<span class="aa-timeline-sub">${s.sub}</span>` : ""}
            </div>
        `).join("");

        return `<div class="aa-timeline">${stepsHtml}</div>`;
    }

    // Attachment chips used to render right on each report's card (with a
    // "See more" popup, then a per-attachment hide toggle once Coleby
    // wanted to keep a specific file attached but off the card). Removed
    // entirely per his follow-up: "i just dont want that to be seen at all
    // the aprover will see the atched in the report when they go to review
    // the pdf... just trying to clean it up by getting ride of information
    // not needed." The approver already sees every attachment merged into
    // the PDF via View PDF / View filed PDF (previewReportPdf() /
    // viewFiledReportPdf()) — the card itself no longer lists them at all.

    function reportRowHtml(report, opts) {
        opts = opts || {};
        state.reportsById.set(String(report.id), report);
        const project = projectFor(report.project_id);
        const meta = STATUS_META[report.status] || { label: report.status, cls: "" };
        const filedFile = report.project_file_id ? state.projectFilesById.get(report.project_file_id) : null;
        const isMine = String(report.submitted_by) === String(state.myStaffId);

        const lines = [];
        lines.push(`<div class="aa-report-row" data-id="${aaEscapeHtml(report.id)}">`);
        lines.push(`<div class="aa-report-row-main">`);
        lines.push(`<div class="aa-report-row-top">`);
        lines.push(`<span class="aa-report-project">${aaEscapeHtml(reportTitle(report))}</span>`);
        lines.push(`<span class="aa-status-pill ${meta.cls}">${aaEscapeHtml(meta.label)}${report.ir_number ? " · " + aaEscapeHtml(report.ir_number) : ""}</span>`);
        lines.push(`</div>`);

        const detailBits = [];
        detailBits.push(aaEscapeHtml(project?.name || "Unknown project"));
        if (report.price !== null && report.price !== undefined) detailBits.push(formatMoney(report.price));
        if (report.buildings) detailBits.push(`Bldg ${aaEscapeHtml(report.buildings)}`);
        detailBits.push(formatDate(report.report_date));
        if (opts.showSubmitter) detailBits.push(`Submitted by ${aaEscapeHtml(report.submitted_by_name || "Staff")}`);
        lines.push(`<p class="aa-report-detail">${detailBits.join(" &middot; ")}</p>`);

        if (report.reason_for_report) {
            // reason_for_report may hold rich-text HTML from the "Reason for
            // Report" editor (pages/incident-report.html) -- strip it down
            // to plain text before truncating for this preview line, so
            // formatting doesn't show up as literal tags.
            const reasonPreview = window.IncidentReportPdf.richTextToPlainText(report.reason_for_report);
            if (reasonPreview) {
                lines.push(`<p class="aa-report-reason">${aaEscapeHtml(truncate(reasonPreview, 140))}</p>`);
            }
        }

        if (report.status === "rejected" && report.decision_reason) {
            lines.push(`<p class="aa-report-rejection"><strong>Rejected:</strong> ${aaEscapeHtml(report.decision_reason)}</p>`);
        }

        if (report.assigned_approver_name) {
            lines.push(`<p class="aa-report-approver">Approver: ${aaEscapeHtml(report.assigned_approver_name)}</p>`);
        }

        lines.push(reportTimelineHtml(report, state.eventsByReportId.get(String(report.id))));

        lines.push(`</div>`); // .aa-report-row-main

        // Actions, consolidated (2026-12-03): the main one or two stay as
        // buttons; everything else goes in a ⋮ menu. Menu items keep their
        // old classes, so wireRowActions() handles them the same way.
        const id = aaEscapeHtml(report.id);
        const main = [];
        const more = [];
        if (opts.showApproveReject) {
            if (incidentReportsCan("incident_reports.reject")) main.push(`<button type="button" class="auth-button auth-button--red aa-reject-btn" data-id="${id}">Reject</button>`);
            if (incidentReportsCan("incident_reports.approve")) main.push(`<button type="button" class="auth-button aa-approve-btn" data-id="${id}">Approve</button>`);
            more.push(`<button type="button" class="pav-menu-item aa-preview-btn" data-id="${id}">View PDF</button>`);
            // The approver can fix just the date instead of rejecting.
            more.push(`<button type="button" class="pav-menu-item aa-change-date-btn" data-id="${id}">Change date</button>`);
            // See the VPO or BC this would become, before deciding (nothing saved).
            more.push(`<button type="button" class="pav-menu-item aa-mock-btn" data-id="${id}" data-kind="vpo">Preview VPO</button>`);
            more.push(`<button type="button" class="pav-menu-item aa-mock-btn" data-id="${id}" data-kind="bc">Preview BC</button>`);
        }
        if (report.status === "rejected" && isMine) {
            main.push(`<a class="auth-button aa-edit-resubmit-btn" href="/pages/incident-report.html?edit=${encodeURIComponent(report.id)}">Edit &amp; Resubmit</a>`);
        }
        if (report.status === "approved" && filedFile) {
            (main.length ? more : main).push(main.length
                ? `<button type="button" class="pav-menu-item aa-view-filed-btn" data-id="${id}">View filed PDF</button>`
                : `<button type="button" class="workbook-btn aa-view-filed-btn" data-id="${id}">View filed PDF</button>`);
        } else if (report.status === "approved" && !report.project_file_id && incidentReportsCan("incident_reports.retry_filing")) {
            main.push(`<button type="button" class="workbook-btn aa-retry-file-btn" data-id="${id}">Retry filing</button>`);
        }
        if (opts.showApproverDelete && incidentReportsCan("incident_reports.delete_filed_report")) {
            if (more.length) more.push(`<div class="pav-menu-sep" role="separator"></div>`);
            more.push(`<button type="button" class="pav-menu-item aa-menu-danger aa-delete-report-btn" data-id="${id}">Delete report</button>`);
        }

        lines.push(`<div class="aa-report-row-actions">`);
        lines.push(main.join(""));
        if (more.length) {
            lines.push(`<button type="button" class="aa-more-btn" aria-label="More actions" aria-haspopup="true" aria-expanded="false">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>
            </button>`);
            lines.push(`<div class="pav-menu aa-menu hidden" role="menu">${more.join("")}</div>`);
        }
        lines.push(`</div>`); // .aa-report-row-actions
        lines.push(`</div>`); // .aa-report-row

        return lines.join("");
    }

    function renderReportList(containerId, emptyId, reports, opts) {
        const container = document.getElementById(containerId);
        const empty = document.getElementById(emptyId);
        if (!container) return;
        container.innerHTML = reports.map(r => reportRowHtml(r, opts)).join("");
        if (empty) empty.classList.toggle("hidden", reports.length > 0);
        wireRowActions(container);
    }

    const AA_FORMS_SHOWN = 4;

    function formSubmissionRowHtml(sub) {
        return `
            <div class="aa-report-row" data-id="${aaEscapeHtml(sub.id)}">
                <div class="aa-report-row-main">
                    <div class="aa-report-row-top">
                        <span class="aa-report-project">${aaEscapeHtml(sub.file_name || sub.form_title || "Form")}</span>
                    </div>
                    <p class="aa-report-detail">${formatDateTime(sub.created_at)}</p>
                </div>
                <div class="aa-report-row-actions">
                    <button type="button" class="workbook-btn aa-view-form-btn" data-id="${aaEscapeHtml(sub.id)}" data-path="${aaEscapeHtml(sub.pdf_path || "")}">View PDF</button>
                </div>
            </div>
        `;
    }

    /* ---------- activity charts ---------- */

    const AA_CHART_COLORS = ["#1E76BD", "#F2A93B", "#5DBB63", "#8E6FCE", "#4FB8AF", "#C77DA0", "#D9534F", "#8C8C8C"];

    // Plain CSS conic-gradient pie -- no charting library needed for two
    // small summary charts. `slices` is [{ label, value, color }]; color
    // can be a hex value or a var(--token) reference, both work fine
    // inside conic-gradient().
    function buildPieChartHtml(slices, emptyLabel) {
        const nonZero = slices.filter(s => s.value > 0);
        const total = nonZero.reduce((sum, s) => sum + s.value, 0);
        if (!total) {
            return `<p class="aa-empty-note">${aaEscapeHtml(emptyLabel)}</p>`;
        }

        let acc = 0;
        const stops = nonZero.map(s => {
            const start = (acc / total) * 360;
            acc += s.value;
            const end = (acc / total) * 360;
            return `${s.color} ${start.toFixed(2)}deg ${end.toFixed(2)}deg`;
        });

        const legendHtml = nonZero.map(s => `
            <li class="aa-chart-legend-item">
                <span class="aa-chart-legend-swatch" style="background:${s.color}"></span>
                ${aaEscapeHtml(s.label)} <strong>${s.value}</strong>
            </li>
        `).join("");

        const ariaLabel = nonZero.map(s => `${s.label}: ${s.value}`).join(", ");

        return `
            <div class="aa-chart-pie" style="background: conic-gradient(${stops.join(", ")})" role="img" aria-label="${aaEscapeHtml(ariaLabel)}"></div>
            <ul class="aa-chart-legend">${legendHtml}</ul>
        `;
    }

    // Two pie charts, per Coleby's mockup: one covering every form the
    // currently-viewed person has submitted (each Form Submissions title
    // its own slice, plus Incident Reports as one more slice so it reads
    // as "all the forms"), and one breaking their Incident Reports down by
    // status specifically. Scoped to whoever's activity is currently being
    // viewed -- same person the rest of this page is already scoped to.
    function renderActivityCharts(myReports, forms) {
        const allFormsEl = document.getElementById("aaAllFormsChart");
        if (allFormsEl) {
            const counts = new Map();
            forms.forEach(f => {
                const label = f.form_title || "Form";
                counts.set(label, (counts.get(label) || 0) + 1);
            });
            const slices = [...counts.entries()].map(([label, value], i) => ({
                label, value, color: AA_CHART_COLORS[i % AA_CHART_COLORS.length],
            }));
            if (myReports.length) {
                slices.push({ label: "Incident Report", value: myReports.length, color: AA_CHART_COLORS[slices.length % AA_CHART_COLORS.length] });
            }
            allFormsEl.innerHTML = buildPieChartHtml(slices, "No forms submitted yet.");
        }

        const irStatusEl = document.getElementById("aaIrStatusChart");
        if (irStatusEl) {
            const slices = [
                { label: "Approved", value: myReports.filter(r => r.status === "approved").length, color: "var(--success)" },
                { label: "Not Approved", value: myReports.filter(r => r.status === "rejected").length, color: "var(--danger)" },
                { label: "Pending", value: myReports.filter(r => r.status === "pending_approval").length, color: "var(--warning)" },
            ];
            irStatusEl.innerHTML = buildPieChartHtml(slices, "No incident reports submitted yet.");
        }
    }

    /* ---------- section loaders ---------- */

    async function loadAndRenderViewedSections() {
        const isMe = String(state.viewedStaffId) === String(state.myStaffId);

        const [reportsRes, formsRes] = await Promise.all([
            window.supabaseClient.from(INCIDENT_REPORTS_TABLE).select("*").eq("submitted_by", state.viewedStaffId).order("created_at", { ascending: false }),
            window.supabaseClient.from("form_submissions").select("id, form_id, form_title, submitted_by, submitted_by_name, created_at, pdf_path, file_name").eq("submitted_by", state.viewedStaffId).order("created_at", { ascending: false }),
        ]);

        const myReports = reportsRes.data || [];
        if (reportsRes.error) console.error("Failed to load incident reports:", reportsRes.error);
        await Promise.all([loadProjectFilesFor(myReports), loadReportEventsFor(myReports)]);
        renderReportList("aaMyReportsList", "aaMyReportsEmpty", myReports, { showSubmitter: false });

        const forms = formsRes.data || [];
        state.allForms = forms;
        if (formsRes.error) console.error("Failed to load form submissions:", formsRes.error);
        const formsList = document.getElementById("aaFormSubmissionsList");
        const formsEmpty = document.getElementById("aaFormSubmissionsEmpty");
        if (formsList) {
            formsList.innerHTML = forms.slice(0, AA_FORMS_SHOWN).map(formSubmissionRowHtml).join("");
            wireRowActions(formsList);
        }
        if (formsEmpty) formsEmpty.classList.toggle("hidden", forms.length > 0);
        const formsShowAllWrap = document.getElementById("aaFormsShowAllWrap");
        const formsShowAllBtn = document.getElementById("aaFormsShowAllBtn");
        if (formsShowAllWrap) formsShowAllWrap.classList.toggle("hidden", forms.length <= AA_FORMS_SHOWN);
        if (formsShowAllBtn) formsShowAllBtn.textContent = `Show All (${forms.length})`;

        renderActivityCharts(myReports, forms);

        const needsApprovalSection = document.getElementById("aaNeedsApprovalSection");
        if (isMe) {
            needsApprovalSection?.classList.remove("hidden");
            const { data, error } = await window.supabaseClient
                .from(INCIDENT_REPORTS_TABLE)
                .select("*")
                .eq("assigned_approver_id", state.myStaffId)
                .eq("status", "pending_approval")
                .order("assigned_at", { ascending: true });
            if (error) console.error("Failed to load reports needing your approval:", error);
            const assigned = data || [];
            await Promise.all([loadProjectFilesFor(assigned), loadReportEventsFor(assigned)]);
            renderReportList("aaNeedsApprovalList", "aaNeedsApprovalEmpty", assigned, { showApproveReject: true, showApproverDelete: true, showSubmitter: true });
        } else {
            needsApprovalSection?.classList.add("hidden");
        }

        // Already-decided reports assigned to you -- "Needs Your Approval"
        // above only ever shows pending ones, but you can still delete a
        // report you approved/rejected from here (Coleby: the approver
        // needs to be able to delete the form, not just while it's still
        // pending on them).
        const decidedSection = document.getElementById("aaDecidedSection");
        if (isMe) {
            decidedSection?.classList.remove("hidden");
            const { data: decidedData, error: decidedError } = await window.supabaseClient
                .from(INCIDENT_REPORTS_TABLE)
                .select("*")
                .eq("assigned_approver_id", state.myStaffId)
                .in("status", ["approved", "rejected"])
                .order("decided_at", { ascending: false });
            if (decidedError) console.error("Failed to load decided reports:", decidedError);
            const decided = decidedData || [];
            await Promise.all([loadProjectFilesFor(decided), loadReportEventsFor(decided)]);
            renderReportList("aaDecidedList", "aaDecidedEmpty", decided, { showApproverDelete: true, showSubmitter: true });
        } else {
            decidedSection?.classList.add("hidden");
        }
    }

    /* ---------- row action wiring ---------- */

    function wireRowActions(container) {
        container.querySelectorAll(".aa-approve-btn").forEach(btn => btn.addEventListener("click", () => approveReport(btn.dataset.id, btn)));
        container.querySelectorAll(".aa-reject-btn").forEach(btn => btn.addEventListener("click", () => openRejectPopup(btn.dataset.id)));
        container.querySelectorAll(".aa-change-date-btn").forEach(btn => btn.addEventListener("click", () => openDatePopup(btn.dataset.id)));
        container.querySelectorAll(".aa-mock-btn").forEach(btn => btn.addEventListener("click", () => openMockup(btn.dataset.kind, btn.dataset.id)));
        container.querySelectorAll(".aa-retry-file-btn").forEach(btn => btn.addEventListener("click", () => retryFileReport(btn.dataset.id, btn)));
        container.querySelectorAll(".aa-view-filed-btn").forEach(btn => btn.addEventListener("click", () => viewFiledReportPdf(btn.dataset.id)));
        container.querySelectorAll(".aa-view-form-btn").forEach(btn => btn.addEventListener("click", () => viewFormSubmissionPdf(btn.dataset.path)));
        container.querySelectorAll(".aa-preview-btn").forEach(btn => btn.addEventListener("click", () => previewReportPdf(btn.dataset.id, btn)));
        container.querySelectorAll(".aa-delete-report-btn").forEach(btn => btn.addEventListener("click", () => deleteReport(btn.dataset.id, btn)));
        // ⋮ menus: open under the button, close on any outside tap, Esc or scroll.
        container.querySelectorAll(".aa-more-btn").forEach(btn => btn.addEventListener("click", (e) => {
            e.stopPropagation();
            // The card's glass effect would throw off a fixed-position menu,
            // so the menu is moved to the page itself the first time it opens.
            const menu = btn._aaMenu || (btn._aaMenu = btn.nextElementSibling);
            const open = menu.classList.contains("hidden");
            closeAaMenus();
            if (!open) return;
            if (menu.parentElement !== document.body) { menu._aaOwner = btn; document.body.appendChild(menu); }
            menu.classList.remove("hidden");
            btn.setAttribute("aria-expanded", "true");
            const r = btn.getBoundingClientRect();
            const w = menu.offsetWidth, h = menu.offsetHeight;
            menu.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
            menu.style.top = `${r.bottom + 6 + h > window.innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;
        }));
        container.querySelectorAll(".aa-menu .pav-menu-item").forEach(item => item.addEventListener("click", () => setTimeout(closeAaMenus, 0)));
    }

    function closeAaMenus() {
        // A menu moved to <body> whose card was redrawn is left behind: drop it.
        document.querySelectorAll("body > .aa-menu").forEach(m => { if (!m._aaOwner || !document.body.contains(m._aaOwner)) m.remove(); });
        document.querySelectorAll(".aa-menu").forEach(m => m.classList.add("hidden"));
        document.querySelectorAll(".aa-more-btn").forEach(b => b.setAttribute("aria-expanded", "false"));
    }
    if (!window.__aaMenuWired) {
        window.__aaMenuWired = true;
        document.addEventListener("click", (e) => { if (!e.target.closest(".aa-menu")) closeAaMenus(); });
        document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAaMenus(); });
        window.addEventListener("scroll", closeAaMenus, true);
    }

    /* ---------- "show all" form submissions popup ---------- */

    // Same "very corporate" popup.popup--corporate treatment as the
    // attachments "See more" popup above, reused for the full Form
    // Submissions list (Coleby: "Form Submissions still shows all, please
    // make it only show 4 and then add the show all").
    function openFormsPopup() {
        const forms = state.allForms || [];

        const subtitleEl = document.getElementById("aaFormsPopupSubtitle");
        if (subtitleEl) subtitleEl.textContent = `${forms.length} submitted form${forms.length === 1 ? "" : "s"}`;

        const listEl = document.getElementById("aaFormsPopupList");
        if (listEl) {
            listEl.innerHTML = forms.length
                ? forms.map(sub => `
                    <div class="aa-files-popup-row">
                        <span class="ir-attachment-icon ir-attachment-icon--pdf" aria-hidden="true"></span>
                        <span class="aa-files-popup-row-name">${aaEscapeHtml(sub.file_name || sub.form_title || "Form")}</span>
                        <button type="button" class="workbook-btn aa-forms-popup-view-btn" data-path="${aaEscapeHtml(sub.pdf_path || "")}">View PDF</button>
                    </div>
                `).join("")
                : `<p class="aa-empty-note">No forms submitted yet.</p>`;
            listEl.querySelectorAll(".aa-forms-popup-view-btn").forEach(btn => {
                btn.addEventListener("click", () => viewFormSubmissionPdf(btn.dataset.path));
            });
        }

        document.getElementById("aaFormsOverlay")?.classList.remove("hidden");
        document.body.classList.add("popup-active");
    }

    function closeFormsPopup() {
        document.getElementById("aaFormsOverlay")?.classList.add("hidden");
        document.body.classList.remove("popup-active");
    }

    // Lets the assigned approver see the report as a PDF before deciding
    // (Coleby: "the person that is approving the form needs to see the form
    // PDF version, but do not add a ID to it yet") — builds the same merged
    // PDF approving would file, but with no ir_number, so the footer reads
    // "IR-PENDING" instead of stamping a real one.
    async function previewReportPdf(reportId, btnEl) {
        const report = state.reportsById.get(String(reportId));
        if (!report) return;
        const project = projectFor(report.project_id);

        if (btnEl) { btnEl.disabled = true; btnEl.textContent = "Building preview…"; }
        try {
            const bytes = await window.IncidentReportPdf.buildMergedIncidentReportPdf(report, project, null, window.supabaseClient);
            const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
            window.FilePreview.open({ name: "Incident Report (preview).pdf", url, kind: "pdf" });
        } catch (error) {
            console.error("Failed to build report preview:", error);
            alert(error.message || "Couldn't build a preview right now. Please try again.");
        } finally {
            if (btnEl) { btnEl.disabled = false; btnEl.textContent = "View PDF"; }
        }
    }

    // Lets the assigned approver delete a report (Coleby: "the person that
    // approves the form needs to be able to delete the form"). Removes the
    // filed PDF's actual bytes from Storage first (the RPC below can only
    // clean up the DB rows — Postgres itself can't reach into Storage),
    // then calls delete_incident_report_with_cleanup(), whose AFTER DELETE
    // trigger also reclaims the IR number if this was the latest one for
    // its project, so the next report filed doesn't leave a gap.
    async function removeStorageObjects(rows) {
        const byBucket = {};
        (Array.isArray(rows) ? rows : []).forEach(r => {
            if (!r?.storage_path) return;
            const b = r.bucket || "project-documents";
            (byBucket[b] = byBucket[b] || []).push(r.storage_path);
        });
        for (const [bucket, paths] of Object.entries(byBucket)) {
            const { error } = await window.supabaseClient.storage.from(bucket).remove(paths);
            if (error) console.warn("Couldn't remove some files from Storage:", error);
        }
    }

    async function deleteReport(reportId, btnEl) {
        if (!incidentReportsCan("incident_reports.delete_filed_report")) return;
        // 2026-12-12: deleting an IR now also deletes any VPO/BC made from it.
        if (!window.confirm("Delete this incident report? Any VPO or BC made from it will be deleted too. This can't be undone.")) return;

        const report = state.reportsById.get(String(reportId));
        if (btnEl) { btnEl.disabled = true; btnEl.textContent = "Deleting…"; }
        try {
            const filedFile = report?.project_file_id ? state.projectFilesById.get(report.project_file_id) : null;
            if (filedFile) {
                const bucket = filedFile.bucket || "project-documents";
                await window.supabaseClient.storage.from(bucket).remove([filedFile.storage_path]);
            }
            const { data: removed, error } = await window.supabaseClient.rpc("delete_incident_report_with_cleanup", { p_id: reportId });
            if (error) throw error;
            // The RPC hands back every filed document it unlinked (this IR's
            // + its VPOs'/BCs') so their actual Storage objects go too.
            await removeStorageObjects(removed);
            await refreshEverything();
        } catch (error) {
            console.error("Failed to delete report:", error);
            alert(error.message || "Something went wrong deleting this. Please try again.");
            if (btnEl) { btnEl.disabled = false; btnEl.textContent = "Delete"; }
        }
    }

    async function viewFormSubmissionPdf(path) {
        if (!path) return;
        const { data, error } = await window.supabaseClient.storage.from("form-submissions").createSignedUrl(path, 60 * 5);
        if (error || !data) { console.error("Failed to open submission PDF:", error); return; }
        window.FilePreview.open({ name: path.split("/").pop(), url: data.signedUrl, kind: "pdf" });
    }

    async function viewFiledReportPdf(reportId) {
        // The row list this button lives in was rendered from data that
        // already went through loadProjectFilesFor(), so this is a cache
        // hit in the normal case — a fresh lookup only happens if it
        // somehow isn't (e.g. the row was rendered before the file existed).
        const { data: report } = await window.supabaseClient.from(INCIDENT_REPORTS_TABLE).select("project_file_id").eq("id", reportId).single();
        if (!report?.project_file_id) return;
        let fileRow = state.projectFilesById.get(report.project_file_id);
        if (!fileRow) {
            const { data } = await window.supabaseClient.from(PROJECT_FILES_TABLE).select("id, storage_path, file_name, bucket").eq("id", report.project_file_id).single();
            fileRow = data;
        }
        if (!fileRow) return;

        const bucket = fileRow.bucket || "project-documents";
        const { data: signed, error } = await window.supabaseClient.storage.from(bucket).createSignedUrl(fileRow.storage_path, 60 * 5);
        if (error || !signed) { console.error("Failed to open filed report PDF:", error); return; }
        window.FilePreview.open({ name: fileRow.file_name || "Incident Report.pdf", url: signed.signedUrl });
    }

    /* ---------- reject popup ---------- */

    function openRejectPopup(reportId) {
        // Defense in depth -- the Reject button that triggers this is
        // already hidden without this permission, so this silently no-ops.
        if (!incidentReportsCan("incident_reports.reject")) return;
        state.pendingRejectReportId = reportId;
        document.getElementById("aaRejectReasonInput").value = "";
        const messageEl = document.getElementById("aaRejectMessage");
        if (messageEl) { messageEl.textContent = ""; messageEl.className = "auth-message"; }
        document.getElementById("aaRejectOverlay").classList.remove("hidden");
        document.body.classList.add("popup-active");
    }

    function closeRejectPopup() {
        document.getElementById("aaRejectOverlay").classList.add("hidden");
        state.pendingRejectReportId = null;
        document.body.classList.remove("popup-active");
    }

    async function confirmReject() {
        if (!state.pendingRejectReportId) return;
        if (!incidentReportsCan("incident_reports.reject")) return;
        const reason = document.getElementById("aaRejectReasonInput").value.trim();
        const messageEl = document.getElementById("aaRejectMessage");
        if (!reason) { if (messageEl) { messageEl.textContent = "Please give a reason."; messageEl.className = "auth-message error"; } return; }

        const btn = document.getElementById("aaConfirmRejectBtn");
        if (btn) btn.disabled = true;

        try {
            const { data: report, error } = await window.supabaseClient
                .from(INCIDENT_REPORTS_TABLE)
                .update({ status: "rejected", decision_reason: reason })
                .eq("id", state.pendingRejectReportId)
                .select()
                .single();
            if (error) throw error;

            await notify(report.submitted_by, "Incident Report rejected", `Your incident report was rejected: ${reason}`, "incident_report_rejected", "/pages/account-activity.html", "View it here");

            closeRejectPopup();
            await refreshEverything();
        } catch (error) {
            console.error("Failed to reject report:", error);
            if (messageEl) { messageEl.textContent = "Something went wrong. Please try again."; messageEl.className = "auth-message error"; }
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    /* ---------- change date (approver, 2026-12-03) ----------
       If the date is the only mistake, the approver fixes it here instead of
       rejecting. set_incident_report_date() (sql/supabase-incident-report-
       approver-date.sql) checks it's the approver, the report is waiting,
       and the day isn't in the future, then logs "Date Changed" on the
       report's history. */

    function todayIsoNY() {
        return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    }

    function openDatePopup(reportId) {
        const report = state.reportsById.get(String(reportId));
        if (!report) return;
        state.pendingDateReportId = reportId;
        const input = document.getElementById("aaDateInput");
        input.max = todayIsoNY();
        input.value = report.report_date || todayIsoNY();
        const current = document.getElementById("aaDateCurrent");
        if (current) current.textContent = formatDate(report.report_date);
        const messageEl = document.getElementById("aaDateMessage");
        if (messageEl) { messageEl.textContent = ""; messageEl.className = "auth-message"; }
        document.getElementById("aaDateOverlay").classList.remove("hidden");
        document.body.classList.add("popup-active");
        setTimeout(() => input.focus(), 0);
    }

    function closeDatePopup() {
        document.getElementById("aaDateOverlay").classList.add("hidden");
        state.pendingDateReportId = null;
        document.body.classList.remove("popup-active");
    }

    async function confirmDateChange() {
        const reportId = state.pendingDateReportId;
        const report = reportId && state.reportsById.get(String(reportId));
        if (!report) return;
        const input = document.getElementById("aaDateInput");
        const messageEl = document.getElementById("aaDateMessage");
        const say = (t) => { if (messageEl) { messageEl.textContent = t; messageEl.className = "auth-message error"; } };
        const value = input.value;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) { say("Pick a date."); return; }
        if (value > todayIsoNY()) { say("Pick today or an earlier day."); return; }
        if (value === report.report_date) { closeDatePopup(); return; }

        const btn = document.getElementById("aaConfirmDateBtn");
        if (btn) btn.disabled = true;
        try {
            const { error } = await window.supabaseClient.rpc("set_incident_report_date", { p_report_id: reportId, p_date: value });
            if (error) throw error;
            await notify(report.submitted_by, "Incident Report date changed",
                `${state.myName || "Your approver"} changed the date on your incident report from ${formatDate(report.report_date)} to ${formatDate(value)}.`,
                "incident_report_date_changed", "/pages/account-activity.html", "View it here");
            closeDatePopup();
            window.showToast?.("Date changed.");
            await refreshEverything();
        } catch (error) {
            console.error("Failed to change the report date:", error);
            const msg = error?.message || "";
            say(/set_incident_report_date|function .* does not exist|Could not find the function/i.test(msg)
                ? "Changing the date isn't set up yet. Ask IT to run sql/supabase-incident-report-approver-date.sql."
                : (msg || "Something went wrong. Please try again."));
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    /* ---------- searchable Client / Vendor picker (2026-12-03) ----------
       Used by Create VPO ("Client / Vendor to adjust budget") and by the
       VPO/BC mockups. Options are { type: 'client' | 'vendor', id, name, sub }.
       Create new (VPO only): Client = just the legal name, saved to the
       clients table (sql/supabase-vpo-clients.sql); Vendor = a note to add
       them through vendor onboarding, with a link to Vendors › Add Vendor. */

    async function loadClients() {
        const { data, error } = await window.supabaseClient.from("clients").select("id, legal_name").order("legal_name", { ascending: true });
        if (error) { console.warn("Couldn't load clients (has sql/supabase-vpo-clients.sql been run?):", error.message); state.clients = []; return; }
        state.clients = data || [];
    }

    state.projectVendors = state.projectVendors || new Map();
    async function loadProjectVendors(projectId) {
        const { data, error } = await window.supabaseClient.rpc("project_vendors", { p_project_id: projectId });
        if (error) { console.warn("Couldn't load this project's vendors:", error.message); state.projectVendors.set(String(projectId), []); return; }
        state.projectVendors.set(String(projectId), (data || []).filter(v => v.company_id != null));
    }

    const VENDOR_SOURCE = { awarded: "Awarded", assigned: "Added to project", invoice: "Invoice", invited: "Invited to bid" };
    function vpoPartyOptions(projectId) {
        const clients = (state.clients || []).map(c => ({ type: "client", id: c.id, name: c.legal_name }));
        const vendors = (state.projectVendors.get(String(projectId)) || []).map(v => ({
            type: "vendor", id: v.company_id, name: v.company_name || "Unnamed vendor",
            sub: (v.sources || []).map(x => VENDOR_SOURCE[x] || x).join(", "),
        })).sort((a, b) => a.name.localeCompare(b.name));
        return clients.concat(vendors);
    }

    function allVendorOptions() {
        return (state.allVendors || []).map(v => ({ type: "vendor", id: v.id, name: v.Name || "Unnamed vendor" }));
    }

    const PICK_ICON_SEARCH = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
    const PICK_ICON_CHEV = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
    let pickerSeq = 0;

    function createPicker(host, cfg) {
        const uid = `aaPick${++pickerSeq}`;
        let selected = null;
        let active = -1;
        let shown = [];
        host.innerHTML = `
            <div class="aa-pick">
                <div class="aa-pick-box">
                    ${PICK_ICON_SEARCH}
                    <input type="text" class="aa-pick-input" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="${uid}List" ${cfg.labelledBy ? `aria-labelledby="${cfg.labelledBy}"` : ""} placeholder="${aaEscapeHtml(cfg.placeholder || "Search")}" autocomplete="off">
                    <button type="button" class="aa-pick-clear hidden" aria-label="Clear">&times;</button>
                    <span class="aa-pick-chev" aria-hidden="true">${PICK_ICON_CHEV}</span>
                </div>
                <div class="aa-pick-list hidden" id="${uid}List" role="listbox"></div>
                <div class="aa-pick-create hidden"></div>
            </div>`;
        const root = host.querySelector(".aa-pick");
        const input = root.querySelector(".aa-pick-input");
        const list = root.querySelector(".aa-pick-list");
        const clearBtn = root.querySelector(".aa-pick-clear");
        const createEl = root.querySelector(".aa-pick-create");

        const open = (yes) => { list.classList.toggle("hidden", !yes); input.setAttribute("aria-expanded", yes ? "true" : "false"); };

        function render() {
            const terms = (selected ? "" : input.value).trim().toLowerCase().split(/\s+/).filter(Boolean);
            const all = cfg.options();
            shown = all.filter(o => terms.every(t => `${o.name} ${o.sub || ""}`.toLowerCase().includes(t)));
            let html = "";
            let i = 0;
            (cfg.groups || [["vendor", "Vendors"]]).forEach(([type, label]) => {
                const rows = shown.filter(o => o.type === type);
                if (!rows.length) return;
                html += `<div class="aa-pick-group">${aaEscapeHtml(label)}</div>`;
                rows.forEach(o => {
                    const idx = shown.indexOf(o);
                    html += `<button type="button" class="aa-pick-opt${idx === active ? " is-active" : ""}${selected && selected.type === o.type && String(selected.id) === String(o.id) ? " is-selected" : ""}" role="option" id="${uid}o${idx}" data-i="${idx}">
                        <span class="aa-pick-name">${aaEscapeHtml(o.name)}${o.sub ? `<span class="aa-pick-sub">${aaEscapeHtml(o.sub)}</span>` : ""}</span>
                        ${cfg.groups && cfg.groups.length > 1 ? `<span class="aa-pick-tag aa-pick-tag--${o.type}">${o.type === "client" ? "Client" : "Vendor"}</span>` : ""}
                    </button>`;
                    i++;
                });
            });
            if (!i) html += `<p class="aa-pick-empty">${terms.length ? "Nothing matches that." : "Nothing to pick yet."}</p>`;
            if (cfg.allowCreate) html += `<div class="aa-pick-foot"><button type="button" class="aa-pick-new"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Create new</button></div>`;
            list.innerHTML = html;
            if (active >= 0) input.setAttribute("aria-activedescendant", `${uid}o${active}`); else input.removeAttribute("aria-activedescendant");
        }

        function choose(opt) {
            selected = opt;
            input.value = opt ? opt.name : "";
            clearBtn.classList.toggle("hidden", !opt);
            open(false);
            createEl.classList.add("hidden");
            cfg.onChange && cfg.onChange(opt);
        }

        input.addEventListener("focus", () => { active = -1; render(); open(true); });
        input.addEventListener("click", () => { render(); open(true); });
        input.addEventListener("input", () => {
            if (selected) { selected = null; clearBtn.classList.add("hidden"); cfg.onChange && cfg.onChange(null); }
            active = -1; render(); open(true);
        });
        input.addEventListener("keydown", (e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (list.classList.contains("hidden")) { render(); open(true); }
                if (!shown.length) return;
                active = e.key === "ArrowDown" ? Math.min(shown.length - 1, active + 1) : Math.max(0, active - 1);
                render();
                list.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
            } else if (e.key === "Enter") {
                if (!list.classList.contains("hidden") && shown[active >= 0 ? active : 0] && !selected) { e.preventDefault(); choose(shown[active >= 0 ? active : 0]); }
            } else if (e.key === "Escape") {
                if (!list.classList.contains("hidden")) { e.stopPropagation(); open(false); }
            }
        });
        list.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus in the box
        list.addEventListener("click", (e) => {
            const opt = e.target.closest(".aa-pick-opt");
            if (opt) { choose(shown[Number(opt.dataset.i)]); return; }
            if (e.target.closest(".aa-pick-new")) { open(false); showCreate(); }
        });
        clearBtn.addEventListener("click", () => { choose(null); input.focus(); });
        root.addEventListener("focusout", () => setTimeout(() => { if (!root.contains(document.activeElement)) open(false); }, 0));

        // Create new › Client (legal name) or › Vendor (onboarding).
        const createKinds = cfg.createKinds || ["client", "vendor"];
        function showCreate(kind) {
            kind = createKinds.includes(kind) ? kind : createKinds[0];
            const both = createKinds.length > 1;
            createEl.classList.remove("hidden");
            createEl.innerHTML = `
                <div class="aa-pick-create-head"><span>Create new</span><button type="button" class="aa-pick-cancel">Cancel</button></div>
                ${both ? `<p class="aa-pick-create-q">Is this a client or a vendor?</p>
                <div class="aa-pick-seg" role="radiogroup" aria-label="Client or vendor">
                    <button type="button" role="radio" data-kind="client" aria-checked="${kind === "client"}" class="${kind === "client" ? "is-on" : ""}">Client</button>
                    <button type="button" role="radio" data-kind="vendor" aria-checked="${kind === "vendor"}" class="${kind === "vendor" ? "is-on" : ""}">Vendor</button>
                </div>` : ""}
                ${kind === "client" ? `
                    <label class="aa-pick-create-label" for="${uid}Legal">Client legal name</label>
                    <input type="text" id="${uid}Legal" class="aa-pick-legal" autocomplete="off" value="${aaEscapeHtml(selected ? "" : input.value)}">
                    <span class="aa-pick-hint">Use the full legal name, exactly as it appears on the contract.</span>
                    <p class="auth-message aa-pick-msg" role="status"></p>
                    <button type="button" class="auth-button aa-pick-add">Add client</button>
                ` : `
                    <p class="aa-pick-vendor-copy">Vendors are added through vendor onboarding, not here. ${both ? "Add them on the Vendors page, then add them to this project so they show on its Accounts page." : "Add them on the Vendors page, and they'll show in this list."}</p>
                    <a class="aa-pick-vendor-link" href="/pages/vendors.html?add=1" target="_blank" rel="noopener">Open Vendors › Add Vendor
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg></a>
                    <span class="aa-pick-hint">Opens in a new tab, so this stays open.</span>
                `}`;
            createEl.querySelector(".aa-pick-cancel").onclick = () => { createEl.classList.add("hidden"); input.focus(); };
            createEl.querySelectorAll(".aa-pick-seg button").forEach(b => b.onclick = () => showCreate(b.dataset.kind));
            const legal = createEl.querySelector(".aa-pick-legal");
            if (legal) {
                legal.focus();
                legal.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addClient(); } });
                createEl.querySelector(".aa-pick-add").onclick = addClient;
            }
        }

        async function addClient() {
            const legal = createEl.querySelector(".aa-pick-legal");
            const msg = createEl.querySelector(".aa-pick-msg");
            const btn = createEl.querySelector(".aa-pick-add");
            const name = legal.value.trim().replace(/\s+/g, " ");
            const say = (t) => { msg.textContent = t; msg.className = "auth-message aa-pick-msg error"; };
            if (!name) { say("Type the client's legal name."); legal.focus(); return; }
            const existing = (state.clients || []).find(c => c.legal_name.trim().toLowerCase() === name.toLowerCase());
            if (existing) { choose({ type: "client", id: existing.id, name: existing.legal_name }); return; }
            btn.disabled = true; btn.textContent = "Adding…";
            try {
                const { data, error } = await window.supabaseClient.from("clients")
                    .insert({ legal_name: name, created_by_id: state.myStaffId, created_by_name: state.myName })
                    .select("id, legal_name").single();
                if (error) {
                    if (error.code === "23505") { await loadClients(); const again = state.clients.find(c => c.legal_name.trim().toLowerCase() === name.toLowerCase()); if (again) { choose({ type: "client", id: again.id, name: again.legal_name }); return; } }
                    throw error;
                }
                state.clients = (state.clients || []).concat(data).sort((a, b) => a.legal_name.localeCompare(b.legal_name));
                choose({ type: "client", id: data.id, name: data.legal_name });
                window.showToast?.("Client added.");
            } catch (err) {
                console.error("Couldn't add client:", err);
                say(/clients/.test(err?.message || "") && /exist|relation|schema/.test(err?.message || "")
                    ? "Clients aren't set up yet. Ask IT to run sql/supabase-vpo-clients.sql."
                    : "Couldn't add that client. Please try again.");
            } finally { btn.disabled = false; btn.textContent = "Add client"; }
        }

        return { get: () => selected, set: choose, refresh: render, focus: () => input.focus() };
    }

    /* ---------- VPO / BC mockup (2026-12-03) ----------
       The approver sees the real template filled from the report before
       deciding. Built in the browser only: nothing saved, no number used
       ("MOCKUP" where the number goes), every page marked MOCKUP with the
       footer "Not for official use." Closing it throws it away. The Word
       file is shown with docx-preview (loaded only when needed). */

    function loadScriptOnce(src, ready) {
        if (ready()) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const el = document.createElement("script");
            el.src = src; el.async = true;
            el.onload = () => ready() ? resolve() : reject(new Error("Couldn't load the document viewer."));
            el.onerror = () => reject(new Error("Couldn't load the document viewer. Check your connection and try again."));
            document.head.appendChild(el);
        });
    }
    async function docxViewer() {
        await loadScriptOnce("https://cdn.jsdelivr.net/npm/jszip@3.10.2/dist/jszip.min.js", () => !!window.JSZip);
        await loadScriptOnce("https://cdn.jsdelivr.net/npm/docx-preview@0.4.1/dist/docx-preview.min.js", () => !!(window.docx && window.docx.renderAsync));
        return window.docx;
    }

    async function openMockup(kind, reportId) {
        const report = state.reportsById.get(String(reportId));
        if (!report) return;
        const project = projectFor(report.project_id);
        state.mock = { kind, report, project, picks: {} };
        document.getElementById("aaMockTitle").textContent = kind === "vpo" ? "VPO mockup" : "Back Charge mockup";
        const msg = document.getElementById("aaMockMessage");
        msg.textContent = ""; msg.className = "auth-message";
        const docEl = document.getElementById("aaMockDoc");
        docEl.innerHTML = `<p class="aa-mock-loading">Building the mockup…</p>`;
        document.getElementById("aaMockTemplate").textContent = "";
        const pickers = document.getElementById("aaMockPickers");

        document.getElementById("aaMockOverlay").classList.remove("hidden");
        document.body.classList.add("popup-active");

        if (kind === "vpo") {
            await Promise.all([loadClients(), loadProjectVendors(report.project_id)]);
            pickers.innerHTML = `<div class="aa-party-field"><span class="aa-party-label" id="aaMockPartyLabel">Client / Vendor to adjust budget</span><div id="aaMockParty"></div></div>`;
            createPicker(document.getElementById("aaMockParty"), {
                labelledBy: "aaMockPartyLabel", placeholder: "Pick one to see it on the mockup",
                options: () => vpoPartyOptions(report.project_id),
                groups: [["client", "Clients"], ["vendor", "Vendors on this project"]],
                allowCreate: true,
                onChange: (o) => { state.mock.picks.VENDOR = o ? o.name : ""; renderMockup(); },
            });
        } else {
            if (!state.allVendors.length) await loadAllVendors();
            pickers.innerHTML = `<div class="aa-mock-two">
                <div class="aa-party-field"><span class="aa-party-label" id="aaMockChargeLabel">Vendor to charge</span><div id="aaMockCharge"></div></div>
                <div class="aa-party-field"><span class="aa-party-label" id="aaMockCreditLabel">Vendor to credit back</span><div id="aaMockCredit"></div></div>
            </div>`;
            createPicker(document.getElementById("aaMockCharge"), { labelledBy: "aaMockChargeLabel", placeholder: "Search vendors", options: allVendorOptions, allowCreate: true, createKinds: ["vendor"], onChange: (o) => { state.mock.picks.VENDOR_TO_CHARGE = o ? o.name : ""; renderMockup(); } });
            createPicker(document.getElementById("aaMockCredit"), { labelledBy: "aaMockCreditLabel", placeholder: "Search vendors", options: allVendorOptions, allowCreate: true, createKinds: ["vendor"], onChange: (o) => { state.mock.picks.VENDOR_TO_CREDIT = o ? o.name : ""; renderMockup(); } });
        }
        renderMockup();
    }

    let mockRun = 0;
    async function renderMockup() {
        const m = state.mock;
        if (!m) return;
        const run = ++mockRun;
        const docEl = document.getElementById("aaMockDoc");
        const msg = document.getElementById("aaMockMessage");
        try {
            const [viewer, filled] = await Promise.all([
                docxViewer(),
                window.BcVpoDocs.fillOnly(m.kind, { report: m.report, project: m.project, docNumber: "MOCKUP", extraTags: m.picks }),
            ]);
            if (run !== mockRun || !state.mock) return;
            state.mock.bytes = filled.bytes;
            const t = filled.templateStatus || {};
            document.getElementById("aaMockTemplate").textContent = `Template: ${t.source === "project" ? "this project's" : t.source === "default" ? "the company default" : "the built-in"} ${m.kind === "vpo" ? "VPO" : "Back Charge"} template${t.fileName ? ` (${t.fileName})` : ""}.`;
            const scratch = document.createElement("div");
            await viewer.renderAsync(new Blob([filled.bytes]), scratch, null, { inWrapper: true, ignoreLastRenderedPageBreak: true, breakPages: true, experimental: false });
            if (run !== mockRun || !state.mock) return;
            // Every page: a gray MOCKUP watermark far behind the text (like a
            // Word / Google Docs watermark) and "Not for official use." at the
            // bottom. Both print.
            scratch.querySelectorAll("section.docx").forEach(sec => {
                sec.classList.add("aa-mock-page");
                const foot = document.createElement("div"); foot.className = "aa-mock-foot"; foot.textContent = "Not for official use.";
                sec.append(foot);
            });
            docEl.replaceChildren(...scratch.childNodes);
            fixFloatingPictures(docEl, filled.bytes);
            msg.textContent = ""; msg.className = "auth-message";
        } catch (err) {
            if (run !== mockRun) return;
            console.error("Mockup failed:", err);
            docEl.innerHTML = "";
            msg.textContent = err?.message || "Couldn't build the mockup.";
            msg.className = "auth-message error";
        }
    }

    // Saves the mockup as the real Word file (2026-12-03): the exact
    // document the VPO/BC would be, plus a real Word watermark (gray
    // MOCKUP behind the text) and "Not for official use." in the footer.
    // Closer to the real thing than the in-portal preview.
    function downloadMockup() {
        const m = state.mock;
        const msg = document.getElementById("aaMockMessage");
        if (!m || !m.bytes) return;
        try {
            const marked = window.BcVpoDocs.addMockupMarks(m.bytes, { watermark: "MOCKUP", footer: "Not for official use." });
            const blob = new Blob([marked], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
            const safe = (t) => String(t || "").replace(/[\\/:*?"<>|]+/g, "").trim();
            const name = `${m.kind === "bc" ? "Back Charge" : "VPO"} MOCKUP - ${safe(m.project?.name) || "Project"}${m.report.buildings ? " - Bldg " + safe(m.report.buildings) : ""}.docx`;
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob); a.download = name;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        } catch (err) {
            console.error("Mockup download failed:", err);
            msg.textContent = "Couldn't make the Word file. Please try again."; msg.className = "auth-message error";
        }
    }

    // Captures each rendered page (as shown) and adds it to one or more
    // pdf-lib documents. Pictures Word crops/stretches (the logo) are
    // pre-cropped first so they land where they show on screen.
    async function addPagesToPdf(pdfOrList, pages) {
        const pdfs = Array.isArray(pdfOrList) ? pdfOrList : [pdfOrList];
            for (const sec of pages) {
                // Word crops and stretches pictures (like the logo) with CSS
                // clip-path + transform, which the capture can't draw. So each
                // such picture is pre-cropped to exactly what's on screen and
                // put back in the same spot in the copy that gets captured.
                const fixes = [];
                const secBox = sec.getBoundingClientRect();
                sec.querySelectorAll("img").forEach((img, i) => {
                    const cs = getComputedStyle(img);
                    // Crop as [top, right, bottom, left] fractions measured from
                    // the top-left corner. Word's rect() form, or the inset()
                    // form the browser reports it as.
                    let crop = null;
                    const rectM = /rect\(([^)]+)\)/.exec(img.style.clipPath || "") || /rect\(([^)]+)\)/.exec(cs.clipPath || "");
                    const insetM = /inset\(([^)]+)\)/.exec(cs.clipPath || "");
                    if (rectM) crop = rectM[1].trim().split(/\s+/).map(v => parseFloat(v) / 100);
                    else if (insetM) {
                        const v = insetM[1].trim().split(/\s+/).map(x => (parseFloat(x) || 0) / 100);
                        const [t, r = t, b = t, l = r] = v;
                        crop = [t, 1 - r, 1 - b, l];
                    }
                    if (!crop && (cs.transform === "none" || !cs.transform)) return;
                    const [top, right, bottom, left] = crop || [0, 1, 1, 0];
                    const r = img.getBoundingClientRect();
                    const box = { x: r.left + r.width * left, y: r.top + r.height * top, w: r.width * (right - left), h: r.height * (bottom - top) };
                    if (!img.naturalWidth || box.w <= 0 || box.h <= 0) return;
                    const c = document.createElement("canvas");
                    c.width = Math.round(box.w * 2); c.height = Math.round(box.h * 2);
                    try {
                        c.getContext("2d").drawImage(img, img.naturalWidth * left, img.naturalHeight * top, img.naturalWidth * (right - left), img.naturalHeight * (bottom - top), 0, 0, c.width, c.height);
                        img.dataset.mockFix = String(i);
                        fixes.push({ i, url: c.toDataURL("image/png"), left: box.x - secBox.left, top: box.y - secBox.top, w: box.w, h: box.h });
                    } catch (_) { /* leave this one as is */ }
                });
                const canvas = await window.html2canvas(sec, {
                    scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false,
                    onclone: (doc, clonedSec) => {
                        fixes.forEach(f => {
                            const old = clonedSec.querySelector(`img[data-mock-fix="${f.i}"]`);
                            if (old) old.style.visibility = "hidden";
                            const im = doc.createElement("img");
                            im.src = f.url;
                            im.style.cssText = `position:absolute;left:${f.left}px;top:${f.top}px;width:${f.w}px;height:${f.h}px;z-index:3`;
                            clonedSec.appendChild(im);
                        });
                    },
                });
                sec.querySelectorAll("img[data-mock-fix]").forEach(im => im.removeAttribute("data-mock-fix"));
                const dataUrl = canvas.toDataURL("image/png");
                // CSS px → PDF points (72 per inch, 96 px per inch).
                const w = sec.offsetWidth * 0.75, h = sec.offsetHeight * 0.75;
                for (const pdf of pdfs) {
                    const png = await pdf.embedPng(dataUrl);
                    pdf.addPage([w, h]).drawImage(png, { x: 0, y: 0, width: w, height: h });
                }
            }
    }

    async function pdfLibs() {
        await loadScriptOnce("https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js", () => !!window.html2canvas);
        await loadScriptOnce("https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js", () => !!window.PDFLib);
        await document.fonts.ready;
    }

    // Renders a filled template into `host` with the mockup marks.
    // docx-preview draws a floating picture (like the logo) where its anchor
    // sits in the text, so in a centered title line it lands in the middle.
    // Word places it from the margin/page instead. This re-reads each
    // picture's position from the .docx and moves it to where Word puts it
    // (left/right only; up/down already matches). 2026-12-04.
    function fixFloatingPictures(host, bytes) {
        try {
            const xml = new window.PizZip(bytes).file("word/document.xml")?.asText();
            if (!xml) return;
            const dom = new DOMParser().parseFromString(xml, "application/xml");
            const WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
            const PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture";
            const body = dom.getElementsByTagNameNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main", "body")[0];
            if (!body) return;
            // Every picture in the body in order, inline or floating.
            const wraps = [...body.getElementsByTagNameNS(WP, "*")]
                .filter(n => (n.localName === "anchor" || n.localName === "inline") && n.getElementsByTagNameNS(PIC, "pic").length);
            const sections = [...host.querySelectorAll("section.docx")];
            const drawn = sections.flatMap(sec => [...sec.querySelectorAll("article img")]
                .map(img => img.parentElement)
                .filter(d => d && d.tagName === "DIV" && d.style.position === "relative" && d.style.display === "inline-block"));
            if (drawn.length !== wraps.length) return; // can't match them up safely
            const emuPx = (v) => (Number(v) || 0) / 9525;
            wraps.forEach((w, i) => {
                if (w.localName !== "anchor") return;
                // A floating picture takes no room in the line in Word, so
                // the text beside it (the title) stays where it is.
                drawn[i].style.verticalAlign = "top";
                const ph = w.getElementsByTagNameNS(WP, "positionH")[0];
                if (!ph) return;
                const rel = ph.getAttribute("relativeFrom") || "column";
                if (!["column", "margin", "page"].includes(rel)) return;
                const off = ph.getElementsByTagNameNS(WP, "posOffset")[0];
                const align = ph.getElementsByTagNameNS(WP, "align")[0]?.textContent;
                const div = drawn[i];
                const sec = div.closest("section.docx");
                const sr = sec.getBoundingClientRect();
                const cs = getComputedStyle(sec);
                const padL = parseFloat(cs.paddingLeft) || 0, padR = parseFloat(cs.paddingRight) || 0;
                const usePage = rel === "page";
                const left = usePage ? sr.left : sr.left + padL;
                const right = usePage ? sr.right : sr.right - padR;
                const img = div.querySelector("img");
                const width = img ? img.getBoundingClientRect().width : 0;
                let target;
                if (off) target = left + emuPx(off.textContent);
                else if (align === "center") target = (left + right) / 2 - width / 2;
                else if (align === "right") target = right - width;
                else if (align === "left") target = left;
                else return;
                div.style.left = "0px";
                const base = div.getBoundingClientRect().left;
                div.style.left = `${target - base}px`;
            });
        } catch (err) {
            console.warn("Couldn't place floating pictures:", err);
        }
    }

    async function renderMockDocInto(host, bytes, { marks = true } = {}) {
        const viewer = await docxViewer();
        host.innerHTML = "";
        await viewer.renderAsync(new Blob([bytes]), host, null, { inWrapper: true, ignoreLastRenderedPageBreak: true, breakPages: true, experimental: false });
        await document.fonts.ready;
        fixFloatingPictures(host, bytes);
        if (marks) host.querySelectorAll("section.docx").forEach(sec => {
            sec.classList.add("aa-mock-page");
            const foot = document.createElement("div"); foot.className = "aa-mock-foot"; foot.textContent = "Not for official use.";
            sec.append(foot);
        });
        await document.fonts.ready;
        await Promise.all([...host.querySelectorAll("img")].map(im => im.complete ? null : new Promise(r => { im.onload = im.onerror = r; })));
        return [...host.querySelectorAll("section.docx")];
    }

    // Finalized BC/VPO → PDF (2026-12-04). Same look as the mockup PDF but
    // with no watermark or footer.
    async function finalDocxToPdf(bytes) {
        await pdfLibs();
        const host = document.createElement("div");
        host.className = "aa-mock-doc aa-mock-offscreen";
        document.body.appendChild(host);
        try {
            const pages = await renderMockDocInto(host, bytes, { marks: false });
            if (!pages.length) throw new Error("Nothing to convert.");
            const pdf = await window.PDFLib.PDFDocument.create();
            await addPagesToPdf(pdf, pages);
            return await pdf.save();
        } finally {
            host.remove();
        }
    }

    const safeName = (t) => String(t || "").replace(/[\\/:*?"<>|]+/g, "").trim();
    function mockFileName(kind, report, ext) {
        const project = projectFor(report.project_id);
        return `${kind === "bc" ? "Back Charge" : "VPO"} MOCKUP - ${safeName(project?.name) || "Project"}${report.buildings ? " - Bldg " + safeName(report.buildings) : ""}${report.ir_number ? " - " + safeName(report.ir_number) : ""}.${ext}`;
    }
    function saveBlob(blob, name) {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob); a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 8000);
    }

    // Saves the preview exactly as shown (watermark and footer included) as a
    // PDF, one page per document page (2026-12-03). Each page is captured as
    // a picture and placed on a letter-size PDF page, all in the browser.
    async function downloadMockupPdf() {
        const m = state.mock;
        const docEl = document.getElementById("aaMockDoc");
        const msg = document.getElementById("aaMockMessage");
        const btn = document.getElementById("aaMockPdfBtn");
        const pages = [...docEl.querySelectorAll("section.docx")];
        if (!m || !pages.length) return;
        btn.disabled = true; const label = btn.textContent; btn.textContent = "Making PDF…";
        try {
            await pdfLibs();
            const pdf = await window.PDFLib.PDFDocument.create();
            await addPagesToPdf(pdf, pages);
            pdf.setTitle(`${m.kind === "bc" ? "Back Charge" : "VPO"} MOCKUP`);
            const bytes = await pdf.save();
            const safe = (t) => String(t || "").replace(/[\\/:*?"<>|]+/g, "").trim();
            const name = `${m.kind === "bc" ? "Back Charge" : "VPO"} MOCKUP - ${safe(m.project?.name) || "Project"}${m.report.buildings ? " - Bldg " + safe(m.report.buildings) : ""}.pdf`;
            const a = document.createElement("a");
            a.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })); a.download = name;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        } catch (err) {
            console.error("Mockup PDF failed:", err);
            msg.textContent = err?.message || "Couldn't make the PDF. Please try again."; msg.className = "auth-message error";
        } finally { btn.disabled = false; btn.textContent = label; }
    }

    /* ---------- Merge VPO mockups (2026-12-03) ----------
       Pick reports with checkboxes, pick the client/vendor ONCE, and get one
       merged PDF of every VPO mockup plus a .zip with one PDF per report.
       Nothing is saved, no numbers are used: same rules as one mockup. */

    function mergeReportsList() {
        return [...state.reportsById.values()]
            .filter((r, i, all) => all.findIndex(x => String(x.id) === String(r.id)) === i)
            .sort((a, b) => String(b.report_date || "").localeCompare(String(a.report_date || "")));
    }

    async function openMergePopup() {
        const reports = mergeReportsList();
        state.merge = { party: null, selected: new Set(), busy: false };
        const list = document.getElementById("aaMergeList");
        const msg = document.getElementById("aaMergeMessage");
        msg.textContent = ""; msg.className = "auth-message";
        document.getElementById("aaMergeProgress").classList.add("hidden");
        const statusLabel = (r) => (STATUS_META[r.status] || { label: r.status }).label;
        list.innerHTML = reports.length ? reports.map(r => {
            const project = projectFor(r.project_id);
            const bits = [project?.name || "Unknown project", r.buildings ? `Bldg ${r.buildings}` : "", r.price != null ? formatMoney(r.price) : "", formatDate(r.report_date)].filter(Boolean);
            return `<label class="aa-merge-row">
                <input type="checkbox" value="${aaEscapeHtml(r.id)}">
                <span class="aa-merge-text"><span class="aa-merge-title">${aaEscapeHtml(reportTitle(r))}</span><span class="aa-merge-sub">${bits.map(aaEscapeHtml).join(" · ")}</span></span>
                <span class="aa-merge-status">${aaEscapeHtml(statusLabel(r))}</span>
            </label>`;
        }).join("") : `<p class="aa-pick-empty">No incident reports to pick from.</p>`;
        list.querySelectorAll("input[type=checkbox]").forEach(cb => cb.addEventListener("change", () => {
            cb.checked ? state.merge.selected.add(cb.value) : state.merge.selected.delete(cb.value);
            updateMergeCount();
        }));
        document.getElementById("aaMergeAll").checked = false;
        updateMergeCount();

        // Clients + the vendors on every project these reports belong to.
        const projectIds = [...new Set(reports.map(r => String(r.project_id)))];
        await Promise.all([loadClients(), ...projectIds.map(id => loadProjectVendors(id))]);
        createPicker(document.getElementById("aaMergeParty"), {
            labelledBy: "aaMergePartyLabel",
            placeholder: "Search clients and vendors",
            options: () => {
                const clients = (state.clients || []).map(c => ({ type: "client", id: c.id, name: c.legal_name }));
                const seen = new Set();
                const vendors = projectIds.flatMap(id => state.projectVendors.get(id) || [])
                    .filter(v => !seen.has(String(v.company_id)) && seen.add(String(v.company_id)))
                    .map(v => ({ type: "vendor", id: v.company_id, name: v.company_name || "Unnamed vendor" }))
                    .sort((a, b) => a.name.localeCompare(b.name));
                return clients.concat(vendors);
            },
            groups: [["client", "Clients"], ["vendor", "Vendors on these projects"]],
            allowCreate: true,
            onChange: (o) => { state.merge.party = o; if (o) { const m = document.getElementById("aaMergeMessage"); m.textContent = ""; m.className = "auth-message"; } },
        });

        document.getElementById("aaMergeOverlay").classList.remove("hidden");
        document.body.classList.add("popup-active");
    }

    function updateMergeCount() {
        const n = state.merge ? state.merge.selected.size : 0;
        document.getElementById("aaMergeCount").textContent = n === 1 ? "1 report picked" : `${n} reports picked`;
        const btn = document.getElementById("aaMergeGoBtn");
        btn.disabled = !n || (state.merge && state.merge.busy);
        btn.textContent = n ? `Make ${n} mockup${n === 1 ? "" : "s"}` : "Make mockups";
    }

    function closeMergePopup() {
        if (state.merge && state.merge.busy) return;
        state.merge = null;
        document.getElementById("aaMergeOverlay").classList.add("hidden");
        document.getElementById("aaMergeParty").innerHTML = "";
        document.body.classList.remove("popup-active");
    }

    async function runMerge() {
        const mg = state.merge;
        if (!mg || mg.busy) return;
        const msg = document.getElementById("aaMergeMessage");
        const say = (t, cls) => { msg.textContent = t; msg.className = `auth-message ${cls || ""}`.trim(); };
        if (!mg.selected.size) { say("Pick at least one report.", "error"); return; }
        if (!mg.party) { say("Pick the client or vendor to put on every mockup.", "error"); return; }
        const reports = mergeReportsList().filter(r => mg.selected.has(String(r.id)));
        mg.busy = true; updateMergeCount();
        document.getElementById("aaMergeCloseBtn").disabled = true;
        const bar = document.getElementById("aaMergeProgress");
        const fill = bar.querySelector(".aa-merge-bar > span");
        const label = bar.querySelector(".aa-merge-progress-text");
        bar.classList.remove("hidden");
        say("");
        // Rendered off screen, one report at a time.
        const host = document.createElement("div");
        host.className = "aa-mock-doc aa-mock-offscreen";
        document.body.appendChild(host);
        const failed = [];
        try {
            await pdfLibs();
            await loadScriptOnce("https://cdn.jsdelivr.net/npm/jszip@3.10.2/dist/jszip.min.js", () => !!window.JSZip);
            const merged = await window.PDFLib.PDFDocument.create();
            merged.setTitle("VPO MOCKUPS");
            const zip = new window.JSZip();
            const usedNames = new Set();
            for (let i = 0; i < reports.length; i++) {
                const r = reports[i];
                label.textContent = `Building ${i + 1} of ${reports.length}…`;
                fill.style.width = `${Math.round((i / reports.length) * 100)}%`;
                try {
                    const project = projectFor(r.project_id);
                    const filled = await window.BcVpoDocs.fillOnly("vpo", { report: r, project, docNumber: "MOCKUP", extraTags: { VENDOR: mg.party.name } });
                    const pages = await renderMockDocInto(host, filled.bytes);
                    const single = await window.PDFLib.PDFDocument.create();
                    single.setTitle("VPO MOCKUP");
                    await addPagesToPdf([merged, single], pages);
                    let name = mockFileName("vpo", r, "pdf");
                    for (let n = 2; usedNames.has(name); n++) name = name.replace(/( \(\d+\))?\.pdf$/, ` (${n}).pdf`);
                    usedNames.add(name);
                    zip.file(name, await single.save());
                } catch (err) {
                    console.error("Merge: mockup failed for", r.id, err);
                    failed.push(reportTitle(r));
                }
            }
            fill.style.width = "100%";
            if (failed.length === reports.length) throw new Error("None of the mockups could be made.");
            label.textContent = "Saving…";
            const d = new Date(); const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
            saveBlob(new Blob([await merged.save()], { type: "application/pdf" }), `VPO MOCKUPS - ${reports.length - failed.length} reports - ${stamp}.pdf`);
            const zipBlob = await zip.generateAsync({ type: "blob" });
            setTimeout(() => saveBlob(zipBlob, `VPO MOCKUPS - separate PDFs - ${stamp}.zip`), 600);
            label.textContent = "Done.";
            say(failed.length
                ? `Downloaded ${reports.length - failed.length} of ${reports.length}. These couldn't be made: ${failed.join(", ")}.`
                : `Downloaded the merged PDF and a .zip with ${reports.length} separate PDF${reports.length === 1 ? "" : "s"}.`,
                failed.length ? "error" : "success");
        } catch (err) {
            console.error("Merge failed:", err);
            say(err?.message || "Couldn't make the mockups. Please try again.", "error");
        } finally {
            host.remove();
            mg.busy = false; updateMergeCount();
            document.getElementById("aaMergeCloseBtn").disabled = false;
        }
    }

    function closeMockup() {
        state.mock = null; mockRun++;
        document.getElementById("aaMockOverlay").classList.add("hidden");
        document.getElementById("aaMockDoc").innerHTML = "";   // thrown away
        document.getElementById("aaMockPickers").innerHTML = "";
        document.body.classList.remove("popup-active");
    }

    /* ---------- approve + file ---------- */

    // Shared by the main Approve action and the "Retry filing" button —
    // builds the merged PDF, uploads it into the project's Incident Report
    // folder, and files it in project_files. Assumes `report` is already
    // status === 'approved' with a real ir_number.
    async function fileApprovedReport(report, btnEl) {
        const project = projectFor(report.project_id);
        const mergedBytes = await window.IncidentReportPdf.buildMergedIncidentReportPdf(report, project, report.ir_number, window.supabaseClient);

        const fileName = `Incident Report - ${report.ir_number}.pdf`;
        const storagePath = `${report.project_id}/construction/incident_report/${Date.now()}-${fileName}`;

        const { error: uploadError } = await window.supabaseClient.storage
            .from("project-documents")
            .upload(storagePath, new Blob([mergedBytes], { type: "application/pdf" }), { cacheControl: "3600", upsert: true, contentType: "application/pdf" });
        if (uploadError) throw uploadError;

        const { data: fileRow, error: fileError } = await window.supabaseClient
            .from(PROJECT_FILES_TABLE)
            .insert({
                project_id: report.project_id,
                category: "construction",
                subfolder: "incident_report",
                bucket: "project-documents",
                storage_path: storagePath,
                file_name: fileName,
                source: "incident_report",
                incident_report_id: report.id,
                uploaded_by_name: state.myName,
            })
            .select()
            .single();
        if (fileError) throw fileError;

        const { error: linkError } = await window.supabaseClient
            .from(INCIDENT_REPORTS_TABLE)
            .update({ project_file_id: fileRow.id })
            .eq("id", report.id);
        if (linkError) throw linkError;

        state.projectFilesById.set(fileRow.id, fileRow);
    }

    async function approveReport(reportId, btnEl) {
        if (!incidentReportsCan("incident_reports.approve")) return;
        if (btnEl) { btnEl.disabled = true; btnEl.textContent = "Approving…"; }
        try {
            const { data: finalized, error: rpcError } = await window.supabaseClient.rpc("finalize_incident_report_approval", { p_id: reportId });
            if (rpcError) throw rpcError;

            if (btnEl) btnEl.textContent = "Merging PDF…";
            await fileApprovedReport(finalized, btnEl);

            await notify(finalized.submitted_by, "Incident Report approved", `Your incident report was approved as ${finalized.ir_number}.`, "incident_report_approved", "/pages/account-activity.html", "View it here");

            await refreshEverything();
            openBcVpoChoicePopup(finalized);
        } catch (error) {
            console.error("Failed to approve report:", error);
            alert(error.message || "Something went wrong approving this. Please try again.");
            if (btnEl) { btnEl.disabled = false; btnEl.textContent = "Approve"; }
        }
    }

    /* ---------- BC / VPO decision (asked right after approval) ----------
       No dismiss button, no backdrop-click-to-close -- Coleby: "it must be
       a VPO or a BC". The only ways out of this popup are choosing BC,
       choosing VPO, or confirming the Reject panel with a reason (which
       is logged on the report, see confirmBcVpoReject() below). Cancel on
       either the BC or the VPO popup comes back here rather than fully
       dismissing, so the same rule holds all the way through. */

    function openBcVpoChoicePopup(report) {
        state.pendingBcVpoReport = report;
        hideBcVpoRejectPanel();
        document.getElementById("aaBcVpoChoiceOverlay").classList.remove("hidden");
        document.body.classList.add("popup-active");
    }

    function hideBcVpoChoicePopup() {
        document.getElementById("aaBcVpoChoiceOverlay").classList.add("hidden");
        document.body.classList.remove("popup-active");
    }

    function chooseBc() {
        const report = state.pendingBcVpoReport;
        hideBcVpoChoicePopup();
        openBcPopup(report);
    }

    function chooseVpo() {
        const report = state.pendingBcVpoReport;
        hideBcVpoChoicePopup();
        openVpoPopup(report);
    }

    /* ---------- "doesn't need a BC or VPO" -- requires a reason, logged
       onto the incident report as bc_vpo_decision = 'rejected'. ---------- */

    function showBcVpoRejectPanel() {
        document.getElementById("aaBcVpoRejectReasonInput").value = "";
        const messageEl = document.getElementById("aaBcVpoRejectMessage");
        if (messageEl) { messageEl.textContent = ""; messageEl.className = "auth-message"; }
        document.getElementById("aaBcVpoRejectPanel").classList.remove("hidden");
    }

    function hideBcVpoRejectPanel() {
        document.getElementById("aaBcVpoRejectPanel")?.classList.add("hidden");
    }

    async function confirmBcVpoReject() {
        const report = state.pendingBcVpoReport;
        if (!report) return;

        const reason = document.getElementById("aaBcVpoRejectReasonInput").value.trim();
        const messageEl = document.getElementById("aaBcVpoRejectMessage");
        if (!reason) { messageEl.textContent = "Please give a reason."; messageEl.className = "auth-message error"; return; }

        const btn = document.getElementById("aaBcVpoRejectConfirmBtn");
        if (btn) btn.disabled = true;

        try {
            const { error } = await window.supabaseClient
                .from(INCIDENT_REPORTS_TABLE)
                .update({ bc_vpo_decision: "rejected", bc_vpo_decision_reason: reason, bc_vpo_decision_at: new Date().toISOString() })
                .eq("id", report.id);
            if (error) throw error;

            hideBcVpoChoicePopup();
            state.pendingBcVpoReport = null;
            await refreshEverything();
        } catch (error) {
            console.error("Failed to record BC/VPO decision:", error);
            messageEl.textContent = error.message || "Something went wrong. Please try again.";
            messageEl.className = "auth-message error";
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    /* ---------- BC popup: Who to Charge / Who to CR Back ---------- */

    async function loadAllVendors() {
        try {
            const { data, error } = await window.supabaseClient
                .from("Companies")
                .select("id, Name")
                .order("Name", { ascending: true });
            if (error) throw error;
            state.allVendors = data || [];
        } catch (err) {
            console.warn("Couldn't load vendors for the BC popup:", err);
            state.allVendors = [];
        }
    }

    function bcVendorOptionsHtml() {
        return ['<option value="">Select a vendor…</option>']
            .concat(state.allVendors.map(v => `<option value="${v.id}">${aaEscapeHtml(v.Name || "Unnamed vendor")}</option>`))
            .join("");
    }

    /* ---------- BC/VPO template status + inline "replace template" upload
       -- lives in the BC/VPO popups themselves rather than a separate
       settings page, since this is the only place a project user/admin
       needs to touch it (see js/bc-vpo-docs.js for the resolution rules:
       project-specific template if one's been uploaded, else the company
       default). ---------- */

    const BC_VPO_LABEL = { bc: "Back Charge", vpo: "VPO" };

    async function refreshBcVpoTemplateStatus(kind, projectId) {
        const statusEl = document.getElementById(kind === "bc" ? "aaBcTemplateStatusText" : "aaVpoTemplateStatusText");
        if (!statusEl) return;
        const label = BC_VPO_LABEL[kind];
        statusEl.textContent = "Checking template…";
        try {
            const status = await window.BcVpoDocs.getTemplateStatus(kind, projectId);
            if (status.source === "project") {
                statusEl.textContent = `Using this project's ${label} template (${status.fileName}).`;
            } else if (status.source === "default") {
                statusEl.textContent = `Using the company default ${label} template (${status.fileName}).`;
            } else {
                // No project or company-default template uploaded yet -- falls
                // back to the built-in template shipped with the app itself
                // (see js/bc-vpo-docs.js's KIND.bundledPath), so this is just
                // informational, not a blocker. Uploading one now happens
                // from Form Settings on the Incident Report page, not here.
                statusEl.textContent = `Using the built-in ${label} template (${status.fileName}) — upload a project-specific one from Form Settings on the Incident Report page to replace it.`;
            }
        } catch (err) {
            console.warn(`Couldn't check the ${kind} template status:`, err);
            statusEl.textContent = "Couldn't check the template status.";
        }
    }

    async function openBcPopup(report) {
        state.pendingBcVpoReport = report;

        const messageEl = document.getElementById("aaBcMessage");
        if (messageEl) { messageEl.textContent = ""; messageEl.className = "auth-message"; }

        if (!state.allVendors.length) await loadAllVendors();
        const optionsHtml = bcVendorOptionsHtml();
        document.getElementById("aaBcVendorToCharge").innerHTML = optionsHtml;
        document.getElementById("aaBcVendorToCredit").innerHTML = optionsHtml;

        document.getElementById("aaBcOverlay").classList.remove("hidden");
        document.body.classList.add("popup-active");
        refreshBcVpoTemplateStatus("bc", report.project_id);
    }

    // "Back", not a real cancel -- returns to the choice popup rather than
    // dismissing outright, so the BC/VPO/Reject decision still has to be
    // made one way or another.
    function closeBcPopup() {
        document.getElementById("aaBcOverlay").classList.add("hidden");
        const report = state.pendingBcVpoReport;
        if (report) openBcVpoChoicePopup(report);
        else document.body.classList.remove("popup-active");
    }

    async function recordBcVpoDecision(reportId, decision) {
        try {
            await window.supabaseClient
                .from(INCIDENT_REPORTS_TABLE)
                .update({ bc_vpo_decision: decision, bc_vpo_decision_at: new Date().toISOString() })
                .eq("id", reportId);
        } catch (err) {
            // Non-fatal -- the BC/VPO record itself is what matters; this
            // is just the audit trail on the incident report.
            console.warn("Couldn't record bc_vpo_decision on the report:", err);
        }
    }

    // BC-<project_code>-### -- mirrors the IR-<project_code>-### scheme.
    // Throws (with a message meant to be shown to the user) if the project
    // has no project_code set, same guardrail as IR approval already has.
    async function bcNumberFor(projectId, project) {
        if (!project?.project_code) {
            throw new Error("This project has no Project Code set — open its Edit Project wizard (Job Name step) and set one before creating a BC.");
        }
        const { data: seq, error } = await window.supabaseClient.rpc("next_bc_number", { p_project_id: projectId });
        if (error) throw error;
        return `BC-${project.project_code}-${String(seq).padStart(3, "0")}`;
    }

    async function confirmBc() {
        const report = state.pendingBcVpoReport;
        if (!report) return;
        if (!incidentReportsCan("incident_reports.approve")) return;

        const chargeId = document.getElementById("aaBcVendorToCharge").value;
        const creditId = document.getElementById("aaBcVendorToCredit").value;
        const messageEl = document.getElementById("aaBcMessage");

        if (!chargeId) { messageEl.textContent = "Please select who to charge."; messageEl.className = "auth-message error"; return; }
        if (!creditId) { messageEl.textContent = "Please select who to CR back."; messageEl.className = "auth-message error"; return; }

        const chargeVendor = state.allVendors.find(v => String(v.id) === String(chargeId));
        const creditVendor = state.allVendors.find(v => String(v.id) === String(creditId));
        const project = projectFor(report.project_id);

        const btn = document.getElementById("aaBcConfirmBtn");
        if (btn) { btn.disabled = true; btn.textContent = "Creating…"; }

        try {
            const bcNumber = await bcNumberFor(report.project_id, project);

            const { data: bcRow, error } = await window.supabaseClient.from("back_charges").insert({
                incident_report_id: report.id,
                project_id: report.project_id,
                bc_number: bcNumber,
                vendor_to_charge_id: chargeVendor?.id || null,
                vendor_to_charge_name: chargeVendor?.Name || null,
                vendor_to_cr_back_id: creditVendor?.id || null,
                vendor_to_cr_back_name: creditVendor?.Name || null,
                project_name: project?.name || null,
                report_date: report.report_date || null,
                price: report.price ?? null,
                buildings: report.buildings || null,
                unit_numbers: report.unit_numbers || null,
                person_making_report: report.person_making_report || null,
                reason_for_report: report.reason_for_report || null,
                change_in_scope: report.change_in_scope || null,
                created_by_id: state.myStaffId,
                created_by_name: state.myName,
            }).select().single();
            if (error) throw error;

            await recordBcVpoDecision(report.id, "bc");

            // The BC record itself is already safely in the database at this
            // point -- a failure filling/filing the template from here on
            // shouldn't read as "the BC wasn't created". It was; only the
            // filing failed, and that's worth a distinct message.
            let filingNote;
            try {
                const filed = await window.BcVpoDocs.fillAndFile("bc", {
                    report,
                    project,
                    recordId: bcRow.id,
                    docNumber: bcNumber,
                    extraTags: {
                        VENDOR_TO_CHARGE: chargeVendor?.Name || "",
                        VENDOR_TO_CREDIT: creditVendor?.Name || "",
                    },
                    staffName: state.myName,
                    toPdf: finalDocxToPdf,
                });
                filingNote = ` It's been filed into Project Files as "${filed.fileName}".${filed.pdfFailed ? " (The PDF couldn't be made, so the Word file was filed instead.)" : ""}`;
            } catch (fileErr) {
                console.error(`${bcNumber} was created but couldn't be filled/filed:`, fileErr);
                filingNote = ` The BC record was saved, but filing it into Project Files failed: ${fileErr.message || "please try again."}`;
            }

            document.getElementById("aaBcOverlay").classList.add("hidden");
            document.body.classList.remove("popup-active");
            state.pendingBcVpoReport = null;
            alert(`${bcNumber} created.${filingNote}`);
            // Purchase orders (2026-12-06): move the money between the vendors' PO lines.
            if (window.POApply) window.POApply.bc(bcRow).catch(err => console.warn("Back charge not applied to a PO:", err));
            await refreshEverything();
        } catch (error) {
            console.error("Failed to create BC:", error);
            messageEl.textContent = error.message || "Something went wrong creating this BC. Please try again.";
            messageEl.className = "auth-message error";
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = "Create Back Charge"; }
        }
    }

    /* ---------- VPO popup: just the vendor -- everything else comes off the IR ---------- */

    async function openVpoPopup(report) {
        state.pendingBcVpoReport = report;

        const messageEl = document.getElementById("aaVpoMessage");
        if (messageEl) { messageEl.textContent = ""; messageEl.className = "auth-message"; }

        // Client / Vendor to adjust budget (2026-12-03).
        state.vpoParty = null;
        await Promise.all([loadClients(), loadProjectVendors(report.project_id)]);
        state.vpoPicker = createPicker(document.getElementById("aaVpoParty"), {
            labelledBy: "aaVpoPartyLabel",
            placeholder: "Search clients and vendors",
            options: () => vpoPartyOptions(report.project_id),
            groups: [["client", "Clients"], ["vendor", "Vendors on this project"]],
            allowCreate: true,
            onChange: (opt) => { state.vpoParty = opt; },
        });

        document.getElementById("aaVpoOverlay").classList.remove("hidden");
        document.body.classList.add("popup-active");
        refreshBcVpoTemplateStatus("vpo", report.project_id);
    }

    // "Back", not a real cancel -- same reasoning as closeBcPopup() above.
    function closeVpoPopup() {
        document.getElementById("aaVpoOverlay").classList.add("hidden");
        const report = state.pendingBcVpoReport;
        if (report) openBcVpoChoicePopup(report);
        else document.body.classList.remove("popup-active");
    }

    // VPO-<project_code>-<building>-<seq for that building>-<project total
    // AS OF THIS VPO's CREATION>. The last segment is a fixed snapshot,
    // confirmed with Coleby -- it counts up over time but never rewrites
    // an already-issued VPO's number.
    async function vpoNumberFor(projectId, project, buildingNumber) {
        if (!project?.project_code) {
            throw new Error("This project has no Project Code set — open its Edit Project wizard (Job Name step) and set one before creating a VPO.");
        }
        if (!buildingNumber) {
            throw new Error("This incident report has no building set, so a VPO can't be numbered from it.");
        }
        const { data, error } = await window.supabaseClient.rpc("next_vpo_numbering", { p_project_id: projectId, p_building_number: buildingNumber });
        if (error) throw error;
        const row = Array.isArray(data) ? data[0] : data;
        if (!row) throw new Error("Numbering failed — please try again.");
        return {
            vpoNumber: `VPO-${project.project_code}-${buildingNumber}-${row.building_seq}-${row.project_total}`,
            buildingSeq: row.building_seq,
            projectTotal: row.project_total,
        };
    }

    // Draws (2026-11-16): a filed VPO adds a line to the project's budget
    // (Accounting › Budget) so the contract and the next draw include it —
    // same idea as the CO1, CO2… lines in the AIA workbook. Only when the
    // project already has a budget; lines go in a "VPOs" group.
    async function addVpoToBudget(vpo) {
        const sb = window.supabaseClient;
        if (!vpo || vpo.price == null || !Number(vpo.price)) return;
        const { data: any, error: anyErr } = await sb.from("budget_lines").select("id, sort_order").eq("project_id", vpo.project_id).order("sort_order", { ascending: false }).limit(1);
        if (anyErr || !any || !any.length) return; // no budget on this project (or Draws not set up)
        let sectionId = null;
        const { data: sec } = await sb.from("budget_sections").select("id").eq("project_id", vpo.project_id).is("parent_id", null).eq("name", "VPOs").maybeSingle();
        if (sec) sectionId = sec.id;
        else {
            const { data: made } = await sb.from("budget_sections").insert({ project_id: vpo.project_id, name: "VPOs", cost_type: "hard", sort_order: 9999 }).select("id").single();
            if (made) sectionId = made.id; // no budget permission → the line lands under "Other"
        }
        const what = String(vpo.change_in_scope || vpo.reason_for_report || "").trim().replace(/\s+/g, " ").slice(0, 80);
        const { data: line, error } = await sb.from("budget_lines").insert({
            project_id: vpo.project_id,
            section_id: sectionId,
            description: `${vpo.vpo_number || "VPO"}${what ? " – " + what : ""}`,
            total_budget: Number(vpo.price),
            equity_budget: 0,
            retainage_pct: 5,
            sort_order: (any[0].sort_order || 0) + 1,
            source: "vpo",
            vpo_id: vpo.id,
            created_by: state.myStaffId || null,
            created_by_name: state.myName || null
        }).select("id").single();
        if (error) throw error;
        await sb.from("vpos").update({ budget_line_id: line.id }).eq("id", vpo.id);
    }

    async function confirmVpo() {
        const report = state.pendingBcVpoReport;
        if (!report) return;
        if (!incidentReportsCan("incident_reports.approve")) return;

        const party = state.vpoParty;
        const messageEl = document.getElementById("aaVpoMessage");

        if (!party) { messageEl.textContent = "Pick the client or vendor the budget is adjusted for."; messageEl.className = "auth-message error"; return; }

        const project = projectFor(report.project_id);

        const btn = document.getElementById("aaVpoConfirmBtn");
        if (btn) { btn.disabled = true; btn.textContent = "Creating…"; }

        try {
            const { vpoNumber, buildingSeq, projectTotal } = await vpoNumberFor(report.project_id, project, report.buildings);

            const { data: vpoRow, error } = await window.supabaseClient.from("vpos").insert({
                incident_report_id: report.id,
                project_id: report.project_id,
                vpo_number: vpoNumber,
                building_number: report.buildings || null,
                building_seq: buildingSeq,
                project_total_at_creation: projectTotal,
                // A client keeps vendor_id empty; vendor_name holds the
                // name either way so older screens still show who it's for.
                vendor_id: party.type === "vendor" ? party.id : null,
                vendor_name: party.name,
                budget_party_type: party.type,
                client_id: party.type === "client" ? party.id : null,
                project_name: project?.name || null,
                report_date: report.report_date || null,
                unit_numbers: report.unit_numbers || null,
                person_making_report: report.person_making_report || null,
                reason_for_report: report.reason_for_report || null,
                change_in_scope: report.change_in_scope || null,
                price: report.price ?? null,
                created_by_id: state.myStaffId,
                created_by_name: state.myName,
            }).select().single();
            if (error) throw error;

            await addVpoToBudget(vpoRow).catch(err => console.warn("VPO saved, but adding it to the project budget failed:", err));

            await recordBcVpoDecision(report.id, "vpo");

            // Same "record is safe even if filing fails" handling as confirmBc().
            let filingNote;
            try {
                const filed = await window.BcVpoDocs.fillAndFile("vpo", {
                    report,
                    project,
                    recordId: vpoRow.id,
                    docNumber: vpoNumber,
                    extraTags: {
                        VENDOR: party.name || "",
                    },
                    staffName: state.myName,
                    toPdf: finalDocxToPdf,
                });
                filingNote = ` It's been filed into Project Files as "${filed.fileName}".${filed.pdfFailed ? " (The PDF couldn't be made, so the Word file was filed instead.)" : ""}`;
            } catch (fileErr) {
                console.error(`${vpoNumber} was created but couldn't be filled/filed:`, fileErr);
                filingNote = ` The VPO record was saved, but filing it into Project Files failed: ${fileErr.message || "please try again."}`;
            }

            document.getElementById("aaVpoOverlay").classList.add("hidden");
            document.body.classList.remove("popup-active");
            state.pendingBcVpoReport = null;
            alert(`${vpoNumber} created.${filingNote}`);
            // Purchase orders (2026-12-06): adjust the vendor's PO line by this VPO.
            if (window.POApply) window.POApply.vpo(vpoRow).catch(err => console.warn("VPO not applied to a PO:", err));
            await refreshEverything();
        } catch (error) {
            console.error("Failed to create VPO:", error);
            messageEl.textContent = /budget_party_type|client_id/.test(error.message || "")
                ? "Clients on VPOs aren't set up yet. Ask IT to run sql/supabase-vpo-clients.sql."
                : (error.message || "Something went wrong creating this VPO. Please try again.");
            messageEl.className = "auth-message error";
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = "Create VPO"; }
        }
    }

    async function retryFileReport(reportId, btnEl) {
        if (!incidentReportsCan("incident_reports.retry_filing")) return;
        if (btnEl) { btnEl.disabled = true; btnEl.textContent = "Retrying…"; }
        try {
            const { data: report, error } = await window.supabaseClient.from(INCIDENT_REPORTS_TABLE).select("*").eq("id", reportId).single();
            if (error) throw error;
            await fileApprovedReport(report, btnEl);
            await refreshEverything();
        } catch (error) {
            console.error("Failed to retry filing:", error);
            alert(error.message || "Filing still didn't go through. Please try again in a moment.");
            if (btnEl) { btnEl.disabled = false; btnEl.textContent = "Retry filing"; }
        }
    }

    /* ---------- refresh everything ---------- */

    async function refreshEverything() {
        await loadAndRenderViewedSections();
    }

    /* ---------- init ---------- */

    function wirePopups() {
        document.getElementById("aaCancelRejectBtn")?.addEventListener("click", closeRejectPopup);
        document.getElementById("aaConfirmRejectBtn")?.addEventListener("click", confirmReject);
        document.getElementById("aaCancelDateBtn")?.addEventListener("click", closeDatePopup);
        document.getElementById("aaMockCloseBtn")?.addEventListener("click", closeMockup);
        document.getElementById("aaMockDownloadBtn")?.addEventListener("click", downloadMockup);
        document.getElementById("aaMockPdfBtn")?.addEventListener("click", downloadMockupPdf);
        document.getElementById("aaMergeOpenBtn")?.addEventListener("click", openMergePopup);
        document.getElementById("aaMergeCloseBtn")?.addEventListener("click", closeMergePopup);
        document.getElementById("aaMergeCloseX")?.addEventListener("click", closeMergePopup);
        document.getElementById("aaMergeGoBtn")?.addEventListener("click", runMerge);
        document.getElementById("aaMergeAll")?.addEventListener("change", (e) => {
            if (!state.merge) return;
            document.querySelectorAll("#aaMergeList input[type=checkbox]").forEach(cb => {
                cb.checked = e.target.checked;
                e.target.checked ? state.merge.selected.add(cb.value) : state.merge.selected.delete(cb.value);
            });
            updateMergeCount();
        });
        document.getElementById("aaMockCloseX")?.addEventListener("click", closeMockup);
        document.getElementById("aaMockOverlay")?.addEventListener("click", (e) => { if (e.target.id === "aaMockOverlay") closeMockup(); });
        document.getElementById("aaConfirmDateBtn")?.addEventListener("click", confirmDateChange);
        document.getElementById("aaFormsShowAllBtn")?.addEventListener("click", openFormsPopup);
        document.getElementById("aaFormsCloseBtn")?.addEventListener("click", closeFormsPopup);
        document.getElementById("aaFormsOverlay")?.addEventListener("click", (event) => {
            if (event.target.id === "aaFormsOverlay") closeFormsPopup();
        });

        document.getElementById("aaBcChoiceBtn")?.addEventListener("click", chooseBc);
        document.getElementById("aaVpoChoiceBtn")?.addEventListener("click", chooseVpo);
        // No close button and no backdrop-dismiss wired here on purpose --
        // see the comment on openBcVpoChoicePopup() above.
        document.getElementById("aaBcVpoRejectToggleBtn")?.addEventListener("click", showBcVpoRejectPanel);
        document.getElementById("aaBcVpoRejectCancelBtn")?.addEventListener("click", hideBcVpoRejectPanel);
        document.getElementById("aaBcVpoRejectConfirmBtn")?.addEventListener("click", confirmBcVpoReject);

        document.getElementById("aaBcCancelBtn")?.addEventListener("click", closeBcPopup);
        document.getElementById("aaBcConfirmBtn")?.addEventListener("click", confirmBc);
        document.getElementById("aaBcOverlay")?.addEventListener("click", (event) => {
            if (event.target.id === "aaBcOverlay") closeBcPopup();
        });

        document.getElementById("aaVpoCancelBtn")?.addEventListener("click", closeVpoPopup);
        document.getElementById("aaVpoConfirmBtn")?.addEventListener("click", confirmVpo);
        document.getElementById("aaVpoOverlay")?.addEventListener("click", (event) => {
            if (event.target.id === "aaVpoOverlay") closeVpoPopup();
        });
    }

    async function initAccountActivity(attempts) {
        attempts = attempts || 0;
        const profile = getAaProfile();
        const clientReady = !!window.supabaseClient;

        if ((!clientReady || !profile) && attempts < 25) {
            setTimeout(() => initAccountActivity(attempts + 1), 200);
            return;
        }
        if (!clientReady) return;

        state.myStaffId = profile?.id || profile?.uid || null;
        state.myName = (profile && (profile.full_name || profile.username)) || "Staff";
        state.viewedStaffId = state.myStaffId;
        if (window.Permissions) {
            try { await window.Permissions.initPermissions(); } catch { /* incidentReportsCan() fails open regardless */ }
        }
        state.isAdmin = incidentReportsCan("incident_reports.view_all_activity");

        await Promise.all([loadAllStaff(), loadAllProjects()]);
        populateStaffPicker();
        wirePopups();
        await refreshEverything();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => initAccountActivity());
    } else {
        initAccountActivity();
    }
})();
