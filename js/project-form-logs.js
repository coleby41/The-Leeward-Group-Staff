(function () {
    "use strict";

    const VPO_TABLE = "vpos";
    const BC_TABLE = "back_charges";
    const IR_TABLE = "incident_reports";
    const PROJECT_FILES_TABLE = "project_files";

    const FORM_LOGS_SHOWN = 4;

    const DELETE_RPC = { Vpo: "delete_vpo_with_cleanup", Bc: "delete_bc_with_cleanup" };
    const KIND_LABEL = { Vpo: "VPO", Bc: "Back Charge" };

    const HAS_IR_LINK = { Vpo: true, Bc: true };

    const PROJECT_DOCS_BUCKET = "project-documents";

    let currentProject = null;
    let projectFilesById = {};
    let incidentReportsById = {};
    let shellSourceIdByIrId = {};
    let rowsByKindId = { Vpo: {}, Bc: {} };
    let allRowsByKind = { Vpo: [], Bc: [], Ir: [] };
    let openPopupKind = null;

    function formLogsCan(permissionKey) {
        return window.Permissions ? window.Permissions.hasPermission(permissionKey) : true;
    }

    function canDeleteFormLogs() {
        return formLogsCan("incident_reports.delete_filed_report");
    }

    function escapeHtmlFormLogs(str) {
        const d = document.createElement("div");
        d.textContent = str ?? "";
        return d.innerHTML;
    }

    function truncateFormLogText(text, max) {
        if (!text) return "";
        return text.length > max ? `${text.slice(0, max).trim()}…` : text;
    }

    function formLogsPlainText(html) {
        if (window.IncidentReportPdf?.richTextToPlainText) return window.IncidentReportPdf.richTextToPlainText(html);
        return (html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    }

    function formLogsFormatDate(dateStr) {
        if (window.IncidentReportPdf?.formatIncidentReportDate) return window.IncidentReportPdf.formatIncidentReportDate(dateStr);
        return dateStr || "—";
    }

    function formLogsFormatCurrency(value) {
        if (window.IncidentReportPdf?.formatIncidentReportCurrency) return window.IncidentReportPdf.formatIncidentReportCurrency(value);
        if (value === null || value === undefined || value === "") return "—";
        const num = Number(value);
        return Number.isNaN(num) ? "—" : `$${num.toFixed(2)}`;
    }

    function setFormLogsPageMessage(text, type) {
        const el = document.getElementById("formLogsPageMessage");
        if (!el) return;
        if (!text) { el.style.display = "none"; return; }
        el.textContent = text;
        el.className = `workbook-page-message ${type || ""}`.trim();
        el.style.display = "block";
    }

    async function openFiledDocument(fileId) {
        const file = projectFilesById[fileId];
        if (!file) return;

        const { data, error } = await window.supabaseClient
            .storage
            .from(file.bucket || PROJECT_DOCS_BUCKET)
            .createSignedUrl(file.storage_path, 60 * 5, file.file_name ? { download: file.file_name } : undefined);

        if (error || !data?.signedUrl) {
            console.error("Failed to create signed URL for filed document:", error);
            setFormLogsPageMessage("Couldn't open that document. Please try again.", "error");
            return;
        }

        window.FilePreview.download(data.signedUrl, file.file_name);
    }

    async function deleteFormLogRow(kind, rowId, btnEl) {
        const rpcName = DELETE_RPC[kind];
        if (!rpcName || !canDeleteFormLogs()) return;

        const row = rowsByKindId[kind]?.[rowId];
        const label = KIND_LABEL[kind] || "record";
        const irNote = row?.incident_report_id ? " Its Incident Report will be deleted too." : "";
        if (!window.confirm(`Delete this ${label}?${irNote} This can't be undone.`)) return;

        if (btnEl) { btnEl.disabled = true; btnEl.textContent = "Deleting…"; }
        try {
            const filedFile = row?.project_file_id ? projectFilesById[row.project_file_id] : null;
            if (filedFile) {
                const bucket = filedFile.bucket || PROJECT_DOCS_BUCKET;
                await window.supabaseClient.storage.from(bucket).remove([filedFile.storage_path]);
            }
            const { data: cleanupResult, error } = await window.supabaseClient.rpc(rpcName, { p_id: rowId });
            if (error) throw error;

            const shellCleanup = Array.isArray(cleanupResult) ? cleanupResult[0] : cleanupResult;
            if (shellCleanup?.deleted_shell_ir_storage_path) {
                await window.supabaseClient.storage
                    .from(shellCleanup.deleted_shell_ir_bucket || PROJECT_DOCS_BUCKET)
                    .remove([shellCleanup.deleted_shell_ir_storage_path]);
            }

            if (currentProject?.id) await loadFormLogsData(currentProject.id);
        } catch (error) {
            console.error(`Failed to delete ${label}:`, error);
            setFormLogsPageMessage(error.message || `Something went wrong deleting this ${label}. Please try again.`, "error");
            if (btnEl) { btnEl.disabled = false; btnEl.textContent = "Delete"; }
        }
    }

    function idCellHtml(idText, projectFileId) {
        const label = escapeHtmlFormLogs(idText || "—");
        if (projectFileId && projectFilesById[projectFileId]) {
            return `<span class="form-log-id-link" data-file-id="${projectFileId}" role="button" tabindex="0">${label}</span>`;
        }
        return `<span class="form-log-id-unfiled" title="Not filed into Project Files yet">${label}</span>`;
    }

    function legacyIrLabelFor(ownIdText) {
        if (!ownIdText) return "";
        return ownIdText.replace(/^(VPO|BC)-/, "IR-");
    }

    function legacyIrCellHtml(projectFileId, ownIdText) {
        const pill = `<span class="form-log-legacy-pill">Legacy</span>`;
        const label = escapeHtmlFormLogs(legacyIrLabelFor(ownIdText) || "—");
        const inner = `${label} ${pill}`;
        if (projectFileId && projectFilesById[projectFileId]) {
            return `<span class="form-log-id-link" data-file-id="${projectFileId}" role="button" tabindex="0">${inner}</span>`;
        }
        return `<span class="form-log-id-unfiled" title="Not filed into Project Files yet">${inner}</span>`;
    }

    function actionsCellHtml(kind, rowId) {
        if (!DELETE_RPC[kind]) return "";
        if (!canDeleteFormLogs()) return `<td></td>`;
        return `<td><button type="button" class="workbook-btn workbook-btn--danger form-log-delete-btn" data-kind="${kind}" data-id="${escapeHtmlFormLogs(rowId)}">Delete</button></td>`;
    }

    function rowHtml({ kind, id, idText, projectFileId, vendor, date, comment, amount, irNumber, irProjectFileId, irIsLegacy, isLegacyShell, legacyOwnIdText, includeActions = true }) {
        return `
            <tr>
                <td>${isLegacyShell ? legacyIrCellHtml(projectFileId, legacyOwnIdText) : idCellHtml(idText, projectFileId)}</td>
                ${HAS_IR_LINK[kind] ? `<td>${irIsLegacy ? legacyIrCellHtml(irProjectFileId, idText) : idCellHtml(irNumber, irProjectFileId)}</td>` : ""}
                <td>${escapeHtmlFormLogs(vendor || "—")}</td>
                <td>${escapeHtmlFormLogs(formLogsFormatDate(date))}</td>
                <td title="${escapeHtmlFormLogs(comment || "")}">${escapeHtmlFormLogs(truncateFormLogText(comment || "—", 90))}</td>
                <td>${escapeHtmlFormLogs(formLogsFormatCurrency(amount))}</td>
                ${includeActions ? actionsCellHtml(kind, id) : ""}
            </tr>
        `;
    }

    function vendorForBc(row) {
        const parts = [];
        if (row.vendor_to_charge_name) parts.push(`Charge: ${row.vendor_to_charge_name}`);
        if (row.vendor_to_cr_back_name) parts.push(`Credit: ${row.vendor_to_cr_back_name}`);
        return parts.join(" · ");
    }

    function irLinkFieldsFor(row, irRow) {
        if (!irRow) return { irNumber: undefined, irProjectFileId: undefined, irIsLegacy: false };
        return { irNumber: irRow.ir_number || "Legacy", irProjectFileId: irRow.project_file_id, irIsLegacy: !irRow.ir_number };
    }

    function buildRowData(kind, row) {
        if (kind === "Vpo") {
            const irRow = incidentReportsById[row.incident_report_id];
            const { irNumber, irProjectFileId, irIsLegacy } = irLinkFieldsFor(row, irRow);
            return {
                kind, id: row.id,
                idText: row.vpo_number,
                projectFileId: row.project_file_id,
                vendor: row.vendor_name,
                date: row.report_date,
                comment: formLogsPlainText(row.reason_for_report),
                amount: row.price,
                irNumber,
                irProjectFileId,
                irIsLegacy,
            };
        }
        if (kind === "Bc") {
            const irRow = incidentReportsById[row.incident_report_id];
            const { irNumber, irProjectFileId, irIsLegacy } = irLinkFieldsFor(row, irRow);
            return {
                kind, id: row.id,
                idText: row.bc_number,
                projectFileId: row.project_file_id,
                vendor: vendorForBc(row),
                date: row.report_date,
                comment: formLogsPlainText(row.reason_for_report),
                amount: row.price,
                irNumber,
                irIsLegacy,
                irProjectFileId,
            };
        }
        return {
            kind, id: row.id,
            idText: row.ir_number,
            projectFileId: row.project_file_id,
            vendor: row.who_caused_issue,
            date: row.report_date,
            comment: formLogsPlainText(row.reason_for_report),
            amount: row.price,
            isLegacyShell: !row.ir_number,
            legacyOwnIdText: shellSourceIdByIrId[row.id],
        };
    }

    function renderFormLogSection(kind, rows) {
        const loadingEl = document.getElementById(`formLogs${kind}Loading`);
        const emptyEl = document.getElementById(`formLogs${kind}Empty`);
        const wrapEl = document.getElementById(`formLogs${kind}TableWrap`);
        const bodyEl = document.getElementById(`formLogs${kind}Body`);
        const totalEl = document.getElementById(`formLogs${kind}Total`);
        const showAllWrapEl = document.getElementById(`formLogs${kind}ShowAllWrap`);
        const showAllBtnEl = document.getElementById(`formLogs${kind}ShowAllBtn`);
        if (loadingEl) loadingEl.style.display = "none";
        if (!bodyEl || !wrapEl || !emptyEl) return;

        allRowsByKind[kind] = rows;

        if (!rows.length) {
            wrapEl.style.display = "none";
            emptyEl.style.display = "block";
            bodyEl.innerHTML = "";
            if (totalEl) totalEl.textContent = "";
            if (showAllWrapEl) showAllWrapEl.classList.add("hidden");
            if (openPopupKind === kind) renderShowAllPopupRows(kind);
            return;
        }

        emptyEl.style.display = "none";
        wrapEl.style.display = "block";

        const total = rows.reduce((sum, row) => sum + (Number(row.price) || 0), 0);
        if (totalEl) totalEl.textContent = `Total: ${formLogsFormatCurrency(total)}`;

        if (kind === "Vpo" || kind === "Bc") {
            rowsByKindId[kind] = {};
            rows.forEach(row => { rowsByKindId[kind][row.id] = row; });
        }

        const visibleRows = rows.slice(0, FORM_LOGS_SHOWN);
        bodyEl.innerHTML = visibleRows.map(row => rowHtml(buildRowData(kind, row))).join("");

        if (showAllWrapEl && showAllBtnEl) {
            if (rows.length > FORM_LOGS_SHOWN) {
                showAllBtnEl.textContent = `Show All (${rows.length})`;
                showAllWrapEl.classList.remove("hidden");
            } else {
                showAllWrapEl.classList.add("hidden");
            }
        }

        bodyEl.querySelectorAll(".form-log-delete-btn").forEach(el => {
            el.addEventListener("click", () => deleteFormLogRow(el.dataset.kind, el.dataset.id, el));
        });

        bodyEl.querySelectorAll(".form-log-id-link").forEach(el => {
            el.addEventListener("click", () => openFiledDocument(el.dataset.fileId));
            el.addEventListener("keydown", (e) => {
                if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openFiledDocument(el.dataset.fileId); }
            });
        });

        if (openPopupKind === kind) renderShowAllPopupRows(kind);
    }

    const SHOW_ALL_TITLE = { Vpo: "VPO", Bc: "Back Charge", Ir: "Incident Report" };

    function renderShowAllPopupRows(kind) {
        const rows = allRowsByKind[kind] || [];

        const subtitleEl = document.getElementById("formLogsShowAllSubtitle");
        if (subtitleEl) subtitleEl.textContent = `${rows.length} record${rows.length === 1 ? "" : "s"}`;

        const headRowEl = document.getElementById("formLogsShowAllHeadRow");
        if (headRowEl) {
            headRowEl.innerHTML = `<th>ID</th>${HAS_IR_LINK[kind] ? "<th>IR ID</th>" : ""}<th>Vendor</th><th>Date</th><th>Comment</th><th>Amount</th>${DELETE_RPC[kind] ? "<th>Actions</th>" : ""}`;
        }

        const bodyEl = document.getElementById("formLogsShowAllBody");
        if (!bodyEl) return;

        bodyEl.innerHTML = rows.map(row => rowHtml(buildRowData(kind, row))).join("");

        bodyEl.querySelectorAll(".form-log-delete-btn").forEach(el => {
            el.addEventListener("click", () => deleteFormLogRow(el.dataset.kind, el.dataset.id, el));
        });
        bodyEl.querySelectorAll(".form-log-id-link").forEach(el => {
            el.addEventListener("click", () => openFiledDocument(el.dataset.fileId));
            el.addEventListener("keydown", (e) => {
                if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openFiledDocument(el.dataset.fileId); }
            });
        });
    }

    function openShowAllPopup(kind) {
        openPopupKind = kind;

        const titleEl = document.getElementById("formLogsShowAllTitle");
        if (titleEl) titleEl.textContent = `${SHOW_ALL_TITLE[kind] || kind} — all records`;

        renderShowAllPopupRows(kind);

        document.getElementById("formLogsShowAllOverlay")?.classList.remove("hidden");
        document.body.classList.add("popup-active");
    }

    function closeShowAllPopup() {
        openPopupKind = null;
        document.getElementById("formLogsShowAllOverlay")?.classList.add("hidden");
        document.body.classList.remove("popup-active");
    }

    function showFormLogsLoadFailure() {
        ["Vpo", "Bc", "Ir"].forEach(kind => {
            const loadingEl = document.getElementById(`formLogs${kind}Loading`);
            if (loadingEl) loadingEl.style.display = "none";
        });
        setFormLogsPageMessage("Couldn't load this project's form logs. Please try again.", "error");
    }

    const FL_PAGE_SIZE = 25;
    const FL_KINDS = {
        vpo: { key: "Vpo", name: "VPO", title: "VPO records", what: "Variance purchase orders", party: "Vendor", linked: "IR ID", empty: "No VPOs yet for this project." },
        bc:  { key: "Bc",  name: "BC",  title: "BC records",  what: "Back charges", party: "Charged → credited", linked: "IR ID", empty: "No back charges yet for this project." },
        ir:  { key: "Ir",  name: "IR",  title: "IR records",  what: "Approved incident reports", party: "Vendor", linked: "VPO / BC", empty: "No approved incident reports yet for this project." },
    };
    const flState = { view: null, page: 0, mismatchDismissed: false, recordsByKind: { vpo: [], bc: [], ir: [] } };

    function flMoney(n) { return formLogsFormatCurrency(n); }
    function flSum(rows) { return rows.reduce((s, r) => s + (Number(r.price) || 0), 0); }
    function flIsThisMonth(dateStr) {
        if (!dateStr) return false;
        const d = new Date(`${String(dateStr).slice(0, 10)}T00:00:00`), now = new Date();
        return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    }
    function flBuildingOf(row) { return String(row.building_number || row.buildings || "").trim(); }

    function flIdCell(text, fileId) { return idCellHtml(text, fileId); }

    function flBuildRecords(vpoRows, bcRows, irRows) {
        const formsByIr = {};
        vpoRows.forEach(r => { if (r.incident_report_id) (formsByIr[r.incident_report_id] = formsByIr[r.incident_report_id] || []).push({ kind: "VPO", text: r.vpo_number, fileId: r.project_file_id }); });
        bcRows.forEach(r => { if (r.incident_report_id) (formsByIr[r.incident_report_id] = formsByIr[r.incident_report_id] || []).push({ kind: "BC", text: r.bc_number, fileId: r.project_file_id }); });

        const formRecord = (kind, r) => {
            const d = buildRowData(FL_KINDS[kind].key, r);
            const filed = !!(r.project_file_id && projectFilesById[r.project_file_id]);
            return {
                kind, id: r.id, raw: r,
                idText: d.idText || "—",
                idHtml: flIdCell(d.idText, d.projectFileId),
                date: r.report_date, party: d.vendor || "—", building: flBuildingOf(r),
                reason: d.comment || "", amount: r.price,
                linkedText: d.irNumber || "",
                linkedHtml: d.irNumber ? (d.irIsLegacy ? legacyIrCellHtml(d.irProjectFileId, d.idText) : flIdCell(d.irNumber, d.irProjectFileId)) : "—",
                status: filed ? "Filed" : "Not filed", statusTone: filed ? "ok" : "warn",
                created: r.created_at || r.report_date || "",
            };
        };

        const irRecord = (r) => {
            const d = buildRowData("Ir", r);
            const forms = formsByIr[r.id] || [];
            let status = "Needs VPO/BC", tone = "warn";
            if (forms.length) { status = `Has ${[...new Set(forms.map(f => f.kind))].join(" + ")}`; tone = "ok"; }
            else if (r.bc_vpo_decision === "rejected") { status = "No VPO/BC needed"; tone = "muted"; }
            return {
                kind: "ir", id: r.id, raw: r,
                idText: d.idText || d.legacyOwnIdText || "—",
                idHtml: d.isLegacyShell ? legacyIrCellHtml(d.projectFileId, d.legacyOwnIdText) : flIdCell(d.idText, d.projectFileId),
                date: r.report_date, party: d.vendor || "—", building: flBuildingOf(r),
                reason: d.comment || "", amount: r.price,
                linkedText: forms.map(f => f.text).join(" "),
                linkedHtml: forms.length ? forms.map(f => flIdCell(f.text, f.fileId)).join("<br>") : "—",
                status, statusTone: tone, needsForm: !forms.length && r.bc_vpo_decision !== "rejected",
                created: r.created_at || r.report_date || "",
            };
        };

        return { vpo: vpoRows.map(r => formRecord("vpo", r)), bc: bcRows.map(r => formRecord("bc", r)), ir: irRows.map(irRecord) };
    }

    function flSetText(id, text) { const el = document.getElementById(id); if (el) el.textContent = text; }

    function renderFormLogs(vpoRows, bcRows, irRows) {
        allRowsByKind = { Vpo: vpoRows, Bc: bcRows, Ir: irRows };
        rowsByKindId = { Vpo: {}, Bc: {}, Ir: {} };
        vpoRows.forEach(r => { rowsByKindId.Vpo[r.id] = r; });
        bcRows.forEach(r => { rowsByKindId.Bc[r.id] = r; });
        irRows.forEach(r => { rowsByKindId.Ir[r.id] = r; });
        flState.recordsByKind = flBuildRecords(vpoRows, bcRows, irRows);

        renderFlOverview();
        if (flState.view) renderFlRecords();
    }

    function renderFlOverview() {
        const R = flState.recordsByKind;
        const month = (rows) => rows.filter(r => flIsThisMonth(r.date)).length;
        [["vpo", "Vpo"], ["bc", "Bc"], ["ir", "Ir"]].forEach(([k, K]) => {
            const rows = R[k];
            flSetText(`flCount${K}`, String(rows.length));
            flSetText(`flTotal${K}`, flMoney(flSum(rows.map(r => r.raw))));
        });
        const vm = month(R.vpo), bm = month(R.bc);
        flSetText("flNoteVpo", R.vpo.length ? `${vm} added this month` : "No VPOs yet");
        flSetText("flNoteBc", R.bc.length ? `${bm} added this month` : "No back charges yet");
        const waiting = R.ir.filter(r => r.needsForm).length;
        flSetText("flNoteIr", waiting ? `${waiting} waiting on a VPO or BC` : (R.ir.length ? "All have a VPO or BC" : "No approved IRs yet"));

        const irTotal = flSum(R.ir.filter(r => r.raw.bc_vpo_decision !== "rejected").map(r => r.raw));
        const formTotal = flSum(R.vpo.map(r => r.raw)) + flSum(R.bc.map(r => r.raw));
        const diff = irTotal - formTotal;
        const banner = document.getElementById("flMismatch");
        if (banner) {
            const show = Math.abs(diff) >= 0.01 && !flState.mismatchDismissed;
            banner.classList.toggle("hidden", !show);
            if (show) flSetText("flMismatchText", ` Approved IRs total ${flMoney(irTotal)}, but VPOs + BCs total ${flMoney(formTotal)} — a difference of ${flMoney(Math.abs(diff))}.`);
        }

        const recent = [...R.vpo, ...R.bc, ...R.ir]
            .sort((a, b) => String(b.created).localeCompare(String(a.created)))
            .slice(0, 5);
        const body = document.getElementById("flRecentBody");
        if (body) {
            body.innerHTML = recent.length ? recent.map(r => `
                <tr>
                    <td><div class="fl-id">${r.idHtml}</div><div class="fl-muted">${escapeHtmlFormLogs(r.party)}</div></td>
                    <td>${escapeHtmlFormLogs(formLogsFormatDate(r.date))}</td>
                    <td class="fl-reason" title="${escapeHtmlFormLogs(r.reason)}">${escapeHtmlFormLogs(truncateFormLogText(r.reason || "—", 110))}</td>
                    <td class="fl-num fl-strong">${escapeHtmlFormLogs(flMoney(r.amount))}</td>
                    <td class="fl-num"><span class="fl-pill fl-kind--${r.kind}">${FL_KINDS[r.kind].name}</span></td>
                </tr>`).join("") : `<tr><td colspan="5" class="fl-empty">No forms yet for this project.</td></tr>`;
            flWireIdLinks(body);
        }
    }

    function flWireIdLinks(root) {
        root.querySelectorAll(".form-log-id-link").forEach(el => {
            el.addEventListener("click", () => openFiledDocument(el.dataset.fileId));
            el.addEventListener("keydown", (e) => {
                if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openFiledDocument(el.dataset.fileId); }
            });
        });
    }

    function flCanDelete(kind) {
        return kind === "ir" ? formLogsCan("incident_reports.delete_filed_report") : canDeleteFormLogs();
    }

    function flFilteredRecords() {
        const kind = flState.view;
        const q = (document.getElementById("flSearch")?.value || "").trim().toLowerCase();
        const bldg = document.getElementById("flBuilding")?.value || "";
        const status = document.getElementById("flStatus")?.value || "";
        return (flState.recordsByKind[kind] || []).filter(r => {
            if (bldg && r.building !== bldg) return false;
            if (status && r.status !== status) return false;
            if (!q) return true;
            const amountText = r.amount == null ? "" : `${r.amount} ${flMoney(r.amount)}`;
            return [r.idText, r.linkedText, r.party, r.reason, r.building, amountText, formLogsFormatDate(r.date)]
                .join(" ").toLowerCase().includes(q);
        });
    }

    function flFillSelect(id, values, allLabel) {
        const el = document.getElementById(id);
        if (!el) return;
        const keep = el.value;
        el.innerHTML = `<option value="">${allLabel}</option>` + values.map(v => `<option value="${escapeHtmlFormLogs(v)}">${escapeHtmlFormLogs(id === "flBuilding" ? `Bldg ${v}` : v)}</option>`).join("");
        el.value = values.includes(keep) ? keep : "";
    }

    function renderFlRecords() {
        const kind = flState.view, cfg = FL_KINDS[kind];
        const all = flState.recordsByKind[kind] || [];

        const recordsEl = document.getElementById("flRecords");
        recordsEl.className = `fl-view fl-kind--${kind}`;
        flSetText("flRecordsTitle", cfg.title);
        flSetText("flRecordsSub", `${cfg.what} for ${currentProject?.name || "this project"}.`);
        document.querySelectorAll("[data-switch-kind]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.switchKind === kind)));
        const search = document.getElementById("flSearch");
        if (search) search.placeholder = `Search ID, ${kind === "bc" ? "vendors" : "vendor"}, reason, amount…`;

        const month = all.filter(r => flIsThisMonth(r.date));
        const stats = kind === "ir"
            ? [["Total records", all.length], ["Total amount", flMoney(flSum(all.map(r => r.raw))), true], ["Waiting on VPO/BC", all.filter(r => r.needsForm).length], ["This month", month.length]]
            : [["Total records", all.length], ["Total amount", flMoney(flSum(all.map(r => r.raw))), true], ["This month", `${month.length} · ${flMoney(flSum(month.map(r => r.raw)))}`], ["Not filed yet", all.filter(r => r.status === "Not filed").length]];
        document.getElementById("flStats").innerHTML = stats.map(([l, v, accent]) =>
            `<div class="fl-stat"><div class="fl-stat-label">${l}</div><div class="fl-stat-value${accent ? " fl-accent" : ""}">${escapeHtmlFormLogs(String(v))}</div></div>`).join("");

        const buildings = [...new Set(all.map(r => r.building).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        flFillSelect("flBuilding", buildings, "All buildings");
        flFillSelect("flStatus", [...new Set(all.map(r => r.status))].sort(), "All statuses");

        const showActions = flCanDelete(kind);
        document.getElementById("flRecordsHead").innerHTML =
            `<th>${cfg.name} ID</th><th>Date</th><th>${cfg.party}</th><th>Bldg</th><th>Reason</th><th class="fl-num">Amount</th><th>${cfg.linked}</th><th>Status</th>${showActions ? '<th class="fl-num">Actions</th>' : ""}`;

        const rows = flFilteredRecords();
        const pages = Math.max(1, Math.ceil(rows.length / FL_PAGE_SIZE));
        flState.page = Math.min(flState.page, pages - 1);
        const start = flState.page * FL_PAGE_SIZE;
        const pageRows = rows.slice(start, start + FL_PAGE_SIZE);
        const cols = showActions ? 9 : 8;
        const body = document.getElementById("flRecordsBody");
        body.innerHTML = pageRows.length ? pageRows.map(r => `
            <tr>
                <td class="fl-id">${r.idHtml}</td>
                <td>${escapeHtmlFormLogs(formLogsFormatDate(r.date))}</td>
                <td>${escapeHtmlFormLogs(r.party)}</td>
                <td>${escapeHtmlFormLogs(r.building || "—")}</td>
                <td class="fl-reason" title="${escapeHtmlFormLogs(r.reason)}">${escapeHtmlFormLogs(truncateFormLogText(r.reason || "—", 90))}</td>
                <td class="fl-num fl-strong">${escapeHtmlFormLogs(flMoney(r.amount))}</td>
                <td class="fl-id">${r.linkedHtml}</td>
                <td><span class="fl-status fl-status--${r.statusTone}">${escapeHtmlFormLogs(r.status)}</span></td>
                ${showActions ? `<td class="fl-num"><button type="button" class="workbook-btn workbook-btn--danger form-log-delete-btn" data-kind="${kind}" data-id="${escapeHtmlFormLogs(r.id)}">Delete</button></td>` : ""}
            </tr>`).join("")
            : `<tr><td colspan="${cols}" class="fl-empty">${all.length ? "Nothing matches your search." : cfg.empty}</td></tr>`;
        flWireIdLinks(body);
        body.querySelectorAll(".form-log-delete-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                if (btn.dataset.kind === "ir") deleteIrFromFormLogs(btn.dataset.id, btn);
                else deleteFormLogRow(FL_KINDS[btn.dataset.kind].key, btn.dataset.id, btn);
            });
        });

        flSetText("flPagerText", rows.length ? `Showing ${start + 1}–${start + pageRows.length} of ${rows.length}` : "0 records");
        document.getElementById("flPrevBtn").disabled = flState.page === 0;
        document.getElementById("flNextBtn").disabled = flState.page >= pages - 1;
    }

    async function deleteIrFromFormLogs(irId, btnEl) {
        if (!flCanDelete("ir")) return;
        const linked = (flState.recordsByKind.ir.find(r => r.id === irId)?.linkedText || "").trim();
        const extra = linked ? ` ${linked.split(" ").join(", ")} will be deleted too.` : "";
        if (!window.confirm(`Delete this incident report?${extra} This can't be undone.`)) return;
        if (btnEl) { btnEl.disabled = true; btnEl.textContent = "Deleting…"; }
        try {
            const { data: removed, error } = await window.supabaseClient.rpc("delete_incident_report_with_cleanup", { p_id: irId });
            if (error) throw error;
            const byBucket = {};
            (Array.isArray(removed) ? removed : []).forEach(r => {
                if (r?.storage_path) (byBucket[r.bucket || PROJECT_DOCS_BUCKET] = byBucket[r.bucket || PROJECT_DOCS_BUCKET] || []).push(r.storage_path);
            });
            for (const [bucket, paths] of Object.entries(byBucket)) {
                await window.supabaseClient.storage.from(bucket).remove(paths);
            }
            if (currentProject?.id) await loadFormLogsData(currentProject.id);
        } catch (error) {
            console.error("Failed to delete incident report:", error);
            setFormLogsPageMessage(error.message || "Something went wrong deleting this incident report. Please try again.", "error");
            if (btnEl) { btnEl.disabled = false; btnEl.textContent = "Delete"; }
        }
    }

    function flSetView(kind, opts = {}) {
        flState.view = FL_KINDS[kind] ? kind : null;
        flState.page = 0;
        const params = new URLSearchParams(window.location.search);
        if (flState.view) params.set("view", flState.view); else params.delete("view");
        history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);

        document.getElementById("flOverview")?.classList.toggle("hidden", !!flState.view);
        document.getElementById("flRecords")?.classList.toggle("hidden", !flState.view);
        const headerName = document.getElementById("headerPageName");
        if (headerName) headerName.textContent = flState.view ? `${FL_KINDS[flState.view].name} Records` : "Form Logs";

        if (flState.view) {
            if (!opts.keepFilters) {
                const s = document.getElementById("flSearch"); if (s) s.value = "";
                const b = document.getElementById("flBuilding"); if (b) b.value = "";
            }
            const st = document.getElementById("flStatus"); if (st) st.value = "";
            renderFlRecords();
            if (opts.status && st) { st.value = opts.status; renderFlRecords(); }
        }
        window.scrollTo(0, 0);
    }

    document.querySelectorAll("[data-open-kind]").forEach(el => el.addEventListener("click", () => flSetView(el.dataset.openKind)));
    document.querySelectorAll("[data-switch-kind]").forEach(el => el.addEventListener("click", () => flSetView(el.dataset.switchKind)));
    document.getElementById("flBackBtn")?.addEventListener("click", () => flSetView(null));
    document.getElementById("flMismatchCloseBtn")?.addEventListener("click", () => {
        flState.mismatchDismissed = true;
        document.getElementById("flMismatch")?.classList.add("hidden");
    });
    document.getElementById("flMismatchShowBtn")?.addEventListener("click", () => flSetView("ir", { status: "Needs VPO/BC" }));
    ["flBuilding", "flStatus"].forEach(id => document.getElementById(id)?.addEventListener("change", () => { flState.page = 0; renderFlRecords(); }));
    let flSearchTimer = null;
    document.getElementById("flSearch")?.addEventListener("input", () => {
        clearTimeout(flSearchTimer);
        flSearchTimer = setTimeout(() => { flState.page = 0; renderFlRecords(); }, 150);
    });
    document.getElementById("flPrevBtn")?.addEventListener("click", () => { flState.page = Math.max(0, flState.page - 1); renderFlRecords(); });
    document.getElementById("flNextBtn")?.addEventListener("click", () => { flState.page += 1; renderFlRecords(); });

    async function loadProjectFilesFor(fileIds) {
        projectFilesById = {};
        const uniqueIds = [...new Set(fileIds.filter(Boolean))];
        if (!uniqueIds.length) return;

        const { data, error } = await window.supabaseClient
            .from(PROJECT_FILES_TABLE)
            .select("id, storage_path, bucket, file_name")
            .in("id", uniqueIds);

        if (error) {
            console.error("Failed to load filed documents:", error);
            return;
        }

        (data || []).forEach(file => { projectFilesById[file.id] = file; });
    }

    async function loadIncidentReportsFor(incidentReportIds) {
        incidentReportsById = {};
        const uniqueIds = [...new Set(incidentReportIds.filter(Boolean))];
        if (!uniqueIds.length) return;

        const { data, error } = await window.supabaseClient
            .from(IR_TABLE)
            .select("id, ir_number, project_file_id")
            .in("id", uniqueIds);

        if (error) {
            console.error("Failed to load linked incident reports:", error);
            return;
        }

        (data || []).forEach(ir => { incidentReportsById[ir.id] = ir; });
    }

    function trailingIdNumber(idText) {
        const match = /(\d+)\s*$/.exec(idText || "");
        return match ? parseInt(match[1], 10) : -Infinity;
    }

    function sortByIdNumberDesc(rows, numberOf) {
        return [...rows].sort((a, b) => numberOf(b) - numberOf(a));
    }

    async function loadFormLogsData(projectId) {
        const [vpoResult, bcResult, irResult] = await Promise.all([
            window.supabaseClient
                .from(VPO_TABLE)
                .select("*")
                .eq("project_id", projectId),
            window.supabaseClient
                .from(BC_TABLE)
                .select("*")
                .eq("project_id", projectId),
            window.supabaseClient
                .from(IR_TABLE)
                .select("*")
                .eq("project_id", projectId)
                .eq("status", "approved"),
        ]);

        if (vpoResult.error || bcResult.error || irResult.error) {
            console.error("Failed to load project form logs:", vpoResult.error || bcResult.error || irResult.error);
            showFormLogsLoadFailure();
            return;
        }

        const vpoRows = sortByIdNumberDesc(vpoResult.data || [], r => r.project_total_at_creation ?? trailingIdNumber(r.vpo_number));
        const bcRows = sortByIdNumberDesc(bcResult.data || [], r => trailingIdNumber(r.bc_number));
        const irRows = sortByIdNumberDesc(irResult.data || [], r => trailingIdNumber(r.ir_number));

        shellSourceIdByIrId = {};
        vpoRows.forEach(r => { if (r.incident_report_id) shellSourceIdByIrId[r.incident_report_id] = r.vpo_number; });
        bcRows.forEach(r => { if (r.incident_report_id) shellSourceIdByIrId[r.incident_report_id] = r.bc_number; });

        const incidentReportIds = [
            ...vpoRows.map(r => r.incident_report_id),
            ...bcRows.map(r => r.incident_report_id),
        ];
        await loadIncidentReportsFor(incidentReportIds);

        const fileIds = [
            ...vpoRows.map(r => r.project_file_id),
            ...bcRows.map(r => r.project_file_id),
            ...irRows.map(r => r.project_file_id),
            ...Object.values(incidentReportsById).map(ir => ir.project_file_id),
        ];
        await loadProjectFilesFor(fileIds);

        renderFormLogs(vpoRows, bcRows, irRows);
    }

    ["Vpo", "Bc", "Ir"].forEach(kind => {
        document.getElementById(`formLogs${kind}ShowAllBtn`)?.addEventListener("click", () => openShowAllPopup(kind));
    });
    document.getElementById("formLogsShowAllCloseBtn")?.addEventListener("click", closeShowAllPopup);
    document.getElementById("formLogsShowAllOverlay")?.addEventListener("click", (event) => {
        if (event.target.id === "formLogsShowAllOverlay") closeShowAllPopup();
    });

    function openLegacyWarningPopup() {
        document.getElementById("formLogsLegacyWarningOverlay")?.classList.remove("hidden");
        document.body.classList.add("popup-active");
    }

    function closeLegacyWarningPopup() {
        document.getElementById("formLogsLegacyWarningOverlay")?.classList.add("hidden");
        document.body.classList.remove("popup-active");
    }

    document.getElementById("formLogsSubmitOldFormsBtn")?.addEventListener("click", openLegacyWarningPopup);
    document.getElementById("formLogsLegacyGoBackBtn")?.addEventListener("click", closeLegacyWarningPopup);
    document.getElementById("formLogsLegacyWarningOverlay")?.addEventListener("click", (event) => {
        if (event.target.id === "formLogsLegacyWarningOverlay") closeLegacyWarningPopup();
    });

    let legacyBatchRows = [];
    let legacyBatchRowSeq = 0;

    function resetLegacyBatchState() {
        legacyBatchRows = [];
        const bodyEl = document.getElementById("formLogsLegacyBatchBody");
        if (bodyEl) bodyEl.innerHTML = "";
        const wrapEl = document.getElementById("formLogsLegacyBatchTableWrap");
        if (wrapEl) wrapEl.style.display = "none";
        const messageEl = document.getElementById("formLogsLegacyBatchMessage");
        if (messageEl) { messageEl.textContent = ""; messageEl.className = "auth-message"; }
        const fileInput = document.getElementById("formLogsLegacyFileInput");
        if (fileInput) fileInput.value = "";
        const createAllBtn = document.getElementById("formLogsLegacyCreateAllBtn");
        if (createAllBtn) { createAllBtn.disabled = true; createAllBtn.textContent = "Create All"; }
        const parseBtn = document.getElementById("formLogsLegacyParseBtn");
        if (parseBtn) { parseBtn.disabled = false; parseBtn.textContent = "Read Files"; }
    }

    function openLegacyBatchPopup() {
        closeLegacyWarningPopup();
        resetLegacyBatchState();
        document.getElementById("formLogsLegacyBatchOverlay")?.classList.remove("hidden");
        document.body.classList.add("popup-active");
    }

    function closeLegacyBatchPopup() {
        document.getElementById("formLogsLegacyBatchOverlay")?.classList.add("hidden");
        document.body.classList.remove("popup-active");
    }

    function normalizeForCompare(str) {
        return (str || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    }

    function legacyProjectNameLooksMismatched(guess) {
        const guessNorm = normalizeForCompare(guess);
        const projectNorm = normalizeForCompare(currentProject?.name);
        if (!guessNorm || !projectNorm) return false;
        return !guessNorm.includes(projectNorm) && !projectNorm.includes(guessNorm);
    }

    function buildLegacyBatchRow(result) {
        const rowKey = `legacyRow${legacyBatchRowSeq++}`;

        if (result.error || !result.kind) {
            return { rowKey, file: result.file, fileName: result.fileName, kind: null, status: "error", statusMessage: result.error || "Couldn't read this PDF." };
        }
        if (result.kind === "bc") {
            return { rowKey, file: result.file, fileName: result.fileName, kind: "bc", oldId: result.oldId || "", status: "unsupported", statusMessage: "BC parsing isn't built yet" };
        }

        const mismatch = legacyProjectNameLooksMismatched(result.projectNameGuess);
        const missingCore = !result.vendorName || result.price === null || result.price === undefined || !result.reportDate;
        const notes = [];
        if (mismatch) notes.push(`PDF says "${result.projectNameGuess}" — check this belongs to this project`);
        if (missingCore) notes.push("some fields weren't found, check the blanks");

        return {
            rowKey,
            file: result.file,
            fileName: result.fileName,
            kind: "vpo",
            oldId: result.oldId || "",
            vendorName: result.vendorName || "",
            reportDate: result.reportDate || "",
            buildings: result.buildings || "",
            reasonForReport: result.reasonForReport || "",
            price: result.price ?? null,
            status: (mismatch || missingCore) ? "needs-review" : "ready",
            statusMessage: notes.join(" · "),
        };
    }

    function legacyBatchStatusLabel(row) {
        switch (row.status) {
            case "ready": return "Ready";
            case "needs-review": return row.statusMessage ? `Needs review — ${row.statusMessage}` : "Needs review";
            case "unsupported": return row.statusMessage || "Not supported yet";
            case "error": return row.statusMessage || "Couldn't read this PDF";
            case "creating": return "Creating…";
            case "created": return "Created ✓";
            case "failed": return `Failed — ${row.statusMessage || "please try again"}`;
            default: return "";
        }
    }

    function legacyBatchFieldInputHtml(row, field, type) {
        const value = row[field];
        const displayValue = value === null || value === undefined ? "" : value;
        const disabled = row.status === "creating" || row.status === "created";
        return `<input type="${type}" class="legacy-batch-field-input" data-row-key="${row.rowKey}" data-field="${field}" value="${escapeHtmlFormLogs(displayValue)}" ${type === "number" ? 'step="0.01"' : ""} ${disabled ? "disabled" : ""}>`;
    }

    function legacyBatchRowHtml(row) {
        const kindLabel = row.kind === "vpo" ? "VPO" : row.kind === "bc" ? "BC" : "—";
        const statusHtml = `<span class="legacy-batch-row-status legacy-batch-row-status--${row.status}">${escapeHtmlFormLogs(legacyBatchStatusLabel(row))}</span>`;
        const fileCell = `<td title="${escapeHtmlFormLogs(row.fileName)}">${escapeHtmlFormLogs(truncateFormLogText(row.fileName, 28))}</td>`;

        if (row.kind !== "vpo" && row.kind !== "bc") {
            return `
                <tr data-row-key="${row.rowKey}">
                    ${fileCell}
                    <td>${kindLabel}</td>
                    <td>${escapeHtmlFormLogs(row.oldId || "—")}</td>
                    <td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td>
                    <td>${statusHtml}</td>
                </tr>
            `;
        }

        const vendorCell = row.kind === "bc"
            ? legacyBatchFieldInputHtml(row, "vendorToChargeName", "text")
            : legacyBatchFieldInputHtml(row, "vendorName", "text");
        const vendorCreditCell = row.kind === "bc"
            ? legacyBatchFieldInputHtml(row, "vendorToCrBackName", "text")
            : "—";

        return `
            <tr data-row-key="${row.rowKey}">
                ${fileCell}
                <td>${kindLabel}</td>
                <td>${escapeHtmlFormLogs(row.oldId || "—")}</td>
                <td>${vendorCell}</td>
                <td>${vendorCreditCell}</td>
                <td>${legacyBatchFieldInputHtml(row, "reportDate", "date")}</td>
                <td>${legacyBatchFieldInputHtml(row, "buildings", "text")}</td>
                <td>${legacyBatchFieldInputHtml(row, "reasonForReport", "text")}</td>
                <td>${legacyBatchFieldInputHtml(row, "price", "number")}</td>
                <td>${statusHtml}</td>
            </tr>
        `;
    }

    function legacyRowIsCreatable(row) {
        return (row.kind === "vpo" || row.kind === "bc") && row.status !== "created" && row.status !== "creating";
    }

    function updateLegacyCreateAllButton() {
        const btn = document.getElementById("formLogsLegacyCreateAllBtn");
        if (!btn) return;
        if (btn.textContent === "Create All") btn.disabled = !legacyBatchRows.some(legacyRowIsCreatable);
    }

    function renderLegacyBatchRows() {
        const bodyEl = document.getElementById("formLogsLegacyBatchBody");
        const wrapEl = document.getElementById("formLogsLegacyBatchTableWrap");
        if (!bodyEl) return;

        bodyEl.innerHTML = legacyBatchRows.map(legacyBatchRowHtml).join("");
        if (wrapEl) wrapEl.style.display = legacyBatchRows.length ? "block" : "none";

        bodyEl.querySelectorAll(".legacy-batch-field-input").forEach(input => {
            input.addEventListener("input", () => {
                const row = legacyBatchRows.find(r => r.rowKey === input.dataset.rowKey);
                if (!row) return;
                const field = input.dataset.field;
                row[field] = field === "price" ? (input.value === "" ? null : Number(input.value)) : input.value;
            });
        });

        updateLegacyCreateAllButton();
    }

    function setLegacyBatchRowStatus(rowKey, status, statusMessage) {
        const row = legacyBatchRows.find(r => r.rowKey === rowKey);
        if (row) {
            row.status = status;
            if (statusMessage !== undefined) row.statusMessage = statusMessage;
        }
        const tr = document.querySelector(`#formLogsLegacyBatchBody tr[data-row-key="${rowKey}"]`);
        if (!tr) return;
        const statusCell = tr.children[9];
        if (statusCell) statusCell.innerHTML = `<span class="legacy-batch-row-status legacy-batch-row-status--${status}">${escapeHtmlFormLogs(legacyBatchStatusLabel(row || { status, statusMessage }))}</span>`;
        if (status === "creating" || status === "created") {
            tr.querySelectorAll(".legacy-batch-field-input").forEach(input => { input.disabled = true; });
        }
    }

    async function readSelectedLegacyFiles() {
        const fileInput = document.getElementById("formLogsLegacyFileInput");
        const parseBtn = document.getElementById("formLogsLegacyParseBtn");
        const messageEl = document.getElementById("formLogsLegacyBatchMessage");
        const files = Array.from(fileInput?.files || []);

        if (!files.length) {
            if (messageEl) { messageEl.textContent = "Pick at least one PDF first."; messageEl.className = "auth-message error"; }
            return;
        }
        if (!window.LegacyFormsImport) {
            if (messageEl) { messageEl.textContent = "The PDF reader didn't load. Please refresh and try again."; messageEl.className = "auth-message error"; }
            return;
        }

        if (parseBtn) { parseBtn.disabled = true; parseBtn.textContent = "Reading…"; }
        if (messageEl) { messageEl.textContent = `Reading ${files.length} file${files.length === 1 ? "" : "s"}…`; messageEl.className = "auth-message"; }

        try {
            const results = await Promise.all(files.map(file => window.LegacyFormsImport.parseLegacyForm(file)));
            legacyBatchRows = [...legacyBatchRows, ...results.map(buildLegacyBatchRow)];
            renderLegacyBatchRows();

            const creatableCount = legacyBatchRows.filter(legacyRowIsCreatable).length;
            if (messageEl) {
                messageEl.textContent = creatableCount
                    ? `Read ${files.length} file${files.length === 1 ? "" : "s"} — review the fields below, then Create All.`
                    : `Read ${files.length} file${files.length === 1 ? "" : "s"}, but none could be created — see Status below.`;
                messageEl.className = creatableCount ? "auth-message success" : "auth-message error";
            }
        } catch (error) {
            console.error("Failed to read old form PDFs:", error);
            if (messageEl) { messageEl.textContent = "Something went wrong reading those files. Please try again."; messageEl.className = "auth-message error"; }
        } finally {
            if (parseBtn) { parseBtn.disabled = false; parseBtn.textContent = "Read Files"; }
        }
    }

    function getLegacyStaffProfile() {
        if (window.currentSupabaseProfile) return window.currentSupabaseProfile;
        try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch { return null; }
    }

    function todayIsoDate() {
        return new Date().toISOString().slice(0, 10);
    }

    async function createLegacyVpoFromRow(row) {
        const staff = getLegacyStaffProfile();
        const staffId = staff?.id || staff?.uid || null;
        const staffName = staff?.full_name || staff?.username || "Staff";

        const reportDate = row.reportDate || todayIsoDate();
        const price = (row.price === null || row.price === undefined || row.price === "") ? 0 : Number(row.price);
        const buildings = row.buildings || "N/A";
        const reasonForReport = row.reasonForReport || "N/A";
        const vendorName = row.vendorName || "N/A";

        const { data: insertedIr, error: insertIrError } = await window.supabaseClient
            .from(IR_TABLE)
            .insert({
                project_id: currentProject.id,
                report_date: reportDate,
                price,
                buildings,
                unit_numbers: "N/A",
                person_making_report: "N/A",
                reason_for_report: reasonForReport,
                who_caused_issue: "N/A",
                submitted_by: staffId,
                submitted_by_name: staffName,
                is_legacy_migration: true,
            })
            .select()
            .single();
        if (insertIrError) throw insertIrError;

        let vpoRow;
        try {
            const { data: approvedIr, error: approveError } = await window.supabaseClient
                .rpc("finalize_incident_report_approval", { p_id: insertedIr.id });
            if (approveError) throw approveError;
            const irNumber = approvedIr.ir_number;

            const { error: decisionError } = await window.supabaseClient
                .from(IR_TABLE)
                .update({
                    bc_vpo_decision: "vpo",
                    bc_vpo_decision_at: new Date().toISOString(),
                })
                .eq("id", insertedIr.id);
            if (decisionError) throw decisionError;

            try {
                const reportForPdf = {
                    report_date: reportDate,
                    price,
                    buildings,
                    unit_numbers: "N/A",
                    person_making_report: "N/A",
                    reason_for_report: reasonForReport,
                    change_in_scope: null,
                    who_caused_issue: "N/A",
                    attachments: [],
                };
                const baseBytes = await window.IncidentReportPdf.buildIncidentReportBasePdfBytes(reportForPdf, currentProject, irNumber);
                const irFileName = `Incident Report - ${irNumber}.pdf`;
                const irStoragePath = `${currentProject.id}/construction/incident_report/${Date.now()}-${irFileName}`;

                const { error: irUploadError } = await window.supabaseClient.storage
                    .from(PROJECT_DOCS_BUCKET)
                    .upload(irStoragePath, new Blob([baseBytes], { type: "application/pdf" }), { cacheControl: "3600", upsert: true, contentType: "application/pdf" });
                if (irUploadError) throw irUploadError;

                const { data: irFileRow, error: irFileError } = await window.supabaseClient
                    .from(PROJECT_FILES_TABLE)
                    .insert({
                        project_id: currentProject.id,
                        category: "construction",
                        subfolder: "incident_report",
                        bucket: PROJECT_DOCS_BUCKET,
                        storage_path: irStoragePath,
                        file_name: irFileName,
                        source: "incident_report",
                        incident_report_id: insertedIr.id,
                        uploaded_by_name: staffName,
                    })
                    .select()
                    .single();
                if (irFileError) throw irFileError;

                const { error: irLinkError } = await window.supabaseClient
                    .from(IR_TABLE)
                    .update({ project_file_id: irFileRow.id })
                    .eq("id", insertedIr.id);
                if (irLinkError) throw irLinkError;
            } catch (irPdfErr) {
                console.warn(`Couldn't generate/file a summary Incident Report PDF for the shell IR behind ${row.oldId}:`, irPdfErr);
            }

            const { data: insertedVpo, error: vpoError } = await window.supabaseClient
                .from(VPO_TABLE)
                .insert({
                    incident_report_id: insertedIr.id,
                    project_id: currentProject.id,
                    vpo_number: row.oldId,
                    building_number: buildings,
                    building_seq: null,
                    project_total_at_creation: null,
                    vendor_id: null,
                    vendor_name: vendorName,
                    project_name: currentProject.name || null,
                    report_date: reportDate,
                    unit_numbers: "N/A",
                    person_making_report: "N/A",
                    reason_for_report: reasonForReport,
                    change_in_scope: null,
                    price,
                    created_by_id: staffId,
                    created_by_name: staffName,
                })
                .select()
                .single();
            if (vpoError) throw vpoError;
            vpoRow = insertedVpo;
        } catch (createErr) {
            try {
                await window.supabaseClient.from(IR_TABLE).delete().eq("id", insertedIr.id);
            } catch (cleanupErr) {
                console.error(`Also failed to clean up the stranded shell IR for ${row.oldId}:`, cleanupErr);
            }
            throw createErr;
        }

        try {
            const fileBytes = new Uint8Array(await row.file.arrayBuffer());
            await window.BcVpoDocs.fileExistingDocument("vpo", {
                projectId: currentProject.id,
                recordId: vpoRow.id,
                fileBytes,
                fileName: row.file.name,
                contentType: "application/pdf",
                staffName,
                subSubfolderOverride: "vpo_without_signature",
            });
        } catch (fileErr) {
            console.error(`${row.oldId} was created but its old PDF couldn't be filed:`, fileErr);
            throw new Error(`${row.oldId} was created, but filing its PDF failed: ${fileErr.message || "please retry later from Project Files."}`);
        }

        return vpoRow;
    }

    async function createLegacyBcFromRow(row) {
        const staff = getLegacyStaffProfile();
        const staffId = staff?.id || staff?.uid || null;
        const staffName = staff?.full_name || staff?.username || "Staff";

        const reportDate = row.reportDate || todayIsoDate();
        const price = (row.price === null || row.price === undefined || row.price === "") ? 0 : Number(row.price);
        const buildings = row.buildings || "N/A";
        const reasonForReport = row.reasonForReport || "N/A";
        const vendorToChargeName = row.vendorToChargeName || "N/A";
        const vendorToCrBackName = row.vendorToCrBackName || "N/A";

        const { data: insertedIr, error: insertIrError } = await window.supabaseClient
            .from(IR_TABLE)
            .insert({
                project_id: currentProject.id,
                report_date: reportDate,
                price,
                buildings,
                unit_numbers: "N/A",
                person_making_report: "N/A",
                reason_for_report: reasonForReport,
                who_caused_issue: "N/A",
                submitted_by: staffId,
                submitted_by_name: staffName,
                is_legacy_migration: true,
            })
            .select()
            .single();
        if (insertIrError) throw insertIrError;

        let bcRow;
        try {
            const { data: approvedIr, error: approveError } = await window.supabaseClient
                .rpc("finalize_incident_report_approval", { p_id: insertedIr.id });
            if (approveError) throw approveError;
            const irNumber = approvedIr.ir_number;

            const { error: decisionError } = await window.supabaseClient
                .from(IR_TABLE)
                .update({
                    bc_vpo_decision: "bc",
                    bc_vpo_decision_at: new Date().toISOString(),
                })
                .eq("id", insertedIr.id);
            if (decisionError) throw decisionError;

            try {
                const reportForPdf = {
                    report_date: reportDate,
                    price,
                    buildings,
                    unit_numbers: "N/A",
                    person_making_report: "N/A",
                    reason_for_report: reasonForReport,
                    change_in_scope: null,
                    who_caused_issue: "N/A",
                    attachments: [],
                };
                const baseBytes = await window.IncidentReportPdf.buildIncidentReportBasePdfBytes(reportForPdf, currentProject, irNumber);
                const irFileName = `Incident Report - ${irNumber}.pdf`;
                const irStoragePath = `${currentProject.id}/construction/incident_report/${Date.now()}-${irFileName}`;

                const { error: irUploadError } = await window.supabaseClient.storage
                    .from(PROJECT_DOCS_BUCKET)
                    .upload(irStoragePath, new Blob([baseBytes], { type: "application/pdf" }), { cacheControl: "3600", upsert: true, contentType: "application/pdf" });
                if (irUploadError) throw irUploadError;

                const { data: irFileRow, error: irFileError } = await window.supabaseClient
                    .from(PROJECT_FILES_TABLE)
                    .insert({
                        project_id: currentProject.id,
                        category: "construction",
                        subfolder: "incident_report",
                        bucket: PROJECT_DOCS_BUCKET,
                        storage_path: irStoragePath,
                        file_name: irFileName,
                        source: "incident_report",
                        incident_report_id: insertedIr.id,
                        uploaded_by_name: staffName,
                    })
                    .select()
                    .single();
                if (irFileError) throw irFileError;

                const { error: irLinkError } = await window.supabaseClient
                    .from(IR_TABLE)
                    .update({ project_file_id: irFileRow.id })
                    .eq("id", insertedIr.id);
                if (irLinkError) throw irLinkError;
            } catch (irPdfErr) {
                console.warn(`Couldn't generate/file a summary Incident Report PDF for the shell IR behind ${row.oldId}:`, irPdfErr);
            }

            const { data: insertedBc, error: bcError } = await window.supabaseClient
                .from(BC_TABLE)
                .insert({
                    incident_report_id: insertedIr.id,
                    project_id: currentProject.id,
                    bc_number: row.oldId,
                    vendor_to_charge_id: null,
                    vendor_to_charge_name: vendorToChargeName,
                    vendor_to_cr_back_id: null,
                    vendor_to_cr_back_name: vendorToCrBackName,
                    project_name: currentProject.name || null,
                    report_date: reportDate,
                    price,
                    buildings,
                    unit_numbers: "N/A",
                    person_making_report: "N/A",
                    reason_for_report: reasonForReport,
                    change_in_scope: null,
                    created_by_id: staffId,
                    created_by_name: staffName,
                })
                .select()
                .single();
            if (bcError) throw bcError;
            bcRow = insertedBc;
        } catch (createErr) {
            try {
                await window.supabaseClient.from(IR_TABLE).delete().eq("id", insertedIr.id);
            } catch (cleanupErr) {
                console.error(`Also failed to clean up the stranded shell IR for ${row.oldId}:`, cleanupErr);
            }
            throw createErr;
        }

        try {
            const fileBytes = new Uint8Array(await row.file.arrayBuffer());
            await window.BcVpoDocs.fileExistingDocument("bc", {
                projectId: currentProject.id,
                recordId: bcRow.id,
                fileBytes,
                fileName: row.file.name,
                contentType: "application/pdf",
                staffName,
                subSubfolderOverride: "bc_without_signature",
            });
        } catch (fileErr) {
            console.error(`${row.oldId} was created but its old PDF couldn't be filed:`, fileErr);
            throw new Error(`${row.oldId} was created, but filing its PDF failed: ${fileErr.message || "please retry later from Project Files."}`);
        }

        return bcRow;
    }

    async function runLegacyCreateAll() {
        const btn = document.getElementById("formLogsLegacyCreateAllBtn");
        const messageEl = document.getElementById("formLogsLegacyBatchMessage");
        const creatableRows = legacyBatchRows.filter(legacyRowIsCreatable);
        if (!creatableRows.length || !currentProject?.id) return;

        if (btn) { btn.disabled = true; btn.textContent = "Creating…"; }
        if (messageEl) { messageEl.textContent = `Creating ${creatableRows.length} record${creatableRows.length === 1 ? "" : "s"}…`; messageEl.className = "auth-message"; }

        let successCount = 0;
        let failCount = 0;

        for (const row of creatableRows) {
            setLegacyBatchRowStatus(row.rowKey, "creating");
            try {
                const createFn = row.kind === "bc" ? createLegacyBcFromRow : createLegacyVpoFromRow;
                await createFn(row);
                setLegacyBatchRowStatus(row.rowKey, "created");
                successCount++;
            } catch (error) {
                console.error(`Failed to create migrated ${row.kind === "bc" ? "BC" : "VPO"} for ${row.fileName}:`, error);
                setLegacyBatchRowStatus(row.rowKey, "failed", error.message || "Something went wrong.");
                failCount++;
            }
        }

        if (btn) { btn.textContent = "Create All"; }
        updateLegacyCreateAllButton();

        if (messageEl) {
            messageEl.textContent = failCount
                ? `${successCount} created, ${failCount} failed — see Status below. Fix and click Create All again to retry just those.`
                : `${successCount} record${successCount === 1 ? "" : "s"} created.`;
            messageEl.className = failCount ? "auth-message error" : "auth-message success";
        }

        if (successCount) await loadFormLogsData(currentProject.id);
    }

    document.getElementById("formLogsLegacyContinueBtn")?.addEventListener("click", openLegacyBatchPopup);
    document.getElementById("formLogsLegacyBatchCloseBtn")?.addEventListener("click", closeLegacyBatchPopup);
    document.getElementById("formLogsLegacyBatchBackBtn")?.addEventListener("click", closeLegacyBatchPopup);
    document.getElementById("formLogsLegacyBatchOverlay")?.addEventListener("click", (event) => {
        if (event.target.id === "formLogsLegacyBatchOverlay") closeLegacyBatchPopup();
    });
    document.getElementById("formLogsLegacyParseBtn")?.addEventListener("click", readSelectedLegacyFiles);
    document.getElementById("formLogsLegacyCreateAllBtn")?.addEventListener("click", runLegacyCreateAll);

    window.addEventListener("project-shell:ready", async (event) => {
        const { project, error } = event.detail;
        currentProject = project;

        const heroNameEl = document.getElementById("formLogsHeroName");

        if (error || !project) {
            setFormLogsPageMessage("No project selected. Pick one from Project Overview.", "error");
            showFormLogsLoadFailure();
            return;
        }

        if (heroNameEl) heroNameEl.textContent = `Form Logs — ${project.name || "Untitled project"}`;
        const kicker = document.getElementById("flProjectKicker");
        if (kicker) kicker.textContent = project.name || "Project";
        const sub = document.getElementById("flOverviewSub");
        if (sub) sub.textContent = `View and manage project form submissions for ${project.name || "this project"}.`;

        const startView = new URLSearchParams(window.location.search).get("view");
        await loadFormLogsData(project.id);
        if (FL_KINDS[startView]) flSetView(startView);
    });
})();
