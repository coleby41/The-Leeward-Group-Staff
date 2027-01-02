(function () {
    "use strict";

    // "Ask for both": priced turn-key and labor + material, compared on the bid sheet. The budget counts one.
    const ASK_FOR_BOTH = true;

    const $ = id => document.getElementById(id);
    const R = window.CostCodeRules;
    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const nums = t => String(t || "").match(/[A-Za-z0-9]+/g) || [];
    const PF = window.ProjectFields;
    const may = p => !!window.Permissions && window.Permissions.hasPermission(p);
    const canSetUp = () => may("projects.create") || may("projects.edit");
    const canSizes = () => may("projects.manage_bid_invites");
    let projectId = new URLSearchParams(location.search).get("id");

    let cat = null, project = null, started = false, view = "questions", tab = "building", find = "", busy = false, clean = "";
    let kept = null; // the project's own saved codes; null while the answers decide
    let S = { type: "", one: {}, stories: 1, elevator: false, many: {}, buy: {}, owner: [], cut: [], add: [], retainage: "", buildings: [{ id: null, name: "Type 1", numbers: "" }] };
    const open = new Set();

    // The project's own details. They save on the project itself, so Edit project shows the same thing.
    const DETAILS = ["name", "project_code", "site_address", "site_city", "site_state", "site_zip", "site_county", "owner_entity", "owner_name", "owner_phone", "owner_email", "lender_name", "contract_value", "start_date", "permit_number", "bank_retainage_pct"];
    const NEEDED = [["name", "project name"], ["project_code", "project code"], ["site_address", "address"], ["owner_entity", "legal owner"]];
    let D = {}, savedD = {}, files = {}, pm = "", team = { members: [], staff: [], canChange: false }, coi = null, setupStatus = "", madeHere = false, leaving = false, locked = false, editing = false;

    const answersDirty = () => JSON.stringify([S, kept]) !== clean;
    const changedDetails = () => Object.fromEntries(DETAILS.filter(k => (D[k] ?? "") !== (savedD[k] ?? "")).map(k => [k, D[k] || null]));
    const dirty = () => answersDirty() || Object.keys(changedDetails()).length > 0 || Object.keys(files).length > 0 || !!pm;
    const canDetails = () => !projectId || madeHere || (may("projects.edit") && project.status !== "archived");
    const count = t => { const c = String(t ?? "").replace(/sq\.?\s*ft\.?|sf|units?|[,\s]/gi, ""); return c === "" ? 0 : /^\d+(\.\d+)?$/.test(c) ? Number(c) : NaN; };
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

    // A finished project keeps its saved list until an answer that decides the codes is changed.
    function matchSaved() { S.add = kept.filter(x => x.source === "added").map(x => x.id); S.cut = kept.filter(x => x.source === "removed").map(x => x.id); S.owner = kept.filter(x => x.source === "owner").map(x => x.id); }
    function rework() {
        if (!kept) return;
        matchSaved(); kept = null;
        $("psRailMsg").textContent = "The cost codes were worked out again. Look them over before you save."; $("psRailMsg").className = "cc-msg cc-warn";
    }

    function buildingProblem() {
        if (S.buildings.some(b => !b.name.trim())) return "Every building type needs a name.";
        if (S.buildings.some(b => !nums(b.numbers).length)) return "Every type needs its building numbers.";
        const seen = new Set(), dup = new Set();
        S.buildings.forEach(b => nums(b.numbers).forEach(n => { const k = n.toUpperCase(); if (seen.has(k)) dup.add(n); seen.add(k); }));
        if (dup.size) return `Building ${[...dup].join(", ")} is listed more than once.`;
        if (!canSizes()) return "";
        const odd = S.buildings.find(b => !Number.isInteger(count(b.units)) || Number.isNaN(count(b.gbsf)) || Number.isNaN(count(b.leasable_sf)));
        return odd ? `Check the units and square feet for ${odd.name}. Use numbers only.` : "";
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

    const box = (k, label, more) => `<label class="cc-field ps-in"><span>${esc(label)}</span><input type="text" data-d="${k}" value="${esc(k === "contract_value" && D[k] && !Number.isNaN(Number(D[k])) ? Number(D[k]).toLocaleString("en-US", { maximumFractionDigits: 2 }) : D[k] ?? "")}" autocomplete="off" data-lpignore="true" data-1p-ignore ${more || ""}></label>`;
    const fields = (...x) => `<div class="ps-fields">${x.join("")}</div>`;
    const fileRow = (k, accept, label, on) => `<label class="cc-field ps-in ps-wide"><span>${esc(label)}</span><input type="file" data-file="${k}" accept="${accept}"></label>${on ? `<p class="cc-soft">On file: ${esc(on)}. Picking a new one replaces it.</p>` : ""}`;

    // Drawn once, so typing and picked files aren't lost when the questions below redraw.
    function renderDetails() {
        const lead = team.members.find(m => m.role === "project_manager"), who = lead && team.staff.find(s => s.auth_user_id === lead.user_id);
        const rows = [
            ["What's the project called?", fields(box("name", "Project name", `placeholder="Riverfront Flats"`), box("project_code", "Project code", `maxlength="12" class="ps-up" placeholder="RF"`)), "Incident reports, back charges and VPOs are numbered with the code."],
            ["Where is it?", fields(box("site_address", "Street address", `data-wide`), box("site_city", "City"), box("site_state", "State", `maxlength="2" class="ps-up" placeholder="NC"`), box("site_zip", "Zip", `inputmode="numeric"`), box("site_county", "County", `placeholder="New Hanover"`))],
            ["Who's the project manager?", team.canChange && project.status !== "archived" ? `<select id="psPm" aria-label="Project manager">${lead ? "" : `<option value="">Pick someone, or leave for later</option>`}${lead && !who ? `<option value="${esc(lead.user_id)}" selected>${esc(project.project_manager_name || "Former staff")}</option>` : ""}${team.staff.map(s => `<option value="${esc(s.auth_user_id)}" ${lead && s.auth_user_id === lead.user_id ? "selected" : ""}>${esc(s.full_name || s.username)}</option>`).join("")}</select>`
                : `<p class="ps-plain">${lead ? esc(who ? who.full_name || who.username : project.project_manager_name || "Already picked") : "Not picked yet"}. A Project Admin can change it.</p>`, "They sign the contracts."],
            ["Who owns it?", fields(box("owner_entity", "Legal owner", `data-wide placeholder="6828 Market St., LLC"`), box("owner_name", "Contact name"), box("owner_phone", "Contact phone", `inputmode="tel"`), box("owner_email", "Contact email", `inputmode="email"`)), "Use the exact legal name. It goes on contracts and lien waivers."],
            ["Who's the lender?", fields(box("lender_name", "Lender", `placeholder="Dogwood Bank"`), box("bank_retainage_pct", "Bank holds back %", `inputmode="decimal" placeholder="5"`)), "Every bank is different. This is what the bank holds back on its draws to us, not what we hold from vendors."],
            ["What's the contract?", fields(box("contract_value", "Original contract ($)", `inputmode="decimal" placeholder="4,200,000"`), box("start_date", "Start date", `data-date`), box("permit_number", "Permit number", `placeholder="Optional"`)), "VPOs add to the contract on their own."],
            ["How much retainage do we hold from vendors?", fields(`<label class="cc-field ps-in"><span>Retainage %</span><input type="text" inputmode="decimal" id="psRet" value="${esc(S.retainage ?? "")}" placeholder="10" autocomplete="off" ${locked ? "disabled" : ""}></label>`), locked ? "Bids have started. Change it on each contract." : "It fills in on each new contract. You can change it there, like for materials only."],
            ...(may("projects.manage_bid_invites") && window.CoiTemplate && project.status !== "archived" ? [["Do you have the COI template?", fields(fileRow("coi", "application/pdf,.pdf", "COI template (PDF)", coi && coi.file && coi.file.file_name)), "The insurance this job needs. Vendors can't send a COI until it's here."]] : []),
            ["Do you have a cover photo?", fields(fileRow("cover", "image/*", "Cover photo", D.cover_photo_url ? "a photo" : ""))],
        ];
        $("psDetails").innerHTML = `<h2 id="psSec0" tabindex="-1">The project</h2>` + rows.map(([t, b, sub], i) => row(i + 1, t, b, sub)).join("");
        $("psDetails").querySelectorAll("[data-wide]").forEach(x => x.closest("label").classList.add("ps-wide"));
        $("psDetails").querySelectorAll("[data-date]").forEach(x => { x.type = "date"; x.value = D.start_date || ""; });
        if (!canDetails()) $("psDetails").querySelectorAll("[data-d], [data-file='cover']").forEach(x => { x.disabled = true; });
        return rows.length;
    }

    function paintRows(table, html) { table.querySelectorAll("tbody").forEach(b => b.remove()); table.insertAdjacentHTML("beforeend", html); }

    let firstQ = 1, jumps = [], areaCount = 0;
    // Once bids start, the buildings and codes belong to the Bids page. They show here, but aren't edited here.
    function renderLocked() {
        const size = b => [count(b.units) ? `${b.units} units each` : "", count(b.gbsf) ? `${Number(count(b.gbsf)).toLocaleString("en-US")} gross sq ft each` : ""].filter(Boolean).join(", ");
        jumps = [["The project", 0], ["The buildings", 1]];
        $("psQuestions").innerHTML = `<h2 id="psSec1" tabindex="-1">The buildings</h2>`
            + row(firstQ, "Which buildings?", areaCount ? S.buildings.map(b => `<p class="ps-plain"><b>${esc(b.name)}</b>, ${nums(b.numbers).length ? `building ${esc(nums(b.numbers).join(", "))}` : "no numbers yet"}${size(b) ? `, ${esc(size(b))}` : ""}</p>`).join("") : `<p class="ps-plain">None yet.</p>`, project.status === "archived" ? "This project is archived." : "Bids have started, so these are changed on the Bids page.")
            + row(firstQ + 1, "Which cost codes?", `${kept ? `<button type="button" class="cc-link" data-codes>See the ${kept.filter(x => x.included).length} cost codes</button>` : ""} <a class="cc-link ps-bids" href="/pages/project-bids.html?id=${encodeURIComponent(projectId)}">Go to Bids</a>`);
        renderRail();
    }

    function renderQuestions() {
        if (locked) return renderLocked();
        let n = firstQ, html = "", section = "The buildings";
        html += `<h2 id="psSec1" tabindex="-1">${section}</h2>` + row(n++, "What are we building?", `<div class="ps-chips">${cat.types.map(t => chip(`data-kind="${t.id}"`, t.name, S.type === t.id)).join("")}</div>`);
        html += row(n++, "Which building types and numbers?", `<p class="cc-soft">List the building numbers for each type. We count them for you.</p>${S.buildings.map((b, i) => `<div class="ps-bt"><input type="text" data-bname="${i}" value="${esc(b.name)}" maxlength="80" aria-label="Name of building type ${i + 1}"><input type="text" data-bldg="${i}" value="${esc(b.numbers)}" placeholder="3, 7, 8" aria-label="Building numbers for ${esc(b.name)}"><span data-count="${i}">${plural(nums(b.numbers).length, "building")}</span>${S.buildings.length > 1 ? `<button type="button" class="cc-link" data-drop="${i}" aria-label="Remove ${esc(b.name)}">Remove</button>` : ""}${canSizes() ? `<div class="ps-size">${[["units", "Units in each"], ["gbsf", "Gross sq ft in each"], ["leasable_sf", "Leasable sq ft in each"]].map(([k, l]) => `<label class="cc-field"><span>${l}</span><input type="text" inputmode="numeric" data-size="${k}" data-at="${i}" value="${esc(b[k] ?? "")}" placeholder="Optional"></label>`).join("")}</div>` : ""}</div>`).join("")}
            <button type="button" class="cc-link" data-addtype>Add another type</button><p class="cc-msg cc-bad" id="psBldgMsg" role="status"></p>`);
        // The database calls its last group "The job"; on this page that would read like the top section.
        const names = { "The job": "The jobsite" };
        let sec = 1; jumps = [["The project", 0], ["The buildings", 1]];
        cat.questions.forEach(q => {
            const h = questionHtml(q, n);
            if (!h) return;
            if (q.section !== section) { section = q.section; html += `<h2 id="psSec${++sec}" tabindex="-1">${esc(names[section] || section)}</h2>`; jumps.push([names[section] || section, sec]); }
            html += h; n++;
        });
        const mine = codes(), owned = cat.codes.filter(c => S.owner.includes(c.id));
        html += row(n, "Is anyone else handling any of it?", `<select id="psOwner" aria-label="Pick a cost code someone else is handling"><option value="">No, we have all of it. Or pick a cost code</option>${mine.filter(x => x.included).map(x => `<option value="${x.id}">${esc(x.code)} ${esc(x.name)}</option>`).join("")}</select>${owned.map(c => `<div class="ps-owned"><span>${esc(c.code)} ${esc(c.name)}</span><button type="button" class="cc-link" data-unown="${c.id}">Put it back</button></div>`).join("")}`, "Like the owner. We leave those codes off.");
        $("psQuestions").innerHTML = html;
        renderRail();
    }

    // On phones and tablets the buttons are at the bottom of a long page, so Save follows along once something changes.
    function paintFloat() { $("psFloat").hidden = view !== "questions" || !dirty() || (!!projectId && project.status === "archived"); }

    function renderRail() {
        paintFloat();
        const list = codes(), got = list.filter(x => x.included);
        const bldgs = S.buildings.reduce((n, b) => n + nums(b.numbers).length, 0), list2 = S.type || kept;
        $("psLead").textContent = locked || (editing && list2) ? "This project has" : "Your answers bring in";
        $("psCount").textContent = locked && !kept ? plural(bldgs, "building") : list2 ? plural(got.length, "cost code") : "Pick a building type";
        $("psParts").innerHTML = list2 && !(locked && !kept) ? R.PARTS.map(([k, l]) => `<p><span>${esc(l)}</span><b>${got.filter(x => x.part === k).length}</b></p>`).join("") : "";
        $("psLeft").textContent = locked ? "" : list2 ? `${plural(list.length - got.length, "code")} left off. You can check them on the next page.` : "Your answers bring in the cost codes.";
        const m = $("psBldgMsg"), b = buildingProblem();
        if (m) m.textContent = /more than once|^Check/.test(b) ? b : "";
        const left = { 0: NEEDED.filter(([k]) => !String(D[k] || "").trim()).length, 1: locked ? 0 : (S.type ? 0 : 1) + (S.buildings.some(x => !nums(x.numbers).length) ? 1 : 0) };
        $("psJump").innerHTML = jumps.map(([l, i]) => `<button type="button" class="cc-link" data-jump="${i}"><span>${esc(l)}</span>${left[i] ? `<small>${left[i]} needed</small>` : ""}</button>`).join("");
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
        paintRows($("psRows"), R.groups(rows, cat).map(({ key: d, name: title, rows: r }) => {
            const on = !wide || open.has(d);
            return `<tbody><tr class="cc-div"><th scope="rowgroup" colspan="5">${esc(title)} <span>${plural(r.length, "code")}</span></th><td>${wide ? `<button type="button" class="cc-link" data-div="${d}" aria-expanded="${on}">${on ? "Hide" : "Show"}<span class="cc-sr"> ${esc(title)}</span></button>` : ""}</td></tr>${on ? r.map(x => `
                <tr><td><b>${esc(x.code)}</b></td><td>${esc(x.name)}</td><td>${esc(goes(x))}</td><td>${esc(x.why)}</td><td class="${x.vendors ? "" : "cc-warn"}">${x.vendors ? plural(x.vendors, "vendor") : "No vendors"}</td>
                <td>${locked ? "" : `<button type="button" class="cc-link" data-swap="${x.id}">${x.included ? "Remove" : "Add"}<span class="cc-sr"> ${esc(x.name)}</span></button>`}</td></tr>`).join("") : ""}</tbody>`;
        }).join(""));
        $("psNone").hidden = rows.length > 0;
        const p = locked ? "" : problem(list);
        if (!busy) { $("psEndMsg").textContent = p; $("psEndMsg").className = "cc-msg cc-bad"; }
        $("psDone").disabled = !!p || busy;
    }

    function render() {
        paintFloat();
        $("psStepQ").hidden = view !== "questions"; $("psStepS").hidden = view !== "summary";
        $("psTitle").textContent = view === "questions" ? (editing ? "Edit project" : "Tell us about the job") : locked ? "This project's cost codes" : "Check the cost codes";
        if (view === "questions") renderQuestions(); else renderSummary();
    }

    function toggle(list, id) { return list.includes(id) ? list.filter(x => x !== id) : [...list, id]; }

    function swap(id) {
        if (kept) { kept = kept.map(x => x.id !== id ? x : { ...x, included: !x.included, source: x.included ? "removed" : "added", why: x.included ? "You removed it" : "You added it" }); matchSaved(); return renderSummary(); }
        const x = codes().find(c => c.id === id);
        if (x.source === "owner") S.owner = S.owner.filter(c => c !== id);
        else if (x.source === "removed") S.cut = S.cut.filter(c => c !== id);
        else if (x.source === "added") S.add = S.add.filter(c => c !== id);
        else if (x.included) S.cut = [...S.cut, id];
        else S.add = [...S.add, id];
        renderSummary();
    }

    const fail = (text, el) => Object.assign(new Error(text), { friendly: true, el });

    function checkDetails() {
        const at = k => $("psDetails").querySelector(`[data-d="${k}"]`);
        if (canDetails()) {
            if (!String(D.name || "").trim()) throw fail("Give the project a name first.", at("name"));
            if (Number.isNaN(Number(D.contract_value || 0))) throw fail("The contract amount has to be a number.", at("contract_value"));
            const bank = Number(D.bank_retainage_pct || 0);
            if (Number.isNaN(bank) || bank < 0 || bank > 100) throw fail("What the bank holds back has to be a number from 0 to 100.", at("bank_retainage_pct"));
            if (at("start_date").validity.badInput) throw fail("Finish the start date, or clear it.", at("start_date"));
        }
        const pct = S.retainage === "" || S.retainage == null ? 0 : Number(S.retainage);
        if (Number.isNaN(pct) || pct < 0 || pct > 100) throw fail("Retainage has to be a number from 0 to 100.", $("psRet"));
        if (files.coi && !/\.pdf$/i.test(files.coi.name)) throw fail("The COI template has to be a PDF.", $("psDetails").querySelector("[data-file='coi']"));
    }

    // Saves the project itself. Returns anything that didn't go through but shouldn't stop the rest.
    async function saveDetails() {
        const sb = window.supabaseClient, me = window.currentSupabaseProfile || {}, missed = [], changes = changedDetails();
        if (!projectId) {
            const { data, error } = await sb.from(PF.PROJECTS_TABLE).insert({ ...changes, created_by_id: me.id != null ? String(me.id) : null, created_by_name: me.full_name || me.username || "Staff Portal" }).select("id, name").single();
            if (error) throw error;
            projectId = data.id; project = data; madeHere = true;
            history.replaceState({}, "", `${location.pathname}?id=${encodeURIComponent(projectId)}`);
        } else if (canDetails() && Object.keys(changes).length) {
            const { data, error } = await sb.from(PF.PROJECTS_TABLE).update(changes).eq("id", projectId).select("id");
            if (error) throw /went to the bank/.test(error.message) ? fail("A draw already went to the bank, so what the bank holds back can't change here.") : error;
            if (!data || !data.length) throw fail("The project details didn't save. You may not have permission to edit this project.");
        }
        Object.assign(savedD, Object.fromEntries(DETAILS.map(k => [k, D[k] ?? ""])));
        project = { ...project, id: projectId, name: D.name };
        $("psProject").textContent = editing ? D.name : `New project: ${D.name}`; $("psBackTo").href = `/pages/projects.html?id=${encodeURIComponent(projectId)}`; $("psBackTo").textContent = "Back to the project"; $("psDelete").hidden = !may("projects.delete");

        if (pm) {
            const { data: mine } = await sb.from("project_members").select("id, user_id, role").eq("project_id", projectId).eq("user_id", pm);
            const has = mine && mine[0], t = sb.from("project_members");
            const { data, error } = await (has ? t.update({ role: "project_manager" }).eq("id", has.id) : t.insert({ project_id: projectId, user_id: pm, role: "project_manager", can_view_financials: false, created_by: me.id || null })).select("id");
            if (error || !data || !data.length) { console.error("Project manager:", error); missed.push("the project manager (add them from the project team)"); }
            else {
                // The new one is in first, then the last one goes back to regular staff on the project.
                const old = team.members.find(m => m.role === "project_manager");
                if (old && old.user_id !== pm) {
                    const moved = await sb.from("project_members").update({ role: "staff" }).eq("id", old.id).select("id");
                    if (moved.error || !moved.data.length) { console.error("Last project manager:", moved.error); missed.push("taking the last project manager off that role (change it from the project team)"); }
                }
                const s = team.staff.find(x => x.auth_user_id === pm), name = s ? s.full_name || s.username : null;
                const named = await sb.from(PF.PROJECTS_TABLE).update({ project_manager_name: name }).eq("id", projectId);
                if (named.error) console.warn("Project manager name:", named.error);
                team.members = [...team.members.filter(m => m.user_id !== pm && m !== old), { id: data[0].id, user_id: pm, role: "project_manager" }]; pm = "";
                const none = $("psPm").querySelector('option[value=""]');
                if (none) none.remove();
            }
        }
        if (files.cover) {
            try {
                const url = await PF.uploadFile(projectId, files.cover, D.cover_photo_url, { bucket: "project-covers", publicBucket: true });
                const { error } = await sb.from(PF.PROJECTS_TABLE).update({ cover_photo_url: url }).eq("id", projectId);
                if (error) throw error;
                D.cover_photo_url = url; delete files.cover;
            } catch (err) { console.error("Cover photo:", err); missed.push("the cover photo"); }
        }
        if (files.coi) {
            try { coi = await window.CoiTemplate.upload(project, files.coi); delete files.coi; }
            catch (err) { console.error("COI template:", err); missed.push("the COI template"); }
        }
        return missed;
    }

    async function saveSizes() {
        if (!canSizes()) return true;
        const sb = window.supabaseClient;
        const { data, error } = await sb.from("bid_areas").select("id, units, gbsf, leasable_sf").eq("project_id", projectId).eq("kind", "building").order("sort_order");
        if (error) return false;
        let ok = true;
        for (const [i, a] of data.entries()) {
            const b = S.buildings[i], want = b && { units: count(b.units), gbsf: count(b.gbsf), leasable_sf: count(b.leasable_sf) };
            if (!want || Object.keys(want).every(k => Number(a[k] || 0) === want[k])) continue;
            const r = await sb.from("bid_areas").update(want).eq("id", a.id).select("id");
            if (r.error || !r.data.length) ok = false;
        }
        return ok;
    }

    // how: "later" keeps a draft, "next" does too on the way to the cost codes, "done" finishes.
    async function save(how) {
        if (busy) return false;
        // On a finished project, saving has to finish it again so Bids gets the change.
        const again = how === "later" && setupStatus === "done", done = how === "done", out = view === "questions" ? $("psRailMsg") : $("psEndMsg");
        const small = view === "questions" && window.matchMedia("(max-width: 900px)").matches;
        const say = (t, bad) => {
            out.textContent = t; out.className = `cc-msg ${bad ? "cc-bad" : "cc-good"}`;
            if (small && t && t !== "Saving…" && window.showToast) window.showToast(t, { type: bad ? "error" : "success" });
        };
        busy = true;
        document.querySelectorAll("[data-save]").forEach(b => { b.disabled = true; });
        say("Saving…");
        let missed = [], ok = false;
        try {
            checkDetails();
            const changed = answersDirty() && !locked;
            if (again && changed) { const p = problem(codes()); if (p) throw fail(p); }
            missed = await saveDetails();
            // Looking at the codes on a finished setup must not turn it back into a draft.
            const finish = done || (again && changed);
            if (finish || (changed && !(how === "next" && setupStatus === "done"))) {
                const list = codes();
                const { error } = await window.supabaseClient.rpc("project_setup_save", {
                    p_project: projectId, p_type: S.type || null, p_answers: { ...S, type: undefined }, p_buildings: S.buildings, p_done: finish,
                    p_codes: finish ? list.map(x => ({ tag: x.id, included: x.included, source: x.source, why: x.why, both: x.both })) : [],
                });
                if (error) throw fail(error.message);
                setupStatus = finish ? "done" : "draft";
                clean = JSON.stringify([S, kept]);
            }
            if (finish && !(await saveSizes())) missed.push("the units and square feet (add them on the Bids page)");
            ok = true;
        } catch (err) {
            if (!err.friendly) console.error("Project setup:", err);
            if (err.el) { if (view === "summary") { view = "questions"; render(); $("psRailMsg").textContent = err.message; $("psRailMsg").className = "cc-msg cc-bad"; } err.el.focus(); }
            say(err.friendly ? err.message : "Couldn't save. Check your connection and try again.", true);
        }
        busy = false;
        document.querySelectorAll("[data-save]").forEach(b => { b.disabled = false; });
        paintFloat();
        if (!ok) return false;
        const bids = `/pages/project-bids.html?id=${encodeURIComponent(projectId)}`;
        if (missed.length) {
            say(`Saved, except ${missed.join(" and ")}.`, true);
            if (done) { $("psBidsLink").href = bids; $("psBidsLink").hidden = false; }
            return how !== "next";
        }
        if (done) { leaving = true; location.href = bids; return true; }
        say(how === "next" ? "" : "Saved.");
        return "saved";
    }

    const toTop = () => [document.querySelector(".cc-main"), document.scrollingElement, document.body].forEach(x => { x.scrollTop = 0; });
    // On a computer only the middle of the page scrolls; on a phone the whole page does.
    function goTo(h) {
        const main = document.querySelector(".cc-main");
        if (main.scrollHeight > main.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(main).overflowY)) main.scrollTop += h.getBoundingClientRect().top - main.getBoundingClientRect().top - 12;
        else h.scrollIntoView({ block: "start" });
    }

    function wire() {
        const q = $("psQuestions"), d = $("psDetails");
        d.addEventListener("input", e => {
            const k = e.target.dataset.d;
            if (e.target.id === "psRet") S.retainage = e.target.value.replace(/[%\s]/g, "");
            if (!k) return;
            const v = e.target.value.trim();
            D[k] = k === "contract_value" ? v.replace(/[$,\s]/g, "") : k === "bank_retainage_pct" ? v.replace(/[%\s]/g, "") : e.target.classList.contains("ps-up") ? v.toUpperCase() : v;
            if (!busy) $("psRailMsg").textContent = "";
            renderRail();
        });
        d.addEventListener("change", e => {
            if (e.target.id === "psPm") { const now = team.members.find(m => m.role === "project_manager"); pm = now && now.user_id === e.target.value ? "" : e.target.value; }
            const k = e.target.dataset.file;
            if (k) { if (e.target.files[0]) files[k] = e.target.files[0]; else delete files[k]; }
            paintFloat();
        });
        $("psJump").addEventListener("click", e => { const b = e.target.closest("[data-jump]"); if (b) { const h = $(`psSec${b.dataset.jump}`); goTo(h); h.focus({ preventScroll: true }); } });
        q.addEventListener("click", e => {
            const b = e.target.closest("button");
            if (!b) return;
            if ("codes" in b.dataset) { view = "summary"; render(); toTop(); return; }
            if (["kind", "one", "stories", "elevator", "many", "buy", "unown"].some(k => k in b.dataset)) rework();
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
            const x = e.target.dataset;
            if (x.bname !== undefined) { S.buildings[x.bname].name = e.target.value; return renderRail(); }
            if (x.size) { S.buildings[x.at][x.size] = e.target.value; return renderRail(); }
            const i = x.bldg;
            if (i === undefined) return;
            S.buildings[i].numbers = e.target.value;
            q.querySelector(`[data-count="${i}"]`).textContent = plural(nums(e.target.value).length, "building");
            renderRail();
        });
        q.addEventListener("change", e => { if (e.target.id === "psOwner" && e.target.value) { rework(); S.owner = [...S.owner, e.target.value]; renderQuestions(); $("psOwner").focus(); } });
        $("psNext").addEventListener("click", async () => { if (dirty() || !projectId) { if (!(await save("next"))) return; } view = "summary"; render(); toTop(); });
        $("psBack").addEventListener("click", () => {
            view = "questions"; render(); toTop();
        });
        $("psTabs").addEventListener("click", e => { const b = e.target.closest("[data-tab]"); if (b) { tab = b.dataset.tab; find = ""; $("psSearch").value = ""; renderSummary(); $("psTabs").querySelector(`[data-tab="${tab}"]`).focus(); } });
        $("psSearch").addEventListener("input", e => { find = e.target.value; renderSummary(); });
        $("psRows").addEventListener("click", e => {
            const v = e.target.closest("[data-div]"), s = e.target.closest("[data-swap]");
            if (v) { const d = Number(v.dataset.div); if (open.has(d)) open.delete(d); else open.add(d); renderSummary(); $("psRows").querySelector(`[data-div="${d}"]`).focus(); }
            if (s) swap(s.dataset.swap);
        });
        document.querySelectorAll("[data-later]").forEach(b => b.addEventListener("click", async () => {
            const back = !editing && b.id !== "psFloat"; // The phone's floating Save just saves, so nobody is sent off mid-page.
            if (await save("later") !== "saved" || !back) return;
            leaving = true; location.href = "/pages/project-home.html";
        }));
        $("psDone").addEventListener("click", () => save("done"));
        window.addEventListener("beforeunload", e => { if (!leaving && dirty()) e.preventDefault(); });
    }

    // ---- Delete ----
    async function listFolder(bucket, folder) {
        const out = [], queue = [folder];
        while (queue.length) {
            const dir = queue.shift();
            for (let offset = 0; ; offset += 1000) {
                const { data, error } = await window.supabaseClient.storage.from(bucket).list(dir, { limit: 1000, offset });
                if (error) throw error;
                (data || []).forEach(x => (x.id === null ? queue : out).push(`${dir}/${x.name}`));
                if (!data || data.length < 1000) break;
            }
        }
        return out;
    }

    function wireDelete() {
        const box = $("deleteProjectConfirmOverlay"), name = $("deleteProjectConfirmNameInput"), sure = $("deleteProjectConfirmUnderstandCheckbox"), go = $("confirmDeleteProjectBtn"), msg = $("deleteProjectConfirmMessage");
        const ready = () => !!savedD.name && name.value.trim() === savedD.name.trim() && sure.checked;
        const close = () => { box.classList.add("hidden"); document.body.classList.remove("popup-active"); $("psDelete").focus(); };
        $("psDelete").addEventListener("click", () => {
            $("deleteProjectConfirmName").textContent = savedD.name; name.value = ""; sure.checked = false; msg.textContent = ""; go.disabled = true;
            box.classList.remove("hidden"); document.body.classList.add("popup-active"); name.focus();
        });
        [name, sure].forEach(x => x.addEventListener("input", () => { go.disabled = !ready(); }));
        $("cancelDeleteProjectBtn").addEventListener("click", close);
        go.addEventListener("click", async () => {
            if (!may("projects.delete") || !ready()) return;
            go.disabled = true; msg.className = "auth-message"; msg.textContent = "Deleting…";
            const sb = window.supabaseClient;
            try {
                const reports = await sb.from("incident_reports").select("id").eq("project_id", projectId);
                const { data, error } = await sb.from(PF.PROJECTS_TABLE).delete().eq("id", projectId).select("id");
                if (error) throw error;
                if (!data || !data.length) throw fail("This project wasn't deleted. You may not have permission.");
                for (const [bucket, folder] of [[PF.PROJECT_DOCS_BUCKET, projectId], ["project-covers", projectId], ...(reports.data || []).map(x => ["incident-report-attachments", x.id])]) {
                    try {
                        const paths = await listFolder(bucket, folder);
                        for (let i = 0; i < paths.length; i += 100) {
                            const gone = await sb.storage.from(bucket).remove(paths.slice(i, i + 100));
                            if (gone.error) throw gone.error;
                        }
                    } catch (err) { console.warn(`Couldn't remove project files from ${bucket}/${folder}:`, err); }
                }
                leaving = true; location.href = "/pages/project-home.html";
            } catch (err) {
                console.error("Delete project:", err);
                const table = String(err.details || "").match(/table "([^"]+)"/);
                msg.className = "auth-message error";
                msg.textContent = err.friendly ? err.message : table ? `This project can't be deleted. It still has records in "${table[1]}".` : "Couldn't delete this project. Try again.";
                go.disabled = !ready();
            }
        });
    }

    function stop(text) { $("psLoading").hidden = false; $("psLoading").textContent = text; $("psLoading").classList.add("cc-bad"); }

    async function start(tries) {
        if ((!window.supabaseClient || !window.Permissions || !window.currentSupabaseProfile) && tries < 40) return setTimeout(() => start(tries + 1), 150);
        await window.Permissions.initPermissions();
        if (projectId ? !canSetUp() : !may("projects.create")) return stop("You don't have permission to set up projects.");
        const sb = window.supabaseClient;
        try {
            const none = { data: null }, had = !!projectId;
            const [c, people, p, set, mine, areas, st, mem, tpl, bank] = await Promise.all([
                R.load(),
                sb.from("staff_users").select("id, full_name, username, active, auth_user_id").order("full_name"),
                ...(!had ? [none, none, { data: [] }, { data: [] }, { data: false }, { data: [] }, null, none] : [
                sb.from(PF.PROJECTS_READ_VIEW).select("*").eq("id", projectId).maybeSingle(),
                sb.from("project_setups").select("*").eq("project_id", projectId).maybeSingle(),
                sb.from("project_cost_codes").select("*").eq("project_id", projectId).order("cost_code"),
                sb.from("bid_areas").select("*").eq("project_id", projectId).eq("kind", "building").order("sort_order"),
                sb.rpc("project_bids_started", { p_project: projectId }),
                sb.from("project_members").select("id, user_id, role").eq("project_id", projectId),
                canSizes() && window.CoiTemplate ? window.CoiTemplate.load(projectId) : null,
                sb.rpc("bank_retainage", { p_project: projectId })]),
            ]);
            const bad = [p, set, mine, areas, st].find(r => r.error);
            if (bad) throw bad.error;
            if (had && !p.data) return stop("That project wasn't found.");
            cat = c; project = { ...(p.data || {}), bank_retainage_pct: bank.data }; started = !!st.data; locked = started || project.status === "archived"; areaCount = areas.data.length; coi = tpl; setupStatus = set.data ? set.data.status : "";
            DETAILS.forEach(k => { D[k] = project[k] == null ? "" : String(project[k]); });
            D.start_date = D.start_date.slice(0, 10); D.cover_photo_url = project.cover_photo_url || null;
            savedD = { ...D };
            const meId = window.currentSupabaseProfile.auth_user_id, inGroup = g => !!window.isSupabaseUserInGroup && window.isSupabaseUserInGroup(window.currentSupabaseProfile, g);
            team = { members: mem.data || [], staff: (people.data || []).filter(x => x.auth_user_id && x.active !== false), canChange: false };
            team.canChange = !had || inGroup("Super Admin") || inGroup("IT") || team.members.some(m => m.user_id === meId && ["project_admin", "project_manager"].includes(m.role));
            const size = a => ({ units: a.units ? String(a.units) : "", gbsf: a.gbsf ? String(a.gbsf) : "", leasable_sf: a.leasable_sf ? String(a.leasable_sf) : "" });
            if (set.data) {
                const a = set.data.answers || {};
                S = { ...S, ...a, type: set.data.building_type_id || "" };
                if (!S.buildings || !S.buildings.length) S.buildings = [{ id: null, name: "Type 1", numbers: "" }];
            }
            // Ids from an earlier save win, so saving again updates the same buildings.
            if (areas.data.length) S.buildings = set.data && set.data.status === "draft" && !mine.data.length
                ? S.buildings.map(b => ({ ...b, id: (areas.data.find(x => x.name === b.name) || {}).id || null }))
                : areas.data.map(x => ({ id: x.id, name: x.name, numbers: x.building_numbers || "", ...size(x) }));
            editing = had && (locked || setupStatus === "done" || (project.status || "onboarding") !== "onboarding");
            if (set.data && set.data.status === "done" && mine.data.length) {
                const live = new Map(cat.codes.map(x => [x.id, x]));
                kept = mine.data.filter(x => x.source !== "misc").map(x => ({ id: x.vendor_tag_id, code: x.cost_code, name: x.name, vendors: (live.get(x.vendor_tag_id) || {}).vendors || 0, part: x.part, included: x.included, why: x.why || "", both: x.both_ways, source: x.source }))
                    .sort((x, y) => Number(x.code) - Number(y.code));
                matchSaved();
            }
        } catch (err) {
            console.error("Project setup:", err);
            return stop(R.missingTables(err) ? "The new project questions aren't set up yet. Run SQL FILES/supabase-cost-codes-and-project-setup.sql in Supabase, then reload." : "Couldn't load this project. Check your connection and reload.");
        }
        clean = JSON.stringify([S, kept]);
        $("psProject").textContent = project.name ? (editing ? project.name : `New project: ${project.name}`) : "New project";
        if (projectId) { $("psBackTo").href = `/pages/projects.html?id=${encodeURIComponent(projectId)}`; $("psBackTo").textContent = "Back to the project"; $("psDelete").hidden = !may("projects.delete"); }
        $("psLoading").hidden = true; $("psBody").hidden = false;
        if (editing) {
            $("psSave").textContent = $("psLater").textContent = "Save changes";
            $("psSave").classList.remove("auth-button--secondary"); $("psNext").classList.add("auth-button--secondary");
            $("psNext").before($("psSave"));
        }
        if (locked) {
            ["psNext", "psLater", "psDone"].forEach(id => { $(id).hidden = true; });
            $("psBack").textContent = "Go back"; $("psStarted").hidden = false;
            if (project.status === "archived") { $("psStarted").textContent = "This project is archived, so nothing here can be changed."; $("psSave").hidden = true; $("psRailMsg").textContent = "This project is archived. Reopen it to make changes."; }
        }
        firstQ = renderDetails() + 1;
        wire(); wireDelete(); render();
    }
    start(0);
})();
