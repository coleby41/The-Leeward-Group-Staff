/* ===========================================================
   ACCOUNTING › HOME — the project's accounting summary (2026-12-06)
   Design: https://claude.ai/artifact/WrYWHCGNfLfRkhHVQwBKWJ (Main board)

   Waiting on you · money strip (budget, committed, billed, paid, approved
   unpaid, left to commit) · cost to complete by budget group · cash needed
   (approved, unpaid — vendors are paid within 30 days) · retainage held by
   vendor · watch list · tools (CSV exports, QuickBooks coming).

   Data: js/project-po.js (POs, pay requests — "project-po:loaded"),
   js/draws-core.js (budget + draws), project_invoices (no-PO invoices),
   bid_invites (awards with no PO yet). Shows what this person can see;
   with no PO or draws access it shows invoices only.
=========================================================== */
(function () {
    "use strict";
    const $ = id => document.getElementById(id);
    const sb = () => window.supabaseClient;
    function esc(s) { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; }
    const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
    const money = n => (Number(n) || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
    const short = n => { const a = Math.abs(n); return (n < 0 ? "−" : "") + (a >= 1e6 ? "$" + (a / 1e6).toFixed(2) + "M" : a >= 1e4 ? "$" + Math.round(a / 1e3) + "k" : money(a)); };
    const pct = n => Math.round((Number(n) || 0) * 100) + "%";
    const day = 864e5;

    let project = null, po = null, poCan = {}, draws = null, drawsCan = {}, invoices = [], awards = [], loading = false;

    async function loadOther() {
        const pid = project.id;
        const [inv, dc] = await Promise.all([
            sb().from("project_invoices").select("*").eq("project_id", pid),
            window.Draws ? window.Draws.access(pid) : {}
        ]);
        invoices = inv.error ? [] : (inv.data || []);
        drawsCan = dc || {};
        draws = null;
        if (drawsCan.view) { try { draws = await window.Draws.load(pid); } catch (e) { draws = null; } }
        // Awarded bids, to spot ones with no PO yet.
        try {
            const { data: pkgs } = await sb().from("bid_packages").select("id, name").eq("project_id", pid);
            const ids = (pkgs || []).map(p => p.id);
            const { data: inv2 } = ids.length ? await sb().from("bid_invites").select("id, package_id, company_name, awarded_amount, bid_amount").in("package_id", ids).eq("status", "awarded") : { data: [] };
            const name = new Map((pkgs || []).map(p => [p.id, p.name]));
            awards = (inv2 || []).map(a => ({ ...a, package_name: name.get(a.package_id) || "" }));
        } catch (e) { awards = []; }
    }

    function render() {
        const root = $("acctHomePanel");
        if (!root || !project) return;
        const S = po;
        const hasPo = Boolean(S && (poCan.view || poCan.acct_approve));
        const counted = ["submitted", "pm_approved", "approved", "paid"];
        const prs = hasPo ? S.prs : [];
        const pos = hasPo ? S.pos.filter(p => p.status !== "void") : [];
        const invApproved = invoices.filter(i => !i.approval_status || i.approval_status === "approved");

        /* --- money --- */
        const budget = draws ? draws.lines.reduce((s, l) => s + l.total_budget, 0) : 0;
        const committed = r2(pos.reduce((s, p) => s + p.current, 0) + invApproved.reduce((s, i) => s + Number(i.total_due), 0));
        const billed = r2(pos.reduce((s, p) => s + p.billed, 0) + invApproved.reduce((s, i) => s + Number(i.total_due), 0));
        const paid = r2(prs.filter(r => r.status === "paid").reduce((s, r) => s + Number(r.net_amount), 0) + invApproved.filter(i => i.paid).reduce((s, i) => s + Number(i.total_due), 0));
        const owedPr = prs.filter(r => r.status === "approved");
        const owedInv = invApproved.filter(i => !i.paid && i.approval_status === "approved");
        const unpaid = r2(owedPr.reduce((s, r) => s + Number(r.net_amount), 0) + owedInv.reduce((s, i) => s + Number(i.total_due), 0));

        /* --- waiting on you --- */
        const todo = [];
        prs.forEach(r => {
            const p = S.pos.find(x => x.id === r.po_id) || {};
            if ((r.status === "submitted" && poCan.pm_approve) || (r.status === "pm_approved" && poCan.acct_approve))
                todo.push({ tone: "amber", title: `Pay request #${r.request_number} · ${p.vendor_name || ""}`, sub: `${p.po_number || ""} · ${r.status === "submitted" ? "PM review" : "Accounting review"}`, amount: r.gross_amount, go: "payreq", id: r.id, kind: "pr" });
        });
        invoices.forEach(i => {
            if ((i.approval_status === "submitted" && poCan.pm_approve) || (i.approval_status === "pm_approved" && poCan.acct_approve))
                todo.push({ tone: "amber", title: `Invoice (no PO) · ${i.vendor_name}`, sub: `#${i.invoice_number}${i.budget_line_id ? "" : " · needs a budget line"}`, amount: i.total_due, go: "invoices" });
        });
        if (poCan.manage) pos.filter(p => p.status === "sov_sent" && (p.vendor_comment || p.lines.some(l => l.vendor_comment)))
            .forEach(p => todo.push({ tone: "amber", title: `SOV comments · ${p.vendor_name}`, sub: `${p.po_number} · answer the vendor's comments`, amount: p.current, go: "po", id: p.id, kind: "po" }));
        if (poCan.manage) pos.filter(p => p.status === "draft_sov").forEach(p => todo.push({ tone: "blue", title: `Draft ${p.kind === "contract" ? "SOV" : "PO"} · ${p.vendor_name}`, sub: `${p.po_number} · not sent to the vendor yet`, amount: p.current, go: "po", id: p.id, kind: "po" }));
        const draft = draws && drawsCan.edit ? [...draws.draws].reverse().find(d => d.status === "draft" && !d.is_opening_balance) : null;
        if (draft) todo.push({ tone: "blue", title: `Draw #${draft.draw_number} is a draft`, sub: `period to ${draft.period_to || "—"}`, amount: null, go: "draws" });

        /* --- cost to complete by budget group --- */
        let groups = [];
        if (draws && draws.lines.length) {
            const byGroup = new Map();
            draws.lines.forEach(l => { if (!byGroup.has(l.groupId)) byGroup.set(l.groupId, { name: l.groupName, budget: 0, committed: 0, billed: 0, lineIds: new Set() }); const g = byGroup.get(l.groupId); g.budget += l.total_budget; g.lineIds.add(l.id); });
            const groupOf = id => { for (const g of byGroup.values()) if (g.lineIds.has(id)) return g; return null; };
            if (hasPo) S.lines.forEach(l => {
                const p = S.pos.find(x => x.id === l.po_id); if (!p || p.status === "void" || l.is_retention || !l.budget_line_id) return;
                const g = groupOf(l.budget_line_id); if (g) { g.committed += l.current; g.billed += l.billed; }
            });
            invApproved.forEach(i => { const g = i.budget_line_id ? groupOf(i.budget_line_id) : null; if (g) { g.committed += Number(i.total_due); g.billed += Number(i.total_due); } });
            groups = [...byGroup.values()];
        }

        /* --- cash needed (approved, unpaid; due 30 days after approval) --- */
        const now = Date.now();
        const buckets = [["Past due", -Infinity, 0], ["This week", 0, 7], ["Next week", 7, 14], ["In 2–3 weeks", 14, 28], ["Later", 28, Infinity]].map(([label, a, b]) => ({ label, a, b, amount: 0, n: 0 }));
        const due = (iso) => (iso ? new Date(iso).getTime() + 30 * day : now);
        owedPr.forEach(r => { const d = (due(r.acct_decided_at) - now) / day; const b = buckets.find(x => d >= x.a && d < x.b) || buckets[1]; b.amount += Number(r.net_amount); b.n++; });
        owedInv.forEach(i => { const d = (due(i.acct_decided_at || i.created_at) - now) / day; const b = buckets.find(x => d >= x.a && d < x.b) || buckets[1]; b.amount += Number(i.total_due); b.n++; });
        const maxB = Math.max(1, ...buckets.map(b => b.amount));

        /* --- retainage held by vendor --- */
        const held = new Map();
        if (hasPo) {
            const vendorOf = new Map(S.pos.map(p => [p.id, p.vendor_name]));
            prs.filter(r => counted.includes(r.status)).forEach(r => {
                const v = vendorOf.get(r.po_id) || "Vendor";
                const released = S.prl.filter(l => l.pay_request_id === r.id && l.entered_as === "retention").reduce((s, l) => s + Number(l.amount), 0);
                held.set(v, (held.get(v) || 0) + Number(r.retainage_amount) - released);
            });
        }
        const heldList = [...held.entries()].filter(([, a]) => a > 0.005).sort((a, b) => b[1] - a[1]);
        const heldTotal = heldList.reduce((s, [, a]) => s + a, 0);

        /* --- watch list --- */
        const watch = [];
        groups.filter(g => g.committed > g.budget + 0.5 && g.budget > 0).forEach(g => watch.push({ tone: "red", tag: "Over budget", title: `${g.name} is over budget`, sub: `committed ${short(g.committed)} vs ${short(g.budget)} budget` }));
        pos.filter(p => p.status === "active" && p.current && p.billed / p.current >= 0.95).forEach(p => watch.push({ tone: "amber", tag: "Near 100%", title: `${p.vendor_name} is ${pct(p.billed / p.current)} billed`, sub: `${p.po_number} · ${money(p.current - p.billed)} left` }));
        if (hasPo) {
            const withPo = new Set(S.pos.filter(p => p.status !== "void").map(p => p.bid_invite_id).filter(Boolean));
            awards.filter(a => !withPo.has(a.id)).forEach(a => watch.push({ tone: "amber", tag: "Needs PO", title: `${a.company_name} has no PO yet`, sub: `${a.package_name} · awarded ${money(a.awarded_amount ?? a.bid_amount)}` }));
        }
        const untaggedPo = hasPo ? S.lines.filter(l => !l.budget_line_id && !l.is_retention && !l.is_misc && S.pos.some(p => p.id === l.po_id && p.status !== "void")).length : 0;
        if (untaggedPo && draws && draws.lines.length) watch.push({ tone: "amber", tag: "Draws", title: `${untaggedPo} PO line${untaggedPo === 1 ? " has" : "s have"} no budget line`, sub: "Their billing won't feed the draws until a budget line is set" });

        /* --- tiles --- */
        const tiles = [
            ["Budget", budget ? short(budget) : "—", draws ? `${draws.lines.length} budget lines` : "Set up on the Budget tab"],
            ["Committed", short(committed), budget ? `${pct(committed / budget)} of budget` : `${pos.length} POs`],
            ["Billed to date", short(billed), committed ? `${pct(billed / committed)} of committed` : ""],
            ["Paid", short(paid), "mailed checks"],
            ["Approved, unpaid", short(unpaid), `${owedPr.length + owedInv.length} to pay`],
            ["Left to commit", budget ? short(budget - committed) : "—", "no PO yet"]
        ];
        const tone = t => ({ red: "po-tag--red", amber: "po-tag--amber", blue: "po-tag--blue" }[t] || "po-tag--gray");

        if (!hasPo && !draws) {
            root.innerHTML = `<div class="ah">
                <div class="ah-kpis ah-kpis--3">
                    <div><span>Invoices</span><strong>${invoices.length}</strong></div>
                    <div><span>Approved, unpaid</span><strong>${short(unpaid)}</strong></div>
                    <div><span>Paid</span><strong>${short(paid)}</strong></div>
                </div>
                <p class="ah-note">Purchase orders, draws and the budget show here for Accounting and the project's PM.</p></div>`;
            return;
        }

        const kpi = ([l, v, s]) => `<div><span>${l}</span><strong>${v}</strong><small>${esc(s)}</small></div>`;
        // Simplified (2026-12-06): waiting on you, three numbers, cash + retainage.
        // The CSV reports sit in a small menu.
        const three = [tiles[0], tiles[1], tiles[2]];
        root.innerHTML = `<div class="ah">
            <div class="ah-top">
                <section class="ah-kpis ah-kpis--3">${three.map(kpi).join("")}</section>
                <details class="ah-reports">
                    <summary>Reports</summary>
                    <div class="ah-reports-menu">
                        <button type="button" data-ah="report">Committed cost report <small>CSV</small></button>
                        <button type="button" data-ah="statement">Vendor statement <small>CSV</small></button>
                        <button type="button" data-ah="checkrun">Check run list <small>CSV</small></button>
                        <button type="button" data-ah="templates">Templates <small>SOV, budget, PO</small></button>
                    </div>
                </details>
            </div>

            <div class="ah-cols">
                <section class="ah-sec ah-main">
                    <div class="ah-sec-head"><h2>Waiting on you <span class="ah-count">${todo.length}</span></h2></div>
                    ${todo.length ? `<div class="ah-list">${todo.map((t, i) => `<button type="button" class="ah-item" data-ah="go" data-i="${i}">
                        <span class="ah-dot ah-dot--${t.tone}"></span>
                        <span class="ah-item-main"><strong>${esc(t.title)}</strong><small>${esc(t.sub)}</small></span>
                        <span class="ah-item-amt">${t.amount != null ? money(t.amount) : ""}</span>
                        <span class="ah-chev" aria-hidden="true">›</span></button>`).join("")}</div>`
                        : `<p class="ah-empty">You're all caught up.</p>`}
                </section>

                <aside class="ah-side">
                    <section class="ah-sec">
                        <div class="ah-sec-head"><h2>Cash needed</h2><strong class="ah-total">${money(unpaid)}</strong></div>
                        <div class="ah-rows">${buckets.filter(b => b.n).length ? buckets.filter(b => b.n).map(b => `<div class="ah-row2${b.label === "Past due" ? " ah-neg" : ""}"><span>${b.label}</span><strong>${money(b.amount)}</strong></div>`).join("") : `<p class="ah-empty">Nothing approved and unpaid.</p>`}</div>
                    </section>
                    <section class="ah-sec">
                        <div class="ah-sec-head"><h2>Retainage held</h2><strong class="ah-total">${money(heldTotal)}</strong></div>
                        <div class="ah-rows">${heldList.length ? heldList.map(([v, a]) => `<div class="ah-row2"><span>${esc(v)}</span><strong>${money(a)}</strong></div>`).join("") : `<p class="ah-empty">None held.</p>`}</div>
                    </section>
                </aside>
            </div>
        </div>`;
        root._todo = todo;
        root._groups = groups;
    }

    /* ---------- CSV tools ---------- */
    function csv(name, rows) {
        const text = rows.map(r => r.map(v => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(",")).join("\r\n");
        const blob = new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" });
        const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
    const stamp = () => new Date().toISOString().slice(0, 10);
    function costReport() {
        const rows = [["Budget group", "Budget", "Committed", "Billed", "Not yet committed"]];
        ($("acctHomePanel")._groups || []).forEach(g => rows.push([g.name, r2(g.budget), r2(g.committed), r2(g.billed), r2(g.budget - g.committed)]));
        rows.push([]); rows.push(["PO", "Vendor", "Kind", "Original", "VPOs / BCs", "Current", "Billed", "Retainage held", "Status"]);
        if (po) po.pos.filter(p => p.status !== "void").forEach(p => rows.push([p.po_number, p.vendor_name, p.kind, r2(p.original), r2(p.changeTotal), r2(p.current), r2(p.billed), r2(p.retainageHeld), p.status]));
        rows.push([]); rows.push(["Invoice (no PO)", "Vendor", "Date", "Total", "Status", "Paid"]);
        invoices.forEach(i => rows.push([i.invoice_number, i.vendor_name, i.invoice_date, r2(i.total_due), i.approval_status || "approved", i.paid ? "yes" : "no"]));
        csv(`${project.name} - Committed cost report - ${stamp()}.csv`, rows);
    }
    function checkRun() {
        const rows = [["Type", "Vendor", "Reference", "Approved", "Due (30 days)", "Amount"]];
        const list = [];
        if (po) po.prs.filter(r => r.status === "approved").forEach(r => { const p = po.pos.find(x => x.id === r.po_id) || {}; list.push(["Pay request", p.vendor_name, `${p.po_number} #${r.request_number}${r.invoice_number ? " (" + r.invoice_number + ")" : ""}`, r.acct_decided_at, Number(r.net_amount)]); });
        invoices.filter(i => i.approval_status === "approved" && !i.paid).forEach(i => list.push(["Invoice (no PO)", i.vendor_name, i.invoice_number, i.acct_decided_at || i.created_at, Number(i.total_due)]));
        list.sort((a, b) => String(a[3]).localeCompare(String(b[3])));
        list.forEach(x => rows.push([x[0], x[1], x[2], String(x[3] || "").slice(0, 10), x[3] ? new Date(new Date(x[3]).getTime() + 30 * day).toISOString().slice(0, 10) : "", r2(x[4])]));
        rows.push(["", "", "", "", "Total", r2(list.reduce((s, x) => s + x[4], 0))]);
        csv(`${project.name} - Check run - ${stamp()}.csv`, rows);
    }
    function statement() {
        const names = [...new Set([...(po ? po.pos.map(p => p.vendor_name) : []), ...invoices.map(i => i.vendor_name)])].filter(Boolean).sort();
        if (!names.length) { window.showToast && window.showToast("No vendors on this project yet.", { type: "info" }); return; }
        const pick = prompt("Vendor statement for which vendor?\n\n" + names.map((n, i) => `${i + 1}. ${n}`).join("\n") + "\n\nType the number:");
        const v = names[Number(pick) - 1]; if (!v) return;
        const rows = [[`Vendor statement — ${v}`], [project.name, stamp()], []];
        rows.push(["PO", "Current", "Billed", "Retainage held", "Status"]);
        const vp = po ? po.pos.filter(p => p.vendor_name === v) : [];
        vp.forEach(p => rows.push([p.po_number, r2(p.current), r2(p.billed), r2(p.retainageHeld), p.status]));
        rows.push([]); rows.push(["Pay request", "Submitted", "Billed", "Retainage", "Back charges", "Amount due", "Status", "Paid", "Check #"]);
        vp.forEach(p => p.prs.forEach(r => rows.push([`${p.po_number} #${r.request_number}`, String(r.submitted_at || "").slice(0, 10), r2(r.gross_amount), r2(r.retainage_amount), r2(r.deduction_amount), r2(r.net_amount), r.status, String(r.paid_at || "").slice(0, 10), r.check_number || ""])));
        const vi = invoices.filter(i => i.vendor_name === v);
        if (vi.length) { rows.push([]); rows.push(["Invoice (no PO)", "Date", "Total", "Status", "Paid"]); vi.forEach(i => rows.push([i.invoice_number, i.invoice_date, r2(i.total_due), i.approval_status || "approved", i.paid ? "yes" : "no"])); }
        csv(`${project.name} - ${v} - Statement - ${stamp()}.csv`, rows);
    }

    function onClick(e) {
        const b = e.target.closest("[data-ah]"); if (!b) return;
        const a = b.dataset.ah;
        if (a === "tab") { e.preventDefault(); window.AccountingTabs && window.AccountingTabs.show(b.dataset.tab); }
        else if (a === "go") {
            const t = ($("acctHomePanel")._todo || [])[+b.dataset.i]; if (!t) return;
            window.AccountingTabs && window.AccountingTabs.show(t.go);
            if (t.kind === "pr" || t.kind === "po") {
                const el = document.querySelector(`[data-po="${t.kind === "pr" ? "open-pr" : "open"}"][data-id="${t.id}"]`);
                if (el) el.click();
            }
        }
        else if (a === "report") costReport();
        else if (a === "checkrun") checkRun();
        else if (a === "templates" && window.AcctTemplates) window.AcctTemplates.openLibrary();
        else if (a === "statement") statement();
    }

    async function refresh() {
        if (!project || loading) return;
        loading = true;
        try { await loadOther(); } catch (e) { console.warn("[acct-home]", e); }
        loading = false;
        render();
    }

    window.addEventListener("project-shell:ready", e => {
        project = e.detail && e.detail.project; if (!project) return;
        const root = $("acctHomePanel"); if (root) { root.innerHTML = `<p class="pov-empty">Loading the summary…</p>`; root.addEventListener("click", onClick); }
        refresh();
    });
    window.addEventListener("project-po:loaded", e => { po = e.detail.data; poCan = e.detail.can || {}; if (!loading) render(); });
    window.AccountingHome = { refresh };
})();
