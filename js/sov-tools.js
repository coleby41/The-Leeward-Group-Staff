/* SOV tools for the PO page (js/project-po.js):
   - parse():        reads Leeward's Exhibit B workbook into SOV groups
   - matchTemplate(): finds the saved draw template for a cost code
   - releases():     one row per building per draw, each with its own number
   - exhibitPdf():   Exhibit B in the workbook's layout                    */
(function () {
    "use strict";

    const XLSX_URL = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    const PDFMAKE = "https://cdn.jsdelivr.net/npm/pdfmake@0.3.10/build/pdfmake.min.js";
    const PDFMAKE_FONTS = "https://cdn.jsdelivr.net/npm/pdfmake@0.3.10/build/vfs_fonts.js";
    const r2 = n => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
    const isNum = v => typeof v === "number" && Number.isFinite(v);
    const text = v => (v == null ? "" : String(v).replace(/\u00a0/g, " ").trim());
    const usd = n => (Number(n) || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });

    function loadScript(src) {
        return new Promise((resolve, reject) => {
            const s = document.createElement("script");
            s.src = src; s.onload = resolve;
            s.onerror = () => reject(new Error("Couldn't load " + src));
            document.head.appendChild(s);
        });
    }

    /* ---------- Excel workbook -> groups ---------- */
    async function parse(file) {
        if (!window.XLSX) await loadScript(XLSX_URL);
        const wb = window.XLSX.read(await file.arrayBuffer(), { type: "array" });
        for (const name of wb.SheetNames) {
            const out = parseGrid(window.XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: true }));
            if (out.groups.length) return out;
        }
        throw new Error("Couldn't find any draws. The sheet needs \"Qty Bldg\" boxes with Draw 1, Draw 2… rows, like Exhibit B.");
    }

    function splitTitle(title, scope) {
        let t = title.replace(/\s+/g, " ").trim(), numbers = "";
        const m = t.match(/[\s(]*(?:bldgs?\.?|buildings?)?\s*((?:\d+\s*[,&]\s*)+\d+)\s*\)?\s*$/i);
        if (m) { numbers = m[1].split(/\D+/).filter(Boolean).join(", "); t = t.slice(0, m.index).replace(/[\s\-–—(]+$/, ""); }
        // "Type 1 Building" is only a building type, so the scope comes from the sheet's heading.
        const left = t.replace(/\b(building|bldg|type|one|two|three|four|five|six|seven|eight|nine|ten|[a-h]|\d+)\b/gi, "").replace(/[^a-z]/gi, "");
        if (!left) return { name: scope, type: t, numbers };
        const parts = t.split(/\s+[-–—]\s+/);
        if (parts.length > 1) return { name: parts.slice(0, -1).join(" - "), type: parts[parts.length - 1], numbers };
        return { name: t, type: "", numbers };
    }

    function parseGrid(grid) {
        const rows = grid.map(r => r || []);
        const groups = [], warnings = [];
        let heading = [], contractSum = null;
        const headRow = rows.find(r => r.some(c => /schedule of values/i.test(text(c))));
        if (headRow) heading = text(headRow.find(c => /schedule of values/i.test(text(c)))).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        const at = heading.findIndex(h => /schedule of values/i.test(h));
        const vendor = at >= 0 ? heading[at + 1] || "" : "", scope = at >= 0 ? heading[at + 2] || "" : "";

        rows.forEach(r => r.forEach((c, i) => {
            const t = text(c);
            if (contractSum == null && /^(contract sum|project total|contract total)/i.test(t)) {
                const m = t.match(/\$?\s*([\d,]+(?:\.\d+)?)\s*$/);
                if (m && /\d/.test(m[1])) contractSum = Number(m[1].replace(/,/g, ""));
                else { const n = r.slice(i + 1).find(isNum); if (n != null) contractSum = n; }
            }
        }));

        const starts = [];
        rows.forEach((r, i) => { const q = r.findIndex(c => /^qty\.?\s*bldg/i.test(text(c))); if (q >= 0) starts.push({ i, q }); });
        starts.forEach(({ i, q }, n) => {
            const block = rows.slice(i, n + 1 < starts.length ? starts[n + 1].i : rows.length);
            const title = text(block[0].find(c => text(c) && !/^qty/i.test(text(c))));
            const firstDraw = block.findIndex(r => r.some(c => /^draw\s*\d+$/i.test(text(c))));
            if (firstDraw < 0) return;
            const head = block.slice(1, firstDraw);
            const col = re => { for (const r of head) { const c = r.findIndex(v => re.test(text(v))); if (c >= 0) return c; } return -1; };
            const cFull = col(/^full/i), cRet = col(/^reten|^retain/i);
            if (cFull < 0) { warnings.push(`"${title}": couldn't find the Full Draw column.`); return; }
            const headPct = cRet >= 0 ? head.map(r => r[cRet]).find(v => isNum(v) && v > 0 && v < 1) : null;
            const g = { ...splitTitle(title, scope), qty: 1, retention: false, steps: [] };

            block.slice(firstDraw).forEach(r => {
                const d = r.findIndex(c => /^draw\s*\d+$/i.test(text(c)));
                if (d < 0) return;
                const desc = text(r.slice(d + 1).find(c => typeof c === "string" && text(c)));
                if (!isNum(r[cFull])) { if (/reten|retain/i.test(desc)) g.retention = true; return; }
                const full = r2(r[cFull]), ret = cRet >= 0 && isNum(r[cRet]) ? r[cRet] : 0;
                // The sheet rounds retention to the dollar, so the heading's % wins when it's within $1.
                const pct = !ret ? 0 : headPct && Math.abs(full * headPct - ret) <= 1 ? r2(headPct * 100) : full ? r2(ret / full * 100) : 0;
                g.steps.push({ description: desc || `Draw ${g.steps.length + 1}`, per_building_amount: full, retainage_pct: pct });
            });
            if (!g.steps.length) return;

            const qty = block.slice(1).map(r => r[q]).find(v => isNum(v) && v >= 1 && Number.isInteger(v));
            if (qty) g.qty = qty; else warnings.push(`"${title}": no building quantity found, so it was set to 1.`);
            if (g.numbers && g.numbers.split(",").length !== g.qty) { warnings.push(`"${title}": lists ${g.numbers.split(",").length} buildings but the quantity is ${g.qty}.`); g.numbers = ""; }

            const steps = r2(g.steps.reduce((s, x) => s + x.per_building_amount, 0));
            const foot = block.slice(firstDraw).filter(r => !r.some(c => /^draw\s*\d+$/i.test(text(c))));
            const extended = foot.map(r => r.slice(q + 1).find(isNum)).find(v => v != null);
            const price = head.map(r => r.slice(0, cFull).find(v => isNum(v) && v > 1)).find(v => v != null);
            if (price != null && r2(price) !== steps) {
                const off = r2(price - steps), last = g.steps[g.steps.length - 1];
                if (Math.abs(off) <= 1) { last.per_building_amount = r2(last.per_building_amount + off); warnings.push(`"${title}": draws were off by ${usd(off)} from rounding, so the last draw takes it.`); }
                else warnings.push(`"${title}": draws add up to ${usd(steps)}, but the sheet's price is ${usd(price)}.`);
            }
            g.perBuilding = r2(g.steps.reduce((s, x) => s + x.per_building_amount, 0));
            g.total = r2(g.perBuilding * g.qty);
            if (extended != null && r2(extended) !== g.total) warnings.push(`"${title}": ${usd(g.perBuilding)} × ${g.qty} is ${usd(g.total)}, but the sheet says ${usd(extended)}.`);
            groups.push(g);
        });

        const total = r2(groups.reduce((s, g) => s + g.total, 0));
        if (contractSum != null && r2(contractSum) !== total) warnings.push(`The groups add up to ${usd(total)}, but the sheet's contract sum is ${usd(contractSum)}.`);
        const rates = groups.flatMap(g => g.steps.map(s => s.retainage_pct)).filter(p => p > 0);
        const retainage = rates.length ? rates.sort((a, b) => rates.filter(x => x === b).length - rates.filter(x => x === a).length)[0] : 0;
        return { vendor, scope, groups, total, contractSum, retainage, warnings };
    }

    const norm = s => String(s || "").toLowerCase().replace(/\b(llc|inc|co|corp|company|the)\b/g, "").replace(/[^a-z0-9]/g, "");
    function matchVendor(name, vendors) {
        const n = norm(name); if (!n) return null;
        return vendors.find(v => norm(v.Name) === n) || vendors.find(v => { const x = norm(v.Name); return x.length > 4 && (x.includes(n) || n.includes(x)); }) || null;
    }

    // "Type 1 Building" and "Building Type One" are the same type.
    const WORDS = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10" };
    const typeKey = s => String(s || "").toLowerCase().replace(/[a-z]+/g, w => WORDS[w] || w).split(/[^a-z0-9]+/).filter(w => w && !/^(building|buildings|bldg|bldgs|type)$/.test(w)).sort().join(" ");
    function matchArea(g, areas) {
        const k = typeKey(g.type); if (!k) return null;
        const hits = (areas || []).filter(a => typeKey(a.name) === k && (Number(a.building_count) || 1) === g.qty);
        return hits.length === 1 ? hits[0] : null;
    }

    /* ---------- template for a cost code ---------- */
    const trade = s => norm(String(s || "").replace(/turn\s*-?\s*key/gi, ""));
    function matchTemplate(templates, code, name) {
        const list = (templates || []).filter(t => ((t.body || {}).steps || []).length).sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
        return (code && list.find(t => t.body.cost_code === code)) || (trade(name) && list.find(t => !t.body.cost_code && trade(t.name) === trade(name))) || null;
    }
    // Splits a price by the template's %. The last draw takes whatever rounding leaves.
    function splitByTemplate(total, body) {
        const steps = body.steps || [];
        let left = r2(total);
        return steps.map((st, i) => {
            const amt = i === steps.length - 1 ? left : r2(total * Number(st.pct || 0) / 100);
            left = r2(left - amt);
            return { description: st.description, per_building_amount: amt, retainage_pct: st.retainage_pct ?? null };
        });
    }

    /* ---------- one number per building per draw ---------- */
    const bldgKey = b => (/^\d+$/.test(b) ? b.padStart(2, "0") : b.toUpperCase());
    function releases(po, groups, labelsOf) {
        const count = new Map(), out = [];
        let unnumbered = false;
        groups.forEach(g => {
            labelsOf(g.numbers, g.qty).forEach(label => {
                const site = !label, real = /^Bldg [^#]/.test(label);
                if (!site && !real) unnumbered = true;
                g.lines.forEach(line => {
                    let number = "";
                    if (site || real) {
                        const n = (count.get(label) || 0) + 1; count.set(label, n);
                        number = `${po.po_number}${real ? "-B" + bldgKey(label.slice(5)) : ""}-D${n}`;
                    }
                    out.push({ number, label, group: g, line });
                });
            });
        });
        const order = b => { const m = b.match(/\d+/); return m && !b.includes("#") ? Number(m[0]) : Infinity; };
        out.sort((a, b) => { const x = order(a.label), y = order(b.label); return x === y ? 0 : x - y; });
        return { rows: out, unnumbered };
    }

    /* ---------- Exhibit B ---------- */
    function exhibitDoc(info, groups) {
        const right = (t, o) => ({ text: t, alignment: "right", ...o });
        const mid = (t, o) => ({ text: t, alignment: "center", ...o });
        const pctText = n => `${Math.round(n * 1000) / 1000}%`;
        const content = [mid(`${info.owner} Exhibit "B" Schedule of Values`, { fontSize: 14, bold: true }), mid(info.vendor, { fontSize: 11, bold: true, margin: [0, 2, 0, 0] })];
        if (info.scope) content.push(mid(info.scope, { fontSize: 11, bold: true }));
        let sum = 0;
        groups.forEach((g, gi) => {
            const steps = g.lines.filter(l => !l.is_retention), hasRet = g.lines.some(l => l.is_retention);
            const per = r2(steps.reduce((s, l) => s + l.per, 0)), total = r2(steps.reduce((s, l) => s + l.total, 0)); sum = r2(sum + total);
            const rates = [...new Set(steps.map(l => l.pct))];
            let held = 0;
            const body = [
                [{ text: [g.name, g.type].filter(Boolean).join(" - ") + (g.numbers ? ` (Bldgs ${g.numbers})` : ""), colSpan: 6, bold: true, alignment: "center", fontSize: 11 }, {}, {}, {}, {}, {}, mid("Qty Bldg", { bold: true }), mid("Total", { bold: true })],
                ["", g.note ? { text: g.note, italics: true } : "", right(usd(per), { bold: true }), mid("Full Draw", { bold: true }), mid(rates.length === 1 ? `Retention ${pctText(rates[0])}` : "Retention", { bold: true }), mid("Draw Less Retention", { bold: true }), "", ""]
            ];
            steps.forEach((l, i) => {
                const ret = r2(l.per * l.pct / 100); held = r2(held + ret);
                body.push([`Draw ${i + 1}`, l.description, right(per ? pctText(l.per / per * 100) : ""), right(usd(l.per)), right(ret ? usd(ret) : "-"), right(usd(r2(l.per - ret))), "", ""]);
            });
            if (hasRet) body.push([`Draw ${steps.length + 1}`, "Retainage", "", "", "", right(usd(held)), "", ""]);
            body.push([{ text: `${[g.type || "", g.name].filter(Boolean).join(" ")}`, colSpan: 5, bold: true }, {}, {}, {}, {}, right(usd(per), { bold: true }), mid(String(g.qty), { bold: true }), right(usd(total), { bold: true })]);
            content.push({ table: { widths: [38, "*", 58, 62, 62, 66, 36, 72], body, dontBreakRows: true }, layout: { hLineWidth: (i, n) => (i === 0 || i === 1 || i >= n.table.body.length - 1 ? 0.8 : 0.3), vLineWidth: i => (i === 0 || i === 6 || i === 8 ? 0.8 : 0), hLineColor: () => "#555", vLineColor: () => "#555" }, margin: [0, gi ? 12 : 18, 0, 0], unbreakable: groups.length > 1 && steps.length < 15 });
        });
        content.push(right([{ text: "Contract Sum     ", bold: true }, { text: usd(sum), bold: true }], { fontSize: 12, margin: [0, 18, 0, 0] }));
        return { pageSize: "LETTER", pageMargins: [36, 40, 36, 48], defaultStyle: { fontSize: 8.5 }, content,
            footer: (p, n) => ({ columns: [{ text: `${info.po}${info.draft ? " · draft, not accepted yet" : ""} · page ${p} of ${n}`, color: "#666" }, right("Int: __________      Int: __________")], fontSize: 8, margin: [36, 14, 36, 0] }) };
    }
    async function exhibitPdf(info, groups) {
        if (!window.pdfMake) await loadScript(PDFMAKE);
        if (!window.pdfMake.vfs || !Object.keys(window.pdfMake.vfs).length) await loadScript(PDFMAKE_FONTS);
        return window.pdfMake.createPdf(exhibitDoc(info, groups)).getBlob();
    }

    window.SovTools = { parse, parseGrid, matchVendor, matchArea, matchTemplate, splitByTemplate, releases, exhibitDoc, exhibitPdf };
})();
