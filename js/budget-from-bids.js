// Builds the project budget (Budget tab / draws) from the bid sheet:
// one budget line per cost code per building, grouped Building › Division.
// Runs on its own when the Accounting page opens; nothing to set up by hand.
(function () {
    "use strict";

    const sb = () => window.supabaseClient;
    const r2 = n => Math.round((Number(n) || 0) * 100) / 100;

    // Same labels the PO / vendor pay requests use, so billing lands on the right building.
    function buildingLabels(numbers, qty) {
        const nums = String(numbers || "").split(/[,;.\s]+/).map(s => s.trim()).filter(Boolean);
        if (nums.length && nums.length === qty) return nums.map(n => "Bldg " + n);
        if (qty <= 1) return [""];
        return Array.from({ length: qty }, (_, i) => "Bldg #" + (i + 1));
    }

    function buildingName(area, label) {
        if (!label) return area.name;
        if (label.startsWith("Bldg #")) return `${area.name} – Building ${label.slice(6)}`;
        return "Building " + label.slice(5);
    }

    const key = (areaId, label, code) => `${areaId}|${label || ""}|${code}`;

    async function sync(projectId) {
        const res = { added: 0, updated: 0, removed: 0, skipped: "" };

        const [areas, bidLines, codes, hidden, lines, sections, draws] = await Promise.all([
            sb().from("bid_areas").select("id, kind, name, building_count, building_numbers, enabled, sort_order").eq("project_id", projectId).order("sort_order"),
            sb().from("bid_lines").select("area_id, cost_code, budget").eq("project_id", projectId),
            sb().from("bid_cost_codes").select("code, description, division_code, division_name, sort_order"),
            sb().from("bid_project_hidden_codes").select("cost_code").eq("project_id", projectId),
            sb().from("budget_lines").select("id, source, bid_area_id, bid_building, bid_cost_code, total_budget").eq("project_id", projectId),
            sb().from("budget_sections").select("id, bid_key").eq("project_id", projectId),
            sb().from("draws").select("id, status, is_opening_balance").eq("project_id", projectId)
        ]);
        for (const r of [areas, bidLines, codes, lines, sections, draws]) if (r.error) throw r.error;

        // A budget imported from a workbook stays as it is.
        if ((lines.data || []).some(l => l.source === "import")) { res.skipped = "import"; return res; }

        const hiddenSet = new Set(hidden.error ? [] : (hidden.data || []).map(h => h.cost_code));
        const codeBy = new Map((codes.data || []).map(c => [c.code, c]));
        const budgetBy = new Map();
        (bidLines.data || []).forEach(b => { if (b.budget != null && Number(b.budget) > 0) budgetBy.set(b.area_id + "|" + b.cost_code, r2(b.budget)); });
        if (!budgetBy.size) { res.skipped = "no-bids"; return res; }

        // Once a draw has gone to the bank, budgets are locked (that's what the bank approved).
        const locked = (draws.data || []).some(d => !d.is_opening_balance && d.status !== "draft");

        // What the budget should look like.
        const want = [];
        const areaList = (areas.data || []).filter(a => a.enabled !== false);
        const codeList = [...codeBy.values()].sort((a, b) => (a.division_code || "").localeCompare(b.division_code || "") || a.sort_order - b.sort_order || a.code.localeCompare(b.code));
        let order = 0;
        for (const a of areaList) {
            const labels = a.kind === "building" ? buildingLabels(a.building_numbers, Math.max(1, Number(a.building_count) || 1)) : [""];
            for (const label of labels) {
                for (const c of codeList) {
                    const amt = budgetBy.get(a.id + "|" + c.code);
                    if (!amt || hiddenSet.has(c.code)) continue;
                    want.push({
                        area: a, label, code: c, amount: amt, order: order++,
                        topKey: `b:${a.id}:${label}`, topName: buildingName(a, label),
                        divKey: `d:${a.id}:${label}:${c.division_code}`, divName: `${c.division_code} ${c.division_name}`.trim()
                    });
                }
            }
        }

        // Sections (Building › Division), created only when missing.
        const secId = new Map((sections.data || []).filter(s => s.bid_key).map(s => [s.bid_key, s.id]));
        let secOrder = 0;
        async function ensureSection(bidKey, name, parentId) {
            if (secId.has(bidKey)) return secId.get(bidKey);
            const { data, error } = await sb().from("budget_sections").insert({ project_id: projectId, parent_id: parentId || null, name, cost_type: "hard", sort_order: secOrder, bid_key: bidKey }).select("id").single();
            if (error) throw error;
            secId.set(bidKey, data.id);
            return data.id;
        }

        const have = new Map((lines.data || []).filter(l => l.source === "bid").map(l => [key(l.bid_area_id, l.bid_building, l.bid_cost_code), l]));
        const D = window.Draws;
        const inserts = [];
        for (const w of want) {
            secOrder = w.order;
            const k = key(w.area.id, w.label, w.code.code);
            const old = have.get(k);
            if (old) {
                have.delete(k);
                if (!locked && r2(old.total_budget) !== w.amount) {
                    const { error } = await sb().from("budget_lines").update({ total_budget: w.amount, updated_at: new Date().toISOString() }).eq("id", old.id);
                    if (error) throw error;
                    res.updated++;
                }
                continue;
            }
            const top = await ensureSection(w.topKey, w.topName, null);
            const div = await ensureSection(w.divKey, w.divName, top);
            inserts.push({
                project_id: projectId, section_id: div, description: w.code.description,
                total_budget: w.amount, equity_budget: 0, retainage_pct: 5, sort_order: w.order, source: "bid",
                bid_area_id: w.area.id, bid_building: w.label, bid_cost_code: w.code.code,
                created_by: D ? D.staffId() : null, created_by_name: D ? D.staffName() : null
            });
        }
        for (let i = 0; i < inserts.length; i += 200) {
            const { error } = await sb().from("budget_lines").insert(inserts.slice(i, i + 200));
            if (error) throw error;
        }
        res.added = inserts.length;

        // Lines whose bid budget was removed: delete only if nothing has been drawn on them yet.
        if (!locked && have.size) {
            const ids = [...have.values()].map(l => l.id);
            const used = await sb().from("draw_lines").select("budget_line_id").in("budget_line_id", ids);
            const usedSet = new Set(used.error ? ids : (used.data || []).map(u => u.budget_line_id));
            const drop = ids.filter(id => !usedSet.has(id));
            if (drop.length) {
                const { error } = await sb().from("budget_lines").delete().in("id", drop);
                if (error) throw error;
                res.removed = drop.length;
            }
        }
        return res;
    }

    window.BudgetFromBids = { sync, buildingLabels };
})();
