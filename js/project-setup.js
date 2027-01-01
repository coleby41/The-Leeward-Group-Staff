(function () {
    "use strict";

    // Off until the new bid sheet is live: today's Bids and Budget pages would count both sides.
    const ASK_FOR_BOTH = false;

    const $ = id => document.getElementById(id);
    const R = window.CostCodeRules;
    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const nums = t => String(t || "").match(/[A-Za-z0-9]+/g) || [];
    const projectId = new URLSearchParams(location.search).get("id");
    const canSetUp = () => !!window.Permissions && (window.Permissions.hasPermission("projects.create") || window.Permissions.hasPermission("projects.edit"));

    let cat = null, project = null, started = false, view = "questions", tab = "building", find = "", busy = false, clean = "";
    let kept = null; // the project's own saved codes; null while the answers decide
    let S = { type: "", one: {}, stories: 1, elevator: false, many: {}, buy: {}, owner: [], cut: [], add: [], buildings: [{ id: null, name: "Type 1", numbers: "" }] };
    const open = new Set();

    const dirty = () => JSON.stringify([S, kept]) !== clean;
    const typeName = () => (cat.types.find(t => t.id === S.type) || {}).name || "";

    function codes() {
        if (kept) return kept;
        return cat.codes.map(c => {
            const r = R.evaluate(c, S, cat), x = { id: c.id, code: c.code, name: c.name, vendors: c.vendors, twice: c.twice, part: r.part, included: r.in, why: r.why, both: r.both || null, source: "rule", misc: !!r.misc };
            if (r.misc) return x;
            if (S.owner.includes(c.id)) return { ...x, included: false, source: "owner", why: "Someone else is handling it" };
            if (r.in && S.cut.includes(c.id)) return { ...x, included: false, source: "removed", why: "You removed it" };
            if (!r.in && S.add.includes(c.id)) return { ...x, included: true, source: "added", why: "You added it" };
            return x;
        }).filter(x => !x.misc);
    }

    function buildingProblem() {
        if (S.buildings.some(b => !b.name.trim())) return "Every building type needs a name.";
        if (S.buildings.some(b => !nums(b.numbers).length)) return "Every type needs its building numbers.";
        const seen = new Set(), dup = new Set();
        S.buildings.forEach(b => nums(b.numbers).forEach(n => { const k = n.toUpperCase(); if (seen.has(k)) dup.add(n); seen.add(k); }));
        return dup.size ? `Building ${[...dup].join(", ")} is listed more than once.` : "";
    }
    function problem(list) {
        if (!S.type) return "Pick what we're building.";
        const b = buildingProblem();
        if (b) return b;
        const got = list.filter(x => x.included);
        if (!got.length) return "Pick at least one cost code.";
        const seen = new Set(), twice = got.find(x => seen.size === seen.add(x.code).size);
        return twice ? `Two cost codes here share number ${twice.code}. Give one a new number on the Cost Codes page first.` : "";
    }

    const chip = (attrs, label, on) => `<button type="button" class="ps-chip" ${attrs} aria-pressed="${!!on}">${esc(label)}</button>`;
    const row = (n, title, body, sub) => `<div class="ps-q" role="group" aria-labelledby="psQ${n}"><div id="psQ${n}">${n}. ${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ""}</div><div>${body}</div></div>`;

    function questionHtml(q, n) {
        const as = cat.answers.filter(a => a.question_key === q.key);
        if (q.kind === "one") return row(n, q.label, `<div class="ps-chips">${as.map(a => chip(`data-one="${q.key}" data-id="${a.id}"`, a.label, S.one[q.key] === a.id)).join("")}</div>`);
        if (q.kind === "stories") return row(n, q.label, `<div class="ps-chips">${[1, 2, 3, 4].map(i => chip(`data-stories="${i}"`, i === 4 ? "4 or more" : i, S.stories === i)).join("")}<span class="ps-gap"></span>${chip("data-elevator", "Elevator", S.elevator)}</div>`);
        if (q.kind === "buy") {
            const list = R.trades(cat).filter(t => cat.codes.some(c => c.rule && !c.rule.turned_off && t.ids.includes(c.rule.answer_id) && (c.rule.all_types || c.rule.building_types.includes(S.type))));
            return list.length ? row(n, q.label, list.map(t => `<div class="ps-buy"><b>${esc(t.name)}</b><div class="ps-chips">${[["tk", "Turn-key"], ["lm", "Labor + material"], ...(ASK_FOR_BOTH ? [["both", "Ask for both"]] : [])].map(([k, l]) => chip(`data-buy="${esc(t.name)}" data-id="${k}"`, l, (S.buy[t.name] || "tk") === k)).join("")}</div></div>`).join(""), ASK_FOR_BOTH ? "Ask for both prices it each way, then you pick." : "") : "";
        }
        return row(n, q.label, `<div class="ps-chips">${as.map(a => chip(`data-many="${q.key}" data-id="${a.id}"`, a.label, (S.many[q.key] || []).includes(a.id))).join("")}</div>`);
    }

    function paintRows(table, html) { table.querySelectorAll("tbody").forEach(b => b.remove()); table.insertAdjacentHTML("beforeend", html); }

    function renderQuestions() {
        let n = 1, html = "", section = "The buildings";
        html += `<h2>${section}</h2>` + row(n++, "What are we building?", `<div class="ps-chips">${cat.types.map(t => chip(`data-kind="${t.id}"`, t.name, S.type === t.id)).join("")}</div>`);
        html += row(n++, "Which building types and numbers?", `${S.buildings.map((b, i) => `<div class="ps-bt"><b>${esc(b.name)}</b><input type="text" data-bldg="${i}" value="${esc(b.numbers)}" placeholder="3, 7, 8" aria-label="Building numbers for ${esc(b.name)}"><span data-count="${i}">${plural(nums(b.numbers).length, "building")}</span>${S.buildings.length > 1 ? `<button type="button" class="cc-link" data-drop="${i}" aria-label="Remove ${esc(b.name)}">Remove</button>` : ""}</div>`).join("")}
            <button type="button" class="cc-link" data-addtype>Add another type</button><p class="cc-msg cc-bad" id="psBldgMsg" role="status"></p>`);
        cat.questions.forEach(q => {
            const h = questionHtml(q, n);
            if (!h) return;
            if (q.section !== section) { section = q.section; html += `<h2>${esc(section)}</h2>`; }
            html += h; n++;
        });
        const mine = codes(), owned = cat.codes.filter(c => S.owner.includes(c.id));
        html += row(n, "Is anyone else handling any of it?", `<select id="psOwner" aria-label="Pick a cost code someone else is handling"><option value="">No, we have all of it. Or pick a cost code</option>${mine.filter(x => x.included).map(x => `<option value="${x.id}">${esc(x.code)} ${esc(x.name)}</option>`).join("")}</select>${owned.map(c => `<div class="ps-owned"><span>${esc(c.code)} ${esc(c.name)}</span><button type="button" class="cc-link" data-unown="${c.id}">Put it back</button></div>`).join("")}`, "Like the owner. We leave those codes off.");
        $("psQuestions").innerHTML = html;
        renderRail();
    }

    function renderRail() {
        const list = codes(), got = list.filter(x => x.included);
        $("psCount").textContent = S.type ? plural(got.length, "cost code") : "Pick a building type";
        $("psParts").innerHTML = S.type ? R.PARTS.map(([k, l]) => `<p><span>${esc(l)}</span><b>${got.filter(x => x.part === k).length}</b></p>`).join("") : "";
        $("psLeft").textContent = S.type ? `${plural(list.length - got.length, "code")} left off. You can check them on the next page.` : "Your answers bring in the cost codes.";
        const m = $("psBldgMsg");
        if (m) { const b = buildingProblem(); m.textContent = b.includes("more than once") ? b : ""; }
    }

    function renderSummary() {
        const list = codes(), got = list.filter(x => x.included), out = list.filter(x => !x.included);
        const both = [...new Set(got.map(x => x.both).filter(Boolean))], none = got.filter(x => !x.vendors).length;
        $("psStats").innerHTML = [["Building type", typeName() || "Not picked"], ["Buildings", S.buildings.reduce((n, b) => n + nums(b.numbers).length, 0)], ["Cost codes", got.length], ["No vendors yet", none, none ? "cc-warn" : ""], ...(ASK_FOR_BOTH ? [["Pricing both ways", both.length ? both.join(" and ") : "None"]] : [])]
            .map(([l, v, c]) => `<div><span>${l}</span><b class="${c || ""}">${esc(v)}</b></div>`).join("");
        $("psTabs").innerHTML = [...R.PARTS, ["out", "Not included"]].map(([k, l]) => `<button type="button" role="tab" class="ps-tab" data-tab="${k}" aria-selected="${tab === k}">${esc(l)} ${k === "out" ? out.length : got.filter(x => x.part === k).length}</button>`).join("");
        const f = find.trim().toLowerCase(), rows = (f ? list : tab === "out" ? out : got.filter(x => x.part === tab)).filter(x => !f || `${x.code} ${x.name}`.toLowerCase().includes(f));
        const goes = x => !x.included ? "Not included" : x.part === "building" ? S.buildings.map(b => b.name).join(", ") : R.PARTS.find(p => p[0] === x.part)[1];
        const wide = !f && (tab === "building" || tab === "out");
        paintRows($("psRows"), [...new Set(rows.map(x => R.divisionOf(x.code)))].map(d => {
            const r = rows.filter(x => R.divisionOf(x.code) === d), on = !wide || open.has(d);
            return `<tbody><tr class="cc-div"><th scope="rowgroup" colspan="5">${esc(R.DIVISIONS[d] || "Other")} <span>${plural(r.length, "code")}</span></th><td>${wide ? `<button type="button" class="cc-link" data-div="${d}" aria-expanded="${on}">${on ? "Hide" : "Show"}<span class="cc-sr"> ${esc(R.DIVISIONS[d] || "Other")}</span></button>` : ""}</td></tr>${on ? r.map(x => `
                <tr><td><b>${esc(x.code)}</b></td><td>${esc(x.name)}</td><td>${esc(goes(x))}</td><td>${esc(x.why)}</td><td class="${x.vendors ? "" : "cc-warn"}">${x.vendors ? plural(x.vendors, "vendor") : "No vendors"}</td>
                <td>${started ? "" : `<button type="button" class="cc-link" data-swap="${x.id}">${x.included ? "Remove" : "Add"}<span class="cc-sr"> ${esc(x.name)}</span></button>`}</td></tr>`).join("") : ""}</tbody>`;
        }).join(""));
        $("psNone").hidden = rows.length > 0;
        const p = started ? "" : problem(list);
        if (!busy) { $("psEndMsg").textContent = p; $("psEndMsg").className = "cc-msg cc-bad"; }
        $("psDone").disabled = !!p || busy;
    }

    function render() {
        $("psStepQ").hidden = view !== "questions"; $("psStepS").hidden = view !== "summary";
        $("psTitle").textContent = view === "questions" ? "Tell us about the job" : started ? "This project's cost codes" : "Check the cost codes";
        if (view === "questions") renderQuestions(); else renderSummary();
    }

    function toggle(list, id) { return list.includes(id) ? list.filter(x => x !== id) : [...list, id]; }

    function swap(id) {
        if (kept) { kept = kept.map(x => x.id !== id ? x : { ...x, included: !x.included, source: x.included ? "removed" : "added", why: x.included ? "You removed it" : "You added it" }); return renderSummary(); }
        const x = codes().find(c => c.id === id);
        if (x.source === "owner") S.owner = S.owner.filter(c => c !== id);
        else if (x.source === "removed") S.cut = S.cut.filter(c => c !== id);
        else if (x.source === "added") S.add = S.add.filter(c => c !== id);
        else if (x.included) S.cut = [...S.cut, id];
        else S.add = [...S.add, id];
        renderSummary();
    }

    async function save(done) {
        if (busy) return;
        busy = true;
        const out = view === "questions" ? $("psRailMsg") : $("psEndMsg");
        const say = (t, bad) => { out.textContent = t; out.className = `cc-msg ${bad ? "cc-bad" : "cc-good"}`; };
        document.querySelectorAll("[data-save]").forEach(b => { b.disabled = true; });
        say("Saving…");
        const list = codes();
        const { error } = await window.supabaseClient.rpc("project_setup_save", {
            p_project: projectId, p_type: S.type || null, p_answers: { ...S, type: undefined }, p_buildings: S.buildings, p_done: done,
            p_codes: done ? list.map(x => ({ tag: x.id, included: x.included, source: x.source, why: x.why, both: x.both })) : [],
        });
        busy = false;
        document.querySelectorAll("[data-save]").forEach(b => { b.disabled = false; });
        if (error) { say(error.message || "Couldn't save. Try again.", true); return; }
        clean = JSON.stringify([S, kept]);
        if (done) { location.href = `/pages/project-bids.html?id=${encodeURIComponent(projectId)}`; return; }
        say("Saved. You can come back to this anytime.");
    }

    function wire() {
        const q = $("psQuestions");
        q.addEventListener("click", e => {
            const b = e.target.closest("button");
            if (!b) return;
            const d = b.dataset, sel = [...b.attributes].filter(a => a.name.startsWith("data-")).map(a => `[${a.name}="${CSS.escape(a.value)}"]`).join("");
            if (d.kind) S.type = d.kind;
            else if (d.one) S.one = { ...S.one, [d.one]: d.id };
            else if (d.stories) S.stories = Number(d.stories);
            else if ("elevator" in d) S.elevator = !S.elevator;
            else if (d.many) S.many = { ...S.many, [d.many]: toggle(S.many[d.many] || [], d.id) };
            else if (d.buy) S.buy = { ...S.buy, [d.buy]: d.id };
            else if (d.unown) S.owner = S.owner.filter(x => x !== d.unown);
            else if (d.drop) S.buildings = S.buildings.filter((_, i) => i !== Number(d.drop));
            else if ("addtype" in d) { let n = S.buildings.length + 1; while (S.buildings.some(x => x.name === `Type ${n}`)) n++; S.buildings = [...S.buildings, { id: null, name: `Type ${n}`, numbers: "" }]; }
            else return;
            renderQuestions();
            const again = "addtype" in d ? q.querySelector(`[data-bldg="${S.buildings.length - 1}"]`) : q.querySelector(sel);
            if (again) again.focus();
        });
        q.addEventListener("input", e => {
            const i = e.target.dataset.bldg;
            if (i === undefined) return;
            S.buildings[i].numbers = e.target.value;
            q.querySelector(`[data-count="${i}"]`).textContent = plural(nums(e.target.value).length, "building");
            renderRail();
        });
        q.addEventListener("change", e => { if (e.target.id === "psOwner" && e.target.value) { S.owner = [...S.owner, e.target.value]; renderQuestions(); $("psOwner").focus(); } });
        $("psNext").addEventListener("click", () => { view = "summary"; render(); document.querySelector(".cc-main").scrollTop = 0; });
        $("psBack").addEventListener("click", () => {
            if (kept && kept.some(x => x.source === "added" || x.source === "removed") && !confirm("Changing an answer works the list out again from the Cost Codes page. Codes you added or removed by hand stay that way. Keep going?")) return;
            if (kept) { S.add = kept.filter(x => x.source === "added").map(x => x.id); S.cut = kept.filter(x => x.source === "removed").map(x => x.id); S.owner = kept.filter(x => x.source === "owner").map(x => x.id); kept = null; }
            view = "questions"; render(); document.querySelector(".cc-main").scrollTop = 0;
        });
        $("psTabs").addEventListener("click", e => { const b = e.target.closest("[data-tab]"); if (b) { tab = b.dataset.tab; find = ""; $("psSearch").value = ""; renderSummary(); $("psTabs").querySelector(`[data-tab="${tab}"]`).focus(); } });
        $("psSearch").addEventListener("input", e => { find = e.target.value; renderSummary(); });
        $("psRows").addEventListener("click", e => {
            const v = e.target.closest("[data-div]"), s = e.target.closest("[data-swap]");
            if (v) { const d = Number(v.dataset.div); if (open.has(d)) open.delete(d); else open.add(d); renderSummary(); $("psRows").querySelector(`[data-div="${d}"]`).focus(); }
            if (s) swap(s.dataset.swap);
        });
        document.querySelectorAll("[data-later]").forEach(b => b.addEventListener("click", () => save(false)));
        $("psDone").addEventListener("click", () => save(true));
        window.addEventListener("beforeunload", e => { if (!started && dirty()) e.preventDefault(); });
    }

    function stop(text) { $("psLoading").hidden = false; $("psLoading").textContent = text; $("psLoading").classList.add("cc-bad"); }

    async function start(tries) {
        if ((!window.supabaseClient || !window.Permissions || !window.currentSupabaseProfile) && tries < 40) return setTimeout(() => start(tries + 1), 150);
        await window.Permissions.initPermissions();
        if (!projectId) return stop("Open this page from a project.");
        if (!canSetUp()) return stop("You don't have permission to set up projects.");
        const sb = window.supabaseClient;
        try {
            const [c, p, set, mine, areas, st] = await Promise.all([
                R.load(),
                sb.from("projects").select("id, name").eq("id", projectId).maybeSingle(),
                sb.from("project_setups").select("*").eq("project_id", projectId).maybeSingle(),
                sb.from("project_cost_codes").select("*").eq("project_id", projectId).order("cost_code"),
                sb.from("bid_areas").select("id, name, building_numbers, kind, sort_order").eq("project_id", projectId).eq("kind", "building").order("sort_order"),
                sb.rpc("project_bids_started", { p_project: projectId }),
            ]);
            const bad = [p, set, mine, areas, st].find(r => r.error);
            if (bad) throw bad.error;
            if (!p.data) return stop("That project wasn't found.");
            cat = c; project = p.data; started = !!st.data;
            if (set.data) {
                const a = set.data.answers || {};
                S = { ...S, ...a, type: set.data.building_type_id || "" };
                if (!S.buildings || !S.buildings.length) S.buildings = [{ id: null, name: "Type 1", numbers: "" }];
            }
            // Ids from an earlier save win, so saving again updates the same buildings.
            if (areas.data.length) S.buildings = set.data && set.data.status === "draft" && !mine.data.length
                ? S.buildings.map(b => ({ ...b, id: (areas.data.find(x => x.name === b.name) || {}).id || null }))
                : areas.data.map(x => ({ id: x.id, name: x.name, numbers: x.building_numbers || "" }));
            if (set.data && set.data.status === "done" && mine.data.length) {
                const live = new Map(cat.codes.map(x => [x.id, x]));
                kept = mine.data.filter(x => x.source !== "misc").map(x => ({ id: x.vendor_tag_id, code: x.cost_code, name: x.name, vendors: (live.get(x.vendor_tag_id) || {}).vendors || 0, part: x.part, included: x.included, why: x.why || "", both: x.both_ways, source: x.source }))
                    .sort((x, y) => Number(x.code) - Number(y.code));
                view = "summary";
            }
        } catch (err) {
            console.error("Project setup:", err);
            return stop(R.missingTables(err) ? "The new project questions aren't set up yet. Run SQL FILES/supabase-cost-codes-and-project-setup.sql in Supabase, then reload." : "Couldn't load this project. Check your connection and reload.");
        }
        clean = JSON.stringify([S, kept]);
        $("psProject").textContent = project.name || "Project";
        if (started && !kept) { stop("Bids have already started on this project. Change its buildings and cost codes on the Bids page."); $("psLoading").classList.remove("cc-bad"); $("psBidsLink").href = `/pages/project-bids.html?id=${encodeURIComponent(projectId)}`; $("psBidsLink").hidden = false; return; }
        $("psLoading").hidden = true; $("psBody").hidden = false;
        if (started) { ["psBack", "psLater", "psDone"].forEach(id => { $(id).hidden = true; }); $("psStarted").hidden = false; }
        wire(); render();
    }
    start(0);
})();
