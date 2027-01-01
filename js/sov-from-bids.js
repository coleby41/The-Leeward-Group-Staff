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
        const live = pos.filter(p => p.status !== "void" && p.kind === "contract");
        if (live.some(p => p.bid_invite_id === invite.id)) return true;
        const codes = (pkg && pkg.cost_codes) || [];
        const have = new Set(live.filter(p => p.company_id != null && String(p.company_id) === String(invite.company_id)).flatMap(p => (p.lines || []).map(l => l.cost_code)));
        return codes.length > 0 && codes.every(c => have.has(c));
    }

    async function build(projectId, companyId) {
        const pkgs = ok(await sb().from("bid_packages").select("id, name, cost_codes, area_ids").eq("project_id", projectId).eq("status", "awarded"));
        if (!pkgs.length) return { lines: [], awards: [], awarded: 0 };
        const byId = new Map(pkgs.map(p => [p.id, p]));
        const awards = ok(await sb().from("bid_invites").select("id, package_id, company_id, company_name, bid_amount, awarded_amount").in("package_id", pkgs.map(p => p.id)).eq("company_id", companyId).eq("status", "awarded"))
            .map(i => ({ ...i, pkg: byId.get(i.package_id) })).sort((a, b) => String(a.pkg.name).localeCompare(String(b.pkg.name), "en", { numeric: true }));
        if (!awards.length) return { lines: [], awards, awarded: 0 };
        const codes = [...new Set(awards.flatMap(a => a.pkg.cost_codes || []))];
        const [areas, names, prices, picks] = await Promise.all([
            sb().from("bid_areas").select("id, kind, name, building_count, building_numbers, sort_order").eq("project_id", projectId).then(ok),
            codes.length ? sb().from("bid_cost_codes").select("code, description").in("code", codes).then(ok) : [],
            sb().from("bid_invite_prices").select("invite_id, area_id, cost_code, amount").in("invite_id", awards.map(a => a.id)).then(ok),
            codes.length ? sb().from("bid_lines").select("area_id, cost_code, winner_invite_id, reduction").eq("project_id", projectId).in("cost_code", codes).then(ok) : [],
        ]);
        const order = { building: 0, site_work: 1, hardscape: 2, amenities: 3 };
        areas.sort((a, b) => (order[a.kind] - order[b.kind]) || (a.sort_order - b.sort_order));
        const nameOf = new Map(names.map(c => [c.code, c.description]));
        const stamp = Date.now().toString(36);
        const lines = [], off = [];
        let total = 0;
        const push = l => {
            const n = lines.length + 1;
            lines.push({ group_key: `g${n}-${stamp}`, step_no: 1, description: "Full amount", retainage_pct: null, is_retention: false, budget_line_id: null, sort_order: n, original_amount: cents(l.per_building_amount) * l.building_qty / 100, ...l });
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
            if (lines.length === before) push({ group_name: a.pkg.name || "Contract work", building_type: "", building_numbers: "", building_qty: 1, cost_code: list[0] || null, per_building_amount: amount });
            const sum = lines.slice(before).reduce((s, l) => s + cents(l.original_amount), 0);
            if (Math.abs(sum - cents(amount)) > 50) off.push({ name: a.pkg.name, sov: sum / 100, awarded: amount });
        });
        return { lines, awards, awarded: total / 100, total: lines.reduce((s, l) => s + cents(l.original_amount), 0) / 100, off };
    }

    // Makes the draft. Nothing goes to the vendor until staff send it.
    async function create({ projectId, companyId, retainage }) {
        const access = ok(await sb().rpc("po_access", { p_project_id: projectId }));
        if (!access.manage) throw new Error("You need Manage Purchase Orders, or to be this project's manager, to make a schedule of values.");
        const old = ok(await sb().from("purchase_orders").select("id, po_number").eq("project_id", projectId).eq("company_id", companyId).eq("kind", "contract").neq("status", "void"));
        if (old.length) throw new Error(`This vendor already has a schedule of values, ${old[0].po_number}.`);
        const b = await build(projectId, companyId);
        if (!b.awards.length) throw new Error("This vendor has no awarded bid on this project yet.");
        const number = ok(await sb().rpc("next_po_number", { p_project_id: projectId }));
        const contract = (ok(await sb().from("project_vendor_contracts").select("id").eq("project_id", projectId).eq("company_id", companyId)))[0];
        const who = me(), pct = retainage === "" || retainage == null ? 10 : Number(retainage);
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

    window.SovFromBids = { build, create, covered };
})();
