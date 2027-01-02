// POs, pay requests and VPOs on the Accounting page (2027-01-01).
// One PO for each building and cost code. The vendor approves a draw, the project manager
// and Accounting approve it, then it's marked paid. Amounts all come from building_pos() in Postgres.
(function () {
    "use strict";

    const $ = id => document.getElementById(id);
    const sb = () => window.supabaseClient;
    const esc = s => { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML.replace(/"/g, "&quot;"); };
    const usd = n => (Number(n) < 0 ? "-$" : "$") + Math.abs(Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const cents = n => Math.round((Number(n) || 0) * 100), add = (a, f) => a.reduce((s, x) => s + cents(f(x)), 0) / 100;
    const day = d => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const has = k => !!(window.Permissions && window.Permissions.hasPermission(k));
    const num = v => { const t = String(v ?? "").replace(/[$,\s]/g, ""); return /^-?\d+(\.\d{1,2})?$/.test(t) ? Number(t) : null; };
    const toast = (t, k) => window.showToast && window.showToast(t, { type: k || "success" });
    const vpoNo = n => `VPO-${String(n).padStart(2, "0")}`;

    let project = null, S = null, can = {}, signedIds = new Set(), coi = new Map(), awards = [], templates = new Set(), cont = null, codeNames = new Map();
    let view = "", sovId = "", poId = "", hist = null, showAll = new Set();
    const F = { q: "", part: "", code: "", vendor: "", st: "" };          // PO list
    const P = { tab: "", vendor: "", part: "", code: "", sort: "old" };   // pay requests
    let voiding = false, voided = [], asking = null, vform = null, vmsg = "", limit = 60;

    const place = p => [p.part, p.building ? p.building.replace(/^Bldg #?/, "Building ") : ""].filter(Boolean).join(" - ") || "Whole job";
    const codeOf = p => `${p.cost_code || ""} ${p.code_name || ""}`.trim();
    const drawName = d => (d.retention ? "Retainage" : `Draw ${d.step}, ${d.name}`);
    const ST = {
        ready: ["Not billed yet", ""], later: ["After the other draws are paid", ""], none: ["Nothing held", ""], submitted: ["Needs the project manager", "cc-warn"], pm_approved: ["Needs Accounting", "cc-warn"],
        approved: ["Ready to pay", "bs-ready"], paid: ["Paid", "cc-good"], rejected: ["Sent back to the vendor", "pm-ours"], wrong_amount: ["Vendor says it's the wrong amount", "cc-bad"], answered: ["Answered, back with the vendor", ""],
    };
    const stateText = d => (d.state === "paid" ? `Paid, check #${d.check || ""}` : ST[d.state] ? ST[d.state][0] : d.state);
    const expired = id => { const c = coi.get(String(id)); return !!c && !c.COIExempt && (!c.COIExpiresOn || c.COIExpiresOn < new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" })); };

    async function extra() {
        const pid = project.id, rows = async q => { const { data, error } = await q; if (error) { console.warn("[pos]", error.message); return []; } return data || []; };
        const src = await rows(sb().rpc("accepted_bids", { p_project: pid })), pk = src.packages || [], inv = src.invites || [];
        const [t, c, names, gone] = await Promise.all([
            rows(sb().from("draw_templates").select("cost_code")), rows(sb().from("budget_lines").select("total_budget").eq("project_id", pid).eq("is_contingency", true)),
            rows(sb().from("bid_cost_codes").select("code, description")),
            rows(sb().from("purchase_orders").select("id, po_number, vendor_name, part_name, building_label, cost_code, sov_id, voided_at, voided_by_name, void_note").eq("project_id", pid).eq("kind", "building").eq("status", "void").order("po_number").limit(1000)),
        ]);
        voided = gone;
        const byId = new Map(pk.map(p => [p.id, p]));
        signedIds = new Set((src.signed || []).map(String)); templates = new Set(t.map(x => x.cost_code)); cont = c[0] ? Number(c[0].total_budget) : null; codeNames = new Map(names.map(n => [n.code, n.description]));
        awards = inv.map(i => ({ ...i, pkg: byId.get(i.package_id), amount: Number(i.awarded_amount ?? i.bid_amount) || 0 }));
        const ids = [...new Set([...awards.map(a => a.company_id), ...(S.building || []).map(b => b.company_id)].filter(x => x != null).map(String))];
        const cos = ids.length ? await rows(sb().from("Companies").select("*").in("id", ids)) : [];
        coi = new Map(cos.map(x => [String(x.id), x]));
    }

    const signed = id => signedIds.has(String(id));

    /* ---------- where each vendor is: SOV, contract, POs ---------- */
    function vendors() {
        const m = new Map();
        const get = (id, name) => { const k = String(id ?? name); if (!m.has(k)) m.set(k, { id, name, awards: [], sovs: [], pos: [] }); return m.get(k); };
        awards.forEach(a => get(a.company_id, a.company_name).awards.push(a));
        S.sovs.filter(s => s.status !== "void").forEach(s => get(s.company_id, s.vendor_name).sovs.push(s));
        (S.building || []).forEach(b => get(b.company_id, b.vendor).pos.push(b));
        return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
    }
    const openAwards = v => v.awards.filter(a => !window.SovFromBids.covered(a, a.pkg, [...S.sovs, ...S.pos.filter(p => p.kind === "building")]));

    function stepRows(v) {
        const out = [], left = openAwards(v), codes = l => [...new Set(l)].map(c => `${c} ${codeNames.get(c) || ""}`.trim()).join(", ");
        if (left.length) { const need = [...new Set(left.flatMap(a => a.pkg.cost_codes || []))].filter(c => !templates.has(c)); out.push({ v, what: codes(left.flatMap(a => a.pkg.cost_codes || [])), amount: add(left, a => a.amount), step: need.length ? `Needs an SOV template for ${need.join(", ")}` : "Ready for its schedule of values", tone: need.length ? "pm-ours" : "bs-ready", act: can.manage ? (need.length ? `<a class="auth-button auth-button--secondary" href="/pages/draw-templates.html?code=${encodeURIComponent(need[0])}">Set up the template</a>` : `<button type="button" class="auth-button" data-pp="make" data-id="${esc(v.id)}">Make the SOV</button>`) : "" }); }
        v.sovs.filter(s => s.status !== "posted").forEach(s => {
            const say = s.status === "draft_sov" ? ["Check the SOV, then send it", "bs-ready", "Check the SOV"] : s.status === "sov_sent" ? [s.vendor_comment || s.lines.some(l => l.vendor_comment) ? "Vendor left comments" : `With the vendor since ${day(s.sov_sent_at)}`, s.vendor_comment || s.lines.some(l => l.vendor_comment) ? "cc-warn" : "pm-soft", "Open"]
                : s.status === "active" ? signed(v.id) ? ["Accepted and signed, ready to post", "bs-ready", "Post the POs"] : ["Accepted. Waiting on the signed contract", "pm-soft", "Open"] : ["Closed", "pm-soft", "Open"];
            out.push({ v, what: codes(s.lines.map(l => l.cost_code).filter(Boolean)) || s.title, amount: s.current, step: say[0], tone: say[1], act: `<button type="button" class="auth-button${say[2] === "Open" ? " auth-button--secondary" : ""}" data-pp="sov" data-id="${s.id}">${say[2]}</button>` });
        });
        return out;
    }

    function listView() {
        const vs = vendors(), steps = vs.flatMap(stepRows), pos = S.building || [], q = F.q.trim().toLowerCase();
        const uniq = f => [...new Set(pos.map(f))].filter(Boolean).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
        const sel = (k, name, list) => `<select data-pf="${k}" aria-label="${name}"><option value="">${name}</option>${list.map(x => `<option${F[k] === x ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>`;
        const rows = pos.filter(p => (!F.part || place(p) === F.part) && (!F.code || codeOf(p) === F.code) && (!F.vendor || p.vendor === F.vendor) && (!F.st || p.draws.some(d => d.state === F.st))
            && (!q || `${p.po_number} ${place(p)} ${codeOf(p)} ${p.vendor} ${p.draws.map(d => d.check || "").join(" ")}`.toLowerCase().includes(q)));
        return `<div class="pm">
            <div class="pm-top"><h2>SOV and POs</h2><div>${has("po.templates") || can.manage ? `<a class="auth-button auth-button--secondary" href="/pages/draw-templates.html">SOV templates</a>` : ""}</div></div>
            ${S.building ? "" : `<p class="pm-warn">Run <b>supabase-pos-and-payments.sql</b> in Supabase to turn on POs for each building.</p>`}
            ${steps.length ? `<section class="cc-list"><h3>Vendors getting ready</h3><p class="pm-soft">The bid is accepted, the vendor approves the schedule of values, the contract is signed, then the POs are posted.</p>
                <table class="pm-table pp-steps"><thead><tr><th scope="col">Vendor</th><th scope="col">Cost codes</th><th scope="col" class="n">Amount</th><th scope="col">What's next</th><th scope="col"><span class="cc-sr">Action</span></th></tr></thead><tbody>
                ${steps.map(r => `<tr><th scope="row">${esc(r.v.name)}</th><td class="pm-soft">${esc(r.what)}</td><td class="n"><b>${usd(r.amount)}</b></td><td class="${r.tone}">${esc(r.step)}</td><td class="n">${r.act}</td></tr>`).join("")}</tbody></table></section>` : ""}
            ${pos.length ? `<section class="cc-list"><div class="pm-top"><h3>Posted POs</h3><strong class="bs-sub">${usd(add(rows, p => p.total))}</strong></div>
                <div class="pp-find"><input type="search" data-pf="q" value="${esc(F.q)}" placeholder="Search PO, building, code, vendor or check" aria-label="Search POs">${sel("vendor", "All vendors", uniq(p => p.vendor))}${sel("part", "All buildings", uniq(place))}${sel("code", "All cost codes", uniq(codeOf))}
                    <select data-pf="st" aria-label="Status"><option value="">Any status</option>${["submitted", "pm_approved", "approved", "wrong_amount", "rejected", "paid", "ready"].map(k => `<option value="${k}"${F.st === k ? " selected" : ""}>${ST[k][0]}</option>`).join("")}</select></div>
                <table class="pm-table"><thead><tr><th scope="col">PO</th><th scope="col">Vendor and code</th><th scope="col">Where the draws are</th><th scope="col" class="n">Paid</th><th scope="col" class="n">Total</th></tr></thead><tbody>
                ${rows.slice(0, limit).map(p => `<tr><th scope="row"><button type="button" class="cc-link" data-pp="po" data-id="${p.id}">${esc(p.po_number)}</button><br><span class="pm-soft">${esc(place(p))}</span></th><td>${esc(p.vendor)}<br><span class="pm-soft">${esc(codeOf(p))}</span></td><td>${summaryOf(p)}</td><td class="n pm-soft" data-l="Paid">${usd(paidOf(p))}</td><td class="n"><b>${usd(p.total)}</b></td></tr>`).join("") || `<tr><td colspan="5" class="pm-soft">Nothing matches.</td></tr>`}</tbody></table>
                ${rows.length > limit ? `<button type="button" class="cc-link" data-pp="more">Show ${rows.length - limit} more</button>` : ""}</section>` : steps.length ? "" : `<p class="pm-empty">Nothing here yet. Accept a bid on the bid sheet and the vendor shows up here.</p>`}${voidedList()}</div>`;
    }
    function voidedList() {
        if (!voided.length) return "";
        const back = id => has("po.void") && S.sovs.some(s => s.id === id && s.status === "posted");
        return `<section class="cc-list"><h3>Voided POs</h3><p class="pm-soft">The vendor can't see or bill these.</p><table class="pm-table"><thead><tr><th scope="col">PO</th><th scope="col">Vendor and code</th><th scope="col">Why</th><th scope="col"><span class="cc-sr">Action</span></th></tr></thead><tbody>${voided.map(p => `<tr><th scope="row">${esc(p.po_number)}<br><span class="pm-soft">${esc(place({ part: p.part_name, building: p.building_label }))}</span></th><td>${esc(p.vendor_name)}<br><span class="pm-soft">${esc(`${p.cost_code || ""} ${codeNames.get(p.cost_code) || ""}`.trim())}</span></td><td>${esc(p.void_note || "")}<br><span class="pm-soft">${esc(p.voided_by_name || "")}, ${day(p.voided_at)}</span></td><td class="n">${back(p.sov_id) ? `<button type="button" class="cc-link" data-pp="unvoid" data-id="${p.id}">Put it back</button>` : ""}</td></tr>`).join("")}</tbody></table><p class="pm-msg" id="vdMsg" role="alert"></p></section>`;
    }
    function voidBox(p) {
        if (!has("po.void") || p.status !== "active") return "";
        const live = d => ["submitted", "pm_approved", "approved", "paid"].includes(d.state), mates = (S.building || []).filter(x => x.sov_id === p.sov_id), busyOne = mates.find(x => x.draws.some(live));
        if (p.draws.some(live)) return `<p class="pm-soft">This PO can't be voided because a draw on it has been billed or paid.</p>`;
        if (!voiding) return `<div class="cc-actions"><button type="button" class="cc-link cc-bad" data-pp="void-on">Void this PO</button></div>`;
        return `<div class="pm-box pp-ask"><h3>Void this PO?</h3><p class="pm-soft">The vendor can't see it or bill it anymore, and we email them. VPOs on it come off and their money goes back. The accepted bid stays in the budget.</p>
            ${mates.length > 1 ? `<fieldset class="pp-which"><legend class="cc-sr">Which POs</legend><label class="pm-radio"><input type="radio" name="vdAll" value="" checked><span>Only ${esc(p.po_number)}</span></label><label class="pm-radio"><input type="radio" name="vdAll" value="1"${busyOne ? " disabled" : ""}><span>All ${mates.length} of ${esc(p.vendor)}'s POs from this schedule of values${busyOne ? `. Not possible, ${esc(busyOne.po_number)} has been billed` : ""}</span></label></fieldset>` : ""}
            <label class="cc-field">Why are you voiding it? Only staff see this<textarea rows="2" maxlength="1000" id="vdNote"></textarea></label><p class="pm-msg" id="vdErr" role="alert"></p>
            <div class="cc-actions" style="flex-direction:row"><button type="button" class="auth-button" data-pp="void-go" data-id="${p.id}">Void it</button><button type="button" class="auth-button auth-button--secondary" data-pp="void-no">Keep it</button></div></div>`;
    }
    const undoUntil = d => new Date(new Date(d.paid_at).getTime() + 48 * 3600e3);
    const canUndo = d => d.state === "paid" && d.paid_at && undoUntil(d) > new Date() && has("po.undo_paid");
    const when = d => d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
    const paidOf = p => add(p.draws.filter(d => d.state === "paid"), d => d.asked_net);
    function summaryOf(p) {
        const hot = p.draws.filter(d => ["submitted", "pm_approved", "approved", "wrong_amount", "rejected"].includes(d.state)), paid = p.draws.filter(d => d.state === "paid").length;
        return hot.length ? hot.map(d => `<span class="${ST[d.state][1]}">${esc(drawName(d))}: ${esc(ST[d.state][0].toLowerCase())}</span>`).join("<br>") : paid === p.draws.filter(d => d.net > 0).length ? `<span class="cc-good">All paid</span>` : `<span class="pm-soft">${paid ? `${paid} of ${p.draws.length} draws paid` : "Not billed yet"}</span>`;
    }

    /* ---------- check the SOV, then post ---------- */
    const held = (full, pct) => Math.round(cents(full) * Number(pct) / 100) / 100;
    function groups(s) {
        const m = new Map();
        s.lines.slice().sort((a, b) => a.sort_order - b.sort_order).forEach(l => { const k = l.group_key || l.id; if (!m.has(k)) m.set(k, { key: k, name: l.group_name, code: l.cost_code, type: l.building_type, numbers: l.building_numbers, qty: Number(l.building_qty) || 1, draws: [], ret: false }); const g = m.get(k); if (l.is_retention) g.ret = true; else { const full = l.per_building_amount != null ? Number(l.per_building_amount) : Number(l.original_amount) / g.qty, pct = l.retainage_pct != null ? Number(l.retainage_pct) : Number(s.retainage_pct) || 0; g.draws.push({ step: l.step_no, name: l.description, full, held: held(full, pct), pct, note: l.vendor_comment }); } });
        return [...m.values()].map(g => ({ ...g, one: add(g.draws, d => d.full), back: add(g.draws, d => d.held) }));
    }
    function sovView(s) {
        const gs = groups(s), total = gs.reduce((t, g) => t + cents(g.one) * g.qty, 0) / 100, count = gs.reduce((t, g) => t + g.qty, 0), mine = awards.filter(a => String(a.company_id) === String(s.company_id) && gs.some(g => (a.pkg.cost_codes || []).includes(g.code)));
        const award = add(mine, a => a.amount), match = cents(award) === cents(total), ok = signed(s.company_id), acts = [];
        if (can.manage && ["draft_sov", "sov_sent"].includes(s.status)) acts.push(`<button type="button" class="auth-button auth-button--secondary" data-pp="edit" data-id="${s.id}">Change the draws</button>`);
        if (can.manage && ["draft_sov", "sov_sent"].includes(s.status)) acts.push(`<button type="button" class="auth-button" data-pp="send" data-id="${s.id}"${match || !mine.length ? "" : " disabled"}>${s.status === "draft_sov" ? "Send it to the vendor" : "Send it again"}</button>`);
        if (can.manage && s.status === "active") acts.push(`<button type="button" class="auth-button" data-pp="post" data-id="${s.id}"${ok && (match || !mine.length) ? "" : " disabled"}>Post ${plural(count, "PO")}</button>`);
        const say = { draft_sov: "Check it, then send it to the vendor. The contract comes after they accept it.", sov_sent: `The vendor has had it since ${day(s.sov_sent_at)}. They can accept it or leave comments.`, active: ok ? "The vendor accepted it and the contract is signed. You can post the POs." : "The vendor accepted it. Post the POs once the contract is signed.", posted: "These POs are posted.", closed: "This one is closed." }[s.status];
        return `<div class="pm"><div><button type="button" class="cc-link" data-pp="back">Back to SOV and POs</button><h2>${esc(s.vendor_name)}</h2><p class="pm-soft">${say}</p></div>
            ${s.vendor_comment ? `<p class="pm-warn"><b>The vendor wrote:</b> ${esc(s.vendor_comment)}</p>` : ""}
            <div class="pm-stats"><div><span>Accepted bid</span><strong>${usd(award || total)}</strong></div><div><span>Retainage for this job</span><strong>${Number(s.retainage_pct)}%</strong><span>Material only codes have none</span></div><div><span>POs this makes</span><strong>${count}</strong><span>One for each building and cost code</span></div></div>
            <div class="pp-two">${gs.map(g => `<section class="cc-list"><h3>${esc(g.code || "")} ${esc(g.name || "")}</h3><p class="pm-soft">${esc(g.type || "")}${g.type && g.qty > 1 ? ", " : ""}${g.qty > 1 ? plural(g.qty, "building") : ""}</p>
                <table class="pm-table pm-keep"><thead><tr><th scope="col">Draw</th><th scope="col" class="n">Full draw</th><th scope="col" class="n">PO amount</th></tr></thead><tbody>${g.draws.map(d => `<tr><th scope="row">${d.step} ${esc(d.name)}${d.note ? `<br><span class="cc-warn">"${esc(d.note)}"</span>` : ""}</th><td class="n pm-soft">${usd(d.full)}</td><td class="n">${usd(cents(d.full) / 100 - d.held)}</td></tr>`).join("")}
                ${g.back ? `<tr><th scope="row">${g.draws.length + 1} Retainage</th><td></td><td class="n">${usd(g.back)}</td></tr>` : ""}</tbody>
                <tfoot><tr><th scope="row">${g.qty > 1 ? "One building" : "Total"}</th><td class="n">${usd(g.one)}</td><td class="n">${usd(g.one)}</td></tr></tfoot></table>${g.qty > 1 ? `<p class="pm-soft">${usd(g.one)} × ${g.qty} = <b>${usd(cents(g.one) * g.qty / 100)}</b>${g.numbers ? `. Buildings ${esc(g.numbers)}` : ""}</p>` : ""}</section>`).join("")}</div>
            <div class="bs-out"><div><strong>${!mine.length ? "All of it" : match ? "Matches the accepted bid to the penny" : "Doesn't match the accepted bid"}</strong><p class="bs-big ${match || !mine.length ? "" : "cc-bad"}">${usd(total)}</p>${match || !mine.length ? "" : `<p class="pm-soft">The bid is ${usd(award)}. Change the draws so they match.</p>`}</div><div class="cc-actions" style="flex:none;flex-direction:row">${acts.join("")}</div></div>
            ${s.status === "active" && !ok ? `<p class="pm-soft"><a class="cc-link" href="/pages/project-accounts.html?id=${encodeURIComponent(project.id)}">Open the contract on the Accounts page</a></p>` : ""}<p class="pm-msg" id="ppMsg" role="alert"></p></div>`;
    }

    /* ---------- one PO ---------- */
    function poView(p) {
        const HW = { posted: () => "Posted this PO", asked: h => `Approved draw ${h.draw}, ${usd(h.amount)}`, wrong: h => `Said draw ${h.draw} is the wrong amount: "${h.note}"`, pm_ok: h => `Project manager approved draw ${h.draw}`, acct_ok: h => `Accounting approved draw ${h.draw}`, rejected: h => `Sent draw ${h.draw} back: "${h.note}"`, answered: h => `Answered about draw ${h.draw}: "${h.note}"`, paid: h => `Paid draw ${h.draw}, ${usd(h.amount)}, ${h.note}`, vpo_sent: h => `Sent ${h.note}, ${usd(h.amount)} on draw ${h.draw}`, vpo_signed: h => `Signed ${h.note}, ${usd(h.amount)} on draw ${h.draw}`, vpo_declined: h => `Said no to ${h.note}`, vpo_canceled: h => `Canceled ${h.note}`, change: h => `${h.note}, ${usd(h.amount)} on draw ${h.draw}`, unpaid: h => `Undid the payment on draw ${h.draw}, ${usd(h.amount)}, ${h.note}`, voided: h => `Voided this PO: "${h.note}"`, restored: () => "Put this PO back" };
        return `<div class="pm"><div><button type="button" class="cc-link" data-pp="back">Back</button><h2>${esc(p.po_number)}</h2><p class="pm-soft">${esc(place(p))}, ${esc(codeOf(p))}, ${esc(p.vendor)}</p></div>
            <div class="pm-stats"><div><span>PO total</span><strong>${usd(p.total)}</strong>${cents(p.total) !== cents(p.original) ? `<span>${usd(p.original)} before VPOs</span>` : ""}</div><div><span>Paid</span><strong>${usd(paidOf(p))}</strong></div><div><span>Approved by the vendor, not paid</span><strong>${usd(add(p.draws.filter(d => ["submitted", "pm_approved", "approved"].includes(d.state)), d => d.asked_net))}</strong></div><div><span>Retainage</span><strong>${Number(p.retainage_pct)}%</strong></div></div>
            <section class="cc-list"><table class="pm-table"><thead><tr><th scope="col">Draw</th><th scope="col" class="n">Full draw</th><th scope="col" class="n">Held</th><th scope="col" class="n">They get</th><th scope="col">Status</th></tr></thead><tbody>
                ${p.draws.map(d => `<tr><th scope="row">${esc(drawName(d))}</th><td class="n pm-soft" data-l="Full">${d.retention ? "" : usd(d.full)}</td><td class="n pm-soft" data-l="Held">${d.retention || !Number(d.held) ? "" : usd(d.held)}</td><td class="n"><b>${usd(d.net)}</b></td><td><span class="${(ST[d.state] || ["", ""])[1]}">${esc(stateText(d))}</span></td></tr>`).join("")}</tbody>
                <tfoot><tr><th scope="row">Total</th><td></td><td></td><td class="n">${usd(add(p.draws, d => d.net))}</td><td></td></tr></tfoot></table></section>
            ${p.status === "active" && (has("po.make_vpo") || can.manage) ? `<div class="cc-actions"><button type="button" class="auth-button auth-button--secondary" data-pp="vpo-on" data-id="${p.id}">Make a VPO on this PO</button></div>` : ""}
            ${voidBox(p)}
            <section class="cc-list"><h3>History and comments</h3>${hist ? `<ul class="pp-log">${hist.map(h => `<li><span class="pm-soft">${day(h.at)}</span><b>${esc(h.who || "Leeward")}</b><span>${esc((HW[h.what] || (() => h.what))(h))}</span></li>`).join("")}</ul>` : `<p class="pm-soft">Loading</p>`}</section></div>`;
    }

    /* ---------- pay requests ---------- */
    const PT = [["pm", "Needs the project manager", ["submitted"]], ["acct", "Needs Accounting", ["pm_approved"]], ["wrong", "Wrong amount", ["wrong_amount"]], ["pay", "Ready to pay", ["approved"]], ["paid", "Paid", ["paid"]], ["back", "Sent back", ["rejected", "answered"]]];
    function payView() {
        const all = (S.building || []).flatMap(p => p.draws.filter(d => d.request_id).map(d => ({ p, d })));
        const mine = all.filter(({ d }) => (d.state === "submitted" && can.pm_approve) || (d.state === "pm_approved" && can.acct_approve) || (d.state === "approved" && has("po.mark_paid")) || (d.state === "wrong_amount" && (can.pm_approve || can.manage || can.acct_approve)));
        if (!P.tab) P.tab = can.pm_approve && all.some(x => x.d.state === "submitted") ? "pm" : can.acct_approve && all.some(x => x.d.state === "pm_approved") ? "acct" : (PT.find(t => all.some(x => t[2].includes(x.d.state))) || PT[0])[0];
        const tab = PT.find(t => t[0] === P.tab), uniq = f => [...new Set(all.map(x => f(x.p)))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
        const sel = (k, name, list) => `<select data-pr="${k}" aria-label="${name}"><option value="">${name}</option>${list.map(x => `<option${P[k] === x ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>`;
        const when = d => (P.tab === "paid" ? d.paid_at : P.tab === "pay" ? d.acct_at : P.tab === "acct" ? d.pm_at : P.tab === "back" ? d.sent_back_at : d.asked_at);
        const rows = all.filter(({ p, d }) => tab[2].includes(d.state) && (!P.vendor || p.vendor === P.vendor) && (!P.part || place(p) === P.part) && (!P.code || codeOf(p) === P.code))
            .sort((a, b) => (P.sort === "big" ? b.d.asked_net - a.d.asked_net : (P.sort === "new" ? -1 : 1) * String(when(a.d)).localeCompare(String(when(b.d)))));
        if (!S.building || !all.length) return `<div class="pm"><h2>Pay requests</h2><p class="pm-empty">${(S.building || []).length ? "No pay requests yet. They show up here when a vendor approves a draw." : "Vendors can ask to be paid once their POs are posted."}</p></div>`;
        return `<div class="pm"><div class="pm-top"><h2>Pay requests</h2><div style="display:block;text-align:right"><span class="pm-soft">Waiting on you</span><p class="bs-big">${usd(add(mine, x => x.d.asked_net))}</p></div></div>
            <div class="cc-pills" role="group" aria-label="Show">${PT.map(([k, n, st]) => `<button type="button" class="cc-pill" data-pp="ptab" data-id="${k}" aria-pressed="${P.tab === k}">${n} ${all.filter(x => st.includes(x.d.state)).length}</button>`).join("")}</div>
            <div class="pp-find">${sel("vendor", "All vendors", uniq(p => p.vendor))}${sel("part", "All buildings", uniq(place))}${sel("code", "All cost codes", uniq(codeOf))}<select data-pr="sort" aria-label="Sort">${[["old", "Oldest first"], ["new", "Newest first"], ["big", "Biggest first"]].map(([k, n]) => `<option value="${k}"${P.sort === k ? " selected" : ""}>${n}</option>`).join("")}</select></div>
            ${rows.length ? `<section class="cc-list"><div class="pm-top"><h3>${tab[1]}</h3><strong class="bs-sub">${usd(add(rows, x => x.d.asked_net))}</strong></div>${rows.slice(0, limit).map(x => payRow(x.p, x.d)).join("")}${rows.length > limit ? `<button type="button" class="cc-link" data-pp="more">Show ${rows.length - limit} more</button>` : ""}</section>` : `<p class="pm-empty">Nothing here.</p>`}</div>`;
    }
    function payRow(p, d) {
        const id = d.request_id, mine = (d.state === "submitted" && can.pm_approve) || (d.state === "pm_approved" && can.acct_approve), on = asking && asking.id === id, bad = d.state === "approved" && expired(p.company_id);
        let act = "";
        if (on) act = `<div class="pm-box pp-ask"><label class="cc-field">${asking.kind === "undo" ? "Why are you undoing it? Only staff see this" : asking.kind === "explain" ? "Explain it. The vendor sees this" : "Why are you sending it back? The vendor sees this"}<textarea rows="3" maxlength="1000" id="ppNote"></textarea></label><div class="cc-actions"><button type="button" class="auth-button" data-pp="${asking.kind}-go" data-id="${id}">${asking.kind === "undo" ? "Undo the payment" : asking.kind === "explain" ? "Send to the vendor" : "Send back to vendor"}</button><button type="button" class="auth-button auth-button--secondary" data-pp="ask-no">Cancel</button></div></div>`;
        else if (canUndo(d)) act = `<button type="button" class="cc-link" data-pp="undo" data-id="${id}">Undo, it was marked paid by mistake</button><p class="pm-soft">Until ${esc(when(undoUntil(d)))}</p>`;
        else if (mine) act = `<div class="cc-actions"><button type="button" class="auth-button" data-pp="approve" data-id="${id}">Approve</button><button type="button" class="auth-button auth-button--secondary" data-pp="reject" data-id="${id}">Reject</button></div>`;
        else if (d.state === "wrong_amount" && (can.pm_approve || can.manage || can.acct_approve)) act = `<div class="cc-actions"><button type="button" class="auth-button auth-button--secondary" data-pp="explain" data-id="${id}">Keep it and explain</button>${has("po.make_vpo") || can.manage ? `<button type="button" class="auth-button" data-pp="vpo-line" data-id="${d.id}">Make a VPO</button>` : ""}</div>`;
        else if (d.state === "approved" && has("po.mark_paid")) act = bad && !has("po.override_insurance") ? `<p class="cc-bad">Insurance expired. It can't be paid until they send a new COI.</p>` : `<div class="cc-actions pp-pay"><input type="text" id="ck_${id}" maxlength="40" placeholder="Check number" aria-label="Check number for ${esc(p.po_number)}">${bad ? `<label class="pm-radio"><input type="checkbox" id="ov_${id}"><span>Insurance expired. Pay it anyway</span></label>` : ""}<button type="button" class="auth-button" data-pp="paid" data-id="${id}">Mark paid</button></div>`;
        const who = { submitted: `Vendor approved it ${day(d.asked_at)}`, pm_approved: `${d.pm_by || "Project manager"} approved it ${day(d.pm_at)}`, approved: `Approved by ${[d.pm_by, d.acct_by].filter(Boolean).join(", then ")}`, paid: `Check #${d.check || ""}, ${day(d.paid_at)}`, rejected: `Sent back ${day(d.sent_back_at)}: "${d.note || ""}"`, answered: `Answered ${day(d.sent_back_at)}: "${d.note || ""}"`, wrong_amount: `"${d.vendor_note || ""}"` }[d.state];
        return `<article class="pp-row"><div><button type="button" class="cc-link" data-pp="po" data-id="${p.id}">${esc(p.po_number)}, ${esc(drawName(d))}</button><p class="pm-soft">${esc(place(p))}</p></div><div><b>${esc(p.vendor)}</b><p class="pm-soft">${esc(codeOf(p))}</p></div><div class="pp-amt"><b>${usd(d.asked_net)}</b>${d.retention || !Number(d.held) ? "" : `<p class="pm-soft">${usd(d.held)} held</p>`}</div><div class="pp-do"><p class="${d.state === "wrong_amount" ? "cc-warn" : "pm-soft"}">${esc(who)}</p>${act}<p class="pm-msg" id="er_${id}" role="alert"></p></div></article>`;
    }

    /* ---------- VPOs ---------- */
    function vpoView() {
        const list = (S.building || []).flatMap(p => p.vpos.map(v => ({ p, v, d: p.draws.find(d => d.id === v.line_id) }))).sort((a, b) => b.v.number - a.v.number), make = has("po.make_vpo") || can.manage;
        const say = { sent: ["Waiting for the vendor to sign", "cc-warn"], signed: ["Signed", "cc-good"], declined: ["Vendor said no", "cc-bad"], canceled: ["Canceled", "pm-soft"] };
        return `<div class="pm"><div class="pm-top"><h2>VPOs</h2>${make && !vform && (S.building || []).length ? `<button type="button" class="auth-button" data-pp="vpo-new">New VPO</button>` : ""}</div>${vform ? vpoForm() : ""}
            <p class="pm-msg is-ok" role="status">${esc(vmsg)}</p>
            ${list.length ? `<section class="cc-list"><table class="pm-table"><thead><tr><th scope="col">VPO</th><th scope="col">What changed</th><th scope="col">PO and draw</th><th scope="col" class="n">Amount</th><th scope="col">Status</th></tr></thead><tbody>${list.map(({ p, v, d }) => `<tr><th scope="row">${vpoNo(v.number)}<br><span class="pm-soft">${day(v.made_at)}</span></th><td>${esc(v.what)}<br><span class="pm-soft">${v.money === "owner" ? "The owner pays" : "From contingency"}</span></td><td><button type="button" class="cc-link" data-pp="po" data-id="${p.id}">${esc(p.po_number)}</button><br><span class="pm-soft">${esc(place(p))}, ${esc(d ? drawName(d) : "")}</span></td><td class="n"><b>${usd(v.amount)}</b></td><td><span class="${say[v.status][1]}">${say[v.status][0]}</span>${v.answer_note ? `<br><span class="pm-soft">"${esc(v.answer_note)}"</span>` : ""}${v.status === "sent" && make ? `<br><button type="button" class="cc-link" data-pp="vpo-cancel" data-id="${v.id}">Cancel it</button>` : ""}</td></tr>`).join("")}</tbody></table></section>` : vform ? "" : `<p class="pm-empty">${(S.building || []).length ? "No VPOs yet." : "VPOs go on a building's PO, so post the POs first."}</p>`}
            ${cont === null ? "" : `<p class="pm-soft">${usd(cont)} left in contingency. Every dollar in and out is on the Budget tab, under Contingency.</p>`}</div>`;
    }
    const billable = d => !d.retention && ["ready", "rejected", "answered", "wrong_amount"].includes(d.state);
    function vpoForm() {
        const pos = (S.building || []).filter(p => p.status === "active" && p.draws.some(billable)), vs = [...new Set(pos.map(p => p.vendor))].sort(), a = pos.filter(p => p.vendor === vform.vendor), cs = [...new Set(a.map(codeOf))].sort(), b = a.filter(p => codeOf(p) === vform.code), po = b.find(p => p.id === vform.po), ds = po ? po.draws.filter(billable) : [], d = ds.find(x => x.id === vform.line), amt = num(vform.amount) || 0;
        const opt = (v, t, on) => `<option value="${esc(v)}"${on ? " selected" : ""}>${esc(t)}</option>`, sel = (k, name, o) => `<label class="cc-field">${name}<select data-vf="${k}"><option value="">Pick one</option>${o}</select></label>`;
        return `<div class="pm-form"><div>
            ${sel("vendor", "Vendor", vs.map(v => opt(v, v, v === vform.vendor)).join(""))}${sel("code", "Cost code", cs.map(c => opt(c, c, c === vform.code)).join(""))}${sel("po", "Building", b.map(p => opt(p.id, `${place(p)}, ${p.po_number}`, p.id === vform.po)).join(""))}${sel("line", "Draw it goes on", ds.map(x => opt(x.id, drawName(x), x.id === vform.line)).join(""))}
            <label class="cc-field">What changed<textarea rows="2" maxlength="1000" data-vf="what">${esc(vform.what)}</textarea></label>
            <label class="cc-field">Amount. Use a minus sign to take money off<input type="text" inputmode="text" data-vf="amount" value="${esc(vform.amount)}" placeholder="$0"></label>
            <fieldset><legend>Comes out of</legend>${[["contingency", `Hard cost contingency${cont === null ? " (not set yet)" : ` (${usd(cont)} left)`}`], ["owner", "The owner adds money"]].map(([k, t]) => `<label class="pm-radio"><input type="radio" name="vfMoney" data-vf="money" value="${k}"${vform.money === k ? " checked" : ""}><span>${t}</span></label>`).join("")}</fieldset>
            <p class="pm-msg" id="vfErr" role="alert"></p><div class="cc-actions pm-wide-s"><button type="button" class="auth-button" data-pp="vpo-go">Send to vendor to sign</button><button type="button" class="auth-button auth-button--secondary" data-pp="vpo-no">Cancel</button></div>
        </div><div id="vfWhat">${vpoEffect(po, d, amt)}</div></div>`;
    }
    function vpoEffect(po, d, amt) {
        if (!po || !d) return `<section class="pm-box"><h3>What it changes</h3><p class="pm-soft">Pick the building and the draw to see the PO before and after.</p></section>`;
        const pct = Number(d.pct), nf = (cents(d.full) + cents(amt)) / 100, nh = held(nf, pct), ret = po.draws.find(x => x.retention), nr = ret ? (cents(ret.net) - cents(d.held) + cents(nh)) / 100 : 0;
        return `<section class="pm-box"><h3>What it changes on ${esc(po.po_number)}</h3><p class="pm-soft">${esc(place(po))}</p><table class="pm-table pm-keep"><thead><tr><th scope="col"></th><th scope="col" class="n">Before</th><th scope="col" class="n">After</th></tr></thead><tbody>
            ${po.draws.map(x => { const after = x.id === d.id ? (cents(nf) - cents(nh)) / 100 : x.retention ? nr : x.net; return `<tr><th scope="row">${x.step} ${esc(x.name)}</th><td class="n">${usd(x.net)}</td><td class="n">${cents(after) === cents(x.net) ? usd(after) : `<b>${usd(after)}</b>`}</td></tr>`; }).join("")}</tbody>
            <tfoot><tr><th scope="row">Total</th><td class="n">${usd(po.total)}</td><td class="n">${usd((cents(po.total) + cents(amt)) / 100)}</td></tr></tfoot></table><p class="pm-soft">Only this building changes. ${pct ? `${pct}% is held in retainage, like every other draw.` : ""} Nothing changes until the vendor signs.</p></section>`;
    }

    /* ---------- drawing and clicks ---------- */
    function draw() {
        if (!S) return;
        const a = $("posRoot"), b = $("payRoot"), c = $("vpoRoot"), old = $("poRoot"), sov = sovId && S.sovs.find(s => s.id === sovId), po = poId && (S.building || []).find(p => p.id === poId);
        if (a) { a.innerHTML = po ? poView(po) : sov ? sovView(sov) : listView(); if (old) { old.hidden = !!(po || sov) || !S.pos.some(p => p.kind === "manual" || (p.kind === "contract" && p.prs.length)); } }
        if (b) b.innerHTML = payView();
        if (c) c.innerHTML = vpoView();
    }
    const goTab = t => window.AccountingTabs && window.AccountingTabs.show(t);
    async function openPo(id) { poId = id; sovId = ""; hist = null; goTab("po"); draw(); scrollUp($("posRoot")); const { data, error } = await sb().rpc("po_history", { p_po: id }); hist = error ? [] : data; if (poId === id) draw(); }
    const scrollUp = el => { const y = el.getBoundingClientRect().top - 110; if (y < 0) window.scrollBy(0, y); };
    async function tell(body) { try { await sb().functions.invoke("vendor-admin", { body }); } catch (e) { console.warn("[pos] email:", e); } }
    async function busy(b, err, fn) {
        const t = b.textContent; b.disabled = true; b.textContent = "Saving";
        try { await fn(); } catch (e) { console.error("[pos]", e); const el = $(err); if (el) el.textContent = e.message || "That didn't save. Try again."; else toast(e.message || "That didn't save. Try again.", "error"); }
        finally { if (b.isConnected) { b.disabled = false; b.textContent = t; } }
    }
    async function call(fn, args) { const { data, error } = await sb().rpc(fn, args); if (error) throw error; return data; }
    const reload = () => window.ProjectPO.reload();
    async function decide(b, id, what, note, over) {
        await busy(b, `er_${id}`, async () => {
            await call("draw_decide", { p_id: id, p_decision: what, p_note: note || null, p_override: !!over });
            asking = null; toast({ approve: "Approved.", reject: "Sent back to the vendor.", explain: "Sent to the vendor.", paid: "Marked paid." }[what]);
            if (what !== "approve") tell({ action: "pay_request_notify", pay_request_id: id });
            await reload();
        });
    }

    async function click(b) {
        const a = b.dataset.pp, id = b.dataset.id;
        if (["back", "po", "sov", "void-no"].includes(a)) voiding = false;
        if (a === "void-on") { voiding = true; draw(); $("vdNote").focus(); }
        else if (a === "void-no") draw();
        else if (a === "void-go") {
            const note = $("vdNote").value.trim(), all = !!(document.querySelector('input[name="vdAll"]:checked') || {}).value;
            if (!note) { $("vdErr").textContent = "Say why first."; $("vdNote").focus(); return; }
            await busy(b, "vdErr", async () => { const r = await call("po_void", { p_po: id, p_note: note, p_all: all }); voiding = false; poId = ""; toast(`${plural(r.count, "PO")} voided.`); tell({ action: "po_voided", po_id: id }); await reload(); scrollUp($("posRoot")); });
        }
        else if (a === "unvoid") { if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Put it back? Click again"; return; } await busy(b, "vdMsg", async () => { await call("po_unvoid", { p_po: id }); toast("The PO is back."); tell({ action: "po_voided", po_id: id }); await reload(); }); }
        else if (a === "undo-go") { const t = $("ppNote").value.trim(); if (!t) { $(`er_${id}`).textContent = "Say why first."; $("ppNote").focus(); return; } await busy(b, `er_${id}`, async () => { await call("pay_undo_paid", { p_id: id, p_note: t }); asking = null; toast("Undone. It's back in Ready to pay."); tell({ action: "pay_undone", pay_request_id: id }); await reload(); }); }
        else if (a === "back") { poId = ""; sovId = ""; draw(); }
        else if (a === "more") { limit += 100; draw(); }
        else if (a === "po") openPo(id);
        else if (a === "sov") { sovId = id; poId = ""; draw(); scrollUp($("posRoot")); }
        else if (a === "make") await busy(b, "", async () => { const r = await window.SovFromBids.create({ projectId: project.id, companyId: Number(id) }); sovId = r.po.id; await reload(); scrollUp($("posRoot")); });
        else if (a === "edit") window.ProjectPO.edit(id);
        else if (a === "send") await busy(b, "ppMsg", async () => {
            const r = await sb().from("purchase_orders").update({ status: "sov_sent", sov_sent_at: new Date().toISOString(), sov_sent_by_name: (window.Draws.me() || {}).full_name || "Staff" }).eq("id", id).in("status", ["draft_sov", "sov_sent"]).select("id");
            if (r.error) throw r.error; if (!r.data.length) throw new Error("The vendor already answered. Reload the page.");
            toast("Sent. The vendor reviews it in their portal."); tell({ action: "po_notify", po_id: id, event: "sov_sent" }); await reload();
        });
        else if (a === "post") await busy(b, "ppMsg", async () => { const r = await call("po_post", { p_sov: id }); toast(`${plural(r.count, "PO")} posted, ${usd(r.total)}.`); tell({ action: "pos_posted", sov_id: id }); sovId = ""; await reload(); });
        else if (a === "ptab") { P.tab = id; limit = 60; asking = null; draw(); }
        else if (a === "approve") decide(b, id, "approve");
        else if (a === "reject" || a === "explain" || a === "undo") { asking = { id, kind: a }; draw(); $("ppNote").focus(); }
        else if (a === "ask-no") { asking = null; draw(); }
        else if (a === "reject-go" || a === "explain-go") { const t = $("ppNote").value.trim(); if (!t) { $(`er_${id}`).textContent = "Write a note first."; $("ppNote").focus(); return; } decide(b, id, a.split("-")[0], t); }
        else if (a === "paid") { const ck = $(`ck_${id}`).value.trim(), ov = $(`ov_${id}`); if (!ck) { $(`er_${id}`).textContent = "Enter the check number."; $(`ck_${id}`).focus(); return; } if (ov && !ov.checked) { $(`er_${id}`).textContent = "Their insurance has expired. Check the box to pay anyway."; return; } decide(b, id, "paid", ck, ov && ov.checked); }
        else if (a === "vpo-new") { vform = { vendor: "", code: "", po: "", line: "", what: "", amount: "", money: cont === null ? "owner" : "contingency" }; vmsg = ""; draw(); }
        else if (a === "vpo-on" || a === "vpo-line") {
            const p = (S.building || []).find(x => x.id === id || x.draws.some(d => d.id === id)), d = p.draws.find(x => x.id === id) || p.draws.find(billable);
            vform = { vendor: p.vendor, code: codeOf(p), po: p.id, line: d ? d.id : "", what: d && d.state === "wrong_amount" ? d.vendor_note || "" : "", amount: "", money: cont === null ? "owner" : "contingency" }; vmsg = ""; goTab("vpos"); draw(); scrollUp($("vpoRoot"));
        } else if (a === "vpo-no") { vform = null; draw(); }
        else if (a === "vpo-go") {
            const amt = num(vform.amount), er = t => { $("vfErr").textContent = t; };
            if (!vform.line) return er("Pick the vendor, cost code, building and draw."); if (!vform.what.trim()) return er("Say what changed."); if (!amt) return er("Enter the amount, like 6,400.");
            await busy(b, "vfErr", async () => { const r = await call("vpo_make", { p_line: vform.line, p_amount: amt, p_what: vform.what, p_money: vform.money }); vmsg = `${vpoNo(r.number)} sent to ${vform.vendor} to sign.`; vform = null; tell({ action: "vpo_notify", vpo_id: r.id }); await reload(); });
        } else if (a === "vpo-cancel") { if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Cancel it? Click again"; return; } await busy(b, "", async () => { await call("vpo_cancel", { p_id: id }); vmsg = "Canceled."; await reload(); }); }
    }

    function wire() {
        ["posRoot", "payRoot", "vpoRoot"].forEach(r => {
            const el = $(r); if (!el) return;
            el.addEventListener("click", e => { const b = e.target.closest("[data-pp]"); if (b && !b.disabled) { e.preventDefault(); click(b); } });
            el.addEventListener("change", e => {
                const d = e.target.dataset;
                if (d.pf && d.pf !== "q") { F[d.pf] = e.target.value; limit = 60; draw(); }
                else if (d.pr) { P[d.pr] = e.target.value; limit = 60; draw(); }
                else if (d.vf && (e.target.tagName === "SELECT" || e.target.type === "radio")) { vform[d.vf] = e.target.value; if (d.vf === "vendor") Object.assign(vform, { code: "", po: "", line: "" }); if (d.vf === "code") Object.assign(vform, { po: "", line: "" }); if (d.vf === "po") vform.line = ""; draw(); const n = $("vpoRoot").querySelector(e.target.type === "radio" ? `[data-vf="money"][value="${vform.money}"]` : `[data-vf="${d.vf}"]`); if (n) n.focus({ preventScroll: true }); }
            });
            el.addEventListener("input", e => {
                const d = e.target.dataset;
                if (d.pf === "q") { F.q = e.target.value; limit = 60; const p = e.target.selectionStart; draw(); const n = $("posRoot").querySelector('[data-pf="q"]'); n.focus(); n.setSelectionRange(p, p); }
                else if (d.vf && e.target.tagName !== "SELECT" && e.target.type !== "radio") { vform[d.vf] = e.target.value; if (d.vf === "amount") { const po = (S.building || []).find(p => p.id === vform.po); $("vfWhat").innerHTML = vpoEffect(po, po && po.draws.find(x => x.id === vform.line), num(vform.amount) || 0); } }
            });
        });
    }

    window.addEventListener("project-po:loaded", async e => {
        S = e.detail.data; can = e.detail.can || {};
        if (!project || !S) return;
        try { await extra(); } catch (err) { console.warn("[pos]", err); }
        const v = document.querySelector('[data-acct-tab="vpos"]'); if (v) { v.hidden = !S.building; const n = (S.building || []).reduce((t, p) => t + p.vpos.filter(x => x.status === "sent").length, 0), c = $("acctVpoCount"); if (c) { c.textContent = n; c.hidden = !n; } }
        // The tab counts what this person can act on, paying included.
        const b = $("acctPrCount"), more = (S.building || []).flatMap(p => p.draws).filter(d => d.state === "approved" && has("po.mark_paid")).length;
        if (b && S.building) { b.textContent = (Number(b.dataset.old) || 0) + more; b.hidden = !Number(b.textContent); }
        if (window.AccountingTabs) window.AccountingTabs.refreshFromHash();
        draw();
    });
    window.addEventListener("project-shell:ready", e => { project = e.detail && e.detail.project; });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire); else wire();
    window.ProjectPOs = { openPo };
})();
