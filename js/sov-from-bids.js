// Schedule of values made from everything a vendor was awarded on a project.
// Used by the contract popup (Exhibit B) and by Accounting to tell which awards already have one.
(function () {
    "use strict";

    const sb = () => window.supabaseClient;
    const cents = n => Math.round((Number(n) || 0) * 100);
    const ok = r => { if (r.error) throw r.error; return r.data || []; };
    const me = () => window.currentSupabaseProfile || (() => { try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch { return null; } })() || {};

    // Is this award's work already on one of the vendor's contract POs?
    function covered(invite, pkg, pos) {
        const live = pos.filter(p => p.status !== "void" && p.kind !== "manual");
        if (live.some(p => p.bid_invite_id === invite.id)) return true;
        const codes = (pkg && pkg.cost_codes) || [];
        const have = new Set(live.filter(p => p.company_id != null && String(p.company_id) === String(invite.company_id)).flatMap(p => (p.lines || []).map(l => l.cost_code)));
        return codes.length > 0 && codes.every(c => have.has(c));
    }

    // Materials come with no retainage. Everything else uses the job's percent.
    const isMaterial = name => /\b(materials?|mtl)\b/i.test(name || "") && !/labor|turn/i.test(name || "");

    // Splits a price into its draws, to the penny. The last draw takes the rounding.
    function split(price, steps) {
        const all = cents(price); let left = all;
        return steps.map((s, i) => { const c = i === steps.length - 1 ? left : Math.round(all * Number(s.pct) / 100); left -= c; return c / 100; });
    }

    // Contract POs already made for this vendor, with their cost codes.
    async function made(projectId, companyId) {
        const pos = ok(await sb().from("purchase_orders").select("id, kind, status, bid_invite_id, company_id, po_number").eq("project_id", projectId).eq("company_id", companyId).eq("kind", "contract").neq("status", "void"));
        const lines = pos.length ? ok(await sb().from("po_lines").select("po_id, cost_code").in("po_id", pos.map(p => p.id))) : [];
        return pos.map(p => ({ ...p, lines: lines.filter(l => l.po_id === p.id) }));
    }

    async function build(projectId, companyId) {
        const src = ok(await sb().rpc("accepted_bids", { p_project: projectId })), pkgs = src.packages;
        if (!pkgs.length) return { lines: [], awards: [], awarded: 0 };
        const byId = new Map(pkgs.map(p => [p.id, p])), done = await made(projectId, companyId);
        const awards = src.invites.filter(i => String(i.company_id) === String(companyId))
            .map(i => ({ ...i, pkg: byId.get(i.package_id) })).filter((a, i, l) => !covered(a, a.pkg, done)).sort((a, b) => String(a.pkg.name).localeCompare(String(b.pkg.name), "en", { numeric: true }));
        if (!awards.length) return { lines: [], awards, awarded: 0 };
        const codes = [...new Set(awards.flatMap(a => a.pkg.cost_codes || []))];
        const areas = src.areas, prices = src.prices, picks = src.picks;
        const [names, templates] = await Promise.all([
            codes.length ? sb().from("bid_cost_codes").select("code, description").in("code", codes).then(ok) : [],
            codes.length ? sb().from("draw_templates").select("cost_code, steps").in("cost_code", codes).then(r => r.data || []) : [],
        ]);
        const stepsOf = new Map(templates.map(t => [t.cost_code, t.steps])), missing = codes.filter(c => !stepsOf.has(c));
        const order = { building: 0, site_work: 1, hardscape: 2, amenities: 3, general: 4 };
        areas.sort((a, b) => (order[a.kind] - order[b.kind]) || (a.sort_order - b.sort_order));
        const nameOf = new Map(names.map(c => [c.code, c.description]));
        const stamp = Date.now().toString(36);
        const lines = [], off = [], noPrice = [];
        let total = 0;
        let group = 0;
        // One group for each cost code and building type: its draws, then Retainage.
        const push = l => {
            const key = `g${++group}-${stamp}`, steps = stepsOf.get(l.cost_code) || [{ name: "Full amount", pct: 100 }], material = isMaterial(nameOf.get(l.cost_code)), parts = split(l.per_building_amount, steps);
            steps.forEach((st, i) => lines.push({ retainage_pct: material ? 0 : null, is_retention: false, budget_line_id: null, ...l, group_key: key, step_no: i + 1, description: st.name, sort_order: lines.length + 1, per_building_amount: parts[i], original_amount: cents(parts[i]) * l.building_qty / 100 }));
            if (!material) lines.push({ retainage_pct: 0, is_retention: true, budget_line_id: null, ...l, group_key: key, step_no: steps.length + 1, description: `${l.group_name} - Retention`, sort_order: lines.length + 1, per_building_amount: 0, original_amount: 0 });
        };
        awards.forEach(a => {
            const list = a.pkg.cost_codes || [], amount = Number(a.awarded_amount ?? a.bid_amount) || 0, before = lines.length;
            total += cents(amount);
            const mine = picks.filter(p => list.includes(p.cost_code) && (a.pkg.area_ids || []).includes(p.area_id));
            const split = mine.some(p => p.winner_invite_id);
            list.slice().sort((x, y) => x.localeCompare(y, "en", { numeric: true })).forEach(code => areas.forEach(area => {
                const price = prices.find(p => p.invite_id === a.id && p.area_id === area.id && p.cost_code === code);
                const pick = mine.find(p => p.area_id === area.id && p.cost_code === code);
                if (!price || (split && (!pick || pick.winner_invite_id !== a.id))) return;
                const building = area.kind === "building";
                if (building && Number(area.building_count) === 0) return;
                push({ group_name: nameOf.get(code) || code, building_type: area.name, building_numbers: building ? area.building_numbers || "" : "", building_qty: building ? Number(area.building_count) || 1 : 1,
                    cost_code: code, area_id: area.id, per_building_amount: Math.max(0, cents(price.amount) - cents(pick && pick.reduction)) / 100 });
            }));
            if (lines.length === before && list.length) { noPrice.push(a.pkg.name); return; }
            if (lines.length === before) push({ group_name: a.pkg.name || "Contract work", building_type: "", building_numbers: "", building_qty: 1, cost_code: list[0] || null, per_building_amount: amount });
            const sum = lines.slice(before).reduce((s, l) => s + cents(l.original_amount), 0);
            if (Math.abs(sum - cents(amount)) > 0) off.push({ name: a.pkg.name, sov: sum / 100, awarded: amount });
        });
        return { lines, awards, missing, noPrice, awarded: total / 100, total: lines.reduce((s, l) => s + cents(l.original_amount), 0) / 100, off };
    }

    async function jobRetainage(projectId) {
        const { data } = await sb().from("project_setups").select("answers").eq("project_id", projectId).maybeSingle();
        return data && data.answers ? data.answers.retainage : null;
    }

    // Makes the draft. Nothing goes to the vendor until staff send it.
    async function create({ projectId, companyId, retainage }) {
        const access = ok(await sb().rpc("po_access", { p_project_id: projectId }));
        if (!access.manage) throw new Error("You need Manage Purchase Orders, or to be this project's manager, to make a schedule of values.");
        const b = await build(projectId, companyId);
        if (!b.awards.length) { const old = await made(projectId, companyId); throw new Error(old.length ? `This vendor already has a schedule of values, ${old[0].po_number}.` : "This vendor has no accepted bid on this project yet."); }
        if (b.noPrice.length) throw new Error(`${b.noPrice.join(", ")} has no price for each building or part. Type the prices in on the bid sheet first.`);
        if (b.off.length) throw new Error(`The prices on ${b.off.map(o => o.name).join(", ")} don't add up to the accepted amount. Check the bid first.`);
        const number = ok(await sb().rpc("next_po_number", { p_project_id: projectId }));
        const contract = (ok(await sb().from("project_vendor_contracts").select("id").eq("project_id", projectId).eq("company_id", companyId)))[0];
        const who = me(), job = retainage === "" || retainage == null ? await jobRetainage(projectId) : retainage, pct = job == null || job === "" ? 10 : Number(job);
        const po = ok(await sb().from("purchase_orders").insert({
            project_id: projectId, po_number: number, kind: "contract", company_id: companyId, vendor_name: b.awards[0].company_name,
            title: b.awards.map(a => a.pkg.name).join(", ").slice(0, 300), bid_invite_id: b.awards[0].id, contract_id: contract ? contract.id : null,
            retainage_pct: Number.isFinite(pct) ? pct : 10, status: "draft_sov", created_by: who.id || null, created_by_name: who.full_name || who.username || "Staff",
        }).select("*").single());
        const saved = await sb().from("po_lines").insert(b.lines.map(l => ({ ...l, po_id: po.id }))).select("id");
        if (saved.error || (saved.data || []).length !== b.lines.length) {
            await sb().from("purchase_orders").delete().eq("id", po.id);
            throw saved.error || new Error("The lines didn't save, so nothing was made.");
        }
        return { po, ...b };
    }

    window.SovFromBids = { build, create, covered, split };
})();
