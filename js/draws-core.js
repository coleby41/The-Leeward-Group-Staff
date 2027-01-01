(function () {
    "use strict";

    const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
    const num = n => Number(n) || 0;

    function client() { return window.supabaseClient; }
    function profile() {
        if (window.currentSupabaseProfile) return window.currentSupabaseProfile;
        try { return JSON.parse(localStorage.getItem("staffProfile")); } catch (e) { return null; }
    }
    function staffName() { const p = profile(); return (p && (p.full_name || p.username)) || "Staff"; }
    function staffId() { const p = profile(); return (p && p.id) || null; }

    async function access(projectId) {
        const none = { view: false, edit: false, submit: false, manage_budget: false, ready: false };
        try {
            const { data, error } = await client().rpc("draws_access", { p_project_id: projectId });
            if (error) { console.warn("[draws] draws_access:", error.message); return none; }
            return { ...none, ...(data || {}), ready: true };
        } catch (e) {
            return none;
        }
    }

    // Every row, however many: 1,000 at a time, and long lists of ids in pieces.
    async function every(build) {
        const out = [];
        for (let i = 0; ; i += 1000) {
            const r = await build().range(i, i + 999);
            if (r.error) return { data: out, error: r.error };
            out.push(...(r.data || []));
            if (!r.data || r.data.length < 1000) return { data: out, error: null };
        }
    }
    async function everyIn(ids, build) {
        const list = [...new Set(ids)].filter(Boolean), out = [];
        for (let i = 0; i < list.length; i += 100) { const r = await every(() => build(list.slice(i, i + 100))); if (r.error) return r; out.push(...r.data); }
        return { data: out, error: null };
    }

    async function load(projectId) {
        const [sec, lines, draws, invoices] = await Promise.all([
            every(() => client().from("budget_sections").select("*").eq("project_id", projectId).order("sort_order").order("id")),
            every(() => client().from("budget_lines").select("*").eq("project_id", projectId).order("sort_order").order("id")),
            client().from("draws").select("*").eq("project_id", projectId).order("draw_number"),
            every(() => client().from("project_invoices").select("*").eq("project_id", projectId).order("id"))
        ]);
        for (const res of [sec, lines, draws]) if (res.error) throw res.error;
        const drawIds = (draws.data || []).map(d => d.id);
        let drawLines = [];
        if (drawIds.length) {
            const dl = await everyIn(drawIds, ids => client().from("draw_lines").select("*").in("draw_id", ids).order("id"));
            if (dl.error) throw dl.error;
            drawLines = dl.data || [];
        }
        const invoiceRows = (invoices.error ? [] : (invoices.data || [])).filter(i => !i.approval_status || i.approval_status === "approved");
        return buildState({
            sections: sec.data || [],
            lines: lines.data || [],
            draws: draws.data || [],
            drawLines,
            invoices: invoiceRows.concat(await payRequestRows(projectId, lines.data || []))
        });
    }

    async function payRequestRows(projectId, budgetLines) {
        try {
            const prs = await every(() => client().from("pay_requests").select("id, po_id, request_number, status, invoice_number, invoice_file_id, acct_decided_at, submitted_at, draw_id")
                .eq("project_id", projectId).in("status", ["approved", "paid"]).order("id"));
            if (prs.error) throw prs.error;
            if (!prs.data || !prs.data.length) return [];
            const prIds = prs.data.map(r => r.id), poIds = [...new Set(prs.data.map(r => r.po_id))];
            const [prl, pos] = await Promise.all([
                everyIn(prIds, ids => client().from("pay_request_lines").select("pay_request_id, po_line_id, building_label, entered_as, amount").in("pay_request_id", ids).order("id")),
                everyIn(poIds, ids => client().from("purchase_orders").select("id, po_number, vendor_name").in("id", ids).order("id"))
            ]);
            if (prl.error || pos.error) throw prl.error || pos.error;
            const lineIds = [...new Set((prl.data || []).map(l => l.po_line_id))];
            const pl = await everyIn(lineIds, ids => client().from("po_lines").select("id, budget_line_id, area_id, cost_code").in("id", ids).order("id"));
            if (pl.error) throw pl.error;
            const poLineById = new Map((pl.data || []).map(l => [l.id, l]));
            const bidIdx = bidIndex(budgetLines);
            // Bid-built budgets are per building: route each building's billing to its own line.
            const budgetOf = (poLineId, building) => {
                const l = poLineById.get(poLineId);
                if (!l) return null;
                if (l.area_id && l.cost_code) {
                    const hit = bidIdx.get(`${l.area_id}|${building || ""}|${l.cost_code}`);
                    if (hit) return hit;
                }
                return l.budget_line_id || null;
            };
            const poById = new Map((pos.data || []).map(p => [p.id, p]));
            const out = new Map();
            (prl.data || []).forEach(l => {
                if (l.entered_as === "retention") return;
                const pr = prs.data.find(r => r.id === l.pay_request_id);
                const bl = budgetOf(l.po_line_id, l.building_label);
                const key = pr.id + "|" + (bl || "");
                if (!out.has(key)) {
                    const po = poById.get(pr.po_id) || {};
                    out.set(key, {
                        id: "pr:" + key, pay_request_id: pr.id, source: "pay_request", vendor_name: po.vendor_name || "Vendor",
                        invoice_number: `${po.po_number || "PO"} #${pr.request_number}${pr.invoice_number ? " (" + pr.invoice_number + ")" : ""}`,
                        total_due: 0, invoice_date: (pr.acct_decided_at || pr.submitted_at || "").slice(0, 10), created_at: pr.submitted_at,
                        paid: pr.status === "paid", budget_line_id: bl, draw_id: pr.draw_id, is_stored_material: false, project_file_id: pr.invoice_file_id
                    });
                }
                out.get(key).total_due = r2(out.get(key).total_due + num(l.amount));
            });
            return [...out.values()];
        } catch (e) {
            // Only a database without POs yet may skip them. Anything else would leave money off the draw.
            if (/does not exist|schema cache/i.test(String(e && e.message))) return [];
            throw e;
        }
    }

    function bidIndex(lines) {
        const m = new Map();
        (lines || []).forEach(l => { if (l.bid_area_id && l.bid_cost_code) m.set(`${l.bid_area_id}|${l.bid_building || ""}|${l.bid_cost_code}`, l.id); });
        return m;
    }

    // Budget lines a PO line feeds, with each one's share (bid-built budgets split a group across its buildings).
    function poLineTargets(state, poLine) {
        const own = poLine.budget_line_id ? [{ id: poLine.budget_line_id, share: 1 }] : [];
        if (!state || !poLine.area_id || !poLine.cost_code || !window.BudgetFromBids) return own;
        const idx = state.bidIndex || bidIndex(state.lines);
        const labels = window.BudgetFromBids.buildingLabels(poLine.building_numbers, Number(poLine.building_qty) || 1);
        const ids = labels.map(b => idx.get(`${poLine.area_id}|${b}|${poLine.cost_code}`)).filter(Boolean);
        return ids.length ? ids.map(id => ({ id, share: 1 / labels.length })) : own;
    }

    function buildState(raw) {
        const sectionsById = new Map(raw.sections.map(s => [s.id, s]));
        const top = s => { let cur = s; while (cur && cur.parent_id && sectionsById.get(cur.parent_id)) cur = sectionsById.get(cur.parent_id); return cur; };
        const lines = raw.lines.map(l => {
            const sec = sectionsById.get(l.section_id) || null;
            const group = sec ? top(sec) : null;
            return {
                ...l,
                total_budget: num(l.total_budget),
                equity_budget: num(l.equity_budget),
                retainage_pct: num(l.retainage_pct),
                loan_budget: r2(num(l.total_budget) - num(l.equity_budget)),
                groupId: group ? group.id : "none",
                groupName: group ? group.name : "Other",
                subName: sec && group && sec.id !== group.id ? sec.name : "",
                costType: (group || sec || {}).cost_type || "hard"
            };
        });
        const draws = [...raw.draws].sort((a, b) => a.draw_number - b.draw_number);
        const linesByDraw = new Map();
        raw.drawLines.forEach(dl => {
            if (!linesByDraw.has(dl.draw_id)) linesByDraw.set(dl.draw_id, new Map());
            linesByDraw.get(dl.draw_id).set(dl.budget_line_id, {
                ...dl,
                equity_this_period: num(dl.equity_this_period),
                loan_this_period: num(dl.loan_this_period),
                stored_materials: num(dl.stored_materials)
            });
        });
        const groups = [];
        const seen = new Map();
        lines.forEach(l => {
            if (!seen.has(l.groupId)) { const g = { id: l.groupId, name: l.groupName, costType: l.costType, lines: [] }; seen.set(l.groupId, g); groups.push(g); }
            seen.get(l.groupId).lines.push(l);
        });
        return { ...raw, sectionsById, lines, groups, draws, linesByDraw, bidIndex: bidIndex(lines) };
    }

    function drawIndex(state, drawId) { return state.draws.findIndex(d => d.id === drawId); }

    function toDate(state, lineId, uptoIndex) {
        let equity = 0, loan = 0;
        for (let i = 0; i <= uptoIndex; i++) {
            const dl = state.linesByDraw.get(state.draws[i].id);
            const row = dl && dl.get(lineId);
            if (row) { equity += row.equity_this_period; loan += row.loan_this_period; }
        }
        return { equity: r2(equity), loan: r2(loan) };
    }

    function lineRow(state, line, drawId) {
        const i = drawIndex(state, drawId);
        const prev = i > 0 ? toDate(state, line.id, i - 1) : { equity: 0, loan: 0 };
        const cur = (state.linesByDraw.get(drawId) || new Map()).get(line.id) || { equity_this_period: 0, loan_this_period: 0, stored_materials: 0 };
        const previous = r2(prev.equity + prev.loan);
        const thisPeriod = r2(cur.equity_this_period + cur.loan_this_period);
        const stored = r2(cur.stored_materials);
        const completed = r2(previous + thisPeriod + stored);
        const retainage = r2(completed * line.retainage_pct / 100);
        return {
            line,
            equityPrev: prev.equity,
            loanPrev: prev.loan,
            equityNow: r2(cur.equity_this_period),
            loanNow: r2(cur.loan_this_period),
            previous,
            thisPeriod,
            stored,
            completed,
            percent: line.total_budget ? completed / line.total_budget : 0,
            balance: r2(line.total_budget - completed),
            retainage,
            equityLeft: r2(line.equity_budget - prev.equity - cur.equity_this_period)
        };
    }

    function summarize(rows) {
        const s = { total: 0, equity: 0, loan: 0, previous: 0, thisPeriod: 0, equityNow: 0, loanNow: 0, stored: 0, completed: 0, retainage: 0, balance: 0 };
        rows.forEach(r => {
            s.total += r.line.total_budget; s.equity += r.line.equity_budget; s.loan += r.line.loan_budget;
            s.previous += r.previous; s.thisPeriod += r.thisPeriod; s.equityNow += r.equityNow; s.loanNow += r.loanNow;
            s.stored += r.stored; s.completed += r.completed; s.retainage += r.retainage; s.balance += r.balance;
        });
        Object.keys(s).forEach(k => { s[k] = r2(s[k]); });
        s.percent = s.total ? s.completed / s.total : 0;
        return s;
    }

    function sheet(state, drawId) {
        const rows = state.lines.map(l => lineRow(state, l, drawId));
        const byLine = new Map(rows.map(r => [r.line.id, r]));
        const groups = state.groups.map(g => {
            const gr = g.lines.map(l => byLine.get(l.id));
            return { ...g, rows: gr, totals: summarize(gr) };
        });
        const totals = summarize(rows);
        const i = drawIndex(state, drawId);
        let previousEarned = 0;
        if (i > 0) {
            const prevRows = state.lines.map(l => lineRow(state, l, state.draws[i - 1].id));
            const pt = summarize(prevRows);
            previousEarned = r2(pt.completed - pt.retainage);
        }
        const earned = r2(totals.completed - totals.retainage);
        return {
            rows, groups, totals,
            summary: {
                contract: totals.total,
                completedStored: totals.completed,
                retainage: totals.retainage,
                earnedLessRetainage: earned,
                previousCertificates: previousEarned,
                currentPaymentDue: r2(earned - previousEarned),
                balanceToFinish: r2(totals.total - earned),
                thisPeriod: totals.thisPeriod,
                loanThisPeriod: totals.loanNow,
                equityThisPeriod: totals.equityNow
            }
        };
    }

    function overall(state) {
        const last = state.draws[state.draws.length - 1];
        if (!last) {
            const t = summarize(state.lines.map(l => ({ line: l, previous: 0, thisPeriod: 0, equityNow: 0, loanNow: 0, stored: 0, completed: 0, retainage: 0, balance: l.total_budget })));
            return { totals: t, loanDrawn: 0, equityIn: 0, retainage: 0 };
        }
        const sh = sheet(state, last.id);
        const idx = state.draws.length - 1;
        let loanDrawn = 0, equityIn = 0;
        state.lines.forEach(l => { const td = toDate(state, l.id, idx); loanDrawn += td.loan; equityIn += td.equity; });
        return { totals: sh.totals, loanDrawn: r2(loanDrawn), equityIn: r2(equityIn), retainage: sh.totals.retainage, last };
    }

    function invoiceWindow(state, draw) {
        const i = drawIndex(state, draw.id);
        const prev = i > 0 ? state.draws[i - 1] : null;
        const from = prev && prev.period_to ? prev.period_to : null;
        const to = draw.period_to;
        const dateOf = inv => inv.invoice_date || (inv.created_at || "").slice(0, 10);
        const inWindow = inv => {
            if (inv.draw_id && inv.draw_id !== draw.id) return false;
            if (inv.draw_id === draw.id) return true;
            const d = dateOf(inv);
            return (!from || d > from) && (!to || d <= to);
        };
        const all = state.invoices.filter(inWindow);
        return { tagged: all.filter(x => x.budget_line_id), untagged: all.filter(x => !x.budget_line_id) };
    }

    function split(state, line, drawId, amount) {
        const i = drawIndex(state, drawId);
        const prev = i > 0 ? toDate(state, line.id, i - 1) : { equity: 0, loan: 0 };
        const equityRoom = Math.max(0, r2(line.equity_budget - prev.equity));
        const equity = Math.min(Math.max(0, amount), equityRoom);
        return { equity: r2(equity), loan: r2(amount - equity) };
    }

    function prefill(state, draw) {
        const out = new Map();
        invoiceWindow(state, draw).tagged.forEach(inv => {
            if (!out.has(inv.budget_line_id)) out.set(inv.budget_line_id, { work: 0, stored: 0, invoices: [] });
            const row = out.get(inv.budget_line_id);
            if (inv.is_stored_material) row.stored = r2(row.stored + num(inv.total_due));
            else row.work = r2(row.work + num(inv.total_due));
            row.invoices.push(inv);
        });
        return out;
    }

    async function createDraw(state, projectId, { drawNumber, periodTo }) {
        const { data: draw, error } = await client().from("draws").insert({
            project_id: projectId,
            draw_number: drawNumber,
            period_to: periodTo,
            application_date: new Date().toISOString().slice(0, 10),
            status: "draft",
            created_by: staffId(),
            created_by_name: staffName()
        }).select().single();
        if (error) throw error;
        const tmpState = { ...state, draws: [...state.draws, draw] };
        const rows = [];
        prefill(tmpState, draw).forEach((v, lineId) => {
            const line = state.lines.find(l => l.id === lineId);
            if (!line) return;
            const sp = split(tmpState, line, draw.id, v.work);
            rows.push({ draw_id: draw.id, budget_line_id: lineId, equity_this_period: sp.equity, loan_this_period: sp.loan, stored_materials: v.stored });
        });
        if (rows.length) {
            const { error: lErr } = await client().from("draw_lines").insert(rows);
            if (lErr) throw lErr;
        }
        return draw;
    }

    async function refillFromInvoices(state, draw) {
        const fill = prefill(state, draw);
        const existing = state.linesByDraw.get(draw.id) || new Map();
        const ids = new Set([...fill.keys(), ...existing.keys()]);
        const rows = [];
        ids.forEach(lineId => {
            const line = state.lines.find(l => l.id === lineId);
            if (!line) return;
            const v = fill.get(lineId) || { work: 0, stored: 0 };
            const sp = split(state, line, draw.id, v.work);
            rows.push({ draw_id: draw.id, budget_line_id: lineId, equity_this_period: sp.equity, loan_this_period: sp.loan, stored_materials: v.stored });
        });
        if (!rows.length) return;
        const { error } = await client().from("draw_lines").upsert(rows, { onConflict: "draw_id,budget_line_id" });
        if (error) throw error;
    }

    async function saveLine(state, draw, line, { amount, equity, loan, stored }) {
        let e = equity, l = loan;
        if (amount !== undefined) { const sp = split(state, line, draw.id, num(amount)); e = sp.equity; l = sp.loan; }
        const cur = (state.linesByDraw.get(draw.id) || new Map()).get(line.id) || {};
        const row = {
            draw_id: draw.id,
            budget_line_id: line.id,
            equity_this_period: r2(e !== undefined ? e : cur.equity_this_period),
            loan_this_period: r2(l !== undefined ? l : cur.loan_this_period),
            stored_materials: r2(stored !== undefined ? stored : cur.stored_materials)
        };
        const { error } = await client().from("draw_lines").upsert(row, { onConflict: "draw_id,budget_line_id" });
        if (error) throw error;
        return row;
    }

    async function setStatus(draw, status, extra) {
        const patch = { status, ...(extra || {}) };
        if (status === "submitted") { patch.submitted_at = new Date().toISOString(); patch.submitted_by_name = staffName(); }
        if (status === "funded") patch.funded_at = new Date().toISOString();
        if (status === "draft") { patch.submitted_at = null; patch.funded_at = null; }
        const { data, error } = await client().from("draws").update(patch).eq("id", draw.id).select();
        if (error) throw error;
        if (!data || !data.length) throw new Error("You don't have permission to change this draw.");
        return data[0];
    }

    async function stampInvoices(state, draw) {
        const tagged = invoiceWindow(state, draw).tagged.filter(i => !i.draw_id);
        const ids = tagged.filter(i => i.source !== "pay_request").map(i => i.id);
        const prIds = [...new Set(tagged.filter(i => i.source === "pay_request").map(i => i.pay_request_id))];
        if (prIds.length) {
            const { error } = await client().rpc("pay_requests_stamp_draw", { p_draw_id: draw.id, p_ids: prIds });
            if (error) console.warn("[draws] couldn't stamp pay requests:", error.message);
        }
        if (!ids.length) return;
        const { error } = await client().from("project_invoices").update({ draw_id: draw.id }).in("id", ids);
        if (error) console.warn("[draws] couldn't stamp invoices:", error.message);
    }

    async function deleteDraft(draw) {
        const { error } = await client().from("draws").delete().eq("id", draw.id).eq("status", "draft");
        if (error) throw error;
    }

    async function tagInvoice(invoiceId, lineId) {
        if (String(invoiceId).startsWith("pr:")) throw new Error("This is a vendor pay request. Set its budget line on the PO's schedule of values (Accounting › Purchase orders).");
        const { data, error } = await client().from("project_invoices").update({ budget_line_id: lineId }).eq("id", invoiceId).select("id");
        if (error) throw error;
        if (!data || !data.length) throw new Error("You don't have permission to edit this invoice.");
    }

    function suggestLine(state, inv) {
        const k = String(inv.vendor_name || "").trim().toLowerCase();
        const counts = new Map();
        state.invoices.forEach(x => {
            if (!x.budget_line_id || String(x.vendor_name || "").trim().toLowerCase() !== k) return;
            counts.set(x.budget_line_id, (counts.get(x.budget_line_id) || 0) + 1);
        });
        let best = null, n = 0;
        counts.forEach((c, id) => { if (c > n) { n = c; best = id; } });
        return best;
    }

    async function saveBudgetLine(projectId, line) {
        const payload = {
            project_id: projectId,
            section_id: line.section_id || null,
            description: line.description,
            total_budget: r2(line.total_budget),
            equity_budget: r2(line.equity_budget),
            retainage_pct: r2(line.retainage_pct),
            sort_order: line.sort_order || 0,
            source: line.source || "manual"
        };
        if (line.id) {
            const { error } = await client().from("budget_lines").update(payload).eq("id", line.id);
            if (error) throw error;
            return line.id;
        }
        const { data, error } = await client().from("budget_lines").insert({ ...payload, created_by: staffId(), created_by_name: staffName() }).select("id").single();
        if (error) throw error;
        return data.id;
    }

    async function deleteBudgetLine(lineId) {
        const { error } = await client().from("budget_lines").delete().eq("id", lineId);
        if (error) throw error;
    }

    function money(n, opts) {
        const v = num(n);
        return v.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: opts && opts.whole ? 0 : 2, maximumFractionDigits: opts && opts.whole ? 0 : 2 });
    }
    function shortMoney(n) {
        const v = num(n);
        if (Math.abs(v) >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
        if (Math.abs(v) >= 1e3) return `$${(v / 1e3).toFixed(1)}k`;
        return money(v, { whole: true });
    }

    window.Draws = {
        me: () => profile() || {}, every, everyIn,
        access, load, buildState, sheet, overall, lineRow, summarize, split,
        invoiceWindow, prefill, createDraw, refillFromInvoices, saveLine, setStatus,
        stampInvoices, deleteDraft, tagInvoice, suggestLine, saveBudgetLine, deleteBudgetLine,
        money, shortMoney, r2, staffName, staffId, poLineTargets
    };
})();
