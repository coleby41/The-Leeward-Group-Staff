(function () {
    "use strict";

    const $ = id => document.getElementById(id);
    const R = window.CostCodeRules;
    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const can = k => !!(window.Permissions && window.Permissions.hasPermission(`cost_codes.${k}`));
    const canTypes = () => !!(window.Permissions && window.Permissions.hasPermission("vendors.manage_tags"));
    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

    let cat = null, filter = "all", open = new Set(), draft = null, saved = "", usedToken = 0;
    // Set while the side panel shows the categories or the building types. names holds what's typed, by category number or type id.
    let names = null, side = "", fresh = { no: "", name: "" }, closing = 0;
    const items = () => side === "types" ? cat.types.map(t => ({ key: t.id, name: t.name })) : cat.categories.map(k => ({ key: k.number, name: k.name }));
    const freshNames = () => Object.fromEntries(items().map(k => [k.key, k.name]));

    const FILTERS = [
        ["all", "All", c => !off(c)],
        ["every", "Every job", c => !off(c) && c.rule && c.rule.all_types && !c.rule.answer_id && !c.rule.is_misc],
        ["none", "Not linked", c => !off(c) && !R.linked(c.rule)],
        ["twice", "Used twice", c => c.twice],
        ["misc", "Miscellaneous", c => !off(c) && c.rule && c.rule.is_misc],
        ["off", "Turned off", c => off(c)],
    ];
    function off(c) { return !!(c.rule && c.rule.turned_off); }

    function blank() { return { id: null, code: "", name: "", all: false, types: [], q: "", a: "", na: "", part: "building", misc: false, off: false, cat: null, catNo: "", catName: "" }; }
    function toDraft(c) {
        const r = c.rule || {}, ans = cat.answers.find(a => a.id === r.answer_id);
        return { id: c.id, code: c.code, name: c.name, all: !!r.all_types, types: [...(r.building_types || [])], q: ans ? ans.question_key : "", a: ans ? ans.id : "", na: "", part: r.part || "building", misc: !!r.is_misc, off: !!r.turned_off, cat: r.category || null, catNo: "", catName: "" };
    }
    const dirty = () => (!!draft && JSON.stringify(draft) !== saved) || (!!names && (items().some(k => names[k.key] !== k.name) || !!fresh.name.trim()));
    function setDraft(d) { names = null; draft = d; saved = JSON.stringify(d); }
    const leaveOk = () => !dirty() || confirm("You have changes that aren't saved. Leave them?");

    function draftRule() {
        return { is_misc: draft.misc, turned_off: draft.off, all_types: draft.all, building_types: draft.types, answer_id: draft.a === "+" ? "new" : draft.a };
    }
    function when() {
        const extra = draft.a === "+" ? [{ id: "new", label: draft.na.trim() || "…" }] : [];
        return R.describe(draftRule(), { ...cat, answers: [...cat.answers, ...extra] });
    }

    function paintRows(table, html) { table.querySelectorAll("tbody").forEach(b => b.remove()); table.insertAdjacentHTML("beforeend", html); }

    // Problems show under the name. What brings a code in is in the side panel.
    function note(c) {
        const t = c.twice ? "This number is used twice" : off(c) ? "" : !R.linked(c.rule) ? "Not linked to a building type yet" : "";
        return t ? `<small class="cc-note cc-bad">${t}</small>` : "";
    }
    const vendorsOf = (c, none) => c.vendors ? `<button type="button" class="cc-link cc-vend" data-vend="${c.id}" aria-haspopup="true">${plural(c.vendors, "vendor")}<span class="cc-sr"> tagged with ${esc(c.name)}</span></button>` : `<span class="cc-none">${none}</span>`;

    // ---- Who has this code: opens above the count on hover, tap or Enter ----
    let pop = null, popFor = null, popTimer = 0;
    function closePop(back) {
        clearTimeout(popTimer);
        if (!pop) return;
        const from = popFor;
        pop.remove(); pop = popFor = null;
        if (back && from && from.isConnected) from.focus();
    }
    function openPop(btn) {
        clearTimeout(popTimer);
        if (popFor === btn) return;
        closePop();
        const c = cat.codes.find(x => x.id === btn.dataset.vend);
        if (!c) return;
        const links = window.Permissions.hasPermission("general.view_vendor_contacts"), missing = c.vendors - c.who.length;
        pop = document.createElement("div");
        pop.className = "cc-pop"; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", `Vendors tagged with ${c.code} ${c.name}`);
        pop.innerHTML = `<div><b>${esc(c.code)} ${esc(c.name)}</b><ul>${c.who.map(v => `<li>${links ? `<a href="/pages/vendor.html?id=${encodeURIComponent(v.id)}">${esc(v.name)}</a>` : `<span>${esc(v.name)}</span>`}</li>`).join("")}${missing > 0 ? `<li><span>${c.who.length ? `and ${missing} more` : "You can't see the vendor names."}</span></li>` : ""}</ul></div>`;
        document.body.appendChild(pop);
        popFor = btn;
        const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, above = r.top - h >= 8;
        pop.style.left = `${Math.max(12, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 12))}px`;
        pop.style.top = `${above ? r.top - h : Math.min(r.bottom, window.innerHeight - h - 8)}px`;
        pop.classList.toggle("is-below", !above);
        pop.addEventListener("pointerenter", () => clearTimeout(popTimer));
        pop.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") closeSoon(); });
        pop.addEventListener("focusout", e => { if (e.relatedTarget && !pop.contains(e.relatedTarget) && e.relatedTarget !== popFor) closePop(); });
    }
    const closeSoon = () => { clearTimeout(popTimer); popTimer = setTimeout(() => { if (!pop || !pop.contains(document.activeElement)) closePop(); }, 250); };
    function wirePop() {
        const at = e => e.target.closest && e.target.closest("[data-vend]");
        const body = $("ccBody");
        body.addEventListener("pointerover", e => { const b = at(e); if (b && e.pointerType === "mouse") { clearTimeout(popTimer); if (popFor !== b) popTimer = setTimeout(() => openPop(b), 120); } });
        body.addEventListener("pointerout", e => { const b = at(e); if (b && e.pointerType === "mouse" && !b.contains(e.relatedTarget)) closeSoon(); });
        document.addEventListener("click", e => {
            const b = at(e);
            if (b) { openPop(b); if (!e.detail && pop) { const a = pop.querySelector("a"); if (a) a.focus(); } }
            else if (pop && !pop.contains(e.target)) closePop();
        });
        document.addEventListener("keydown", e => { if (e.key === "Escape" && pop) closePop(true); });
        document.addEventListener("scroll", e => { if (pop && !pop.contains(e.target)) closePop(); }, true);
        window.addEventListener("resize", () => closePop());
    }

    function renderList() {
        closePop();
        $("ccFilters").innerHTML = FILTERS.map(([k, l, f]) => [k, l, cat.codes.filter(f).length]).filter(([k, , n]) => k !== "twice" || n)
            .map(([k, l, n]) => `<button type="button" class="cc-pill" data-filter="${k}" aria-pressed="${filter === k}">${l} ${n}</button>`).join("");
        const find = $("ccSearch").value.trim().toLowerCase(), type = $("ccType").value;
        const rows = cat.codes.filter(FILTERS.find(f => f[0] === filter)[2])
            .filter(c => !type || (c.rule && (c.rule.all_types || c.rule.building_types.includes(type))))
            .filter(c => !find || `${c.code} ${c.name}`.toLowerCase().includes(find));
        const showAll = !!find || !!type || filter !== "all";
        paintRows($("ccRows"), R.groups(rows, cat).map(({ key: d, name: title, rows: list }) => {
            const on = showAll || open.has(d);
            return `<tbody><tr class="cc-div"><th scope="rowgroup" colspan="3">${esc(title)} <span>${plural(list.length, "code")}</span>${d && cat.categories && can("categories") ? `<button type="button" class="cc-link cc-catedit" data-cat-edit="${d}">Edit<span class="cc-sr"> category ${esc(title)}</span></button>` : ""}</th><td><button type="button" class="cc-link" data-div="${d}" aria-expanded="${on}" ${showAll ? "hidden" : ""}>${on ? "Hide" : "Show"}<span class="cc-sr"> ${esc(title)}</span></button></td></tr>${on ? list.map(c => `
                <tr class="${draft && draft.id === c.id ? "is-on" : ""}"><td><b>${esc(c.code)}</b></td><td>${esc(c.name)}${note(c)}</td>
                <td>${vendorsOf(c, "No vendors are tagged with this")}</td>
                <td><button type="button" class="cc-link" data-edit="${c.id}">${can("edit") || can("link") || can("turn_off") ? "Edit" : "View"}<span class="cc-sr"> ${esc(c.name)}</span></button></td></tr>`).join("") : ""}</tbody>`;
        }).join(""));
        $("ccNone").hidden = rows.length > 0;
    }

    function renderPanel() {
        const p = $("ccPanel");
        p.classList.toggle("is-empty", !draft && !names);
        if (names) return side === "types" ? renderTypes() : renderCategories();
        if (!draft) { p.innerHTML = `<h2>Pick a cost code</h2><p class="cc-soft">Choose one from the list to see what it's linked to.</p>`; return; }
        const d = draft, isNew = !d.id, name = isNew || can("edit"), link = isNew || can("link"), dis = ok => (ok ? "" : "disabled");
        const c = cat.codes.find(x => x.id === d.id);
        const qs = cat.questions.map(q => `<option value="${q.key}" ${d.q === q.key ? "selected" : ""}>${esc(q.label)}</option>`).join("");
        const as = cat.answers.filter(a => a.question_key === d.q).map(a => `<option value="${a.id}" ${d.a === a.id ? "selected" : ""}>${esc(a.label)}</option>`).join("");
        const qRow = cat.questions.find(q => q.key === d.q);
        p.innerHTML = `
            <h2>${isNew ? "Add a cost code" : name || link ? "Edit cost code" : "Cost code"}</h2>
            <div class="cc-two">
                <label class="cc-field">Number<input type="text" id="ccCode" inputmode="numeric" maxlength="5" value="${esc(d.code)}" ${dis(name)}></label>
                <label class="cc-field">Name<input type="text" id="ccName" maxlength="80" value="${esc(d.name)}" ${dis(name)}></label>
            </div>
            ${cat.categories ? `<label class="cc-field">Category<select id="ccCat" ${dis(name)}>${catOptions()}</select></label>
            ${d.cat === "+" ? `<div class="cc-two">
                <label class="cc-field">Number<input type="text" id="ccCatNo" inputmode="numeric" maxlength="2" value="${esc(d.catNo)}"></label>
                <label class="cc-field">New category<input type="text" id="ccCatName" maxlength="60" value="${esc(d.catName)}" placeholder="Special Construction"></label>
            </div>` : ""}` : ""}
            ${d.misc ? "" : `
            <fieldset class="cc-types" ${dis(link)}><legend>Which building types use it?</legend>
                ${cat.types.map(t => `<label class="cc-check"><input type="checkbox" data-type="${t.id}" ${d.all || d.types.includes(t.id) ? "checked" : ""}>${esc(t.name)}</label>`).join("")}
                <label class="cc-check"><input type="checkbox" id="ccAll" ${d.all ? "checked" : ""}>All of them, it's on every job</label>
            </fieldset>
            <label class="cc-field">Does a question bring it in?<select id="ccQ" ${dis(link)}><option value="">No, the building type is enough</option>${qs}</select></label>
            ${d.q ? `<label class="cc-field">Which answer?<select id="ccA" ${dis(link)}><option value="">Pick an answer</option>${as}${qRow && qRow.kind === "many" ? `<option value="+" ${d.a === "+" ? "selected" : ""}>Add a new answer</option>` : ""}</select></label>` : ""}
            ${d.a === "+" ? `<label class="cc-field">New answer<input type="text" id="ccNa" maxlength="60" value="${esc(d.na)}" placeholder="Playground"></label>` : ""}
            <label class="cc-field">Where does the cost go?<select id="ccPart" ${dis(link)}>${R.PARTS.map(([k, l]) => `<option value="${k}" ${d.part === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`}
            <label class="cc-check"><input type="checkbox" id="ccMisc" ${d.misc ? "checked" : ""} ${dis(link)}>This is a Miscellaneous code</label>
            <div class="cc-facts"><h3>Where it's linked</h3>
                <p><span>Comes in when</span><b id="ccWhen"></b></p>
                <p><span>Vendors with this tag</span><b>${c ? vendorsOf(c, "No vendors yet") : "No vendors yet"}</b></p>
                <p><span>Projects using it</span><b id="ccUsed">${isNew ? "None yet" : "Checking…"}</b></p>
            </div>
            <p class="cc-msg" id="ccMsg" role="status"></p>
            ${name || link ? `<button type="button" class="auth-button cc-save" id="ccSave">Save</button>` : ""}
            ${!isNew && can("turn_off") ? `<button type="button" class="cc-link" id="ccOff">${d.off ? "Turn it back on" : "Turn off this code"}</button>` : ""}
            ${!isNew && can("delete") ? `<button type="button" class="cc-link cc-bad" id="ccDelete">Delete this code</button>` : ""}`;
        paintWhen();
    }
    const hasCat = n => cat.categories.some(k => k.number === n);
    const nextNo = () => { let n = 1; while (hasCat(n)) n++; return n; };
    const catLabel = k => `${String(k.number).padStart(2, "0")} ${k.name}`;
    // Until someone picks one, the category follows the number being typed.
    function catOptions() {
        const own = /^\d{4,5}$/.test(draft.code.trim()) ? R.divisionOf(draft.code.trim()) : 0, now = draft.cat === "+" ? "+" : draft.cat || own;
        return `${now !== "+" && !hasCat(now) ? `<option value="" selected>${own ? "Other" : "Goes by the number"}</option>` : ""}${cat.categories.map(k => `<option value="${k.number}" ${now === k.number ? "selected" : ""}>${esc(catLabel(k))}</option>`).join("")}${can("categories") ? `<option value="+" ${now === "+" ? "selected" : ""}>Add a new category</option>` : ""}`;
    }

    function renderCategories() {
        const size = new Map(R.groups(cat.codes, cat).map(g => [g.key, g.rows.length]));
        $("ccPanel").innerHTML = `
            <h2>Categories</h2>
            <p class="cc-soft">A new cost code goes in the category that matches its number, so 3002 goes in 03. You can move it on the cost code itself. Bids uses these names too.</p>
            <h3>Add a category</h3>
            <div class="cc-two">
                <label class="cc-field">Number<input type="text" id="ccFreshNo" inputmode="numeric" maxlength="2" value="${esc(fresh.no)}"></label>
                <label class="cc-field">Name<input type="text" id="ccFreshName" maxlength="60" value="${esc(fresh.name)}" placeholder="Special Construction"></label>
            </div>
            <p class="cc-msg" id="ccAddMsg" role="status"></p>
            <button type="button" class="auth-button auth-button--secondary cc-save" id="ccCatAdd">Add category</button>
            <h3>Your categories</h3>
            <div class="cc-cats">${cat.categories.map(k => `<div><b>${String(k.number).padStart(2, "0")}</b><input type="text" maxlength="60" data-cat-name="${k.number}" value="${esc(names[k.number])}" aria-label="Name of category ${k.number}"><button type="button" class="cc-link" data-cat-del="${k.number}">Delete<span class="cc-sr"> ${esc(k.name)}</span></button>${closing === k.number ? `
                <div class="cc-move"><label class="cc-field">Move its ${plural(size.get(k.number), "code")} to<select id="ccMoveTo"><option value="">Pick a category</option>${cat.categories.filter(x => x.number !== k.number).map(x => `<option value="${x.number}">${esc(catLabel(x))}</option>`).join("")}</select></label>
                <button type="button" class="auth-button auth-button--secondary" data-cat-go="${k.number}">Move and delete</button><button type="button" class="cc-link" data-cat-cancel>Cancel</button></div>` : ""}</div>`).join("")}</div>
            <p class="cc-msg" id="ccMsg" role="status"></p>
            <button type="button" class="auth-button cc-save" id="ccCatSave">Save names</button>`;
    }
    function openCategories(at) {
        draft = null; closing = 0; saved = ""; usedToken++;
        side = "cats"; names = freshNames(); fresh = { no: String(nextNo()), name: "" };
        renderPanel(); renderList();
        if (window.matchMedia("(max-width: 900px)").matches) toPanel();
        const el = at && $("ccPanel").querySelector(`[data-cat-name="${at}"]`);
        if (el) { el.focus(); el.select(); }
    }
    function renderTypes() {
        $("ccPanel").innerHTML = `
            <h2>Building types</h2>
            <p class="cc-soft">New projects pick one of these, and cost codes are linked to them. They're also the Asset Specialty tags on your vendors.</p>
            <h3>Add a building type</h3>
            <label class="cc-field">Name<input type="text" id="ccFreshName" maxlength="60" value="${esc(fresh.name)}" placeholder="Commercial"></label>
            <p class="cc-msg" id="ccAddMsg" role="status"></p>
            <button type="button" class="auth-button auth-button--secondary cc-save" id="ccTypeAdd">Add building type</button>
            <h3>Your building types</h3>
            <div class="cc-cats cc-cats--types">${cat.types.map(t => `<div><input type="text" maxlength="60" data-cat-name="${t.id}" value="${esc(names[t.id])}" aria-label="Name of building type ${esc(t.name)}"><button type="button" class="cc-link" data-type-del="${t.id}">Delete<span class="cc-sr"> ${esc(t.name)}</span></button></div>`).join("")}</div>
            <p class="cc-msg" id="ccMsg" role="status"></p>
            <button type="button" class="auth-button cc-save" id="ccCatSave">Save names</button>`;
    }
    function openTypes() {
        draft = null; saved = ""; usedToken++; closing = 0;
        side = "types"; names = freshNames(); fresh = { no: "", name: "" };
        renderPanel(); renderList();
        if (window.matchMedia("(max-width: 900px)").matches) toPanel();
    }
    function addType() {
        const name = fresh.name.trim(), el = $("ccAddMsg");
        if (!name) { el.textContent = "Enter a building type."; el.className = "cc-msg cc-bad"; return; }
        changeCategory([["building_type_save", { p_id: null, p_name: name }]], `Added ${name}. It gets the codes that are on every job. Link any others on each cost code.`, "ccAddMsg");
    }
    function deleteType(id) {
        const t = cat.types.find(x => x.id === id), n = cat.codes.filter(c => c.rule && (c.rule.building_types || []).includes(id)).length;
        const off = [t.vendors && plural(t.vendors, "vendor"), n && plural(n, "cost code")].filter(Boolean).join(" and ");
        if (confirm(`Delete ${t.name}? ${off ? `It comes off ${off} too. ` : ""}This can't be undone.`)) changeCategory([["building_type_delete", { p_id: id }]], `Deleted ${t.name}.`, "ccMsg");
    }

    // Runs one category change, then reloads and keeps any other names being typed.
    async function changeCategory(calls, ok, where) {
        const say = (t, bad) => { const el = $(where); if (el) { el.textContent = t; el.className = `cc-msg ${bad ? "cc-bad" : "cc-good"}`; } };
        $("ccPanel").querySelectorAll("button").forEach(b => { b.disabled = true; });
        say("Saving…");
        let error = null;
        for (const [fn, args] of calls) { ({ error } = await window.supabaseClient.rpc(fn, args)); if (error) break; }
        const typed = names;
        try { cat = await R.load(); } catch (err) { console.error("Cost codes:", err); error = error || err; }
        if (!names) return;
        if (!error) closing = 0;
        names = Object.fromEntries(items().map(k => [k.key, typed[k.key] ?? k.name]));
        if (!error && where === "ccAddMsg") fresh = { no: side === "cats" ? String(nextNo()) : "", name: "" };
        paintTypeFilter(); renderPanel(); renderList();
        say(error ? /schema cache/i.test(error.message) ? `This isn't set up yet. Run SQL FILES/${side === "types" ? "supabase-building-types" : "supabase-delete-cost-codes"}.sql in Supabase.` : error.message || "Couldn't save. Try again." : ok, !!error);
    }
    function paintTypeFilter() {
        const s = $("ccType"), now = s.value;
        s.querySelectorAll('option:not([value=""])').forEach(o => o.remove());
        s.insertAdjacentHTML("beforeend", cat.types.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join(""));
        s.value = cat.types.some(t => t.id === now) ? now : "";
    }
    function saveNames() {
        const changed = items().filter(k => names[k.key].trim() !== k.name), types = side === "types";
        if (!changed.length) { names = freshNames(); renderPanel(); return msg("Nothing to save."); }
        if (changed.some(k => !names[k.key].trim())) return msg(`Every ${types ? "building type" : "category"} needs a name.`, true);
        changed.forEach(k => { names[k.key] = names[k.key].trim(); });
        changeCategory(changed.map(k => types ? ["building_type_save", { p_id: k.key, p_name: names[k.key] }] : ["cost_code_category_save", { p_number: k.key, p_name: names[k.key], p_new: false }]), "Saved.", "ccMsg");
    }
    const badNew = (no, name) => !/^[1-9]\d?$/.test(no.trim()) ? "Pick a category number from 1 to 99." : hasCat(Number(no)) ? `Number ${Number(no)} is already ${R.categoryName(Number(no), cat)}. Pick another number.` : !name.trim() ? "Enter a category name." : "";
    function addCategory() {
        const bad = badNew(fresh.no, fresh.name);
        if (bad) { const el = $("ccAddMsg"); el.textContent = bad; el.className = "cc-msg cc-bad"; return; }
        changeCategory([["cost_code_category_save", { p_number: Number(fresh.no), p_name: fresh.name.trim(), p_new: true }]], `Added ${fresh.name.trim()}.`, "ccAddMsg");
    }

    function paintWhen() { const el = $("ccWhen"); if (el) { el.textContent = when(); el.className = R.linked(draftRule()) ? "" : "cc-bad"; } }
    function msg(text, bad) { const el = $("ccMsg"); if (el) { el.textContent = text; el.className = `cc-msg ${bad ? "cc-bad" : "cc-good"}`; } }

    async function paintUsed() {
        const token = ++usedToken, c = cat.codes.find(x => x.id === (draft && draft.id));
        if (!c) return;
        const { data, error } = await window.supabaseClient.rpc("cost_code_projects", { p_code: c.code });
        if (token !== usedToken || !$("ccUsed")) return;
        $("ccUsed").textContent = error ? "Couldn't check" : !data.length ? "None yet" : data.length > 3 ? `${data.slice(0, 3).map(p => p.project_name).join(", ")} and ${data.length - 3} more` : data.map(p => p.project_name).join(", ");
    }

    function pick(d) { setDraft(d); renderPanel(); renderList(); paintUsed(); if (window.matchMedia("(max-width: 900px)").matches) toPanel(); }
    // On a tablet only the middle of the page scrolls; on a phone the whole page does.
    function toPanel() {
        const main = document.querySelector(".cc-main"), p = $("ccPanel");
        if (main.scrollHeight > main.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(main).overflowY)) main.scrollTop += p.getBoundingClientRect().top - main.getBoundingClientRect().top - 12;
        else p.scrollIntoView({ block: "start" });
    }

    async function save() {
        const d = draft, code = d.code.trim(), name = d.name.trim();
        if (!/^\d{4,5}$/.test(code)) return msg("Enter a 4 or 5 digit number.", true);
        const old = cat.codes.find(c => c.id === d.id), twin = cat.codes.find(c => c.code === code && c.id !== d.id);
        if (twin && (!old || old.code !== code)) return msg(`${code} is already ${twin.name}. Pick another number.`, true);
        if (!name) return msg("Enter a name.", true);
        if (!d.misc && d.q && !d.a) return msg("Pick the answer that brings it in.", true);
        if (!d.misc && d.a === "+" && !d.na.trim()) return msg("Type the new answer.", true);
        if (d.cat === "+") { const bad = badNew(d.catNo, d.catName); if (bad) return msg(bad, true); }
        $("ccSave").disabled = true;
        msg("Saving…");
        const { data, error } = await window.supabaseClient.rpc(cat.categories ? "cost_code_save_with_category" : "cost_code_save", {
            ...(cat.categories ? { p_category: d.cat === "+" ? Number(d.catNo) : d.cat, p_new_category: d.cat === "+" ? d.catName.trim() : null } : {}),
            p_tag: d.id, p_code: code, p_name: name, p_all_types: d.all, p_types: d.types, p_question: d.q || null,
            p_answer: d.a && d.a !== "+" ? d.a : null, p_new_answer: d.a === "+" ? d.na.trim() : null, p_part: d.part, p_misc: d.misc,
        });
        if (error) { if ($("ccSave")) $("ccSave").disabled = false; return msg(error.message || "Couldn't save. Try again.", true); }
        await reload(data);
        const now = cat.codes.find(c => c.id === data);
        msg(now && R.linked(now.rule) ? "Saved. The next new project will use it." : "Saved, but it isn't linked, so it won't show up on a job.");
    }

    async function turnOff() {
        const next = !draft.off;
        if (!leaveOk()) return;
        $("ccOff").disabled = true;
        const { error } = await window.supabaseClient.rpc("cost_code_turn_off", { p_tag: draft.id, p_off: next });
        if (error) { $("ccOff").disabled = false; return msg(error.message || "Couldn't save. Try again.", true); }
        await reload(draft.id);
        msg(next ? "Turned off. New projects won't get it, and old projects keep it." : "Back on.");
    }

    async function deleteCode() {
        const c = cat.codes.find(x => x.id === draft.id);
        if (!c || !confirm(`Delete ${c.code} ${c.name}? ${c.vendors ? `It comes off ${plural(c.vendors, "vendor")} too. ` : ""}This can't be undone.`)) return;
        $("ccDelete").disabled = true;
        msg("Deleting…");
        const { error } = await window.supabaseClient.rpc("cost_code_delete", { p_tag: c.id });
        if (error) { if ($("ccDelete")) $("ccDelete").disabled = false; return msg(error.message || "Couldn't delete it. Try again.", true); }
        draft = null; saved = ""; usedToken++;
        cat = await R.load();
        renderPanel(); renderList();
        $("ccPanel").classList.remove("is-empty");
        $("ccPanel").insertAdjacentHTML("beforeend", `<p class="cc-msg cc-good" role="status">Deleted ${esc(c.code)} ${esc(c.name)}.</p>`);
    }

    async function reload(id) {
        cat = await R.load();
        const c = cat.codes.find(x => x.id === id);
        if (c) { open.add(R.categoryName(R.categoryNumber(c, cat), cat) ? R.categoryNumber(c, cat) : 0); pick(toDraft(c)); } else renderList();
    }

    function wire() {
        wirePop();
        $("ccFilters").addEventListener("click", e => { const b = e.target.closest("[data-filter]"); if (b) { filter = b.dataset.filter; renderList(); } });
        $("ccSearch").addEventListener("input", renderList);
        $("ccType").addEventListener("change", renderList);
        $("ccRows").addEventListener("click", e => {
            const v = e.target.closest("[data-div]"), b = e.target.closest("[data-edit]");
            if (v) { const d = Number(v.dataset.div); if (open.has(d)) open.delete(d); else open.add(d); renderList(); const n = $("ccRows").querySelector(`[data-div="${d}"]`); if (n) n.focus(); }
            const k = e.target.closest("[data-cat-edit]");
            if (k && leaveOk()) openCategories(Number(k.dataset.catEdit));
            if (b && leaveOk()) pick(toDraft(cat.codes.find(c => c.id === b.dataset.edit)));
        });
        $("ccAdd").addEventListener("click", () => { if (leaveOk()) { pick(blank()); $("ccCode").focus(); } });
        const p = $("ccPanel");
        p.addEventListener("input", e => {
            const t = e.target;
            if (t.dataset.catName) names[t.dataset.catName] = t.value;
            if (t.id === "ccFreshNo") fresh.no = t.value;
            if (t.id === "ccFreshName") fresh.name = t.value;
            if (t.id === "ccCatNo") draft.catNo = t.value;
            if (t.id === "ccCatName") draft.catName = t.value;
            if (t.id === "ccCode") { draft.code = t.value; if ($("ccCat") && !draft.cat) $("ccCat").innerHTML = catOptions(); }
            if (e.target.id === "ccName") draft.name = e.target.value;
            if (e.target.id === "ccNa") { draft.na = e.target.value; paintWhen(); }
        });
        p.addEventListener("change", e => {
            const t = e.target;
            if (t.dataset.type) {
                const now = new Set(draft.all ? cat.types.map(x => x.id) : draft.types);
                if (t.checked) now.add(t.dataset.type); else now.delete(t.dataset.type);
                draft.all = false; draft.types = [...now];
                $("ccAll").checked = false; paintWhen(); return;
            }
            if (t.id === "ccAll") { draft.all = t.checked; draft.types = []; p.querySelectorAll("[data-type]").forEach(x => { x.checked = t.checked; }); paintWhen(); return; }
            if (t.id === "ccPart") { draft.part = t.value; return; }
            if (t.id === "ccCat") {
                const n = Number(t.value), had = draft.cat === "+";
                draft.cat = t.value === "+" ? "+" : n && n !== R.divisionOf(draft.code.trim()) ? n : null;
                if (draft.cat === "+") { const own = R.divisionOf(draft.code.trim()); draft.catNo = String(own > 0 && own < 100 && !hasCat(own) ? own : nextNo()); draft.catName = ""; }
                if (had || draft.cat === "+") { renderPanel(); paintUsed(); $(draft.cat === "+" ? "ccCatName" : "ccCat").focus(); }
                return;
            }
            if (t.id === "ccQ") { draft.q = t.value; draft.a = ""; draft.na = ""; }
            else if (t.id === "ccA") draft.a = t.value;
            else if (t.id === "ccMisc") draft.misc = t.checked;
            else return;
            const id = t.id; renderPanel(); paintUsed(); if ($(id)) $(id).focus();
        });
        p.addEventListener("click", e => { if (e.target.id === "ccSave") save(); if (e.target.id === "ccOff") turnOff();
            if (e.target.id === "ccCatSave") saveNames();
            if (e.target.id === "ccCatAdd") addCategory();
            if (e.target.id === "ccDelete") deleteCode();
            if (e.target.id === "ccTypeAdd") addType();
            const kill = e.target.closest("[data-type-del]");
            if (kill) deleteType(kill.dataset.typeDel);
            const del = e.target.closest("[data-cat-del]"), go = e.target.closest("[data-cat-go]");
            if (del) {
                const n = Number(del.dataset.catDel);
                if (cat.codes.some(c => R.categoryNumber(c, cat) === n)) { closing = n; renderPanel(); $("ccMoveTo").focus(); }
                else if (confirm(`Delete ${R.categoryName(n, cat)}?`)) changeCategory([["cost_code_category_delete", { p_number: n, p_move_to: null }]], "Deleted.", "ccMsg");
            }
            if (e.target.closest("[data-cat-cancel]")) { const n = closing; closing = 0; renderPanel(); $("ccPanel").querySelector(`[data-cat-del="${n}"]`).focus(); }
            if (go) {
                const n = Number(go.dataset.catGo), to = Number($("ccMoveTo").value);
                if (!to) { $("ccMoveTo").focus(); return msg("Pick where its cost codes should go.", true); }
                changeCategory([["cost_code_category_delete", { p_number: n, p_move_to: to }]], `Deleted. Its cost codes are in ${R.categoryName(to, cat)} now.`, "ccMsg");
            }
        });
        $("ccTypes").addEventListener("click", () => { if (leaveOk()) openTypes(); });
        $("ccCats").addEventListener("click", () => { if (leaveOk()) openCategories(); });
        window.addEventListener("beforeunload", e => { if (dirty()) e.preventDefault(); });
    }

    async function start(tries) {
        if ((!window.supabaseClient || !window.Permissions || !window.currentSupabaseProfile) && tries < 40) return setTimeout(() => start(tries + 1), 150);
        await window.Permissions.initPermissions();
        if (!can("view")) return;
        $("ccAdd").hidden = !can("add");
        try { cat = await R.load(); }
        catch (err) {
            console.error("Cost codes:", err);
            $("ccLoading").textContent = R.missingTables(err) ? "The Cost Codes page isn't set up yet. Run SQL FILES/supabase-cost-codes-and-project-setup.sql in Supabase, then reload." : "Couldn't load the cost codes. Check your connection and reload.";
            $("ccLoading").classList.add("cc-bad");
            $("ccAdd").hidden = true;
            return;
        }
        paintTypeFilter();
        $("ccTypes").hidden = !canTypes();
        $("ccCats").hidden = !cat.categories || !can("categories");
        $("ccLoading").hidden = true; $("ccBody").hidden = false;
        wire(); renderPanel(); renderList();
    }
    start(0);
})();
