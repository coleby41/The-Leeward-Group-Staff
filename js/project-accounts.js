/* ===========================================================
   PROJECT › ACCOUNTS (pages/project-accounts.html)
   Redesign, Coleby 2026-10-31. Two tabs:

   Vendors — locked until every cost code on the Bids page is awarded
     (2026-11-27; Utility Accounts stays open). Every vendor tied to this project (awarded a bid, added in
     Manage Projects, has an invoice here, or invited to bid), from the
     project_vendors() SQL function. Each row shows:
       Contract  this job only (project_vendor_contracts). Staff upload it
                 here; the vendor signs it in the Vendor Portal. Staff can
                 also upload an already-signed copy, or mark it not needed.
       W-9       from the vendor record (Companies.W9FilePath) — same on
                 every job.
       COI       this job's COI PDF (bid_invites / vendor_project_assignments
                 coi_file_id) plus the company's COI expiration date.
     Invited-to-bid vendors are grayed out ("Pending award").
     Clicking a row opens the vendor popup (#vendorDocsOverlay).

   Utility Accounts — water, sewer, electric … (project_utility_accounts)
     with account #, phone, service address, meter #, status and dates.

   Release to vendor (2026-12-10): once Contract, W-9 and COI are done
     ("Cleared for site"), staff open the project for the vendor in the
     Vendor Portal (bid-invites "paperwork_release"). Vendors waiting on
     Leeward can "Request an update" from the portal; that shows here.
     Needs sql/supabase-vendor-update-requests.sql.

   Contract Builder (2026-11-19, js/contract-builder.js): "Generate contract"
     builds Leeward's subcontract from the project + vendor, sends it to the
     Vendor Portal (vendor initials every page + signs), then the project's
     Project Manager signs for Leeward here ("Sign for Leeward").

   Needs sql/supabase-project-accounts-vendors-setup.sql and
   sql/supabase-contract-builder-setup.sql.
   Views open in the portal (window.FilePreview), never a new tab.
=========================================================== */
(function () {
    "use strict";

    const UTILITY_ACCOUNTS_TABLE = "project_utility_accounts";
    const CONTRACTS_TABLE = "project_vendor_contracts";
    const PROJECT_FILES_TABLE = "project_files";
    const DOCS_BUCKET = "project-documents";
    const W9_BUCKET = "company-w9s";
    const CONTRACT_CATEGORY = "contracts_procurement";
    const CONTRACT_SUBFOLDER = "vendors";
    const LINK_SECONDS = 60 * 5;

    const UTILITY_TYPES = [
        { key: "water", label: "Water" },
        { key: "sewer", label: "Sewer" },
        { key: "electric", label: "Electric" },
        { key: "gas", label: "Gas" },
        { key: "trash", label: "Trash" },
        { key: "internet", label: "Internet" },
        { key: "cable", label: "Cable" },
        { key: "other", label: "Other" }
    ];
    const UTILITY_STATUS = {
        active: { label: "Active", cls: "pav-status--active" },
        transferred: { label: "Transferred", cls: "pav-status--moved" },
        closed: { label: "Closed", cls: "pav-status--closed" }
    };
    const SOURCE_LABELS = { awarded: "Awarded", assigned: "Manage Projects", invoice: "Invoice only", invited: "Invited to bid" };

    let currentProject = null;
    let vendors = [];          // project_vendors() rows
    let contracts = [];        // project_vendor_contracts rows for this project
    let contractFiles = {};    // project_files rows by id (contract + signed copies)
    let reviews = new Map();   // project_vendor_reviews by company_id (release + update requests)
    let utilityAccounts = [];
    let openVendorId = null;   // company_id shown in the vendor popup
    let iAmProjectManager = false; // can sign generated contracts for Leeward
    let busy = false;
    let editingUtilityAccountId = null;
    let pendingDelete = null;
    let pendingDeleteName = "";
    const revealed = new Set(); // utility account ids whose number is shown

    /* ---------- helpers ---------- */

    const $ = id => document.getElementById(id);

    function esc(str) {
        const d = document.createElement("div");
        d.textContent = str ?? "";
        return d.innerHTML;
    }

    function db() { return window.supabaseClient; }

    function getStaffProfile() {
        return window.currentSupabaseProfile
            || (() => { try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch { return null; } })();
    }
    function getStaffName() {
        const p = getStaffProfile();
        return (p && (p.full_name || p.username)) || "Staff";
    }
    function getStaffId() {
        const p = getStaffProfile();
        return p?.id || null;
    }
    function can(key) {
        return window.Permissions ? window.Permissions.hasPermission(key) : true;
    }

    function setPageMessage(text, type) {
        const el = $("accountsPageMessage");
        if (!el) return;
        if (!text) { el.style.display = "none"; return; }
        el.textContent = text;
        el.className = `workbook-page-message ${type || ""}`.trim();
        el.style.display = "block";
        if (type === "success") {
            setTimeout(() => { el.style.display = "none"; }, 4000);
            window.showToast?.(text);
        }
    }

    function setPopupMessage(text, type) {
        const el = $("vendorDocsMessage");
        if (!el) return;
        el.textContent = text || "";
        el.className = `auth-message ${type || ""}`.trim();
    }

    // Dates: timestamps → local day; "YYYY-MM-DD" stays that day (no UTC shift).
    function fmtDay(value) {
        if (!value) return "";
        const s = String(value);
        const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00`) : new Date(s);
        if (isNaN(d)) return s;
        return d.toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "2-digit" });
    }
    function isPast(dateStr) {
        if (!dateStr) return false;
        const today = new Date(); today.setHours(0, 0, 0, 0);
        return new Date(`${String(dateStr).slice(0, 10)}T12:00:00`) < today;
    }

    const chevron = `<svg aria-hidden="true" width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>`;

    // A status badge. tone: ok | missing | warn | bad | na
    function badge(text, tone, withChevron) {
        const cls = {
            ok: "",
            missing: "doc-badge-trigger--missing",
            warn: "doc-badge-trigger--expiring",
            bad: "doc-badge-trigger--expired",
            na: "pav-badge--na"
        }[tone] || "";
        return `<span class="doc-badge-trigger ${cls}">${esc(text)}${withChevron ? chevron : ""}</span>`;
    }

    /* ---------- status for each document ---------- */

    function isPending(v) {
        // Only invited to bid (no award, not added, no invoice) → grayed out.
        return v.sources.length === 1 && v.sources[0] === "invited";
    }
    function needsPaperwork(v) {
        // Contract + COI are asked for once a vendor is actually working the job.
        return v.sources.includes("awarded") || v.sources.includes("assigned");
    }
    function contractFor(v) {
        return contracts.find(c => String(c.company_id) === String(v.company_id)) || null;
    }

    function contractStatus(v) {
        if (isPending(v)) return { text: "Pending", tone: "na", meta: "Not awarded yet" };
        const c = contractFor(v);
        if (v.contract_exempt && !c?.signed_file_id) return { text: "Exempt", tone: "na", meta: "Vendor record" };
        if (c?.not_needed) return { text: "Not needed", tone: "na", meta: "" };
        if (c?.countersigned_file_id) return { text: "Signed", tone: "ok", meta: `Fully signed ${fmtDay(c.countersigned_at)}` };
        if (c?.generated && c?.signed_file_id) return { text: "Waiting on PM", tone: "warn", meta: `Vendor signed ${fmtDay(c.signed_at)}` };
        if (c?.signed_file_id) return { text: "Signed", tone: "ok", meta: `Signed ${fmtDay(c.signed_at)}${c.signed_in_portal ? " in portal" : ""}` };
        if (c?.file_id) return { text: "Waiting on signature", tone: "warn", meta: `Sent ${fmtDay(c.updated_at || c.created_at)}` };
        if (c?.builder_status === "not_completed") return { text: "Not completed", tone: "missing", meta: "Contract draft" };
        if (c?.builder_status === "ready") return { text: "Ready to send", tone: "warn", meta: "Contract draft" };
        if (!needsPaperwork(v)) return { text: "Not needed", tone: "na", meta: "" };
        return { text: "Missing", tone: "missing", meta: "Upload contract" };
    }

    function w9Status(v) {
        if (v.w9_exempt) return { text: "Exempt", tone: "na", meta: "" };
        if (v.w9_file_path) return { text: "On file", tone: "ok", meta: v.w9_updated_at ? `Updated ${fmtDay(v.w9_updated_at)}` : "" };
        return { text: "Missing", tone: "missing", meta: "Not on vendor record" };
    }

    // COI for this project (2026-11-30): the certificates' General Liability
    // dates against the vendor's work dates. See js/coi-coverage.js.
    function coiStatus(v) {
        if (coi.ready) {
            if (v.coi_exempt) return { text: "Exempt", tone: "na", meta: v.coi_exempt_by ? `Marked by ${v.coi_exempt_by}` : "" };
            if (isPending(v)) return { text: "Pending", tone: "na", meta: "Not awarded yet" };
            const certs = certsFor(v);
            if (!certs.length && !needsPaperwork(v)) return { text: "Not needed", tone: "na", meta: "" };
            if (!certs.length && v.coi_requested_at) return { text: "Requested", tone: "warn", meta: `Asked ${fmtDay(v.coi_requested_at)}` };
            const st = window.CoiCoverage.projectStatus(certs, workFor(v), false);
            return { text: st.label, tone: st.tone, meta: st.note };
        }
        return oldCoiStatus(v);
    }

    function oldCoiStatus(v) {
        const dateNote = v.coi_expires_on ? `${isPast(v.coi_expires_on) ? "Expired" : "Expires"} ${fmtDay(v.coi_expires_on)}` : "No company COI date";
        if (v.coi_exempt) return { text: "Exempt", tone: "na", meta: "" };
        if (isPending(v)) return { text: "Pending", tone: "na", meta: "Not awarded yet" };
        if (v.coi_expires_on && isPast(v.coi_expires_on)) return { text: "Expired", tone: "bad", meta: dateNote };
        if (v.coi_file_id) return { text: "Received", tone: "ok", meta: dateNote };
        if (!needsPaperwork(v)) return { text: "Not needed", tone: "na", meta: v.coi_expires_on ? `Company COI ${dateNote.toLowerCase()}` : "" };
        if (v.coi_requested_at) return { text: "Requested", tone: "warn", meta: `Asked ${fmtDay(v.coi_requested_at)} · ${dateNote.toLowerCase()}` };
        return { text: "Missing", tone: "missing", meta: dateNote };
    }

    function needsAttention(v) {
        if (isPending(v)) return false;
        return [contractStatus(v), w9Status(v), coiStatus(v)].some(s => s.tone === "missing" || s.tone === "bad" || s.tone === "warn");
    }

    /* ---------- load ---------- */

    let coi = { ready: false, certs: new Map(), work: new Map() };
    const certsFor = v => coi.certs.get(String(v.company_id)) || [];
    const workFor = v => coi.work.get(String(v.company_id)) || null;

    async function loadVendors() {
        const [vRes, cRes] = await Promise.all([
            db().rpc("project_vendors", { p_project_id: currentProject.id }),
            db().from(CONTRACTS_TABLE).select("*").eq("project_id", currentProject.id)
        ]);
        if (vRes.error) {
            console.error("project_vendors failed:", vRes.error);
            setPageMessage("Couldn't load this project's vendors. (Has sql/supabase-project-accounts-vendors-setup.sql been run?)", "error");
        }
        if (cRes.error) console.error("Failed to load contracts:", cRes.error);
        vendors = (vRes.data || []).map(v => ({ ...v, sources: v.sources || [] }));
        // Vendor-wide contract exemption (vendor record, 2026-11-19).
        const ids = vendors.map(v => v.company_id);
        if (ids.length) {
            // COIExemptBy exists once sql/supabase-coi-coverage-setup.sql has run.
            let { data: ex, error: exError } = await db().from("Companies").select("id, ContractExempt, COIExemptBy").in("id", ids);
            if (exError) ({ data: ex, error: exError } = await db().from("Companies").select("id, ContractExempt").in("id", ids));
            if (exError) console.warn("Couldn't load contract exemptions:", exError);
            const exempt = new Set((ex || []).filter(r => r.ContractExempt).map(r => String(r.id)));
            const exemptBy = new Map((ex || []).map(r => [String(r.id), r.COIExemptBy || null]));
            vendors.forEach(v => { v.contract_exempt = exempt.has(String(v.company_id)); v.coi_exempt_by = exemptBy.get(String(v.company_id)) || null; });
        }
        contracts = cRes.data || [];
        // Vendor Portal release + "Request an update" (2026-12-10). Staff
        // without Bid Invites access can't read this; the page still works.
        const rv = await db().from("project_vendor_reviews").select("*").eq("project_id", currentProject.id);
        if (rv.error) console.warn("Couldn't load vendor releases:", rv.error.message);
        reviews = new Map((rv.data || []).map(r => [String(r.company_id), r]));
        // Certificates + work dates (sql/supabase-coi-coverage-setup.sql, 2026-11-30).
        coi = window.CoiCoverage ? await window.CoiCoverage.loadProject(currentProject.id) : { ready: false, certs: new Map(), work: new Map() };

        const fileIds = [...new Set(contracts.flatMap(c => [c.file_id, c.signed_file_id, c.countersigned_file_id]).filter(Boolean))];
        contractFiles = {};
        if (fileIds.length) {
            const { data, error } = await db().from(PROJECT_FILES_TABLE).select("id, file_name, bucket, storage_path, created_at, uploaded_by_name").in("id", fileIds);
            if (error) console.error("Failed to load contract files:", error);
            (data || []).forEach(f => { contractFiles[f.id] = f; });
        }
    }

    // Only the project's Project Manager signs generated contracts for Leeward.
    async function loadPmRole() {
        try {
            const { data: u } = await db().auth.getUser();
            if (!u?.user) return;
            const { data } = await db().from("project_members").select("user_id")
                .eq("project_id", currentProject.id).eq("role", "project_manager").eq("user_id", u.user.id);
            iAmProjectManager = Boolean(data && data.length);
        } catch (err) { console.warn("Couldn't check the Project Manager role:", err); }
    }

    async function loadUtilities() {
        const { data, error } = await db().from(UTILITY_ACCOUNTS_TABLE).select("*").eq("project_id", currentProject.id).order("created_at", { ascending: true });
        if (error) console.error("Failed to load utility accounts:", error);
        utilityAccounts = data || [];
    }

    /* ---------- Vendors tab ---------- */

    function filteredVendors() {
        const q = ($("vendorsSearchInput")?.value || "").trim().toLowerCase();
        const source = $("vendorsSourceFilter")?.value || "";
        const attention = $("vendorsAttentionFilter")?.value === "attention";
        return vendors.filter(v => {
            if (source && !v.sources.includes(source)) return false;
            if (attention && !needsAttention(v)) return false;
            if (q && !`${v.company_name} ${v.scope || ""}`.toLowerCase().includes(q)) return false;
            return true;
        }).sort((a, b) => Number(isPending(a)) - Number(isPending(b)) || String(a.company_name).localeCompare(String(b.company_name)));
    }

    function renderStats() {
        const active = vendors.filter(v => !isPending(v));
        $("statVendors").textContent = vendors.length;
        $("statContracts").textContent = active.filter(v => ["missing", "warn"].includes(contractStatus(v).tone)).length;
        $("statW9").textContent = active.filter(v => w9Status(v).tone === "missing").length;
        $("statCoi").textContent = active.filter(v => ["missing", "warn", "bad"].includes(coiStatus(v).tone)).length;
        $("vendorsTabCount").textContent = vendors.length;
    }

    function cell(status) {
        return `<div class="pav-cell">${badge(status.text, status.tone, true)}${status.meta ? `<span class="pav-sub">${esc(status.meta)}</span>` : ""}</div>`;
    }

    // "Cleared for Site" — worked out, never set by hand (Coleby, 2026-10-31).
    // Yes only when all three are done for this project:
    //   Contract  signed, marked "Not needed" on this vendor, or the vendor is
    //             contract exempt (vendor record)
    //   W-9       on the vendor record, or the vendor is W-9 exempt
    //   COI       this project's COI PDF received and the company COI date
    //             not expired, or the vendor is COI exempt
    // Invited-to-bid (not awarded) vendors are never cleared.
    function siteClearance(v) {
        const missing = [];
        if (isPending(v)) return { yes: false, missing: ["Not awarded yet"] };
        if (coi.ready && window.CoiCoverage.isDay(workFor(v)?.work_completed_on)) return { yes: false, done: true, missing: [] };
        const c = contractFor(v);
        if (!(c?.signed_file_id || c?.not_needed || v.contract_exempt)) missing.push("Contract");
        if (!(v.w9_file_path || v.w9_exempt)) missing.push("W-9");
        // With certificates on (2026-11-30): a verified COI has to cover today.
        const coiOk = v.coi_exempt || (coi.ready
            ? Boolean(window.CoiCoverage.covering(certsFor(v), window.CoiCoverage.today()))
            : (v.coi_file_id && !(v.coi_expires_on && isPast(v.coi_expires_on))));
        if (!coiOk) missing.push("COI");
        return { yes: missing.length === 0, missing };
    }

    function siteClearedPill(v) {
        const s = siteClearance(v);
        if (s.done) return `<span class="pav-onsite pav-onsite--done" title="Work complete ${esc(window.CoiCoverage.fmt(workFor(v).work_completed_on))}">Done</span>`;
        const tip = s.yes ? "Contract, W-9 and COI are all done" : `Still needed: ${s.missing.join(", ")}`;
        return `<span class="pav-onsite ${s.yes ? "pav-onsite--yes" : ""}" title="${esc(tip)}">${s.yes ? "Yes" : "No"}</span>`;
    }

    /* ---------- Vendor Portal release (2026-12-10) ---------- */

    const reviewFor = v => reviews.get(String(v.company_id)) || null;
    const isReleased = v => Boolean(reviewFor(v)?.approved_at);
    // The vendor asked for an update since Leeward last decided anything.
    function updateRequested(v) {
        const r = reviewFor(v);
        if (!r?.update_requested_at || r.approved_at) return null;
        if (r.decided_at && r.decided_at > r.update_requested_at) return null;
        return r.update_requested_at;
    }
    const canRelease = () => can("projects.manage_bid_invites");
    function releaseReady(v) {
        return !isPending(v) && needsPaperwork(v) && !isReleased(v) && siteClearance(v).yes;
    }

    function releaseSection(v) {
        if (isPending(v) || !needsPaperwork(v)) return "";
        const r = reviewFor(v);
        const asked = updateRequested(v);
        const askedNote = asked ? `<p class="pav-release-ask">${esc(r.update_requested_by_name || "The vendor")} asked for an update on ${esc(fmtDay(asked))}.</p>` : "";
        if (r?.approved_at) {
            return `<div class="pav-release pav-release--done">
                <strong>Released to vendor</strong>
                <p class="pav-note">Opened in their Vendor Portal ${esc(fmtDay(r.approved_at))}${r.decided_by_name ? ` by ${esc(r.decided_by_name)}` : ""}.</p>
            </div>`;
        }
        const site = siteClearance(v);
        if (!site.yes) {
            return `<div class="pav-release">${askedNote}
                <strong>Release to vendor</strong>
                <p class="pav-note">${site.done ? "Work is marked complete on this project." : `You can release this vendor once the contract, W-9 and COI are done. Still needed: ${esc(site.missing.join(", "))}.`}</p>
            </div>`;
        }
        return `<div class="pav-release pav-release--ready">${askedNote}
            <strong>Release to vendor</strong>
            <p class="pav-note">The contract, W-9 and COI are all done. Releasing opens this project in their Vendor Portal and emails them.</p>
            ${canRelease()
                ? `<div class="pav-btn-row"><button type="button" class="auth-button" data-release-vendor="${esc(v.company_id)}">Release to vendor</button></div>`
                : `<p class="pav-note">Ask someone who can manage bid invites to release them.</p>`}
        </div>`;
    }

    async function releaseVendor(btn) {
        if (busy) return;
        if (btn.dataset.confirm !== "1") { btn.dataset.confirm = "1"; btn.textContent = "Tap again to release"; return; }
        const v = vendors.find(x => String(x.company_id) === String(btn.dataset.releaseVendor));
        if (!v) return;
        busy = true;
        btn.disabled = true; btn.textContent = "Releasing…";
        setPopupMessage("");
        try {
            const { data, error } = await db().functions.invoke("bid-invites", { body: { action: "paperwork_release", project_id: currentProject.id, company_id: v.company_id } });
            let message = error?.message;
            if (error) {
                try { const payload = await error.context?.json?.(); if (payload?.error) message = payload.error; } catch { /* keep */ }
            } else if (data && data.ok === false) message = data.error;
            if (message) { setPopupMessage(`Couldn't release: ${message}`, "error"); renderVendorPopup(); return; }
            const old = reviewFor(v) || {};
            reviews.set(String(v.company_id), { ...old, approved_at: data.approved_at, decided_at: data.approved_at, decided_by_name: data.decided_by_name });
            renderVendors();
            renderVendorPopup();
            setPopupMessage(data.emailed ? `Released. ${v.company_name} was emailed that the project is open.` : "Released. The project is open in their Vendor Portal (no portal user to email).", "success");
        } finally { busy = false; }
    }

    function renderVendors() {
        renderStats();
        $("coiReportBtn")?.classList.toggle("hidden", !(coi.ready && window.CoiReport));
        const rows = filteredVendors();
        $("vendorsEmpty").style.display = rows.length ? "none" : "block";
        if (!vendors.length) $("vendorsEmpty").textContent = "No vendors on this project yet. Vendors show up here once they're awarded a bid, added in Manage Projects on the vendor page, invited to bid, or have an invoice on this job.";
        else if (!rows.length) $("vendorsEmpty").textContent = "No vendors match these filters.";

        $("vendorsList").innerHTML = rows.map(v => {
            const pending = isPending(v);
            const due = pending && v.bid_due_at ? ` · bid due ${fmtDay(v.bid_due_at)}` : "";
            return `
            <div class="all-files-file-row pav-row${pending ? " pav-row--pending" : ""}" data-vendor="${esc(v.company_id)}">
                <div class="pav-cell">
                    <button type="button" class="pav-name-btn" data-open-vendor="${esc(v.company_id)}">${esc(v.company_name)}</button>
                    <span class="pav-sub">${esc((v.scope || "No scope listed") + due)}</span>
                    ${pending ? `<span class="pav-status pav-status--closed">Pending award</span>` : ""}
                    ${!pending && updateRequested(v) ? `<span class="pav-status pav-status--moved">Asked for an update</span>` : ""}
                    ${!pending && releaseReady(v) ? `<span class="pav-status pav-status--active">Ready to release</span>` : ""}
                </div>
                ${cell(contractStatus(v))}
                ${cell(w9Status(v))}
                ${cell(coiStatus(v))}
                <div class="pav-cell">${siteClearedPill(v)}</div>
                <div class="pav-cell pav-cell--end">
                    <button type="button" class="all-files-file-menu-btn" data-row-menu="${esc(v.company_id)}" aria-haspopup="menu" aria-expanded="false" aria-label="Actions for ${esc(v.company_name)}">
                        <span class="all-files-file-menu-icon"></span>
                    </button>
                </div>
            </div>`;
        }).join("");
    }

    /* ---------- vendor popup ---------- */

    function fileRow(file, label, actionsHtml) {
        return `<div class="pav-file">
            <span class="pav-file-name">${esc(label || file?.file_name || "")}${file?.created_at ? `<span class="pav-sub">Uploaded ${esc(fmtDay(file.created_at))}${file.uploaded_by_name ? ` · ${esc(file.uploaded_by_name)}` : ""}</span>` : ""}</span>
            <div class="pav-btn-row">${actionsHtml}</div>
        </div>`;
    }
    function viewBtns(kind, id) {
        return `<button type="button" class="workbook-btn workbook-btn--preview" data-doc-view="${kind}" data-doc-id="${esc(id)}">View</button>
                <button type="button" class="workbook-btn workbook-btn--download" data-doc-download="${kind}" data-doc-id="${esc(id)}">Download</button>`;
    }

    function contractSection(v) {
        const c = contractFor(v);
        const st = contractStatus(v);
        const original = c?.file_id ? contractFiles[c.file_id] : null;
        const signed = c?.signed_file_id ? contractFiles[c.signed_file_id] : null;
        const pending = isPending(v);

        let body = "";
        if (pending) {
            body = `<p class="pav-note">This vendor hasn't been awarded yet. Upload the contract once they're awarded.</p>`;
        } else if (v.contract_exempt && !signed && !original) {
            body = `<p class="pav-note">This vendor is contract exempt (set on the vendor record), so their contract counts as done on every project.</p>`;
        } else if (c?.not_needed) {
            body = `<p class="pav-note">Marked as not needed for this vendor.</p>
                <div class="pav-btn-row"><button type="button" class="workbook-btn workbook-btn--preview" data-contract-action="needed">Contract is needed</button></div>`;
        } else if (c?.generated && (original || signed)) {
            // Contract Builder contract.
            const full = c.countersigned_file_id ? contractFiles[c.countersigned_file_id] : null;
            const signedOn = c.signed_at ? new Date(c.signed_at).toLocaleString("en-US") : "";
            if (full) {
                body += fileRow(full, full.file_name, viewBtns("file", full.id));
                body += `<p class="pav-note">Signed by ${esc(c.signer_name || "the vendor")}${c.signer_title ? `, ${esc(c.signer_title)}` : ""} on ${esc(signedOn)}, and by ${esc(c.countersigner_name || "the Project Manager")} for Leeward on ${esc(new Date(c.countersigned_at).toLocaleString("en-US"))}.</p>`;
            } else if (signed) {
                body += fileRow(signed, signed.file_name, viewBtns("file", signed.id));
                body += `<p class="pav-note">The vendor initialed every page and signed on ${esc(signedOn)}. Waiting on the Project Manager to sign for Leeward.</p>`;
                body += iAmProjectManager
                    ? `<div class="pav-btn-row"><button type="button" class="auth-button" data-contract-sign>Sign for Leeward</button></div>`
                    : `<p class="pav-note">Only this project's Project Manager can sign it (Project Members).</p>`;
            } else {
                body += fileRow(original, original.file_name, viewBtns("file", original.id));
                body += `<p class="pav-note">Sent. Waiting on the vendor to initial every page and sign it in the Vendor Portal. Their project stays locked until it's signed.</p>`;
            }
            if (!full) body += `<div class="pav-btn-row"><button type="button" class="workbook-btn workbook-btn--preview" data-contract-generate>Edit &amp; send a new version</button></div>`;
        } else if (!original && !signed && window.ContractBuilder) {
            // Nothing sent yet: build it (or upload one made elsewhere).
            const draft = c?.builder_status;
            const missingCount = (c?.builder_missing || []).length;
            body += `<div class="cb-actions">
                ${draft ? `<p class="pav-note">${draft === "ready" ? "Contract draft is ready to send." : `Contract draft — not completed (${missingCount} item${missingCount === 1 ? "" : "s"} missing).`}</p>` : `<p class="pav-note">Build the Leeward subcontract from this project and vendor, with Exhibits B–F attached.</p>`}
                <button type="button" class="auth-button" data-contract-generate>${draft ? "Continue contract" : "Generate contract"}</button>
                <button type="button" class="pav-link-btn" data-contract-upload-toggle>Upload a contract instead</button>
            </div>`;
            body += `<div class="hidden" id="contractUploadWrap">${uploadForm(false)}</div>`;
        } else {
            if (signed) {
                body += fileRow(signed, signed.file_name, viewBtns("file", signed.id));
                if (c.signed_in_portal) body += `<p class="pav-note">Signed in the Vendor Portal by ${esc(c.signer_name || "")}${c.signer_title ? `, ${esc(c.signer_title)}` : ""} on ${esc(new Date(c.signed_at).toLocaleString("en-US"))}.</p>`;
            } else if (original) {
                body += fileRow(original, original.file_name, viewBtns("file", original.id));
                body += `<p class="pav-note">Waiting on the vendor to sign it in the Vendor Portal. Their project stays locked until it's signed.</p>`;
            }
            body += uploadForm(Boolean(original || signed));
            if (window.ContractBuilder && (original || signed)) body += `<div class="pav-btn-row"><button type="button" class="pav-link-btn" data-contract-generate>Generate a contract instead</button></div>`;
        }
        return accRow("contract", "Contract", st, body);
    }

    // The upload form (a contract made outside the portal).
    function uploadForm(hasFile) {
        return `
                <form class="pav-upload" id="contractUploadForm">
                    <label class="auth-field pav-upload-field">${hasFile ? "Upload a new contract" : "Contract PDF"}
                        <input type="file" name="file" accept="application/pdf,.pdf">
                    </label>
                    <label class="pav-check"><input type="checkbox" name="already_signed"> This copy is already signed</label>
                    <div class="pav-btn-row">
                        <button type="submit" class="auth-button" id="contractUploadBtn">Upload Contract</button>
                        ${!hasFile ? `<button type="button" class="workbook-btn workbook-btn--preview" data-contract-action="not_needed">Not needed</button>` : ""}
                    </div>
                </form>`;
    }

    function w9Section(v) {
        const st = w9Status(v);
        const body = v.w9_file_path
            ? fileRow(null, `W-9${v.w9_updated_at ? ` · updated ${fmtDay(v.w9_updated_at)}` : ""}`, viewBtns("w9", v.company_id)) + `<p class="pav-note">From the vendor record, same on every job.</p>`
            : `<p class="pav-note">${v.w9_exempt ? "This vendor is W-9 exempt." : "No W-9 on the vendor record. Add it on the vendor page, or the vendor can upload it in the Vendor Portal."}</p>`;
        return accRow("w9", "W-9", { ...st, meta: st.meta || (v.w9_file_path ? "From the vendor record" : "") }, body);
    }

    function coiSection(v) {
        if (coi.ready) return coiSectionNew(v);
        const st = coiStatus(v);
        const company = v.coi_expires_on ? `Company COI ${isPast(v.coi_expires_on) ? "expired" : "expires"} ${fmtDay(v.coi_expires_on)}` : "No company COI date on file";
        const canRequest = v.awarded_invite_id && can("projects.manage_bid_invites") && !v.coi_exempt;
        let body = "";
        if (v.coi_file_id) {
            body = fileRow(null, v.coi_file_name || "COI", viewBtns("file", v.coi_file_id));
        } else if (v.coi_exempt) {
            body = `<p class="pav-note">This vendor is COI exempt.</p>`;
        } else if (isPending(v)) {
            body = `<p class="pav-note">Asked for once the vendor is awarded.</p>`;
        } else {
            body = `<p class="pav-note">${v.coi_requested_at ? `Asked ${fmtDay(v.coi_requested_at)} · not uploaded yet.` : "Not uploaded yet. The vendor uploads it in the Vendor Portal under My Projects."}</p>`;
        }
        if (canRequest) body += `<div class="pav-btn-row"><button type="button" class="auth-button" data-request-coi="${esc(v.awarded_invite_id)}">${v.coi_requested_at ? "Request COI Again" : "Request COI"}</button></div>`;
        return accRow("coi", "Insurance", st, body);
    }

    // COI section with certificates and work dates (2026-11-30).
    function coiSectionNew(v) {
        const C = window.CoiCoverage;
        const st = coiStatus(v);
        const work = workFor(v);
        const certs = certsFor(v);
        const canVerify = can("projects.manage_bid_invites") || can("vendors.add_edit_vendor");
        const canRequest = v.awarded_invite_id && can("projects.manage_bid_invites") && !v.coi_exempt;
        const site = C.onSite(work);
        const workLine = !work || !work.work_started_on ? "Work dates not set"
            : `On site ${C.fmt(work.work_started_on)} – ${work.work_completed_on ? C.fmt(work.work_completed_on) : "still working"}`;
        const cov = site && certs.length ? C.coverage(certs, site.from, site.to) : null;
        const covLine = !cov ? "" : cov.covered ? `<span class="pav-sub pav-cov pav-cov--ok">Covered every day on site${work.work_completed_on ? "" : " so far"}</span>`
            : `<span class="pav-sub pav-cov pav-cov--gap">Gap: ${esc(C.gapText(cov.gaps))}</span>`;
        const certRow = c => {
            const dates = C.isDay(c.gl_effective_on) && C.isDay(c.gl_expires_on) ? `General Liability ${C.fmt(c.gl_effective_on)} – ${C.fmt(c.gl_expires_on)}` : "Policy dates needed";
            const who = c.status === "verified" ? `Verified${c.verified_by_name ? ` by ${c.verified_by_name}` : ""} ${fmtDay(c.verified_at)}`
                : c.status === "rejected" ? `Sent back${c.reject_reason ? `: ${c.reject_reason}` : ""}`
                : "Not verified yet";
            const tone = c.status === "verified" ? "ok" : c.status === "rejected" ? "bad" : "warn";
            const label = c.status === "verified" ? "Verified" : c.status === "rejected" ? "Sent back" : "Check";
            const acts = (c.file_id ? viewBtns("file", c.file_id) : "")
                + (canVerify && c.status !== "verified" ? `<button type="button" class="workbook-btn workbook-btn--preview" data-coi-verify="${esc(c.id)}">${C.isDay(c.gl_expires_on) ? "Verify dates" : "Enter dates"}</button>` : "")
                + (canVerify && c.status === "pending" ? `<button type="button" class="workbook-btn workbook-btn--preview" data-coi-reject="${esc(c.id)}">Send back</button>` : "")
                + (canVerify && c.status === "verified" ? `<button type="button" class="workbook-btn workbook-btn--preview" data-coi-verify="${esc(c.id)}">Fix dates</button>` : "");
            return `<div class="pav-file pav-cert">
                <span class="pav-file-name">${esc(dates)} ${badge(label, tone)}
                    <span class="pav-sub">Uploaded ${esc(fmtDay(c.uploaded_at))}${c.uploaded_by_name ? ` · ${esc(c.uploaded_by_name)}` : ""} · ${esc(who)}</span></span>
                <div class="pav-btn-row">${acts}</div>
            </div>`;
        };
        let body = `<div class="pav-work">
                <div><strong>${esc(workLine)}</strong>${covLine}</div>
                ${isPending(v) ? "" : `<button type="button" class="workbook-btn workbook-btn--preview" data-coi-work="${esc(v.company_id)}">${work && work.work_started_on ? "Edit work dates" : "Set work dates"}</button>`}
            </div>`;
        if (v.coi_exempt) body += `<p class="pav-note">This vendor is COI exempt${v.coi_exempt_by ? ` (marked by ${esc(v.coi_exempt_by)})` : ""}.</p>`;
        else if (certs.length) body += certs.slice().sort((a, b) => String(b.gl_effective_on || "").localeCompare(String(a.gl_effective_on || ""))).map(certRow).join("") + (certs.length > 1 ? `<p class="pav-note">Every certificate is kept on file for audits.</p>` : "");
        else if (isPending(v)) body += `<p class="pav-note">Asked for once the vendor is awarded.</p>`;
        else body += `<p class="pav-note">${v.coi_requested_at ? `Asked ${fmtDay(v.coi_requested_at)} · not uploaded yet.` : "Not uploaded yet. The vendor uploads it in the Vendor Portal under My Projects."}</p>`;
        // Add a certificate by hand, e.g. an older COI that covered a gap.
        if (canVerify && !v.coi_exempt && !isPending(v)) {
            body += `<div class="pav-add-cert">
                ${cov && !cov.covered ? `<span class="pav-sub">Have a COI that covered ${esc(C.gapText(cov.gaps))}? Add it and the gap closes.</span>` : `<span class="pav-sub">Have another certificate for this project? Add it here.</span>`}
                <button type="button" class="workbook-btn workbook-btn--preview" data-coi-add="1">Add certificate</button>
            </div>`;
        }
        if (canRequest) body += `<div class="pav-btn-row"><button type="button" class="auth-button" data-request-coi="${esc(v.awarded_invite_id)}">${certs.length ? "Request renewed COI" : v.coi_requested_at ? "Request COI Again" : "Request COI"}</button></div>`;
        return accRow("coi", "Insurance", st, body);
    }

    async function coiAction(kind, id) {
        if (busy) return;
        const C = window.CoiCoverage;
        const v = vendors.find(x => String(x.company_id) === String(openVendorId));
        if (!v) return;
        let changed = false;
        if (kind === "add") {
            changed = Boolean(await C.askDates({
                title: "Add a certificate", withFile: true, submit: "Add certificate",
                intro: `Upload a COI for ${v.company_name} on this project and enter its General Liability policy dates (Policy Eff and Policy Exp). It's saved as verified by you.`,
                onSave: (from, to, file) => C.addCertificate({ companyId: v.company_id, companyName: v.company_name, projectId: currentProject.id, file, from, to }),
            }));
        } else if (kind === "work") {
            changed = Boolean(await C.editWork({ companyId: v.company_id, projectId: currentProject.id, title: `${v.company_name} · ${currentProject.name || ""}`, work: workFor(v) }));
        } else {
            const cert = certsFor(v).find(c => String(c.id) === String(id));
            if (!cert) return;
            if (kind === "verify") {
                changed = Boolean(await C.askDates({
                    title: "Verify COI dates",
                    intro: "Open the certificate and check its General Liability policy dates (Policy Eff and Policy Exp). Fix them here if they're wrong, then verify.",
                    from: cert.gl_effective_on, to: cert.gl_expires_on, submit: "Dates match · Verify",
                    onSave: (from, to) => C.verify(cert, from, to),
                }));
            } else if (kind === "reject") {
                const reason = await C.sendBack({ name: `${v.company_name} · uploaded ${fmtDay(cert.uploaded_at)}` });
                if (reason) {
                    const { error } = await C.reject(cert, reason);
                    if (error) { setPopupMessage(error.message, "error"); return; }
                    changed = true;
                }
            }
        }
        if (!changed) return;
        await loadVendors();
        renderVendors();
        renderVendorPopup();
        setPopupMessage(kind === "add" ? "Certificate added." : kind === "work" ? "Work dates saved." : kind === "reject" ? "Sent back. The vendor sees your note in the Vendor Portal." : "COI verified.", "success");
    }

    /* ---------- vendor popup: one row per item, click to open (2026-11-30) ---------- */

    let openSection = null;   // "contract" | "w9" | "coi" | null

    const TONE_TEXT = { ok: "pav-acc-status--ok", warn: "pav-acc-status--warn", bad: "pav-acc-status--bad", missing: "", na: "" };
    function accMark(tone) {
        if (tone === "ok") return `<span class="pav-acc-mark pav-acc-mark--ok"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg></span>`;
        if (tone === "bad") return `<span class="pav-acc-mark pav-acc-mark--bad" aria-hidden="true">!</span>`;
        if (tone === "na") return `<span class="pav-acc-mark pav-acc-mark--na" aria-hidden="true">–</span>`;
        return `<span class="pav-acc-mark ${tone === "warn" ? "pav-acc-mark--warn" : ""}"></span>`;
    }
    function accRow(key, label, st, body) {
        const open = openSection === key;
        return `<div class="pav-acc${open ? " is-open" : ""}">
            <button type="button" class="pav-acc-row" data-acc="${key}" aria-expanded="${open}">
                ${accMark(st.tone)}
                <span class="pav-acc-title">${esc(label)}</span>
                <span class="pav-acc-sum">${esc(st.meta || "")}</span>
                <span class="pav-acc-status ${TONE_TEXT[st.tone] || ""}">${esc(st.text)}</span>
                <svg class="pav-acc-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
            </button>
            ${open ? `<div class="pav-acc-body">${body}</div>` : ""}
        </div>`;
    }
    // Opens on the first item that needs something, or stays closed.
    function defaultSection(v) {
        const items = [["contract", contractStatus(v)], ["w9", w9Status(v)], ["coi", coiStatus(v)]];
        const need = items.find(([, st]) => ["bad", "warn", "missing"].includes(st.tone));
        return need ? need[0] : null;
    }

    function renderVendorPopup() {
        const v = vendors.find(x => String(x.company_id) === String(openVendorId));
        if (!v) { closeVendorPopup(); return; }
        $("vendorDocsTitle").textContent = v.company_name;
        $("vendorDocsSub").textContent = [v.sources.map(s => SOURCE_LABELS[s]).join(" · "), v.scope || ""].filter(Boolean).join(" · ");
        $("vendorDocsVendorLink").href = `/pages/vendor.html?id=${encodeURIComponent(v.company_id)}`;
        const site = siteClearance(v);
        const pill = $("vendorDocsSite");
        if (pill) {
            pill.textContent = isPending(v) ? "Pending award" : site.done ? "Work complete" : site.yes ? "Cleared for site" : "Not cleared for site";
            pill.className = `pav-site-pill ${isPending(v) || site.done ? "" : site.yes ? "pav-site-pill--yes" : "pav-site-pill--no"}`;
        }
        $("vendorDocsBody").innerHTML = `${releaseSection(v)}<div class="pav-acc-list">${contractSection(v)}${w9Section(v)}${coiSection(v)}</div>`;
        $("contractUploadForm")?.addEventListener("submit", uploadContract);
    }

    /* ---------- three-dots menu: what can be done for this vendor right now ---------- */

    let rowMenu = null;
    function closeRowMenu() {
        if (!rowMenu) return;
        rowMenu.el.remove();
        rowMenu.btn.setAttribute("aria-expanded", "false");
        rowMenu = null;
    }
    function rowMenuItems(v) {
        const items = [{ act: "open", label: "Open details", strong: true }];
        if (isPending(v)) return items.concat([{ divider: true }, { act: "vendor", label: "Open vendor page" }]);
        if (releaseReady(v) && canRelease()) items.push({ act: "release", label: "Release to vendor" });
        const certs = coi.ready ? certsFor(v) : [];
        const canVerify = can("projects.manage_bid_invites") || can("vendors.add_edit_vendor");
        if (canVerify && certs.some(c => c.status === "pending")) items.push({ act: "review", label: "Review COI" });
        const ct = contractStatus(v);
        if (ct.tone === "missing") items.push({ act: "contract", label: "Add contract" });
        if (coi.ready) items.push({ act: "work", label: "Set work dates" });
        if (v.awarded_invite_id && can("projects.manage_bid_invites") && !v.coi_exempt) items.push({ act: "request", label: certs.length ? "Request renewed COI" : "Request COI" });
        return items.concat([{ divider: true }, { act: "vendor", label: "Open vendor page" }]);
    }
    function openRowMenu(btn) {
        const id = btn.dataset.rowMenu;
        if (rowMenu && rowMenu.id === id) { closeRowMenu(); return; }
        closeRowMenu();
        const v = vendors.find(x => String(x.company_id) === String(id));
        if (!v) return;
        const el = document.createElement("div");
        el.className = "pav-menu";
        el.setAttribute("role", "menu");
        el.setAttribute("aria-label", `Actions for ${v.company_name}`);
        el.innerHTML = rowMenuItems(v).map(i => i.divider ? `<div class="pav-menu-sep" role="separator"></div>`
            : `<button type="button" role="menuitem" class="pav-menu-item${i.strong ? " pav-menu-item--strong" : ""}" data-menu-act="${i.act}">${esc(i.label)}</button>`).join("");
        document.body.appendChild(el);
        const r = btn.getBoundingClientRect();
        const below = window.innerHeight - r.bottom > el.offsetHeight + 12;
        // Fixed to the window (the page scrolls inside a container); any scroll closes it.
        el.style.top = `${below ? r.bottom + 6 : r.top - el.offsetHeight - 6}px`;
        el.style.left = `${Math.max(8, r.right - el.offsetWidth)}px`;
        btn.setAttribute("aria-expanded", "true");
        rowMenu = { el, btn, id };
        el.addEventListener("click", e => {
            const b = e.target.closest("[data-menu-act]");
            if (!b) return;
            const act = b.dataset.menuAct;
            closeRowMenu();
            rowMenuAction(act, v);
        });
        el.querySelector("button")?.focus();
    }
    function rowMenuAction(act, v) {
        if (act === "vendor") { window.location.href = `/pages/vendor.html?id=${encodeURIComponent(v.company_id)}`; return; }
        if (act === "open") { openVendorPopup(v.company_id); return; }
        if (act === "contract") { openVendorPopup(v.company_id, "contract"); return; }
        if (act === "release") { openVendorPopup(v.company_id, null); return; }
        openVendorPopup(v.company_id, "coi");
        if (act === "request") requestCoi(v.awarded_invite_id);
        if (act === "work") coiAction("work");
        if (act === "review") { const c = certsFor(v).find(x => x.status === "pending"); if (c) coiAction("verify", c.id); }
    }

    function openVendorPopup(companyId, section) {
        openVendorId = companyId;
        const ov = vendors.find(x => String(x.company_id) === String(companyId));
        openSection = section !== undefined ? section : (ov ? defaultSection(ov) : null);
        setPopupMessage("");
        renderVendorPopup();
        $("vendorDocsOverlay").classList.remove("hidden");
    }
    function closeVendorPopup() {
        $("vendorDocsOverlay").classList.add("hidden");
        openVendorId = null;
    }

    /* ---------- contract actions ---------- */

    async function upsertContract(companyId, patch) {
        const existing = contracts.find(c => String(c.company_id) === String(companyId));
        const q = existing
            ? db().from(CONTRACTS_TABLE).update(patch).eq("id", existing.id).select().single()
            : db().from(CONTRACTS_TABLE).insert({ project_id: currentProject.id, company_id: companyId, ...patch }).select().single();
        const { data, error } = await q;
        if (error) throw error;
        contracts = existing ? contracts.map(c => c.id === data.id ? data : c) : [...contracts, data];
        return data;
    }

    async function uploadContract(event) {
        event.preventDefault();
        if (busy) return;
        const v = vendors.find(x => String(x.company_id) === String(openVendorId));
        const form = event.target;
        const file = form.elements.file.files[0];
        const alreadySigned = form.elements.already_signed.checked;
        if (!file) { setPopupMessage("Choose the contract PDF first.", "error"); return; }
        if (!/\.pdf$/i.test(file.name)) { setPopupMessage("The contract has to be a PDF.", "error"); return; }

        busy = true;
        const btn = $("contractUploadBtn");
        btn.disabled = true; btn.textContent = "Uploading…";
        setPopupMessage("");
        try {
            const renamed = new File([file], `contract-${v.company_id}-${file.name}`, { type: file.type || "application/pdf" });
            const path = await window.ProjectFields.uploadFile(currentProject.id, renamed, null, { pathSegments: [CONTRACT_CATEGORY, CONTRACT_SUBFOLDER] });
            const fileName = `${v.company_name} - Contract${alreadySigned ? " (Signed)" : ""} - ${file.name}`.replace(/[\\/]/g, "-").slice(0, 200);
            const { data: fileRowData, error: fileError } = await db().from(PROJECT_FILES_TABLE).insert({
                project_id: currentProject.id, category: CONTRACT_CATEGORY, subfolder: CONTRACT_SUBFOLDER, sub_subfolder: null,
                bucket: DOCS_BUCKET, storage_path: path, file_name: fileName, source: "contract",
                uploaded_by_name: getStaffName()
            }).select("id, file_name, bucket, storage_path, created_at, uploaded_by_name").single();
            if (fileError) throw fileError;
            contractFiles[fileRowData.id] = fileRowData;

            // An uploaded contract replaces any generated one (Contract Builder).
            const base = { file_id: fileRowData.id, not_needed: false, uploaded_by: getStaffId(), uploaded_by_name: getStaffName(),
                generated: false, layout: null, builder_status: null, vendor_initials: null,
                countersigned_file_id: null, countersigned_at: null, countersigner_name: null, countersigner_title: null,
                countersigner_user_id: null, countersigner_ip: null, agreement_date: null };
            const patch = alreadySigned
                ? { ...base, signed_file_id: fileRowData.id, signed_at: new Date().toISOString(), signed_in_portal: false,
                    signer_name: null, signer_title: null, signer_email: null, signer_vendor_user_id: null, signer_ip: null }
                : { ...base, signed_file_id: null, signed_at: null, signed_in_portal: false,
                    signer_name: null, signer_title: null, signer_email: null, signer_vendor_user_id: null, signer_ip: null };
            await upsertContract(v.company_id, patch);
            renderVendors();
            renderVendorPopup();
            setPopupMessage(alreadySigned ? "Signed contract saved." : "Contract uploaded. The vendor can sign it in the Vendor Portal.", "success");
        } catch (err) {
            console.error("Contract upload failed:", err);
            setPopupMessage(err?.message || "Couldn't upload the contract.", "error");
        } finally {
            busy = false;
            if (document.body.contains(btn)) { btn.disabled = false; btn.textContent = "Upload Contract"; }
        }
    }

    async function setContractNeeded(needed) {
        if (busy) return;
        busy = true;
        try {
            await upsertContract(openVendorId, { not_needed: !needed });
            renderVendors();
            renderVendorPopup();
        } catch (err) {
            setPopupMessage(err?.message || "Couldn't save.", "error");
        } finally { busy = false; }
    }

    /* ---------- Contract Builder ---------- */

    async function refreshAfterContract() {
        await loadVendors();
        renderVendors();
        if (openVendorId) renderVendorPopup();
    }

    function openContractBuilder() {
        const v = vendors.find(x => String(x.company_id) === String(openVendorId));
        if (!v || !window.ContractBuilder) return;
        window.ContractBuilder.open(currentProject.id, v, refreshAfterContract);
    }

    function openContractSign() {
        const v = vendors.find(x => String(x.company_id) === String(openVendorId));
        const c = v && contractFor(v);
        if (!c?.signed_file_id || !window.ContractBuilder) return;
        window.ContractBuilder.openSign(currentProject.id, v, refreshAfterContract, {
            vendorNote: `${c.signer_name || ""}${c.signer_title ? `, ${c.signer_title}` : ""} · ${new Date(c.signed_at).toLocaleString("en-US")} · initialed every page`,
            onViewVendorCopy: () => openDoc("file", c.signed_file_id, false)
        });
    }

    /* ---------- request COI (bid-invites › request_coi) ---------- */

    async function requestCoi(inviteId) {
        if (busy) return;
        busy = true;
        setPopupMessage("Sending…");
        try {
            const { data, error } = await db().functions.invoke("bid-invites", { body: { action: "request_coi", invite_id: inviteId } });
            let message = error?.message;
            if (error) {
                try { const payload = await error.context?.json?.(); if (payload?.error) message = payload.error; } catch { /* keep */ }
            } else if (data && data.ok === false) message = data.error;
            if (message) { setPopupMessage(`COI request didn't send: ${message}`, "error"); return; }
            await loadVendors();
            renderVendors();
            renderVendorPopup();
            setPopupMessage("COI requested.", "success");
        } finally { busy = false; }
    }

    /* ---------- view / download (in-portal preview) ---------- */

    async function signedUrl(kind, id, download) {
        if (kind === "w9") {
            const v = vendors.find(x => String(x.company_id) === String(id));
            const name = `${v.company_name} - W-9.pdf`.replace(/[\\/]/g, "-");
            const { data, error } = await db().storage.from(W9_BUCKET).createSignedUrl(v.w9_file_path, LINK_SECONDS, { download: download ? name : undefined });
            if (error) throw error;
            return { url: data.signedUrl, name };
        }
        let f = contractFiles[id];
        if (!f) {
            const { data, error } = await db().from(PROJECT_FILES_TABLE).select("id, file_name, bucket, storage_path").eq("id", id).maybeSingle();
            if (error || !data) throw error || new Error("File not found");
            f = data;
        }
        const { data, error } = await db().storage.from(f.bucket || DOCS_BUCKET).createSignedUrl(f.storage_path, LINK_SECONDS, { download: download ? f.file_name : undefined });
        if (error) throw error;
        return { url: data.signedUrl, name: f.file_name };
    }

    function openDoc(kind, id, download) {
        if (download) {
            signedUrl(kind, id, true)
                .then(r => window.FilePreview.download(r.url, r.name))
                .catch(err => setPopupMessage(err?.message || "Couldn't download the file.", "error"));
            return;
        }
        const v = kind === "w9" ? vendors.find(x => String(x.company_id) === String(id)) : null;
        const name = kind === "w9" ? `${v?.company_name || "Vendor"} - W-9.pdf` : (contractFiles[id]?.file_name || vendors.find(x => x.coi_file_id === id)?.coi_file_name || "Document.pdf");
        window.FilePreview.open({
            name,
            kind: "pdf",
            getUrl: async () => (await signedUrl(kind, id, false)).url,
            getDownloadUrl: async () => (await signedUrl(kind, id, true)).url
        });
    }

    /* ---------- Utility Accounts tab ---------- */

    const UTILITY_ICONS = {
        water: "M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z",
        sewer: "M4 8h10a4 4 0 0 1 4 4v8M4 12h8a2 2 0 0 1 2 2v6M4 6v8",
        electric: "M13 2 4 14h7l-1 8 9-12h-7l1-8z",
        gas: "M12 3c2 3 5 5 5 9a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-8z",
        trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
        internet: "M2 9a15 15 0 0 1 20 0M5 13a10 10 0 0 1 14 0M8.5 16.5a5 5 0 0 1 7 0M12 20h.01",
        cable: "M3 7h18v11H3zM8 21h8M12 3l-3 4M12 3l3 4",
        other: "M4 6h16v12H4zM4 10h16"
    };

    function typeLabel(key) { return (UTILITY_TYPES.find(t => t.key === key) || {}).label || "Other"; }
    function maskNumber(n) { return n ? `•••• ${String(n).slice(-4)}` : "—"; }

    function filteredUtilities() {
        const q = ($("utilityAccountsSearchInput")?.value || "").trim().toLowerCase();
        const type = $("utilityAccountsTypeFilter")?.value || "";
        const status = $("utilityAccountsStatusFilter")?.value || "";
        const order = UTILITY_TYPES.map(t => t.key);
        return utilityAccounts.filter(u => {
            if (type && u.utility_type !== type) return false;
            if (status && (u.status || "active") !== status) return false;
            if (q && ![u.provider_name, u.account_number, u.phone, u.service_address, u.meter_number].filter(Boolean).join(" ").toLowerCase().includes(q)) return false;
            return true;
        }).sort((a, b) => order.indexOf(a.utility_type) - order.indexOf(b.utility_type) || String(a.provider_name).localeCompare(String(b.provider_name)));
    }

    function renderUtilities() {
        $("utilitiesTabCount").textContent = utilityAccounts.length;
        const rows = filteredUtilities();
        $("utilityAccountsEmpty").style.display = rows.length ? "none" : "block";
        $("utilityAccountsEmpty").textContent = utilityAccounts.length ? "No utility accounts match these filters." : "No utility accounts on file yet — add one with \"+ Add Utility Account\" above.";
        $("utilityAccountsList").innerHTML = rows.map(u => {
            const st = UTILITY_STATUS[u.status] || UTILITY_STATUS.active;
            const shown = revealed.has(u.id);
            const endLabel = u.status === "transferred" ? "Transferred" : "Close date";
            return `
            <article class="pd-card pav-util-card">
                <div class="pav-util-head">
                    <div class="pav-util-title">
                        <span class="pav-util-icon pav-util-icon--${esc(u.utility_type)}">
                            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${UTILITY_ICONS[u.utility_type] || UTILITY_ICONS.other}"></path></svg>
                        </span>
                        <div>
                            <span class="pav-util-type">${esc(typeLabel(u.utility_type))}</span>
                            <h3 class="pd-card-title">${esc(u.provider_name)}</h3>
                        </div>
                    </div>
                    <span class="pav-status ${st.cls}">${esc(st.label)}</span>
                </div>
                <dl class="pav-fields">
                    <div><dt>Account #</dt><dd>${esc(shown ? (u.account_number || "—") : maskNumber(u.account_number))}${u.account_number ? ` <button type="button" class="pav-link-btn" data-reveal="${esc(u.id)}">${shown ? "Hide" : "Show"}</button>` : ""}</dd></div>
                    <div><dt>Phone</dt><dd>${u.phone ? `<a class="pav-link" href="tel:${esc(u.phone.replace(/[^0-9+]/g, ""))}">${esc(u.phone)}</a>` : "—"}</dd></div>
                    <div><dt>Service address</dt><dd>${esc(u.service_address || "—")}</dd></div>
                    <div><dt>Meter #</dt><dd>${esc(u.meter_number || "—")}</dd></div>
                    <div><dt>Start date</dt><dd>${esc(fmtDay(u.start_date) || "—")}</dd></div>
                    <div><dt>${endLabel}</dt><dd>${esc(fmtDay(u.close_date) || "—")}</dd></div>
                </dl>
                ${u.notes ? `<p class="pav-note">${esc(u.notes)}</p>` : ""}
                <div class="pav-util-foot">
                    <span class="pav-sub">Added by ${esc(u.created_by_name || "Staff")} · ${esc(fmtDay(u.created_at))}</span>
                    <div class="pav-btn-row">
                        <button type="button" class="workbook-btn workbook-btn--preview" data-util-edit="${esc(u.id)}">Edit</button>
                        <button type="button" class="workbook-btn pav-btn--danger" data-util-delete="${esc(u.id)}">Delete</button>
                    </div>
                </div>
            </article>`;
        }).join("");
    }

    function syncCloseLabel() {
        $("utilityAccountFormCloseLabel").textContent = $("utilityAccountFormStatus").value === "transferred" ? "Transfer date" : "Close date";
    }

    function openUtilityModal(existing) {
        editingUtilityAccountId = existing ? existing.id : null;
        $("utilityAccountModalTitle").textContent = existing ? "Edit Utility Account" : "Add Utility Account";
        $("utilityAccountFormType").value = existing?.utility_type || "water";
        $("utilityAccountFormStatus").value = existing?.status || "active";
        $("utilityAccountFormProvider").value = existing?.provider_name || "";
        $("utilityAccountFormNumber").value = existing?.account_number || "";
        $("utilityAccountFormPhone").value = existing?.phone || "";
        $("utilityAccountFormAddress").value = existing?.service_address || "";
        $("utilityAccountFormMeter").value = existing?.meter_number || "";
        $("utilityAccountFormStart").value = existing?.start_date || "";
        $("utilityAccountFormClose").value = existing?.close_date || "";
        $("utilityAccountFormNotes").value = existing?.notes || "";
        $("utilityAccountFormMessage").textContent = "";
        syncCloseLabel();
        $("utilityAccountModalOverlay").classList.remove("hidden");
        $("utilityAccountFormProvider").focus();
    }
    function closeUtilityModal() {
        $("utilityAccountModalOverlay").classList.add("hidden");
        editingUtilityAccountId = null;
    }

    async function submitUtilityForm(event) {
        event.preventDefault();
        const msg = $("utilityAccountFormMessage");
        const val = id => $(id).value.trim() || null;
        const payload = {
            project_id: currentProject.id,
            utility_type: $("utilityAccountFormType").value,
            status: $("utilityAccountFormStatus").value,
            provider_name: $("utilityAccountFormProvider").value.trim(),
            account_number: val("utilityAccountFormNumber"),
            phone: val("utilityAccountFormPhone"),
            service_address: val("utilityAccountFormAddress"),
            meter_number: val("utilityAccountFormMeter"),
            start_date: val("utilityAccountFormStart"),
            close_date: val("utilityAccountFormClose"),
            notes: val("utilityAccountFormNotes")
        };
        if (!payload.provider_name) { msg.textContent = "Provider name is required."; return; }
        const btn = $("saveUtilityAccountBtn");
        btn.disabled = true;
        const { data, error } = editingUtilityAccountId
            ? await db().from(UTILITY_ACCOUNTS_TABLE).update(payload).eq("id", editingUtilityAccountId).select().single()
            : await db().from(UTILITY_ACCOUNTS_TABLE).insert(payload).select().single();
        btn.disabled = false;
        if (error) { msg.textContent = error.message || "Couldn't save this utility account."; return; }
        utilityAccounts = editingUtilityAccountId ? utilityAccounts.map(u => u.id === data.id ? data : u) : [...utilityAccounts, data];
        closeUtilityModal();
        renderUtilities();
        setPageMessage("Utility account saved.", "success");
    }

    /* ---------- delete confirm (utility accounts) ---------- */

    function deleteReady() {
        const typed = $("deleteRecordConfirmNameInput").value.trim();
        return pendingDeleteName.length > 0 && typed === pendingDeleteName && $("deleteRecordConfirmUnderstandCheckbox").checked;
    }
    function updateDeleteBtn() { $("confirmDeleteRecordBtn").disabled = !deleteReady(); }

    function openDeleteConfirm(id) {
        const u = utilityAccounts.find(x => String(x.id) === String(id));
        if (!u) return;
        pendingDelete = u.id;
        pendingDeleteName = u.provider_name || "";
        $("deleteRecordConfirmName").textContent = pendingDeleteName;
        $("deleteRecordConfirmMessage").textContent = "";
        $("deleteRecordConfirmNameInput").value = "";
        $("deleteRecordConfirmUnderstandCheckbox").checked = false;
        $("deleteRecordConfirmOverlay").classList.remove("hidden");
        updateDeleteBtn();
        $("deleteRecordConfirmNameInput").focus();
    }
    function closeDeleteConfirm() {
        $("deleteRecordConfirmOverlay").classList.add("hidden");
        pendingDelete = null;
        pendingDeleteName = "";
    }
    async function confirmDelete() {
        if (!pendingDelete || !deleteReady()) return;
        const id = pendingDelete;
        const { error } = await db().from(UTILITY_ACCOUNTS_TABLE).delete().eq("id", id);
        if (error) { $("deleteRecordConfirmMessage").textContent = error.message || "Couldn't delete this account."; return; }
        utilityAccounts = utilityAccounts.filter(u => u.id !== id);
        closeDeleteConfirm();
        renderUtilities();
        setPageMessage("Deleted.", "success");
    }

    /* ---------- Vendors locked until every cost code is awarded (2026-11-27) ----------
       Vendors (contracts, W-9s, COIs) unlocks once every cost code still
       showing on the project's Bids page has been awarded, i.e. it's on a
       bid package with status 'awarded'. Codes hidden on that project don't
       count. Utility Accounts is never locked. If the bid tables aren't set
       up yet, nothing is locked. */

    let bidLock = null; // null = unlocked, else { total, awarded, left: [code labels] }

    async function loadBidLock() {
        bidLock = null;
        try {
            // Unlocked early with the password (sql/supabase-accounts-unlock-password.sql).
            const { data: early, error: earlyErr } = await db().from("project_accounts_unlocks")
                .select("unlocked_at, unlocked_by_name").eq("project_id", currentProject.id).maybeSingle();
            if (!earlyErr && early) return;
            const [codesRes, hiddenRes, pkgRes] = await Promise.all([
                db().from("bid_cost_codes").select("code, description, sort_order").eq("active", true).order("sort_order"),
                db().from("bid_project_hidden_codes").select("cost_code").eq("project_id", currentProject.id),
                db().from("bid_packages").select("cost_codes, status").eq("project_id", currentProject.id),
            ]);
            if (codesRes.error || pkgRes.error) return; // bids not set up: don't lock
            const hidden = new Set((hiddenRes.data || []).map(r => r.cost_code));
            const visible = (codesRes.data || []).filter(c => !hidden.has(c.code));
            if (!visible.length) return;
            const awarded = new Set();
            (pkgRes.data || []).forEach(p => { if (p.status === "awarded") (p.cost_codes || []).forEach(c => awarded.add(c)); });
            const left = visible.filter(c => !awarded.has(c.code));
            if (left.length) bidLock = { total: visible.length, awarded: visible.length - left.length, left: left.map(c => `${c.code} ${c.description}`) };
        } catch (err) {
            console.warn("Couldn't check the bids lock:", err);
            bidLock = null;
        }
    }

    function applyBidLock() {
        const panel = $("tabPanelVendors");
        let box = $("vendorsLockedBox");
        const locked = !!bidLock;
        panel.querySelectorAll(":scope > *:not(#vendorsLockedBox)").forEach(el => el.classList.toggle("hidden-by-lock", locked));
        if (!locked) { if (box) box.remove(); $("vendorsTabLock")?.classList.add("hidden"); return; }
        $("vendorsTabLock")?.classList.remove("hidden");
        if (!box) {
            box = document.createElement("div");
            box.id = "vendorsLockedBox";
            box.className = "pav-locked";
            panel.prepend(box);
        }
        const pct = Math.round((bidLock.awarded / bidLock.total) * 100);
        let me = window.currentSupabaseProfile;
        if (!me) { try { me = JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch (e) { me = null; } }
        const first = String((me && (me.full_name || me.username)) || "").split(/\s+/)[0] || "there";
        const left = bidLock.total - bidLock.awarded;
        const say = bidLock.awarded === 0
            ? `Hang tight, ${first}! Nothing's been awarded on ${currentProject.name || "this project"} yet. Once bidding wraps up, I'll open up contracts, W-9s and COIs right here.`
            : `Almost there, ${first}! ${bidLock.awarded} of ${bidLock.total} cost codes are awarded on ${currentProject.name || "this project"}. ${left} to go, then I'll unlock the vendors.`;
        box.innerHTML = `
            <div class="bd-setup-theo"><span class="hc-buddy bd-setup-buddy" data-buddy="cone" data-say="Hi, I'm Theo!"></span><p class="bd-setup-say">${esc(say)}</p></div>
            <h2>Vendors unlock when bidding is done</h2>
            <p>Contracts, W-9s and COIs open up once every cost code on this project's Bids page has been awarded. Hide the codes this job doesn't need there.</p>
            <div class="pav-locked-bar"><span style="width:${pct}%"></span></div>
            <p class="pav-locked-count"><strong>${bidLock.awarded} of ${bidLock.total}</strong> cost codes awarded</p>
            <a class="auth-button pav-locked-btn" href="/pages/project-bids.html?id=${encodeURIComponent(currentProject.id)}">Go to Bids</a>
            <p class="pav-locked-note">Utility Accounts is open any time.</p>
            <button type="button" class="pav-unlock-link" id="vendorsUnlockBtn">Unlock with password</button>`;
        $("vendorsUnlockBtn").addEventListener("click", askUnlockPassword);
        if (window.HelpBuddies) window.HelpBuddies.refresh();
    }

    // Unlock early: the database checks the password (the page never has it)
    // and opens Vendors on this project for everyone.
    function askUnlockPassword() {
        const overlay = document.createElement("div");
        overlay.className = "popup-overlay";
        overlay.id = "unlockOverlay";
        overlay.innerHTML = `
            <div class="popup workbook-popup" role="dialog" aria-modal="true" aria-labelledby="unlockTitle">
                <h2 id="unlockTitle">Unlock Vendors early</h2>
                <form class="auth-form" novalidate>
                    <p class="auth-inline-copy" style="margin:0">This opens contracts, W-9s and COIs on ${esc(currentProject.name || "this project")} for everyone, before bidding is done. Your name is saved with it.</p>
                    <label class="auth-field">Password<input type="password" name="pw" autocomplete="off"></label>
                    <p class="auth-message" id="unlockMsg" role="alert"></p>
                    <div class="popup-buttons">
                        <button type="button" class="auth-button auth-button--secondary" data-unlock-cancel>Cancel</button>
                        <button type="submit" class="auth-button">Unlock</button>
                    </div>
                </form>
            </div>`;
        document.body.appendChild(overlay);
        document.body.classList.add("popup-active");
        const form = overlay.querySelector("form");
        const msg = overlay.querySelector("#unlockMsg");
        const close = () => {
            overlay.remove();
            if (!document.querySelector(".popup-overlay:not(.hidden)")) document.body.classList.remove("popup-active");
        };
        overlay.addEventListener("click", e => { if (e.target === overlay || e.target.closest("[data-unlock-cancel]")) close(); });
        overlay.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
        form.addEventListener("submit", async e => {
            e.preventDefault();
            const btn = form.querySelector("[type=submit]");
            const pw = form.elements.pw.value;
            if (!pw) { msg.textContent = "Enter the password."; msg.className = "auth-message error"; return; }
            btn.disabled = true; btn.textContent = "Checking…";
            const { data, error } = await db().rpc("unlock_project_accounts", { p_project_id: currentProject.id, p_password: pw });
            btn.disabled = false; btn.textContent = "Unlock";
            const text = error ? (/unlock_project_accounts/.test(error.message || "") ? "Run sql/supabase-accounts-unlock-password.sql in Supabase first." : error.message)
                : data === "wrong" ? "That's not the password."
                : data === "wait" ? "Too many wrong tries. Wait 15 minutes and try again."
                : data === "not_set" ? "No password has been set yet. Ask IT to set one."
                : data === "ok" ? "" : "Couldn't unlock.";
            if (text) { msg.textContent = text; msg.className = "auth-message error"; form.elements.pw.select(); return; }
            close();
            await loadBidLock();
            applyBidLock();
            renderVendors();
            setPageMessage("Vendors unlocked for this project.", "success");
        });
        form.elements.pw.focus();
    }

    /* ---------- tabs + wiring ---------- */

    function switchTab(key) {
        document.querySelectorAll("#accountsTabs .dash-tab").forEach(b => b.classList.toggle("active", b.dataset.tab === key));
        document.querySelectorAll(".accounts-tab-panel[data-tab-panel]").forEach(p => p.classList.toggle("hidden", p.dataset.tabPanel !== key));
    }

    function wire() {
        document.querySelectorAll("#accountsTabs .dash-tab").forEach(b => b.addEventListener("click", () => switchTab(b.dataset.tab)));

        const typeSel = $("utilityAccountsTypeFilter");
        typeSel.innerHTML = `<option value="">All types</option>` + UTILITY_TYPES.map(t => `<option value="${t.key}">${t.label}</option>`).join("");
        $("utilityAccountFormType").innerHTML = UTILITY_TYPES.map(t => `<option value="${t.key}">${t.label}</option>`).join("");

        ["vendorsSearchInput", "vendorsSourceFilter", "vendorsAttentionFilter"].forEach(id => {
            $(id).addEventListener("input", renderVendors);
            $(id).addEventListener("change", renderVendors);
        });
        ["utilityAccountsSearchInput", "utilityAccountsTypeFilter", "utilityAccountsStatusFilter"].forEach(id => {
            $(id).addEventListener("input", renderUtilities);
            $(id).addEventListener("change", renderUtilities);
        });

        $("addUtilityAccountBtn").addEventListener("click", () => openUtilityModal(null));
        $("utilityAccountForm").addEventListener("submit", submitUtilityForm);
        $("utilityAccountFormStatus").addEventListener("change", syncCloseLabel);
        $("cancelUtilityAccountBtn").addEventListener("click", closeUtilityModal);
        $("utilityAccountModalOverlay").addEventListener("click", e => { if (e.target === e.currentTarget) closeUtilityModal(); });

        $("coiReportBtn")?.addEventListener("click", () => window.CoiReport && window.CoiReport.openProject(currentProject));
        $("closeVendorDocsBtn").addEventListener("click", closeVendorPopup);
        $("doneVendorDocsBtn").addEventListener("click", closeVendorPopup);
        $("vendorDocsOverlay").addEventListener("click", e => { if (e.target === e.currentTarget) closeVendorPopup(); });

        $("cancelDeleteRecordBtn").addEventListener("click", closeDeleteConfirm);
        $("confirmDeleteRecordBtn").addEventListener("click", confirmDelete);
        $("deleteRecordConfirmOverlay").addEventListener("click", e => { if (e.target === e.currentTarget) closeDeleteConfirm(); });
        $("deleteRecordConfirmNameInput").addEventListener("input", updateDeleteBtn);
        $("deleteRecordConfirmUnderstandCheckbox").addEventListener("change", updateDeleteBtn);

        document.addEventListener("keydown", e => { if (e.key === "Escape" && rowMenu) { const b = rowMenu.btn; closeRowMenu(); b.focus(); } });
        window.addEventListener("resize", closeRowMenu);
        window.addEventListener("scroll", e => { if (rowMenu && !(e.target.closest && e.target.closest(".pav-menu"))) closeRowMenu(); }, true);
        document.addEventListener("click", e => {
            const rm = e.target.closest("[data-row-menu]");
            if (rm) { openRowMenu(rm); return; }
            if (rowMenu && !e.target.closest(".pav-menu")) closeRowMenu();
            const acc = e.target.closest("[data-acc]");
            if (acc) { openSection = openSection === acc.dataset.acc ? null : acc.dataset.acc; renderVendorPopup(); return; }
            const open = e.target.closest("[data-open-vendor]");
            if (open) { openVendorPopup(open.dataset.openVendor); return; }
            const row = e.target.closest(".pav-row[data-vendor]");
            if (row && !e.target.closest("button, a")) { openVendorPopup(row.dataset.vendor); return; }

            const view = e.target.closest("[data-doc-view]");
            if (view) { openDoc(view.dataset.docView, view.dataset.docId, false); return; }
            const dl = e.target.closest("[data-doc-download]");
            if (dl) { openDoc(dl.dataset.docDownload, dl.dataset.docId, true); return; }

            const gen = e.target.closest("[data-contract-generate]");
            if (gen) { openContractBuilder(); return; }
            const sg = e.target.closest("[data-contract-sign]");
            if (sg) { openContractSign(); return; }
            const ut = e.target.closest("[data-contract-upload-toggle]");
            if (ut) { $("contractUploadWrap")?.classList.toggle("hidden"); return; }

            const ca = e.target.closest("[data-contract-action]");
            if (ca) { setContractNeeded(ca.dataset.contractAction === "needed"); return; }
            const rc = e.target.closest("[data-request-coi]");
            if (rc) { requestCoi(rc.dataset.requestCoi); return; }
            const rel = e.target.closest("[data-release-vendor]");
            if (rel) { releaseVendor(rel); return; }
            if (e.target.closest("[data-coi-add]")) { coiAction("add"); return; }
            const cw = e.target.closest("[data-coi-work]");
            if (cw) { coiAction("work"); return; }
            const cv = e.target.closest("[data-coi-verify]");
            if (cv) { coiAction("verify", cv.dataset.coiVerify); return; }
            const cr = e.target.closest("[data-coi-reject]");
            if (cr) { coiAction("reject", cr.dataset.coiReject); return; }

            const rv = e.target.closest("[data-reveal]");
            if (rv) {
                const id = rv.dataset.reveal;
                if (revealed.has(id)) revealed.delete(id); else revealed.add(id);
                renderUtilities();
                return;
            }
            const ed = e.target.closest("[data-util-edit]");
            if (ed) { openUtilityModal(utilityAccounts.find(u => String(u.id) === ed.dataset.utilEdit)); return; }
            const del = e.target.closest("[data-util-delete]");
            if (del) openDeleteConfirm(del.dataset.utilDelete);
        });

        document.addEventListener("keydown", e => {
            if (e.key !== "Escape") return;
            if (!$("sharedFilePreviewOverlay") || $("sharedFilePreviewOverlay").classList.contains("hidden")) {
                closeVendorPopup();
                closeUtilityModal();
                closeDeleteConfirm();
            }
        });
    }

    /* ---------- init ---------- */

    window.addEventListener("project-shell:ready", async (event) => {
        const { project, error } = event.detail;
        if (error || !project) {
            setPageMessage("No project selected. Pick one from Project Overview.", "error");
            $("accountsLoadingState").style.display = "none";
            return;
        }
        currentProject = project;
        wire();
        try { await window.Permissions?.initPermissions?.(); } catch { /* fails open */ }
        await Promise.all([loadVendors(), loadUtilities(), loadPmRole(), loadBidLock()]);
        renderVendors();
        renderUtilities();
        applyBidLock();
        $("accountsLoadingState").style.display = "none";
        $("accountsBody").style.display = "block";
    });
})();
