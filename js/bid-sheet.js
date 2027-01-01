// The bid sheet: every cost code with the bids that came in, grouped by part of the project.
// Accept a bid, split it by building type, send it back, or buy it turn-key / labor + material.
// project-bids.js loads the data and hands it over; saving goes through the bid-invites function.
(function () {
    "use strict";

    const esc = s => { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML.replace(/"/g, "&quot;"); };
    const cents = n => Math.round((Number(n) || 0) * 100), r2 = n => cents(n) / 100;
    const usd = n => { const v = r2(n), c = v % 1 !== 0; return (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: c ? 2 : 0, maximumFractionDigits: 2 }); };
    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const WAITING = ["sent", "viewed", "bidding"], LIVE = ["asked", "works", "new_price"];
    const SECTIONS = [["site_work", "Site Work"], ["hardscape", "Hardscape & Landscape"], ["amenities", "Amenities"], ["general", "Whole job"], ["building", "Buildings"]];
    const FILTERS = [["all", "All"], ["ready", "Ready to accept"], ["waiting", "Waiting on bids"], ["ours", "Using our number"], ["done", "Accepted"]];

    let A = null, root = null, wired = false;
    let asks = [], ways = [], both = new Map(), vendorCount = null, ready = true;
    let open = "", compare = "", filter = "all", part = "", search = "", picks = new Map(), wayPick = new Map(), wayWho = new Map(), confirmBox = null, backFor = null, msg = "";

    const mult = a => (a.kind === "building" ? Number(a.building_count) || 0 : 1);
    const label = c => A.codeLabel(c);
    const sideOf = c => (/turn/i.test((both.get(c) || {}).name || label(c)) ? "tk" : "lm");
    const tradeOf = c => (both.get(c) || {}).trade || null;
    const pkgFor = c => A.packages.find(p => p.status !== "draft" && p.status !== "closed" && (p.cost_codes || []).length === 1 && p.cost_codes[0] === c)
        || A.packages.find(p => p.status === "closed" && (p.cost_codes || []).length === 1 && p.cost_codes[0] === c) || null;
    const areasFor = (c, p) => (p && p.area_ids && p.area_ids.length ? A.areas.filter(a => p.area_ids.includes(a.id)) : A.budgetAreas(c)).filter(a => mult(a) > 0);
    const invs = p => (p ? A.invites.filter(i => i.package_id === p.id) : []);
    const price = (i, a, c) => { const p = A.prices.find(x => x.invite_id === i.id && x.area_id === a.id && x.cost_code === c); return p && Number(p.amount) > 0 ? Number(p.amount) : null; };
    const line = (a, c) => A.lines.find(l => l.area_id === a.id && l.cost_code === c) || null;
    const ours = (a, c) => { const l = line(a, c); return l && Number(l.budget) > 0 ? Number(l.budget) : null; };
    const live = p => (p ? asks.filter(k => k.package_id === p.id && LIVE.includes(k.status)) : []);
    const wayOf = (trade, a) => (ways.find(w => w.trade === trade && w.area_id === a.id) || {}).way || null;

    // Everything about one cost code. `only` limits the money to one section's areas.
    function look(c, only) {
        const p = pkgFor(c), all = areasFor(c, p), at = only ? all.filter(a => only.includes(a)) : all, list = invs(p), trade = tradeOf(c);
        const counted = at.filter(a => !trade || (wayOf(trade, a) || "tk") === sideOf(c));
        const bids = list.filter(i => ["bid_received", "awarded", "not_selected"].includes(i.status) && all.some(a => price(i, a, c)));
        const good = bids.filter(i => i.status !== "bid_received" || !i.sent_back_at);
        const no = list.filter(i => i.status === "not_bidding").length, wait = list.filter(i => WAITING.includes(i.status)).length, back = bids.filter(i => i.status === "bid_received" && i.sent_back_at).length;
        const total = (i, as) => as.reduce((s, a) => s + cents(price(i, a, c)) * mult(a), 0) / 100;
        const full = good.filter(i => all.every(a => price(i, a, c))).sort((x, y) => total(x, all) - total(y, all));
        const our = counted.length ? counted.reduce((s, a) => s + cents(ours(a, c)) * mult(a), 0) / 100 : 0, hasOurs = counted.some(a => ours(a, c));
        const replies = !p ? (vendorCount ? (vendorCount.get(c) ? `${plural(vendorCount.get(c), "vendor")}, not sent yet` : "No vendors with this code") : "Not sent yet")
            : [bids.length ? `${plural(bids.length, "bid")} in` : "", no ? (!bids.length && !wait ? (no === 1 ? "The vendor said No" : no === 2 ? "Both said No" : `All ${no} said No`) : `${no} No`) : "", wait ? `${wait} waiting` : "", back ? `${back} sent back` : ""].filter(Boolean).join(", ") || "Not sent yet";
        let st = "ours", say = hasOurs ? "Our number" : "Needs a number", n = our;
        const won = a => { const l = line(a, c), w = l && l.winner_invite_id ? list.find(i => i.id === l.winner_invite_id) : null; if (w) return w; return list.some(i => A.lines.some(x => x.winner_invite_id === i.id)) ? null : list.find(i => i.status === "awarded") || null; };
        if (p && p.status === "awarded") {
            st = "done"; say = "Accepted bid";
            n = counted.reduce((s, a) => { const w = won(a), v = w ? price(w, a, c) : ours(a, c); return s + cents(v) * mult(a); }, 0) / 100;
            if (!at.some(a => won(a))) { st = "ours"; say = "Nobody got this part, our number"; }
        } else if (p && p.status === "closed") { say = "Closed"; }
        else if (live(p).length) { const ks = live(p); st = ks.every(k => k.status !== "asked") ? "ready" : "waiting"; say = st === "ready" ? "Vendors answered, ready to accept" : "Asking the vendors"; n = ks.reduce((s, k) => s + (k.new_lines || k.lines).filter(l => counted.some(a => a.id === l.area_id)).reduce((t, l) => t + cents(l.amount) * (Number(l.qty) || 1), 0), 0) / 100; }
        else if (good.length) {
            st = "ready";
            if (full.length) { n = total(full[0], counted); say = full.length + back > 1 || wait ? "Lowest bid, ready to accept" : "Ready to accept"; }
            else { n = counted.reduce((s, a) => { const v = good.map(i => price(i, a, c)).filter(Boolean); return s + cents(v.length ? Math.min(...v) : ours(a, c)) * mult(a); }, 0) / 100; say = "Nobody priced all of it"; }
        } else if (back) { st = "waiting"; say = "Sent back, waiting on the vendor"; }
        else if (wait) { st = "waiting"; say = hasOurs ? "Our number until a bid comes in" : "Waiting on bids"; }
        else if (p || (vendorCount && !vendorCount.get(c))) say = hasOurs ? "Our number, still need a vendor" : "Needs a number and a vendor";
        const off = at.length && !counted.length;
        if (off) { say = `Not counted, buying ${trade.toLowerCase()} ${sideOf(c) === "tk" ? "labor + material" : "turn-key"}`; if (at.some(a => wayOf(trade, a))) st = "done"; n = 0; }
        else if (trade && st !== "done" && !at.every(a => wayOf(trade, a))) say = st === "ready" ? "Ready, compare both ways" : say;
        return { c, p, all, at, counted, bids, good, full, total, list, no, wait, back, replies, st, say, n, off, our, hasOurs, won, trade };
    }

    function sections() {
        const codes = [...new Set([...A.visibleCodes(), ...A.packages.filter(p => p.status !== "draft" && (p.cost_codes || []).length === 1).map(p => p.cost_codes[0])])].sort(A.codeSort);
        return SECTIONS.map(([kind, name]) => {
            const mine = A.areas.filter(a => a.kind === kind && mult(a) > 0);
            const rows = mine.length ? codes.map(c => ({ c, r: look(c, mine) })).filter(x => x.r.at.length && (x.r.p || A.included(x.c) || x.r.hasOurs)).map(x => x.r) : [];
            return { kind, name: kind === "building" && mine.length ? `Buildings, ${mine.map(a => a.name).join(" and ").replace(/ and (?=.* and )/g, ", ")}` : name, rows };
        }).filter(s => s.rows.length);
    }

    const num = v => { const t = String(v ?? "").replace(/[$,\s]/g, ""); return t === "" ? null : /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : NaN; };
    const facts = a => (a.kind === "building" ? `${a.name}, ${plural(a.building_count, "building")}` : a.name);

    /* ---------- one cost code, opened up ---------- */
    function pickFor(r) {
        if (!picks.has(r.c)) {
            const m = {}; r.all.forEach(a => { const best = r.full[0] || r.good.filter(i => price(i, a, r.c)).sort((x, y) => price(x, a, r.c) - price(y, a, r.c))[0]; if (best && price(best, a, r.c)) m[a.id] = best.id; });
            picks.set(r.c, m);
        }
        return picks.get(r.c);
    }

    function askedPanel(r) {
        const ks = live(r.p), t = k => (k.new_lines || k.lines).reduce((s, l) => s + cents(l.amount) * (Number(l.qty) || 1), 0) / 100, all = ks.every(k => k.status !== "asked");
        const round = asks.filter(k => k.round_id === ks[0].round_id), sum = r2(round.reduce((s, k) => s + t(k), 0)), best = !r.trade && r.full.length ? r.total(r.full[0], r.all) : null;
        const name = k => (A.invites.find(i => i.id === k.invite_id) || {}).company_name || "Vendor", what = k => [...new Set(k.lines.map(l => (A.areas.find(a => a.id === l.area_id) || {}).name))].join(", ");
        return `<table class="pm-table"><thead><tr><th scope="col">Vendor</th><th scope="col">Answer</th><th scope="col" class="n">Total</th></tr></thead><tbody>
            ${round.map(k => `<tr><th scope="row">${esc(name(k))}, ${esc(what(k))}${r.trade ? `<br><span class="pm-soft">${esc(k.lines.map(l => l.cost_code + " " + label(l.cost_code)).filter((x, i, l) => l.indexOf(x) === i).join(", "))}</span>` : ""}</th><td class="${k.status === "asked" ? "pm-soft" : k.status === "new_price" ? "pm-ours" : "cc-good"}">${k.status === "asked" ? "Waiting for an answer" : k.status === "works" ? "Price works" : `New price, was ${usd(k.lines.reduce((s, l) => s + cents(l.amount) * (Number(l.qty) || 1), 0) / 100)}`}</td><td class="n"><b>${usd(t(k))}</b></td></tr>`).join("")}
            </tbody><tfoot><tr><th scope="row">Split total</th><td></td><td class="n">${usd(sum)}</td></tr></tfoot></table>
            ${best ? `<p class="pm-soft">${sum < best ? `${all ? "Still " : ""}${usd(best - sum)} less than giving it all to ${esc(r.full[0].company_name)} (${usd(best)}).` : sum === best ? `The same as giving it all to ${esc(r.full[0].company_name)}.` : `<b class="cc-warn">${usd(sum - best)} more than giving it all to ${esc(r.full[0].company_name)} (${usd(best)}).</b>`}</p>` : ""}
            ${A.can.accept ? `<div class="cc-actions pm-wide-s"><button type="button" class="auth-button" data-bs="split-accept" data-id="${ks[0].round_id}" ${all ? "" : "disabled"}>Accept the split</button><button type="button" class="auth-button auth-button--secondary" data-bs="split-cancel" data-id="${ks[0].round_id}">Go back to one vendor</button></div>${all ? "" : `<p class="pm-soft">You can accept once everyone has answered. Nothing is awarded yet.</p>`}` : ""}`;
    }

    function outcome(r) {
        const m = pickFor(r), ids = [...new Set(Object.values(m))], name = id => (r.list.find(i => i.id === id) || {}).company_name;
        const sum = r.all.reduce((s, a) => { const i = r.list.find(x => x.id === m[a.id]); return s + (i ? cents(price(i, a, r.c)) * mult(a) : 0); }, 0) / 100, missing = r.all.filter(a => !m[a.id]);
        const n = r.all.reduce((s, a) => s + (a.kind === "building" ? mult(a) : 0), 0), mine = r.all.filter(a => m[a.id]).reduce((s, a) => s + cents(ours(a, r.c)) * mult(a), 0) / 100;
        const who = !ids.length ? "Pick who gets it" : ids.length === 1 ? missing.length ? `${name(ids[0])} gets ${r.all.filter(a => m[a.id]).map(a => a.name).join(" and ")}` : `${name(ids[0])} gets ${n ? `all ${plural(n, "building")}` : "all of it"}` : `Split: ${ids.map(id => `${name(id)} gets ${r.all.filter(a => m[a.id] === id).map(a => a.name).join(" and ")}`).join(", ")}`;
        // A vendor who bid on everything but only gets some of it has to confirm the price first.
        const split = ids.some(id => { const i = r.list.find(x => x.id === id); return r.all.some(a => m[a.id] !== id && price(i, a, r.c)); });
        return { m, ids, sum, missing, who, split, diff: mine ? r2(mine - sum) : null };
    }

    function detail(r) {
        const c = r.c, can = A.canManage, openPkg = r.p && r.p.status === "open", cols = r.bids, pickable = A.can.accept && openPkg && !live(r.p).length && !r.trade && r.good.length;
        const head = `<div class="pm-top"><div style="display:block"><h3>${esc(c)} ${esc(label(c))}</h3><p class="pm-soft">${esc(r.replies)}${r.p && r.p.due_at ? `. Bids ${new Date(r.p.due_at) < new Date() ? "were due" : "are due"} ${new Date(r.p.due_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}</p></div><button type="button" class="cc-link" data-bs="close">Close</button></div>`;
        let body = "";
        if (cols.length) {
            const o = outcome(r);
            body += `<div class="bs-scroll"><table class="pm-table bs-pick"><thead><tr><th scope="col">${r.all.some(a => a.kind === "building") ? "Building type" : "Part"}</th>${cols.map(i => `<th scope="col"><span>${esc(i.company_name)}</span>${i.status === "awarded" ? `<small class="cc-good">Accepted</small>` : i.sent_back_at && i.status === "bid_received" ? `<small class="cc-warn">Sent back</small>` : ""}</th>`).join("")}</tr></thead><tbody>
                ${r.all.map(a => `<tr><th scope="row">${esc(facts(a))}${ours(a, c) ? `<br><span class="pm-soft">Our number ${usd(ours(a, c))}</span>` : ""}</th>${cols.map(i => {
                    const v = price(i, a, c), won = r.p.status === "awarded" && r.won(a) === i, ok = pickable && v && r.good.includes(i);
                    const inner = v ? `<b>${usd(v * mult(a))}</b>${mult(a) > 1 ? `<small>${usd(v)} each</small>` : ""}` : `<span class="pm-soft">Not priced</span>`;
                    return `<td data-v="${esc(i.company_name)}" class="${won || (ok && o.m[a.id] === i.id) ? "is-on" : ""}">${ok ? `<label><input type="radio" name="bs_${esc(c)}_${a.id}" data-bp="${esc(c)}" data-area="${a.id}" value="${i.id}"${o.m[a.id] === i.id ? " checked" : ""} aria-label="${esc(i.company_name)}, ${esc(a.name)}, ${usd(v * mult(a))}"><span>${inner}</span></label>` : `<span class="bs-cell">${inner}</span>`}</td>`; }).join("")}</tr>`).join("")}
                <tr class="bs-sum"><th scope="row">Whole cost code</th>${cols.map(i => { const some = r.all.some(a => !price(i, a, c)); return `<td data-v="${esc(i.company_name)}"><span class="bs-cell"><b>${usd(r.total(i, r.all))}</b>${some ? `<small class="cc-warn">Only part of it</small>` : ""}</span></td>`; }).join("")}</tr>
                <tr class="bs-act"><th scope="row"><span class="cc-sr">Their proposal</span></th>${cols.map(i => `<td data-v="${esc(i.company_name)}">${i.proposal_file_id && A.files.has(String(i.proposal_file_id)) ? `<button type="button" class="cc-link" data-bs="file" data-id="${esc(i.proposal_file_id)}">View proposal</button>` : ""}${i.bid_notes ? `<p class="pm-soft">"${esc(i.bid_notes)}"</p>` : ""}${i.sent_back_at && i.status === "bid_received" ? `<p class="pm-soft">You asked: "${esc(i.sent_back_note)}"</p>` : A.can.back && openPkg && i.status === "bid_received" && !live(r.p).length ? `<button type="button" class="cc-link" data-bs="back" data-id="${i.id}">Send it back</button>` : ""}</td>`).join("")}</tr>
                </tbody></table></div>`;
            if (r.full.length > 1 && pickable && r.all.length > 1) body = `<div class="pm-tools">${r.full.slice(0, 6).map(i => `<button type="button" class="pm-tool" data-bs="all" data-id="${i.id}" aria-pressed="${o.ids.length === 1 && o.ids[0] === i.id && !o.missing.length}">All to ${esc(i.company_name)}</button>`).join("")}</div>` + body;
            if (backFor && cols.some(i => i.id === backFor)) body += sendBackForm();
            else if (live(r.p).length) body += askedPanel(r);
            else if (r.trade && openPkg) body += `<div class="bs-out"><div><strong>Priced turn-key and labor + material</strong><p class="pm-soft">Compare both ways before you accept. The budget only counts one.</p></div><button type="button" class="auth-button" data-bs="compare" data-id="${esc(r.trade)}">Compare both ways</button></div>`;
            else if (pickable) body += `<div class="bs-out"><div><strong>${esc(o.who)}</strong><p class="bs-big">${usd(o.sum)}</p><p class="pm-soft">${o.split ? "Each vendor confirms their price first. Nothing is awarded yet." : o.ids.length > 1 ? "They only priced their own part, so there's nothing else to ask." : o.ids.length ? "Nothing else to ask." : ""}${o.diff ? ` ${usd(Math.abs(o.diff))} ${o.diff > 0 ? "under" : "over"} our number.` : ""}${o.missing.length && o.ids.length ? ` ${esc(o.missing.map(a => a.name).join(" and "))} stays at our number.` : ""}</p></div>
                <button type="button" class="auth-button" data-bs="${o.split ? "ask" : "accept"}" ${o.ids.length ? "" : "disabled"}>${o.split ? `Ask ${o.ids.length === 2 ? "both vendors" : o.ids.length === 1 ? "the vendor" : "the vendors"}` : o.ids.length > 1 ? "Accept these bids" : "Accept this bid"}</button></div>`;
        }
        const others = r.list.filter(i => !r.bids.includes(i));
        if (others.length) body += `<div class="bs-others"><h4>Everyone else</h4>${others.map(i => `<p><b>${esc(i.company_name)}</b><span class="pm-soft">${esc(i.status === "not_bidding" ? `Said No${i.decline_note ? `: "${i.decline_note}"` : ""}` : A.status[i.status] || i.status)}</span>${can && openPkg && WAITING.includes(i.status) ? `<button type="button" class="cc-link" data-bs="remind" data-id="${i.id}">Remind</button>` : ""}</p>`).join("")}</div>`;
        const locked = r.p && r.p.status === "awarded";
        const box = `<div class="bs-ours"><h4>Our number${r.all.some(a => a.kind === "building") ? " for one building" : ""}</h4><div>${r.all.map(a => `<label class="cc-field">${esc(a.name)}<input type="text" inputmode="decimal" data-bo="${esc(c)}" data-area="${a.id}" value="${ours(a, c) ? esc(ours(a, c).toLocaleString("en-US", { maximumFractionDigits: 2 })) : ""}" placeholder="$0"${A.can.own && !locked ? "" : " disabled"}></label>`).join("")}</div><p class="pm-soft">${locked ? "A bid was accepted, so the budget uses that." : "The budget uses this until you accept a bid."}</p></div>`;
        const acts = can && (!r.p || openPkg) ? `<div class="cc-actions"><button type="button" class="auth-button auth-button--secondary" data-bs="add">Type in a bid we got</button>${A.canSend ? `<button type="button" class="auth-button auth-button--secondary" data-bs="invite">${r.p ? "Invite more vendors" : "Send it out to bid"}</button>` : ""}</div>` : "";
        return `<div class="bs-detail" data-code="${esc(c)}">${head}${body}${box}${acts}<p class="pm-msg" id="bsMsg" role="alert">${esc(msg)}</p></div>`;
    }

    // A vendor sends one proposal for everything, so all of their open bids go back together.
    function sendBackForm() {
        const i = A.invites.find(x => x.id === backFor), mine = theirs(i);
        return `<div class="pm-box"><h3>Send it back to ${esc(i.company_name)}</h3><table class="pm-table pm-keep"><tbody>${mine.map(x => { const c = x.pkg.cost_codes[0]; return `<tr><th scope="row">${esc(x.pkg.name)}</th><td class="n">${usd(x.bid_amount)}</td></tr>`; }).join("")}</tbody></table>
            <label class="cc-field">What needs fixing? The vendor sees this<textarea id="bsWhy" rows="3" maxlength="1000"></textarea></label>
            <p class="pm-soft">Their prices stay saved. They upload a new proposal and send it again. You can't accept this bid until they do.</p>
            <div class="cc-actions pm-wide-s"><button type="button" class="auth-button" data-bs="back-go">Send back to vendor</button><button type="button" class="auth-button auth-button--secondary" data-bs="back-no">Cancel</button></div></div>`;
    }
    const theirs = i => A.invites.filter(x => x.status === "bid_received" && !x.sent_back_at && (i.company_id != null ? String(x.company_id) === String(i.company_id) : x.company_name === i.company_name) && x.proposal_file_id === i.proposal_file_id)
        .map(x => ({ ...x, pkg: A.packages.find(p => p.id === x.package_id) })).filter(x => x.pkg && x.pkg.status === "open" && (x.id === i.id || x.proposal_file_id) && !live(x.pkg).some(k => k.invite_id === x.id));

    /* ---------- turn-key or labor + material ---------- */
    const trades = () => [...new Set([...both.values()].map(b => b.trade))].sort();
    function compareData(trade) {
        const codes = [...both].filter(([, b]) => b.trade === trade).map(([c]) => c).sort(A.codeSort), rs = codes.map(c => look(c));
        const areas = A.areas.filter(a => rs.some(r => r.all.includes(a)));
        const way = { tk: rs.filter(r => sideOf(r.c) === "tk"), lm: rs.filter(r => sideOf(r.c) === "lm") };
        // Who's picked for each code; the lowest full bid to start with.
        const who = r => { const k = wayWho.get(r.c), i = r.good.find(x => x.id === k) || r.full[0] || r.good[0] || null; return i; };
        const cell = (side, a) => { let sum = 0, bad = "", est = false; const bits = way[side].map(r => { const i = who(r), v = i ? price(i, a, r.c) : null, o = v == null ? ours(a, r.c) : null; if (v == null && o == null) { bad = `Need ${/labor/i.test(label(r.c)) ? "the labor price" : /material|mtl/i.test(label(r.c)) ? "the material price" : "a price"}`; return null; } if (v == null) est = true; sum += cents(v ?? o) * mult(a); return usd((v ?? o) * mult(a)) + (v == null ? " (our number)" : ""); }); const some = way[side].some(r => { const i = who(r); return i && price(i, a, r.c); }); return { sum: sum / 100, bad: bad || (some ? "" : "No bids yet"), bits, est }; };
        return { trade, rs, areas, way, who, cell, done: areas.length > 0 && areas.every(a => wayOf(trade, a)), asked: rs.flatMap(r => live(r.p)) };
    }
    function comparePanel(trade) {
        const d = compareData(trade), m = wayPick.get(trade) || {}, n = d.areas.reduce((s, a) => s + (a.kind === "building" ? mult(a) : 0), 0);
        d.areas.forEach(a => { if (!m[a.id]) { const w = wayOf(trade, a), t = d.cell("tk", a), l = d.cell("lm", a); m[a.id] = w || (t.bad && !l.bad ? "lm" : l.bad ? "tk" : l.sum < t.sum ? "lm" : "tk"); } });
        wayPick.set(trade, m);
        const used = [...new Set(d.areas.map(a => m[a.id]))], mix = used.length > 1, total = d.areas.reduce((s, a) => s + cents(d.cell(m[a.id], a).sum), 0) / 100, blocked = d.areas.map(a => d.cell(m[a.id], a).bad).find(Boolean);
        const whole = w => d.areas.some(a => d.cell(w, a).bad) ? null : d.areas.reduce((s, a) => s + cents(d.cell(w, a).sum), 0) / 100, other = used[0] === "tk" ? "lm" : "tk", alt = mix ? null : whole(other);
        const can = A.can.accept && !d.done && !d.asked.length, vend = r => r.good.length ? `<label class="bs-who"><span>${esc(r.c)}</span><select data-bw="${esc(r.c)}" aria-label="Vendor for ${esc(r.c)}"${can ? "" : " disabled"}>${r.good.map(i => `<option value="${i.id}"${d.who(r) === i ? " selected" : ""}>${esc(i.company_name)}</option>`).join("")}</select></label>` : `<label class="bs-who"><span>${esc(r.c)}</span><em class="pm-soft">${r.hasOurs ? "Our number" : esc(r.replies)}</em></label>`;
        const cellH = (a, w, name) => { const x = d.cell(w, a), on = m[a.id] === w; return `<td data-v="${name}" class="${on ? "is-on" : ""}">${can && !x.bad ? `<label><input type="radio" name="bw_${esc(trade)}_${a.id}" data-by="${esc(trade)}" data-area="${a.id}" value="${w}"${on ? " checked" : ""} aria-label="${esc(a.name)}, ${name}, ${usd(x.sum)}"><span><b>${usd(x.sum)}</b>${w === "lm" && x.bits.length > 1 ? `<small>${esc(x.bits.join(" + "))}</small>` : x.est ? "<small>Our number</small>" : ""}</span></label>` : `<span class="bs-cell">${x.bad ? `<span class="pm-soft">${esc(x.bad)}</span>` : `<b>${usd(x.sum)}</b>`}</span>`}</td>`; };
        const lines = chosen(trade, d, m), vendors = [...new Set(lines.map(l => l.invite_id))], conf = needsAsk(lines);
        return `<section class="bs-detail" data-trade="${esc(trade)}"><div class="pm-top"><h3>${esc(trade)}</h3>${can && !d.areas.some(a => d.cell("tk", a).bad) && !d.areas.some(a => d.cell("lm", a).bad) && d.areas.length > 1 ? `<div class="pm-tools"><button type="button" class="pm-tool" data-bs="way-all" data-v="tk" aria-pressed="${!mix && used[0] === "tk"}">All turn-key</button><button type="button" class="pm-tool" data-bs="way-all" data-v="lm" aria-pressed="${!mix && used[0] === "lm"}">All labor + material</button></div>` : ""}</div>
            <div class="bs-scroll"><table class="pm-table bs-pick"><thead><tr><th scope="col">${n ? "Building type" : "Part"}</th><th scope="col"><span>Turn-key</span>${d.way.tk.map(vend).join("")}</th><th scope="col"><span>Labor + material</span>${d.way.lm.map(vend).join("")}</th></tr></thead><tbody>
            ${d.areas.map(a => `<tr><th scope="row">${esc(facts(a))}</th>${cellH(a, "tk", "Turn-key")}${cellH(a, "lm", "Labor + material")}</tr>`).join("")}
            <tr class="bs-sum"><th scope="row">${n ? `All ${plural(n, "building")}` : "All of it"}</th>${["tk", "lm"].map(w => `<td data-v="${w === "tk" ? "Turn-key" : "Labor + material"}"><span class="bs-cell"><b>${whole(w) == null ? "" : usd(whole(w))}</b></span></td>`).join("")}</tr></tbody></table></div>
            ${d.asked.length ? askedPanel(d.rs.find(r => live(r.p).length)) : d.done ? `<p class="pm-soft"><b class="cc-good">Decided.</b> The budget counts ${mix ? "each part the way you picked" : used[0] === "tk" ? "turn-key" : "labor + material"}. The other way is closed.</p>` : `
            <div class="bs-out"><div><strong>${mix ? "Split: some parts each way" : `${used[0] === "tk" ? "Turn-key" : "Labor + material"} for ${n ? `all ${plural(n, "building")}` : "all of it"}`}</strong><p class="bs-big">${blocked ? esc(blocked) : usd(total)}</p>
                <p class="pm-soft">${blocked ? "Half a price would look like the cheap one, so it can't be accepted yet. Type our number for the missing part, or wait for a bid." : `${alt == null ? "" : alt === total ? `The same as ${other === "tk" ? "turn-key" : "labor + material"}. ` : `${usd(Math.abs(alt - total))} ${total < alt ? "less" : "more"} than ${other === "tk" ? "turn-key" : "labor + material"}. `}${conf ? "Each vendor confirms their price for only their buildings. Nothing is awarded yet." : `The budget will use ${usd(total)}, and the other way closes.`}`}</p></div>
                ${A.can.accept ? `<button type="button" class="auth-button" data-bs="way-go" ${blocked || !lines.length ? "disabled" : ""}>${conf ? `Ask ${vendors.length === 1 ? "the vendor" : vendors.length === 2 ? "both vendors" : "the vendors"}` : "Accept this"}</button>` : ""}</div>
            <p class="pm-soft">Until you pick, the budget uses our turn-key number.</p>`}<p class="pm-msg" role="alert">${compare === trade ? esc(msg) : ""}</p></section>`;
    }
    function chosen(trade, d, m) { return d.areas.flatMap(a => d.way[m[a.id]].map(r => { const i = d.who(r); return i && price(i, a, r.c) ? { package_id: r.p.id, invite_id: i.id, area_id: a.id, cost_code: r.c } : null; })).filter(Boolean); }
    // They priced more than they're getting, so the price may change.
    const needsAsk = lines => lines.some(l => A.prices.some(p => p.invite_id === l.invite_id && p.cost_code === l.cost_code && Number(p.amount) > 0 && !lines.some(k => k.invite_id === p.invite_id && k.area_id === p.area_id && k.cost_code === p.cost_code)));

    /* ---------- the page ---------- */
    function draw() {
        if (!root || !A) return;
        if (compare) {
            const t = trades();
            root.innerHTML = `<div class="pm">${confirmHtml()}<div><button type="button" class="cc-link" data-bs="compare-off">Back to the bid sheet</button><h2>Turn-key or labor + material</h2><p class="pm-soft">You asked for prices both ways on these. Vendors only see the codes they were asked to price. The budget counts one way, never both.</p></div>${t.map(comparePanel).join("")}</div>`;
            focusConfirm(); return;
        }
        const secs = sections(), every = secs.flatMap(s => s.rows), total = every.reduce((s, r) => s + cents(r.n), 0) / 100, q = search.trim().toLowerCase();
        const count = f => (f === "all" ? every.length : every.filter(r => r.st === f).length);
        const show = r => (filter === "all" || r.st === filter || r.c === open) && (!q || `${r.c} ${label(r.c)} ${r.list.map(i => i.company_name).join(" ")}`.toLowerCase().includes(q));
        const sect = secs.filter(s => !part || s.kind === part).map(s => ({ ...s, shown: s.rows.filter(show) })).filter(s => s.shown.length);
        let opened = false;
        root.innerHTML = `<div class="pm">${confirmHtml()}
            <div class="pm-top"><div style="display:block"><span class="pm-soft">Total so far</span><p class="bs-big">${usd(total)}</p></div>${trades().length ? `<button type="button" class="auth-button auth-button--secondary" data-bs="compare" data-id="">Compare turn-key with labor + material</button>` : ""}</div>
            ${ready ? "" : `<p class="pm-warn">Run <b>supabase-bid-sheet.sql</b> in Supabase to turn on splits, sending a bid back and pricing both ways.</p>`}
            <div class="bs-find"><div class="cc-pills" role="group" aria-label="Show">${FILTERS.map(([k, n]) => `<button type="button" class="cc-pill" data-bs="filter" data-id="${k}" aria-pressed="${filter === k}">${n} ${count(k)}</button>`).join("")}</div>
                <select data-bf="part" aria-label="Part of the project"><option value="">All parts</option>${secs.map(s => `<option value="${s.kind}"${part === s.kind ? " selected" : ""}>${esc(s.name)}</option>`).join("")}</select>
                <input type="search" data-bf="search" value="${esc(search)}" placeholder="Search codes or vendors" aria-label="Search codes or vendors"></div>
            ${sect.map(s => `<section class="cc-list"><div class="pm-top"><h2>${esc(s.name)}</h2><strong class="bs-sub">${usd(s.rows.reduce((t, r) => t + cents(r.n), 0) / 100)}</strong></div>
                <table class="pm-table bs-rows"><thead><tr><th scope="col">Cost code</th><th scope="col">Vendor replies</th><th scope="col" class="n">Number used</th><th scope="col">Status</th></tr></thead><tbody>
                ${s.shown.map(r => { const on = open === r.c && !opened; if (on) opened = true; return `<tr class="${on ? "is-open" : ""}"><th scope="row"><button type="button" class="cc-link" data-bs="open" data-id="${esc(r.c)}" aria-expanded="${on}">${esc(r.c)} ${esc(label(r.c))}</button></th><td class="pm-soft">${esc(r.replies)}</td><td class="n"><b>${r.off ? "" : r.n ? usd(r.n) : "None yet"}</b></td><td class="${r.off ? "pm-soft" : { done: "cc-good", ready: "bs-ready", waiting: "pm-soft", ours: "pm-ours" }[r.st]}">${esc(r.say)}</td></tr>${on ? `<tr class="bs-open"><td colspan="4">${detail(look(r.c))}</td></tr>` : ""}`; }).join("")}
                </tbody></table></section>`).join("") || `<p class="pm-empty">${every.length ? "Nothing matches." : "No cost codes on this project yet."}</p>`}</div>`;
        focusConfirm();
    }

    function confirmHtml() {
        const b = confirmBox; if (!b) return "";
        const list = A.names(b.win), lose = b.lose;
        return `<div class="popup-overlay" id="bsConfirm"><div class="popup workbook-popup" role="dialog" aria-modal="true" aria-labelledby="bsConfirmH"><h2 id="bsConfirmH">${esc(b.title)}</h2><p class="bs-big">${usd(b.total)}</p><p class="auth-inline-copy">${esc(b.text)}</p>
            <div class="auth-form"><label class="pm-radio"><input type="checkbox" id="bsWin" checked><span>Email ${esc(list)} that they got it, and ask for their COI</span></label>
            ${lose.length ? `<label class="pm-radio"><input type="checkbox" id="bsLose" checked><span>Send ${esc(A.names(lose))} a friendly thank-you</span></label>` : ""}
            <div id="bsTpl"></div><p class="auth-message error" id="bsErr" role="alert"></p></div>
            <div class="popup-buttons"><button type="button" class="auth-button auth-button--secondary" data-bs="confirm-no">Back</button><button type="button" class="auth-button" data-bs="confirm-go">Accept</button></div></div></div>`;
    }
    const focusConfirm = () => { const b = root.querySelector('[data-bs="confirm-go"]'); document.body.classList.toggle("popup-active", !!b || !!document.querySelector(".popup-overlay:not(.hidden)")); if (b && !root.contains(document.activeElement)) b.focus(); };

    const say = t => { msg = t; draw(); };
    async function send(body, done) { const r = await A.call({ project_id: A.project.id, ...body }); if (r.error) return r; const f = (r.data || {}).failed || []; msg = ""; A.toast(f.length ? `${done} But the email to ${f.map(x => x.company_name).join(", ")} didn't send.` : done, f.length ? "error" : "success"); return r; }
    async function busy(b, fn) { const t = b.textContent; b.disabled = true; b.textContent = "Saving"; try { await fn(); } catch (e) { console.error("[bid sheet]", e); say(e.message || "That didn't save. Try again."); } finally { if (b.isConnected) { b.disabled = false; b.textContent = t; } } }
    async function refresh() { picks = new Map(); wayPick = new Map(); await A.load(); }

    function askConfirm(body, lines, total, title) {
        const pk = new Set(lines.map(l => l.package_id)), win = new Set(lines.map(l => l.invite_id));
        if (body.way) { const used = new Set(Object.values(body.way.picks)); both.forEach((v, c) => { const p = pkgFor(c); if (v.trade === body.way.trade && !used.has(sideOf(c)) && p && p.status === "open") pk.add(p.id); }); }
        const names = l => [...new Set(l.map(i => i.company_name))];
        confirmBox = { body, total, title, win: names(A.invites.filter(i => win.has(i.id))), lose: names(A.invites.filter(i => pk.has(i.package_id) && i.status === "bid_received" && !win.has(i.id))).filter(n => !A.invites.some(i => win.has(i.id) && i.company_name === n)), text: "This goes into the budget right away. You can't undo it from here." };
        draw();
    }

    async function click(b) {
        const a = b.dataset.bs, id = b.dataset.id, box = b.closest("[data-code]"), c = box ? box.dataset.code : "", tr = b.closest("[data-trade]"), trade = tr ? tr.dataset.trade : "";
        if (a === "open") { open = open === id ? "" : id; msg = ""; backFor = null; draw(); const e = root.querySelector(`[data-bs="open"][data-id="${CSS.escape(id)}"]`); if (e) { e.focus({ preventScroll: true }); const y = e.getBoundingClientRect().top; if (y < 90) window.scrollBy(0, y - 110); } }
        else if (a === "close") { const was = open; open = ""; backFor = null; msg = ""; draw(); const e = root.querySelector(`[data-bs="open"][data-id="${CSS.escape(was)}"]`); if (e) e.focus(); }
        else if (a === "filter") { filter = id; draw(); }
        else if (a === "compare") { compare = id || trades()[0]; msg = ""; draw(); const e = root.querySelector(`[data-trade="${CSS.escape(compare)}"]`); window.scrollTo(0, 0); if (id && e) { const y = e.getBoundingClientRect().top; window.scrollBy(0, y - 110); } }
        else if (a === "compare-off") { compare = ""; msg = ""; draw(); }
        else if (a === "file") A.openFile(A.files.get(String(id)));
        else if (a === "all") { const r = look(c), m = {}; r.all.forEach(x => { m[x.id] = id; }); picks.set(c, m); draw(); }
        else if (a === "remind") await busy(b, async () => { const i = A.invites.find(x => x.id === id); const r = await A.call({ action: "remind", invite_ids: [id] }); if (r.error) throw new Error(r.error); A.toast(`Reminder sent to ${i.company_name}.`); await A.load(); });
        else if (a === "add") A.addBid(c);
        else if (a === "invite") A.goInvites(c);
        else if (a === "back") { backFor = id; draw(); const t = root.querySelector("#bsWhy"); if (t) t.focus(); }
        else if (a === "back-no") { backFor = null; draw(); }
        else if (a === "back-go") {
            const why = root.querySelector("#bsWhy").value.trim(), i = A.invites.find(x => x.id === backFor);
            if (!why) { root.querySelector("#bsWhy").focus(); const m = root.querySelector("#bsMsg"); m.textContent = "Tell the vendor what needs fixing."; return; }
            await busy(b, async () => { const r = await send({ action: "send_back", invite_ids: theirs(i).map(x => x.id), note: why }, `Sent back to ${i.company_name}.`); if (r.error) { root.querySelector("#bsMsg").textContent = r.error; return; } backFor = null; await refresh(); });
        } else if (a === "accept" || a === "ask") {
            const r = look(c), o = outcome(r), lines = r.all.filter(x => o.m[x.id]).map(x => ({ package_id: r.p.id, invite_id: o.m[x.id], area_id: x.id, cost_code: c }));
            if (a === "accept") askConfirm({ lines }, lines, o.sum, `Accept ${A.names([...new Set(o.ids.map(i => r.list.find(x => x.id === i).company_name))])} for ${c} ${label(c)}?`);
            else await busy(b, async () => { const s = await send({ action: "split_ask", lines }, "We asked the vendors if their price still works."); if (s.error) return say(s.error); await refresh(); });
        } else if (a === "way-all") { const d = compareData(trade), m = {}; d.areas.forEach(x => { m[x.id] = b.dataset.v; }); wayPick.set(trade, m); compare = trade; draw(); }
        else if (a === "way-go") {
            compare = trade; const d = compareData(trade), m = wayPick.get(trade), lines = chosen(trade, d, m), way = { trade, picks: Object.fromEntries(d.areas.map(x => [x.id, m[x.id]])) };
            if (needsAsk(lines)) await busy(b, async () => { const s = await send({ action: "split_ask", lines, way }, "We asked the vendors if their price still works."); if (s.error) return say(s.error); await refresh(); });
            else askConfirm({ lines, way }, lines, d.areas.reduce((s, x) => s + cents(d.cell(m[x.id], x).sum), 0) / 100, `Buy ${trade.toLowerCase()} ${Object.values(m).every(x => x === "tk") ? "turn-key" : Object.values(m).every(x => x === "lm") ? "labor + material" : "both ways, by building type"}?`);
        } else if (a === "split-accept") {
            const ks = asks.filter(k => k.round_id === id), lines = ks.flatMap(k => k.lines.map(l => ({ package_id: k.package_id, invite_id: k.invite_id, area_id: l.area_id, cost_code: l.cost_code })));
            askConfirm({ round_id: id, way: ks[0].way || undefined }, lines, ks.reduce((s, k) => s + (k.new_lines || k.lines).reduce((t, l) => t + cents(l.amount) * (Number(l.qty) || 1), 0), 0) / 100, "Accept the split?");
        } else if (a === "split-cancel") await busy(b, async () => { const s = await send({ action: "split_cancel", round_id: id }, "Back to one vendor. Nothing was awarded."); if (s.error) return say(s.error); await refresh(); });
        else if (a === "confirm-no") { confirmBox = null; draw(); }
        else if (a === "confirm-go") {
            const body = { action: "accept", ...confirmBox.body, notify_winner: root.querySelector("#bsWin").checked, notify_others: !!(root.querySelector("#bsLose") || {}).checked };
            if (body.round_id) delete body.way;
            await busy(b, async () => {
                const r = await send(body, "Accepted.");
                if (r.error) { root.querySelector("#bsErr").textContent = r.error; if (r.code === "no_template" && window.CoiTemplate) window.CoiTemplate.mount(root.querySelector("#bsTpl"), { project: A.project, canManage: A.canManage, intro: "The email asks for the vendor's COI, and they can't upload it without the template." }); return; }
                confirmBox = null; document.body.classList.remove("popup-active");
                // Puts the accepted price in the budget and the difference in contingency.
                try { await window.supabaseClient.rpc("budget_sync_from_bids", { p_project: A.project.id }); } catch (e) { console.warn("[bid sheet] budget:", e); }
                await refresh();
            });
        }
    }

    function wire() {
        if (wired) return; wired = true;
        root.addEventListener("click", e => { const b = e.target.closest("[data-bs]"); if (b && !b.disabled) { e.preventDefault(); click(b); } });
        root.addEventListener("change", async e => {
            const t = e.target, d = t.dataset;
            if (d.bp) { const m = { ...picks.get(d.bp), [d.area]: t.value }; picks.set(d.bp, m); redraw(t); }
            else if (d.by) { wayPick.set(d.by, { ...wayPick.get(d.by), [d.area]: t.value }); redraw(t); }
            else if (d.bw) { wayWho.set(d.bw, t.value); const tr = tradeOf(d.bw); wayPick.delete(tr); redraw(t); }
            else if (d.bf === "part") { part = t.value; draw(); }
            else if (d.bo) { const v = num(t.value); if (Number.isNaN(v)) { root.querySelector("#bsMsg").textContent = "Type the number like 312,000."; return; } const next = document.activeElement && document.activeElement.dataset ? { ...document.activeElement.dataset } : {}; await A.saveOurs(d.bo, d.area, v); draw(); if (next.bo) { const n = root.querySelector(`[data-bo="${CSS.escape(next.bo)}"][data-area="${CSS.escape(next.area)}"]`); if (n) { n.focus(); n.select(); } } }
        });
        root.addEventListener("input", e => { if (e.target.dataset.bf !== "search") return; search = e.target.value; const p = e.target.selectionStart; draw(); const n = root.querySelector('[data-bf="search"]'); n.focus(); n.setSelectionRange(p, p); });
        document.addEventListener("keydown", e => { if (e.key === "Escape" && confirmBox) { confirmBox = null; draw(); } });
    }
    function redraw(t) { const d = { ...t.dataset }, v = t.value, key = Object.keys(d).map(k => `[data-${k}="${CSS.escape(d[k])}"]`).join(""); draw(); const n = [...root.querySelectorAll(t.tagName + key)].find(x => x.type !== "radio" || x.value === v); if (n) n.focus({ preventScroll: true }); }

    async function render(el, api, opts) {
        root = el; A = api; wire();
        if (opts && opts.code) { open = opts.code; filter = "all"; part = ""; search = ""; compare = ""; }
        const pid = A.project.id, db = window.supabaseClient;
        const [k, w, p, t] = await Promise.all([
            db.from("bid_split_asks").select("*").eq("project_id", pid).order("asked_at"), db.from("bid_way_picks").select("*").eq("project_id", pid),
            db.from("project_cost_codes").select("cost_code, name, both_ways").eq("project_id", pid).eq("included", true), vendorCount ? null : A.vendorCounts().catch(() => null),
        ]);
        ready = !k.error && !w.error; asks = k.data || []; ways = w.data || [];
        both = new Map((ready ? p.data || [] : []).filter(x => x.both_ways).map(x => [x.cost_code, { trade: x.both_ways, name: x.name }]));
        if (t) vendorCount = t;
        draw();
        if (opts && opts.code) { const e = root.querySelector(`[data-bs="open"][data-id="${CSS.escape(opts.code)}"]`); if (e) { const y = e.getBoundingClientRect().top; window.scrollBy(0, y - 120); } }
    }

    window.BidSheet = { render };
})();
