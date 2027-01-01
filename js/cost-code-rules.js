(function () {
    "use strict";

    const db = () => window.supabaseClient;
    const PARTS = [["building", "Buildings"], ["site_work", "Site Work"], ["hardscape", "Hardscape & Landscape"], ["amenities", "Amenities"], ["general", "Whole job"]];
    const DIVISIONS = { 1: "General Conditions", 2: "Site Work", 3: "Concrete", 4: "Masonry", 5: "Structural Steel", 6: "Wood & Framing", 7: "Thermal & Moisture", 8: "Doors & Windows", 9: "Finishes", 10: "Specialties", 11: "Equipment", 12: "Furnishings", 22: "Plumbing", 23: "HVAC", 24: "Electrical" };
    const STORIES = { multi: "More than one story", wood: "Wood frame, more than one story", elevator: "Elevator" };

    // Same reading of a tag name as bid_code_from_tag() in the database.
    function parseTag(name) {
        const m = /^"?(\d{3,6})\s*[-–—:.]?\s*(.*?)"?$/.exec(String(name || "").trim());
        return m ? { code: m[1], name: m[2].trim() || m[1] } : null;
    }
    const divisionOf = code => Math.floor(Number(code) / 1000);

    async function all(build) {
        const out = [];
        for (let from = 0; ; from += 1000) {
            const { data, error } = await build().range(from, from + 999);
            if (error) throw error;
            out.push(...(data || []));
            if (!data || data.length < 1000) return out;
        }
    }

    // Categories are a number and a name. A code is in the one that matches its number, unless it was put in another.
    async function loadCategories() {
        try { return await all(() => db().from("cost_code_categories").select("number, name").order("number")); }
        catch (err) { if (/cost_code_categories|schema cache|does not exist/i.test(String(err && err.message))) return null; throw err; }
    }
    const categoryNumber = (x, cat) => { const c = x.rule !== undefined ? x : cat.codes.find(t => t.id === x.id); return (c && c.rule && c.rule.category) || divisionOf(x.code); };
    const categoryName = (n, cat) => (cat.categories ? (cat.categories.find(k => k.number === n) || {}).name : DIVISIONS[n]) || "";
    // Rows sorted into their categories, in number order. Ones with no category go last, under Other.
    function groups(rows, cat) {
        const m = new Map();
        rows.forEach(x => { const n = categoryNumber(x, cat), name = categoryName(n, cat), key = name ? n : 0; if (!m.has(key)) m.set(key, { key, name: name || "Other", rows: [] }); m.get(key).rows.push(x); });
        return [...m.values()].sort((a, b) => (a.key || 999) - (b.key || 999));
    }

    async function load() {
        const [cats, tags, links, rules, questions, answers, categories, companies] = await Promise.all([
            all(() => db().from("vendor_tag_categories").select("id, name").order("id")),
            all(() => db().from("vendor_tags").select("id, name, category_id, created_at").order("id")),
            all(() => db().from("company_tags").select("company_id, tag_id").order("tag_id").order("company_id")),
            all(() => db().from("cost_code_rules").select("*").order("vendor_tag_id")),
            all(() => db().from("new_project_questions").select("*").order("sort_order")),
            all(() => db().from("new_project_answers").select("*").order("sort_order").order("id")),
            loadCategories(),
            all(() => db().from("Companies").select("id, Name, FriendlyName").order("id")).catch(err => { console.warn("Vendor names:", err); return []; }),
        ]);
        const cat = test => (cats.find(c => test(String(c.name || "").trim().toLowerCase())) || {}).id;
        const trade = cat(n => n === "trade"), kind = cat(n => n.startsWith("asset special"));
        const vendors = new Map();
        links.forEach(l => { if (!vendors.has(l.tag_id)) vendors.set(l.tag_id, new Set()); vendors.get(l.tag_id).add(l.company_id); });
        const nameBy = new Map(companies.map(c => [String(c.id), String(c.FriendlyName || c.Name || "").trim() || "Unnamed vendor"]));
        const ruleBy = new Map(rules.map(r => [r.vendor_tag_id, r]));
        const codes = tags.filter(t => t.category_id === trade).map(t => {
            const p = parseTag(t.name);
            return p && { id: t.id, code: p.code, name: p.name, vendors: (vendors.get(t.id) || new Set()).size, who: [...(vendors.get(t.id) || [])].filter(id => nameBy.has(String(id))).map(id => ({ id, name: nameBy.get(String(id)) })).sort((a, b) => a.name.localeCompare(b.name)), rule: ruleBy.get(t.id) || null };
        }).filter(Boolean).sort((a, b) => Number(a.code) - Number(b.code) || a.name.localeCompare(b.name));
        const seen = {};
        codes.forEach(c => { seen[c.code] = (seen[c.code] || 0) + 1; });
        codes.forEach(c => { c.twice = seen[c.code] > 1; });
        const types = tags.filter(t => t.category_id === kind).map(t => ({ id: t.id, name: t.name, vendors: (vendors.get(t.id) || new Set()).size })).sort((a, b) => a.name.localeCompare(b.name));
        return { codes, types, questions, answers, categories };
    }

    const linked = r => !!r && (r.is_misc || r.all_types || (r.building_types || []).length > 0);

    function describe(r, cat) {
        if (r && r.turned_off) return "Turned off";
        if (!linked(r)) return "Not linked yet";
        if (r.is_misc) return "Added for you, never in the list";
        const names = r.all_types ? "" : cat.types.filter(t => r.building_types.includes(t.id)).map(t => t.name).join(", ");
        const ans = cat.answers.find(a => a.id === r.answer_id);
        if (!ans) return names || "Every job";
        return `${names ? names + ", if you pick " : "If you pick "}${ans.label}`;
    }

    function trades(cat) {
        const m = new Map();
        cat.answers.filter(a => a.question_key === "buy").forEach(a => {
            const i = a.label.lastIndexOf(": ");
            if (i < 0) return;
            const t = a.label.slice(0, i);
            if (!m.has(t)) m.set(t, { name: t, ids: [] });
            m.get(t).ids.push(a.id);
        });
        return [...m.values()];
    }

    // ctx = { type, one: {question: answerId}, stories, elevator, many: {question: [answerId]}, buy: {trade: "tk" | "lm" | "both"} }
    function evaluate(c, ctx, cat) {
        const r = c.rule, part = (r && r.part) || "building";
        const no = why => ({ in: false, why, part }), yes = why => ({ in: true, why, part });
        if (r && r.is_misc) return { in: false, misc: true, why: "Added for you", part };
        if (r && r.turned_off) return no("Turned off");
        if (!linked(r)) return no("Not linked yet");
        const typeName = (cat.types.find(t => t.id === ctx.type) || {}).name || "";
        if (!r.all_types && !r.building_types.includes(ctx.type)) return no(`${cat.types.filter(t => r.building_types.includes(t.id)).map(t => t.name).join(" and ")} only`);
        const ans = cat.answers.find(a => a.id === r.answer_id);
        if (!ans) return yes(r.all_types ? "Every job" : typeName);
        const q = cat.questions.find(x => x.key === ans.question_key) || {}, low = ans.label.charAt(0).toLowerCase() + ans.label.slice(1);
        if (q.kind === "one") return ctx.one[q.key] === ans.id ? yes(ans.label) : no(`You didn't pick ${low}`);
        if (q.kind === "stories") {
            const many = ctx.stories > 1, wood = cat.answers.some(a => a.id === ctx.one.frame && a.label === "Wood frame");
            const floors = `${ctx.stories}${ctx.stories > 3 ? " or more" : ""} stories`;
            if (ans.label === STORIES.elevator) return ctx.elevator ? yes("You said yes to an elevator") : no("No elevator");
            if (!many) return no("Only one story");
            if (ans.label === STORIES.wood) return wood ? yes(`${floors}, wood frame`) : no("Not wood frame");
            return yes(floors);
        }
        if (q.kind === "buy") {
            const i = ans.label.lastIndexOf(": "), trade = ans.label.slice(0, i), side = ans.label.slice(i + 2), pick = ctx.buy[trade] || "tk";
            if (pick === "both") return { ...yes("Pricing it both ways, pick one later"), both: trade };
            return (pick === "tk") === (side === "turn-key") ? yes(ans.label) : no(`You picked ${pick === "tk" ? "turn-key" : "labor + material"}`);
        }
        return (ctx.many[q.key] || []).includes(ans.id) ? yes(`You picked ${low}`) : no(`You didn't pick ${low}`);
    }

    function missingTables(err) {
        return /cost_code_rules|new_project_|project_setups|project_cost_codes|project_bids_started|schema cache|does not exist/i.test(String(err && err.message));
    }

    window.CostCodeRules = { PARTS, load, parseTag, divisionOf, categoryNumber, categoryName, groups, linked, describe, trades, evaluate, missingTables };
})();
