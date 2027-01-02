// SOV templates: one for each cost code. Says how its price splits into draws.
(function () {
    "use strict";
    const $ = id => document.getElementById(id), sb = () => window.supabaseClient;
    const esc = s => { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML.replace(/"/g, "&quot;"); };
    const XLSX_URL = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    let codes = [], tpl = new Map(), can = false, filter = "all", q = "", open = "", steps = [], saved = "", msg = "", ok = "", load = null;

    const pct = v => { const t = String(v ?? "").replace(/[%\s]/g, ""); return /^\d+(\.\d{1,4})?$/.test(t) ? Number(t) : NaN; };
    const sum = l => Math.round(l.reduce((s, x) => s + (pct(x.pct) || 0) * 10000, 0)) / 10000;
    const material = n => /\b(materials?|mtl)\b/i.test(n) && !/labor|turn/i.test(n);
    const dirty = () => JSON.stringify(steps) !== saved;
    const isRet = n => /^(retainage|retention)$/i.test(String(n).trim());

    function pick(code) {
        const t = tpl.get(code); open = code; msg = "";
        steps = (t || [{ name: "", pct: "" }, { name: "", pct: "" }]).map(x => ({ name: x.name, pct: String(x.pct) })); saved = JSON.stringify(steps);
    }

    function panel() {
        if (load) return loadPanel();
        const c = codes.find(x => x.code === open);
        if (!c) return `<aside class="cc-panel is-empty"><p class="cc-soft">Pick a cost code to see its draws.</p></aside>`;
        const total = sum(steps), copy = codes.filter(x => x.code !== open && tpl.has(x.code));
        return `<aside class="cc-panel"><h2>${esc(c.code)} ${esc(c.description)}</h2>
            <div class="dt-steps"><div class="dt-head"><span>Draw</span><span>Name</span><span>% of price</span><span></span></div>
            ${steps.map((s, i) => `<div><b>${i + 1}</b><input type="text" data-n="${i}" maxlength="80" value="${esc(s.name)}" aria-label="Name of draw ${i + 1}"${can ? "" : " disabled"}><input type="text" inputmode="decimal" data-p="${i}" value="${esc(s.pct)}" aria-label="Percent for draw ${i + 1}"${can ? "" : " disabled"}>${can && steps.length > 1 ? `<button type="button" class="dt-x" data-dt="off" data-i="${i}" title="Remove this draw" aria-label="Remove draw ${i + 1}">✕</button>` : "<span></span>"}</div>`).join("")}</div>
            <p class="dt-sum"><span>Adds up to</span><b id="dtSum" class="${total === 100 ? "cc-good" : "cc-bad"}">${total}%</b></p>
            <p class="cc-soft">${material(c.description) ? "This is material only, so nothing is held for retainage." : "Retainage is added as the last draw. Its percent comes from the job."}</p>
            ${can ? `<div class="cc-actions"><button type="button" class="auth-button auth-button--secondary" data-dt="add">Add a draw</button><button type="button" class="auth-button" data-dt="save">Save</button></div>
            ${copy.length ? `<label class="cc-field">Copy the draws from another code<select id="dtCopy"><option value="">Pick one</option>${copy.map(x => `<option value="${esc(x.code)}">${esc(x.code)} ${esc(x.description)}</option>`).join("")}</select></label>` : ""}
            ${tpl.has(open) ? `<button type="button" class="cc-link cc-bad" data-dt="clear">Delete this template</button>` : ""}` : ""}
            <p class="cc-msg ${ok ? "cc-good" : "cc-bad"}" role="status" id="dtMsg">${esc(ok || msg)}</p></aside>`;
    }

    function loadPanel() {
        const good = load.good.length;
        return `<aside class="cc-panel"><h2>${esc(load.name)}</h2><p class="cc-soft">${good ? `${good} cost code${good === 1 ? "" : "s"} ready to save.` : "Nothing in it can be saved."}${good ? " Their old draws get replaced. Codes that aren't in the file stay the same." : ""}</p>
            ${load.bad.length ? `<div class="cc-facts"><h3>${load.bad.length} need a fix</h3>${load.bad.slice(0, 40).map(b => `<p><b style="text-align:left">${esc(b.code)}</b><span class="cc-bad">${esc(b.why)}</span></p>`).join("")}</div>` : ""}
            <div class="cc-actions">${good ? `<button type="button" class="auth-button" data-dt="load-go">Save ${good}</button>` : ""}<button type="button" class="auth-button auth-button--secondary" data-dt="load-no">Cancel</button></div><p class="cc-msg cc-bad" role="status">${esc(msg)}</p></aside>`;
    }

    function draw() {
        const ready = codes.filter(c => tpl.has(c.code)).length, t = q.trim().toLowerCase();
        const list = codes.filter(c => (filter === "all" || (filter === "ready") === tpl.has(c.code)) && (!t || `${c.code} ${c.description} ${c.division_name}`.toLowerCase().includes(t)));
        let last = "";
        $("dtBody").innerHTML = `<div class="cc-layout"><section class="cc-list"><div class="cc-pills" role="group" aria-label="Show">${[["all", "All", codes.length], ["ready", "Ready", ready], ["need", "Still needs a template", codes.length - ready]].map(([k, n, c]) => `<button type="button" class="cc-pill" data-dt="filter" data-id="${k}" aria-pressed="${filter === k}">${n} ${c}</button>`).join("")}</div>
            <input type="search" id="dtFind" value="${esc(q)}" placeholder="Search cost codes" aria-label="Search cost codes">
            <table class="pm-table dt-table"><thead><tr><th scope="col">Cost code</th><th scope="col">Draws</th></tr></thead><tbody>
            ${list.map(c => { const d = c.division_code === last ? "" : `<tr class="cc-div"><th colspan="2" scope="rowgroup">${esc(c.division_code)} ${esc(c.division_name)}</th></tr>`, s = tpl.get(c.code); last = c.division_code; return `${d}<tr class="${open === c.code && !load ? "is-on" : ""}"><th scope="row"><button type="button" class="cc-link" data-dt="open" data-id="${esc(c.code)}">${esc(c.code)} ${esc(c.description)}</button></th><td class="${s ? "pm-soft" : "pm-ours"}">${s ? `${s.length}${material(c.description) ? "" : " + retainage"}: ${esc(s.map(x => x.name).join(", "))}` : "Needs a template"}</td></tr>`; }).join("") || `<tr><td colspan="2" class="pm-soft">Nothing matches.</td></tr>`}</tbody></table></section>${panel()}</div>`;
        ok = "";
    }

    function check(list) {
        if (!list.length) return "Add at least one draw.";
        if (list.some(s => !s.name.trim())) return "Every draw needs a name.";
        if (list.some(s => isRet(s.name))) return "Take Retainage off. It's added for you.";
        if (list.some(s => !(pct(s.pct) > 0))) return "Every draw needs a percent, like 30.";
        if (sum(list) !== 100) return `They add up to ${sum(list)}%. They need to add up to 100%.`;
        return "";
    }
    async function save(list) { const { error } = await sb().rpc("draw_templates_save", { p_list: list }); if (error) throw error; list.forEach(t => (t.steps.length ? tpl.set(t.code, t.steps) : tpl.delete(t.code))); }
    async function busy(b, fn) { const t = b.textContent; b.disabled = true; b.textContent = "Saving"; try { await fn(); } catch (e) { msg = e.message || "That didn't save. Try again."; draw(); } finally { if (b.isConnected) { b.disabled = false; b.textContent = t; } } }

    async function click(b) {
        const a = b.dataset.dt; ok = "";
        if (a === "filter") { filter = b.dataset.id; draw(); }
        else if (a === "open") { if (dirty() && !confirm("You have changes that aren't saved. Leave them?")) return; load = null; pick(b.dataset.id); draw(); if (window.innerWidth <= 900) { const y = document.querySelector(".cc-panel").getBoundingClientRect().top; window.scrollBy(0, y - 100); } }
        else if (a === "add") { steps.push({ name: "", pct: "" }); draw(); const n = document.querySelectorAll("[data-n]"); n[n.length - 1].focus(); }
        else if (a === "off") { steps.splice(Number(b.dataset.i), 1); draw(); }
        else if (a === "save") { msg = check(steps); if (msg) { draw(); return; } await busy(b, async () => { const list = steps.map(s => ({ name: s.name.trim(), pct: pct(s.pct) })); await save([{ code: open, steps: list }]); pick(open); ok = "Saved."; draw(); }); }
        else if (a === "clear") { if (!confirm("Delete this template? New schedules of values for this code will need a new one.")) return; await busy(b, async () => { await save([{ code: open, steps: [] }]); pick(open); ok = "Deleted."; draw(); }); }
        else if (a === "load-no") { load = null; msg = ""; draw(); }
        else if (a === "load-go") await busy(b, async () => { const n = load.good.length; await save(load.good); load = null; if (open) pick(open); ok = `Saved ${n}.`; draw(); if (!open && window.showToast) window.showToast(`Saved ${n} SOV template${n === 1 ? "" : "s"}.`, { type: "success" }); });
    }

    const xlsx = () => window.XLSX ? Promise.resolve(window.XLSX) : new Promise((y, n) => { const s = document.createElement("script"); s.src = XLSX_URL; s.onload = () => y(window.XLSX); s.onerror = () => n(new Error("The spreadsheet tool didn't load. Check your internet and try again.")); document.head.append(s); });
    // One row for each draw: Cost code, Name, Draw, Percent.
    async function blank() {
        const X = await xlsx(), rows = [["Cost code", "Cost code name", "Draw name", "Percent"]];
        codes.forEach(c => (tpl.get(c.code) || [{ name: "", pct: "" }, { name: "", pct: "" }, { name: "", pct: "" }]).forEach(s => rows.push([c.code, c.description, s.name, s.pct === "" ? "" : Number(s.pct)])));
        const ws = X.utils.aoa_to_sheet(rows); ws["!cols"] = [{ wch: 11 }, { wch: 38 }, { wch: 30 }, { wch: 9 }];
        const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "Draws"); X.writeFile(wb, "Leeward SOV templates.xlsx");
    }
    function read(rows) {
        const head = rows.findIndex(r => r.some(c => /cost\s*code|^code$/i.test(String(c)))), H = (rows[head] || []).map(c => String(c).trim().toLowerCase());
        const at = re => H.findIndex(h => re.test(h)), iC = at(/^(cost\s*)?code$/), iN = at(/^draw( name)?$|^description$/), iP = at(/percent|%/);
        if (head < 0 || iC < 0 || iN < 0 || iP < 0) throw new Error("It needs these columns: Cost code, Draw name, Percent. Download the spreadsheet to start from.");
        const m = new Map();
        rows.slice(head + 1).forEach(r => { const code = String(r[iC] ?? "").trim(), name = String(r[iN] ?? "").trim(), p = r[iP]; if (!code || (!name && (p === "" || p == null)) || isRet(name)) return; if (!m.has(code)) m.set(code, []); m.get(code).push({ name, pct: p }); });
        const good = [], bad = [];
        m.forEach((list, code) => {
            // Excel keeps 30% as 0.3.
            if (list.every(s => typeof s.pct === "number" && s.pct <= 1) && Math.abs(list.reduce((t, s) => t + s.pct, 0) - 1) < 0.0001) list = list.map(s => ({ ...s, pct: Math.round(s.pct * 1e6) / 1e4 }));
            const why = !codes.some(c => c.code === code) ? "Not one of our cost codes" : check(list.map(s => ({ name: s.name, pct: String(s.pct) })));
            if (why) bad.push({ code, why }); else good.push({ code, steps: list.map(s => ({ name: s.name, pct: pct(s.pct) })) });
        });
        return { good, bad };
    }
    async function file(f) {
        try { const X = await xlsx(), wb = X.read(await f.arrayBuffer()), ws = wb.Sheets[wb.SheetNames[0]]; load = { name: f.name, ...read(X.utils.sheet_to_json(ws, { header: 1, defval: "" })) }; msg = ""; }
        catch (e) { load = { name: f.name, good: [], bad: [] }; msg = e.message || "That file couldn't be read."; }
        draw();
    }

    function wire() {
        const el = $("dtBody");
        el.addEventListener("click", e => { const b = e.target.closest("[data-dt]"); if (b && !b.disabled) click(b); });
        el.addEventListener("input", e => {
            const d = e.target.dataset;
            if (e.target.id === "dtFind") { q = e.target.value; const p = e.target.selectionStart; draw(); const n = $("dtFind"); n.focus(); n.setSelectionRange(p, p); return; }
            if (d.n !== undefined) steps[d.n].name = e.target.value; if (d.p !== undefined) steps[d.p].pct = e.target.value;
            const t = sum(steps); $("dtSum").textContent = `${t}%`; $("dtSum").className = t === 100 ? "cc-good" : "cc-bad"; $("dtMsg").textContent = ""; msg = "";
        });
        el.addEventListener("change", e => { if (e.target.id === "dtCopy" && e.target.value) { steps = tpl.get(e.target.value).map(s => ({ name: s.name, pct: String(s.pct) })); draw(); } });
        $("dtBlank").addEventListener("click", () => blank().catch(e => { msg = e.message; draw(); }));
        $("dtFile").addEventListener("change", e => { if (e.target.files[0]) file(e.target.files[0]); e.target.value = ""; });
        window.addEventListener("beforeunload", e => { if (dirty()) e.preventDefault(); });
    }

    async function start(n) {
        if ((!window.supabaseClient || !window.Permissions || !window.currentSupabaseProfile) && n < 40) return setTimeout(() => start(n + 1), 150);
        await window.Permissions.initPermissions();
        can = window.Permissions.hasPermission("po.templates");
        if (!can && !window.Permissions.hasPermission("po.view") && !window.Permissions.hasPermission("po.manage")) { $("dtLoading").hidden = true; $("restrictedView").style.display = ""; return; }
        const [c, t] = await Promise.all([sb().from("bid_cost_codes").select("*").eq("active", true).order("sort_order").order("code"), sb().from("draw_templates").select("cost_code, steps")]);
        if (c.error || t.error) { $("dtLoading").textContent = t.error ? "SOV templates aren't set up yet. Run supabase-pos-and-payments.sql in Supabase, then reload." : "The cost codes didn't load. Reload the page."; $("dtLoading").classList.add("cc-bad"); return; }
        codes = c.data; tpl = new Map(t.data.map(x => [x.cost_code, x.steps]));
        const want = new URLSearchParams(location.search).get("code"); if (want && codes.some(x => x.code === want)) pick(want);
        $("dtLoading").hidden = true; $("dtBody").hidden = false; $("dtTop").hidden = !can; wire(); draw();
    }
    start(0);
})();
