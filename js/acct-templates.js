/* ===========================================================
   ACCOUNTING TEMPLATES (2026-12-06) — sql/supabase-acct-templates.sql
   So staff don't build everything by hand:
     sov_group  draw steps for a trade (Interior Paint 30/30/30/10 …)
     budget     a project budget's groups and lines
     po_items   item lists for manual POs
   AcctTemplates.pick(kind)            choose one → Promise<template|null>
   AcctTemplates.save(kind, body)      "Save as template" (asks for a name)
   AcctTemplates.openLibrary()         Accounting › Templates: list, edit, rename, delete, new
   Everyone on staff can use and save templates; editing someone else's needs
   acct.templates (Accounting / Super Admin) — enforced by RLS.
=========================================================== */
(function () {
    "use strict";
    const sb = () => window.supabaseClient;
    function esc(s) { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; }
    const num = v => { const n = parseFloat(String(v ?? "").replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : 0; };
    const money = n => (Number(n) || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
    function me() { const p = window.currentSupabaseProfile || (() => { try { return JSON.parse(localStorage.getItem("staffProfile")); } catch (e) { return null; } })(); return p || {}; }
    const myName = () => me().full_name || me().username || "Staff";
    function toast(t, type) { if (window.showToast) window.showToast(t, { type: type || "success" }); }
    const KIND = { sov_group: "SOV draw steps", budget: "Budgets", po_items: "PO items" };

    async function list(kind) {
        let q = sb().from("acct_templates").select("*").order("name");
        if (kind) q = q.eq("kind", kind);
        const { data, error } = await q;
        if (error) throw error;
        return data || [];
    }

    /* ---------- a small popup shell ---------- */
    function popup(title, html, wide) {
        const el = document.createElement("div");
        el.className = "popup-overlay";
        el.innerHTML = `<div class="popup${wide ? " po-popup--wide" : ""}" role="dialog" aria-modal="true"><div class="po-pop-head"><h2>${esc(title)}</h2><button type="button" class="file-preview-close-btn" data-x aria-label="Close">✕</button></div><div class="po-pop-body">${html}</div></div>`;
        document.body.appendChild(el);
        document.body.classList.add("popup-active");
        el.close = () => { el.remove(); if (!document.querySelector(".popup-overlay:not(.hidden)")) document.body.classList.remove("popup-active"); };
        el.addEventListener("click", e => { if (e.target === el || e.target.closest("[data-x]")) { el.close(); el.onclose && el.onclose(); } });
        el.body = el.querySelector(".po-pop-body");
        return el;
    }

    /* ---------- pick ---------- */
    async function pick(kind, intro) {
        let rows = [];
        try { rows = await list(kind); } catch (e) { toast("Couldn't load templates. Has sql/supabase-acct-templates.sql been run?", "error"); return null; }
        return new Promise(resolve => {
            const el = popup(`Pick a ${KIND[kind].toLowerCase().replace(/s$/, "")} template`, `
                ${intro ? `<p class="auth-inline-copy">${esc(intro)}</p>` : ""}
                ${rows.length > 6 ? `<label class="acct-search"><span class="acct-search-icon" aria-hidden="true"></span><input type="search" data-q placeholder="Search templates" aria-label="Search templates"></label>` : ""}
                <div class="po-pick" data-list>${rows.length ? "" : `<p class="pov-empty">No templates yet. Use "Save as template" on one you've built, or add one in Accounting › Templates.</p>`}</div>`);
            const draw = q => {
                const w = String(q || "").toLowerCase();
                el.querySelector("[data-list]").innerHTML = rows.filter(r => !w || (r.name + " " + (r.description || "")).toLowerCase().includes(w)).map(r => `
                    <button type="button" class="po-pick-row" data-id="${r.id}"><span><strong>${esc(r.name)}</strong><br><small class="dr-muted">${esc(summary(r))}</small></span><span class="pov-chev">›</span></button>`).join("") || (rows.length ? `<p class="pov-empty">No match.</p>` : el.querySelector("[data-list]").innerHTML);
            };
            if (rows.length) draw("");
            el.addEventListener("input", e => { if (e.target.matches("[data-q]")) draw(e.target.value); });
            el.addEventListener("click", e => { const b = e.target.closest("[data-id]"); if (b) { el.close(); resolve(rows.find(r => r.id === b.dataset.id)); } });
            el.onclose = () => resolve(null);
        });
    }

    function summary(t) {
        const b = t.body || {};
        if (t.kind === "sov_group") return (b.steps || []).map(s => `${s.description} ${num(s.pct)}%`).join(" · ") + (b.retention ? " · + Retention" : "") || t.description || "";
        if (t.kind === "po_items") return `${(b.items || []).length} item${(b.items || []).length === 1 ? "" : "s"}${t.description ? " · " + t.description : ""}`;
        if (t.kind === "budget") { const g = b.groups || []; return `${g.length} group${g.length === 1 ? "" : "s"} · ${g.reduce((s, x) => s + (x.lines || []).length, 0)} lines${t.description ? " · " + t.description : ""}`; }
        return t.description || "";
    }

    /* ---------- save ---------- */
    async function save(kind, body, suggested) {
        const name = (prompt(`Name this ${KIND[kind].toLowerCase().replace(/s$/, "")} template:`, suggested || "") || "").trim();
        if (!name) return null;
        const row = { kind, name, body, created_by: me().id || null, created_by_name: myName(), updated_by_name: myName() };
        let { data, error } = await sb().from("acct_templates").insert(row).select("*").single();
        if (error && /duplicate|unique/i.test(error.message)) {
            if (!confirm(`There's already a template called "${name}". Replace it?`)) return null;
            ({ data, error } = await sb().from("acct_templates").update({ body, updated_by_name: myName() }).eq("kind", kind).eq("name", name).select("*").single());
        }
        if (error) { toast(/row-level|permission/i.test(error.message) ? "Only Accounting can replace someone else's template." : "Couldn't save the template. " + error.message, "error"); return null; }
        toast(`Saved template "${name}".`);
        return data;
    }

    /* ---------- library (Accounting › Templates) ---------- */
    async function openLibrary() {
        const el = popup("Templates", `<p class="pov-empty">Loading…</p>`, true);
        let tab = "sov_group", rows = [];
        const load = async () => { try { rows = await list(); } catch (e) { el.body.innerHTML = `<p class="auth-message">Couldn't load templates. Has sql/supabase-acct-templates.sql been run?</p>`; return; } render(); };
        const render = () => {
            const mine = rows.filter(r => r.kind === tab);
            el.body.innerHTML = `
                <p class="auth-inline-copy">Start SOVs, budgets and manual POs from these instead of building them by hand. Anyone can use them; save new ones with "Save as template" on real work.</p>
                <div class="acct-filter" role="tablist">${Object.entries(KIND).map(([k, l]) => `<button type="button" class="acct-filter-btn${k === tab ? " is-on" : ""}" data-tab="${k}">${l} <small>${rows.filter(r => r.kind === k).length}</small></button>`).join("")}</div>
                <div class="tpl-list">${mine.length ? mine.map(r => `<div class="tpl-row">
                    <span><strong>${esc(r.name)}</strong><br><small class="dr-muted">${esc(summary(r))}</small><br><small class="dr-muted">${esc(r.updated_by_name || r.created_by_name || "")} · ${esc(new Date(r.updated_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }))}</small></span>
                    <span class="tpl-acts"><button type="button" class="dr-linkbtn" data-edit="${r.id}">Edit</button><button type="button" class="dr-linkbtn dr-danger" data-del="${r.id}">Delete</button></span></div>`).join("")
                    : `<p class="pov-empty">No ${KIND[tab].toLowerCase()} templates yet.</p>`}</div>
                <div class="popup-buttons"><button type="button" class="auth-button" data-new>+ New ${KIND[tab].toLowerCase().replace(/s$/, "")} template</button></div>`;
        };
        el.addEventListener("click", async e => {
            let b;
            if ((b = e.target.closest("[data-tab]"))) { tab = b.dataset.tab; render(); }
            else if ((b = e.target.closest("[data-del]"))) {
                const r = rows.find(x => x.id === b.dataset.del);
                if (!confirm(`Delete the template "${r.name}"? POs and budgets already made from it don't change.`)) return;
                const { error } = await sb().from("acct_templates").delete().eq("id", r.id);
                if (error) { toast(/row-level|permission/i.test(error.message) ? "Only Accounting can delete someone else's template." : error.message, "error"); return; }
                await load();
            }
            else if ((b = e.target.closest("[data-edit]"))) { await editTemplate(rows.find(x => x.id === b.dataset.edit)); await load(); }
            else if (e.target.closest("[data-new]")) { await editTemplate({ kind: tab, name: "", body: tab === "sov_group" ? { retention: true, steps: [{ description: "", pct: 100, retainage_pct: null }] } : tab === "po_items" ? { items: [{ description: "", qty: 1, unit: "ea", unit_cost: 0 }], tax_pct: 0 } : { groups: [{ name: "", cost_type: "hard", lines: [{ description: "", retainage_pct: 5 }] }] } }); await load(); }
        });
        await load();
    }

    // One editor for all three kinds (simple tables).
    function editTemplate(t) {
        return new Promise(resolve => {
            const b = JSON.parse(JSON.stringify(t.body || {}));
            const el = popup(t.id ? `Edit "${t.name}"` : `New ${KIND[t.kind].toLowerCase().replace(/s$/, "")} template`, "", true);
            const draw = () => {
                let inner = "";
                if (t.kind === "sov_group") {
                    const sum = (b.steps || []).reduce((s, x) => s + num(x.pct), 0);
                    inner = `<table class="acct-table po-ed"><thead><tr><th style="width:60px">Draw</th><th>Description</th><th class="acct-num" style="width:110px">% of group</th><th class="acct-num" style="width:110px">Ret. % <small>(blank = PO's)</small></th><th style="width:30px"></th></tr></thead><tbody>
                        ${b.steps.map((s, i) => `<tr><td class="dr-muted">Draw ${i + 1}</td><td><input type="text" data-f="steps.${i}.description" value="${esc(s.description)}" maxlength="160"></td>
                        <td><input type="text" inputmode="decimal" class="acct-num" data-f="steps.${i}.pct" value="${esc(s.pct)}"></td>
                        <td><input type="text" inputmode="decimal" class="acct-num" data-f="steps.${i}.retainage_pct" value="${esc(s.retainage_pct ?? "")}"></td>
                        <td>${b.steps.length > 1 ? `<button type="button" class="po-x" data-rm="steps.${i}">×</button>` : ""}</td></tr>`).join("")}</tbody></table>
                        <div class="po-ed-foot"><span class="po-eg-acts"><button type="button" class="dr-linkbtn" data-add="steps">+ Add draw</button>
                        <label class="po-inline"><input type="checkbox" data-chk="retention"${b.retention ? " checked" : ""}> Retention draw</label></span>
                        <span class="${Math.abs(sum - 100) > 0.01 ? "pov-warn" : "dr-muted"}">Adds to ${sum}%${Math.abs(sum - 100) > 0.01 ? " — needs 100%" : ""}</span></div>
                        <label class="auth-field">Note on Exhibit B (optional)<input type="text" data-f="note" value="${esc(b.note || "")}" maxlength="120"></label>`;
                } else if (t.kind === "po_items") {
                    inner = `<table class="acct-table po-ed"><thead><tr><th>Item</th><th style="width:80px">Qty</th><th style="width:70px">Unit</th><th style="width:110px">Unit cost</th><th style="width:30px"></th></tr></thead><tbody>
                        ${b.items.map((s, i) => `<tr><td><input type="text" data-f="items.${i}.description" value="${esc(s.description)}" maxlength="200"></td>
                        <td><input type="text" inputmode="decimal" data-f="items.${i}.qty" value="${esc(s.qty)}"></td><td><input type="text" data-f="items.${i}.unit" value="${esc(s.unit || "")}" maxlength="12"></td>
                        <td><input type="text" inputmode="decimal" data-f="items.${i}.unit_cost" value="${esc(s.unit_cost)}"></td>
                        <td>${b.items.length > 1 ? `<button type="button" class="po-x" data-rm="items.${i}">×</button>` : ""}</td></tr>`).join("")}</tbody></table>
                        <div class="po-ed-foot"><button type="button" class="dr-linkbtn" data-add="items">+ Add item</button><label class="po-inline">Tax % <input type="text" inputmode="decimal" data-f="tax_pct" value="${esc(b.tax_pct ?? 0)}"></label></div>
                        <label class="auth-field">Notes for the vendor<textarea rows="2" data-f="notes" maxlength="1000">${esc(b.notes || "")}</textarea></label>`;
                } else {
                    inner = b.groups.map((g, gi) => `<section class="po-eg">
                        <div class="po-eg-head po-eg-head--2"><label class="auth-field">Group<input type="text" data-f="groups.${gi}.name" value="${esc(g.name)}" placeholder="Building 1"></label>
                        <label class="auth-field">Type<select data-f="groups.${gi}.cost_type">${["hard", "soft", "land", "finance"].map(c => `<option${g.cost_type === c ? " selected" : ""}>${c}</option>`).join("")}</select></label></div>
                        <table class="acct-table po-ed"><thead><tr><th style="width:150px">Sub-group</th><th>Line</th><th class="acct-num" style="width:120px">Budget $ <small>(optional)</small></th><th class="acct-num" style="width:80px">Ret. %</th><th style="width:30px"></th></tr></thead><tbody>
                        ${(g.lines || []).map((l, li) => `<tr><td><input type="text" data-f="groups.${gi}.lines.${li}.sub" value="${esc(l.sub || "")}" placeholder="03 Concrete"></td>
                        <td><input type="text" data-f="groups.${gi}.lines.${li}.description" value="${esc(l.description)}"></td>
                        <td><input type="text" inputmode="decimal" class="acct-num" data-f="groups.${gi}.lines.${li}.total_budget" value="${esc(l.total_budget ?? "")}"></td>
                        <td><input type="text" inputmode="decimal" class="acct-num" data-f="groups.${gi}.lines.${li}.retainage_pct" value="${esc(l.retainage_pct ?? "")}"></td>
                        <td><button type="button" class="po-x" data-rm="groups.${gi}.lines.${li}">×</button></td></tr>`).join("")}</tbody></table>
                        <div class="po-ed-foot"><button type="button" class="dr-linkbtn" data-add="groups.${gi}.lines">+ Add line</button><button type="button" class="dr-linkbtn dr-danger" data-rm="groups.${gi}">Remove group</button></div></section>`).join("")
                        + `<button type="button" class="dr-linkbtn" data-add="groups">+ Add group</button>`;
                }
                el.body.innerHTML = `<div class="po-form-grid"><label class="auth-field">Name<input type="text" data-name value="${esc(t.name)}" maxlength="80"></label><label class="auth-field">Short description (optional)<input type="text" data-desc value="${esc(t.description || "")}" maxlength="160"></label></div>
                    ${inner}<p class="auth-message" data-msg></p>
                    <div class="popup-buttons"><button type="button" class="auth-button auth-button--secondary" data-x>Cancel</button><button type="button" class="auth-button" data-save>Save template</button></div>`;
            };
            const at = path => path.split(".").reduce((o, k) => o[k], b);
            const set = (path, v) => { const ks = path.split("."); const last = ks.pop(); ks.reduce((o, k) => o[k], b)[last] = v; };
            el.addEventListener("input", e => { if (e.target.dataset.f) set(e.target.dataset.f, e.target.value); if (e.target.dataset.name !== undefined) t.name = e.target.value; if (e.target.dataset.desc !== undefined) t.description = e.target.value; });
            el.addEventListener("change", e => { if (e.target.dataset.chk) { b[e.target.dataset.chk] = e.target.checked; } if (e.target.dataset.f && /pct$/.test(e.target.dataset.f)) draw(); });
            el.addEventListener("click", async e => {
                let x;
                if ((x = e.target.closest("[data-add]"))) {
                    const p = x.dataset.add, arr = at(p) || (set(p, []), at(p));
                    arr.push(p === "steps" ? { description: "", pct: 0, retainage_pct: null } : p === "items" ? { description: "", qty: 1, unit: "ea", unit_cost: 0 } : p === "groups" ? { name: "", cost_type: "hard", lines: [] } : { sub: "", description: "", retainage_pct: 5 });
                    draw();
                } else if ((x = e.target.closest("[data-rm]"))) {
                    const ks = x.dataset.rm.split("."); const i = +ks.pop(); ks.reduce((o, k) => o[k], b).splice(i, 1); draw();
                } else if (e.target.closest("[data-save]")) {
                    const msg = el.querySelector("[data-msg]");
                    const name = String(t.name || "").trim();
                    if (!name) { msg.textContent = "Give it a name."; return; }
                    if (t.kind === "sov_group") {
                        b.steps = b.steps.filter(s => String(s.description).trim()).map(s => ({ description: String(s.description).trim(), pct: num(s.pct), retainage_pct: String(s.retainage_pct ?? "").trim() === "" ? null : num(s.retainage_pct) }));
                        const sum = b.steps.reduce((s, x2) => s + x2.pct, 0);
                        if (!b.steps.length || Math.abs(sum - 100) > 0.01) { msg.textContent = `The draws add up to ${sum}%. They need to add up to 100%.`; return; }
                        b.note = String(b.note || "").trim() || undefined; b.retention = Boolean(b.retention);
                    } else if (t.kind === "po_items") {
                        b.items = b.items.filter(s => String(s.description).trim()).map(s => ({ description: String(s.description).trim(), qty: num(s.qty), unit: String(s.unit || "").trim(), unit_cost: num(s.unit_cost) }));
                        b.tax_pct = num(b.tax_pct);
                        if (!b.items.length) { msg.textContent = "Add at least one item."; return; }
                    } else {
                        b.groups = b.groups.filter(g => String(g.name).trim()).map(g => ({ name: String(g.name).trim(), cost_type: g.cost_type || "hard",
                            lines: (g.lines || []).filter(l => String(l.description).trim()).map(l => ({ sub: String(l.sub || "").trim() || undefined, description: String(l.description).trim(),
                                total_budget: String(l.total_budget ?? "").trim() === "" ? undefined : num(l.total_budget), retainage_pct: num(l.retainage_pct) })) }));
                        if (!b.groups.length) { msg.textContent = "Add at least one group."; return; }
                    }
                    const row = { kind: t.kind, name, description: String(t.description || "").trim() || null, body: b, updated_by_name: myName() };
                    const res = t.id ? await sb().from("acct_templates").update(row).eq("id", t.id) : await sb().from("acct_templates").insert({ ...row, created_by: me().id || null, created_by_name: myName() });
                    if (res.error) { msg.textContent = /duplicate|unique/i.test(res.error.message) ? "There's already a template with that name." : /row-level|permission/i.test(res.error.message) ? "Only Accounting can change someone else's template." : res.error.message; return; }
                    el.close(); resolve(true);
                }
            });
            el.onclose = () => resolve(false);
            draw();
        });
    }

    /* ---------- budgets: apply / save / copy from another project ---------- */
    function budgetBodyFromState(state) {
        const groups = new Map();
        state.lines.forEach(l => {
            if (l.source === "vpo") return;   // VPO lines are job-specific
            if (!groups.has(l.groupId)) groups.set(l.groupId, { name: l.groupName, cost_type: l.costType || "hard", lines: [] });
            groups.get(l.groupId).lines.push({ sub: l.subName || undefined, description: l.description, total_budget: l.total_budget, retainage_pct: l.retainage_pct });
        });
        return { groups: [...groups.values()] };
    }

    async function applyBudget(projectId, body, keepAmounts) {
        const s = sb();
        let order = 0, lineOrder = 0;
        const rows = [];
        for (const g of body.groups || []) {
            const { data: top, error } = await s.from("budget_sections").insert({ project_id: projectId, name: g.name, cost_type: g.cost_type || "hard", sort_order: order++ }).select("id").single();
            if (error) throw error;
            const subs = new Map();
            for (const l of g.lines || []) {
                let sectionId = top.id;
                if (l.sub) {
                    if (!subs.has(l.sub)) {
                        const r = await s.from("budget_sections").insert({ project_id: projectId, parent_id: top.id, name: l.sub, cost_type: g.cost_type || "hard", sort_order: order++ }).select("id").single();
                        if (r.error) throw r.error;
                        subs.set(l.sub, r.data.id);
                    }
                    sectionId = subs.get(l.sub);
                }
                rows.push({ project_id: projectId, section_id: sectionId, description: l.description, total_budget: keepAmounts ? num(l.total_budget) : 0,
                    equity_budget: 0, retainage_pct: num(l.retainage_pct), sort_order: ++lineOrder, source: "manual", created_by: me().id || null, created_by_name: myName() });
            }
        }
        for (let i = 0; i < rows.length; i += 200) { const r = await s.from("budget_lines").insert(rows.slice(i, i + 200)); if (r.error) throw r.error; }
        return rows.length;
    }

    // Empty budget: start from a saved template or another project's budget.
    async function startBudget(projectId) {
        const el = popup("Start the budget", `
            <p class="auth-inline-copy">Bring in groups and lines, then fill in the amounts on the Budget tab.</p>
            <div class="po-pick">
                <button type="button" class="po-pick-row" data-src="tpl"><span><strong>From a saved template</strong><br><small class="dr-muted">Budgets saved in Accounting › Templates</small></span><span class="pov-chev">›</span></button>
                <button type="button" class="po-pick-row" data-src="proj"><span><strong>Copy another project's budget</strong><br><small class="dr-muted">Same groups and lines as a past job</small></span><span class="pov-chev">›</span></button>
            </div>`);
        const src = await new Promise(r => { el.addEventListener("click", e => { const b = e.target.closest("[data-src]"); if (b) { el.close(); r(b.dataset.src); } }); el.onclose = () => r(null); });
        if (!src) return false;
        let body = null, label = "";
        if (src === "tpl") {
            const t = await pick("budget"); if (!t) return false;
            body = t.body; label = `the "${t.name}" template`;
        } else {
            const { data: projects } = await sb().from("projects").select("id, name").neq("id", projectId).order("name");
            const p2 = popup("Copy which project's budget?", `<div class="po-pick">${(projects || []).map(p => `<button type="button" class="po-pick-row" data-p="${p.id}"><span><strong>${esc(p.name)}</strong></span><span class="pov-chev">›</span></button>`).join("") || `<p class="pov-empty">No other projects.</p>`}</div>`);
            const pid = await new Promise(r => { p2.addEventListener("click", e => { const b = e.target.closest("[data-p]"); if (b) { p2.close(); r(b.dataset.p); } }); p2.onclose = () => r(null); });
            if (!pid) return false;
            let st;
            try { st = await window.Draws.load(pid); } catch (e) { toast("Couldn't read that project's budget.", "error"); return false; }
            if (!st.lines.length) { toast("That project has no budget yet.", "info"); return false; }
            body = budgetBodyFromState(st); label = (projects.find(p => p.id === pid) || {}).name || "that project";
        }
        const n = (body.groups || []).reduce((s, g) => s + (g.lines || []).length, 0);
        const hasAmounts = (body.groups || []).some(g => (g.lines || []).some(l => num(l.total_budget)));
        const keep = hasAmounts ? confirm(`Add ${n} lines from ${label}.\n\nOK = bring the dollar amounts too\nCancel = lines only, amounts at $0`) : false;
        try { await applyBudget(projectId, body, keep); toast(`Added ${n} budget lines from ${label}.`); return true; }
        catch (e) { toast("Couldn't add the budget. " + (e.message || ""), "error"); return false; }
    }

    window.AcctTemplates = { list, pick, save, openLibrary, startBudget, budgetBodyFromState, summary };
})();
