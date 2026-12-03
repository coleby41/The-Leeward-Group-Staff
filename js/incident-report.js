/* ===========================================================
   INCIDENT REPORT — submission form (pages/incident-report.html)

   Submitting is open to any signed-in staff member for now (per Coleby:
   "right now just anyone, we'll work on this later" — narrowing this to a
   workgroup is a follow-up, not something this file needs to guess at).

   The approver is set PER PROJECT (2026-10-07, reversed from the original
   single company-wide setting) via the "Form Settings" button above the
   form's project picker — its Approval Settings tab reads/writes that
   project's own row in incident_report_settings (now keyed by project_id,
   see sql/supabase-form-settings-per-project.sql). Every report submitted
   for a project is routed automatically to whoever is set for THAT
   project (stamped by the set_incident_report_defaults() trigger — see
   sql/supabase-incident-reports-setup.sql/supabase-form-settings-per-project.sql
   — not by this file); if nobody has set one yet for the selected
   project, submission is blocked with a clear message. Form Settings'
   other tab, Word Template Settings, is the per-project BC/VPO Word
   template upload (moved here from an inline control that used to live on
   the BC/VPO popups in js/account-activity.js) — see js/bc-vpo-docs.js.

   On submit: inserts a row into incident_reports (already
   `pending_approval`, already assigned, by the time it comes back),
   uploads any attached PDFs/photos to the private
   incident-report-attachments bucket, and notifies the assigned approver
   that a new report is waiting on them — see js/account-activity.js for
   everything that happens after that (approving/rejecting, the final
   merged PDF + filing).
=========================================================== */

