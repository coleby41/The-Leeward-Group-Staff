/* ===========================================================
   COI COVERAGE REPORT (2026-11-30) — Project docs › coi-coverage-plan.md
   Design: "COI Coverage Report" canvas (one project + all vendors).

   One PDF: a summary of every vendor's General Liability coverage against
   the days they were on site, then a copy of every certificate listed, in
   the same order. Coverage only, no dollar amounts.

     CoiReport.openProject(project)   Project › Accounts › Coverage report
     CoiReport.openAll()              Vendors › Generate a report › COI coverage
                                      (every vendor, Active projects only, every certificate)

   Preview → Print, Download, or Save. Save files the PDF (saveReport):
   one project → Files › 05 Contracts & Procurement › COI Vendor Report;
   all vendors → Company Files › 01 Company Insurance › COI Vendor Mass Report.

   Needs js/coi-coverage.js. Loads pdfmake and pdf-lib on demand.
=========================================================== */
(function () {
    "use strict";

    const PDFMAKE_URL = "https://cdn.jsdelivr.net/npm/pdfmake@0.3.10/build/pdfmake.min.js";
    const VFS_URL = "https://cdn.jsdelivr.net/npm/pdfmake@0.3.10/build/vfs_fonts.js";
    const PDF_LIB_URL = "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js";
    const LOGO = "/assets/logos/leewaed-logo.png";
    const RULE = "#1E76BD";

    const C = () => window.CoiCoverage;
    function db() { return window.supabaseClient; }
    function esc(str) { const d = document.createElement("div"); d.textContent = str ?? ""; return d.innerHTML; }
    function staff() {
        const p = window.currentSupabaseProfile || (() => { try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch (e) { return null; } })();
        return { id: p && (p.id ?? p.uid) != null ? String(p.id ?? p.uid) : null, name: (p && (p.full_name || p.username)) || "Staff" };
    }
    function toast(text, type) { if (typeof window.showToast === "function") window.showToast(text, { type: type || "success" }); }
    function fmt(day) { return C().fmt(day); }
    const range = (a, b) => (a === b ? fmt(a) : `${fmt(a)} – ${fmt(b)}`);

    function loadScript(url, ready) {
        if (ready()) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const s = document.createElement("script");
            s.src = url;
            s.onload = () => resolve();
            s.onerror = () => reject(new Error("A report library didn't load. Check your connection and try again."));
            document.head.appendChild(s);
        });
    }
    async function libs() {
        await loadScript(PDFMAKE_URL, () => typeof window.pdfMake !== "undefined");
        // The fonts register themselves when vfs_fonts.js runs; pages that already
        // load it (Vendors) have the script tag, others load it here once.
        if (!document.querySelector('script[src*="vfs_fonts.js"]')) await loadScript(VFS_URL, () => false).catch(() => {});
        await loadScript(PDF_LIB_URL, () => typeof window.PDFLib !== "undefined");
    }
    // PDF.js (same version as js/file-preview.js): the last try for a COI the
    // attaching library can't read. Draws its first page as a picture.
    const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build";
    async function pdfjs() {
        if (!window.pdfjsLib) await loadScript(`${PDFJS}/pdf.min.js`, () => Boolean(window.pdfjsLib));
        if (!window.pdfjsLib.GlobalWorkerOptions.workerSrc) window.pdfjsLib.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.js`;
        return window.pdfjsLib;
    }
    async function firstPagePicture(bytes) {
        const lib = await pdfjs();
        const doc = await lib.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
        try {
            const page = await doc.getPage(1);
            const size = page.getViewport({ scale: 1 });           // PDF points
            const view = page.getViewport({ scale: 2.5 });         // sharp enough to print
            const canvas = document.createElement("canvas");
            canvas.width = Math.ceil(view.width); canvas.height = Math.ceil(view.height);
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: ctx, viewport: view }).promise;
            const blob = await new Promise(r => canvas.toBlob(r, "image/png"));
            return { png: new Uint8Array(await blob.arrayBuffer()), width: size.width, height: size.height };
        } finally { doc.destroy(); }
    }

    async function logoDataUrl() {
        try {
            const res = await fetch(LOGO);
            if (!res.ok) return null;
            const blob = await res.blob();
            return await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.onerror = () => r(null); f.readAsDataURL(blob); });
        } catch (e) { return null; }
    }
    function reportId() {
        const d = new Date(); const p = n => String(n).padStart(2, "0");
        return `CCR-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    }

    /* ---------- one row per vendor per project ---------- */

    // certs: this vendor's certificates on this project. site: { from, to } or null.
    function rowResult(certs, site, exempt) {
        if (exempt) return { key: "exempt", label: "Exempt", listed: [] };
        if (!site) return { key: "nodates", label: "No work dates", listed: certs.filter(c => c.status === "verified").sort((a, b) => String(a.gl_effective_on).localeCompare(String(b.gl_effective_on))) };
        const overlapping = certs.filter(c => c.status === "verified" && C().isDay(c.gl_effective_on) && C().isDay(c.gl_expires_on)
            && c.gl_effective_on <= site.to && c.gl_expires_on >= site.from)
            .sort((a, b) => a.gl_effective_on.localeCompare(b.gl_effective_on));
        const cov = C().coverage(certs, site.from, site.to);
        if (cov.covered) return { key: "covered", label: "Covered", listed: overlapping, gaps: [] };
        const unverified = certs.some(c => c.status === "pending");
        return { key: "gap", label: overlapping.length ? "Gap" : unverified ? "Not verified" : "No certificate", listed: overlapping, gaps: cov.gaps };
    }

    // Who's on the project: awarded bids + vendors added by hand (not hidden).
    async function workingPairs(projectId) {
        const pk = await db().from("bid_packages").select("id, project_id, name").neq("status", "draft").then(r => r.data || []);
        const pkgs = projectId ? pk.filter(p => String(p.project_id) === String(projectId)) : pk;
        const pkgById = new Map(pkgs.map(p => [String(p.id), p]));
        const ids = pkgs.map(p => p.id);
        const [inv, asg] = await Promise.all([
            ids.length ? db().from("bid_invites").select("company_id, package_id").eq("status", "awarded").in("package_id", ids) : Promise.resolve({ data: [] }),
            (projectId ? db().from("vendor_project_assignments").select("company_id, project_id, scope, hidden").eq("project_id", projectId)
                : db().from("vendor_project_assignments").select("company_id, project_id, scope, hidden")),
        ]);
        const pairs = new Map();   // "company::project" → { company_id, project_id, scopes:Set }
        const add = (companyId, pid, scope) => {
            const k = `${companyId}::${pid}`;
            if (!pairs.has(k)) pairs.set(k, { company_id: Number(companyId), project_id: String(pid), scopes: new Set() });
            if (scope) pairs.get(k).scopes.add(scope);
        };
        (inv.data || []).forEach(r => { const p = pkgById.get(String(r.package_id)); if (p && r.company_id != null) add(r.company_id, p.project_id, p.name); });
        const hidden = new Set((asg.data || []).filter(a => a.hidden).map(a => `${a.company_id}::${a.project_id}`));
        (asg.data || []).forEach(a => { if (!a.hidden) add(a.company_id, a.project_id, a.scope); });
        // Vendors with an invoice on the project worked on it too (same as Accounts).
        const invRes = await (projectId
            ? db().from("project_invoices").select("vendor_id, project_id").eq("project_id", projectId)
            : db().from("project_invoices").select("vendor_id, project_id"));
        (invRes.data || []).forEach(r => { if (r.vendor_id != null && r.project_id) add(r.vendor_id, r.project_id, null); });
        hidden.forEach(k => pairs.delete(k));
        return [...pairs.values()];
    }

    // Invited on this project but never awarded (they never worked on it).
    async function invitedOnly(projectId, pairs) {
        const { data: pk } = await db().from("bid_packages").select("id").eq("project_id", projectId);
        const ids = (pk || []).map(p => p.id);
        if (!ids.length) return 0;
        const { data } = await db().from("bid_invites").select("company_id").in("package_id", ids);
        const onJob = new Set(pairs.map(p => p.company_id));
        return new Set((data || []).map(r => Number(r.company_id)).filter(id => id && !onJob.has(id))).size;
    }

    async function gather({ projectId, from, to }) {
        const pairs = await workingPairs(projectId);
        if (!pairs.length) return { rows: [], missing: [], skipped: projectId ? await invitedOnly(projectId, []) : 0 };
        const companyIds = [...new Set(pairs.map(p => p.company_id))];
        const projectIds = [...new Set(pairs.map(p => p.project_id))];
        const [certsRes, workRes, coRes, prRes] = await Promise.all([
            db().from("vendor_cois").select("*").in("company_id", companyIds),
            db().from("vendor_project_work").select("*").in("project_id", projectIds),
            db().from("Companies").select('id, Name, FriendlyName, "COIExempt", "COIExemptBy", "COIExemptAt"').in("id", companyIds),
            db().from("projects").select("id, name, project_code, site_address, site_city, site_state, site_zip").in("id", projectIds),
        ]);
        const err = certsRes.error || workRes.error || coRes.error || prRes.error;
        if (err) throw new Error(/vendor_cois|vendor_project_work|COIExemptBy/.test(err.message || "")
            ? "Run sql/supabase-coi-coverage-setup.sql in Supabase first." : err.message);
        const coBy = new Map((coRes.data || []).map(c => [Number(c.id), c]));
        const prBy = new Map((prRes.data || []).map(p => [String(p.id), p]));
        const workBy = new Map((workRes.data || []).map(w => [`${w.company_id}::${w.project_id}`, w]));
        const rows = [];
        const missing = [];
        pairs.forEach(pair => {
            const co = coBy.get(pair.company_id);
            const pr = prBy.get(pair.project_id);
            if (!co || !pr) return;
            const work = workBy.get(`${pair.company_id}::${pair.project_id}`) || null;
            const name = co.FriendlyName || co.Name || "Vendor";
            const base = { company: co, name, project: pr, scope: [...pair.scopes].join(", "), work };
            const certsAll = (certsRes.data || []).filter(c => Number(c.company_id) === pair.company_id && String(c.project_id) === pair.project_id);
            if (!work || !C().isDay(work.work_started_on)) {
                missing.push(base);
                // One project: everyone on the job goes in the table, even without work dates.
                if (projectId) rows.push({ ...base, site: null, certs: certsAll, result: rowResult(certsAll, null, Boolean(co.COIExempt)) });
                return;
            }
            const site = C().onSite(work, from, to);
            if (!site) return;   // not on site during this period
            const certs = (certsRes.data || []).filter(c => Number(c.company_id) === pair.company_id && String(c.project_id) === pair.project_id);
            rows.push({ ...base, site, certs, result: rowResult(certs, site, Boolean(co.COIExempt)) });
        });
        rows.sort((a, b) => a.name.localeCompare(b.name) || String(a.project.name).localeCompare(String(b.project.name)));
        missing.sort((a, b) => a.name.localeCompare(b.name));
        const skipped = projectId ? await invitedOnly(projectId, pairs) : 0;
        return { rows, missing, skipped };
    }

    // Supabase returns 1,000 rows at a time.
    async function all(table, columns, filter) {
        const out = [];
        for (let from = 0; ; from += 1000) {
            let q = db().from(table).select(columns).range(from, from + 999);
            if (filter) q = filter(q);
            const { data, error } = await q;
            if (error) throw error;
            out.push(...(data || []));
            if (!data || data.length < 1000) break;
        }
        return out;
    }

    // All-vendors report (Coleby, 2026-12-01): every vendor, checked on every
    // ACTIVE project they're on (Onboarding, On Hold, Completed and Archived
    // projects are left out). Vendors on no active project are still listed.
    // Every certificate on file is attached, first page only.
    async function gatherAllVendors() {
        let companies, certs, projects;
        try {
            [companies, certs, projects] = await Promise.all([
                all("Companies", 'id, Name, FriendlyName, "COIExempt", "COIExemptBy", "COIExemptAt"'),
                all("vendor_cois", "*"),
                all("projects", "id, name, project_code, status"),
            ]);
        } catch (err) {
            throw new Error(/vendor_cois|COIExemptBy/.test(err.message || "") ? "Run sql/supabase-coi-coverage-setup.sql in Supabase first." : err.message);
        }
        const active = projects.filter(p => String(p.status || "").toLowerCase() === "active");
        const activeIds = new Set(active.map(p => String(p.id)));
        const prBy = new Map(active.map(p => [String(p.id), p]));
        const pairs = (await workingPairs(null)).filter(p => activeIds.has(p.project_id));
        const work = active.length ? await all("vendor_project_work", "*", q => q.in("project_id", [...activeIds])) : [];
        const workBy = new Map(work.map(w => [`${w.company_id}::${w.project_id}`, w]));
        const certsBy = new Map();
        certs.forEach(c => { const k = Number(c.company_id); if (!certsBy.has(k)) certsBy.set(k, []); certsBy.get(k).push(c); });
        certsBy.forEach(list => list.sort((a, b) => String(a.gl_effective_on || a.uploaded_at).localeCompare(String(b.gl_effective_on || b.uploaded_at))));
        const pairsBy = new Map();
        pairs.forEach(p => { if (!pairsBy.has(p.company_id)) pairsBy.set(p.company_id, []); pairsBy.get(p.company_id).push(p); });

        const nameOf = co => co.FriendlyName || co.Name || "Vendor";
        const vendors = companies.slice().sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
        const rows = [];
        const attach = [];
        vendors.forEach(co => {
            const id = Number(co.id);
            const mine = certsBy.get(id) || [];
            const onJobs = (pairsBy.get(id) || []).sort((a, b) => String(prBy.get(a.project_id).name).localeCompare(String(prBy.get(b.project_id).name)));
            let firstRow = null;
            onJobs.forEach(pair => {
                const w = workBy.get(`${id}::${pair.project_id}`) || null;
                const site = C().onSite(w);
                const projCerts = mine.filter(c => String(c.project_id) === pair.project_id);
                const row = { company: co, name: nameOf(co), project: prBy.get(pair.project_id), scope: [...pair.scopes].join(", "), work: w, site, certs: projCerts,
                    result: rowResult(projCerts, site, Boolean(co.COIExempt)) };
                rows.push(row);
                if (!firstRow) firstRow = row;
            });
            if (!onJobs.length) {
                const row = { company: co, name: nameOf(co), project: null, scope: "", work: null, site: null, certs: mine,
                    result: { key: co.COIExempt ? "exempt" : "unassigned", label: co.COIExempt ? "Exempt" : "Not on an active project", listed: mine } };
                rows.push(row);
                firstRow = row;
            }
            mine.forEach(c => attach.push({ row: firstRow, cert: c }));   // every certificate we have
        });
        return { rows, attach, activeCount: active.length, vendorCount: vendors.length };
    }

    /* ---------- certificate PDFs ---------- */

    // Certificates to attach, in order. `rows` are report rows (their listed
    // certificates) or, with `explicit`, a ready list of { row, cert }.
    async function certificatePdfs(rows, explicit, onStep) {
        const order = [];
        const seen = new Set();
        const push = (r, c) => { if (c.file_id && !seen.has(String(c.file_id))) { seen.add(String(c.file_id)); order.push({ row: r, cert: c }); } };
        if (explicit) explicit.forEach(o => push(o.row, o.cert));
        else rows.forEach(r => r.result.listed.forEach(c => push(r, c)));
        if (!order.length) return [];
        const { data: files } = await db().from("project_files").select("id, file_name, bucket, storage_path").in("id", order.map(o => o.cert.file_id));
        const fileBy = new Map((files || []).map(f => [String(f.id), f]));
        const out = [];
        for (const [i, o] of order.entries()) {
            if (onStep) onStep(i, order.length);
            const f = fileBy.get(String(o.cert.file_id));
            let bytes = null;
            if (f) {
                try {
                    const { data } = await db().storage.from(f.bucket || "project-documents").createSignedUrl(f.storage_path, 600);
                    const res = data && data.signedUrl ? await fetch(data.signedUrl) : null;
                    if (res && res.ok) bytes = await res.arrayBuffer();
                } catch (e) { console.warn("certificate download failed:", e); }
            }
            // Only the first page of each certificate goes in (Coleby, 2026-12-01).
            const pages = 1;   // unreadable PDFs are handled in build() and get a note page
            out.push({ ...o, file: f, bytes, pages });
        }
        return out;
    }

    /* ---------- the summary pages (pdfmake) ---------- */

    function letterhead(logo, width) {
        const title = { text: "The Leeward Group, LLC", bold: true, fontSize: 20, color: "#595959", alignment: "center" };
        return {
            stack: [
                logo ? { columns: [{ image: logo, width: 55, height: 25 }, { ...title, margin: [0, 2, 55, 0] }] } : title,
                { canvas: [{ type: "line", x1: 0, y1: 8, x2: width, y2: 8, lineWidth: 2.5, lineColor: RULE }] },
            ],
            margin: [0, 0, 0, 12],
        };
    }
    const cellSub = text => ({ text, fontSize: 8.5, color: "#4b5563" });
    const th = text => ({ text, bold: true, fontSize: 9, color: "#374151", fillColor: "#f3f4f6" });

    function certLines(r) {
        if (r.result.key === "exempt") {
            const co = r.company;
            return [{ text: "COI exempt", fontSize: 9.5 }, cellSub(co.COIExemptBy ? `Marked by ${co.COIExemptBy}${co.COIExemptAt ? ` on ${fmt(String(co.COIExemptAt).slice(0, 10))}` : ""}` : "")];
        }
        if (!r.result.listed.length) {
            const pend = r.certs.filter(c => c.status === "pending");
            return [{ text: pend.length ? "Certificate on file, dates not verified" : "No certificate on file", fontSize: 9.5, italics: true }];
        }
        const many = r.result.listed.length > 1;
        return r.result.listed.flatMap((c, i) => [
            { text: `${many ? `${i + 1}. ` : ""}${fmt(c.gl_effective_on)} – ${fmt(c.gl_expires_on)}`, fontSize: 9.5, margin: [0, i ? 3 : 0, 0, 0] },
            cellSub(`Uploaded ${fmt(String(c.uploaded_at).slice(0, 10))}${c.verified_by_name ? ` · verified by ${c.verified_by_name}` : ""}`),
        ]);
    }
    function resultCell(r) {
        const red = r.result.key === "gap";
        const out = [{ text: r.result.label, bold: true, fontSize: 9.5, color: red ? "#b91c1c" : "#111827" }];
        if (red && r.result.gaps && r.result.gaps.length) out.push(cellSub(r.result.gaps.map(g => range(g.from, g.to)).join(", ")));
        else if (r.result.key === "covered" && r.work && !C().isDay(r.work.work_completed_on)) out.push(cellSub("to date"));
        else if (r.result.key === "nodates") out.push(cellSub("can't check yet"));
        return out;
    }
    function siteCell(r) {
        if (!r.work || !C().isDay(r.work.work_started_on)) return [{ text: "Not set", fontSize: 9.5, italics: true }, cellSub("Add work dates on Accounts")];
        const done = C().isDay(r.work.work_completed_on);
        return [{ text: `${fmt(r.work.work_started_on)} – ${done ? fmt(r.work.work_completed_on) : ""}`.trim(), fontSize: 9.5 }, cellSub(done ? "Complete" : "Still working")];
    }

    function summaryCounts(rows) {
        const n = k => rows.filter(r => r.result.key === k).length;
        return { total: rows.length, covered: n("covered"), exempt: n("exempt"), nodates: n("nodates"), gaps: rows.length - n("covered") - n("exempt") - n("nodates") };
    }
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

    function attachmentList(certPdfs, startPage) {
        let page = startPage;
        return certPdfs.map(c => {
            const at = page; page += c.pages;
            const count = certPdfs.filter(x => x.row.company.id === c.row.company.id).length;
            const idx = certPdfs.filter(x => x.row.company.id === c.row.company.id).indexOf(c) + 1;
            return `Page ${at} · ${c.row.name}${count > 1 ? ` #${idx}` : ""}${c.bytes ? "" : " (file missing)"}`;
        });
    }

    function projectDoc({ project, rows, missing, skipped, id, who, logo, certPdfs, summaryPages }) {
        const s = summaryCounts(rows);
        const gaps = rows.filter(r => r.result.key === "gap");
        const addr = [project.site_address, [project.site_city, project.site_state].filter(Boolean).join(", "), project.site_zip].filter(Boolean).join(" ");
        const list = attachmentList(certPdfs, summaryPages + 1);
        const W = 512;
        return {
            pageSize: "LETTER", pageMargins: [50, 40, 50, 50],
            defaultStyle: { fontSize: 10, lineHeight: 1.2 },
            content: [
                letterhead(logo, W),
                { text: "Certificate of Insurance Coverage Report", bold: true, fontSize: 16, alignment: "center", margin: [0, 0, 0, 3] },
                { text: `Report ID: ${id} · Generated: ${new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })} · Prepared by: ${who}`, fontSize: 8.5, color: "#6B7280", alignment: "center", margin: [0, 0, 0, 10] },
                { table: { widths: ["*", "*", "*"], body: [[
                    { stack: [cellSub("Project"), { text: `${project.name}${project.project_code ? ` (${project.project_code})` : ""}`, bold: true }] },
                    { stack: [cellSub("Address"), { text: addr || "—" }] },
                    { stack: [cellSub("Coverage checked"), { text: "Commercial General Liability" }] },
                ]] }, layout: { hLineColor: "#d1d5db", vLineColor: () => "#ffffff", vLineWidth: () => 0, paddingTop: () => 6, paddingBottom: () => 6, paddingLeft: () => 8 }, margin: [0, 0, 0, 12] },
                { text: "1. Summary", bold: true, fontSize: 12, margin: [0, 0, 0, 3] },
                { text: [
                    `${plural(s.total, "vendor", "vendors")} worked on this project (awarded, added to the project, or invoiced). `,
                    `${s.covered} ${s.covered === 1 ? "was" : "were"} covered for every day on site`,
                    s.exempt ? `, ${s.exempt} ${s.exempt === 1 ? "was" : "were"} exempt` : "",
                    s.gaps ? `, ${s.gaps} had a gap or no verified certificate` : "",
                    s.nodates ? `, and ${s.nodates} ${s.nodates === 1 ? "has" : "have"} no work dates yet, so ${s.nodates === 1 ? "its" : "their"} coverage couldn't be checked` : "",
                    ". Policy dates were entered by each vendor and verified by Leeward staff against the certificate.",
                    skipped ? ` ${plural(skipped, "vendor was", "vendors were")} invited to bid but never awarded and ${skipped === 1 ? "isn't" : "aren't"} listed.` : "",
                ].join(""), margin: [0, 0, 0, 12] },
                { text: "2. Vendors on this project", bold: true, fontSize: 12, margin: [0, 0, 0, 5] },
                rows.length ? {
                    table: { headerRows: 1, widths: [120, 95, "*", 70], dontBreakRows: true, body: [
                        [th("Vendor & scope"), th("On site"), th("Certificate(s) on file"), th("Result")],
                        ...rows.map(r => [
                            [{ text: r.name, bold: true, fontSize: 9.5 }, cellSub(r.scope || "")],
                            siteCell(r), certLines(r), resultCell(r),
                        ]),
                    ] },
                    layout: { hLineWidth: (i) => (i === 1 ? 1.2 : 0.75), hLineColor: (i) => (i === 1 ? "#1f2937" : "#d1d5db"), vLineWidth: () => 0, paddingTop: () => 5, paddingBottom: () => 5 },
                } : { text: "No vendors on this project yet.", italics: true },
                ...(gaps.length ? [
                    { text: "3. Gaps", bold: true, fontSize: 12, margin: [0, 14, 0, 3] },
                    ...gaps.map(r => ({ text: [{ text: r.name, bold: true }, r.result.gaps.length
                        ? ` had no verified certificate for ${r.result.gaps.map(g => `${range(g.from, g.to)} (${plural(g.days, "day", "days")})`).join(", ")} while on site.`
                        : " has no verified certificate."], margin: [0, 0, 0, 3] })),
                ] : []),

                { text: "Attached certificates", bold: true, fontSize: 12, margin: [0, 14, 0, 3] },
                certPdfs.length
                    ? { stack: [{ text: "A copy of each certificate follows, in this order:", margin: [0, 0, 0, 3] }, { columns: [0, 1, 2].map(col => ({ stack: list.filter((_, i) => i % 3 === col).map(t => ({ text: t, fontSize: 9 })) })) }] }
                    : { text: "None.", italics: true },
                { columns: [
                    { stack: [{ canvas: [{ type: "line", x1: 0, y1: 0, x2: 300, y2: 0, lineWidth: 0.75 }] }, { text: "Reviewed by", fontSize: 9, margin: [0, 3, 0, 0] }] },
                    { width: 160, stack: [{ canvas: [{ type: "line", x1: 0, y1: 0, x2: 160, y2: 0, lineWidth: 0.75 }] }, { text: "Date", fontSize: 9, margin: [0, 3, 0, 0] }] },
                ], columnGap: 40, margin: [0, 36, 0, 0], unbreakable: true },
            ],
        };
    }

    function allDoc({ rows, activeCount, vendorCount, id, who, logo, certPdfs, summaryPages }) {
        const assigned = rows.filter(r => r.project);
        const s = summaryCounts(assigned);
        const unassigned = rows.filter(r => !r.project).length;
        const onJobVendors = new Set(assigned.map(r => r.company.id)).size;
        const list = attachmentList(certPdfs, summaryPages + 1);
        const W = 692;
        const certCell = r => {
            if (r.project) return certLines(r);
            if (r.company.COIExempt) return certLines(r);
            if (!r.certs.length) return [{ text: "No certificates on file", fontSize: 9.5, italics: true }];
            return r.certs.flatMap((c, i) => [
                { text: C().isDay(c.gl_effective_on) && C().isDay(c.gl_expires_on) ? `${fmt(c.gl_effective_on)} – ${fmt(c.gl_expires_on)}` : "Policy dates not entered", fontSize: 9.5, margin: [0, i ? 3 : 0, 0, 0] },
                cellSub(c.status === "verified" ? `Verified${c.verified_by_name ? ` by ${c.verified_by_name}` : ""}` : c.status === "rejected" ? "Sent back" : "Not verified yet"),
            ]);
        };
        const body = [[th("Vendor"), th("Active project"), th("On site"), th("Certificate(s)"), th("Result")]];
        let last = null;
        rows.forEach(r => {
            const first = last !== r.company.id; last = r.company.id;
            body.push([
                first ? [{ text: r.name, bold: true, fontSize: 9.5 }] : { text: "" },
                r.project ? [{ text: r.project.name, fontSize: 9.5 }, cellSub(r.scope || "")] : [{ text: "Not assigned to an active project", fontSize: 9.5, italics: true, color: "#4b5563" }],
                r.project ? siteCell(r) : { text: "—", fontSize: 9.5, color: "#4b5563" },
                certCell(r),
                r.project ? resultCell(r) : [{ text: r.result.label, bold: true, fontSize: 9.5, color: "#4b5563" }],
            ]);
        });
        return {
            pageSize: "LETTER", pageOrientation: "landscape", pageMargins: [50, 36, 50, 46],
            defaultStyle: { fontSize: 10, lineHeight: 1.2 },
            content: [
                letterhead(logo, W),
                { text: "Certificate of Insurance Coverage Report – All Vendors", bold: true, fontSize: 16, alignment: "center", margin: [0, 0, 0, 3] },
                { text: `Report ID: ${id} · Generated: ${new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })} · Prepared by: ${who}`, fontSize: 8.5, color: "#6B7280", alignment: "center", margin: [0, 0, 0, 10] },
                { table: { widths: ["*"], body: [[{ text: [
                    { text: "Only Active projects are listed. ", bold: true },
                    "Projects that are Onboarding, On Hold, Completed or Archived are not in this report. See the Help Center (Projects guide) for how project statuses work.",
                ], fontSize: 9.5, color: "#7c2d12", fillColor: "#fff7ed" }]] }, layout: { hLineColor: () => "#fdba74", vLineColor: () => "#fdba74", paddingTop: () => 7, paddingBottom: () => 7, paddingLeft: () => 10, paddingRight: () => 10 }, margin: [0, 0, 0, 10] },
                { table: { widths: ["*", "*", "*"], body: [[
                    { stack: [cellSub("Projects"), { text: `Active only (${activeCount})`, bold: true }] },
                    { stack: [cellSub("Vendors"), { text: `All vendors (${vendorCount})` }] },
                    { stack: [cellSub("Coverage checked"), { text: "Commercial General Liability" }] },
                ]] }, layout: { hLineColor: "#d1d5db", vLineWidth: () => 0, paddingTop: () => 6, paddingBottom: () => 6, paddingLeft: () => 8 }, margin: [0, 0, 0, 10] },
                { text: [{ text: "Summary. ", bold: true },
                    `${plural(vendorCount, "vendor", "vendors")} on file. ${onJobVendors} ${onJobVendors === 1 ? "is" : "are"} on at least one active project, across ${plural(s.total, "project assignment", "project assignments")}: `,
                    `${s.covered} covered for every day on site`,
                    s.exempt ? `, ${s.exempt} exempt` : "",
                    s.gaps ? `, ${s.gaps} with a gap or no verified certificate` : "",
                    s.nodates ? `, ${s.nodates} with no work dates yet` : "",
                    `. ${plural(unassigned, "vendor isn't", "vendors aren't")} assigned to any active project; ${unassigned === 1 ? "its" : "their"} certificates on file are still listed and attached.`,
                ], margin: [0, 0, 0, 8] },
                {
                    table: { headerRows: 1, widths: [120, 130, 95, "*", 90], dontBreakRows: true, body },
                    layout: { hLineWidth: (i) => (i === 1 ? 1.2 : 0.75), hLineColor: (i) => (i === 1 ? "#1f2937" : "#d1d5db"), vLineWidth: () => 0, paddingTop: () => 5, paddingBottom: () => 5 },
                },
                { text: "Policy dates were entered by each vendor and verified by Leeward staff. Each attached certificate is its first page only.", fontSize: 9, color: "#4b5563", margin: [0, 8, 0, 0] },
                { text: "Attached certificates", bold: true, fontSize: 12, margin: [0, 12, 0, 3] },
                certPdfs.length
                    ? { columns: [0, 1, 2, 3].map(col => ({ stack: list.filter((_, i) => i % 4 === col).map(t => ({ text: t, fontSize: 9 })) })) }
                    : { text: "None.", italics: true },
            ],
        };
    }

    async function pdfBytes(doc) {
        const blob = await window.pdfMake.createPdf(doc).getBlob();   // pdfmake 0.3: a promise
        return new Uint8Array(await blob.arrayBuffer());
    }

    // Summary pages + every certificate, with "title / Page X of Y" on every page.
    async function build(makeDoc, args, title, busy) {
        const step = (from, to, label) => (i, n) => {
            if (!busy) return;
            busy.progress(from + (to - from) * (n ? i / n : 1));
            if (label) busy.set(label(i, n));
        };
        const certPdfs = await certificatePdfs(args.rows, args.attach, step(0.1, 0.65, (i, n) => `Downloading certificate ${i + 1} of ${n}…`));
        if (busy) { busy.progress(0.65); busy.set("Laying out the summary pages…"); }
        // First pass to learn how many summary pages there are (the attachment
        // list's page numbers depend on it), then the real one.
        const L = window.PDFLib;
        let summaryPages = 1;
        let bytes = null;
        for (let i = 0; i < 3; i++) {
            bytes = await pdfBytes(makeDoc({ ...args, certPdfs, summaryPages }));
            const n = (await L.PDFDocument.load(bytes)).getPageCount();
            if (n === summaryPages) break;
            summaryPages = n;
        }
        const out = await L.PDFDocument.load(bytes);
        const helv = await out.embedFont(L.StandardFonts.Helvetica);
        const notePage = (c, why) => {
            const page = out.addPage([612, 792]);
            page.drawText(`${c.row.name}`, { x: 50, y: 720, size: 14, font: helv });
            page.drawText(why, { x: 50, y: 698, size: 11, font: helv, color: L.rgb(0.3, 0.3, 0.3) });
            page.drawText(`File: ${c.file ? c.file.file_name : "deleted"}`.slice(0, 95), { x: 50, y: 680, size: 10, font: helv, color: L.rgb(0.3, 0.3, 0.3) });
            page.drawText("Open it from the project's Files (Contracts & Procurement > Vendors) to print it.", { x: 50, y: 662, size: 10, font: helv, color: L.rgb(0.3, 0.3, 0.3) });
        };
        // One certificate at a time: a locked or unusual PDF only costs its own
        // page, never the whole report (2026-12-01).
        const attachStep = step(0.75, 0.98, (i, n) => `Attaching certificate ${i + 1} of ${n}…`);
        if (busy) busy.progress(0.75);
        for (const [ci, c] of certPdfs.entries()) {
            attachStep(ci, certPdfs.length);
            if (!c.bytes) { notePage(c, "Certificate file missing."); continue; }
            let done = false;
            try {
                const src = await L.PDFDocument.load(c.bytes, { ignoreEncryption: true });
                if (src.getPageCount() > 0) {
                    const [first] = await out.copyPages(src, [0]);   // first page only
                    if (first) { out.addPage(first); done = true; }
                }
            } catch (e) { console.warn("copy failed, trying embed:", c.file && c.file.file_name, e); }
            if (!done) {
                try {
                    const [emb] = await out.embedPdf(c.bytes, [0]);
                    const page = out.addPage([emb.width, emb.height]);
                    page.drawPage(emb);
                    done = true;
                } catch (e) { console.warn("embed failed:", c.file && c.file.file_name, e); }
            }
            if (!done) {
                try {
                    const pic = await firstPagePicture(c.bytes);
                    const img = await out.embedPng(pic.png);
                    const page = out.addPage([pic.width, pic.height]);
                    page.drawImage(img, { x: 0, y: 0, width: pic.width, height: pic.height });
                    done = true;
                } catch (e) { console.warn("picture failed:", c.file && c.file.file_name, e); }
            }
            if (!done) notePage(c, "This certificate's PDF couldn't be opened (it may need a password, or the file is damaged).");
        }
        if (busy) { busy.progress(0.98); busy.set("Adding page numbers…"); }
        const font = helv;
        const pages = out.getPages();
        pages.forEach((p, i) => {
            const { width } = p.getSize();
            const right = `Page ${i + 1} of ${pages.length}`;
            p.drawText(title, { x: 40, y: 14, size: 8, font, color: L.rgb(0.2, 0.2, 0.2) });
            p.drawText(right, { x: width - 40 - font.widthOfTextAtSize(right, 8), y: 14, size: 8, font, color: L.rgb(0.2, 0.2, 0.2) });
        });
        return { bytes: await out.save(), pages: pages.length, certificates: certPdfs.length };
    }

    /* ---------- preview, print, download, save ---------- */

    function previewPopup(state) {
        const blob = new Blob([state.bytes], { type: "application/pdf" });
        const url = URL.createObjectURL(blob);
        const overlay = document.createElement("div");
        overlay.className = "popup-overlay coi-report-pop";
        overlay.innerHTML = `
            <div class="popup workbook-popup coi-report" role="dialog" aria-modal="true" aria-labelledby="coiReportTitle">
                <h2 id="coiReportTitle">${esc(state.heading)}</h2>
                <p class="auth-inline-copy" style="margin:0 0 8px">${esc(state.sub)}</p>
                <iframe class="coi-report__frame" title="Report preview" src="${url}"></iframe>
                <p class="auth-message" id="coiReportMsg" role="status"></p>
                <div class="popup-buttons">
                    <button type="button" class="auth-button auth-button--secondary" data-r="close">Close</button>
                    <button type="button" class="auth-button auth-button--secondary" data-r="print">Print</button>
                    <button type="button" class="auth-button auth-button--secondary" data-r="download">Download</button>
                    <button type="button" class="auth-button" data-r="save">Save</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        document.body.classList.add("popup-active");
        const msg = overlay.querySelector("#coiReportMsg");
        const close = () => {
            overlay.remove(); URL.revokeObjectURL(url);
            if (!document.querySelector(".popup-overlay:not(.hidden)")) document.body.classList.remove("popup-active");
            document.removeEventListener("keydown", onKey);
        };
        const onKey = e => { if (e.key === "Escape") close(); };
        document.addEventListener("keydown", onKey);
        overlay.addEventListener("click", async e => {
            if (e.target === overlay) { close(); return; }
            const b = e.target.closest("[data-r]");
            if (!b) return;
            const act = b.dataset.r;
            if (act === "close") close();
            else if (act === "print") {
                try { overlay.querySelector("iframe").contentWindow.print(); }
                catch (err) { window.open(url, "_blank"); }
            } else if (act === "download") {
                const a = document.createElement("a");
                a.href = url; a.download = state.fileName; document.body.appendChild(a); a.click(); a.remove();
            } else if (act === "save") {
                doSave();
            }
        });
        // Every report files itself as soon as it's built (2026-12-01).
        // The button only matters if that fails: it becomes "Try saving again".
        const saveBtn = overlay.querySelector('[data-r="save"]');
        async function doSave() {
            if (state.saved || state.saving) return;
            state.saving = true;
            saveBtn.disabled = true; saveBtn.textContent = "Saving…";
            msg.textContent = "Filing the report…"; msg.className = "auth-message";
            const res = await saveReport(state, blob).catch(err => ({ error: err && err.message ? err.message : String(err) }));
            state.saving = false;
            if (res.error) {
                saveBtn.disabled = false; saveBtn.textContent = "Try saving again";
                msg.textContent = `Couldn't file the report: ${res.error}`; msg.className = "auth-message error";
                return;
            }
            state.saved = true;
            saveBtn.textContent = "Saved";
            msg.textContent = `Saved to ${res.where}.`;
            msg.className = "auth-message success";
        }
        doSave();
    }

    // Save files the PDF where people can find it (2026-12-01):
    //   one project  → that project's Files › 05 Contracts & Procurement › COI Vendor Report
    //   all vendors  → Company Files › 01 Company Insurance › COI Vendor Mass Report
    async function saveReport(state, blob) {
        const who = staff().name;
        const day = C().today();
        if (state.project) {
            const path = `${state.project.id}/contracts_procurement/coi_vendor_report/${state.id}.pdf`;
            const up = await db().storage.from("project-documents").upload(path, blob, { contentType: "application/pdf", upsert: false });
            if (up.error) return { error: up.error.message };
            const { error } = await db().from("project_files").insert({
                project_id: state.project.id, category: "contracts_procurement", subfolder: "coi_vendor_report", sub_subfolder: null,
                bucket: "project-documents", storage_path: path, source: "coi_report", uploaded_by_name: who,
                file_name: `COI Coverage Report - ${state.project.name} - ${day}.pdf`.replace(/[\\/]/g, "-"),
            });
            if (error) { db().storage.from("project-documents").remove([path]).catch(() => {}); return { error: /source_check/.test(error.message) ? "run sql/supabase-company-files-setup.sql in Supabase first" : error.message }; }
            await db().from("generated_reports").update({ file_path: `project-documents/${path}` }).eq("report_id", state.id);
            return { where: "this project's Files › 05 Contracts & Procurement › COI Vendor Report" };
        }
        const path = `company_insurance/coi_vendor_mass_report/${state.id}.pdf`;
        const up = await db().storage.from("company-files").upload(path, blob, { contentType: "application/pdf", upsert: false });
        if (up.error) return { error: /bucket/i.test(up.error.message) ? "run sql/supabase-company-files-setup.sql in Supabase first" : up.error.message };
        const { error } = await db().from("company_files").insert({
            folder: "company_insurance", subfolder: "coi_vendor_mass_report", bucket: "company-files", storage_path: path,
            file_name: `COI Vendor Mass Report - ${day}.pdf`, file_size: blob.size, source: "report", report_id: state.id, uploaded_by_name: who,
        });
        if (error) { db().storage.from("company-files").remove([path]).catch(() => {}); return { error: error.message }; }
        await db().from("generated_reports").update({ file_path: `company-files/${path}` }).eq("report_id", state.id);
        return { where: "Company Files › 01 Company Insurance › COI Vendor Mass Report" };
    }

    async function logReport(id, type, details) {
        const who = staff();
        const { error } = await db().from("generated_reports").insert({ report_id: id, report_type: type, staff_id: who.id, staff_name: who.name, details });
        if (error) console.warn("generated_reports:", error.message);
    }

    // "Building the report" popup with a progress bar and time left.
    function busyPopup(text) {
        const o = document.createElement("div");
        o.className = "popup-overlay coi-report-pop";
        o.innerHTML = `<div class="popup workbook-popup coi-busy" role="status" aria-live="polite">
            <h2>Building the report</h2>
            <p class="auth-inline-copy" id="coiBusyText">${esc(text)}</p>
            <div class="coi-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span id="coiBarFill"></span></div>
            <div class="coi-bar-meta"><span id="coiBarPct">0%</span><span id="coiBarEta">Estimating time…</span></div>
            <p class="coi-busy-note">Keep this tab open until it's done.</p>
        </div>`;
        document.body.appendChild(o);
        document.body.classList.add("popup-active");
        const started = Date.now();
        let shown = 0;
        const fmtLeft = ms => {
            const sec = Math.round(ms / 1000);
            if (sec < 10) return "A few seconds left";
            if (sec < 60) return `About ${Math.ceil(sec / 5) * 5} seconds left`;
            const min = Math.round(sec / 60);
            return `About ${min} minute${min === 1 ? "" : "s"} left`;
        };
        return {
            set: t => { const p = o.querySelector("#coiBusyText"); if (p) p.textContent = t; },
            // frac 0–1. Never goes backwards.
            progress: frac => {
                shown = Math.max(shown, Math.min(1, frac));
                const pct = Math.round(shown * 100);
                o.querySelector("#coiBarFill").style.width = `${pct}%`;
                o.querySelector(".coi-bar").setAttribute("aria-valuenow", String(pct));
                o.querySelector("#coiBarPct").textContent = `${pct}%`;
                const elapsed = Date.now() - started;
                if (shown >= 0.12 && elapsed > 2000) o.querySelector("#coiBarEta").textContent = fmtLeft(elapsed / shown * (1 - shown));
            },
            close: () => { o.remove(); if (!document.querySelector(".popup-overlay:not(.hidden)")) document.body.classList.remove("popup-active"); },
        };
    }

    async function openProject(project) {
        if (!C()) return;
        const busy = busyPopup("Collecting vendors and certificates…");
        try {
            await libs();
            busy.progress(0.03);
            const data = await gather({ projectId: project.id });
            busy.progress(0.1);
            const { data: full } = await db().from("projects").select("id, name, project_code, site_address, site_city, site_state, site_zip").eq("id", project.id).maybeSingle();
            busy.set("Attaching the certificates…");
            const id = reportId();
            const who = staff().name;
            const logo = await logoDataUrl();
            const title = `COI Coverage Report – ${(full || project).name}`;
            const res = await build(projectDoc, { project: full || project, ...data, id, who, logo }, title, busy);
            busy.progress(1);
            await logReport(id, "coi_coverage_project", { project_id: project.id, vendors: data.rows.length, certificates: res.certificates });
            busy.close();
            previewPopup({
                id, bytes: res.bytes, heading: "COI coverage report", project: { id: project.id, name: (full || project).name },
                sub: `${(full || project).name} · ${plural(data.rows.length, "vendor", "vendors")} · ${plural(res.certificates, "certificate", "certificates")} attached · ${plural(res.pages, "page", "pages")}`,
                fileName: `COI-Coverage-${String((full || project).name).replace(/[^a-z0-9]+/gi, "-")}-${C().today()}.pdf`,
            });
        } catch (err) {
            busy.close();
            console.error("COI report failed:", err);
            toast(err && err.message ? err.message : "Couldn't build the report.", "error");
        }
    }

    // The all-vendors report: confirm first (it lists Active projects only).
    function confirmAll() {
        return new Promise(resolve => {
            const o = document.createElement("div");
            o.className = "popup-overlay coi-report-pop";
            o.innerHTML = `
                <div class="popup workbook-popup coi-confirm" role="dialog" aria-modal="true" aria-labelledby="coiAllTitle">
                    <h2 id="coiAllTitle">COI coverage report · all vendors</h2>
                    <p class="auth-inline-copy" style="margin:0">Every vendor on file, checked against their General Liability certificates on each active project they're on. Vendors who aren't on an active project are listed too. Every certificate we have is attached (first page only).</p>
                    <p class="auth-inline-copy" style="margin:0"><strong>This report can be run once a day for the whole company.</strong> It saves itself to Company Files.</p>
                    <div class="coi-banner" role="note"><strong>Only Active projects are listed.</strong> Projects that are Onboarding, On Hold, Completed or Archived are not in this report. <a href="/pages/projects-help.html" target="_blank" rel="noopener">See the Help Center</a>.</div>
                    <div class="popup-buttons">
                        <button type="button" class="auth-button auth-button--secondary" data-c="no">Cancel</button>
                        <button type="button" class="auth-button" data-c="yes">Build report</button>
                    </div>
                </div>`;
            document.body.appendChild(o);
            document.body.classList.add("popup-active");
            const done = v => { o.remove(); if (!document.querySelector(".popup-overlay:not(.hidden)")) document.body.classList.remove("popup-active"); document.removeEventListener("keydown", onKey); resolve(v); };
            const onKey = e => { if (e.key === "Escape") done(false); };
            document.addEventListener("keydown", onKey);
            o.addEventListener("click", e => {
                if (e.target === o) done(false);
                const b = e.target.closest("[data-c]");
                if (b) done(b.dataset.c === "yes");
            });
            o.querySelector('[data-c="yes"]').focus();
        });
    }

    /* ---------- once a day, company-wide (2026-12-01) ----------
       The all-vendors report can be run once per calendar day (New York time)
       by one person for the whole company. The run is claimed in
       generated_reports before building; a unique index on run_day
       (sql/supabase-coi-report-once-a-day.sql) stops two people claiming
       the same day. If the build fails, the claim is given back. */
    const MASS_TZ = "America/New_York";
    const nyToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: MASS_TZ }).format(new Date());   // YYYY-MM-DD

    async function todaysMassRun() {
        const { data, error } = await db().from("generated_reports")
            .select("report_id, staff_name, generated_at, file_path")
            .eq("report_type", "coi_coverage_all").eq("run_day", nyToday())
            .order("generated_at", { ascending: true }).limit(1);
        if (error) throw error;
        return (data && data[0]) || null;
    }

    function needsSql(err) {
        return /run_day/.test((err && err.message) || "") ? "Run sql/supabase-coi-report-once-a-day.sql in Supabase first." : null;
    }

    // Fallback in-portal viewer when file-preview.js isn't on the page.
    function previewOnly(url, name) {
        const o = document.createElement("div");
        o.className = "popup-overlay coi-report-pop";
        o.innerHTML = `<div class="popup workbook-popup coi-report" role="dialog" aria-modal="true" aria-label="${esc(name)}">
            <h2>${esc(name)}</h2>
            <iframe class="coi-report__frame" title="Report preview" src="${esc(url)}"></iframe>
            <div class="popup-buttons"><button type="button" class="auth-button auth-button--secondary" data-c="no">Close</button></div></div>`;
        document.body.appendChild(o);
        document.body.classList.add("popup-active");
        const close = () => { o.remove(); if (!document.querySelector(".popup-overlay:not(.hidden)")) document.body.classList.remove("popup-active"); };
        o.addEventListener("click", e => { if (e.target === o || e.target.closest('[data-c="no"]')) close(); });
    }

    async function alreadyRunPopup(row) {
        // Theo lives in help-buddies.js; load it if this page doesn't have it.
        await loadScript("/js/help-buddies.js", () => Boolean(window.HelpBuddies)).catch(() => {});
        const at = row && row.generated_at ? new Date(row.generated_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: MASS_TZ }) : "";
        const who = (row && row.staff_name) || "Someone";
        const saved = Boolean(row && row.file_path);
        const stuck = row && !saved && row.generated_at && Date.now() - new Date(row.generated_at).getTime() > 15 * 60000;
        const title = saved ? "Today's report is already done" : stuck ? "Today's report didn't finish" : "Today's report is being built";
        const say = saved
            ? `${esc(who)} already ran it${at ? " at " + esc(at) : ""}, so there's no need to run it again. It's saved in Company Files.`
            : stuck
                ? `${esc(who)} started it${at ? " at " + esc(at) : ""}, but it didn't finish. Ask IT to reset today's report so it can be run again.`
                : `${esc(who)} started it${at ? " at " + esc(at) : ""}. Give it a few minutes, then check Company Files.`;
        const o = document.createElement("div");
        o.className = "popup-overlay coi-report-pop";
        o.innerHTML = `
            <div class="popup workbook-popup coi-once" role="dialog" aria-modal="true" aria-labelledby="coiOnceTitle">
                <h2 id="coiOnceTitle">${title}</h2>
                <div class="bd-setup-theo coi-once__theo">
                    <span class="hc-buddy bd-setup-buddy" data-buddy="${saved ? "wave" : stuck ? "shrug" : "clipboard"}" data-say="Hi, I'm Theo!"></span>
                    <p class="bd-setup-say">${say}</p>
                </div>
                <p class="coi-once__note">This report can be run once a day for the whole company. Building it takes a lot of server power and storage, since it pulls every vendor and attaches every certificate, and the information doesn't change much from day to day. You can run it again after midnight. Sorry for the inconvenience!</p>
                <p class="auth-message" id="coiOnceMsg" role="status"></p>
                <div class="coi-once__buttons">
                    <button type="button" class="coi-once__btn coi-once__btn--ghost" data-c="no">Close</button>
                    <span class="coi-once__spacer"></span>
                    ${saved ? `<a class="coi-once__btn coi-once__btn--outline" href="/pages/company-files.html">Go to Company Files</a>
                    <button type="button" class="coi-once__btn" data-c="open">Open report</button>` : ""}
                </div>
            </div>`;
        document.body.appendChild(o);
        document.body.classList.add("popup-active");
        if (window.HelpBuddies) window.HelpBuddies.refresh();
        const done = () => { o.remove(); if (!document.querySelector(".popup-overlay:not(.hidden)")) document.body.classList.remove("popup-active"); document.removeEventListener("keydown", onKey); };
        const onKey = e => { if (e.key === "Escape") done(); };
        document.addEventListener("keydown", onKey);
        o.addEventListener("click", async e => {
            if (e.target === o || e.target.closest('[data-c="no"]')) { done(); return; }
            const b = e.target.closest('[data-c="open"]');
            if (!b) return;
            // file_path is "<bucket>/<path>". Opens in the portal's own preview, not a new tab.
            const slash = row.file_path.indexOf("/");
            const { data, error } = await db().storage.from(row.file_path.slice(0, slash)).createSignedUrl(row.file_path.slice(slash + 1), 600);
            if (error || !data) {
                const m = o.querySelector("#coiOnceMsg");
                m.textContent = "Couldn't open it here. Find it in Company Files instead."; m.className = "auth-message error";
                return;
            }
            done();
            const name = `COI Vendor Mass Report - ${nyToday()}.pdf`;
            if (window.FilePreview) window.FilePreview.open({ url: data.signedUrl, name });
            else previewOnly(data.signedUrl, name);
        });
        (o.querySelector('[data-c="open"]') || o.querySelector('[data-c="no"]')).focus();
    }

    async function openAll() {
        if (!C()) return;
        // 1. Already run today? Say so before anything else.
        try {
            const row = await todaysMassRun();
            if (row) { await alreadyRunPopup(row); return; }
        } catch (err) {
            toast(needsSql(err) || (err && err.message) || "Couldn't check today's report.", "error");
            return;
        }
        if (!(await confirmAll())) return;

        // 2. Claim today. If someone else got there first, the unique index says no.
        const id = reportId();
        const who = staff();
        const claim = await db().from("generated_reports").insert({
            report_id: id, report_type: "coi_coverage_all", staff_id: who.id, staff_name: who.name, details: { status: "building" },
        });
        if (claim.error) {
            if (claim.error.code === "23505") { await alreadyRunPopup(await todaysMassRun().catch(() => null)); return; }
            toast(needsSql(claim.error) || claim.error.message, "error");
            return;
        }

        // 3. Build. If it fails, give the day back so someone can try again.
        const busy = busyPopup("Collecting every vendor and certificate…");
        try {
            await libs();
            busy.progress(0.03);
            const data = await gatherAllVendors();
            busy.progress(0.1);
            busy.set(`Attaching ${plural(data.attach.length, "certificate", "certificates")}…`);
            const res = await build(allDoc, { ...data, id, who: who.name, logo: await logoDataUrl() }, "COI Coverage Report – All Vendors, Active Projects", busy);
            busy.progress(1);
            await db().from("generated_reports").update({ details: { active_projects: data.activeCount, vendors: data.vendorCount, certificates: res.certificates } }).eq("report_id", id);
            busy.close();
            previewPopup({
                id, bytes: res.bytes, heading: "COI coverage report · all vendors",
                sub: `Active projects only · ${plural(data.vendorCount, "vendor", "vendors")} · ${plural(res.certificates, "certificate", "certificates")} attached · ${plural(res.pages, "page", "pages")}`,
                fileName: `COI-Coverage-All-Vendors-${C().today()}.pdf`,
            });
        } catch (err) {
            busy.close();
            console.error("COI report failed:", err);
            await db().from("generated_reports").delete().eq("report_id", id).then(() => {}, () => {});
            toast(err && err.message ? err.message : "Couldn't build the report.", "error");
        }
    }

    window.CoiReport = { openProject, openAll, _rowResult: rowResult, _firstPagePicture: firstPagePicture };
})();
