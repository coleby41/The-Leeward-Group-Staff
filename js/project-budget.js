// The Budget tab: Summary with charts people can rearrange, one tab per part of the project,
// the contingency log, and adding a cost code once the job is underway.
(function () {
    "use strict";

    const sb = () => window.supabaseClient;
    const esc = s => { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML.replace(/"/g, "&quot;"); };
    const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
    const sum = (a, f) => r2(a.reduce((s, x) => s + f(x), 0));
    // Cents only show when there are some.
    const usd = n => { const v = r2(n), c = v % 1 !== 0; return (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: c ? 2 : 0, maximumFractionDigits: 2 }); };
    const usd2 = n => (r2(n) < 0 ? "-$" : "$") + Math.abs(r2(n)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const num = v => { const t = String(v ?? "").replace(/[$,\s]/g, ""); return t === "" || !/^-?\d*\.?\d{0,2}$/.test(t) ? null : Number(t); };
    const COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#7b5cc9"], GRAY = "#93a1ae", OTHERS = "#566878";
    const KINDS = { building: 0, site_work: 1, hardscape: 2, amenities: 3, general: 4 };
    const STANDARD = [{ id: "parts", as: "pie" }, { id: "trade", as: "bar" }];
    const CHARTS = ["parts", "trade", "bldg", "vendor", "firm", "cont", "vpo", "paid"];
    const TITLES = { parts: "Where the money is going", trade: "Biggest cost codes", bldg: "Cost of one building", vendor: "Total by vendor", firm: "How firm the numbers are", cont: "Contingency", vpo: "VPOs by trade", paid: "Budget, paid and left" };

    let ctx = null, root = null, x = null, views = [], active = "std", tab = "sum", mode = "", draft = null, form = null, msg = "", hot = null, from = null, wired = false;

    const noTable = e => /does not exist|schema cache|PGRST20/i.test(String(e && (e.message || e.code)));
    async function rows(q) { const { data, error } = await q; if (error) throw error; return data || []; }

    async function loadExtra() {
        const pid = ctx.project.id, out = { ready: true, areas: [], log: [], codes: [], names: new Map() };
        const parts = await sb().rpc("budget_parts", { p_project: pid });
        out.areas = (parts.error ? await rows(sb().from("bid_areas").select("*").eq("project_id", pid)) : parts.data || []).sort((a, b) => KINDS[a.kind] - KINDS[b.kind] || a.sort_order - b.sort_order);
        out.codes = await rows(sb().from("bid_cost_codes").select("*").order("sort_order"));
        out.names = new Map(out.codes.map(c => [c.code, c.description]));
        const bank = await sb().rpc("bank_retainage", { p_project: pid });
        out.bank = bank.error ? undefined : bank.data;
        try {
            out.log = await rows(sb().from("contingency_log").select("*").eq("project_id", pid).order("seq"));
            views = await rows(sb().from("budget_views").select("id, owner_id, owner_name, name, shared, layout").order("name"));
        } catch (e) { if (!noTable(e)) throw e; out.ready = false; views = []; }
        return out;
    }

    // Everything the screen shows, worked out from the saved budget lines.
    function figures() {
        const lines = ctx.state.lines, areas = x.areas.filter(a => lines.some(l => l.bid_area_id === a.id));
        const hard = lines.filter(l => l.costType === "hard" || l.bid_area_id || l.is_contingency);
        const cont = lines.find(l => l.is_contingency) || null;
        const bid = hard.filter(l => l.bid_area_id && !l.is_contingency), other = hard.filter(l => !l.bid_area_id && !l.is_contingency);
        const total = sum(hard, l => l.total_budget), accepted = sum(bid.filter(l => l.price_from === "bid"), l => l.total_budget);
        const contingency = cont ? cont.total_budget : 0;
        return { areas, hard, cont, bid, other, total, accepted, contingency, ours: r2(total - accepted - contingency), soft: r2(sum(lines, l => l.total_budget) - total) };
    }

    const nameOf = code => x.names.get(code) || code;
    const partName = a => a.name;
    function group(list, key, label) {
        const m = new Map();
        list.forEach(l => { const k = key(l); if (k == null) return; if (!m.has(k)) m.set(k, { name: label(k, l), v: 0 }); m.get(k).v = r2(m.get(k).v + l.total_budget); });
        return [...m.values()].filter(d => d.v > 0).sort((a, b) => b.v - a.v);
    }

    // Each chart is a list of { name, v, color, tab }.
    function chart(id) {
        const f = figures(), L = f.bid;
        if (id === "parts") {
            let d = f.areas.map(a => ({ name: partName(a), v: sum(L.filter(l => l.bid_area_id === a.id), l => l.total_budget), tab: a.id }));
            group(f.other, l => l.groupId, (k, l) => l.groupName).forEach(g => d.push({ ...g, tab: "all" }));
            d = d.filter(p => p.v > 0);
            if (d.length > 6) { const big = d.slice().sort((a, b) => b.v - a.v).slice(0, 5), rest = d.filter(p => !big.includes(p)); d = d.filter(p => big.includes(p)).concat({ name: "All others", v: sum(rest, p => p.v), color: OTHERS }); }
            d.forEach((p, i) => { p.color = p.color || COLORS[i]; });
            if (f.contingency > 0) d.push({ name: "Contingency", v: f.contingency, color: GRAY, tab: "cont" });
            return { d };
        }
        if (id === "trade") return { d: group(L, l => l.bid_cost_code === "MISC" ? null : l.bid_cost_code, k => nameOf(k)).slice(0, 10), part: true, e: "No cost codes in the budget yet." };
        if (id === "bldg") return { noPie: true, e: "This project has no buildings set up.", d: f.areas.filter(a => a.kind === "building").map(a => ({ name: partName(a), v: r2(sum(L.filter(l => l.bid_area_id === a.id), l => l.total_budget) / Math.max(1, a.building_count)) })) };
        if (id === "vendor") return { d: group(L.filter(l => l.price_from === "bid"), l => l.vendor_name || null, k => k), part: true, e: "No accepted bids yet. This fills in as you accept them." };
        if (id === "firm") return { d: [{ name: "Accepted bids", v: f.accepted, color: COLORS[0] }, { name: "Our numbers", v: f.ours, color: COLORS[1] }, { name: "Contingency", v: f.contingency, color: GRAY }].filter(p => p.v > 0) };
        if (id === "cont") {
            if (!f.cont) return { d: [], e: "No contingency set yet." };
            const moved = x.log.filter(l => !["start", "adjust"].includes(l.kind) && Number(l.amount));
            if (!moved.length) return { d: [], e: `${usd(f.contingency)} left. Nothing has used it yet.` };
            const used = (k, n) => ({ name: n, v: -sum(moved.filter(l => l.kind === k), l => Number(l.amount)) });
            return { noPie: true, d: [{ name: "Left now", v: f.contingency, color: GRAY }, used("code", "New cost codes"), used("vpo", "VPOs"), (b => ({ name: b.v > 0 ? "Bids over our number" : "Saved on bids", v: Math.abs(b.v), color: b.v > 0 ? null : COLORS[2] }))(used("bid", ""))].filter(p => p.v > 0) };
        }
        if (id === "vpo") {
            const m = new Map(); x.log.filter(l => l.kind === "vpo").forEach(l => m.set(l.cost_code, r2((m.get(l.cost_code) || 0) - Number(l.amount))));
            return { d: [...m].map(([k, v]) => ({ name: nameOf(k), v })).filter(p => p.v > 0).sort((a, b) => b.v - a.v), part: true, e: "No VPOs yet. This fills in as they are signed." };
        }
        const paid = sum((ctx.state.invoices || []).filter(i => i.paid), i => Number(i.total_due) || 0);
        return { noPie: true, e: "Nothing paid yet. This fills in once vendors are paid.", d: paid ? [{ name: "Budget", v: f.total }, { name: "Paid", v: paid, color: COLORS[2] }, { name: "Left", v: Math.max(0, r2(f.total - paid)), color: GRAY }] : [] };
    }

    function pct(v, all) { const p = all ? v / all * 100 : 0; return (p > 0 && p < 0.1 ? "<0.1" : p.toFixed(1)) + "%"; }

    function pie(d, title) {
        const all = sum(d, p => p.v); let ang = -Math.PI / 2;
        const at = r => `${(Math.cos(r) * 134).toFixed(2)} ${(Math.sin(r) * 134).toFixed(2)}`;
        const tabs = d.some(p => p.tab);
        const slices = d.map((p, i) => {
            const t = p.v / all * Math.PI * 2, e = ang + t;
            const path = d.length === 1 ? "M 0 -134 A 134 134 0 1 1 -0.01 -134 Z" : `M 0 0 L ${at(ang)} A 134 134 0 ${t > Math.PI ? 1 : 0} 1 ${at(e)} Z`;
            ang = e;
            return `<path d="${path}" fill="${p.color}" data-slice="${i}"${p.tab ? ` data-pb="tab" data-id="${p.tab}"` : ""}><title>${esc(p.name)}, ${pct(p.v, all)}, ${usd(p.v)}</title></path>`;
        }).join("");
        const key = d.map((p, i) => { const inside = `<i style="background:${p.color}"></i><b>${esc(p.name)}</b><span>${pct(p.v, all)}<small>${usd(p.v)}</small></span>`; return p.tab ? `<button type="button" data-slice="${i}" data-pb="tab" data-id="${p.tab}">${inside}</button>` : `<div data-slice="${i}">${inside}</div>`; }).join("");
        return `<div class="pm-pie${tabs ? " has-tab" : ""}"><svg viewBox="-140 -140 280 280" role="img" aria-label="${esc(title + ": " + d.map(p => p.name + " " + pct(p.v, all)).join(", "))}">${slices}</svg><div class="pm-key">${key}</div></div>`;
    }

    function card(w, i, n) {
        const c = chart(w.id), ed = !!draft, title = TITLES[w.id];
        let as = c.noPie && w.as === "pie" ? "bar" : w.as, d = c.d, body;
        if (!d.length) body = `<p class="pm-empty">${esc(c.e || "Nothing here yet.")}</p>`;
        else if (as === "pie") {
            if (d.length > 6 || d.some(p => !p.color)) {
                if (d.length > 6) { const rest = d.slice(5); d = d.slice(0, 5).concat({ name: "All others", v: sum(rest, p => p.v), color: GRAY }); }
                d = d.map((p, k) => ({ ...p, color: p.color || (k < 5 ? COLORS[k] : GRAY) }));
            }
            body = pie(d, title);
        } else if (as === "bar") { const mx = Math.max(...d.map(p => p.v)); body = `<div class="pm-bars">${d.map(p => `<div><span>${esc(p.name)}</span><div><i style="width:${(p.v / mx * 100).toFixed(1)}%${p.color && !c.part && w.id !== "bldg" ? `;background:${p.color}` : ""}" title="${esc(p.name)}, ${usd(p.v)}"></i></div><b>${usd(p.v)}</b></div>`).join("")}</div>`; }
        else body = `<table class="pm-table pm-keep"><tbody>${d.map(p => `<tr><th scope="row">${esc(p.name)}</th><td class="n">${usd(p.v)}</td></tr>`).join("")}</tbody></table>`;
        const tool = (act, name, on, val) => `<button type="button" class="pm-tool" data-pb="${act}" data-i="${i}" data-v="${val || ""}"${on === null ? "" : ` aria-pressed="${on}"`} aria-label="${name}, ${esc(title)}">${name}</button>`;
        return `<section class="pm-card${w.wide ? " is-wide" : ""}" data-card="${i}"${ed ? ` draggable="true"` : ""}>
            <header><h3>${esc(title)}</h3>${ed ? `<button type="button" class="pm-tool pm-tool--off" data-pb="w-off" data-i="${i}" aria-label="Remove, ${esc(title)}">Remove</button>` : ""}</header>
            ${ed ? `<div class="pm-tools">${c.d.length ? (c.noPie ? "" : tool("w-as", "Pie", as === "pie", "pie")) + tool("w-as", "Bar", as === "bar", "bar") + tool("w-as", "Table", as === "table", "table") : ""}${tool("w-wide", w.wide ? "Smaller" : "Wider", null)}${i ? tool("w-move", "Move up", null, "-1") : ""}${i < n - 1 ? tool("w-move", "Move down", null, "1") : ""}</div>` : ""}
            ${body}</section>`;
    }

    const clean = l => (Array.isArray(l) ? l : []).filter(w => w && CHARTS.includes(w.id)).map(w => ({ id: w.id, as: ["pie", "bar", "table"].includes(w.as) ? w.as : "bar", wide: !!w.wide }));
    const view = () => views.find(v => v.id === active);
    const layout = () => draft || (view() ? clean(view().layout) : STANDARD);
    const mine = v => v && v.owner_id === ctx.userId;
    const keep = (k, v) => { try { v === undefined ? 0 : localStorage.setItem("budget." + k, v); return localStorage.getItem("budget." + k); } catch { return null; } };

    function summary() {
        const f = figures(), can = ctx.can.manage_budget, list = layout(), have = new Set(list.map(w => w.id)), v = view();
        const stat = (n, a, s) => `<div><span>${n}</span><strong>${a}</strong>${s}</div>`, small = t => `<span>${t}</span>`;
        const share = n => small(f.total ? `${pct(n, f.total)} of the total` : "");
        return `
            <div class="pm-stats">
                ${stat("Total hard cost", usd(f.total), small(f.soft ? `${usd(f.soft)} more in other costs` : f.cont ? "Contingency included" : "No contingency yet"))}
                ${stat("Accepted bids", usd(f.accepted), share(f.accepted))}
                ${stat("Our numbers", usd(f.ours), share(f.ours))}
                ${stat("Contingency", f.cont ? usd(f.contingency) : "Not set", f.cont ? `<button type="button" class="cc-link" data-pb="tab" data-id="cont">See every dollar in and out</button>` : can && x.ready ? `<button type="button" class="cc-link" data-pb="cont-open">Set the contingency</button>` : "")}
            </div>
            ${f.cont && f.contingency < 0 ? `<p class="pm-warn">Contingency is ${usd(-f.contingency)} short. Bids or changes used more than was set aside.</p>` : ""}
            <div class="pm-top"><div role="group" aria-label="Views"><strong>View</strong>
                <button type="button" class="ps-chip" data-pb="view" data-id="std" aria-pressed="${!v}">Leeward standard</button>
                ${views.map(w => `<button type="button" class="ps-chip" data-pb="view" data-id="${w.id}" aria-pressed="${v === w}">${esc(w.name)}${w.shared ? mine(w) ? " (shared)" : ` (from ${esc((w.owner_name || "staff").split(" ")[0])})` : ""}</button>`).join("")}</div>
                ${!x.ready ? "" : draft ? `<div><button type="button" class="auth-button auth-button--secondary" data-pb="edit-off">Cancel</button>${mine(v) ? `<button type="button" class="auth-button" data-pb="view-save">Save</button>` : ""}</div>` : `<button type="button" class="auth-button auth-button--secondary" data-pb="edit">Customize</button>`}
            </div>
            <p class="pm-msg${/^Saved|^Deleted/.test(msg) ? " is-ok" : ""}" role="status">${esc(msg)}</p>
            ${draft && !mine(v) ? `<p class="pm-soft">${v ? "This view belongs to someone else." : "The Leeward standard is locked."} Save your changes as a new view.</p>` : ""}
            <div class="pm-build${draft ? " is-edit" : ""}">
                <div class="pm-cards"><div>${list.length ? list.map((w, i) => card(w, i, list.length)).join("") : `<p class="pm-empty">No charts on this view. Add one from the list.</p>`}</div></div>
                ${draft ? `<div class="pm-side">
                    <section><h3>Add a chart</h3>${CHARTS.filter(c => !have.has(c)).map(c => `<button type="button" class="pm-add" data-pb="w-add" data-v="${c}"><span>${TITLES[c]}</span><b>Add</b></button>`).join("") || `<p class="pm-soft">Every chart is already on this view.</p>`}</section>
                    <section class="pm-box"><h3>Save as a new view</h3>
                        <label class="cc-field">Name<input type="text" id="pbName" maxlength="30" placeholder="e.g. Bank meeting"></label>
                        <label class="pm-radio"><input type="checkbox" id="pbShare">Let other staff use this view</label>
                        <button type="button" class="auth-button" data-pb="view-new">Save new view</button><p class="pm-msg" id="pbErr" role="alert"></p></section>
                    <button type="button" class="auth-button auth-button--secondary" data-pb="view-reset">Reset to Leeward standard</button>
                    ${mine(v) ? `<button type="button" class="cc-link cc-bad" data-pb="view-del">Delete this view</button>` : ""}
                </div>` : ""}
            </div>`;
    }

    function part(a) {
        const f = figures(), lines = f.bid.filter(l => l.bid_area_id === a.id), total = sum(lines, l => l.total_budget), building = a.kind === "building", n = building ? a.building_count : 1;
        const order = new Map(x.codes.map((c, i) => [c.code, i])), codes = [...new Set(lines.map(l => l.bid_cost_code))].sort((p, q) => (p === "MISC") - (q === "MISC") || order.get(p) - order.get(q));
        const where = building ? `${a.building_numbers ? `Building${n === 1 ? "" : "s"} ${esc(a.building_numbers)}` : `${n} building${n === 1 ? "" : "s"}`}` : a.kind === "general" ? "Costs for the whole job" : "Whole site";
        const body = codes.map(c => {
            const ls = lines.filter(l => l.bid_cost_code === c), t = sum(ls, l => l.total_budget), same = ls.every(l => l.total_budget === ls[0].total_budget), misc = c === "MISC", won = ls.find(l => l.price_from === "bid");
            return `<tr><th scope="row">${misc ? "Miscellaneous" : `${esc(c)} ${esc(nameOf(c))}`}</th><td class="${misc ? "pm-soft" : won ? "" : "pm-ours"}">${misc ? "Added automatically" : won ? `Accepted bid${won.vendor_name ? ", " + esc(won.vendor_name) : ""}` : "Our number"}</td>
                ${building ? `<td class="n pm-soft" data-l="One building">${misc ? "" : same ? `${usd(ls[0].total_budget)} × ${ls.length}` : "Not the same for each"}</td>` : ""}<td class="n"><b>${usd(t)}</b></td></tr>`;
        }).join("");
        return `<div class="pm-top"><div style="display:block"><h2>${esc(a.name)}</h2><p class="pm-soft">${where}</p></div><div style="display:block;text-align:right"><strong style="font-size:26px">${usd(total)}</strong><p class="pm-soft">${pct(total, f.total)} of the total</p></div></div>
            <table class="pm-table"><thead><tr><th scope="col">Cost code</th><th scope="col">Where the number came from</th>${building ? `<th scope="col" class="n">One building × ${n}</th>` : ""}<th scope="col" class="n">Budget</th></tr></thead><tbody>${body}</tbody>
            <tfoot><tr><th scope="row">Total</th><td></td>${building ? "<td></td>" : ""}<td class="n">${usd(total)}</td></tr></tfoot></table>`;
    }

    function contingency() {
        const f = figures(); let bal = 0;
        return `<div class="pm-top"><div style="display:block"><h2>Contingency log</h2><p class="pm-soft">Every dollar in or out has a reason.</p></div>${ctx.can.manage_budget ? `<button type="button" class="auth-button auth-button--secondary" data-pb="cont-open">Change the amount</button>` : ""}</div>
            <table class="pm-table"><thead><tr><th scope="col">What happened</th><th scope="col" class="n">Money out</th><th scope="col" class="n">Money in</th><th scope="col" class="n">Balance</th></tr></thead><tbody>
            ${x.log.map(l => { const a = Number(l.amount); bal = r2(bal + a); return `<tr><th scope="row">${esc(l.what)}<br><span class="pm-soft" style="font-weight:400">${esc(l.by_name || "")}, ${new Date(l.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span></th><td class="n" ${a < 0 ? `data-l="Out"` : ""}>${a < 0 ? usd2(-a) : ""}</td><td class="n" ${a > 0 && l.kind !== "start" ? `data-l="In"` : ""}>${a > 0 && l.kind !== "start" ? usd2(a) : ""}</td><td class="n" data-l="Balance"><b>${usd2(bal)}</b></td></tr>`; }).join("")}
            </tbody><tfoot><tr><th scope="row">Left in contingency</th><td></td><td></td><td class="n">${usd2(f.contingency)}</td></tr></tfoot></table>
            <p class="pm-soft">Total hard cost is ${usd2(f.total)}. Moving money between contingency and a cost code never changes it.</p>`;
    }

    function addForm() {
        const f = figures(), area = x.areas.find(a => a.id === form.area), code = x.codes.find(c => c.code === form.code), each = num(form.each), many = area && area.kind === "building" ? Math.max(1, area.building_count) : 1, total = r2((each || 0) * many);
        const owner = form.money === "owner", after = r2(f.contingency - (owner ? 0 : total)), vend = code && form.counts ? form.counts.get(code.vendor_tag_id) || 0 : null;
        const groups = new Map(); x.codes.filter(c => c.active !== false).forEach(c => { const g = `${c.division_code} ${c.division_name}`; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c); });
        const radio = (n, v, t) => `<label class="pm-radio"><input type="radio" name="pb_${n}" data-pf="${n}" value="${v}"${form[n] === v ? " checked" : ""}><span>${t}</span></label>`;
        const row = (n, b, a) => `<tr><th scope="row">${n}</th><td class="n">${b}</td><td class="n"><b>${a}</b></td></tr>`;
        return `<div><button type="button" class="cc-link" data-pb="back">Back to the budget</button><h2>Add a cost code</h2><p class="pm-soft">The project is already underway and something new came up.</p></div>
            <div class="pm-form"><div>
                <label class="cc-field">Cost code<select data-pf="code"><option value="">Pick one</option>${[...groups].map(([g, cs]) => `<optgroup label="${esc(g)}">${cs.map(c => `<option value="${esc(c.code)}"${c.code === form.code ? " selected" : ""}>${esc(c.code)} ${esc(c.description)}</option>`).join("")}</optgroup>`).join("")}</select></label>
                <label class="cc-field">Which part of the project<select data-pf="area"><option value="">Pick one</option>${x.areas.filter(a => a.enabled !== false).map(a => `<option value="${a.id}"${a.id === form.area ? " selected" : ""}>${esc(a.name)}${a.kind === "building" ? `, ${a.building_count} building${a.building_count === 1 ? "" : "s"}` : ""}</option>`).join("")}</select></label>
                <label class="cc-field"><span id="pbEach">${many > 1 ? "Our number for one building" : "Our number for now"}</span><input type="text" inputmode="decimal" data-pf="each" value="${esc(form.each)}" placeholder="$0"></label>
                <label class="cc-field">Why it's needed<input type="text" data-pf="why" maxlength="200" value="${esc(form.why)}"></label>
                <fieldset><legend>Where the money comes from</legend>${radio("money", "contingency", "Hard cost contingency (the total stays the same)")}${radio("money", "owner", "The owner adds money (the total goes up)")}</fieldset>
                <fieldset><legend>What happens next</legend>${radio("next", "bid", `Send it out to bid <small id="pbVend">${vend === null ? "" : `(${vend} vendor${vend === 1 ? "" : "s"} with this code)`}</small>`)}${radio("next", "have", "I already have a vendor")}${radio("next", "hold", "Just hold the money for now")}</fieldset>
                <p class="pm-msg" id="pbErr" role="alert"></p>
                <div class="cc-actions pm-wide-s"><button type="button" class="auth-button" data-pb="add-go">Add to the budget</button></div>
            </div><div>
                <section class="pm-box" id="pbWhat"><h3>What it does to the budget</h3><table class="pm-table pm-keep"><thead><tr><th scope="col"></th><th scope="col" class="n">Before</th><th scope="col" class="n">After</th></tr></thead><tbody>
                    ${row(code ? `${esc(code.code)} ${esc(code.description)}` : "The new code", "$0", usd(total))}${row("Contingency", f.cont ? usd(f.contingency) : "Not set", f.cont ? usd(after) : "Not set")}</tbody>
                    <tfoot><tr><th scope="row">Total hard cost</th><td class="n">${usd(f.total)}</td><td class="n">${usd(r2(f.total + (owner || !f.cont ? total : 0)))}</td></tr></tfoot></table>
                    ${many > 1 && total ? `<p class="pm-soft">${usd(each)} × ${many} buildings</p>` : ""}
                    ${!owner && !f.cont ? `<p class="pm-msg">Set the contingency first, or pick the owner adds money.</p>` : !owner && after < 0 ? `<p class="pm-msg">Contingency only has ${usd(f.contingency)} left.</p>` : ""}</section>
                <section><h3>New code or Miscellaneous?</h3><p class="pm-soft"><strong>New code:</strong> a real trade with a vendor, draws and POs.</p><p class="pm-soft"><strong>Miscellaneous:</strong> a small one-off you tag onto a part of the project, like extra concrete bags. You pick it on the cost itself, never on this list.</p></section>
            </div></div>`;
    }

    function contForm() {
        const f = figures(), maybe = ctx.state.lines.filter(l => !l.is_contingency && !l.bid_area_id && /conting/i.test(l.description));
        return `<div><button type="button" class="cc-link" data-pb="back">Back to the budget</button><h2>${f.cont ? "Change the contingency" : "Set the contingency"}</h2></div>
            <div class="pm-form"><div>
                ${f.cont ? "" : `<p class="pm-soft">It's part of the hard cost. Bids that come in under our number add to it. New cost codes and VPOs come out of it.</p>`}
                ${!f.cont && maybe.length ? `<fieldset><legend>Your budget already has a line for it</legend>${maybe.map(l => `<label class="pm-radio"><input type="radio" name="pbLine" value="${l.id}">Use ${esc(l.description)}, ${usd(l.total_budget)}</label>`).join("")}<label class="pm-radio"><input type="radio" name="pbLine" value="" checked>Add a new line</label></fieldset>` : ""}
                <label class="cc-field">${f.cont ? `New amount (it's ${usd(f.contingency)} now)` : "Hard cost contingency"}<input type="text" inputmode="decimal" id="pbCont" placeholder="$0"></label>
                ${f.cont ? `<label class="cc-field">Why it's changing<input type="text" id="pbWhy" maxlength="200"></label><p class="pm-soft">This changes the total hard cost too.</p>` : ""}
                <p class="pm-msg" id="pbErr" role="alert"></p><div class="cc-actions pm-wide-s"><button type="button" class="auth-button" data-pb="cont-go">Save</button></div>
            </div></div>`;
    }

    // Every bank holds back a different percent, so it's set on each project.
    function bankLine() {
        if (x.bank === undefined || !x.areas.length) return "";
        const can = ctx.can.manage_budget && !ctx.state.draws.some(d => !d.is_opening_balance && d.status !== "draft");
        if (mode === "bank") return `<div class="pm-box pp-ask"><label class="cc-field">What the bank holds back on its draws (%)<input type="text" inputmode="decimal" id="pbBank" maxlength="6" value="${x.bank ?? ""}"></label><p class="pm-soft">This is the bank's retainage on this project. It doesn't change what we hold from vendors.</p><p class="pm-msg" id="pbErr" role="alert"></p><div class="cc-actions" style="flex-direction:row"><button type="button" class="auth-button" data-pb="bank-go">Save</button><button type="button" class="auth-button auth-button--secondary" data-pb="back">Cancel</button></div></div>`;
        return `<p class="${x.bank == null ? "pm-warn" : "pm-soft"}">${x.bank == null ? "Nobody has set what the bank holds back on this project." : `The bank holds back ${Number(x.bank)}% on its draws.`} ${can ? `<button type="button" class="cc-link" data-pb="bank">${x.bank == null ? "Set it" : "Change it"}</button>` : ""}</p>`;
    }

    function draw() {
        if (!root || !x) return;
        const f = figures();
        if (!["sum", "all", "cont"].includes(tab) && !f.areas.some(a => a.id === tab)) tab = "sum";
        if (tab === "cont" && !f.cont) tab = "sum";
        if (mode === "add") root.innerHTML = `<div class="pm">${addForm()}</div>`;
        else if (mode === "cont") root.innerHTML = `<div class="pm">${contForm()}</div>`;
        else {
            const t = (id, n) => `<button type="button" role="tab" class="pm-tab" data-pb="tab" data-id="${id}" aria-selected="${tab === id}">${esc(n)}</button>`;
            const canAdd = window.Permissions.hasPermission("budget.add_cost_code") && x.ready && x.areas.length && !ctx.state.lines.some(l => l.source === "import");
            root.innerHTML = `<div class="pm">
                <div class="pm-top"><h2>Budget</h2>${canAdd ? `<button type="button" class="auth-button" data-pb="add">Add a cost code</button>` : ""}</div>
                <div class="pm-tabs" role="tablist" aria-label="Budget parts">${t("sum", "Summary")}${f.areas.map(a => t(a.id, a.name)).join("")}${f.cont ? t("cont", "Contingency") : ""}${t("all", "All lines")}</div>
                ${tab === "sum" || tab === "all" ? bankLine() : ""}
                ${tab === "sum" ? summary() : tab === "cont" ? contingency() : tab === "all" ? `<div id="pbAll"></div>` : part(f.areas.find(a => a.id === tab))}</div>`;
            if (tab === "all") ctx.allLines(root.querySelector("#pbAll"));
            const on = root.querySelector('.pm-tab[aria-selected="true"]'), bar = on && on.parentElement;
            if (bar && on.offsetLeft + on.offsetWidth > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = on.offsetLeft - 20;
        }
    }

    const say = t => { const e = root.querySelector("#pbErr"); if (e) e.textContent = t; };
    const errText = e => noTable(e) ? "The new budget SQL hasn't been run yet." : (e && e.message) || "That didn't save. Try again.";
    async function busy(b, fn) { const t = b.textContent; b.disabled = true; b.textContent = "Saving"; try { await fn(); } catch (e) { console.error("[budget]", e); say(errText(e)); if (!root.querySelector("#pbErr")) { msg = errText(e); draw(); } } finally { if (b.isConnected) { b.disabled = false; b.textContent = t; } } }
    async function call(fn, args) { const { data, error } = await sb().rpc(fn, args); if (error) throw error; return data; }
    const top = () => { const y = root.getBoundingClientRect().top - 90; if (y < 0) window.scrollBy(0, y); };

    async function startAdd() {
        form = { code: "", area: "", each: "", why: "", money: figures().cont ? "contingency" : "owner", next: "bid", counts: null }; mode = "add"; draw(); top();
        try {
            const all = []; for (let i = 0; ; i += 1000) { const d = await rows(sb().from("company_tags").select("company_id, tag_id").order("company_id").order("tag_id").range(i, i + 999)); all.push(...d); if (d.length < 1000) break; }
            const m = new Map(); all.forEach(t => m.set(t.tag_id, (m.get(t.tag_id) || 0) + 1)); if (form) { form.counts = m; refreshAdd(); }
        } catch (e) { console.warn("[budget] vendor counts:", e); }
    }
    // Updates the numbers without touching the boxes people are typing in.
    function refreshAdd() {
        if (mode !== "add") return;
        const t = document.createElement("div"); t.innerHTML = addForm();
        ["pbWhat", "pbVend", "pbEach"].forEach(id => { root.querySelector("#" + id).innerHTML = t.querySelector("#" + id).innerHTML; });
    }

    async function saveView(patch, id) {
        const who = ctx.userName;
        const q = id ? sb().from("budget_views").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id) : sb().from("budget_views").insert({ owner_id: ctx.userId, owner_name: who, ...patch });
        const d = await rows(q.select("id, owner_id, owner_name, name, shared, layout"));
        if (!d.length) throw new Error("You can only change your own views.");
        views = views.filter(v => v.id !== d[0].id).concat(d).sort((a, b) => a.name.localeCompare(b.name)); active = d[0].id; keep("view", active); draft = null; msg = "Saved."; draw();
    }

    async function click(b) {
        const a = b.dataset.pb, i = Number(b.dataset.i), v = b.dataset.v;
        if (!["view-save", "view-new", "view-del", "add-go", "cont-go"].includes(a)) msg = "";
        if (a === "tab") { if (draft && b.closest(".pm-card")) return; tab = b.dataset.id; draft = null; mode = ""; draw(); top(); const t = root.querySelector('.pm-tab[aria-selected="true"]'); if (t) t.focus({ preventScroll: true }); }
        else if (a === "view") { active = b.dataset.id; keep("view", active); if (draft) draft = null; draw(); }
        else if (a === "edit") { draft = layout().map(w => ({ ...w })); draw(); }
        else if (a === "edit-off") { draft = null; draw(); }
        else if (a === "w-as") { draft[i].as = v; draw(); }
        else if (a === "w-wide") { draft[i].wide = !draft[i].wide; draw(); }
        else if (a === "w-off") { draft.splice(i, 1); draw(); }
        else if (a === "w-move") move(i, i + Number(v));
        else if (a === "w-add") { const c = chart(v); draft.push({ id: v, as: c.noPie || ["trade", "vendor"].includes(v) ? "bar" : "pie", wide: false }); draw(); }
        else if (a === "view-reset") { draft = STANDARD.map(w => ({ ...w })); draw(); }
        else if (a === "view-save") await busy(b, () => saveView({ layout: draft }, active));
        else if (a === "view-new") {
            const name = root.querySelector("#pbName").value.trim(), shared = root.querySelector("#pbShare").checked;
            if (!name) return say("Give the view a name first.");
            if (name.toLowerCase() === "leeward standard" || views.some(w => mine(w) && w.name.toLowerCase() === name.toLowerCase())) return say("There is already a view with that name.");
            await busy(b, () => saveView({ name, shared, layout: draft }));
        } else if (a === "view-del") {
            if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Delete it for good? Click again"; return; }
            await busy(b, async () => { const d = await rows(sb().from("budget_views").delete().eq("id", active).select("id")); if (!d.length) throw new Error("You can only delete your own views."); views = views.filter(w => w.id !== active); active = "std"; keep("view", active); draft = null; msg = "Deleted."; draw(); });
        } else if (a === "back") { mode = ""; form = null; draw(); }
        else if (a === "add") startAdd();
        else if (a === "bank") { mode = "bank"; draw(); root.querySelector("#pbBank").focus(); }
        else if (a === "bank-go") {
            const p = num(root.querySelector("#pbBank").value.replace(/%/g, ""));
            if (p === null || p < 0 || p > 100) return say("Enter a percent from 0 to 100, like 5.");
            await busy(b, async () => { await call("bank_retainage_set", { p_project: ctx.project.id, p_pct: p }); mode = ""; await ctx.reload(); });
        }
        else if (a === "cont-open") { mode = "cont"; draw(); top(); }
        else if (a === "cont-go") {
            const f = figures(), amount = num(root.querySelector("#pbCont").value), line = (root.querySelector('input[name="pbLine"]:checked') || {}).value || null, why = (root.querySelector("#pbWhy") || {}).value;
            if (!line && (amount === null || amount < 0)) return say("Enter the amount as a number, like 250,000.");
            if (f.cont && !why.trim()) return say("Say why it's changing.");
            await busy(b, async () => { if (f.cont) await call("contingency_adjust", { p_project: ctx.project.id, p_balance: amount, p_why: why }); else await call("contingency_start", { p_project: ctx.project.id, p_amount: amount, p_line: line }); mode = ""; tab = "cont"; await ctx.reload(); });
        } else if (a === "add-go") {
            const each = num(form.each), f = form;
            if (!f.code) return say("Pick a cost code."); if (!f.area) return say("Pick which part of the project it's for.");
            if (each === null || each <= 0) return say("Enter our number, like 18,000."); if (!f.why.trim()) return say("Say why it's needed.");
            await busy(b, async () => {
                await call("budget_add_code", { p_project: ctx.project.id, p_code: f.code, p_area: f.area, p_each: each, p_why: f.why, p_money: f.money });
                if (f.next !== "hold") { location.href = `/pages/project-bids.html?id=${encodeURIComponent(ctx.project.id)}&code=${encodeURIComponent(f.code)}&do=${f.next}`; return; }
                mode = ""; form = null; tab = f.area; await ctx.reload();
            });
        }
    }
    function move(i, j) { if (!draft || j < 0 || j >= draft.length || i === j) return; const [w] = draft.splice(i, 1); draft.splice(j, 0, w); draw(); }

    function wire() {
        if (wired) return; wired = true;
        root.addEventListener("click", e => { const b = e.target.closest("[data-pb]"); if (b) { e.preventDefault(); click(b); } });
        const field = e => { const el = e.target.closest("[data-pf]"); if (!el || !form || (el.type === "radio" && !el.checked)) return; form[el.dataset.pf] = el.value; say(""); refreshAdd(); };
        root.addEventListener("input", field); root.addEventListener("change", field);
        const over = e => { const s = e.target.closest && e.target.closest("[data-slice]"), p = s && s.closest(".pm-pie"); if (hot && hot !== p) { hot.classList.remove("is-hot"); hot.querySelectorAll(".is-hot").forEach(n => n.classList.remove("is-hot")); } hot = p; if (!p) return; p.classList.add("is-hot"); p.querySelectorAll("[data-slice]").forEach(n => n.classList.toggle("is-hot", n.dataset.slice === s.dataset.slice)); };
        root.addEventListener("mouseover", over); root.addEventListener("focusin", over); root.addEventListener("mouseleave", () => over({ target: root }));
        root.addEventListener("dragstart", e => { const c = e.target.closest("[data-card]"); if (!c || !draft) return; from = Number(c.dataset.card); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(from)); });
        root.addEventListener("dragover", e => { if (from === null) return; const c = e.target.closest("[data-card]"); if (!c) return; e.preventDefault(); root.querySelectorAll(".is-over").forEach(n => n.classList.remove("is-over")); c.classList.add("is-over"); });
        root.addEventListener("drop", e => { const c = e.target.closest("[data-card]"); if (from === null || !c) return; e.preventDefault(); const f = from; from = null; move(f, Number(c.dataset.card)); });
        root.addEventListener("dragend", () => { from = null; root.querySelectorAll(".is-over").forEach(n => n.classList.remove("is-over")); });
    }

    async function render(el, c) {
        root = el; ctx = c; wire();
        try {
            if (!ctx.userId) { const { data } = await sb().auth.getSession(), ses = data && data.session; ctx.userId = ses && ses.user ? ses.user.id : null; }
            x = await loadExtra();
            if (active === "std") { const k = keep("view"); if (k && views.some(v => v.id === k)) active = k; }
            if (active !== "std" && !view()) active = "std";
            draw();
        } catch (e) { console.error("[budget]", e); root.innerHTML = `<div id="pbAll"></div>`; ctx.allLines(root.firstChild); }
    }

    window.ProjectBudget = { render, reset: () => { tab = "sum"; mode = ""; } };
})();