(function () {
    "use strict";

    const INCIDENT_REPORTS_TABLE = "incident_reports";
    const SETTINGS_TABLE = "incident_report_settings";
    const ATTACHMENTS_BUCKET = "incident-report-attachments";
    const MAX_ATTACHMENT_MB = 15;

    let allProjects = [];
    let allStaff = [];
    // [{ id, file, name, kind }] for a new file picked this session, or
    // [{ id, existing: true, path, name, kind }] for one already on the
    // report being edited (see loadReportForEdit()) — rendered/removed the
    // same way either way; only ones missing `existing` get uploaded.
    let pendingAttachments = [];
    let currentDraftId = null;          // set while working on a saved draft (Save for later, 2026-12-03)
    const DRAFTS_TABLE = "incident_report_drafts";
    let attachmentIdSeq = 0;
    let currentApproverSetting = null; // { default_approver_id, default_approver_name } for whichever project is picked on the FORM itself (irProjectSelect) -- drives the no-approver banner/submit gate
    let fsApproverSetting = null; // same shape, but for whichever project is picked INSIDE the Form Settings popup (irFsProjectSelect) -- independent of the form's own project picker, see 2026-10-07 "see all project settings" fix

    function incidentReportsCan(permissionKey) {
        return window.Permissions ? window.Permissions.hasPermission(permissionKey) : true;
    }

    function canManageApprovalSettings() {
        return incidentReportsCan("incident_reports.set_default_approver");
    }

    function canManageTemplateSettings() {
        return incidentReportsCan("incident_reports.manage_template_settings");
    }

    // Set once loadReportForEdit() finds a valid rejected report to edit —
    // switches handleSubmit() from inserting a new report to updating this
    // one in place and resubmitting it (see pages/account-activity.html's
    // "Edit & Resubmit" button, which links here with ?edit=<id>).
    let editingReportId = null;
    let editingAssignedApproverId = null;

    function irEscapeHtml(str) {
        const d = document.createElement("div");
        d.textContent = str ?? "";
        return d.innerHTML;
    }

    /* ---------- rich text editors (Reason for Report / Change In Scope) ----------

       A small execCommand-based rich text editor (no external library) —
       each ".ir-richtext" wrapper in pages/incident-report.html holds a
       toolbar (Bold/Italic/Underline, a Paragraph/H1/H2/H3 style select,
       lists, quote, link, undo/redo) over a contenteditable ".ir-richtext-body"
       div. Both "Reason for Report" and "Change In Scope" use this same
       markup/wiring — see initAllRichTextEditors() below. */

    function irUpdateRichTextEmptyState(body) {
        const isEmpty = !body.textContent.trim() && !body.querySelector("img");
        body.classList.toggle("ir-richtext-body--empty", isEmpty);
    }

    function irUpdateRichTextToolbarState(toolbar) {
        toolbar.querySelectorAll(".ir-rt-btn[data-cmd]").forEach(btn => {
            const cmd = btn.dataset.cmd;
            if (cmd === "bold" || cmd === "italic" || cmd === "underline" ||
                cmd === "insertUnorderedList" || cmd === "insertOrderedList") {
                let active = false;
                try { active = document.queryCommandState(cmd); } catch { /* unsupported in this browser */ }
                btn.classList.toggle("is-active", active);
            }
        });
        const blockSelect = toolbar.querySelector(".ir-rt-block");
        if (blockSelect) {
            let blockTag = "p";
            try { blockTag = (document.queryCommandValue("formatBlock") || "p").toLowerCase(); } catch { /* unsupported */ }
            blockSelect.value = ["p", "h1", "h2", "h3"].includes(blockTag) ? blockTag : "p";
        }
    }

    function initRichTextEditor(wrapperEl) {
        const toolbar = wrapperEl.querySelector(".ir-richtext-toolbar");
        const body = wrapperEl.querySelector(".ir-richtext-body");
        if (!toolbar || !body) return;

        // Keep the click from stealing focus/selection out of the body
        // before execCommand runs against it.
        toolbar.addEventListener("mousedown", (event) => {
            if (event.target.closest(".ir-rt-btn")) event.preventDefault();
        });

        toolbar.addEventListener("click", (event) => {
            const btn = event.target.closest(".ir-rt-btn");
            if (!btn) return;
            const cmd = btn.dataset.cmd;
            body.focus();
            if (cmd === "createLink") {
                const url = window.prompt("Link URL:", "https://");
                if (!url) return;
                document.execCommand("createLink", false, url);
            } else {
                document.execCommand(cmd, false, btn.dataset.value || null);
            }
            irUpdateRichTextEmptyState(body);
            irUpdateRichTextToolbarState(toolbar);
        });

        const blockSelect = toolbar.querySelector(".ir-rt-block");
        if (blockSelect) {
            blockSelect.addEventListener("mousedown", (event) => event.stopPropagation());
            blockSelect.addEventListener("change", () => {
                body.focus();
                document.execCommand("formatBlock", false, blockSelect.value);
                irUpdateRichTextToolbarState(toolbar);
            });
        }

        body.addEventListener("input", () => irUpdateRichTextEmptyState(body));
        body.addEventListener("keyup", () => irUpdateRichTextToolbarState(toolbar));
        body.addEventListener("mouseup", () => irUpdateRichTextToolbarState(toolbar));
        body.addEventListener("focus", () => irUpdateRichTextToolbarState(toolbar));

        irUpdateRichTextEmptyState(body);
    }

    function initAllRichTextEditors() {
        if (typeof document.execCommand === "function") {
            // Makes execCommand output semantic tags (<b>/<i>/<u>) instead of
            // inline style="" attributes, so the saved HTML is clean and the
            // PDF converter (js/incident-report-pdf.js) has simple tags to
            // read back.
            try { document.execCommand("styleWithCSS", false, false); } catch { /* unsupported */ }
            try { document.execCommand("defaultParagraphSeparator", false, "p"); } catch { /* unsupported */ }
        }
        document.querySelectorAll(".ir-richtext").forEach(initRichTextEditor);
    }

    function irRichTextGetHtml(bodyId) {
        const el = document.getElementById(bodyId);
        return el ? el.innerHTML.trim() : "";
    }

    function irRichTextGetPlainText(bodyId) {
        const el = document.getElementById(bodyId);
        return el ? (el.textContent || "").trim() : "";
    }

    // loadReportForEdit() uses this to pre-fill a saved value. Rows saved
    // before this editor existed hold plain text with no markup at all --
    // detected by the absence of "<" -- so those get wrapped in an escaped
    // paragraph instead of being dumped in as literal (and broken) HTML.
    function irRichTextSetHtml(bodyId, value) {
        const el = document.getElementById(bodyId);
        if (!el) return;
        const raw = value || "";
        el.innerHTML = !raw ? "" : (raw.includes("<") ? raw : `<p>${irEscapeHtml(raw)}</p>`);
        irUpdateRichTextEmptyState(el);
    }

    // form.reset() doesn't touch contenteditable divs -- called explicitly
    // after a successful new-report submit alongside the form reset.
    function irRichTextClear(bodyId) {
        const el = document.getElementById(bodyId);
        if (!el) return;
        el.innerHTML = "";
        irUpdateRichTextEmptyState(el);
    }

    function getIrStaffProfile() {
        return window.currentSupabaseProfile
            || (() => { try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch { return null; } })();
    }
    function getIrStaffId() {
        const profile = getIrStaffProfile();
        return profile?.id || profile?.uid || null;
    }
    function getIrStaffName() {
        const profile = getIrStaffProfile();
        return (profile && (profile.full_name || profile.username)) || "Staff";
    }

    /* ---------- date ---------- */

    function todayDateParts() {
        const now = new Date();
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, "0");
        const d = String(now.getDate()).padStart(2, "0");
        return { iso: `${y}-${m}-${d}`, display: `${m}/${d}/${y}` };
    }

    // The date starts on today and can be changed (2026-12-03). No future dates.
    function renderTodayDate() {
        const input = document.getElementById("irDateInput");
        if (!input) return;
        const today = todayDateParts().iso;
        input.max = today;
        input.value = today;
    }

    function reportDateValue() {
        const v = document.getElementById("irDateInput")?.value || "";
        const today = todayDateParts().iso;
        return /^\d{4}-\d{2}-\d{2}$/.test(v) && v <= today ? v : today;
    }

    function setReportDate(iso) {
        const input = document.getElementById("irDateInput");
        if (input && /^\d{4}-\d{2}-\d{2}$/.test(iso || "")) input.value = iso;
    }

    function initDatePicker() {
        const row = document.querySelector(".ir-date-row--pick");
        const input = document.getElementById("irDateInput");
        if (!row || !input) return;
        // Tapping anywhere on the box opens the calendar where the browser allows it.
        row.addEventListener("click", (e) => {
            if (e.target === input) return;
            try { input.showPicker(); } catch (_) { input.focus(); }
        });
        input.addEventListener("change", () => { if (!input.value || input.value > input.max) input.value = input.max; });
    }

    /* ---------- projects dropdown ---------- */

    async function loadIrProjects() {
        const select = document.getElementById("irProjectSelect");
        if (!select || !window.supabaseClient) return;

        const { data, error } = await window.supabaseClient
            .from("projects")
            .select("id, name, project_code, is_active")
            .order("name", { ascending: true });

        if (error) {
            console.error("Failed to load projects:", error);
            return;
        }

        allProjects = (data || []).filter(p => p.is_active !== false);

        select.innerHTML = `<option value="">Select a project…</option>` +
            allProjects.map(p => `<option value="${irEscapeHtml(p.id)}">${irEscapeHtml(p.name || "Untitled project")}</option>`).join("");
    }

    /* ---------- currency input ---------- */

    function formatCurrencyDisplay(numberValue) {
        if (Number.isNaN(numberValue)) return "";
        return numberValue.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function parseCurrencyInput(raw) {
        const cleaned = String(raw || "").replace(/[^0-9.]/g, "");
        if (!cleaned) return null;
        const num = Number(cleaned);
        return Number.isNaN(num) ? null : num;
    }

    // Building and Unit Number were widened to "list each one" in the
    // original build, then tightened back to a single identifier so
    // BC/VPO numbering has one unambiguous value to key off of. This is a
    // best-effort heuristic (commas, "&", " and ", or the word "multiple")
    // rather than a hard parser — good enough to catch the obvious cases
    // without being clever about it.
    function looksLikeMultipleValues(text) {
        return /[,;/]|\band\b|&|\bmultiple\b/i.test(text);
    }

    function initCurrencyInput() {
        const input = document.getElementById("irPriceInput");
        if (!input) return;

        input.addEventListener("focus", () => {
            const num = parseCurrencyInput(input.value);
            input.value = num === null ? "" : String(num);
        });

        input.addEventListener("blur", () => {
            const num = parseCurrencyInput(input.value);
            input.value = num === null ? "" : formatCurrencyDisplay(num);
        });
    }

    /* ---------- attachments ---------- */

    function guessKind(file) {
        if (file.type === "application/pdf") return "pdf";
        if (file.type.startsWith("image/")) return "image";
        return "pdf";
    }

    function renderAttachmentsList() {
        const list = document.getElementById("irAttachmentsList");
        if (!list) return;
        list.innerHTML = "";

        // Attachments flagged hidden (via the "Hide from card" toggle on
        // Account Activity's See more popup — see toggleAttachmentHidden()
        // in js/account-activity.js) stay out of this list too, so
        // resubmitting a report doesn't put the file back in front of you
        // just because it's off the card. They're still kept internally in
        // pendingAttachments and carried through on resubmit (see
        // handleSubmit()'s existingKept) — "don't display it," not delete.
        pendingAttachments.filter(att => !att.hidden).forEach(att => {
            const row = document.createElement("div");
            row.className = "ir-attachment-row";
            row.innerHTML = `
                <span class="ir-attachment-icon ir-attachment-icon--${att.kind}" aria-hidden="true"></span>
                <span class="ir-attachment-name">${irEscapeHtml(att.name)}</span>
                <button type="button" class="form-field-remove-btn" data-id="${att.id}" aria-label="Remove ${irEscapeHtml(att.name)}">✕</button>
            `;
            row.querySelector("button").addEventListener("click", () => {
                pendingAttachments = pendingAttachments.filter(a => a.id !== att.id);
                renderAttachmentsList();
            });
            list.appendChild(row);
        });
    }

    function initAttachmentPicker() {
        const input = document.getElementById("irAttachmentsInput");
        if (!input) return;

        input.addEventListener("change", () => {
            const messageEl = document.getElementById("irFormMessage");
            Array.from(input.files || []).forEach(file => {
                if (file.size > MAX_ATTACHMENT_MB * 1024 * 1024) {
                    if (messageEl) { messageEl.textContent = `"${file.name}" is larger than ${MAX_ATTACHMENT_MB}MB and wasn't added.`; messageEl.className = "auth-message error"; }
                    return;
                }
                pendingAttachments.push({ id: `att-${++attachmentIdSeq}`, file, name: file.name, kind: guessKind(file) });
            });
            input.value = "";
            renderAttachmentsList();
        });
    }

    /* ---------- default approver setting (Super Admin / IT only) ---------- */

    async function loadIrStaff() {
        const { data, error } = await window.supabaseClient
            .from("staff_users")
            .select("id, full_name, workgroup, active")
            .order("full_name", { ascending: true });
        if (error) { console.warn("Couldn't load staff:", error); return; }
        allStaff = data || [];
    }

    async function loadApproverSetting(projectId) {
        if (!projectId) { currentApproverSetting = null; return; }
        const { data, error } = await window.supabaseClient
            .from(SETTINGS_TABLE)
            .select("default_approver_id, default_approver_name")
            .eq("project_id", projectId)
            .maybeSingle();
        if (error) { console.warn("Couldn't load approver setting:", error); return; }
        currentApproverSetting = data || null;
    }

    function updateApproverUi() {
        const banner = document.getElementById("irNoApproverBanner");
        const submitBtn = document.getElementById("irSubmitBtn");
        const projectId = document.getElementById("irProjectSelect")?.value;
        const hasApprover = !!(currentApproverSetting && currentApproverSetting.default_approver_id);

        // Only nag about a missing approver once a project's actually
        // picked -- on a blank/new form there's nothing to be missing yet.
        if (banner) banner.classList.toggle("hidden", !projectId || hasApprover);
        if (submitBtn) submitBtn.disabled = !hasApprover || !incidentReportsCan("incident_reports.submit");
    }

    /* ---------- Form Settings popup: project picker ---------- */
    //
    // The popup picks its OWN project independently of the form's own
    // irProjectSelect above -- per Coleby: "I should be able to see all the
    // project settings regarding the form in that popup, I should not
    // [have to] select it on the form." Opening Form Settings with a
    // project already chosen on the form just starts the popup on that
    // same project as a convenience; changing the popup's own picker never
    // writes back to the form, and vice versa.

    function populateFsProjectSelect() {
        const select = document.getElementById("irFsProjectSelect");
        if (!select) return;
        const previous = select.value;
        select.innerHTML = `<option value="">Select a project…</option>` +
            allProjects.map(p => `<option value="${irEscapeHtml(p.id)}">${irEscapeHtml(p.name || "Untitled project")}</option>`).join("");
        // Keep whatever was already chosen inside the popup across reopens;
        // only default to the form's own project the very first time (when
        // the popup has never had a selection of its own yet).
        const formProjectId = document.getElementById("irProjectSelect")?.value || "";
        select.value = previous || formProjectId || "";
    }

    async function loadFsApproverSetting(projectId) {
        if (!projectId) { fsApproverSetting = null; return; }
        const { data, error } = await window.supabaseClient
            .from(SETTINGS_TABLE)
            .select("default_approver_id, default_approver_name")
            .eq("project_id", projectId)
            .maybeSingle();
        if (error) { console.warn("Couldn't load approver setting:", error); return; }
        fsApproverSetting = data || null;
    }

    async function refreshFormSettingsForSelectedProject() {
        const projectId = document.getElementById("irFsProjectSelect")?.value || null;
        await loadFsApproverSetting(projectId);
        updateFormSettingsApprovalTab();
        updateFormSettingsTemplateTab();
    }

    /* ---------- Form Settings popup: Approval Settings tab ---------- */

    function updateFormSettingsApprovalTab() {
        const lockedEl = document.getElementById("irFsApprovalLocked");
        const noProjectEl = document.getElementById("irFsApprovalNoProject");
        const formEl = document.getElementById("irFsApprovalForm");
        const allowed = canManageApprovalSettings();
        const projectId = document.getElementById("irFsProjectSelect")?.value;

        if (lockedEl) lockedEl.classList.toggle("hidden", allowed);
        if (!allowed) { noProjectEl?.classList.add("hidden"); formEl?.classList.add("hidden"); return; }

        if (noProjectEl) noProjectEl.classList.toggle("hidden", !!projectId);
        if (formEl) formEl.classList.toggle("hidden", !projectId);
        if (!projectId) return;

        const select = document.getElementById("irFsApproverSelect");
        if (!select) return;
        const active = allStaff.filter(s => s.active !== false);
        select.innerHTML = active.map(s => `<option value="${irEscapeHtml(s.id)}">${irEscapeHtml(s.full_name || "Staff")}</option>`).join("");
        if (fsApproverSetting && fsApproverSetting.default_approver_id) {
            select.value = fsApproverSetting.default_approver_id;
        }
    }

    async function saveFormSettingsApprover() {
        const select = document.getElementById("irFsApproverSelect");
        const messageEl = document.getElementById("irFsApproverMessage");
        const saveBtn = document.getElementById("irFsSaveApproverBtn");
        const projectId = document.getElementById("irFsProjectSelect")?.value;

        if (!canManageApprovalSettings()) {
            if (messageEl) { messageEl.textContent = "You don't have permission to do this."; messageEl.className = "auth-message error"; }
            return;
        }
        const approverId = select?.value;
        if (!approverId || !projectId) return;

        if (saveBtn) saveBtn.disabled = true;
        if (messageEl) { messageEl.textContent = "Saving…"; messageEl.className = "auth-message"; }

        try {
            // upsert, not update -- a project can land in this popup before
            // it has an incident_report_settings row of its own yet (see
            // sql/supabase-fix-form-settings-missing-row.sql). A plain
            // .update() against a project_id with no row matches zero rows
            // (RLS filters zero rows the same way a genuinely missing row
            // does), and the follow-on .select().single() then throws a 406
            // instead of actually saving anything -- that was this error.
            // default_approver_name is resolved client-side and sent along
            // too rather than relying only on the update-stamp trigger,
            // since that trigger doesn't fire on the insert half of an
            // upsert.
            const approverName = allStaff.find(s => String(s.id) === String(approverId))?.full_name || null;
            const { data, error } = await window.supabaseClient
                .from(SETTINGS_TABLE)
                .upsert({ project_id: projectId, default_approver_id: approverId, default_approver_name: approverName }, { onConflict: "project_id" })
                .select("default_approver_id, default_approver_name")
                .single();
            if (error) throw error;

            fsApproverSetting = data;
            updateFormSettingsApprovalTab();
            // If the project being edited here is also the one currently
            // selected on the form itself, keep that in sync too so its
            // banner/submit button reflect the change immediately rather
            // than only catching up on the next project-picker change.
            if (projectId === document.getElementById("irProjectSelect")?.value) {
                currentApproverSetting = data;
                updateApproverUi();
            }
            if (messageEl) { messageEl.textContent = "Saved."; messageEl.className = "auth-message success"; }
        } catch (error) {
            console.error("Failed to save default approver:", error);
            // 42501 = Postgres "insufficient_privilege" -- RLS blocked this
            // because the signed-in user isn't IT/Super Admin at the
            // database level, not a bug. Everything else is a genuine
            // unexpected failure.
            const deniedByDb = error?.code === "42501";
            if (messageEl) {
                messageEl.textContent = deniedByDb
                    ? "You don't have permission to do this."
                    : "Something went wrong saving this. Please try again.";
                messageEl.className = "auth-message error";
            }
        } finally {
            if (saveBtn) saveBtn.disabled = false;
        }
    }

    /* ---------- Form Settings popup: Word Template Settings tab ---------- */

    const BC_VPO_LABEL = { bc: "Back Charge", vpo: "VPO" };

    async function refreshFormSettingsTemplateStatus(kind, projectId) {
        const statusEl = document.getElementById(kind === "bc" ? "irFsBcTemplateStatusText" : "irFsVpoTemplateStatusText");
        if (!statusEl || !projectId) return;
        const label = BC_VPO_LABEL[kind];
        statusEl.textContent = "Checking template…";
        try {
            const status = await window.BcVpoDocs.getTemplateStatus(kind, projectId);
            if (status.source === "project") {
                statusEl.textContent = `Using this project's ${label} template (${status.fileName}).`;
            } else if (status.source === "default") {
                statusEl.textContent = `Using the company default ${label} template (${status.fileName}) — upload one below to use a project-specific one instead.`;
            } else {
                statusEl.textContent = `Using the built-in ${label} template (${status.fileName}) — upload one below to replace it for this project.`;
            }
        } catch (err) {
            console.warn(`Couldn't check the ${kind} template status:`, err);
            statusEl.textContent = "Couldn't check the template status.";
        }
    }

    async function handleFormSettingsTemplateUpload(kind, inputEl) {
        const file = inputEl.files && inputEl.files[0];
        inputEl.value = "";
        if (!file) return;
        const projectId = document.getElementById("irFsProjectSelect")?.value;
        if (!projectId) return;

        const statusEl = document.getElementById(kind === "bc" ? "irFsBcTemplateStatusText" : "irFsVpoTemplateStatusText");
        if (statusEl) statusEl.textContent = "Uploading…";
        try {
            const profile = getIrStaffProfile();
            const staffId = profile?.id || null;
            const staffName = profile?.full_name || profile?.username || "Staff";
            await window.BcVpoDocs.uploadTemplate(kind, projectId, file, staffId, staffName);
            try {
                await window.BcVpoDocs.fileTemplateCopyIntoProjectFiles(kind, projectId, file, staffName);
            } catch (fileErr) {
                // Non-fatal -- the real template upload above already
                // succeeded and is what BC/VPO creation actually uses; this
                // copy into Project Files is just for visibility.
                console.warn(`Uploaded the ${kind} template, but couldn't also file a copy into Project Files:`, fileErr);
            }
            await refreshFormSettingsTemplateStatus(kind, projectId);
        } catch (err) {
            console.error(`Failed to upload the ${kind} template:`, err);
            if (statusEl) statusEl.textContent = err.message || "Upload failed — please try again.";
        }
    }

    function updateFormSettingsTemplateTab() {
        const lockedEl = document.getElementById("irFsTemplateLocked");
        const noProjectEl = document.getElementById("irFsTemplateNoProject");
        const bodyEl = document.getElementById("irFsTemplateBody");
        const allowed = canManageTemplateSettings();
        const projectId = document.getElementById("irFsProjectSelect")?.value;

        if (lockedEl) lockedEl.classList.toggle("hidden", allowed);
        if (!allowed) { noProjectEl?.classList.add("hidden"); bodyEl?.classList.add("hidden"); return; }

        if (noProjectEl) noProjectEl.classList.toggle("hidden", !!projectId);
        if (bodyEl) bodyEl.classList.toggle("hidden", !projectId);
        if (!projectId) return;

        refreshFormSettingsTemplateStatus("bc", projectId);
        refreshFormSettingsTemplateStatus("vpo", projectId);
    }

    /* ---------- Form Settings popup: shell (button, tabs, open/close) ---------- */

    function updateFormSettingsButtonVisibility() {
        const btn = document.getElementById("irFormSettingsBtn");
        if (btn) btn.classList.toggle("hidden", !canManageApprovalSettings() && !canManageTemplateSettings());
    }

    function switchFormSettingsTab(tab) {
        // Reuses the existing .dash-tab/.active tab-bar look (same classes
        // as the Project Details/All Contacts tabs on Accounts) rather than
        // introducing a new tab component just for this popup.
        document.getElementById("irFsApprovalTabBtn")?.classList.toggle("active", tab === "approval");
        document.getElementById("irFsTemplateTabBtn")?.classList.toggle("active", tab === "template");
        document.getElementById("irFsApprovalPane")?.classList.toggle("hidden", tab !== "approval");
        document.getElementById("irFsTemplatePane")?.classList.toggle("hidden", tab !== "template");
    }

    function openFormSettingsPopup() {
        const messageEl = document.getElementById("irFsApproverMessage");
        if (messageEl) { messageEl.textContent = ""; messageEl.className = "auth-message"; }

        populateFsProjectSelect();
        switchFormSettingsTab(canManageApprovalSettings() ? "approval" : "template");
        refreshFormSettingsForSelectedProject();

        document.getElementById("irFormSettingsOverlay")?.classList.remove("hidden");
        document.body.classList.add("popup-active");
    }

    function closeFormSettingsPopup() {
        document.getElementById("irFormSettingsOverlay")?.classList.add("hidden");
        document.body.classList.remove("popup-active");
    }

    function initFormSettingsUi() {
        document.getElementById("irFormSettingsBtn")?.addEventListener("click", openFormSettingsPopup);
        document.getElementById("irFsCloseBtn")?.addEventListener("click", closeFormSettingsPopup);
        document.getElementById("irFormSettingsOverlay")?.addEventListener("click", (event) => {
            if (event.target.id === "irFormSettingsOverlay") closeFormSettingsPopup();
        });
        document.getElementById("irFsProjectSelect")?.addEventListener("change", refreshFormSettingsForSelectedProject);
        document.getElementById("irFsApprovalTabBtn")?.addEventListener("click", () => switchFormSettingsTab("approval"));
        document.getElementById("irFsTemplateTabBtn")?.addEventListener("click", () => switchFormSettingsTab("template"));
        document.getElementById("irFsSaveApproverBtn")?.addEventListener("click", saveFormSettingsApprover);
        document.getElementById("irFsBcTemplateUploadInput")?.addEventListener("change", (event) => handleFormSettingsTemplateUpload("bc", event.target));
        document.getElementById("irFsVpoTemplateUploadInput")?.addEventListener("change", (event) => handleFormSettingsTemplateUpload("vpo", event.target));

        // The form's own project picker still only drives the form's own
        // no-approver banner/submit gate -- the popup's Approval/Template
        // tabs are driven entirely by their own irFsProjectSelect above
        // (setting .value programmatically, e.g. from loadReportForEdit(),
        // does NOT fire this; that path reloads explicitly itself instead,
        // see initIncidentReportPage() below).
        document.getElementById("irProjectSelect")?.addEventListener("change", async (event) => {
            await loadApproverSetting(event.target.value || null);
            updateApproverUi();
        });

        updateFormSettingsButtonVisibility();
    }

    /* ---------- notify the assigned approver that a report is waiting ---------- */

    async function notifyApproverNeedsReview(approverId, projectName) {
        if (!approverId) return;
        try {
            // supabase-js returns { error } instead of throwing, so check it --
            // otherwise a failed insert (e.g. RLS) never shows up anywhere.
            const { error } = await window.supabaseClient.from("notifications").insert({
                user_id: approverId,
                title: "Incident Report needs your approval",
                message: `${getIrStaffName()} submitted an Incident Report for ${projectName || "a project"}. Review it on your Account Activity page.`,
                type: "incident_report_assigned",
                link_url: "/pages/account-activity.html",
                link_label: "Review it here",
            });
            if (error) console.error("Couldn't send needs-review notification:", error);
        } catch (err) {
            console.warn("Couldn't send needs-review notification:", err);
        }
    }

    /* ---------- edit & resubmit a rejected report ---------- */

    // pages/account-activity.html's "Edit & Resubmit" button (only shown on
    // a rejected report, to its original submitter) links here with
    // ?edit=<id> — Coleby: "the person needs to edit that form and not make
    // a new form." Pre-fills every field from the existing row and switches
    // handleSubmit() into update-in-place mode.
    async function loadReportForEdit(reportId) {
        const messageEl = document.getElementById("irFormMessage");
        const staffId = getIrStaffId();

        const { data: report, error } = await window.supabaseClient
            .from(INCIDENT_REPORTS_TABLE)
            .select("*")
            .eq("id", reportId)
            .maybeSingle();

        if (error || !report) {
            console.error("Failed to load report for edit:", error);
            if (messageEl) { messageEl.textContent = "Couldn't load that report to edit. Please try again from Account Activity."; messageEl.className = "auth-message error"; }
            return;
        }
        if (report.status !== "rejected" || String(report.submitted_by) !== String(staffId) || !incidentReportsCan("incident_reports.edit_own")) {
            if (messageEl) { messageEl.textContent = "That report isn't available to edit right now."; messageEl.className = "auth-message error"; }
            return;
        }

        editingReportId = report.id;
        editingAssignedApproverId = report.assigned_approver_id;

        const projectSelect = document.getElementById("irProjectSelect");
        if (projectSelect) projectSelect.value = report.project_id || "";
        setReportDate(report.report_date);
        const priceInput = document.getElementById("irPriceInput");
        if (priceInput) priceInput.value = report.price === null || report.price === undefined ? "" : formatCurrencyDisplay(Number(report.price));
        const buildingsInput = document.getElementById("irBuildingsInput");
        if (buildingsInput) buildingsInput.value = report.buildings || "";
        const unitNumbersInput = document.getElementById("irUnitNumbersInput");
        if (unitNumbersInput) unitNumbersInput.value = report.unit_numbers || "";
        const personInput = document.getElementById("irPersonInput");
        if (personInput) personInput.value = report.person_making_report || "";
        irRichTextSetHtml("irReasonBody", report.reason_for_report);
        irRichTextSetHtml("irChangeInScopeBody", report.change_in_scope);
        const whoCausedInput = document.getElementById("irWhoCausedInput");
        if (whoCausedInput) whoCausedInput.value = report.who_caused_issue || "";

        pendingAttachments = (Array.isArray(report.attachments) ? report.attachments : []).map(att => ({
            id: `att-${++attachmentIdSeq}`,
            existing: true,
            path: att.path,
            name: att.name,
            kind: att.kind || "pdf",
            hidden: !!att.hidden,
        }));
        renderAttachmentsList();

        const banner = document.getElementById("irEditBanner");
        if (banner) {
            banner.textContent = report.decision_reason
                ? `You're fixing a rejected report and resubmitting it. It was rejected: ${report.decision_reason}`
                : "You're fixing a rejected report and resubmitting it.";
            banner.classList.remove("hidden");
        }
        const submitBtn = document.getElementById("irSubmitBtn");
        if (submitBtn) submitBtn.textContent = "Resubmit Incident Report";
    }

    /* ---------- save for later (drafts, 2026-12-03) ----------
       Drafts live in incident_report_drafts (sql/supabase-incident-report-drafts.sql),
       not incident_reports, so saving one never logs "submitted" or notifies
       the approver. Every staff member can see, continue and delete them. */

    function readFormFields() {
        return {
            report_date: document.getElementById("irDateInput")?.value || "",
            project_id: document.getElementById("irProjectSelect")?.value || "",
            price: document.getElementById("irPriceInput")?.value || "",
            buildings: document.getElementById("irBuildingsInput")?.value || "",
            unit_numbers: document.getElementById("irUnitNumbersInput")?.value || "",
            person: document.getElementById("irPersonInput")?.value || "",
            reason: irRichTextGetPlainText("irReasonBody") ? irRichTextGetHtml("irReasonBody") : "",
            change_in_scope: irRichTextGetPlainText("irChangeInScopeBody") ? irRichTextGetHtml("irChangeInScopeBody") : "",
            who_caused: document.getElementById("irWhoCausedInput")?.value || "",
        };
    }

    function fillFormFields(f) {
        f = f || {};
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ""; };
        set("irProjectSelect", f.project_id);
        if (f.report_date) setReportDate(f.report_date); else renderTodayDate();
        set("irPriceInput", f.price);
        set("irBuildingsInput", f.buildings);
        set("irUnitNumbersInput", f.unit_numbers);
        set("irPersonInput", f.person);
        set("irWhoCausedInput", f.who_caused);
        irRichTextSetHtml("irReasonBody", f.reason || "");
        irRichTextSetHtml("irChangeInScopeBody", f.change_in_scope || "");
    }

    function draftLabel(d) {
        const project = allProjects.find(p => String(p.id) === String(d.project_id));
        const f = d.fields || {};
        const where = [f.buildings ? `Building ${f.buildings}` : "", f.unit_numbers ? `Unit ${f.unit_numbers}` : ""].filter(Boolean).join(" · ");
        return { title: project ? project.name : "No project picked yet", where };
    }

    function savedWhen(iso) {
        const d = new Date(iso);
        if (isNaN(d)) return "";
        return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    }

    function showDraftBanner(d) {
        const banner = document.getElementById("irDraftBanner");
        if (!banner) return;
        banner.textContent = `You're continuing a saved form (last saved by ${d.updated_by_name || d.created_by_name || "someone"}, ${savedWhen(d.updated_at)}). Submit it when it's ready, or save it again for later.`;
        banner.classList.remove("hidden");
    }

    function applyDraft(d) {
        currentDraftId = d.id;
        fillFormFields(d.fields);
        pendingAttachments = (Array.isArray(d.attachments) ? d.attachments : []).map(att => ({
            id: `att-${++attachmentIdSeq}`, existing: true, path: att.path, name: att.name, kind: att.kind || "pdf",
        }));
        renderAttachmentsList();
        showDraftBanner(d);
        history.replaceState(null, "", `${location.pathname}?draft=${d.id}`);
    }

    async function loadDrafts() {
        const { data, error } = await window.supabaseClient
            .from(DRAFTS_TABLE).select("*").order("updated_at", { ascending: false });
        if (error) { console.warn("Couldn't load saved incident reports:", error.message); return []; }
        return data || [];
    }

    async function saveForLater() {
        const messageEl = document.getElementById("irFormMessage");
        const setMessage = (text, cls) => { if (messageEl) { messageEl.textContent = text; messageEl.className = `auth-message ${cls || ""}`.trim(); } };
        if (!incidentReportsCan("incident_reports.submit")) { setMessage("You don't have permission to do this.", "error"); return; }
        // Don't save an empty form: at least one field or attachment first (2026-12-03).
        // The date always has a value, so it doesn't count.
        const { report_date, ...typed } = readFormFields();
        const filled = Object.values(typed).some(v => String(v || "").trim()) || pendingAttachments.length > 0;
        if (!filled) { setMessage("Fill in at least one field before saving for later.", "error"); return; }
        const btn = document.getElementById("irSaveLaterBtn");
        if (btn) { btn.disabled = true; btn.textContent = "Saving…"; }
        try {
            const fields = readFormFields();
            const who = { updated_by: getIrStaffId(), updated_by_name: getIrStaffName() };
            if (!currentDraftId) {
                const { data, error } = await window.supabaseClient.from(DRAFTS_TABLE)
                    .insert({ project_id: fields.project_id || null, fields, created_by: who.updated_by, created_by_name: who.updated_by_name, ...who })
                    .select().single();
                if (error) throw error;
                currentDraftId = data.id;
            }
            // New files go up under drafts/<id>/ and become "existing" from here on.
            const uploaded = await uploadPendingAttachments(`drafts/${currentDraftId}`);
            let i = 0;
            pendingAttachments = pendingAttachments.map(att => att.existing ? att : { ...att, existing: true, path: uploaded[i++].path, file: undefined });
            const attachments = pendingAttachments.map(a => ({ name: a.name, path: a.path, kind: a.kind }));
            const { data: saved, error: saveError } = await window.supabaseClient.from(DRAFTS_TABLE)
                .update({ project_id: fields.project_id || null, fields, attachments, ...who })
                .eq("id", currentDraftId).select().single();
            if (saveError) throw saveError;
            history.replaceState(null, "", `${location.pathname}?draft=${currentDraftId}`);
            showDraftBanner(saved);
            setMessage("Saved for later. Anyone can finish it from Incident Report › Continue a saved form.", "success");
            window.showToast?.("Incident report saved for later.");
        } catch (error) {
            console.error("Save for later failed:", error);
            setMessage(/incident_report_drafts/.test(error?.message || "") ? "Saving for later isn't set up yet. Ask IT to run sql/supabase-incident-report-drafts.sql." : "Couldn't save this for later. Please try again.", "error");
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = "Save for later"; }
        }
    }

    async function deleteDraft(d) {
        await window.supabaseClient.from(DRAFTS_TABLE).delete().eq("id", d.id);
        const paths = (d.attachments || []).map(a => a.path).filter(p => String(p).startsWith(`drafts/${d.id}/`));
        if (paths.length) await window.supabaseClient.storage.from(ATTACHMENTS_BUCKET).remove(paths).catch(() => {});
    }

    // The popup that opens with the page when there are saved forms:
    // "Create new IR form" or "Continue a saved form".
    function openStartPopup(drafts) {
        const overlay = document.getElementById("irStartOverlay");
        const list = document.getElementById("irDraftList");
        if (!overlay || !list) return;
        const docIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/></svg>';
        const chev = '<svg class="rpt-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
        const render = () => {
            const heading = document.getElementById("irDraftHeading");
            if (heading) heading.textContent = drafts.length ? `Continue a saved form (${drafts.length})` : "Continue a saved form";
            list.innerHTML = drafts.length ? drafts.map(d => {
                const l = draftLabel(d);
                return `<div class="ir-draft-item">
                    <button type="button" class="rpt-row" data-draft="${irEscapeHtml(d.id)}">
                        <span class="rpt-ico" aria-hidden="true">${docIcon}</span>
                        <span class="rpt-text"><span class="rpt-title">${irEscapeHtml(l.title)}</span><span class="rpt-desc">${l.where ? irEscapeHtml(l.where) + " · " : ""}Saved by ${irEscapeHtml(d.updated_by_name || d.created_by_name || "someone")}, ${irEscapeHtml(savedWhen(d.updated_at))}</span></span>
                        ${chev}
                    </button>
                    <button type="button" class="ir-draft-delete" data-delete="${irEscapeHtml(d.id)}">Delete</button>
                </div>`;
            }).join("") : `<p class="ir-draft-empty">No saved forms right now.</p>`;
        };
        render();
        const close = () => { overlay.classList.add("hidden"); document.body.classList.remove("popup-active"); };
        overlay.onclick = async (e) => {
            if (e.target === overlay || e.target.closest("#irStartNewBtn") || e.target.closest("#irStartCloseBtn")) { close(); return; }
            const open = e.target.closest("[data-draft]");
            if (open) { const d = drafts.find(x => x.id === open.dataset.draft); if (d) applyDraft(d); close(); await loadApproverSetting(document.getElementById("irProjectSelect")?.value || null); updateApproverUi(); return; }
            const del = e.target.closest("[data-delete]");
            if (del) {
                if (!del.dataset.sure) { del.dataset.sure = "1"; del.textContent = "Confirm"; del.classList.add("is-sure"); return; }
                del.disabled = true;
                const d = drafts.find(x => x.id === del.dataset.delete);
                if (d) { await deleteDraft(d); drafts = drafts.filter(x => x.id !== d.id); render(); }
            }
        };
        overlay.classList.remove("hidden");
        document.body.classList.add("popup-active");
        document.getElementById("irStartNewBtn")?.focus();
    }

    /* ---------- submit ---------- */

    function setSubmitting(isSubmitting) {
        const btn = document.getElementById("irSubmitBtn");
        if (btn) { btn.disabled = isSubmitting; btn.textContent = isSubmitting ? "Submitting…" : (editingReportId ? "Resubmit Incident Report" : "Submit Incident Report"); }
    }

    // Uploads only the NEW files in pendingAttachments (skips ones already
    // on the report being edited — those just get carried over by path, see
    // handleSubmit()) and returns their metadata.
    async function uploadPendingAttachments(reportId) {
        const toUpload = pendingAttachments.filter(att => !att.existing);
        const metadata = [];
        for (let i = 0; i < toUpload.length; i++) {
            const att = toUpload[i];
            const safeName = att.name.replace(/[^a-zA-Z0-9._-]/g, "_");
            const path = `${reportId}/attachments/${Date.now()}-${i}-${safeName}`;
            const { error } = await window.supabaseClient.storage
                .from(ATTACHMENTS_BUCKET)
                .upload(path, att.file, { cacheControl: "3600", upsert: true, contentType: att.file.type || undefined });
            if (error) throw new Error(`Couldn't upload "${att.name}": ${error.message}`);
            metadata.push({ name: att.name, path, kind: att.kind });
        }
        return metadata;
    }

    async function handleSubmit(event) {
        event.preventDefault();
        const messageEl = document.getElementById("irFormMessage");
        const setMessage = (text, cls) => { if (messageEl) { messageEl.textContent = text; messageEl.className = `auth-message ${cls || ""}`.trim(); } };

        // editingReportId means this is really a resubmit of a rejected
        // report -- that's gated by incident_reports.edit_own instead (see
        // loadReportForEdit, which already refused to load it here otherwise).
        if (!editingReportId && !incidentReportsCan("incident_reports.submit")) {
            setMessage("You don't have permission to do this.", "error");
            return;
        }

        const projectId = document.getElementById("irProjectSelect").value;
        const priceRaw = document.getElementById("irPriceInput").value;
        const buildings = document.getElementById("irBuildingsInput").value.trim();
        const unitNumbers = document.getElementById("irUnitNumbersInput").value.trim();
        const person = document.getElementById("irPersonInput").value.trim();
        const reasonPlainText = irRichTextGetPlainText("irReasonBody");
        const reasonHtml = irRichTextGetHtml("irReasonBody");
        const changeInScopePlainText = irRichTextGetPlainText("irChangeInScopeBody");
        const changeInScopeHtml = irRichTextGetHtml("irChangeInScopeBody");
        const whoCaused = document.getElementById("irWhoCausedInput").value.trim();

        if (!projectId) { setMessage("Please select a project.", "error"); return; }
        if (parseCurrencyInput(priceRaw) === null) { setMessage("Please enter a price.", "error"); return; }
        if (!buildings) { setMessage("Please enter the building.", "error"); return; }
        if (looksLikeMultipleValues(buildings)) { setMessage("Building must be a single identifier (e.g. \"1\") — it's used for BC/VPO numbering. Submit a separate report for each additional building.", "error"); return; }
        if (!unitNumbers) { setMessage("Please enter the unit number.", "error"); return; }
        if (!person) { setMessage("Please enter who's making this report.", "error"); return; }
        if (!reasonPlainText) { setMessage("Please enter a reason for this report.", "error"); return; }
        if (!whoCaused) { setMessage("Please enter who caused the issue.", "error"); return; }
        // Supporting PDFs / photos are optional (2026-12-03).

        setSubmitting(true);
        setMessage("Submitting…", "");

        try {
            const staffId = getIrStaffId();
            const staffName = getIrStaffName();

            if (editingReportId) {
                // Resubmitting a rejected report: update the SAME row (Coleby:
                // "the person needs to edit that form and not make a new
                // form") — the enforce_incident_report_transitions() trigger
                // flips it back to pending_approval, clears the old decision,
                // and logs the "resubmitted" timeline event.
                // Carries the `hidden` flag through on resubmit -- without
                // this, resubmitting silently un-hid any attachment
                // previously hidden from the card (see renderAttachmentsList()
                // above and toggleAttachmentHidden() in account-activity.js).
                const existingKept = pendingAttachments.filter(a => a.existing).map(a => ({ name: a.name, path: a.path, kind: a.kind, hidden: !!a.hidden }));
                const newlyUploaded = await uploadPendingAttachments(editingReportId);
                const mergedAttachments = existingKept.concat(newlyUploaded);

                const { error: updateError } = await window.supabaseClient
                    .from(INCIDENT_REPORTS_TABLE)
                    .update({
                        project_id: projectId,
                        price: parseCurrencyInput(priceRaw),
                        buildings: buildings || null,
                        unit_numbers: unitNumbers || null,
                        person_making_report: person,
                        reason_for_report: reasonHtml,
                        change_in_scope: changeInScopePlainText ? changeInScopeHtml : null,
                        who_caused_issue: whoCaused || null,
                        attachments: mergedAttachments,
                        report_date: reportDateValue(),
                        status: "pending_approval",
                    })
                    .eq("id", editingReportId);
                if (updateError) throw updateError;

                const project = allProjects.find(p => String(p.id) === String(projectId));
                await notifyApproverNeedsReview(editingAssignedApproverId, project?.name);

                setMessage("Incident report resubmitted. Redirecting to your Account Activity page…", "success");
                window.showToast?.("Incident report resubmitted."); // shared bottom-right popup (js/toast.js)
                setTimeout(() => { window.location.href = "/pages/account-activity.html"; }, 1200);
                return;
            }

            const reportDate = reportDateValue();

            const { data: inserted, error: insertError } = await window.supabaseClient
                .from(INCIDENT_REPORTS_TABLE)
                .insert({
                    project_id: projectId,
                    report_date: reportDate,
                    price: parseCurrencyInput(priceRaw),
                    buildings: buildings || null,
                    unit_numbers: unitNumbers || null,
                    person_making_report: person,
                    reason_for_report: reasonHtml,
                    change_in_scope: changeInScopePlainText ? changeInScopeHtml : null,
                    who_caused_issue: whoCaused || null,
                    submitted_by: staffId,
                    submitted_by_name: staffName,
                })
                .select()
                .single();

            if (insertError) throw insertError;

            if (pendingAttachments.length) {
                // Files already saved with a draft keep their path; only new ones upload.
                const kept = pendingAttachments.filter(a => a.existing).map(a => ({ name: a.name, path: a.path, kind: a.kind }));
                const attachmentMetadata = kept.concat(await uploadPendingAttachments(inserted.id));
                const { error: updateError } = await window.supabaseClient
                    .from(INCIDENT_REPORTS_TABLE)
                    .update({ attachments: attachmentMetadata })
                    .eq("id", inserted.id);
                if (updateError) throw updateError;
            }

            const project = allProjects.find(p => String(p.id) === String(projectId));
            await notifyApproverNeedsReview(inserted.assigned_approver_id, project?.name);

            if (currentDraftId) {
                await window.supabaseClient.from(DRAFTS_TABLE).delete().eq("id", currentDraftId);
                currentDraftId = null;
                document.getElementById("irDraftBanner")?.classList.add("hidden");
                history.replaceState(null, "", location.pathname);
            }

            setMessage("Incident report submitted. Track its status on your Account Activity page.", "success");
            window.showToast?.("Incident report submitted."); // shared bottom-right popup (js/toast.js)
            document.getElementById("incidentReportForm").reset();
            irRichTextClear("irReasonBody");
            irRichTextClear("irChangeInScopeBody");
            pendingAttachments = [];
            renderAttachmentsList();
            renderTodayDate();

        } catch (error) {
            console.error("Failed to submit incident report:", error);
            const dbMessage = error?.message || "";
            setMessage(
                dbMessage.includes("No default approver is set up")
                    ? dbMessage
                    : "Something went wrong submitting this. Please try again.",
                "error"
            );
        } finally {
            setSubmitting(false);
        }
    }

    /* ---------- init ---------- */

    async function initIncidentReportPage(attempts) {
        attempts = attempts || 0;
        const clientReady = !!window.supabaseClient;
        const profile = getIrStaffProfile();

        if ((!clientReady || !profile) && attempts < 25) {
            setTimeout(() => initIncidentReportPage(attempts + 1), 200);
            return;
        }
        if (!clientReady) return;

        if (window.Permissions) {
            try { await window.Permissions.initPermissions(); } catch { /* incidentReportsCan() fails open regardless */ }
        }

        renderTodayDate();
        initDatePicker();
        initCurrencyInput();
        initAttachmentPicker();
        initFormSettingsUi();
        initAllRichTextEditors();

        await Promise.all([loadIrProjects(), loadIrStaff()]);

        const params = new URLSearchParams(window.location.search);
        const editId = params.get("edit");
        if (editId) await loadReportForEdit(editId);
        else {
            const drafts = await loadDrafts();
            const draftId = params.get("draft");
            const linked = draftId && drafts.find(d => d.id === draftId);
            if (linked) applyDraft(linked);
            else if (drafts.length) openStartPopup(drafts);
        }
        document.getElementById("irSaveLaterBtn")?.addEventListener("click", saveForLater);
        // Resubmitting a rejected report isn't a draft.
        if (editId) document.getElementById("irSaveLaterBtn")?.classList.add("hidden");

        await loadApproverSetting(document.getElementById("irProjectSelect")?.value || null);
        updateApproverUi();

        const form = document.getElementById("incidentReportForm");
        if (form) form.addEventListener("submit", handleSubmit);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => initIncidentReportPage());
    } else {
        initIncidentReportPage();
    }
})();
