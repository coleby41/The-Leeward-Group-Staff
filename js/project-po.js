(function () {
    "use strict";

    const $ = id => document.getElementById(id);
    const client = () => window.supabaseClient;
    const BILLED = ["submitted", "pm_approved", "approved", "paid"];

    let project = null;
    let can = { view: false, manage: false, pm_approve: false, acct_approve: false };
    let S = null;
    let openPoId = null;
    let openPrId = null;
    let poFilter = "all";
    let poQuery = "";
    let prFilter = "open";
    const openHist = new Set();
    let editor = null;
    let busy = false;
    let poView = "sov";
    let imp = null;

    function esc(s) { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; }
    const num = v => { const n = parseFloat(String(v ?? "").replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : 0; };
    const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
    function money(n) { return (Number(n) || 0).toLocaleString("en-US", { style: "currency", currency: "USD" }); }
    function signed(n) { return (n < 0 ? "−" : "+") + money(Math.abs(n)); }
    const pct = n => `${Math.round((Number(n) || 0) * 100)}%`;
    function niceDate(iso, year) {
        if (!iso) return "—";
        return new Date(String(iso).length <= 10 ? iso + "T00:00:00" : iso).toLocaleDateString("en-US", year ? { month: "short", day: "numeric", year: "numeric" } : { month: "short", day: "numeric" });
    }
    function toast(text, type) { if (window.showToast) window.showToast(text, { type: type || "success" }); }
    function profile() { if (window.currentSupabaseProfile) return window.currentSupabaseProfile; try { return JSON.parse(localStorage.getItem("staffProfile")); } catch (e) { return null; } }
    const staffName = () => { const p = profile(); return (p && (p.full_name || p.username)) || "Staff"; };
    const staffId = () => { const p = profile(); return (p && p.id) || null; };
    function bar(p, warn) { return `<div class="pov-bar${warn ? " po-bar--warn" : ""}"><span style="width:${Math.max(0, Math.min(100, p * 100))}%"></span></div>`; }

    const PO_STATUS = {
        draft_sov: ["Draft SOV", "po-tag--gray"], sov_sent: ["SOV with vendor", "po-tag--amber"],
        active: ["Billing", "po-tag--blue"], closed: ["Closed", "po-tag--green"], void: ["Void", "po-tag--gray"]
    };
    const PR_STATUS = {
        submitted: ["PM review", "po-tag--amber"], pm_approved: ["Accounting review", "po-tag--blue"],
        approved: ["Approved", "po-tag--blue"], paid: ["Paid", "po-tag--green"],
        rejected: ["Sent back", "po-tag--red"], withdrawn: ["Withdrawn", "po-tag--gray"]
    };
    const tag = ([label, cls]) => `<span class="po-tag ${cls}">${esc(label)}</span>`;

    async function access() {
        try {
            const { data, error } = await client().rpc("po_access", { p_project_id: project.id });
            if (error) { console.warn("[po] po_access:", error.message); return can; }
            return { ...can, ...(data || {}) };
        } catch (e) { return can; }
    }

    async function load() {
        const pid = project.id;
        const [pos, prs, bl, bs] = await Promise.all([
            client().from("purchase_orders").select("*").eq("project_id", pid).order("po_number"),
            client().from("pay_requests").select("*, project_files:invoice_file_id(id, file_name, storage_path, bucket)").eq("project_id", pid).order("submitted_at", { ascending: false }),
            client().from("budget_lines").select("id, description, section_id, sort_order, bid_area_id, bid_cost_code").eq("project_id", pid).order("sort_order"),
            client().from("budget_sections").select("id, name, parent_id, sort_order").eq("project_id", pid).order("sort_order")
        ]);
        for (const r of [pos, prs]) if (r.error) throw r.error;
        const poIds = (pos.data || []).map(p => p.id);
        const prIds = (prs.data || []).map(p => p.id);
        const [lines, changes, prl] = await Promise.all([
            poIds.length ? client().from("po_lines").select("*").in("po_id", poIds).order("sort_order") : { data: [] },
            poIds.length ? client().from("po_line_changes").select("*").in("po_id", poIds).order("created_at") : { data: [] },
            prIds.length ? client().from("pay_request_lines").select("*").in("pay_request_id", prIds) : { data: [] }
        ]);
        for (const r of [lines, changes, prl]) if (r.error) throw r.error;
        const sections = new Map((bs.data || []).map(s => [s.id, s]));
        const sectionPath = id => { const out = []; let s = sections.get(id); while (s) { out.unshift(s.name); s = sections.get(s.parent_id); } return out.join(" › "); };
        const budgetLines = (bl.data || []).map(l => ({ ...l, label: [sectionPath(l.section_id), l.description].filter(Boolean).join(" › ") }));
        const invIds = (pos.data || []).map(p => p.bid_invite_id).filter(Boolean);
        const inv = invIds.length ? await client().from("bid_invites").select("id, bid_amount, awarded_amount").in("id", invIds) : { data: [] };
        const awards = new Map((inv.data || []).map(i => [i.id, i.awarded_amount ?? i.bid_amount]).filter(([, a]) => a != null));
        (pos.data || []).forEach(p => { p.award = awards.has(p.bid_invite_id) ? Number(awards.get(p.bid_invite_id)) : null; });
        S = { pos: pos.data || [], prs: prs.data || [], lines: lines.data || [], changes: changes.data || [], prl: prl.data || [], budgetLines };
        compute();
    }

    function compute() {
        const chByLine = new Map();
        S.changes.forEach(c => { if (!chByLine.has(c.po_line_id)) chByLine.set(c.po_line_id, []); chByLine.get(c.po_line_id).push(c); });
        const prById = new Map(S.prs.map(p => [p.id, p]));
        const billedByLine = new Map();
        S.prl.forEach(l => {
            const pr = prById.get(l.pay_request_id);
            if (!pr || !BILLED.includes(pr.status)) return;
            billedByLine.set(l.po_line_id, (billedByLine.get(l.po_line_id) || 0) + Number(l.amount));
        });
        S.lines.forEach(l => {
            l.history = chByLine.get(l.id) || [];
            l.changeTotal = r2(l.history.reduce((s, c) => s + Number(c.amount), 0));
            l.current = r2(Number(l.original_amount) + l.changeTotal);
            l.billed = r2(billedByLine.get(l.id) || 0);
        });
        S.pos.forEach(p => {
            p.lines = S.lines.filter(l => l.po_id === p.id);
            const money_lines = p.lines.filter(l => !l.is_retention);
            p.prs = S.prs.filter(r => r.po_id === p.id);
            p.original = r2(money_lines.reduce((s, l) => s + Number(l.original_amount), 0));
            p.changeTotal = r2(money_lines.reduce((s, l) => s + l.changeTotal, 0));
            p.current = r2(p.original + p.changeTotal);
            p.billed = r2(money_lines.reduce((s, l) => s + l.billed, 0));
            p.retainageHeld = r2(p.prs.filter(r => BILLED.includes(r.status)).reduce((s, r) => s + Number(r.retainage_amount), 0));
            if (p.kind === "manual" && Number(p.tax_pct)) p.current = r2(p.current * (1 + Number(p.tax_pct) / 100));
        });
    }

    async function reload() {
        try { await load(); }
        catch (e) {
            console.error("[po] load failed:", e);
            $("poRoot").innerHTML = $("prRoot").innerHTML = `<p class="pov-empty">Couldn't load purchase orders. Has sql/supabase-purchase-orders-setup.sql been run?</p>`;
            return;
        }
        render();
    }

    function render() {
        if (!S) return;
        renderPOs();
        renderPRs();
        const waiting = S.prs.filter(r => (r.status === "submitted" && can.pm_approve) || (r.status === "pm_approved" && can.acct_approve)).length;
        const c = $("acctPrCount"); if (c) { c.textContent = waiting; c.hidden = !waiting; }
        const pc = $("acctPoCount"); if (pc) pc.textContent = S.pos.filter(p => !(p.company_id == null && p.title === "Miscellaneous")).length;
        window.dispatchEvent(new CustomEvent("project-po:loaded", { detail: { data: S, can } }));
    }

    function renderPOs() {
        const root = $("poRoot");
        if (openPoId && S.pos.some(p => p.id === openPoId)) { renderPoDetail(root, S.pos.find(p => p.id === openPoId)); return; }
        openPoId = null;
        const counts = { all: S.pos.length, active: 0, sov_sent: 0, draft_sov: 0, closed: 0 };
        S.pos.forEach(p => { if (counts[p.status] != null) counts[p.status]++; });
        const words = poQuery.toLowerCase().split(/\s+/).filter(Boolean);
        const rows = S.pos.filter(p => (poFilter === "all" || p.status === poFilter) &&
            words.every(w => [p.po_number, p.vendor_name, p.title, ...p.lines.map(l => l.cost_code)].join(" ").toLowerCase().includes(w)));
        const committed = S.pos.filter(p => p.status !== "void").reduce((s, p) => s + p.current, 0);
        const filters = [["all", "All"], ["active", "Billing"], ["sov_sent", "SOV with vendor"], ["draft_sov", "Draft SOV"], ["closed", "Closed"]];
        root.innerHTML = `
            <div class="po-head">
                <p class="dr-muted">${money(committed)} committed on ${S.pos.length} purchase order${S.pos.length === 1 ? "" : "s"}</p>
                ${can.manage ? `<div class="po-new-wrap">
                    <button type="button" class="auth-button" data-po="new-award">+ PO from awarded bid</button>
                    <button type="button" class="auth-button auth-button--secondary" data-po="new-excel">+ PO from Excel SOV</button>
                    <button type="button" class="auth-button auth-button--secondary" data-po="new-manual">+ Manual PO</button>
                    <button type="button" class="dr-linkbtn" data-po="templates">Templates</button>
                </div>` : ""}
            </div>
            <div class="acct-toolbar">
                <label class="acct-search"><span class="acct-search-icon" aria-hidden="true"></span>
                    <input type="search" id="poSearch" placeholder="Search PO #, vendor or cost code" aria-label="Search purchase orders" value="${esc(poQuery)}" autocomplete="off"></label>
                <div class="acct-filter" role="group" aria-label="Filter purchase orders">
                    ${filters.map(([k, l]) => `<button type="button" class="acct-filter-btn${poFilter === k ? " is-on" : ""}" data-po="filter" data-k="${k}">${l} <small>${counts[k] || 0}</small></button>`).join("")}
                </div>
            </div>
            ${rows.length ? `<div class="acct-table-wrap"><table class="acct-table po-table">
                <thead><tr><th>PO</th><th>Vendor</th><th class="acct-num">Original</th><th class="acct-num">VPOs / BCs</th><th class="acct-num">Current</th><th>Billed</th><th>Status</th></tr></thead>
                <tbody>${rows.map(p => {
                    const b = p.current ? p.billed / p.current : 0;
                    return `<tr class="po-row" data-po="open" data-id="${p.id}" tabindex="0">
                        <td><strong class="po-link">${esc(p.po_number)}</strong><br><small class="dr-muted">${p.kind === "contract" ? `Contract · SOV ${p.lines.length} line${p.lines.length === 1 ? "" : "s"}` : `Manual · ${p.lines.length} item${p.lines.length === 1 ? "" : "s"}`}</small></td>
                        <td>${esc(p.vendor_name)}<br><small class="dr-muted">${esc(p.title || "")}</small></td>
                        <td class="acct-num">${money(p.original)}</td>
                        <td class="acct-num dr-muted">${p.changeTotal ? signed(p.changeTotal) : "—"}</td>
                        <td class="acct-num"><strong>${money(p.current)}</strong></td>
                        <td><div class="po-billed">${bar(b, b > 0.95)}<small>${pct(b)}</small></div></td>
                        <td>${tag(PO_STATUS[p.status] || [p.status, ""])}</td>
                    </tr>`;
                }).join("")}</tbody></table></div>`
                : `<p class="pov-empty">${S.pos.length ? "No purchase orders match." : "No purchase orders yet. Make one from an awarded bid or an Excel SOV, or a manual PO for an order with no contract."}</p>`}`;
        const s = $("poSearch");
        if (s) s.addEventListener("input", e => { poQuery = e.target.value; const pos = e.target.selectionStart; renderPOs(); const n = $("poSearch"); n.focus(); n.setSelectionRange(pos, pos); });
    }

    function renderPoDetail(root, p) {
        const editable = can.manage && ["draft_sov", "sov_sent"].includes(p.status) && !p.prs.length;
        const isContract = p.kind === "contract";
        const comments = p.lines.filter(l => l.vendor_comment);
        const off = isContract ? awardGap(p) : 0;
        let actions = isContract && p.lines.length ? `<button type="button" class="dr-linkbtn" data-po="exhibit">Preview Exhibit B</button>` : "";
        if (can.manage) {
            if (editable) actions += `<button type="button" class="auth-button auth-button--secondary" data-po="edit-lines">Edit ${isContract ? "SOV" : "items"}</button>`;
            if (p.status === "draft_sov") actions += `<button type="button" class="auth-button" data-po="send">${isContract ? "Send SOV to vendor" : "Send PO to vendor"}</button>`;
            if (p.status === "sov_sent") actions += `<button type="button" class="auth-button" data-po="send">Resend SOV</button>`;
            if (p.status === "active") actions += `<button type="button" class="auth-button auth-button--secondary" data-po="apply-vpo">Apply a VPO</button><button type="button" class="auth-button auth-button--secondary" data-po="apply-bc">Apply a back charge</button><button type="button" class="dr-linkbtn" data-po="adjust">Other change</button><button type="button" class="dr-linkbtn" data-po="close">Close PO</button>`;
            if (["draft_sov", "sov_sent"].includes(p.status) && !p.prs.length) actions += `<button type="button" class="dr-linkbtn dr-danger" data-po="void">Void</button>`;
        }
        const ret = Number(p.retainage_pct);
        const note = {
            draft_sov: isContract ? "Check each line and its budget line, then send it to the vendor. The contract can't be generated until they accept." : "Check the items, then send the PO to the vendor. They bill against these items.",
            sov_sent: `Sent ${niceDate(p.sov_sent_at, true)}${p.sov_sent_by_name ? " by " + esc(p.sov_sent_by_name) : ""}. Waiting for the vendor to accept or comment.`,
            active: isContract && p.sov_accepted_at ? `Vendor accepted the SOV ${niceDate(p.sov_accepted_at, true)}${p.sov_accepted_by_name ? " (" + esc(p.sov_accepted_by_name) + ")" : ""}.` : ""
        }[p.status] || "";
        root.innerHTML = `
            <button type="button" class="dr-back" data-po="back">‹ Purchase orders</button>
            <div class="dr-ed-head">
                <div>
                    <div class="po-title"><h2>${esc(p.po_number)}</h2>${tag(PO_STATUS[p.status] || [p.status, ""])}</div>
                    <p class="dr-muted">${esc(p.vendor_name)}${p.title ? " · " + esc(p.title) : ""} · ${isContract ? "contract PO" : "manual PO"}${ret ? ` · retainage ${ret}%` : ""}</p>
                </div>
                <div class="dr-actions">${actions}</div>
            </div>
            ${note ? `<p class="po-note">${note}</p>` : ""}
            ${off ? `<p class="dr-note"><strong>The SOV doesn't match the award.</strong> It adds up to ${money(p.original)} and the award was ${money(p.award)} (${signed(off)}).</p>` : ""}
            ${comments.length || p.vendor_comment ? `<div class="dr-untagged"><p class="dr-untagged-head"><strong>Vendor comments</strong>${p.vendor_commented_at ? " · " + niceDate(p.vendor_commented_at, true) : ""}</p>
                ${p.vendor_comment ? `<p class="po-comment">${esc(p.vendor_comment)}</p>` : ""}
                ${comments.map(l => `<p class="po-comment"><strong>${esc(l.description)}:</strong> ${esc(l.vendor_comment)}</p>`).join("")}</div>` : ""}
            <div class="dr-tiles dr-tiles--4 po-tiles">
                <div class="pov-tile"><p class="pov-tile-label">Original</p><p class="pov-tile-value dr-tile-sm">${money(p.original)}</p></div>
                <div class="pov-tile"><p class="pov-tile-label">VPOs / back charges</p><p class="pov-tile-value dr-tile-sm">${p.changeTotal ? signed(p.changeTotal) : "—"}</p></div>
                <div class="pov-tile"><p class="pov-tile-label">Current</p><p class="pov-tile-value dr-tile-sm">${money(p.current)}</p></div>
                <div class="pov-tile"><p class="pov-tile-label">Billed to date</p><p class="pov-tile-value dr-tile-sm">${money(p.billed)}</p>${bar(p.current ? p.billed / p.current : 0)}<p class="pov-tile-sub">${ret ? "Retainage held " + money(p.retainageHeld) : pct(p.current ? p.billed / p.current : 0)}</p></div>
            </div>
            <div class="pov-columns">
                <section class="pov-section pov-col-main">
                    <div class="pov-section-head"><h2>${isContract ? "Schedule of values" : "Items"}</h2>
                        ${isContract ? `<div class="acct-filter" role="group" aria-label="Schedule of values view">${[["sov", "By type"], ["bldg", "By building"]].map(([k, l]) => `<button type="button" class="acct-filter-btn${poView === k ? " is-on" : ""}" data-po="view" data-k="${k}" aria-pressed="${poView === k}">${l}</button>`).join("")}</div>` : ""}</div>
                    ${isContract && poView === "bldg" ? releaseTable(p) : linesTable(p)}
                </section>
                <section class="pov-section pov-col-side">
                    <div class="pov-section-head"><h2>Pay requests</h2></div>
                    ${p.prs.length ? p.prs.map(r => `<button type="button" class="po-pr-row" data-po="open-pr" data-id="${r.id}">
                        <span><strong>#${r.request_number}</strong> <span class="dr-muted">· ${niceDate(r.submitted_at)}</span><br><small class="dr-muted">${money(r.gross_amount)} billed</small></span>
                        ${tag(PR_STATUS[r.status] || [r.status, ""])}</button>`).join("") : `<p class="pov-empty">No pay requests yet.</p>`}
                    ${p.notes ? `<div class="pov-section-head"><h2>Notes for the vendor</h2></div><p class="dr-muted">${esc(p.notes)}</p>` : ""}
                </section>
            </div>`;
    }

    function groupsOf(lines) {
        const out = [], byKey = new Map();
        lines.forEach(l => {
            const k = l.group_key || l.id;
            if (!byKey.has(k)) { const g = { key: k, name: l.group_name || l.description, type: l.building_type || "", numbers: l.building_numbers || "", qty: Number(l.building_qty) || 1, note: l.group_note || "", lines: [] }; byKey.set(k, g); out.push(g); }
            byKey.get(k).lines.push(l);
        });
        out.forEach(g => g.lines.sort((a, b) => (a.is_retention - b.is_retention) || ((a.step_no || 0) - (b.step_no || 0)) || (a.sort_order - b.sort_order)));
        return out;
    }
    function buildingLabels(numbers, qty) {
        const nums = String(numbers || "").split(/[,;.\s]+/).map(s => s.trim()).filter(Boolean);
        if (nums.length && nums.length === qty) return nums.map(n => "Bldg " + n);
        if (qty <= 1) return [""];
        return Array.from({ length: qty }, (_, i) => "Bldg #" + (i + 1));
    }
    const perBldg = l => l.per_building_amount != null ? Number(l.per_building_amount) : Number(l.original_amount) / (Number(l.building_qty) || 1);
    const retPct = (l, p) => l.retainage_pct != null ? Number(l.retainage_pct) : Number(p.retainage_pct) || 0;
    const bidLinked = l => !l.budget_line_id && l.area_id && l.cost_code && S.budgetLines.some(b => b.bid_area_id === l.area_id && b.bid_cost_code === l.cost_code);
    const hasBudget = l => !!l.budget_line_id || bidLinked(l);
    const groupTitle = g => [g.name, g.type].filter(Boolean).join(" — ") + (g.numbers ? ` (${g.numbers})` : "");

    const awardGap = p => (p.award == null ? 0 : r2(p.original - p.award));
    const releasesOf = p => window.SovTools.releases(p, groupsOf(p.lines), buildingLabels);

    // One row per building per draw, each with its own number (WBP-PO-0012-B03-D2).
    function releaseTable(p) {
        const { rows, unnumbered } = releasesOf(p);
        const prById = new Map(p.prs.filter(r => BILLED.includes(r.status)).map(r => [r.id, r]));
        const hits = new Map();
        S.prl.forEach(l => {
            const r = prById.get(l.pay_request_id); if (!r) return;
            const k = l.po_line_id + "|" + (l.building_label || "");
            if (!hits.has(k)) hits.set(k, []);
            hits.get(k).push({ amount: Number(l.amount), ret: Number(l.retainage_amount) || 0, pr: r });
        });
        const heldFor = (g, label) => r2(g.lines.filter(l => !l.is_retention).flatMap(l => hits.get(l.id + "|" + label) || []).reduce((s, h) => s + h.ret, 0));
        let last = null;
        const body = rows.map(({ number, label, group: g, line: l }) => {
            const list = hits.get(l.id + "|" + label) || [];
            const billed = r2(list.reduce((s, h) => s + h.amount, 0));
            const value = l.is_retention ? heldFor(g, label) : r2(l.current / g.qty);
            const paid = list.length > 0 && list.every(h => h.pr.status === "paid"), full = value > 0 && billed >= value - 0.01;
            const checks = [...new Set(list.map(h => h.pr.check_number).filter(Boolean))].map(c => "#" + esc(c)).join(", ");
            const state = !list.length ? ["Not billed", "po-tag--gray"] : paid ? [full ? "Paid" : "Part paid", "po-tag--green"] : [full ? "Billed" : "Part billed", "po-tag--blue"];
            const key = label || "Site", head = key === last ? "" : `<tr class="po-grp"><td colspan="6"><strong>${esc(key)}</strong>${g.type ? ` <small class="dr-muted">· ${esc(g.type)}</small>` : ""}</td></tr>`;
            last = key;
            return `${head}<tr class="${paid && full ? "po-paid" : ""}">
                <td>${number ? `<strong>${esc(number)}</strong>` : `<span class="dr-faint">—</span>`}</td>
                <td>${esc(l.is_retention ? "Retention" : l.description)}<br><small class="dr-muted">${esc([l.cost_code, g.name].filter(Boolean).join(" · "))}</small></td>
                <td class="acct-num">${l.is_retention && !value ? `<small class="dr-muted">held</small>` : money(value)}</td>
                <td class="acct-num">${billed ? money(billed) : "—"}</td>
                <td class="acct-num">${money(Math.max(0, r2(value - billed)))}</td>
                <td>${tag(state)}${checks ? `<br><small class="dr-muted">Check ${checks}</small>` : ""}</td>
            </tr>`;
        }).join("");
        return `${unnumbered ? `<p class="dr-note"><strong>Building numbers are missing.</strong> Add them with Edit SOV (e.g. 3, 7, 8, 11, 12) and each building's draws get their own PO number.</p>` : ""}
            <div class="acct-table-wrap"><table class="acct-table po-sov">
            <thead><tr><th>PO number</th><th>Draw</th><th class="acct-num">Value</th><th class="acct-num">Billed</th><th class="acct-num">Balance</th><th>Status</th></tr></thead>
            <tbody>${body || `<tr><td colspan="6" class="dr-muted">No lines yet.</td></tr>`}</tbody></table></div>`;
    }

    function previewExhibit(p) {
        const groups = groupsOf(p.lines).map(g => ({ ...g, lines: g.lines.map(l => ({ description: l.description, is_retention: l.is_retention, per: r2(l.current / g.qty), total: l.current, pct: retPct(l, p) })) }));
        const info = { owner: project.owner_entity || project.name || "", vendor: p.vendor_name, scope: p.title || "", po: p.po_number, draft: !["active", "closed"].includes(p.status) };
        let url = null;
        const getUrl = async () => url || (url = URL.createObjectURL(await window.SovTools.exhibitPdf(info, groups)));
        window.FilePreview.open({ name: `${p.vendor_name} - ${p.po_number} - Exhibit B.pdf`.replace(/[\\/:*?"<>|]+/g, ""), kind: "pdf", getUrl, getDownloadUrl: getUrl });
    }

    function linesTable(p) {
        if (p.kind === "manual") return itemsTable(p);
        const blName = (id, l) => (S.budgetLines.find(b => b.id === id) || {}).label || (l && bidLinked(l) ? `Budget: ${l.cost_code}, each building's own line` : "No budget line");
        const groups = groupsOf(p.lines);
        let grand = 0;
        const body = groups.map(g => {
            const gTot = g.lines.reduce((s, l) => s + l.current, 0); grand += gTot;
            const perB = g.lines.filter(l => !l.is_retention).reduce((s, l) => s + perBldg(l), 0);
            return `<tr class="po-grp"><td colspan="8"><strong>${esc(groupTitle(g))}</strong>${g.note ? ` <small class="dr-muted">· ${esc(g.note)}</small>` : ""}<span class="po-grp-qty">${g.qty} bldg${g.qty === 1 ? "" : "s"} × ${money(perB)}</span></td></tr>
            ${g.lines.map(l => {
                const hasHist = l.history.length > 0, open = openHist.has(l.id);
                const b = l.current ? l.billed / l.current : 0;
                return `<tr>
                    <td class="dr-muted">${l.is_retention ? "Ret." : "Draw " + (l.step_no || "")}</td>
                    <td><strong>${esc(l.description)}</strong><br><small class="${hasBudget(l) ? "dr-muted" : "pov-warn"}">${esc(blName(l.budget_line_id, l))}</small></td>
                    <td class="acct-num">${l.is_retention ? "—" : money(perBldg(l))}</td>
                    <td class="acct-num dr-muted">${l.is_retention ? "" : retPct(l, p) + "%"}</td>
                    <td class="acct-num">${l.is_retention ? `<small class="dr-muted">held</small>` : hasHist ? `<button type="button" class="po-chip" data-po="hist" data-id="${l.id}" aria-expanded="${open}">${money(l.current)} ${open ? "▴" : "▾"}</button>` : money(l.current)}</td>
                    <td class="acct-num">${money(l.billed)}</td>
                    <td class="acct-num ${b > 1.0001 ? "pov-warn" : "dr-muted"}">${l.is_retention ? "" : pct(b)}</td>
                    <td class="acct-num">${l.is_retention ? "" : money(l.current - l.billed)}</td>
                </tr>${open ? histRow(p, l, 8) : ""}`;
            }).join("")}
            <tr class="po-grp-foot"><td colspan="4">${esc(g.type || g.name)} total</td><td class="acct-num">${money(gTot)}</td><td colspan="3"></td></tr>`;
        }).join("");
        return `<div class="acct-table-wrap"><table class="acct-table po-sov">
            <thead><tr><th>Draw</th><th>Description</th><th class="acct-num">Per bldg</th><th class="acct-num">Ret.</th><th class="acct-num">Line total</th><th class="acct-num">Billed</th><th class="acct-num">%</th><th class="acct-num">Balance</th></tr></thead>
            <tbody>${body || `<tr><td colspan="8" class="dr-muted">No lines yet.</td></tr>`}</tbody>
            <tfoot><tr><td colspan="4">Contract total</td><td class="acct-num">${money(grand)}</td><td class="acct-num">${money(p.billed)}</td><td class="acct-num">${pct(grand ? p.billed / grand : 0)}</td><td class="acct-num">${money(grand - p.billed)}</td></tr></tfoot>
        </table></div>`;
    }

    function histRow(p, l, cols) {
        return `<tr class="po-hist"><td colspan="${cols}">
            <div class="po-hist-row"><span>Original</span><span class="acct-num">${money(l.original_amount)}</span><span>${p.kind === "contract" ? "From the schedule of values." : "Ordered."}</span><span class="dr-muted">${niceDate(p.created_at, true)}</span></div>
            ${l.history.map(c => `<div class="po-hist-row"><span>${esc(c.ref_number || { vpo: "VPO", bc: "Back charge", bc_credit: "Back charge", adjust: "Change" }[c.kind])}</span><span class="acct-num">${signed(Number(c.amount))}</span><span>${esc(c.note || "")}</span><span class="dr-muted">${esc(c.created_by_name || "")} · ${niceDate(c.created_at, true)}</span></div>`).join("")}
            <div class="po-hist-row po-hist-row--total"><span>Now</span><span class="acct-num">${money(l.current)}</span><span></span><span></span></div>
        </td></tr>`;
    }

    function itemsTable(p) {
        const blName = (id, l) => (S.budgetLines.find(b => b.id === id) || {}).label || (l && bidLinked(l) ? `Budget: ${l.cost_code}, each building's own line` : "No budget line");
        const rows = p.lines.map(l => {
            const open = openHist.has(l.id), b = l.current ? l.billed / l.current : 0;
            return `<tr>
                <td><strong>${esc(l.description)}</strong><br><small class="${hasBudget(l) ? "dr-muted" : "pov-warn"}">${esc(blName(l.budget_line_id, l))}${l.qty != null ? ` · ${Number(l.qty)} ${esc(l.unit || "")} × ${money(l.unit_cost)}` : ""}</small></td>
                <td class="acct-num dr-muted">${money(l.original_amount)}</td>
                <td class="acct-num">${l.history.length ? `<button type="button" class="po-chip" data-po="hist" data-id="${l.id}" aria-expanded="${open}">${signed(l.changeTotal)} ${open ? "▴" : "▾"}</button>` : `<span class="dr-faint">—</span>`}</td>
                <td class="acct-num"><strong>${money(l.current)}</strong></td><td class="acct-num">${money(l.billed)}</td>
                <td class="acct-num ${b > 1.0001 ? "pov-warn" : "dr-muted"}">${pct(b)}</td><td class="acct-num">${money(l.current - l.billed)}</td>
            </tr>${open ? histRow(p, l, 7) : ""}`;
        }).join("");
        return `<div class="acct-table-wrap"><table class="acct-table po-sov">
            <thead><tr><th>Item</th><th class="acct-num">Original</th><th class="acct-num">Changes</th><th class="acct-num">Current</th><th class="acct-num">Billed</th><th class="acct-num">%</th><th class="acct-num">Balance</th></tr></thead>
            <tbody>${rows || `<tr><td colspan="7" class="dr-muted">No items yet.</td></tr>`}</tbody>
            <tfoot><tr><td>Total${Number(p.tax_pct) ? ` <small class="dr-muted">(before ${Number(p.tax_pct)}% tax)</small>` : ""}</td><td colspan="2"></td><td class="acct-num">${money(p.lines.reduce((s, l) => s + l.current, 0))}</td><td class="acct-num">${money(p.billed)}</td><td></td><td></td></tr></tfoot>
        </table></div>`;
    }

    async function openNewFromAward() {
        const pop = popup("poAwardOverlay", "New PO from an awarded bid", `<p class="pov-empty">Loading awarded bids…</p>`);
        try {
            const { data: pkgs, error: e1 } = await client().from("bid_packages").select("id, name, cost_codes, area_ids, project_id").eq("project_id", project.id);
            if (e1) throw e1;
            const pkgIds = (pkgs || []).map(p => p.id);
            if (!pkgIds.length) { pop.body.innerHTML = `<p class="pov-empty">This project has no bids yet.</p>`; return; }
            const { data: invs, error: e2 } = await client().from("bid_invites").select("id, package_id, company_id, company_name, bid_amount, awarded_amount, status").in("package_id", pkgIds).eq("status", "awarded");
            if (e2) throw e2;
            const used = new Set(S.pos.filter(p => p.status !== "void").map(p => p.bid_invite_id).filter(Boolean));
            const list = (invs || []).filter(i => !used.has(i.id));
            if (!list.length) { pop.body.innerHTML = `<p class="pov-empty">Every awarded bid on this project already has a PO.</p>`; return; }
            const pkgById = new Map(pkgs.map(p => [p.id, p]));
            pop.body.innerHTML = `<p class="auth-inline-copy">Pick the award. The schedule of values starts with one group per cost code and building type, priced per building from the vendor's bid. Groups with a saved template for their cost code are split into draws for you.</p>
                <div class="po-pick">${list.map(i => `<button type="button" class="po-pick-row" data-po="pick-award" data-id="${i.id}">
                    <span><strong>${esc(i.company_name)}</strong><br><small class="dr-muted">${esc((pkgById.get(i.package_id) || {}).name || "")}</small></span>
                    <span class="acct-num">${money(i.awarded_amount ?? i.bid_amount)}</span></button>`).join("")}</div>`;
            pop.el._ctx = { list, pkgById };
        } catch (e) {
            console.error("[po] awards:", e);
            pop.body.innerHTML = `<p class="auth-message">Couldn't load awarded bids.</p>`;
        }
    }

    async function buildFromAward(invite, pkg) {
        const codes = Array.isArray(pkg.cost_codes) ? pkg.cost_codes : [];
        const areaIds = Array.isArray(pkg.area_ids) ? pkg.area_ids : [];
        const awarded = Number(invite.awarded_amount ?? invite.bid_amount) || 0;
        const lines = [];
        const prior = new Map();
        S.lines.forEach(l => { if (l.budget_line_id && l.cost_code) prior.set(l.cost_code + "|" + (l.building_type || ""), l.budget_line_id); });
        if (codes.length && areaIds.length) {
            const [areas, codeRows, prices, bidLines] = await Promise.all([
                client().from("bid_areas").select("id, kind, name, building_count, building_numbers, enabled, sort_order").in("id", areaIds),
                client().from("bid_cost_codes").select("code, description, sort_order").in("code", codes),
                client().from("bid_invite_prices").select("area_id, cost_code, amount").eq("invite_id", invite.id),
                client().from("bid_lines").select("area_id, cost_code, winner_invite_id, reduction").eq("project_id", pkg.project_id).in("area_id", areaIds)
            ]);
            for (const r of [areas, codeRows, prices, bidLines]) if (r.error) throw r.error;
            const key = (a, c) => a + "|" + c;
            const anySplit = (bidLines.data || []).some(l => l.winner_invite_id);
            const won = new Set((bidLines.data || []).filter(l => l.winner_invite_id === invite.id).map(l => key(l.area_id, l.cost_code)));
            const reduction = new Map((bidLines.data || []).map(l => [key(l.area_id, l.cost_code), Number(l.reduction) || 0]));
            const price = new Map((prices.data || []).map(p => [key(p.area_id, p.cost_code), Number(p.amount) || 0]));
            const order = { building: 0, site_work: 1, hardscape: 2, amenities: 3 };
            const areaList = (areas.data || []).filter(a => a.enabled !== false).sort((a, b) => (order[a.kind] - order[b.kind]) || (a.sort_order - b.sort_order));
            const codeList = (codeRows.data || []).sort((a, b) => a.sort_order - b.sort_order);
            let n = 0;
            for (const c of codeList) for (const a of areaList) {
                const k = key(a.id, c.code);
                if ((anySplit && !won.has(k)) || !price.has(k)) continue;
                const per = Math.max(0, price.get(k) - (reduction.get(k) || 0));
                const qty = a.kind === "building" ? Math.max(1, Number(a.building_count) || 1) : 1;
                const gk = "g" + (++n) + "-" + Date.now().toString(36);
                lines.push({ group_key: gk, group_name: c.description, building_type: a.name, building_numbers: a.kind === "building" ? (a.building_numbers || "") : "",
                    building_qty: qty, cost_code: c.code, area_id: a.id, step_no: 1, description: "Full amount", per_building_amount: per, retainage_pct: null,
                    is_retention: false, budget_line_id: prior.get(c.code + "|" + a.name) || null });
            }
        }
        if (!lines.length) lines.push({ group_key: "g1-" + Date.now().toString(36), group_name: pkg.name || "Contract work", building_type: "", building_numbers: "", building_qty: 1,
            cost_code: codes[0] || null, step_no: 1, description: "Full amount", per_building_amount: awarded, retainage_pct: null, is_retention: false, budget_line_id: null });
        const split = await splitIntoDraws(lines);
        split.lines.forEach((l, i) => { l.sort_order = i + 1; l.original_amount = r2(l.per_building_amount * l.building_qty); });
        return { lines: split.lines, awarded, unsplit: split.unsplit };
    }

    // Splits each group's price into draws with the saved template for its cost code.
    async function splitIntoDraws(lines) {
        let templates = [];
        try { templates = window.AcctTemplates ? await window.AcctTemplates.list("sov_group") : []; }
        catch (e) { console.warn("[po] templates:", e); }
        const out = []; let unsplit = 0;
        lines.forEach(l => {
            const t = l.per_building_amount > 0 ? window.SovTools.matchTemplate(templates, l.cost_code, l.group_name) : null;
            if (!t) { out.push(l); unsplit++; return; }
            const steps = window.SovTools.splitByTemplate(l.per_building_amount, t.body);
            steps.forEach((s, i) => out.push({ ...l, ...s, step_no: i + 1, group_note: t.body.note || null }));
            if (t.body.retention) out.push({ ...l, step_no: steps.length + 1, description: `${l.group_name} - Retention`, per_building_amount: 0, retainage_pct: 0, is_retention: true, group_note: t.body.note || null });
        });
        // Every row in one insert needs the same columns.
        out.forEach(l => { if (l.group_note === undefined) l.group_note = null; });
        return { lines: out, unsplit };
    }

    async function vendorContract(companyId) {
        const { data } = await client().from("project_vendor_contracts").select("id, builder").eq("project_id", project.id).eq("company_id", companyId).maybeSingle();
        return data || null;
    }

    /* ---------- PO from an Excel SOV (Exhibit B workbook) ---------- */
    async function openFromExcel() {
        imp = null;
        const pop = popup("poExcelOverlay", "New PO from an Excel SOV", `<p class="pov-empty">Loading vendors…</p>`, true);
        const [v, a, c] = await Promise.all([
            client().from("Companies").select("id, Name").order("Name"),
            client().from("bid_areas").select("id, kind, name, building_count, building_numbers, enabled").eq("project_id", project.id),
            client().from("bid_cost_codes").select("code, description, sort_order").order("sort_order")
        ]);
        if (v.error) { pop.body.innerHTML = `<p class="auth-message">Couldn't load vendors.</p>`; return; }
        imp = { vendors: v.data || [], areas: (a.data || []).filter(x => x.kind === "building" && x.enabled !== false), codes: c.data || [], sov: null };
        pop.body.innerHTML = `
            <p class="auth-inline-copy">Pick the vendor's schedule of values in the Exhibit B layout. Every building type, draw and retention % comes in, and you can edit it before it goes to the vendor.</p>
            <label class="auth-field">Schedule of values (Excel)<input type="file" id="poXlFile" accept=".xlsx,.xlsm,.xls"></label>
            <div id="poXlOut" class="po-pop-body"></div>`;
        $("poXlFile").addEventListener("change", readExcel);
    }

    async function readExcel(e) {
        const f = e.target.files && e.target.files[0], out = $("poXlOut");
        if (!f || !imp) return;
        imp.sov = null;
        out.innerHTML = `<p class="pov-empty">Reading ${esc(f.name)}…</p>`;
        let sov;
        try { sov = await window.SovTools.parse(f); }
        catch (err) { out.innerHTML = `<p class="auth-message">${esc(err.message || "Couldn't read that file.")}</p>`; return; }
        imp.sov = sov;
        sov.groups.forEach(g => {
            const area = window.SovTools.matchArea(g, imp.areas);
            if (area) { g.area_id = area.id; if (!g.numbers) g.numbers = area.building_numbers || ""; }
        });
        const vendor = window.SovTools.matchVendor(sov.vendor, imp.vendors);
        out.innerHTML = `
            <div class="po-form-grid">
                <label class="auth-field">Vendor${sov.vendor ? ` <small>(the sheet says ${esc(sov.vendor)})</small>` : ""}<select id="poXlVendor"><option value="">Pick a vendor…</option>${imp.vendors.map(x => `<option value="${x.id}"${vendor && vendor.id === x.id ? " selected" : ""}>${esc(x.Name)}</option>`).join("")}</select></label>
                <label class="auth-field">Scope<input type="text" id="poXlScope" maxlength="120" value="${esc(sov.scope)}"></label>
                <label class="auth-field">Cost code (optional)<select id="poXlCode"><option value="">Not set</option>${imp.codes.map(x => `<option value="${esc(x.code)}">${esc(x.code)} · ${esc(x.description)}</option>`).join("")}</select></label>
                <label class="auth-field">Retainage %<input type="text" inputmode="decimal" id="poXlRet" value="${esc(sov.retainage)}"></label>
            </div>
            <div class="acct-table-wrap"><table class="acct-table po-ed">
                <thead><tr><th>Building type</th><th>Draws</th><th class="acct-num">Per building</th><th class="acct-num">Qty</th><th style="width:190px">Building numbers</th><th class="acct-num">Total</th></tr></thead>
                <tbody>${sov.groups.map((g, i) => `<tr>
                    <td><strong>${esc(g.type || g.name)}</strong></td>
                    <td><small>${g.steps.map(s => `${esc(s.description)} ${money(s.per_building_amount)}`).join("<br>")}${g.retention ? "<br>Retention" : ""}</small></td>
                    <td class="acct-num">${money(g.perBuilding)}</td><td class="acct-num">${g.qty}</td>
                    <td><input type="text" data-xl-nums="${i}" value="${esc(g.numbers)}" maxlength="120" placeholder="e.g. 3, 7, 8" aria-label="Building numbers for ${esc(g.type || g.name)}"></td>
                    <td class="acct-num"><strong>${money(g.total)}</strong></td></tr>`).join("")}</tbody></table></div>
            <div class="po-ed-foot"><span class="dr-muted">${sov.contractSum != null && r2(sov.contractSum) === sov.total ? "Matches the sheet's contract sum." : ""}</span><span class="po-ed-total">Contract total <strong>${money(sov.total)}</strong></span></div>
            ${sov.warnings.map(w => `<p class="dr-note">${esc(w)}</p>`).join("")}
            <p class="auth-message" id="poXlMsg"></p>
            <div class="popup-buttons"><button type="button" class="auth-button auth-button--secondary" data-close>Cancel</button><button type="button" class="auth-button" data-xl-save>Make draft PO</button></div>`;
    }

    async function saveExcel() {
        if (busy || !imp || !imp.sov) return;
        const msg = $("poXlMsg"), vid = $("poXlVendor").value, scope = $("poXlScope").value.trim(), code = $("poXlCode").value || null, ret = num($("poXlRet").value);
        const sheetRet = imp.sov.retainage;
        if (!vid) { msg.textContent = "Pick a vendor."; return; }
        if (!scope) { msg.textContent = "Enter the scope."; return; }
        if (ret < 0 || ret > 100) { msg.textContent = "Retainage has to be between 0 and 100%."; return; }
        const nums = imp.sov.groups.map((g, i) => document.querySelector(`[data-xl-nums="${i}"]`).value.split(/[,;\s]+/).filter(Boolean));
        const wrong = imp.sov.groups.findIndex((g, i) => nums[i].length && nums[i].length !== g.qty);
        if (wrong >= 0) { const g = imp.sov.groups[wrong]; msg.textContent = `${g.type || g.name} has ${g.qty} building${g.qty === 1 ? "" : "s"}, but ${nums[wrong].length} number${nums[wrong].length === 1 ? " is" : "s are"} listed.`; return; }
        const same = S.pos.find(p => p.kind === "contract" && p.status !== "void" && String(p.company_id) === vid);
        if (same && !confirm(`${same.vendor_name} already has ${same.po_number} on this project. The contract uses the newest one. Make another?`)) return;
        busy = true; msg.textContent = "";
        let po = null;
        try {
            const vendor = imp.vendors.find(x => String(x.id) === vid);
            const [{ data: poNo, error: e0 }, contract] = await Promise.all([client().rpc("next_po_number", { p_project_id: project.id }), vendorContract(Number(vid))]);
            if (e0) throw e0;
            const ins = await client().from("purchase_orders").insert({
                project_id: project.id, po_number: poNo, kind: "contract", company_id: Number(vid), vendor_name: vendor.Name, title: scope,
                contract_id: contract ? contract.id : null, retainage_pct: ret, status: "draft_sov", created_by: staffId(), created_by_name: staffName()
            }).select("*").single();
            if (ins.error) throw ins.error;
            po = ins.data;
            const rows = [], stamp = Date.now().toString(36);
            imp.sov.groups.forEach((g, gi) => {
                const name = g.name && g.name !== imp.sov.scope ? g.name : scope;
                const common = { po_id: po.id, group_key: `g${gi + 1}-${stamp}`, group_name: name, building_type: g.type || null, building_numbers: nums[gi].join(", ") || null, building_qty: g.qty, cost_code: code, area_id: g.area_id || null };
                // Draws at the sheet's usual % follow the PO's retainage; the odd ones keep their own.
                g.steps.forEach((s, i) => rows.push({ ...common, sort_order: rows.length + 1, step_no: i + 1, description: s.description, per_building_amount: s.per_building_amount,
                    retainage_pct: s.retainage_pct === sheetRet ? null : s.retainage_pct, is_retention: false, original_amount: r2(s.per_building_amount * g.qty) }));
                if (g.retention) rows.push({ ...common, sort_order: rows.length + 1, step_no: g.steps.length + 1, description: `${name} - Retention`, per_building_amount: 0, retainage_pct: 0, is_retention: true, original_amount: 0 });
            });
            const l = await client().from("po_lines").insert(rows);
            if (l.error) throw l.error;
            closePopup("poExcelOverlay");
            toast(`${poNo} made from the Excel SOV: ${money(imp.sov.total)}.`);
            openPoId = po.id; imp = null;
            await reload();
        } catch (e) {
            console.error("[po] excel:", e);
            // Don't leave a PO behind with no lines.
            if (po) await client().from("purchase_orders").delete().eq("id", po.id);
            msg.textContent = "Couldn't make the PO. " + (e.message || "");
        } finally { busy = false; }
    }

    async function createFromAward(invite, pkg) {
        if (busy) return; busy = true;
        try {
            const { lines, awarded, unsplit } = await buildFromAward(invite, pkg);
            const [{ data: poNo, error: e0 }, contract] = await Promise.all([
                client().rpc("next_po_number", { p_project_id: project.id }),
                client().from("project_vendor_contracts").select("id, builder").eq("project_id", project.id).eq("company_id", invite.company_id).maybeSingle()
            ]);
            if (e0) throw e0;
            const ret = contract.data && contract.data.builder && contract.data.builder.retainage != null && contract.data.builder.retainage !== "" ? num(contract.data.builder.retainage) : 10;
            const { data: po, error } = await client().from("purchase_orders").insert({
                project_id: project.id, po_number: poNo, kind: "contract", company_id: invite.company_id, vendor_name: invite.company_name,
                title: pkg.name || null, bid_invite_id: invite.id, contract_id: contract.data ? contract.data.id : null,
                retainage_pct: ret, status: "draft_sov", created_by: staffId(), created_by_name: staffName()
            }).select("*").single();
            if (error) throw error;
            const { error: e2 } = await client().from("po_lines").insert(lines.map(l => ({ ...l, po_id: po.id })));
            if (e2) throw e2;
            closePopup("poAwardOverlay");
            const total = r2(lines.reduce((s, l) => s + l.original_amount, 0));
            const off = Math.abs(total - awarded) > 0.004;
            toast(off ? `${poNo} made. The SOV adds to ${money(total)}, the award was ${money(awarded)}. Check the groups.` : `${poNo} made with ${new Set(lines.map(l => l.group_key)).size} group(s). ${unsplit ? `${unsplit} still need${unsplit === 1 ? "s" : ""} splitting into draws.` : "The draws came from your templates. Check them, then send."}`, off ? "warning" : "success");
            openPoId = po.id;
            await reload();
            openLineEditor(S.pos.find(p => p.id === po.id));
        } catch (e) {
            console.error("[po] create from award:", e);
            toast("Couldn't make the PO. " + (e.message || ""), "error");
        } finally { busy = false; }
    }

    async function openNewManual() {
        const pop = popup("poManualOverlay", "New manual PO", `<p class="pov-empty">Loading vendors…</p>`, true);
        const { data: vendors, error } = await client().from("Companies").select("id, Name").order("Name");
        if (error) { pop.body.innerHTML = `<p class="auth-message">Couldn't load vendors.</p>`; return; }
        editor = { po: null, manual: true, lines: [{ description: "", qty: 1, unit: "ea", unit_cost: 0, budget_line_id: null }], vendors: vendors || [] };
        renderEditor(pop);
    }

    function openLineEditor(p) {
        if (!p) return;
        const pop = popup("poManualOverlay", `${p.po_number} · ${p.kind === "contract" ? "schedule of values" : "items"}`, "", true);
        if (p.kind === "contract") {
            editor = { po: p, manual: false, groups: groupsOf(p.lines.map(l => ({ ...l }))).map(g => ({ ...g, retention: g.lines.some(l => l.is_retention), steps: g.lines.filter(l => !l.is_retention) })) };
            editor.groups.forEach(g => { g.budget_line_id = (g.steps[0] || {}).budget_line_id || null; g.cost_code = (g.steps[0] || {}).cost_code || null; g.area_id = (g.steps[0] || {}).area_id || null; g.retLine = g.lines.find(l => l.is_retention) || null; });
        } else editor = { po: p, manual: true, lines: p.lines.map(l => ({ ...l })) };
        renderEditor(pop);
    }

    function blOptions(sel) {
        return `<option value="">— Budget line —</option>` + S.budgetLines.map(b => `<option value="${b.id}"${b.id === sel ? " selected" : ""}>${esc(b.label)}</option>`).join("");
    }

    function renderEditor(pop) {
        if (!editor.manual) { renderSovEditor(pop); return; }
        const E = editor, p = E.po;
        const total = E.lines.reduce((s, l) => s + num(l.qty) * num(l.unit_cost), 0);
        pop.body.innerHTML = `
            ${!p ? `<div class="po-form-grid">
                <label class="auth-field">Vendor<select id="poEdVendor"><option value="">Pick a vendor…</option>${E.vendors.map(v => `<option value="${v.id}">${esc(v.Name)}</option>`).join("")}</select></label>
                <label class="auth-field">What it's for<input type="text" id="poEdTitle" placeholder="e.g. Framing lumber, Bldg 3" maxlength="120"></label>
                <label class="auth-field">Needed by<input type="date" id="poEdNeeded"></label>
                <label class="auth-field">Ship to<input type="text" id="poEdShip" value="${esc(project.site_address || "")}" maxlength="200"></label>
            </div>` : ""}
            ${!S.budgetLines.length ? `<p class="dr-note">This project has no budget lines yet. Set them up on the Budget tab so each item can feed the draws.</p>` : ""}
            <div class="po-ed-foot"><span class="po-eg-acts"><button type="button" class="dr-linkbtn" data-tpl-po-use>Start from a template…</button><button type="button" class="dr-linkbtn" data-tpl-po-save>Save items as template</button></span></div>
            <div class="acct-table-wrap"><table class="acct-table po-ed">
                <thead><tr><th>Item</th><th style="width:80px">Qty</th><th style="width:70px">Unit</th><th style="width:110px">Unit cost</th><th style="width:230px">Budget line</th><th class="acct-num" style="width:130px">Amount</th><th style="width:30px"></th></tr></thead>
                <tbody>${E.lines.map((l, i) => `<tr>
                    <td><input type="text" data-ed="description" data-i="${i}" value="${esc(l.description)}" aria-label="Description" maxlength="200"></td>
                    <td><input type="text" inputmode="decimal" data-ed="qty" data-i="${i}" value="${esc(l.qty ?? "")}" aria-label="Quantity"></td>
                    <td><input type="text" data-ed="unit" data-i="${i}" value="${esc(l.unit ?? "")}" aria-label="Unit" maxlength="12"></td>
                    <td><input type="text" inputmode="decimal" data-ed="unit_cost" data-i="${i}" value="${esc(l.unit_cost ?? "")}" aria-label="Unit cost"></td>
                    <td><select data-ed="budget_line_id" data-i="${i}" aria-label="Budget line">${blOptions(l.budget_line_id)}</select></td>
                    <td class="acct-num" data-amt-i="${i}">${money(num(l.qty) * num(l.unit_cost))}</td>
                    <td>${E.lines.length > 1 ? `<button type="button" class="po-x" data-ed-remove="${i}" aria-label="Remove item">×</button>` : ""}</td>
                </tr>`).join("")}</tbody>
            </table></div>
            <div class="po-ed-foot">
                <button type="button" class="dr-linkbtn" data-ed-add>+ Add item</button>
                <span class="po-ed-total"><label class="po-inline">Tax % <input type="text" inputmode="decimal" id="poEdTax" value="${esc(p ? p.tax_pct : 0)}"></label>Total <strong id="poEdTotal">${money(total)}</strong></span>
            </div>
            <label class="auth-field">Notes for the vendor<textarea id="poEdNotes" rows="2" maxlength="1000">${esc(p ? p.notes || "" : "")}</textarea></label>
            <p class="auth-message" id="poEdMsg"></p>
            <div class="popup-buttons">
                <button type="button" class="auth-button auth-button--secondary" data-close>Cancel</button>
                <button type="button" class="auth-button" data-ed-save>${p ? "Save" : "Save draft PO"}</button>
            </div>`;
    }

    function renderSovEditor(pop) {
        const E = editor, p = E.po;
        const gTotal = g => g.steps.reduce((s, l) => s + num(l.per_building_amount), 0);
        const grand = E.groups.reduce((s, g) => s + gTotal(g) * (num(g.qty) || 1), 0);
        pop.body.innerHTML = `
            <p class="auth-inline-copy">Works like the Exhibit B workbook: each group is one scope for one building type. Enter each draw step's price <strong>for one building</strong>; the group total is that × the number of buildings.</p>
            ${!S.budgetLines.length ? `<p class="dr-note">This project has no budget lines yet. Set them up on the Budget tab so billing can feed the draws.</p>` : ""}
            ${E.groups.map((g, gi) => `<section class="po-eg">
                <div class="po-eg-head">
                    <label class="auth-field">Scope<input type="text" data-g="name" data-gi="${gi}" value="${esc(g.name)}" maxlength="120" placeholder="Turnkey Drywall"></label>
                    <label class="auth-field">Building type<input type="text" data-g="type" data-gi="${gi}" value="${esc(g.type)}" maxlength="80" placeholder="Building Type One"></label>
                    <label class="auth-field">Buildings<input type="text" data-g="numbers" data-gi="${gi}" value="${esc(g.numbers)}" maxlength="120" placeholder="3, 7, 8, 11, 12"></label>
                    <label class="auth-field po-eg-qty">Qty<input type="text" inputmode="numeric" data-g="qty" data-gi="${gi}" value="${esc(g.qty)}"></label>
                    <button type="button" class="po-x" data-g-remove="${gi}" aria-label="Remove group" title="Remove group">×</button>
                </div>
                <div class="po-eg-head po-eg-head--2">
                    <label class="auth-field">Budget line<select data-g="budget_line_id" data-gi="${gi}">${blOptions(g.budget_line_id)}</select></label>
                    <label class="auth-field">Note on Exhibit B (optional)<input type="text" data-g="note" data-gi="${gi}" value="${esc(g.note)}" maxlength="120" placeholder="Draw by invoice - No retention"></label>
                </div>
                <table class="acct-table po-ed">
                    <thead><tr><th style="width:70px">Draw</th><th>Description</th><th class="acct-num" style="width:140px">Per building</th><th class="acct-num" style="width:90px">Ret. %</th><th class="acct-num" style="width:130px">× ${num(g.qty) || 1} bldgs</th><th style="width:30px"></th></tr></thead>
                    <tbody>${g.steps.map((l, si) => `<tr>
                        <td class="dr-muted">Draw ${si + 1}</td>
                        <td><input type="text" data-s="description" data-gi="${gi}" data-si="${si}" value="${esc(l.description)}" maxlength="160" aria-label="Draw description"></td>
                        <td><input type="text" inputmode="decimal" class="acct-num" data-s="per_building_amount" data-gi="${gi}" data-si="${si}" value="${esc(l.per_building_amount ?? "")}" aria-label="Per building"></td>
                        <td><input type="text" inputmode="decimal" class="acct-num" data-s="retainage_pct" data-gi="${gi}" data-si="${si}" value="${esc(l.retainage_pct ?? "")}" placeholder="${esc(p.retainage_pct)}" aria-label="Retainage %"></td>
                        <td class="acct-num">${money(num(l.per_building_amount) * (num(g.qty) || 1))}</td>
                        <td>${g.steps.length > 1 ? `<button type="button" class="po-x" data-s-remove="${si}" data-gi="${gi}" aria-label="Remove draw">×</button>` : ""}</td>
                    </tr>`).join("")}
                    ${g.retention ? `<tr class="po-eg-ret"><td class="dr-muted">Draw ${g.steps.length + 1}</td><td colspan="3">Retention — billed per building once its other draws are 100%</td><td class="acct-num dr-muted">held</td><td></td></tr>` : ""}</tbody>
                </table>
                <div class="po-ed-foot">
                    <span class="po-eg-acts"><button type="button" class="dr-linkbtn" data-s-add="${gi}">+ Add draw</button>
                    <button type="button" class="dr-linkbtn" data-split="${gi}">Split by %…</button>
                    <label class="po-inline"><input type="checkbox" data-g="retention" data-gi="${gi}"${g.retention ? " checked" : ""}> Retention draw</label>
                    <button type="button" class="dr-linkbtn" data-g-copy="${gi}">Copy group</button>
                    <button type="button" class="dr-linkbtn" data-tpl-use="${gi}">Use template…</button>
                    <button type="button" class="dr-linkbtn" data-tpl-save="${gi}">Save as template</button></span>
                    <span class="po-ed-total">Per building <strong>${money(gTotal(g))}</strong> · Group <strong>${money(gTotal(g) * (num(g.qty) || 1))}</strong></span>
                </div>
            </section>`).join("")}
            <div class="po-ed-foot">
                <span class="po-eg-acts"><button type="button" class="dr-linkbtn" data-g-add>+ Add group</button><button type="button" class="dr-linkbtn" data-g-add-tpl>+ Add group from a template</button></span>
                <span class="po-ed-total"><label class="po-inline">Default retainage % <input type="text" inputmode="decimal" id="poEdRet" value="${esc(p.retainage_pct)}"></label>Contract total <strong id="poEdTotal">${money(grand)}</strong></span>
            </div>
            <p class="auth-message" id="poEdMsg"></p>
            <div class="popup-buttons">
                <button type="button" class="auth-button auth-button--secondary" data-close>Cancel</button>
                <button type="button" class="auth-button" data-ed-save>Save</button>
            </div>`;
    }

    function editorInput(e) {
        const t = e.target;
        if (!editor) return;
        if (editor.manual && t.dataset.ed) {
            const l = editor.lines[+t.dataset.i]; if (!l) return;
            l[t.dataset.ed] = t.dataset.ed === "budget_line_id" ? (t.value || null) : t.value;
            const total = editor.lines.reduce((s, x) => s + num(x.qty) * num(x.unit_cost), 0);
            const tt = $("poEdTotal"); if (tt) tt.textContent = money(total);
            const cell = t.closest("tr") && t.closest("tr").querySelector("[data-amt-i]"); if (cell) cell.textContent = money(num(l.qty) * num(l.unit_cost));
            return;
        }
        const g = editor.groups && editor.groups[+t.dataset.gi]; if (!g) return;
        if (t.dataset.g) {
            const k = t.dataset.g;
            if (k === "retention") { g.retention = t.checked; renderSovEditor({ body: t.closest(".po-pop-body") }); return; }
            if (k === "budget_line_id") g.budget_line_id = t.value || null;
            else if (k === "numbers") { g.numbers = t.value; const n = t.value.split(/[,;.\s]+/).filter(Boolean).length; if (n) { g.qty = n; const q = t.closest(".po-eg").querySelector('[data-g="qty"]'); if (q) q.value = n; } }
            else g[k] = t.value;
            if (e.type === "change" && (k === "qty" || k === "numbers")) renderSovEditor({ body: t.closest(".po-pop-body") });
            return;
        }
        if (t.dataset.s) {
            const l = g.steps[+t.dataset.si]; if (!l) return;
            l[t.dataset.s] = t.value;
            if (e.type === "change") renderSovEditor({ body: t.closest(".po-pop-body") });
        }
    }

    function applySovTemplate(g, t) {
        const body = t.body || {};
        let total = g.steps.reduce((s, l) => s + num(l.per_building_amount), 0);
        if (!total) {
            const ans = prompt(`Price for ONE building in "${g.name || t.name}"? The template splits it into its draws.`, "");
            if (ans === null) return false;
            total = num(ans);
        }
        let left = r2(total);
        const steps = body.steps || [];
        g.steps = steps.map((st, i) => {
            const amt = i === steps.length - 1 ? left : r2(total * num(st.pct) / 100);
            left = r2(left - amt);
            const old = g.steps[i] || {};
            return { id: old.id, description: st.description, per_building_amount: amt, retainage_pct: st.retainage_pct ?? null };
        });
        g.retention = Boolean(body.retention);
        if (body.note) g.note = body.note;
        if (!String(g.name || "").trim()) g.name = t.name;
        return true;
    }
    function sovTemplateBody(g) {
        const total = g.steps.reduce((s, l) => s + num(l.per_building_amount), 0);
        const steps = g.steps.map(l => ({ description: String(l.description || "").trim(), pct: total ? Math.round(num(l.per_building_amount) / total * 10000000) / 100000 : r2(100 / g.steps.length),
            retainage_pct: String(l.retainage_pct ?? "").trim() === "" ? null : num(l.retainage_pct) }));
        const sum = steps.reduce((s, x) => s + x.pct, 0);
        if (steps.length) steps[steps.length - 1].pct = Math.round((steps[steps.length - 1].pct + 100 - sum) * 100000) / 100000;
        return { steps, retention: Boolean(g.retention), note: String(g.note || "").trim() || undefined, cost_code: g.cost_code || undefined };
    }

    function sovEditorClick(e, body) {
        const E = editor; if (!E || E.manual) return false;
        const re = () => renderSovEditor({ body });
        const at = (sel) => e.target.closest(sel);
        let b;
        if ((b = at("[data-tpl-use]")) && window.AcctTemplates) {
            const g = E.groups[+b.dataset.tplUse];
            window.AcctTemplates.pick("sov_group", `Replaces the draws in "${g.name || "this group"}". The group's per-building price is split by the template's %.`).then(t => { if (t && applySovTemplate(g, t)) re(); });
            return true;
        }
        if ((b = at("[data-tpl-save]")) && window.AcctTemplates) {
            const g = E.groups[+b.dataset.tplSave];
            if (!g.steps.some(s => String(s.description || "").trim())) { alert("Add the draws first."); return true; }
            window.AcctTemplates.save("sov_group", sovTemplateBody(g), g.name);
            return true;
        }
        if (at("[data-g-add-tpl]") && window.AcctTemplates) {
            window.AcctTemplates.pick("sov_group").then(t => {
                if (!t) return;
                const g = { key: "g" + Date.now().toString(36), name: "", type: "", numbers: "", qty: 1, note: "", retention: true, budget_line_id: null, steps: [] };
                if (applySovTemplate(g, t)) { E.groups.push(g); re(); }
            });
            return true;
        }
        if ((b = at("[data-s-add]"))) { const g = E.groups[+b.dataset.sAdd]; g.steps.push({ description: "", per_building_amount: "", retainage_pct: null }); re(); return true; }
        if ((b = at("[data-s-remove]"))) { const g = E.groups[+b.dataset.gi]; g.steps.splice(+b.dataset.sRemove, 1); re(); return true; }
        if ((b = at("[data-g-remove]"))) { if (E.groups.length > 1 && confirm("Remove this group and its draws?")) { E.groups.splice(+b.dataset.gRemove, 1); re(); } return true; }
        if ((b = at("[data-g-copy]"))) {
            const g = E.groups[+b.dataset.gCopy];
            E.groups.splice(+b.dataset.gCopy + 1, 0, { ...g, key: "g" + Date.now().toString(36), type: "", numbers: "", qty: 1, steps: g.steps.map(s => ({ description: s.description, per_building_amount: s.per_building_amount, retainage_pct: s.retainage_pct })), retLine: null });
            re(); return true;
        }
        if (at("[data-g-add]")) { E.groups.push({ key: "g" + Date.now().toString(36), name: "", type: "", numbers: "", qty: 1, note: "", retention: true, budget_line_id: null, steps: [{ description: "", per_building_amount: "", retainage_pct: null }] }); re(); return true; }
        if ((b = at("[data-split]"))) {
            const g = E.groups[+b.dataset.split];
            const total = g.steps.reduce((s, l) => s + num(l.per_building_amount), 0);
            const ans = prompt(`Split ${money(total)} per building into draws by %. Enter the percents separated by slashes, e.g. 30/30/30/10:`, "30/30/30/10");
            if (!ans) return true;
            const parts = ans.split(/[\/,\s]+/).map(num).filter(x => x > 0);
            const sum = parts.reduce((s, x) => s + x, 0);
            if (!parts.length || Math.abs(sum - 100) > 0.01) { alert(`Those add up to ${sum}%. They need to add up to 100%.`); return true; }
            const old = g.steps;
            let left = r2(total);
            g.steps = parts.map((x, i) => {
                const amt = i === parts.length - 1 ? left : r2(total * x / 100);
                left = r2(left - amt);
                return { ...(old[i] || {}), id: (old[i] || {}).id, description: (old[i] || {}).description || "", per_building_amount: amt, retainage_pct: (old[i] || {}).retainage_pct ?? null };
            });
            re(); return true;
        }
        return false;
    }

    async function saveEditor() {
        if (busy) return;
        if (!editor.manual) { saveSovEditor(); return; }
        const E = editor, msg = $("poEdMsg");
        const lines = E.lines.map((l, i) => ({ ...l, description: String(l.description || "").trim(), sort_order: i + 1, qty: num(l.qty), unit_cost: num(l.unit_cost) }));
        if (lines.some(l => !l.description)) { msg.textContent = "Every item needs a description."; return; }
        lines.forEach(l => { l.original_amount = r2(l.qty * l.unit_cost); });
        busy = true; msg.textContent = "";
        try {
            let po = E.po;
            if (!po) {
                const vid = $("poEdVendor").value;
                if (!vid) { msg.textContent = "Pick a vendor."; busy = false; return; }
                const v = E.vendors.find(x => String(x.id) === vid);
                const { data: poNo, error: e0 } = await client().rpc("next_po_number", { p_project_id: project.id });
                if (e0) throw e0;
                const ins = await client().from("purchase_orders").insert({
                    project_id: project.id, po_number: poNo, kind: "manual", company_id: Number(vid), vendor_name: v ? v.Name : "Vendor",
                    title: $("poEdTitle").value.trim() || null, needed_by: $("poEdNeeded").value || null, ship_to: $("poEdShip").value.trim() || null,
                    notes: $("poEdNotes").value.trim() || null, tax_pct: num($("poEdTax").value), status: "draft_sov",
                    created_by: staffId(), created_by_name: staffName()
                }).select("*").single();
                if (ins.error) throw ins.error;
                po = ins.data;
            } else {
                const up = await client().from("purchase_orders").update({ tax_pct: num($("poEdTax").value), notes: $("poEdNotes").value.trim() || null }).eq("id", po.id);
                if (up.error) throw up.error;
            }
            await writeLines(po, E.po ? E.po.lines : [], lines.map(l => ({ id: l.id, po_id: po.id, sort_order: l.sort_order, description: l.description, budget_line_id: l.budget_line_id || null,
                qty: l.qty, unit: l.unit || null, unit_cost: l.unit_cost, original_amount: l.original_amount })));
            closePopup("poManualOverlay");
            toast(E.po ? "Saved." : `${po.po_number} saved as a draft.`);
            openPoId = po.id;
            await reload();
        } catch (e) {
            console.error("[po] save:", e);
            msg.textContent = "Couldn't save. " + (e.message || "");
        } finally { busy = false; }
    }

    async function saveSovEditor() {
        const E = editor, p = E.po, msg = $("poEdMsg");
        const rows = [];
        let sort = 0;
        for (const g of E.groups) {
            const name = String(g.name || "").trim();
            const qty = Math.max(1, Math.round(num(g.qty)) || 1);
            if (!name) { msg.textContent = "Every group needs a scope name."; return; }
            if (!g.steps.length || g.steps.some(s => !String(s.description || "").trim())) { msg.textContent = `Every draw in "${name}" needs a description.`; return; }
            const common = { po_id: p.id, group_key: g.key, group_name: name, building_type: String(g.type || "").trim() || null, building_numbers: String(g.numbers || "").trim() || null,
                building_qty: qty, group_note: String(g.note || "").trim() || null, budget_line_id: g.budget_line_id || null, cost_code: g.cost_code || null, area_id: g.area_id || null };
            g.steps.forEach((s, i) => {
                const per = r2(num(s.per_building_amount));
                const ret = String(s.retainage_pct ?? "").trim() === "" ? null : num(s.retainage_pct);
                rows.push({ ...common, id: s.id, sort_order: ++sort, step_no: i + 1, description: String(s.description).trim(), per_building_amount: per, retainage_pct: ret,
                    is_retention: false, original_amount: r2(per * qty) });
            });
            if (g.retention) rows.push({ ...common, id: g.retLine ? g.retLine.id : undefined, sort_order: ++sort, step_no: g.steps.length + 1, description: `${name} - Retention`,
                per_building_amount: 0, retainage_pct: 0, is_retention: true, original_amount: 0 });
        }
        busy = true; msg.textContent = "";
        try {
            const up = await client().from("purchase_orders").update({ retainage_pct: num($("poEdRet").value) }).eq("id", p.id);
            if (up.error) throw up.error;
            await writeLines(p, p.lines, rows);
            closePopup("poManualOverlay");
            toast("Schedule of values saved.");
            await reload();
        } catch (e) {
            console.error("[po] save sov:", e);
            msg.textContent = "Couldn't save. " + (e.message || "");
        } finally { busy = false; }
    }

    async function writeLines(po, before, rows) {
        const keep = rows.filter(r => r.id).map(r => r.id);
        const gone = (before || []).filter(l => !keep.includes(l.id)).map(l => l.id);
        if (gone.length) { const d = await client().from("po_lines").delete().in("id", gone); if (d.error) throw d.error; }
        for (const r of rows.filter(r => r.id)) { const { id, ...rest } = r; const u = await client().from("po_lines").update(rest).eq("id", id); if (u.error) throw u.error; }
        const fresh = rows.filter(r => !r.id).map(({ id, ...rest }) => rest);
        if (fresh.length) { const i2 = await client().from("po_lines").insert(fresh); if (i2.error) throw i2.error; }
    }

    async function setStatus(p, patch, done) {
        const { error } = await client().from("purchase_orders").update(patch).eq("id", p.id);
        if (error) { toast("Couldn't update the PO. " + error.message, "error"); return; }
        toast(done); await reload();
    }

    function sendPo(p) {
        if (p.kind === "contract") {
            const off = awardGap(p);
            if (off && !confirm(`The SOV adds up to ${money(p.original)}, but the award was ${money(p.award)}. Send anyway?`)) return;
            if (releasesOf(p).unnumbered && !confirm("Some groups have no building numbers, so their draws won't have their own PO numbers. Send anyway?")) return;
        }
        if (p.lines.some(l => !hasBudget(l) && !l.is_retention) && S.budgetLines.length) {
            if (!confirm("Some lines don't have a budget line yet, so their billing won't feed the draws. Send anyway?")) return;
        }
        if (p.kind === "contract") {
            setStatus(p, { status: "sov_sent", sov_sent_at: new Date().toISOString(), sov_sent_by_name: staffName() },
                "SOV sent. The vendor sees it in the vendor portal under My Projects.");
            notifyVendor(p, "sov_sent");
        } else {
            setStatus(p, { status: "active", sov_sent_at: new Date().toISOString(), sov_sent_by_name: staffName() }, "PO sent. The vendor can bill against it in the vendor portal.");
            notifyVendor(p, "po_sent");
        }
    }

    async function notifyVendor(p, event) {
        try { await client().functions.invoke("vendor-admin", { body: { action: "po_notify", po_id: p.id, event } }); }
        catch (e) { console.warn("[po] vendor email:", e); }
    }

    function openAdjust(p) {
        const pop = popup("poAdjOverlay", `${p.po_number} · apply a change`, `
            <p class="auth-inline-copy">Changes adjust an existing line. The line keeps its original amount and shows every change with its note.</p>
            <form class="auth-form" onsubmit="return false">
                <label class="auth-field">Line<select id="poAdjLine">${p.lines.map(l => `<option value="${l.id}">${esc(l.description)} · now ${money(l.current)}</option>`).join("")}</select></label>
                <label class="auth-field">Type<select id="poAdjKind"><option value="vpo">VPO (change order)</option><option value="adjust">Other change</option></select></label>
                <label class="auth-field">VPO / reference #<input type="text" id="poAdjRef" maxlength="40" placeholder="e.g. VPO-WBP-2-1-12"></label>
                <label class="auth-field">Amount ($) <small>— use a minus sign to lower the line</small><input type="text" inputmode="decimal" id="poAdjAmt" placeholder="e.g. 6400 or -2200"></label>
                <label class="auth-field">Note<textarea id="poAdjNote" rows="2" maxlength="500" placeholder="What changed and why"></textarea></label>
                <p class="auth-message" id="poAdjMsg"></p>
            </form>
            <div class="popup-buttons"><button type="button" class="auth-button auth-button--secondary" data-close>Cancel</button><button type="button" class="auth-button" data-adj-save>Apply</button></div>`);
        pop.el._po = p;
    }

    async function saveAdjust(p) {
        const amt = r2(num($("poAdjAmt").value)), note = $("poAdjNote").value.trim(), msg = $("poAdjMsg");
        if (!amt) { msg.textContent = "Enter an amount."; return; }
        if (!note) { msg.textContent = "Add a note so everyone can see why."; return; }
        const kind = $("poAdjKind").value;
        let vpoId = null;
        const ref = $("poAdjRef").value.trim();
        if (kind === "vpo" && ref) {
            const { data } = await client().from("vpos").select("id").eq("project_id", project.id).eq("vpo_number", ref).maybeSingle();
            vpoId = data ? data.id : null;
        }
        const { error } = await client().from("po_line_changes").insert({
            po_line_id: $("poAdjLine").value, po_id: p.id, kind, vpo_id: vpoId, ref_number: ref || null, amount: amt, note,
            created_by: staffId(), created_by_name: staffName()
        });
        if (error) { msg.textContent = "Couldn't apply it. " + error.message; return; }
        closePopup("poAdjOverlay"); toast("Change applied."); await reload();
    }

    function renderPRs() {
        const root = $("prRoot");
        if (!root) return;
        if (openPrId && S.prs.some(r => r.id === openPrId)) { renderPrDetail(root, S.prs.find(r => r.id === openPrId)); return; }
        openPrId = null;
        const poById = new Map(S.pos.map(p => [p.id, p]));
        const open = ["submitted", "pm_approved"], filters = [["open", "Needs review"], ["approved", "Approved"], ["paid", "Paid"], ["rejected", "Sent back"], ["all", "All"]];
        const match = r => prFilter === "all" || (prFilter === "open" ? open.includes(r.status) : r.status === prFilter);
        const rows = S.prs.filter(match);
        root.innerHTML = `
            <div class="acct-toolbar"><div class="acct-filter" role="group" aria-label="Filter pay requests">
                ${filters.map(([k, l]) => `<button type="button" class="acct-filter-btn${prFilter === k ? " is-on" : ""}" data-po="pr-filter" data-k="${k}">${l} <small>${S.prs.filter(r => k === "all" || (k === "open" ? open.includes(r.status) : r.status === k)).length}</small></button>`).join("")}
            </div></div>
            ${rows.length ? `<div class="acct-table-wrap"><table class="acct-table">
                <thead><tr><th>Pay request</th><th>Vendor</th><th>Submitted</th><th class="acct-num">Billed</th><th class="acct-num">Amount due</th><th>Status</th></tr></thead>
                <tbody>${rows.map(r => { const p = poById.get(r.po_id) || {}; return `<tr class="po-row" data-po="open-pr" data-id="${r.id}" tabindex="0">
                    <td><strong class="po-link">#${r.request_number}</strong> <small class="dr-muted">${esc(p.po_number || "")}</small></td>
                    <td>${esc(p.vendor_name || "")}</td><td class="dr-muted">${niceDate(r.submitted_at, true)}</td>
                    <td class="acct-num">${money(r.gross_amount)}</td><td class="acct-num"><strong>${money(r.net_amount)}</strong></td>
                    <td>${tag(PR_STATUS[r.status] || [r.status, ""])}</td></tr>`; }).join("")}</tbody></table></div>`
                : `<p class="pov-empty">${S.prs.length ? "Nothing here." : "No pay requests yet. Vendors submit them in the vendor portal against their POs."}</p>`}`;
    }

    function renderPrDetail(root, r) {
        const p = S.pos.find(x => x.id === r.po_id) || { lines: [] };
        const lines = S.prl.filter(l => l.pay_request_id === r.id);
        const earlier = S.prs.filter(x => x.po_id === r.po_id && x.request_number < r.request_number && BILLED.includes(x.status)).map(x => x.id);
        const before = new Map();
        S.prl.filter(l => earlier.includes(l.pay_request_id)).forEach(l => before.set(l.po_line_id, (before.get(l.po_line_id) || 0) + Number(l.amount)));
        const key = (lineId, bl) => lineId + "|" + (bl || "");
        const beforeB = new Map();
        S.prl.filter(l => earlier.includes(l.pay_request_id)).forEach(l => beforeB.set(key(l.po_line_id, l.building_label), (beforeB.get(key(l.po_line_id, l.building_label)) || 0) + Number(l.amount)));
        const over = [];
        const rows = lines.map(l => {
            const pl = S.lines.find(x => x.id === l.po_line_id) || { description: "Line", current: 0, building_qty: 1 };
            const unit = l.building_label ? pl.current / (Number(pl.building_qty) || 1) : pl.current;
            const b = beforeB.get(key(l.po_line_id, l.building_label)) || 0;
            const to = unit && l.entered_as !== "retention" ? (b + Number(l.amount)) / unit : 0;
            if (to > 1.0001) over.push({ pl, bl: l.building_label, extra: b + Number(l.amount) - unit, to });
            const entered = l.entered_as === "retention" ? "Retention release" : l.entered_as === "pct" ? Number(l.entered_value) + "%" : money(l.entered_value);
            return `<tr><td><strong>${esc(pl.description)}</strong>${pl.group_name && !pl.is_retention ? `<br><small class="dr-muted">${esc([pl.group_name, pl.building_type].filter(Boolean).join(" — "))}</small>` : ""}</td>
                <td>${esc(l.building_label || "All")}</td>
                <td class="acct-num">${money(unit)}</td><td class="acct-num dr-muted">${l.entered_as === "retention" ? "" : pct(unit ? b / unit : 0)}</td>
                <td class="acct-num"><span class="po-chip po-chip--plain">${entered}</span></td>
                <td class="acct-num"><strong>${money(l.amount)}</strong></td><td class="acct-num ${to > 1.0001 ? "pov-warn" : ""}"><strong>${l.entered_as === "retention" ? "" : pct(to)}</strong></td></tr>`;
        }).join("");
        const myTurn = (r.status === "submitted" && can.pm_approve) || (r.status === "pm_approved" && can.acct_approve);
        const canPay = r.status === "approved" && can.acct_approve;
        const step = (n, title, sub, state) => `<div class="po-step"><span class="po-step-dot po-step-dot--${state}">${state === "done" ? "✓" : n}</span><span><strong>${title}</strong><br><small class="dr-muted">${sub}</small></span></div>`;
        const pmState = r.pm_decided_at ? (r.status === "rejected" && !r.acct_decided_at ? "rej" : "done") : (r.status === "submitted" ? "now" : "wait");
        const acState = r.acct_decided_at ? (r.status === "rejected" ? "rej" : "done") : (r.status === "pm_approved" ? "now" : "wait");
        root.innerHTML = `
            <button type="button" class="dr-back" data-po="pr-back">‹ Pay requests</button>
            <div class="dr-ed-head"><div>
                <div class="po-title"><h2>Pay request #${r.request_number}</h2>${tag(PR_STATUS[r.status] || [r.status, ""])}</div>
                <p class="dr-muted">${esc(p.vendor_name || "")} · <button type="button" class="dr-linkbtn" data-po="open" data-id="${p.id}">${esc(p.po_number || "")}</button> · submitted ${niceDate(r.submitted_at, true)}${r.submitted_by_name ? " by " + esc(r.submitted_by_name) : ""}</p>
            </div></div>
            ${over.map(o => `<p class="dr-note"><strong>${esc(o.pl.description)}${o.bl ? " · " + esc(o.bl) : ""} would be billed to ${pct(o.to)}.</strong> That's ${money(o.extra)} over the line. You can still approve it, or reject it and ask the vendor to wait for a VPO.</p>`).join("")}
            ${r.status === "rejected" && r.reject_note ? `<p class="dr-note">Sent back: ${esc(r.reject_note)}</p>` : ""}
            <div class="pov-columns">
                <section class="pov-section pov-col-main">
                    <div class="pov-section-head"><h2>Billed this period</h2></div>
                    <div class="acct-table-wrap"><table class="acct-table po-sov">
                        <thead><tr><th>Draw</th><th>Building</th><th class="acct-num">Value</th><th class="acct-num">Before</th><th class="acct-num">Vendor entered</th><th class="acct-num">This period</th><th class="acct-num">To date</th></tr></thead>
                        <tbody>${rows}</tbody></table></div>
                    <div class="po-sum">
                        <span>Billed this period</span><strong>${money(r.gross_amount)}</strong>
                        <span>Less retainage</span><span>−${money(r.retainage_amount)}</span>
                        ${Number(r.deduction_amount) ? `<span>Back charges${r.deduction_note ? " · " + esc(r.deduction_note) : ""}</span><span>−${money(r.deduction_amount)}</span>` : ""}
                        <span class="po-sum-total">Amount due</span><strong class="po-sum-total">${money(r.net_amount)}</strong>
                        <span>Paid by</span><span>Mailed check${r.check_number ? " #" + esc(r.check_number) : ""}</span>
                    </div>
                </section>
                <section class="pov-section pov-col-side">
                    <div class="pov-section-head"><h2>Vendor's invoice</h2></div>
                    ${r.project_files ? `<button type="button" class="po-file" data-po="pr-file" data-id="${r.id}"><strong>${esc(r.project_files.file_name)}</strong><small class="dr-muted">${r.invoice_number ? "Invoice " + esc(r.invoice_number) + " · " : ""}click to preview</small></button>` : `<p class="pov-empty">No invoice attached.</p>`}
                    <div class="pov-section-head"><h2>Approvals</h2></div>
                    ${step(1, "Project Manager", r.pm_decided_at ? `${pmState === "rej" ? "Sent back" : "Approved"} by ${esc(r.pm_decided_by_name || "")} · ${niceDate(r.pm_decided_at, true)}` : (r.status === "submitted" ? "Waiting" : "—"), pmState)}
                    ${step(2, "Accounting", r.acct_decided_at ? `${acState === "rej" ? "Sent back" : "Approved"} by ${esc(r.acct_decided_by_name || "")} · ${niceDate(r.acct_decided_at, true)}` : (r.status === "pm_approved" ? "Waiting" : "After the PM approves"), acState)}
                    ${r.paid_at ? step(3, "Paid", niceDate(r.paid_at, true), "done") : ""}
                    ${myTurn ? `<div class="po-decide" id="poDecide">
                        <button type="button" class="auth-button auth-button--secondary" data-po="reject" data-id="${r.id}">Reject…</button>
                        <button type="button" class="auth-button" data-po="approve" data-id="${r.id}">Approve</button></div>` : ""}
                    ${canPay ? `<div class="po-decide"><label class="po-inline">Check # <input type="text" id="poCheckNo" maxlength="20"></label><button type="button" class="auth-button" data-po="paid" data-id="${r.id}">Mark paid</button></div>` : ""}
                </section>
            </div>`;
    }

    async function decide(id, decision, note) {
        if (busy) return; busy = true;
        try {
            const { error } = await client().rpc("pay_request_decide", { p_id: id, p_decision: decision, p_note: note || null });
            if (error) throw error;
            toast({ approve: "Approved.", reject: "Sent back to the vendor with your note.", paid: "Marked paid." }[decision]);
            try { await client().functions.invoke("vendor-admin", { body: { action: "pay_request_notify", pay_request_id: id, decision } }); } catch (e) {  }
            await reload();
        } catch (e) {
            const m = String(e.message || "");
            toast(m.includes("note_required") ? "Add a note for the vendor." : m.includes("not_allowed") ? "You can't approve this step." : m.includes("wrong_status") ? "Someone already decided this one. Refreshing." : "Couldn't save. " + m, "error");
            await reload();
        } finally { busy = false; }
    }

    function openReject(id) {
        const box = $("poDecide"); if (!box) return;
        box.innerHTML = `<label class="auth-field">Why are you sending it back? (the vendor sees this)<textarea id="poRejectNote" rows="3" maxlength="1000"></textarea></label>
            <div class="po-decide"><button type="button" class="dr-linkbtn" data-po="reject-cancel">Cancel</button><button type="button" class="auth-button auth-button--red" data-po="reject-send" data-id="${id}">Send back to vendor</button></div>`;
        $("poRejectNote").focus();
    }

    async function previewInvoice(r) {
        const f = r.project_files; if (!f) return;
        window.FilePreview && window.FilePreview.open({
            name: f.file_name,
            getUrl: async () => { const { data, error } = await client().storage.from(f.bucket || "project-documents").createSignedUrl(f.storage_path, 600); if (error) throw error; return data.signedUrl; },
            getDownloadUrl: async () => { const { data } = await client().storage.from(f.bucket || "project-documents").createSignedUrl(f.storage_path, 600, { download: f.file_name }); return data.signedUrl; }
        });
    }

    function popup(id, title, html, wide) {
        let el = $(id);
        if (!el) {
            el = document.createElement("div");
            el.className = "popup-overlay hidden"; el.id = id;
            el.innerHTML = `<div class="popup${wide ? " po-popup--wide" : ""}"><div class="po-pop-head"><h2></h2><button type="button" class="file-preview-close-btn" data-close aria-label="Close">✕</button></div><div class="po-pop-body"></div></div>`;
            document.body.appendChild(el);
            el.addEventListener("click", onPopupClick);
            el.addEventListener("input", editorInput);
            el.addEventListener("change", editorInput);
        }
        el.querySelector("h2").textContent = title;
        const body = el.querySelector(".po-pop-body");
        body.innerHTML = html;
        el.classList.remove("hidden");
        document.body.classList.add("popup-active");
        return { el, body };
    }
    function closePopup(id) {
        const el = $(id); if (el) el.classList.add("hidden");
        if (!document.querySelector(".popup-overlay:not(.hidden)")) document.body.classList.remove("popup-active");
    }

    function onPopupClick(e) {
        const ov = e.currentTarget;
        if (e.target === ov || e.target.closest("[data-close]")) { closePopup(ov.id); return; }
        const pick = e.target.closest("[data-po='pick-award']");
        if (pick && ov._ctx) { const inv = ov._ctx.list.find(i => i.id === pick.dataset.id); createFromAward(inv, ov._ctx.pkgById.get(inv.package_id)); return; }
        if (e.target.closest("[data-xl-save]")) { saveExcel(); return; }
        if (sovEditorClick(e, ov.querySelector(".po-pop-body"))) return;
        if (e.target.closest("[data-tpl-po-use]") && window.AcctTemplates && editor && editor.manual) {
            window.AcctTemplates.pick("po_items", "Replaces the items below.").then(t => {
                if (!t) return;
                const b = t.body || {}, bl = (editor.lines[0] || {}).budget_line_id || null;
                const keep = { vendor: ($("poEdVendor") || {}).value, title: ($("poEdTitle") || {}).value, needed: ($("poEdNeeded") || {}).value, ship: ($("poEdShip") || {}).value };
                editor.lines = (b.items || []).map(it => ({ description: it.description, qty: it.qty, unit: it.unit, unit_cost: it.unit_cost, budget_line_id: bl }));
                renderEditor({ body: ov.querySelector(".po-pop-body") });
                if ($("poEdVendor") && keep.vendor) $("poEdVendor").value = keep.vendor;
                if ($("poEdTitle")) $("poEdTitle").value = keep.title || t.name;
                if ($("poEdNeeded") && keep.needed) $("poEdNeeded").value = keep.needed;
                if ($("poEdShip") && keep.ship) $("poEdShip").value = keep.ship;
                if ($("poEdTax")) $("poEdTax").value = b.tax_pct ?? 0;
                if ($("poEdNotes") && b.notes) $("poEdNotes").value = b.notes;
            });
            return;
        }
        if (e.target.closest("[data-tpl-po-save]") && window.AcctTemplates && editor && editor.manual) {
            const items = editor.lines.filter(l => String(l.description || "").trim()).map(l => ({ description: String(l.description).trim(), qty: num(l.qty), unit: String(l.unit || "").trim(), unit_cost: num(l.unit_cost) }));
            if (!items.length) { alert("Add the items first."); return; }
            window.AcctTemplates.save("po_items", { items, tax_pct: num(($("poEdTax") || {}).value), notes: (($("poEdNotes") || {}).value || "").trim() || undefined }, ($("poEdTitle") || {}).value || "");
            return;
        }
        if (e.target.closest("[data-ed-add]")) {
            const last = editor.lines[editor.lines.length - 1] || {};
            editor.lines.push({ description: "", qty: 1, unit: last.unit || "ea", unit_cost: 0, budget_line_id: last.budget_line_id || null });
            renderEditor({ body: ov.querySelector(".po-pop-body") }); return;
        }
        const rm = e.target.closest("[data-ed-remove]");
        if (rm) { editor.lines.splice(+rm.dataset.edRemove, 1); renderEditor({ body: ov.querySelector(".po-pop-body") }); return; }
        if (e.target.closest("[data-ed-save]")) { saveEditor(); return; }
        if (e.target.closest("[data-adj-save]") && ov._po) { saveAdjust(ov._po); }
    }

    function onClick(e) {
        const b = e.target.closest("[data-po]"); if (!b) return;
        const a = b.dataset.po, p = openPoId ? S.pos.find(x => x.id === openPoId) : null;
        if (a === "filter") { poFilter = b.dataset.k; renderPOs(); }
        else if (a === "pr-filter") { prFilter = b.dataset.k; renderPRs(); }
        else if (a === "open") { openPoId = b.dataset.id; if (window.AccountingTabs) window.AccountingTabs.show("po"); renderPOs(); window.scrollTo({ top: 0 }); }
        else if (a === "back") { openPoId = null; renderPOs(); }
        else if (a === "hist") { const id = b.dataset.id; openHist.has(id) ? openHist.delete(id) : openHist.add(id); renderPOs(); }
        else if (a === "new-award") openNewFromAward();
        else if (a === "new-manual") openNewManual();
        else if (a === "new-excel") openFromExcel();
        else if (a === "view") { poView = b.dataset.k; renderPOs(); }
        else if (a === "exhibit" && p) previewExhibit(p);
        else if (a === "templates" && window.AcctTemplates) window.AcctTemplates.openLibrary();
        else if (a === "edit-lines" && p) openLineEditor(p);
        else if (a === "send" && p) sendPo(p);
        else if (a === "adjust" && p) openAdjust(p);
        else if (a === "apply-vpo" && window.POApply) window.POApply.pick(project.id, "vpo");
        else if (a === "apply-bc" && window.POApply) window.POApply.pick(project.id, "bc");
        else if (a === "close" && p) { if (confirm(`Close ${p.po_number}? The vendor can't bill it after this.`)) setStatus(p, { status: "closed" }, "PO closed."); }
        else if (a === "void" && p) { if (confirm(`Void ${p.po_number}? It stays on record but can't be used.`)) setStatus(p, { status: "void" }, "PO voided."); }
        else if (a === "open-pr") { openPrId = b.dataset.id; if (window.AccountingTabs) window.AccountingTabs.show("payreq"); renderPRs(); window.scrollTo({ top: 0 }); }
        else if (a === "pr-back") { openPrId = null; renderPRs(); }
        else if (a === "pr-file") previewInvoice(S.prs.find(r => r.id === b.dataset.id));
        else if (a === "approve") decide(b.dataset.id, "approve");
        else if (a === "reject") openReject(b.dataset.id);
        else if (a === "reject-cancel") renderPRs();
        else if (a === "reject-send") { const n = $("poRejectNote").value.trim(); if (!n) { $("poRejectNote").focus(); return; } decide(b.dataset.id, "reject", n); }
        else if (a === "paid") decide(b.dataset.id, "paid", ($("poCheckNo") || {}).value || "");
    }
    function onKey(e) { if (e.key === "Enter" && e.target.matches("tr[data-po]")) onClick(e); }

    function wire() {
        ["poRoot", "prRoot"].forEach(id => { const el = $(id); if (el) { el.addEventListener("click", onClick); el.addEventListener("keydown", onKey); } });
    }

    async function init(p) {
        project = p;
        can = await access();
        if (!can.view && !can.acct_approve) return;
        document.querySelectorAll('[data-acct-tab="po"], [data-acct-tab="payreq"]').forEach(b => { b.hidden = false; });
        if (window.AccountingTabs) window.AccountingTabs.refreshFromHash();
        await reload();
    }

    window.ProjectPO = { reload: () => project && reload(), data: () => S, access: () => can };
    window.addEventListener("project-shell:ready", e => { const p = e.detail && e.detail.project; if (p) init(p); });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
    else wire();
})();
