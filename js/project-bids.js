(function () {
    "use strict";

    const SEND = "vendors.send_bid_invites";
    const MANAGE = "projects.manage_bid_invites";
    const SECTIONS = [
        { kind: "site_work", name: "Site Work" },
        { kind: "hardscape", name: "Hardscape & Landscape" },
        { kind: "amenities", name: "Amenities" },
    ];
    const WAITING = ["sent", "viewed", "bidding"];
    const HAS_BID = ["bid_received", "awarded", "not_selected"];
    const CONTACT_STORAGE_KEY = "bidInviteContact";
    const XLSX_URL = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    const STATUS = {
        pending: "Not sent", failed: "Email failed", sent: "Sent", viewed: "Opened", bidding: "Bidding",
        not_bidding: "Not bidding", bid_received: "Bid in", awarded: "Awarded", not_selected: "Not selected",
    };

    const $ = id => document.getElementById(id);

    let project = null;
    let canManage = false;
    let canSend = false;
    let codes = [], codeMap = new Map();
    let areas = [], lines = [], packages = [], invites = [], prices = [];
    let files = new Map();
    let pkgFiles = new Map();
    let openPkgId = null;
    let picks = new Map();
    let coiTemplate = null;
    let hiddenCodes = new Set();
    let sheetReady = true;
    let paperwork = null;
    let setupType = null;
    let jobSetup = null;
    let draftRow = null;
    let partBy = new Map();
    let reviewing = false;
    const busy = new Set();

    function esc(str) {
        const d = document.createElement("div");
        d.textContent = str ?? "";
        return d.innerHTML;
    }
    function client() { return window.supabaseClient; }
    function profile() {
        if (window.currentSupabaseProfile) return window.currentSupabaseProfile;
        try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch (e) { return null; }
    }
    function staffName() { const p = profile(); return (p && (p.full_name || p.username)) || "Staff"; }
    function can(key) { return window.Permissions ? window.Permissions.hasPermission(key) : true; }
    function toast(text, type) {
        if (typeof window.showToast === "function") window.showToast(text, { type: type || "success" });
        else setMessage(text, type === "error" ? "error" : "success");
    }
    function setMessage(text, type) {
        const el = $("bdPageMessage");
        el.textContent = text || "";
        el.className = `workbook-page-message ${type || ""}`.trim();
        el.style.display = text ? "block" : "none";
    }
    function num(v) { if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
    function money(v) {
        const n = num(v);
        if (n === null) return "—";
        return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 });
    }
    function signed(v) {
        const n = num(v);
        if (n === null) return "—";
        if (Math.round(n) === 0) return "$0";
        return `${n > 0 ? "+" : "−"}${money(Math.abs(n))}`;
    }
    function parseMoney(text) {
        const cleaned = String(text ?? "").replace(/[$,\s]/g, "");
        if (cleaned === "") return null;
        if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return NaN;
        return Number(cleaned);
    }
    function parseCount(text) {
        const raw = String(text ?? "").trim().toLowerCase();
        if (/^(n\/?a|none|-+|—|–)$/.test(raw)) return 0;
        const cleaned = raw.replace(/sq\.?\s*ft\.?|sqft|sf|units?|bldgs?|buildings?|[$,\s]/g, "");
        if (cleaned === "") return 0;
        if (!/^\d+(\.\d+)?$/.test(cleaned)) return NaN;
        return Number(cleaned);
    }
    function fmtCount(v) { const n = num(v); return n === null ? "" : n.toLocaleString("en-US", { maximumFractionDigits: 2 }); }
    function plainAmount(v) { const n = num(v); return n === null ? "" : String(Math.round(n * 100) / 100); }
    function shortDate(iso) {
        if (!iso) return "";
        const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00`) : new Date(iso);
        return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }
    function dateTime(iso) {
        if (!iso) return "";
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return "";
        return `${d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })} at ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
    }
    function isEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || "").trim()); }
    function openOverlay(id) { $(id).classList.remove("hidden"); document.body.classList.add("popup-active"); }
    function closeOverlay(id) {
        $(id).classList.add("hidden");
        if (!document.querySelector(".popup-overlay:not(.hidden)")) document.body.classList.remove("popup-active");
    }
    function formMsg(id, text, type) { const el = $(id); el.textContent = text || ""; el.className = `auth-message ${type || ""}`.trim(); }

    const isSection = a => a.kind !== "building";
    const mult = a => (isSection(a) ? 1 : (Number(a.building_count) || 0));
    const shownAreas = () => areas.filter(a => a.enabled !== false);
    const codeLabel = c => (codeMap.get(c) ? codeMap.get(c).description : c);
    const codeSort = (a, b) => ((codeMap.get(a)?.sort_order ?? 1e9) - (codeMap.get(b)?.sort_order ?? 1e9)) || String(a).localeCompare(String(b), "en", { numeric: true });
    const lineKey = (areaId, code) => `${areaId}|${code}`;
    const hasLines = pkg => Array.isArray(pkg.cost_codes) && pkg.cost_codes.length && Array.isArray(pkg.area_ids) && pkg.area_ids.length;
    const pkgInvites = pkg => invites.filter(i => i.package_id === pkg.id);
    // What a vendor prices for this code: each building type, one site section, or (empty) one total for the whole job.
    function pricedAreas(code) {
        const every = shownAreas(), all = every.filter(a => a.kind !== "general"), part = partBy.get(code);
        if (!part) return all;
        if (part === "building") { const b = all.filter(a => a.kind === "building"); return b.length ? b : all; }
        if (part === "general") return every.filter(a => a.kind === "general");
        const mine = all.filter(a => a.kind === part);
        return mine.length || setupType ? mine : all;
    }
    // Site work, hardscape and amenities are one price for the site. When a code needs one of those and the project
    // doesn't have it, vendors get asked by building, so staff are warned and can add it.
    function missingParts() {
        const inPlay = new Set(packages.filter(p => p.status === "open").flatMap(p => p.cost_codes || []));
        if (sheet) sheet.sel.forEach((set, code) => { if (set.size) inPlay.add(code); });
        return SECTIONS.filter(k => !shownAreas().some(a => a.kind === k.kind))
            .map(k => ({ ...k, codes: visibleCodes().filter(c => inPlay.has(c) && partBy.get(c) === k.kind) })).filter(k => k.codes.length);
    }
    function renderParts(hide) {
        const box = $("bdParts"); box.hidden = hide; if (hide) return;
        const names = l => `${l.slice(0, 3).map(codeLabel).join(", ")}${l.length > 3 ? ` and ${l.length - 3} more` : ""}`;
        box.innerHTML = missingParts().map(k => `<div class="pm-warn"><p>${setupType ? `<b>This project doesn't have ${esc(k.name)} yet.</b> ${esc(names(k.codes))} ${k.codes.length === 1 ? "goes" : "go"} there, so add it to give the price a place in the budget.` : `<b>${esc(names(k.codes))} should be one price, but vendors are asked for a price on each building.</b> ${k.codes.length === 1 ? "It goes" : "They go"} under ${esc(k.name)}, and this project doesn't have that part yet.`}</p>${canManage ? `<button type="button" class="auth-button auth-button--secondary" data-part-add="${k.kind}">Add ${esc(k.name)}</button>` : `<p>Ask someone who manages bids to add it.</p>`}</div>`).join("")
            + (canManage && !reviewing ? `<button type="button" class="bl-link-btn" data-part-edit>Add a building or part</button>` : "");
    }
    // After a part is added: open invites for its codes ask for one price, unless a vendor already priced them by building.
    async function onePrice(kinds) {
        let fixed = 0, kept = 0;
        for (const pkg of packages) {
            const code = (pkg.cost_codes || [])[0];
            if (pkg.status !== "open" || (pkg.cost_codes || []).length !== 1 || !kinds.includes(partBy.get(code))) continue;
            const want = pricedAreas(code).map(a => a.id), have = pkg.area_ids || [], mine = new Set(pkgInvites(pkg).map(i => i.id));
            if (!want.length || (have.length === want.length && want.every(id => have.includes(id)))) continue;
            if (prices.some(p => mine.has(p.invite_id)) || pkgInvites(pkg).some(i => i.status === "bid_received" || i.bid_amount != null)) { kept++; continue; }
            const { data, error } = await client().from("bid_packages").update({ area_ids: want }).eq("id", pkg.id).eq("status", "open").select("id");
            if (error || !data || !data.length) kept++; else { pkg.area_ids = want; fixed++; }
        }
        return (fixed ? ` ${plural(fixed, "open invite")} now ask${fixed === 1 ? "s" : ""} for one price.` : "") + (kept ? ` ${plural(kept, "invite")} stayed the same because a vendor already priced ${kept === 1 ? "it" : "them"}.` : "");
    }
    async function addPart(btn) {
        const i = SECTIONS.findIndex(k => k.kind === btn.dataset.partAdd), k = SECTIONS[i], row = areas.find(a => a.kind === k.kind);
        btn.disabled = true; btn.textContent = "Adding";
        const res = row ? await client().from("bid_areas").update({ enabled: true }).eq("id", row.id).select("id")
            : await client().from("bid_areas").insert({ project_id: project.id, kind: k.kind, name: k.name, building_count: 1, enabled: true, sort_order: 100 + i }).select("id");
        if (res.error || !res.data || !res.data.length) { toast(res.error ? `Couldn't add it: ${res.error.message}` : "You don't have permission to add parts.", "error"); await load(); return; }
        await load();
        const said = await onePrice([k.kind]);
        render(); toast(`${k.name} added.${said}`);
    }
    const budgetAreas = code => { const a = pricedAreas(code); return a.length ? a : shownAreas(); };
    const areaFacts = a => {
        if (isSection(a)) return a.name;
        const nums = String(a.building_numbers || "").split(/\s*,\s*/).filter(Boolean);
        return `${a.name} × ${a.building_count}${nums.length ? ` (#${nums.join(", #")})` : ""}`;
    };

    async function callBidFunction(body) {
        try {
            const { data, error } = await client().functions.invoke("bid-invites", { body });
            if (error) {
                let message = error.message || "The bid service didn't respond.";
                let code = null;
                try {
                    const payload = error.context && typeof error.context.json === "function" ? await error.context.json() : null;
                    if (payload && payload.error) message = payload.error;
                    if (payload && payload.code) code = payload.code;
                } catch (e) {  }
                return { error: message, code };
            }
            if (data && data.ok === false) return { error: data.error || "Something went wrong.", code: data.code || null };
            return { data };
        } catch (err) {
            return { error: err && err.message ? err.message : "The bid service didn't respond." };
        }
    }

    function openFile(file) {
        if (!file || !file.storage_path || !window.FilePreview) return;
        window.FilePreview.open({
            name: file.file_name,
            getUrl: async () => {
                const { data, error } = await client().storage.from(file.bucket || "project-documents").createSignedUrl(file.storage_path, 600);
                if (error || !data?.signedUrl) throw error || new Error("no url");
                return data.signedUrl;
            },
        });
    }

    async function load() {
        $("bdLoading").style.display = "block";
        try {
            const [codeRes, areaRes, lineRes, pkgRes] = await Promise.all([
                client().from("bid_cost_codes").select("*").eq("active", true).order("sort_order"),
                client().from("bid_areas").select("*").eq("project_id", project.id).order("sort_order"),
                client().from("bid_lines").select("*").eq("project_id", project.id),
                client().from("bid_packages").select("*").eq("project_id", project.id).order("created_at", { ascending: false }),
            ]);
            for (const r of [codeRes, areaRes, lineRes, pkgRes]) if (r.error) throw r.error;
            codes = codeRes.data || [];
            codeMap = new Map(codes.map(c => [c.code, c]));
            const order = { building: 0, site_work: 1, hardscape: 2, amenities: 3, general: 4 };
            areas = (areaRes.data || []).slice().sort((a, b) => (order[a.kind] - order[b.kind]) || (a.sort_order - b.sort_order) || String(a.created_at).localeCompare(String(b.created_at)));
            lines = lineRes.data || [];
            packages = pkgRes.data || [];
            invites = []; prices = []; files = new Map(); pkgFiles = new Map();
            const ids = packages.map(p => p.id);
            if (ids.length) {
                const [invRes, linkRes] = await Promise.all([
                    client().from("bid_invites").select("*").in("package_id", ids).order("company_name"),
                    client().from("bid_package_files").select("package_id, sort_order, project_files(id, file_name, bucket, storage_path)").in("package_id", ids).order("sort_order"),
                ]);
                if (invRes.error) throw invRes.error;
                invites = invRes.data || [];
                (linkRes.data || []).forEach(l => {
                    const f = Array.isArray(l.project_files) ? l.project_files[0] : l.project_files;
                    if (!f) return;
                    if (!pkgFiles.has(l.package_id)) pkgFiles.set(l.package_id, []);
                    pkgFiles.get(l.package_id).push(f);
                });
            }
            const invIds = invites.map(i => i.id);
            if (invIds.length) {
                const { data, error } = await client().from("bid_invite_prices").select("*").in("invite_id", invIds);
                if (error) throw error;
                prices = data || [];
                const fileIds = invites.map(i => i.proposal_file_id).filter(Boolean);
                if (fileIds.length) {
                    const { data: f } = await client().from("project_files").select("id, file_name, bucket, storage_path").in("id", fileIds);
                    (f || []).forEach(x => files.set(String(x.id), x));
                }
            }
        } catch (err) {
            $("bdLoading").style.display = "none";
            const missing = /bid_areas|bid_cost_codes|bid_lines|winner_invite_id|does not exist/i.test(String(err && err.message));
            setMessage(missing
                ? "Bids isn't set up in the database yet. Run sql/supabase-bid-leveling-setup.sql and sql/supabase-bids-v2-setup.sql in Supabase › SQL Editor."
                : `Couldn't load bids: ${err && err.message ? err.message : err}`, "error");
            return;
        }
        coiTemplate = window.CoiTemplate ? await window.CoiTemplate.load(project.id) : null;
        const hid = await client().from("bid_project_hidden_codes").select("cost_code").eq("project_id", project.id);
        sheetReady = !hid.error;
        hiddenCodes = new Set((hid.data || []).map(r => r.cost_code));
        const [setupRes, draftRes, partRes, ruleRes] = await Promise.all([
            client().from("project_setups").select("building_type_id, building_type, status, answers").eq("project_id", project.id).maybeSingle(),
            client().from("bid_invite_drafts").select("data, updated_at, updated_by_name").eq("project_id", project.id).maybeSingle(),
            client().from("project_cost_codes").select("cost_code, part").eq("project_id", project.id).eq("included", true),
            client().from("cost_code_rules").select("vendor_tag_id, part"),
        ]);
        // Where each cost code's money goes: this project's own list first, then the Cost Codes page.
        const byTag = new Map((ruleRes.data || []).map(r => [String(r.vendor_tag_id), r.part]));
        partBy = new Map(codes.filter(c => c.vendor_tag_id && byTag.has(String(c.vendor_tag_id))).map(c => [c.code, byTag.get(String(c.vendor_tag_id))]));
        (partRes.data || []).forEach(r => partBy.set(r.cost_code, r.part));
        setupType = setupRes.data && setupRes.data.status === "done" && setupRes.data.building_type_id ? { id: String(setupRes.data.building_type_id), name: setupRes.data.building_type || "this building type" } : null;
        // null = the New Project questions aren't installed, so the older buildings popup is used.
        jobSetup = setupRes.error ? null : setupRes.data || { status: "none" };
        draftRow = draftRes.data || null;
        $("bdLoading").style.display = "none";
        render();
    }

    function packageLines(pkg) {
        if (!hasLines(pkg)) return [];
        const inv = new Map(pkgInvites(pkg).map(i => [i.id, i]));
        const out = [];
        shownAreas().filter(a => pkg.area_ids.includes(a.id)).forEach(a => {
            pkg.cost_codes.slice().sort(codeSort).forEach(code => {
                const row = lines.find(l => l.area_id === a.id && l.cost_code === code) || null;
                const bids = prices
                    .filter(p => p.area_id === a.id && p.cost_code === code && inv.has(p.invite_id))
                    .map(p => ({ invite: inv.get(p.invite_id), amount: Number(p.amount) }))
                    .filter(b => b.invite.status !== "not_bidding")
                    .sort((x, y) => x.amount - y.amount);
                const saved = row && row.winner_invite_id && inv.has(row.winner_invite_id) ? row.winner_invite_id : null;
                out.push({ area: a, code, row, bids, budget: row ? num(row.budget) : null, winnerId: saved });
            });
        });
        return out;
    }

    function currentWinner(pkg, l) {
        if (l.winnerId) return l.winnerId;
        const key = lineKey(l.area.id, l.code);
        if (picks.has(key)) return picks.get(key);
        return l.bids[0] ? l.bids[0].invite.id : "";
    }

    function packageTotals(pkg) {
        const invs = pkgInvites(pkg);
        const t = { invited: invs.filter(i => i.status !== "pending").length, bids: invs.filter(i => HAS_BID.includes(i.status)).length, waiting: invs.filter(i => WAITING.includes(i.status)).length, best: null, budget: null, awarded: invs.filter(i => i.status === "awarded") };
        if (hasLines(pkg)) {
            packageLines(pkg).forEach(l => {
                const m = mult(l.area);
                if (l.bids.length) t.best = (t.best || 0) + l.bids[0].amount * m;
                if (l.budget !== null) t.budget = (t.budget || 0) + l.budget * m;
            });
        } else {
            const amounts = invs.filter(i => HAS_BID.includes(i.status) && i.bid_amount != null).map(i => Number(i.bid_amount));
            if (amounts.length) t.best = Math.min(...amounts);
        }
        return t;
    }

    function statusChip(pkg, t) {
        if (pkg.status === "draft") return `<span class="bd-chip bd-chip--warn">Draft</span>`;
        if (pkg.status === "awarded") return `<span class="bd-chip bd-chip--done">Awarded · ${esc(t.awarded.map(i => i.company_name).join(", "))}</span>`;
        if (pkg.status === "closed") return `<span class="bd-chip">Closed</span>`;
        if (t.bids && (!t.waiting || (pkg.due_at && new Date(pkg.due_at) < new Date()))) return `<span class="bd-chip bd-chip--done">Ready to award</span>`;
        return `<span class="bd-chip">Bidding${t.waiting ? ` · ${t.waiting} waiting` : ""}</span>`;
    }

    function render() {
        const params = new URLSearchParams(window.location.search);
        openPkgId = params.get("package");
        const pkg = openPkgId ? packages.find(p => p.id === openPkgId && p.status !== "draft") : null;
        const setup = !pkg && canSend && needsSetup();
        let sheet = !pkg && canSend && !setup;
        const live = packages.some(p => p.status !== "draft");
        // Once invites are out, the bid sheet comes first. Invites is one tab over.
        const results = !pkg && !setup && !reviewing && live && !!window.BidSheet && (!canSend || params.get("view") !== "invites");
        if (results) sheet = false;
        $("bdTabs").hidden = !(live && !pkg && !setup && !reviewing && canSend);
        document.querySelectorAll("#bdTabs [data-bd-tab]").forEach(b => b.setAttribute("aria-selected", String((b.dataset.bdTab === "sheet") === results)));
        $("bdResultsView").classList.toggle("hidden", !results);
        $("bdListView").classList.toggle("hidden", !!pkg || sheet || setup || results);
        $("bdPackageView").classList.toggle("hidden", !pkg);
        if (!sheet) reviewing = false;
        $("bdSheetView").classList.toggle("hidden", !sheet || reviewing);
        $("bdReviewView").classList.toggle("hidden", !sheet || !reviewing);
        $("bdSetupView").classList.toggle("hidden", !setup);
        $("bdCards").classList.toggle("hidden", !!pkg || setup || reviewing);
        renderParts(!!pkg || setup || !areas.some(a => a.kind === "building"));
        if (pkg) renderPackage(pkg);
        else if (results) renderResults();
        else if (setup) renderSetupSteps();
        else if (sheet) { if (reviewing) renderReview(); else renderSheet(); }
        else renderList();
    }

    /* ---------- the bid sheet (js/bid-sheet.js) ---------- */
    function renderResults() {
        mountCards();
        const params = new URLSearchParams(window.location.search), code = params.get("code"), todo = params.get("do");
        if (code || todo) { params.delete("code"); params.delete("do"); history.replaceState(null, "", `${window.location.pathname}?${params}`); }
        if (code && todo === "bid" && !packageForCode(code) && canSend) { goInvites(code); return; }
        window.BidSheet.render($("bsRoot"), {
            project, canManage, canSend, can: { accept: can("bids.accept"), own: can("bids.own_number"), back: can("bids.send_back") }, areas: shownAreas(), lines, packages, invites, prices, files, codeLabel, codeSort, visibleCodes, budgetAreas, status: STATUS,
            included: c => !setupType || partBy.has(c), call: callBidFunction, openFile, toast, load, goInvites, addBid: bidByHand,
            names: l => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}` : l[0] || ""),
            saveOurs: (c, areaId, v) => saveSheetBudget(c, areaId, v === null ? "" : String(v)),
            vendorCounts: async () => { const v = await loadVendorData(), m = new Map(), tag = new Map(codes.filter(c => c.vendor_tag_id).map(c => [String(c.vendor_tag_id), c.code])); v.companyTags.forEach(t => { const c = tag.get(String(t.tag_id)); if (c) m.set(c, (m.get(c) || 0) + 1); }); return m; },
        }, { code }).then(() => { if (code && todo === "have") bidByHand(code); });
    }
    function goInvites(code) {
        const params = new URLSearchParams(window.location.search);
        params.set("view", "invites"); params.delete("package");
        history.pushState(null, "", `${window.location.pathname}?${params}`);
        $("bdSheetSearch").value = code || "";
        render(); window.scrollTo(0, 0);
    }
    // A bid that came in by email or phone. Codes that never went out get a bid invite first, with nobody emailed.
    async function bidByHand(code) {
        let pkg = packageForCode(code);
        if (!pkg) {
            const { data, error } = await client().from("bid_packages").insert({
                project_id: project.id, name: `${code} ${codeLabel(code)}`, due_at: new Date().toISOString(), contact_name: staffName(), contact_email: (profile() || {}).email || "",
                cost_codes: [code], area_ids: pricedAreas(code).map(a => a.id), status: "open", remind_no_response: false, remind_before_due: false, created_by_name: staffName(),
            }).select("*").single();
            if (error) { toast(`Couldn't add the bid: ${error.message}`, "error"); return; }
            pkg = data; packages.unshift(pkg);
        }
        openAddBid(pkg);
    }

    function renderList() {
        $("bdNewBtn").classList.toggle("hidden", !canSend);
        const shown = shownAreas();
        $("bdBuildings").innerHTML = areas.length
            ? `Buildings: ${shown.map(a => esc(areaFacts(a))).join(" · ")}${canManage ? ` · <button type="button" class="bl-link-btn" data-act="setup">Edit</button>` : ""}`
            : `No buildings set up yet.${canManage ? ` <button type="button" class="bl-link-btn" data-act="setup">Set up buildings</button>` : ""} Bid packages with cost codes need them.`;

        let ready = 0, bidsIn = 0, invited = 0, waiting = 0, awardedAmt = 0, awardedPk = 0, diff = 0, hasDiff = false;
        const live = packages.filter(p => p.status !== "draft");
        live.forEach(p => {
            const t = packageTotals(p);
            bidsIn += t.bids; invited += t.invited; waiting += t.waiting;
            if (p.status === "open" && t.bids && (!t.waiting || (p.due_at && new Date(p.due_at) < new Date()))) ready += 1;
            if (p.status === "awarded") { awardedPk += 1; t.awarded.forEach(i => { awardedAmt += Number(i.awarded_amount ?? i.bid_amount ?? 0); }); }
            if (t.best !== null && t.budget !== null) { diff += t.best - t.budget; hasDiff = true; }
        });
        $("bdStats").innerHTML = `
            <div class="bl-stat"><span>Bid packages</span><strong>${live.length}</strong><em>${ready} ready to award</em></div>
            <div class="bl-stat"><span>Bids in</span><strong>${bidsIn} of ${invited}</strong><em class="${waiting ? "bd-warn" : ""}">${waiting} still waiting</em></div>
            <div class="bl-stat"><span>Awarded</span><strong>${esc(money(awardedAmt))}</strong><em>${awardedPk} of ${live.length} packages</em></div>
            <div class="bl-stat"><span>Best bids vs budget</span><strong class="${diff > 0 ? "bl-over" : ""}">${hasDiff ? esc(diff > 0 ? `${money(diff)} over` : `${money(Math.abs(diff))} under`) : "—"}</strong><em>on packages with bids and budgets</em></div>`;

        if (!packages.length) {
            $("bdTable").innerHTML = `<div class="bl-empty"><p><strong>No bid packages yet.</strong></p><p>${canSend ? "Click <strong>+ New bid package</strong> to send your first one." : "Nothing has been sent for this project yet."}</p></div>`;
        } else {
            let html = `<div class="bd-row bd-row--head"><div>Package</div><div>Due</div><div>Bids</div><div class="bl-num">Best total</div><div class="bl-num">Budget</div><div class="bl-num">vs budget</div><div>Status</div><div></div></div>`;
            packages.forEach(p => {
                const t = packageTotals(p);
                const d = t.best !== null && t.budget !== null ? t.best - t.budget : null;
                const sub = hasLines(p) ? `Cost codes ${p.cost_codes.slice().sort(codeSort).join(", ")}` : "One total per vendor";
                const action = p.status === "draft"
                    ? (canSend ? `<button type="button" class="bl-review-btn" data-act="continue" data-pkg="${esc(p.id)}">Continue</button>` : "")
                    : `<button type="button" class="bl-review-btn" data-act="open" data-pkg="${esc(p.id)}">Open</button>`;
                html += `
                    <div class="bd-row" data-act="${p.status === "draft" ? "continue" : "open"}" data-pkg="${esc(p.id)}">
                        <div class="bd-pkg"><strong>${esc(p.name)}</strong><span>${esc(sub)}</span></div>
                        <div class="bl-soft bl-small">${p.status === "awarded" ? `Awarded ${esc(shortDate(p.awarded_at))}` : p.due_at ? `Due ${esc(shortDate(p.due_at))}` : "—"}</div>
                        <div class="bl-small">${p.status === "draft" ? "—" : `${t.bids} of ${t.invited}`}</div>
                        <div class="bl-num"><strong>${esc(money(t.best))}</strong></div>
                        <div class="bl-num bl-soft">${esc(money(t.budget))}</div>
                        <div class="bl-num ${d > 0 ? "bl-over" : "bl-soft"}">${esc(signed(d))}</div>
                        <div>${statusChip(p, t)}</div>
                        <div class="bl-action">${action}</div>
                    </div>`;
            });
            $("bdTable").innerHTML = html;
        }

        mountCards();
    }

    function mountCards() {
        if (window.CoiTemplate && !$("bdCoiTemplate").dataset.mounted) {
            $("bdCoiTemplate").dataset.mounted = "1";
            window.CoiTemplate.mount($("bdCoiTemplate"), { project, canManage });
        }
        if (window.VendorPaperwork) {
            if (!paperwork) paperwork = window.VendorPaperwork.mount($("bdPaperwork"), { project, canManage, call: callBidFunction });
            else paperwork.reload();
        }
    }

    function go(pkgId, opts) {
        const params = new URLSearchParams(window.location.search);
        if (pkgId) params.set("package", pkgId); else params.delete("package");
        if (opts && opts.sheet) params.set("sheet", "1"); else params.delete("sheet");
        history.pushState(null, "", `${window.location.pathname}?${params.toString()}`);
        picks = new Map();
        render();
        window.scrollTo(0, 0);
    }

    function renderPackage(pkg) {
        const t = packageTotals(pkg);
        const invs = pkgInvites(pkg);
        const open = pkg.status === "open";
        $("bdPkgKicker").textContent = `${t.bids} of ${t.invited} bids in${pkg.due_at ? ` · due ${dateTime(pkg.due_at)}` : ""}${hasLines(pkg) ? " · prices are per building" : ""}`;
        $("bdPkgTitle").textContent = pkg.name;
        $("bdAddBidBtn").classList.toggle("hidden", !(canManage && open));
        $("bdAwardBtn").classList.toggle("hidden", !(canManage && open && t.bids && can("bids.accept")));
        $("bdRemindBtn").classList.toggle("hidden", !(canManage && open && t.waiting));
        $("bdRemindBtn").textContent = `Remind waiting (${t.waiting})`;
        const plans = pkgFiles.get(pkg.id) || [];
        $("bdPkgMeta").innerHTML = [
            pkg.scope ? `<span>${esc(pkg.scope)}</span>` : "",
            plans.length ? `<span>Plans: ${plans.map((f, i) => `<button type="button" class="bl-link-btn" data-act="plan" data-index="${i}">${esc(f.file_name)}</button>`).join(", ")}</span>` : "",
        ].filter(Boolean).join("");

        if (hasLines(pkg)) renderMatrix(pkg, invs, open);
        else renderTotals(pkg, invs, open);
        renderVendors(pkg, invs, open);
    }

    function vendorHead(inv) {
        const file = inv.proposal_file_id ? files.get(String(inv.proposal_file_id)) : null;
        const status = HAS_BID.includes(inv.status) ? (file ? `<button type="button" class="bl-link-btn" data-act="proposal" data-file="${esc(file.id)}">Proposal</button>` : "") : `<span class="bd-head-status">${esc(STATUS[inv.status] || inv.status)}</span>`;
        return `<div class="bl-num bd-vhead"><strong>${esc(inv.company_name)}</strong>${status}</div>`;
    }

    function renderMatrix(pkg, invs, open) {
        const ls = packageLines(pkg);
        const cols = invs.filter(i => i.status !== "pending" && i.status !== "failed");
        const template = `minmax(220px, 1.5fr) 120px ${cols.map(() => "minmax(120px, 1fr)").join(" ")} 180px`;
        let html = `<div class="bd-matrix" style="--bd-cols:${template}">
            <div class="bd-mrow bd-row--head"><div>Cost code</div><div class="bl-num">Budget</div>${cols.map(vendorHead).join("")}<div>Winner</div></div>`;
        let lastArea = null;
        ls.forEach(l => {
            if (l.area.id !== lastArea) {
                lastArea = l.area.id;
                html += `<div class="bd-area">${esc(l.area.name)} <span>${isSection(l.area) ? "whole site" : `× ${l.area.building_count} building${l.area.building_count === 1 ? "" : "s"}`}</span></div>`;
            }
            const low = l.bids[0] ? l.bids[0].amount : null;
            const winner = currentWinner(pkg, l);
            const cells = cols.map(inv => {
                const b = l.bids.find(x => x.invite.id === inv.id);
                if (!b) return `<div class="bl-num bl-soft bd-np">${HAS_BID.includes(inv.status) ? "Not priced" : "—"}</div>`;
                return `<div class="bl-num ${b.amount === low ? "bd-low" : ""}">${esc(money(b.amount))}</div>`;
            }).join("");
            let winCell;
            if (!open || !canManage) {
                const w = l.bids.find(b => b.invite.id === l.winnerId);
                winCell = w ? `<span class="bl-awarded"><span class="bl-check" aria-hidden="true"></span>${esc(w.invite.company_name)}</span>` : `<span class="bl-soft">—</span>`;
            } else if (!l.bids.length) {
                winCell = `<span class="bl-soft bl-small">No bids yet</span>`;
            } else {
                winCell = `<select class="bd-winner" aria-label="Winner for ${esc(l.code)} on ${esc(l.area.name)}" data-key="${esc(lineKey(l.area.id, l.code))}">
                    ${l.bids.map(b => `<option value="${esc(b.invite.id)}" ${b.invite.id === winner ? "selected" : ""}>${esc(b.invite.company_name)}</option>`).join("")}
                    <option value="" ${winner === "" ? "selected" : ""}>No award</option></select>`;
            }
            const budget = canManage && open
                ? `<button type="button" class="bd-budget" data-act="budget" data-area="${esc(l.area.id)}" data-code="${esc(l.code)}" title="Edit budget">${esc(l.budget === null ? "Add" : money(l.budget))}</button>`
                : esc(money(l.budget));
            html += `<div class="bd-mrow">
                <div class="bl-item"><span class="bl-code">${esc(l.code)}</span><span class="bl-desc">${esc(codeLabel(l.code))}</span></div>
                <div class="bl-num bl-soft">${budget}</div>${cells}<div>${winCell}</div></div>`;
        });
        const tot = cols.map(inv => {
            let s = 0, any = false, missing = false;
            ls.forEach(l => { const b = l.bids.find(x => x.invite.id === inv.id); if (b) { s += b.amount * mult(l.area); any = true; } else missing = true; });
            return `<div class="bl-num">${any ? esc(money(s)) : "—"}${any && missing ? `<span class="bd-partial">partial</span>` : ""}</div>`;
        }).join("");
        const budgetAll = ls.reduce((s, l) => s + (l.budget || 0) * mult(l.area), 0);
        html += `<div class="bd-mrow bd-row--total"><div>Vendor total, all buildings</div><div class="bl-num bl-soft">${esc(money(budgetAll || null))}</div>${tot}<div></div></div></div>`;
        $("bdMatrix").innerHTML = html;
        renderPicks(pkg);
    }

    function renderTotals(pkg, invs, open) {
        const bids = invs.filter(i => HAS_BID.includes(i.status) && i.bid_amount != null).sort((a, b) => Number(a.bid_amount) - Number(b.bid_amount));
        const winner = picks.get("single") || (bids.find(i => i.status === "awarded") || bids[0] || {}).id || "";
        if (!picks.has("single") && winner) picks.set("single", winner);
        let html = `<div class="bd-matrix" style="--bd-cols:minmax(200px,1.5fr) 160px 1fr 140px"><div class="bd-mrow bd-row--head"><div>Vendor</div><div class="bl-num">Bid total</div><div>Notes</div><div>Winner</div></div>`;
        if (!bids.length) html += `<div class="bl-empty"><p>No bids yet.</p></div>`;
        bids.forEach((i, n) => {
            const file = i.proposal_file_id ? files.get(String(i.proposal_file_id)) : null;
            html += `<div class="bd-mrow"><div><strong>${esc(i.company_name)}</strong>${file ? ` · <button type="button" class="bl-link-btn" data-act="proposal" data-file="${esc(file.id)}">Proposal</button>` : ""}</div>
                <div class="bl-num ${n === 0 ? "bd-low" : ""}">${esc(money(i.bid_amount))}</div>
                <div class="bl-soft bl-small">${esc(i.bid_notes || "")}</div>
                <div>${open && canManage ? `<label class="bd-radio"><input type="radio" name="bdSingle" value="${esc(i.id)}" ${i.id === winner ? "checked" : ""}> Winner</label>` : (i.status === "awarded" ? `<span class="bl-awarded"><span class="bl-check" aria-hidden="true"></span>Awarded</span>` : "")}</div></div>`;
        });
        html += `</div>`;
        $("bdMatrix").innerHTML = html;
        renderPicks(pkg);
    }

    function computePicks(pkg) {
        const out = new Map();
        if (hasLines(pkg)) {
            packageLines(pkg).forEach(l => {
                const id = currentWinner(pkg, l);
                if (!id) return;
                const b = l.bids.find(x => x.invite.id === id);
                if (!b) return;
                if (!out.has(id)) out.set(id, { invite: b.invite, amount: 0, budget: 0, what: [], lines: [] });
                const o = out.get(id);
                o.amount += b.amount * mult(l.area);
                o.budget += (l.budget || 0) * mult(l.area);
                o.lines.push({ area_id: l.area.id, cost_code: l.code, invite_id: id });
                const label = `${l.code} ${codeLabel(l.code)}`;
                if (!o.what.includes(label)) o.what.push(label);
            });
        } else {
            const id = picks.get("single");
            const inv = invites.find(i => i.id === id);
            if (inv) out.set(id, { invite: inv, amount: Number(inv.bid_amount), budget: 0, what: [pkg.name], lines: [] });
        }
        return out;
    }

    function renderPicks(pkg) {
        const bar = $("bdPicks");
        const open = pkg.status === "open";
        const chosen = computePicks(pkg);
        if (!chosen.size) { bar.classList.add("hidden"); return; }
        bar.classList.remove("hidden");
        let total = 0, budget = 0;
        const items = Array.from(chosen.values()).map(o => {
            const amt = open ? o.amount : Number(o.invite.awarded_amount ?? o.amount);
            total += amt; budget += o.budget;
            return `<div class="bl-stat"><span>${esc(o.invite.company_name)} · ${esc(o.what.map(w => w.replace(/^\d+\s/, "")).join(", "))}</span><strong>${esc(money(amt))}</strong></div>`;
        }).join("");
        const d = budget ? total - budget : null;
        $("bdPicksBody").innerHTML = `${items}<div class="bl-stat"><span>${open ? "Your picks total" : "Awarded total"}</span><strong>${esc(money(total))}${d !== null ? ` <small class="${d > 0 ? "bl-over" : ""}">${esc(d > 0 ? `${money(d)} over budget` : `${money(Math.abs(d))} under budget`)}</small>` : ""}</strong></div>`;
        $("bdPicksAwardBtn").classList.toggle("hidden", !(open && canManage && can("bids.accept")));
        $("bdPkgNote").classList.toggle("hidden", !(open && canManage));
    }

    function renderVendors(pkg, invs, open) {
        const rows = invs.map(inv => {
            const acts = [];
            if (canManage && open) {
                if (inv.status === "pending" || inv.status === "failed") acts.push(`<button type="button" class="bl-link-btn" data-act="retry" data-invite="${esc(inv.id)}">Send again</button>`);
                if (WAITING.includes(inv.status)) acts.push(`<button type="button" class="bl-link-btn" data-act="remind" data-invite="${esc(inv.id)}" ${busy.has(inv.id) ? "disabled" : ""}>${busy.has(inv.id) ? "Sending…" : "Remind"}</button>`);
            }
            if (canManage && inv.status === "awarded") {
                const label = busy.has(inv.id) ? "Sending…" : inv.coi_requested_at && !inv.coi_received_at ? "Re-send COI request" : inv.coi_received_at ? "" : "Request COI";
                if (label) acts.push(`<button type="button" class="bl-link-btn" data-act="coi" data-invite="${esc(inv.id)}" ${busy.has(inv.id) || !coiTemplate ? "disabled" : ""}>${label}</button>`);
            }
            const extra = inv.status === "failed" && inv.send_error ? ` · ${inv.send_error}` : inv.status === "not_bidding" && inv.decline_note ? ` · ${inv.decline_note}` : inv.status === "awarded" ? ` · ${money(inv.awarded_amount ?? inv.bid_amount)}${inv.coi_received_at ? " · COI on file" : ""}` : "";
            return `<div class="bd-vrow"><div><strong>${esc(inv.company_name)}</strong><span class="bl-soft bl-small">${esc(inv.contact_email || "")}</span></div>
                <div class="bl-small">${esc(STATUS[inv.status] || inv.status)}${esc(extra)}</div><div class="bd-vacts">${acts.join("")}</div></div>`;
        }).join("");
        $("bdVendors").innerHTML = rows || `<p class="bl-soft">No vendors on this package.</p>`;
    }

    async function editBudget(areaId, code, btn) {
        const l = lines.find(x => x.area_id === areaId && x.cost_code === code);
        const input = document.createElement("input");
        input.type = "text";
        input.inputMode = "decimal";
        input.className = "bd-budget-input";
        input.value = l && l.budget != null ? plainAmount(l.budget) : "";
        input.setAttribute("aria-label", `Budget per building for ${code}`);
        btn.replaceWith(input);
        input.focus();
        input.select();
        let done = false;
        const finish = async save => {
            if (done) return;
            done = true;
            if (!save) { render(); return; }
            const v = parseMoney(input.value);
            if (Number.isNaN(v)) { toast("The budget has to be a number, like 312000.", "error"); render(); return; }
            const res = l
                ? await client().from("bid_lines").update({ budget: v, updated_by_name: staffName() }).eq("id", l.id).select("id")
                : await client().from("bid_lines").insert({ project_id: project.id, area_id: areaId, cost_code: code, budget: v, updated_by_name: staffName() }).select("id");
            if (res.error || !res.data || !res.data.length) { toast(`Couldn't save the budget: ${res.error ? res.error.message : "permission denied"}`, "error"); }
            await load();
        };
        input.addEventListener("keydown", e => { if (e.key === "Enter") finish(true); if (e.key === "Escape") finish(false); });
        input.addEventListener("blur", () => finish(true));
    }

    function openAward() {
        const pkg = packages.find(p => p.id === openPkgId);
        if (!pkg || !canManage) return;
        const chosen = computePicks(pkg);
        if (!chosen.size) { toast("Pick at least one winner.", "error"); return; }
        const winnerIds = new Set(chosen.keys());
        const losers = pkgInvites(pkg).filter(i => i.status === "bid_received" && !winnerIds.has(i.id));
        $("bdAwardTitle").textContent = `Award ${pkg.name}`;
        $("bdAwardWinners").innerHTML = Array.from(chosen.entries()).map(([id, o]) => `
            <div class="bd-winner-card">
                <div class="bd-winner-top"><strong>${esc(o.invite.company_name)}</strong><span>${esc(money(o.amount))}</span></div>
                <span class="bl-soft bl-small">${esc(o.what.join(", "))}</span>
                <label class="bd-neg">Negotiated contract amount <em>(optional)</em>
                    <span class="bid-money-input"><span>$</span><input type="text" inputmode="decimal" data-neg="${esc(id)}" placeholder="${esc(plainAmount(o.amount))}" autocomplete="off"></span></label>
            </div>`).join("");
        $("bdAwardLosers").textContent = losers.length ? `Not selected: ${losers.map(i => i.company_name).join(", ")}` : "";
        const names = Array.from(chosen.values()).map(o => o.invite.company_name);
        $("bdAwardNotifyWinnerLabel").textContent = `Email ${names.join(" and ")} the award and ask for their COI`;
        $("bdAwardNotifyWinner").checked = true;
        $("bdAwardNotifyOthersRow").classList.toggle("hidden", !losers.length);
        $("bdAwardNotifyOthersLabel").textContent = `Email ${losers.map(i => i.company_name).join(", ")} a "not selected" note`;
        $("bdAwardNotifyOthers").checked = losers.length > 0;
        $("bdAwardConfirmBtn").textContent = `Award ${chosen.size === 1 ? names[0] : `${chosen.size} vendors`}`;
        $("bdAwardConfirmBtn").disabled = false;
        $("bdAwardCoiTpl").classList.add("hidden");
        formMsg("bdAwardMessage", "");
        openOverlay("bdAwardOverlay");
    }

    async function confirmAward(event) {
        event.preventDefault();
        const pkg = packages.find(p => p.id === openPkgId);
        if (!pkg) return;
        const chosen = computePicks(pkg);
        const amounts = {};
        for (const input of document.querySelectorAll("#bdAwardWinners [data-neg]")) {
            const v = parseMoney(input.value);
            if (Number.isNaN(v)) { formMsg("bdAwardMessage", "Negotiated amounts have to be numbers, like 925000.", "error"); return; }
            if (v) amounts[input.dataset.neg] = v;
        }
        $("bdAwardConfirmBtn").disabled = true;
        formMsg("bdAwardMessage", "Awarding…");
        const notify = { notify_winner: $("bdAwardNotifyWinner").checked, notify_others: $("bdAwardNotifyOthers").checked };
        let result;
        if (hasLines(pkg)) {
            const picked = [];
            chosen.forEach(o => picked.push(...o.lines));
            result = await callBidFunction({ action: "award_split", package_id: pkg.id, lines: picked, amounts, ...notify });
        } else {
            const [id] = chosen.keys();
            if (amounts[id]) {
                const { error } = await client().from("bid_invites").update({ awarded_amount: amounts[id] }).eq("id", id);
                if (error) { formMsg("bdAwardMessage", `Couldn't save the amount: ${error.message}`, "error"); $("bdAwardConfirmBtn").disabled = false; return; }
            }
            result = await callBidFunction({ action: "award", package_id: pkg.id, invite_id: id, ...notify });
        }
        if (result.error) {
            if (result.code === "no_template" && window.CoiTemplate) {
                const box = $("bdAwardCoiTpl");
                box.classList.remove("hidden");
                if (!box.dataset.mounted) {
                    box.dataset.mounted = "1";
                    window.CoiTemplate.mount(box, { project, canManage, intro: "Post this project's COI template first. The award email asks for the vendor's COI, and they can't upload it without the template." });
                }
            }
            formMsg("bdAwardMessage", `Couldn't award: ${result.error}`, "error");
            $("bdAwardConfirmBtn").disabled = false;
            return;
        }
        closeOverlay("bdAwardOverlay");
        const data = result.data || {};
        const failed = data.failed || [];
        toast(failed.length
            ? `Awarded, but ${failed.length} email${failed.length === 1 ? "" : "s"} didn't send (${failed.map(f => f.company_name).join(", ")}).`
            : `Awarded${data.emailed ? ` · ${data.emailed} email${data.emailed === 1 ? "" : "s"} sent` : ""}. Generate contracts from the Accounts page.`, failed.length ? "error" : "success");
        picks = new Map();
        await load();
    }

    async function remind(ids, label) {
        ids.forEach(id => busy.add(id));
        render();
        const { data, error } = await callBidFunction({ action: "remind", invite_ids: ids });
        ids.forEach(id => busy.delete(id));
        if (error) toast(`Couldn't send reminders: ${error}`, "error");
        else toast(`Reminder sent to ${label}${data && data.failed && data.failed.length ? ` (${data.failed.length} failed)` : ""}`);
        await load();
    }

    async function retry(inv) {
        busy.add(inv.id);
        render();
        // Everything still unsent for this vendor goes in the same email.
        const open = new Set(packages.filter(p => p.status === "open").map(p => p.id));
        const mine = invites.filter(i => i.id === inv.id || (open.has(i.package_id) && ["pending", "failed"].includes(i.status) && i.company_id != null && String(i.company_id) === String(inv.company_id) && i.contact_email === inv.contact_email));
        const { data, error } = await callBidFunction({ action: "send", invite_ids: mine.map(i => i.id) });
        busy.delete(inv.id);
        if (error || (data && data.failed && data.failed.length)) toast(`Didn't send: ${error || data.failed[0].error}`, "error");
        else toast(`Invite sent to ${inv.company_name}`);
        await load();
    }

    async function requestCoi(inv) {
        busy.add(inv.id);
        render();
        const { error } = await callBidFunction({ action: "request_coi", invite_id: inv.id });
        busy.delete(inv.id);
        if (error) toast(`Couldn't request the COI: ${error}`, "error");
        else toast(`COI requested from ${inv.company_name}`);
        await load();
    }

    let vendorCache = null;
    async function loadVendorData() {
        if (vendorCache) return vendorCache;
        // Supabase returns 1,000 rows at a time, so ask for every page.
        const every = async build => {
            const out = [];
            for (let from = 0; ; from += 1000) {
                const { data, error } = await build().range(from, from + 999);
                if (error) throw error;
                out.push(...(data || []));
                if (!data || data.length < 1000) return { data: out };
            }
        };
        const [cos, contacts, cats, tags, ctags] = await Promise.all([
            every(() => client().from("Companies").select("*").order("Name").order("id")),
            every(() => client().from("Contacts").select("*").order("id")),
            client().from("vendor_tag_categories").select("*").order("sort_order"),
            every(() => client().from("vendor_tags").select("*").order("name").order("id")),
            every(() => client().from("company_tags").select("*").order("company_id").order("tag_id")),
        ]);
        const byCo = new Map();
        (contacts.data || []).forEach(c => {
            const k = String(c.company_id);
            if (!byCo.has(k)) byCo.set(k, []);
            byCo.get(k).push(c);
        });
        vendorCache = { companies: cos.data || [], contacts: byCo, categories: cats.data || [], tags: tags.data || [], companyTags: ctags.data || [] };
        return vendorCache;
    }

    function emailContacts(v, companyId) { return (v.contacts.get(String(companyId)) || []).filter(c => isEmail(c.Email)); }

    function missingRequirements(v, co) {
        const blank = x => x === null || x === undefined || String(x).trim() === "";
        const miss = [];
        if (blank(co.Street) || blank(co.City) || blank(co.State) || blank(co.Zip)) miss.push("address");
        if (blank(co["SSN/FID"]) && !co.W9Exempt) miss.push("SSN / FID");
        if (!co.W9FilePath && !co.W9Exempt) miss.push("W-9");
        const mine = new Set(v.companyTags.filter(t => String(t.company_id) === String(co.id)).map(t => String(t.tag_id)));
        const tagCats = new Set(v.tags.filter(t => mine.has(String(t.id))).map(t => String(t.category_id)));
        if (!v.categories.length || v.categories.some(c => !tagCats.has(String(c.id)))) miss.push("tags");
        return miss;
    }

    let bidPkg = null;
    async function openAddBid(given) {
        const pkg = given && given.id ? given : packages.find(p => p.id === openPkgId);
        if (!pkg || !canManage) return;
        bidPkg = pkg;
        $("bdBidSubtitle").textContent = pkg.name;
        formMsg("bdBidMessage", "");
        $("bdBidSaveBtn").disabled = false;
        const v = await loadVendorData();
        const inPkg = pkgInvites(pkg).filter(i => i.status !== "awarded");
        const invited = new Set(inPkg.map(i => String(i.company_id)));
        $("bdBidVendor").innerHTML = `<option value="">Choose a vendor…</option>`
            + inPkg.map(i => `<option value="inv:${esc(i.id)}">${esc(i.company_name)} (invited)</option>`).join("")
            + v.companies.filter(c => !invited.has(String(c.id))).map(c => `<option value="co:${esc(c.id)}">${esc(c.Name)}</option>`).join("");
        renderBidLines();
        openOverlay("bdBidOverlay");
    }

    function renderBidLines() {
        const pkg = bidPkg;
        const pick = $("bdBidVendor").value;
        const inviteId = pick.startsWith("inv:") ? pick.slice(4) : null;
        if (!hasLines(pkg)) {
            const inv = inviteId ? invites.find(i => i.id === inviteId) : null;
            $("bdBidLines").innerHTML = `<label class="auth-field">Bid total <span class="bid-money-input"><span>$</span><input type="text" inputmode="decimal" data-total value="${esc(inv && inv.bid_amount != null ? plainAmount(inv.bid_amount) : "")}"></span></label>`;
            return;
        }
        let html = "", last = null;
        packageLines(pkg).forEach(l => {
            if (l.area.id !== last) { last = l.area.id; html += `<p class="bd-bid-area">${esc(l.area.name)} <span>${isSection(l.area) ? "whole site" : `price per building · × ${l.area.building_count}`}</span></p>`; }
            const existing = inviteId ? prices.find(p => p.invite_id === inviteId && p.area_id === l.area.id && p.cost_code === l.code) : null;
            html += `<label class="bd-bid-line"><span><span class="bl-code">${esc(l.code)}</span> ${esc(codeLabel(l.code))}</span>
                <span class="bid-money-input"><span>$</span><input type="text" inputmode="decimal" data-line="${esc(lineKey(l.area.id, l.code))}" value="${esc(existing ? plainAmount(existing.amount) : "")}" placeholder="Not priced"></span></label>`;
        });
        $("bdBidLines").innerHTML = html;
    }

    async function saveBid(event) {
        event.preventDefault();
        const pkg = bidPkg;
        const pick = $("bdBidVendor").value;
        if (!pick) { formMsg("bdBidMessage", "Choose the vendor.", "error"); return; }
        const values = [];
        let total = null;
        if (hasLines(pkg)) {
            for (const input of document.querySelectorAll("#bdBidLines [data-line]")) {
                const v = parseMoney(input.value);
                if (Number.isNaN(v)) { formMsg("bdBidMessage", "Prices have to be numbers, like 298400.", "error"); return; }
                const [area_id, cost_code] = input.dataset.line.split("|");
                values.push({ area_id, cost_code, amount: v });
            }
            if (!values.some(x => x.amount)) { formMsg("bdBidMessage", "Enter at least one price.", "error"); return; }
        } else {
            total = parseMoney(document.querySelector("#bdBidLines [data-total]").value);
            if (!total) { formMsg("bdBidMessage", "Enter the bid total.", "error"); return; }
        }
        $("bdBidSaveBtn").disabled = true;
        formMsg("bdBidMessage", "Saving…");
        try {
            let inviteId = pick.startsWith("inv:") ? pick.slice(4) : null;
            const now = new Date().toISOString();
            if (!inviteId) {
                const v = await loadVendorData();
                const co = v.companies.find(c => String(c.id) === pick.slice(3));
                const contact = co ? emailContacts(v, co.id)[0] : null;
                if (!co) throw new Error("Vendor not found.");
                if (!contact) throw new Error(`${co.Name} has no contact with an email. Add one on their vendor page first.`);
                const { data, error } = await client().from("bid_invites").insert({
                    package_id: pkg.id, company_id: co.id, company_name: co.Name, contact_name: contact.Name || null, contact_email: contact.Email,
                    status: "bid_received", bid_source: "staff", bid_received_on: now.slice(0, 10), logged_by_name: staffName(), logged_at: now,
                    ...(total ? { bid_amount: total } : {}),
                }).select("id").single();
                if (error) throw error;
                inviteId = data.id;
            } else {
                const inv = invites.find(i => i.id === inviteId);
                const { error } = await client().from("bid_invites").update({
                    status: "bid_received", bid_source: inv && inv.bid_source ? inv.bid_source : "staff", decline_reason: null, decline_note: null, ...(inv && inv.sent_back_at ? { sent_back_at: null } : {}),
                    bid_received_on: now.slice(0, 10), logged_by_name: staffName(), logged_at: now, ...(total ? { bid_amount: total } : {}),
                }).eq("id", inviteId);
                if (error) throw error;
            }
            if (values.length) {
                const keep = values.filter(x => x.amount !== null);
                const drop = values.filter(x => x.amount === null);
                if (keep.length) {
                    const { error } = await client().from("bid_invite_prices").upsert(keep.map(x => ({ invite_id: inviteId, ...x })), { onConflict: "invite_id,area_id,cost_code" });
                    if (error) throw error;
                }
                for (const x of drop) {
                    await client().from("bid_invite_prices").delete().eq("invite_id", inviteId).eq("area_id", x.area_id).eq("cost_code", x.cost_code);
                }
            }
        } catch (err) {
            formMsg("bdBidMessage", `Couldn't save: ${err && err.message ? err.message : err}`, "error");
            $("bdBidSaveBtn").disabled = false;
            return;
        }
        closeOverlay("bdBidOverlay");
        toast("Bid saved");
        await load();
    }

    let setupRows = [];
    let afterSetup = null;

    // The New Project questions are the one place the building types get entered, until bids start.
    const hasBuildings = () => areas.some(a => a.kind === "building");
    function askQuestions() {
        return !!jobSetup && !hasBuildings() && !packages.length && !lines.length && !!window.Permissions
            && (window.Permissions.hasPermission("projects.create") || window.Permissions.hasPermission("projects.edit"));
    }
    const questionsUrl = () => `/pages/project-setup.html?id=${encodeURIComponent(project.id)}`;
    // Building types already typed into the questions but not finished.
    function draftBuildings() {
        const list = jobSetup && jobSetup.answers && Array.isArray(jobSetup.answers.buildings) ? jobSetup.answers.buildings : [];
        return list.map(b => ({ name: String(b.name || "").trim(), nums: String(b.numbers || "").match(/[A-Za-z0-9]+/g) || [] })).filter(b => b.name && b.nums.length);
    }

    function blankBuilding() { return { name: "", building_count: "1", building_numbers: "", units: "", gbsf: "", leasable_sf: "" }; }

    function openSetup(then) {
        if (askQuestions()) { window.location.href = questionsUrl(); return; }
        if (!canManage) { toast("Ask someone with Manage Bid Invites to set up the buildings.", "error"); return; }
        afterSetup = then || null;
        setupRows = areas.filter(a => a.kind === "building").map(a => ({
            id: a.id, name: a.name, building_count: String(a.building_count ?? 1), building_numbers: a.building_numbers || "",
            units: fmtCount(a.units), gbsf: fmtCount(a.gbsf), leasable_sf: fmtCount(a.leasable_sf),
        }));
        if (!setupRows.length) setupRows = draftBuildings().map(b => ({ ...blankBuilding(), name: b.name, building_count: String(b.nums.length), building_numbers: b.nums.join(", ") }));
        if (!setupRows.length) setupRows.push(blankBuilding());
        SECTIONS.forEach(s => {
            const row = areas.find(a => a.kind === s.kind);
            $(`bdSection_${s.kind}`).checked = row ? row.enabled !== false : false;
        });
        formMsg("bdSetupMessage", "");
        $("bdSetupSaveBtn").disabled = false;
        renderSetupRows();
        openOverlay("bdSetupOverlay");
    }

    function readSetupRows() {
        document.querySelectorAll("#bdSetupRows [data-setup-row]").forEach(el => {
            const r = setupRows[Number(el.dataset.setupRow)];
            if (r) el.querySelectorAll("[data-field]").forEach(input => { r[input.dataset.field] = input.value; });
        });
    }

    function renderSetupRows() {
        $("bdSetupRows").innerHTML = setupRows.map((r, i) => `
            <div class="bl-setup-row" data-setup-row="${i}">
                <label class="bl-setup-field bl-setup-name"><span>Name</span><input type="text" data-field="name" maxlength="80" value="${esc(r.name)}" placeholder="e.g. 24 Unit 1BR &amp; 2BR"></label>
                <label class="bl-setup-field"><span>Buildings</span><input type="text" inputmode="numeric" data-field="building_count" value="${esc(r.building_count)}"></label>
                <label class="bl-setup-field"><span>Building #s</span><input type="text" data-field="building_numbers" maxlength="80" value="${esc(r.building_numbers)}" placeholder="3, 4, 5"></label>
                <label class="bl-setup-field"><span>Units / bldg</span><input type="text" inputmode="numeric" data-field="units" value="${esc(r.units)}" placeholder="Optional"></label>
                <label class="bl-setup-field"><span>GBSF / bldg</span><input type="text" inputmode="decimal" data-field="gbsf" value="${esc(r.gbsf)}" placeholder="Optional"></label>
                <label class="bl-setup-field"><span>Leasable SF</span><input type="text" inputmode="decimal" data-field="leasable_sf" value="${esc(r.leasable_sf)}" placeholder="Optional"></label>
                <button type="button" class="bl-icon-btn" data-act="remove-building" data-index="${i}" aria-label="Remove ${esc(r.name || "this building type")}"><span class="bl-trash" aria-hidden="true"></span></button>
            </div>`).join("");
    }

    async function saveSetup(event) {
        event.preventDefault();
        readSetupRows();
        const rows = setupRows.filter(r => r.id || r.name.trim());
        if (!rows.length) { formMsg("bdSetupMessage", "Add at least one building type.", "error"); return; }
        for (const r of rows) {
            if (!r.name.trim()) { formMsg("bdSetupMessage", "Give every building type a name.", "error"); return; }
            const n = parseCount(r.building_count);
            if (!Number.isInteger(n) || n < 1) { formMsg("bdSetupMessage", `"${r.name}": Buildings has to be a whole number, 1 or more.`, "error"); return; }
            const units = parseCount(r.units);
            if (Number.isNaN(units) || !Number.isInteger(units)) {
                formMsg("bdSetupMessage", `"${r.name}": Units has to be a whole number, like 24. Leave it blank if the building has no units (a church or an office).`, "error"); return;
            }
            const badSf = [["gbsf", "GBSF"], ["leasable_sf", "Leasable SF"]].find(([f]) => Number.isNaN(parseCount(r[f])));
            if (badSf) {
                formMsg("bdSetupMessage", `"${r.name}": ${badSf[1]} has to be a number, like 12500. Leave it blank if you don't know it.`, "error"); return;
            }
        }
        const kept = new Set(rows.filter(r => r.id).map(r => r.id));
        const removed = areas.filter(a => a.kind === "building" && !kept.has(a.id));
        const withData = removed.filter(a => prices.some(p => p.area_id === a.id) || lines.some(l => l.area_id === a.id));
        if (withData.length && !confirm(`${withData.map(a => a.name).join(", ")} already ${withData.length === 1 ? "has" : "have"} bids or budgets. Removing deletes those too. Remove anyway?`)) return;
        $("bdSetupSaveBtn").disabled = true;
        formMsg("bdSetupMessage", "Saving…");
        try {
            for (const [i, r] of rows.entries()) {
                const patch = { project_id: project.id, kind: "building", name: r.name.trim(), building_count: parseCount(r.building_count), building_numbers: r.building_numbers.trim() || null, units: parseCount(r.units), gbsf: parseCount(r.gbsf), leasable_sf: parseCount(r.leasable_sf), enabled: true, sort_order: i };
                const res = r.id ? await client().from("bid_areas").update(patch).eq("id", r.id).select("id") : await client().from("bid_areas").insert(patch).select("id");
                if (res.error) throw res.error;
                if (!res.data || !res.data.length) throw new Error("You don't have permission to change buildings.");
            }
            if (removed.length) {
                const { error } = await client().from("bid_areas").delete().in("id", removed.map(a => a.id));
                if (error) throw error;
            }
            for (const [i, s] of SECTIONS.entries()) {
                const on = $(`bdSection_${s.kind}`).checked;
                const row = areas.find(a => a.kind === s.kind);
                if (row && (row.enabled !== false) !== on) {
                    const { error } = await client().from("bid_areas").update({ enabled: on }).eq("id", row.id);
                    if (error) throw error;
                } else if (!row && on) {
                    const { error } = await client().from("bid_areas").insert({ project_id: project.id, kind: s.kind, name: s.name, building_count: 1, enabled: true, sort_order: 100 + i });
                    if (error) throw error;
                }
            }
        } catch (err) {
            formMsg("bdSetupMessage", `Couldn't save: ${err && err.message ? err.message : err}`, "error");
            $("bdSetupSaveBtn").disabled = false;
            await load();
            return;
        }
        closeOverlay("bdSetupOverlay");
        const before = new Set(shownAreas().map(a => a.kind));
        await load();
        const added = SECTIONS.map(s => s.kind).filter(k => !before.has(k) && shownAreas().some(a => a.kind === k));
        toast(`Saved.${added.length ? await onePrice(added) : ""}`);
        render();
        if (afterSetup) { const fn = afterSetup; afterSetup = null; fn(); }
    }

    let np = null;

    async function openNew(draft) {
        if (!canSend) return;
        if (!areas.length) { openSetup(() => openNew(draft)); return; }
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem(CONTACT_STORAGE_KEY) || "null"); } catch (e) { saved = null; }
        const me = profile() || {};
        np = {
            draftId: draft ? draft.id : null,
            codes: new Set(draft && Array.isArray(draft.cost_codes) ? draft.cost_codes : []),
            areas: new Set(draft && Array.isArray(draft.area_ids) ? draft.area_ids : shownAreas().map(a => a.id)),
            vendors: new Map((draft && Array.isArray(draft.draft_vendors) ? draft.draft_vendors : []).map(v => [String(v.company_id), String(v.contact_id || "")])),
            files: new Set((draft ? pkgFiles.get(draft.id) || [] : []).map(f => String(f.id))),
            prepicked: !!draft,
        };
        $("bdNewName").value = draft ? draft.name || "" : "";
        const due = draft && draft.due_at ? new Date(draft.due_at) : null;
        $("bdNewDueDate").value = due ? `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}` : "";
        $("bdNewDueTime").value = due ? `${String(due.getHours()).padStart(2, "0")}:${String(due.getMinutes()).padStart(2, "0")}` : "14:00";
        $("bdNewScope").value = draft ? draft.scope || "" : "";
        $("bdNewLocation").value = draft && draft.location ? draft.location : [project.site_address, [project.site_city, project.site_state].filter(Boolean).join(", "), project.site_zip].filter(Boolean).join(" ");
        const walk = draft && draft.walkthrough_at ? new Date(draft.walkthrough_at) : null;
        $("bdNewWalk").value = walk ? toLocalInput(walk) : "";
        $("bdNewWalkLocation").value = draft && draft.walkthrough_location ? draft.walkthrough_location : "Project site";
        $("bdNewQuestions").value = draft && draft.questions_due_at ? toLocalInput(new Date(draft.questions_due_at)) : "";
        $("bdNewContactName").value = (draft && draft.contact_name) || (saved && saved.name) || staffName();
        $("bdNewContactEmail").value = (draft && draft.contact_email) || (saved && saved.email) || me.email || "";
        $("bdNewContactPhone").value = (draft && draft.contact_phone) || (saved && saved.phone) || "";
        $("bdNewRemindNo").checked = draft ? draft.remind_no_response !== false : true;
        $("bdNewRemindDue").checked = draft ? draft.remind_before_due !== false : true;
        $("bdNewCodeSearch").value = "";
        $("bdNewMore").open = false;
        formMsg("bdNewMessage", "");
        renderNewAreas();
        renderNewCodes();
        loadPlanFiles();
        newStep(1);
        openOverlay("bdNewOverlay");
    }

    function toLocalInput(d) {
        const p = n => String(n).padStart(2, "0");
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
    }

    function newStep(n) {
        np.step = n;
        document.querySelectorAll("[data-np-step]").forEach(el => { el.hidden = String(el.dataset.npStep) !== String(n); });
        document.querySelectorAll("[data-np-dot]").forEach(el => {
            const i = Number(el.dataset.npDot);
            el.classList.toggle("is-active", i === n);
            el.classList.toggle("is-done", i < n);
        });
        $("bdNewBackBtn").textContent = n === 1 ? "Cancel" : "Back";
        $("bdNewNextBtn").textContent = n === 1 ? "Next: Who" : `Send to ${np.vendors.size} vendor${np.vendors.size === 1 ? "" : "s"}`;
        $("bdNewHelp").href = `/pages/bids-help.html?id=${encodeURIComponent(project.id)}#${n === 1 ? "what" : "who"}`;
    }

    function renderNewAreas() {
        $("bdNewAreas").innerHTML = shownAreas().map(a => `
            <label class="bd-pick ${np.areas.has(a.id) ? "is-on" : ""}"><input type="checkbox" data-np-area="${esc(a.id)}" ${np.areas.has(a.id) ? "checked" : ""}>
            <span>${esc(a.name)}${isSection(a) ? "" : ` × ${esc(a.building_count)}`}</span></label>`).join("")
            + (canManage ? `<button type="button" class="bl-link-btn" data-act="setup-from-new">Edit buildings</button>` : "");
    }

    function renderNewCodes() {
        $("bdNewChips").innerHTML = Array.from(np.codes).sort(codeSort).map(c => `
            <span class="bd-code-chip"><span>${esc(c)}</span>${esc(codeLabel(c))}<button type="button" data-np-remove="${esc(c)}" aria-label="Remove ${esc(codeLabel(c))}">✕</button></span>`).join("");
        const q = $("bdNewCodeSearch").value.trim().toLowerCase();
        const list = $("bdNewCodeList");
        if (!q) { list.innerHTML = ""; list.classList.add("hidden"); return; }
        const hits = codes.filter(c => !np.codes.has(c.code) && !hiddenCodes.has(c.code) && `${c.code} ${c.description} ${c.division_name}`.toLowerCase().includes(q)).slice(0, 12);
        list.classList.remove("hidden");
        list.innerHTML = hits.length
            ? hits.map(c => `<button type="button" class="bd-code-hit" data-np-add="${esc(c.code)}"><span class="bl-code">${esc(c.code)}</span>${esc(c.description)}<span class="bl-soft bl-small">${esc(c.division_name)}</span></button>`).join("")
            : `<p class="bl-soft bl-small" style="margin:8px 10px">No cost codes match.</p>`;
    }

    let planFiles = [];
    async function loadPlanFiles() {
        const { data } = await client().from("project_files").select("id, file_name, category, subfolder, created_at").eq("project_id", project.id).order("created_at", { ascending: false });
        planFiles = data || [];
        renderPlanFiles();
    }
    function renderPlanFiles() {
        const q = ($("bdNewFileSearch").value || "").trim().toLowerCase();
        const shown = planFiles.filter(f => np.files.has(String(f.id)) || !q || String(f.file_name).toLowerCase().includes(q)).slice(0, q ? 40 : 8);
        $("bdNewFiles").innerHTML = shown.length
            ? shown.map(f => `<label class="bd-file-pick"><input type="checkbox" data-np-file="${esc(f.id)}" ${np.files.has(String(f.id)) ? "checked" : ""}><span>${esc(f.file_name)}</span></label>`).join("")
            : `<p class="bl-soft bl-small">${planFiles.length ? "No files match." : "No files in this project yet. Upload plans in Project Files first."}</p>`;
    }

    function validateWhat() {
        if (!$("bdNewName").value.trim()) return "Name the package (e.g. Concrete).";
        if (!np.codes.size) return "Add at least one cost code.";
        if (!np.areas.size) return "Check at least one building.";
        const due = dueIso();
        if (!due) return "Set when bids are due.";
        if (new Date(due) <= new Date()) return "The due date has to be in the future.";
        if (!$("bdNewContactName").value.trim() || !isEmail($("bdNewContactEmail").value)) return "Add the contact's name and email under More options (vendors' questions go there).";
        const walk = $("bdNewWalk").value ? new Date($("bdNewWalk").value) : null;
        if (walk && walk > new Date(due)) return "The walkthrough is after bids are due.";
        return "";
    }

    function dueIso() {
        const d = $("bdNewDueDate").value, t = $("bdNewDueTime").value || "14:00";
        if (!d) return null;
        const dt = new Date(`${d}T${t}`);
        return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
    }

    function packageRow(status) {
        const local = v => (v ? new Date(v).toISOString() : null);
        return {
            project_id: project.id,
            name: $("bdNewName").value.trim(),
            scope: $("bdNewScope").value.trim() || null,
            location: $("bdNewLocation").value.trim() || null,
            due_at: dueIso(),
            walkthrough_at: local($("bdNewWalk").value),
            walkthrough_location: $("bdNewWalk").value ? ($("bdNewWalkLocation").value.trim() || null) : null,
            questions_due_at: local($("bdNewQuestions").value),
            contact_name: $("bdNewContactName").value.trim() || null,
            contact_email: $("bdNewContactEmail").value.trim() || null,
            contact_phone: $("bdNewContactPhone").value.trim() || null,
            remind_no_response: $("bdNewRemindNo").checked,
            remind_before_due: $("bdNewRemindDue").checked,
            cost_codes: Array.from(np.codes),
            area_ids: Array.from(np.areas),
            status,
            draft_vendors: status === "draft" ? Array.from(np.vendors.entries()).map(([company_id, contact_id]) => ({ company_id, contact_id })) : null,
        };
    }

    async function savePackage(status) {
        const row = packageRow(status);
        let id = np.draftId;
        if (id) {
            const { error } = await client().from("bid_packages").update(row).eq("id", id).eq("status", "draft");
            if (error) throw error;
        } else {
            const { data, error } = await client().from("bid_packages").insert({ ...row, created_by_name: staffName() }).select("id").single();
            if (error) throw error;
            id = data.id;
            np.draftId = id;
        }
        const { error: delErr } = await client().from("bid_package_files").delete().eq("package_id", id);
        if (delErr) throw delErr;
        const fileIds = Array.from(np.files);
        if (fileIds.length) {
            const { error } = await client().from("bid_package_files").insert(fileIds.map((f, i) => ({ package_id: id, project_file_id: f, sort_order: i })));
            if (error) throw error;
        }
        return id;
    }

    async function saveDraft() {
        if (!$("bdNewName").value.trim()) { formMsg("bdNewMessage", "Name the package before saving a draft.", "error"); return; }
        formMsg("bdNewMessage", "Saving…");
        try { await savePackage("draft"); } catch (err) { formMsg("bdNewMessage", `Couldn't save: ${err.message || err}`, "error"); return; }
        closeOverlay("bdNewOverlay");
        toast("Draft saved");
        await load();
    }

    async function enterWho() {
        $("bdNewWhoList").innerHTML = `<p class="bl-soft">Loading vendors…</p>`;
        const v = await loadVendorData();
        if (!np.prepicked) {
            np.prepicked = true;
            const tagCode = name => { const m = String(name || "").trim().match(/^"?(\d{3,6})\b/); return m ? m[1] : null; };
            const codeTagIds = new Set(v.tags.filter(t => np.codes.has(tagCode(t.name))).map(t => String(t.id)));
            const taggedCos = new Set(v.companyTags.filter(ct => codeTagIds.has(String(ct.tag_id))).map(ct => String(ct.company_id)));
            const { data: past } = await client().from("bid_invite_prices").select("invite_id").in("cost_code", Array.from(np.codes)).limit(2000);
            const pastInvites = Array.from(new Set((past || []).map(p => p.invite_id)));
            let pastCos = new Set();
            if (pastInvites.length) {
                const { data } = await client().from("bid_invites").select("company_id").in("id", pastInvites.slice(0, 500));
                pastCos = new Set((data || []).map(r => String(r.company_id)));
            }
            const { data: pkgs } = await client().from("bid_packages").select("id").overlaps("cost_codes", Array.from(np.codes)).limit(200);
            if (pkgs && pkgs.length) {
                const { data } = await client().from("bid_invites").select("company_id").in("package_id", pkgs.map(p => p.id));
                (data || []).forEach(r => pastCos.add(String(r.company_id)));
            }
            v.companies.forEach(co => {
                if (!(taggedCos.has(String(co.id)) || pastCos.has(String(co.id))) || missingRequirements(v, co).length) return;
                const c = emailContacts(v, co.id)[0];
                if (c) np.vendors.set(String(co.id), String(c.id));
            });
        }
        renderWho();
    }

    function renderWho() {
        const v = vendorCache;
        const q = $("bdNewVendorSearch").value.trim().toLowerCase();
        const tagId = $("bdNewTrade").value;
        if ($("bdNewTrade").options.length <= 1) {
            $("bdNewTrade").innerHTML = `<option value="">All trades</option>` + v.categories.map(cat => {
                const inCat = v.tags.filter(t => String(t.category_id) === String(cat.id));
                return inCat.length ? `<optgroup label="${esc(cat.name)}">${inCat.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("")}</optgroup>` : "";
            }).join("");
        }
        const tagged = tagId ? new Set(v.companyTags.filter(t => String(t.tag_id) === String(tagId)).map(t => String(t.company_id))) : null;
        const rows = v.companies.filter(co => {
            if (np.vendors.has(String(co.id))) return true;
            if (tagged && !tagged.has(String(co.id))) return false;
            if (q && !String(co.Name || "").toLowerCase().includes(q)) return false;
            return !!(q || tagged);
        }).sort((a, b) => Number(np.vendors.has(String(b.id))) - Number(np.vendors.has(String(a.id))) || String(a.Name).localeCompare(String(b.Name)));
        $("bdNewWhoCount").textContent = `${np.vendors.size} picked`;
        $("bdNewWhoList").innerHTML = rows.map(co => {
            const miss = missingRequirements(v, co);
            const contacts = emailContacts(v, co.id);
            const on = np.vendors.has(String(co.id));
            const blocked = miss.length || !contacts.length;
            const why = !contacts.length ? "No email contact" : miss.length ? `Not approved: ${miss.join(", ")}` : "Approved";
            const contactSel = on && contacts.length > 1
                ? `<select data-np-contact="${esc(co.id)}" aria-label="Contact for ${esc(co.Name)}">${contacts.map(c => `<option value="${esc(c.id)}" ${String(c.id) === np.vendors.get(String(co.id)) ? "selected" : ""}>${esc(c.Name || c.Email)} · ${esc(c.Email)}</option>`).join("")}</select>`
                : `<span class="bl-soft bl-small">${esc(contacts[0] ? `${contacts[0].Name || ""} · ${contacts[0].Email}` : "")}</span>`;
            return `<label class="bd-who ${blocked ? "is-blocked" : ""}"><input type="checkbox" data-np-vendor="${esc(co.id)}" ${on ? "checked" : ""} ${blocked && !on ? "disabled" : ""}>
                <span class="bd-who-main"><strong>${esc(co.Name)}</strong>${contactSel}</span>
                <span class="bd-chip ${blocked ? "bd-chip--warn" : "bd-chip--done"}">${esc(why)}</span></label>`;
        }).join("") || `<p class="bl-soft">Search for a vendor or pick a trade to add more.</p>`;
        $("bdNewNextBtn").textContent = `Send to ${np.vendors.size} vendor${np.vendors.size === 1 ? "" : "s"}`;
    }

    async function sendNew() {
        if (!np.vendors.size) { formMsg("bdNewMessage", "Pick at least one vendor.", "error"); return; }
        const v = vendorCache;
        const picked = Array.from(np.vendors.entries()).map(([coId, contactId]) => {
            const co = v.companies.find(c => String(c.id) === coId);
            const contact = emailContacts(v, coId).find(c => String(c.id) === contactId) || emailContacts(v, coId)[0];
            return co && contact ? { co, contact } : null;
        }).filter(Boolean);
        $("bdNewNextBtn").disabled = true;
        formMsg("bdNewMessage", "Saving…");
        let pkgId;
        try {
            pkgId = await savePackage("open");
            const { error } = await client().from("bid_invites").insert(picked.map(p => ({
                package_id: pkgId, company_id: p.co.id, company_name: String(p.co.Name || "").trim() || "Vendor",
                contact_name: p.contact.Name || null, contact_email: String(p.contact.Email).trim(),
            })));
            if (error) throw error;
        } catch (err) {
            if (pkgId) await client().from("bid_packages").update({ status: "draft" }).eq("id", pkgId).then(() => {}, () => {});
            formMsg("bdNewMessage", `Couldn't save: ${err.message || err}. Nothing was sent; it's saved as a draft.`, "error");
            $("bdNewNextBtn").disabled = false;
            return;
        }
        try {
            localStorage.setItem(CONTACT_STORAGE_KEY, JSON.stringify({ name: $("bdNewContactName").value.trim(), email: $("bdNewContactEmail").value.trim(), phone: $("bdNewContactPhone").value.trim() }));
        } catch (e) {  }
        formMsg("bdNewMessage", `Emailing ${picked.length} vendor${picked.length === 1 ? "" : "s"}…`);
        const { data, error } = await callBidFunction({ action: "send", package_id: pkgId });
        $("bdNewNextBtn").disabled = false;
        closeOverlay("bdNewOverlay");
        if (error) toast(`Saved, but the emails didn't go out: ${error}. Use "Send again" on each vendor.`, "error");
        else if (data && data.failed && data.failed.length) toast(`Sent to ${data.sent}; ${data.failed.length} failed (${data.failed.map(f => f.company_name).join(", ")}).`, "error");
        else toast(`Sent to ${picked.length} vendor${picked.length === 1 ? "" : "s"}`);
        await load();
        go(pkgId);
    }

    async function onNewNext() {
        if (np.step === 1) {
            const problem = validateWhat();
            if (problem) { formMsg("bdNewMessage", problem, "error"); if (/contact/.test(problem)) $("bdNewMore").open = true; return; }
            formMsg("bdNewMessage", "");
            newStep(2);
            await enterWho();
            return;
        }
        await sendNew();
    }

    const SETUP_DONE_KEY = () => `bidSetupSeen:${project.id}`;
    function setupDone() { return shownAreas().length > 0 && !!coiTemplate; }
    function needsSetup() {
        if (!setupDone()) return true;
        try { return !localStorage.getItem(SETUP_DONE_KEY()); } catch (e) { return false; }
    }

    function renderSetupSteps() {
        const first = String(staffName()).split(/\s+/)[0] || "there";
        const hasCoi = !!coiTemplate;
        const step = !shownAreas().length ? 1 : !hasCoi ? 2 : 3;
        const h = new Date().getHours();
        const hello = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
        const where = project.site_city ? ` in ${project.site_city}` : "";
        const pname = project.name || "this project";
        const bCount = shownAreas().filter(a => !isSection(a)).reduce((n, a) => n + (Number(a.building_count) || 0), 0);
        const bText = bCount === 1 ? "one building" : `${bCount} buildings`;
        const nCodes = codes.filter(c => !hiddenCodes.has(c.code)).length;
        const say = {
            1: `${hello}, ${first}! Let's get ${pname}${where} ready for bids. First up: ${step === 1 && askQuestions() ? "a few questions about the job" : "the buildings"}.`,
            2: `Nice, ${first}. ${pname} has ${bText} set up. Last thing: the COI template.`,
            3: `${pname} is ready, ${first}! All ${nCodes} cost codes are lined up with their vendors.`,
        }[step];
        const noAccess = !canManage && step < 3
            ? `<p class="bd-setup-note">Only people with <strong>Manage Bid Invites</strong> can do this step. Ask one of them to finish it, then come back.</p>` : "";
        $("bdSetupKicker").textContent = `${project.name || "Project"} · Bids`;
        $("bdSetupDots").innerHTML = [1, 2, 3].map(n => `<span class="${n <= step ? "is-on" : ""}"></span>`).join("") + `<em>Step ${step} of 3</em>`;
        $("bdSetupTheo").innerHTML = `<span class="hc-buddy bd-setup-buddy" data-buddy="${step === 3 ? "wave" : step === 2 ? "clipboard" : "search"}" data-say="Hi, I'm Theo!"></span><p class="bd-setup-say">${esc(say)}</p>`;
        if (window.HelpBuddies) window.HelpBuddies.refresh();
        const ask = step === 1 && askQuestions(), typed = draftBuildings();
        const body = {
            1: ask ? `<h2>${jobSetup.status === "none" ? "Answer the job questions" : "Finish the job questions"}</h2>
                <p>${jobSetup.status === "none" ? "What you're building, how many buildings, and what's on the site. Your answers fill in the buildings and the cost codes here, so you only enter them once." : "You started these. Finish them and the buildings and cost codes fill in here, so you only enter them once."}</p>
                ${typed.length || jobSetup.building_type ? `<p class="bd-setup-back">So far: ${esc([jobSetup.building_type, ...typed.map(b => `${b.name}, ${b.nums.length} building${b.nums.length === 1 ? "" : "s"}`)].filter(Boolean).join(" · "))}</p>` : ""}
                <a class="hm-btn hm-btn--primary" href="${esc(questionsUrl())}">${jobSetup.status === "none" ? "Answer the questions" : "Finish the questions"}</a>`
                : `<h2>Set up the buildings</h2>
                <p>Add each building type and how many there are, plus Site Work, Hardscape or Amenities if the job has them. Vendors price one building of each type. Just one building, like a church? Add one type and set Buildings to 1.</p>
                ${canManage ? `<button type="button" class="hm-btn hm-btn--primary" data-setup-act="buildings">Set up buildings</button>` : noAccess}`,
            2: `<h2>Post the COI template</h2>
                <p>A sample COI showing the coverage and additional-insured wording this job needs. Award emails ask vendors for their COI, so this has to be posted first.</p>
                <div id="bdSetupCoi"></div>${noAccess}
                <p class="bd-setup-back">Buildings: ${esc(shownAreas().map(areaFacts).join(" · "))}${canManage ? ` · <button type="button" class="bl-link-btn" data-setup-act="buildings">Edit</button>` : ""}</p>`,
            3: `<h2>Open the Invite Sheet</h2>
                <p>Every cost code with the vendors tagged for it. Check who should bid, then review and send. Each vendor gets one email with all their cost codes.</p>
                <button type="button" class="hm-btn hm-btn--primary" data-setup-act="open">Open the Invite Sheet</button>`,
        }[step];
        $("bdSetupSteps").innerHTML = body;
        if (step === 2 && window.CoiTemplate && $("bdSetupCoi")) {
            window.CoiTemplate.mount($("bdSetupCoi"), { project, canManage, intro: "", compact: true });
        }
    }

    function wireSetupSteps() {
        $("bdSetupView").addEventListener("click", e => {
            const b = e.target.closest("[data-setup-act]");
            if (!b) return;
            if (b.dataset.setupAct === "buildings") openSetup(() => render());
            if (b.dataset.setupAct === "open") {
                try { localStorage.setItem(SETUP_DONE_KEY(), "1"); } catch (err) {  }
                render();
                window.scrollTo(0, 0);
            }
        });
    }

    const SHEET_KEY = () => `bidInviteSheet:${project.id}`;
    let sheet = null;
    let sheetFiles = null;
    let sheetVendors = null;
    const budgetTimers = new Map();

    function sheetLoad() {
        if (sheet && sheet.projectId === project.id) return sheet;
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem(SHEET_KEY()) || "null"); } catch (e) { saved = null; }
        // "Save for later" puts it in the database, so the newest copy wins.
        if (draftRow && draftRow.data && (!saved || String(draftRow.data.saved_at || "") > String(saved.saved_at || ""))) saved = draftRow.data;
        saved = saved || {};
        const toMap = o => new Map(Object.entries(o || {}).map(([k, v]) => [k, new Set((v || []).map(String))]));
        sheet = {
            projectId: project.id,
            sel: toMap(saved.sel),
            extra: toMap(saved.extra),
            rows: new Map(Object.entries(saved.rows || {})),
            touched: new Set([...(saved.touched || []), ...Object.keys(saved.sel || {})]),
            desc: saved.desc || "", contacts: new Map(Object.entries(saved.contacts || {})), skip: new Set((saved.skip || []).map(String)), files: new Set((saved.files || []).map(String)), fileFind: "",
            open: new Set(), showHidden: false, needOnly: false, sending: false, showAll: false,
        };
        const bar = saved.bar || {};
        [["bdSheetDueDate", "due"], ["bdSheetDueTime", "time"], ["bdSheetContactName", "cname"], ["bdSheetContactEmail", "cemail"]].forEach(([id, k]) => { if (bar[k]) $(id).value = bar[k]; });
        return sheet;
    }
    function sheetData() {
        const toObj = (m, keep) => Object.fromEntries(Array.from(m.entries()).filter(([k, v]) => v.size || keep(k)).map(([k, v]) => [k, Array.from(v)]));
        const rows = Object.fromEntries(Array.from(sheet.rows.entries()).filter(([, r]) => r && Object.values(r).some(x => x && (!Array.isArray(x) || x.length))));
        const picked = new Map(Array.from(sheet.sel.entries()).filter(([k]) => sheet.touched.has(k)));
        return { sel: toObj(picked, () => true), extra: toObj(sheet.extra, () => false), rows, touched: Array.from(sheet.touched), desc: sheet.desc, contacts: Object.fromEntries(sheet.contacts), skip: Array.from(sheet.skip), files: Array.from(sheet.files), bar: sheetDefaults(), saved_at: new Date().toISOString() };
    }
    function sheetSave() {
        try { localStorage.setItem(SHEET_KEY(), JSON.stringify(sheetData())); } catch (e) {  }
    }

    // A vendor is checked for you when it has the cost code and the project's building type.
    function vendorsWith(v, code) {
        const ids = new Set(v.tags.filter(t => tagCodeOf(t.name) === code).map(t => String(t.id)));
        return new Set(v.companyTags.filter(t => ids.has(String(t.tag_id))).map(t => String(t.company_id)));
    }
    function sheetPreselect(v) {
        if (!setupType) return;
        const typed = new Set(v.companyTags.filter(t => String(t.tag_id) === setupType.id).map(t => String(t.company_id)));
        const ok = new Set(v.companies.filter(co => typed.has(String(co.id)) && !missingRequirements(v, co).length && emailContacts(v, co.id).length).map(co => String(co.id)));
        codes.forEach(c => {
            if (sheet.touched.has(c.code) || packageForCode(c.code)) return;
            sheet.sel.set(c.code, new Set([...vendorsWith(v, c.code)].filter(id => ok.has(id))));
        });
    }
    function rowData(code) {
        if (!sheet.rows.has(code)) sheet.rows.set(code, {});
        return sheet.rows.get(code);
    }

    const tagCodeOf = name => { const m = String(name || "").trim().match(/^"?(\d{3,6})\b/); return m ? m[1] : null; };

    function packageForCode(code) {
        return packages.find(p => p.status !== "closed" && p.status !== "draft" && Array.isArray(p.cost_codes) && p.cost_codes.length === 1 && p.cost_codes[0] === code) || null;
    }

    function sheetDefaults() {
        return {
            due: $("bdSheetDueDate").value, time: $("bdSheetDueTime").value || "14:00",
            cname: $("bdSheetContactName").value.trim(), cemail: $("bdSheetContactEmail").value.trim(),
        };
    }
    function rowValues(code) {
        const r = rowData(code), d = sheetDefaults();
        return {
            scope: (r.scope || "").trim(),
            files: Array.isArray(r.files) ? r.files : [],
            due: r.due || d.due, time: r.time || d.time,
            walk: r.walk || "", walkWhere: r.walkWhere || "", questions: r.questions || "",
            cname: (r.cname || d.cname || "").trim(), cemail: (r.cemail || d.cemail || "").trim(),
            remindNo: r.remindNo !== false, remindDue: r.remindDue !== false,
        };
    }
    function dueIsoFor(vals) {
        if (!vals.due) return null;
        const x = new Date(`${vals.due}T${vals.time || "14:00"}`);
        return Number.isNaN(x.getTime()) ? null : x.toISOString();
    }
    function budgetFor(areaId, code) {
        const l = lines.find(x => x.area_id === areaId && x.cost_code === code);
        return l && l.budget != null ? Number(l.budget) : null;
    }

    function rowMissing(code) {
        if (packageForCode(code)) return [];
        const miss = [];
        if (!(sheet.sel.get(code) || new Set()).size) miss.push("vendors");
        const v = rowValues(code);
        const due = dueIsoFor(v);
        if (!due) miss.push("due date"); else if (new Date(due) <= new Date()) miss.push("due date (in the past)");
        if (!v.cname || !isEmail(v.cemail)) miss.push("contact");
        return miss;
    }
    function visibleCodes() { return codes.filter(c => !hiddenCodes.has(c.code)).map(c => c.code); }

    async function renderSheet() {
        const st = sheetLoad();
        $("bdSheetKicker").textContent = `${project.name || "Project"} · Bids`;
        $("bdSheetSetupNote").classList.toggle("hidden", sheetReady);
        const areasShown = shownAreas();
        $("bdSheetBuildings").innerHTML = areas.length
            ? `Buildings: ${areasShown.map(a => esc(areaFacts(a))).join(" · ")}${canManage ? ` · <button type="button" class="bl-link-btn" data-sheet-setup>Add or change</button>` : ""}`
            : `<strong>Set up the buildings first</strong> so budgets and prices can be per building.${canManage ? ` <button type="button" class="bl-link-btn" data-sheet-setup>Set up buildings</button>` : ""}`;
        if (!$("bdSheetDueDate").value) {
            const d = new Date(); d.setDate(d.getDate() + 14);
            $("bdSheetDueDate").value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        }
        if (!$("bdSheetContactEmail").value) {
            let saved = null;
            try { saved = JSON.parse(localStorage.getItem(CONTACT_STORAGE_KEY) || "null"); } catch (e) { saved = null; }
            const me = profile() || {};
            $("bdSheetContactName").value = (saved && saved.name) || staffName();
            $("bdSheetContactEmail").value = (saved && saved.email) || me.email || "";
        }
        if (!sheetVendors) $("bdSheetTable").innerHTML = `<p class="bl-soft" style="padding:18px">Loading vendors…</p>`;
        const v = sheetVendors || (sheetVendors = await loadVendorData());
        sheetPreselect(v);
        if (!sheetFiles) {
            const { data } = await client().from("project_files").select("id, file_name, bucket, storage_path, category, created_at").eq("project_id", project.id).order("created_at", { ascending: false });
            sheetFiles = data || [];
        }
        if ($("bdSheetDivision").options.length <= 1) {
            const divs = [];
            codes.forEach(c => { if (!divs.some(d => d[0] === c.division_code)) divs.push([c.division_code, c.division_name]); });
            $("bdSheetDivision").innerHTML = `<option value="">All categories</option>` + divs.map(([dc, dn]) => `<option value="${esc(dc)}">${esc(dc)} · ${esc(dn)}</option>`).join("");
        }
        const q = $("bdSheetSearch").value.trim().toLowerCase();
        const div = $("bdSheetDivision").value;

        const tagCodes = new Map(v.tags.map(t => [String(t.id), tagCodeOf(t.name)]).filter(([, c]) => c));
        const vendorsByCode = new Map();
        v.companyTags.forEach(ct => {
            const code = tagCodes.get(String(ct.tag_id));
            if (!code) return;
            if (!vendorsByCode.has(code)) vendorsByCode.set(code, new Set());
            vendorsByCode.get(code).add(String(ct.company_id));
        });
        const coById = new Map(v.companies.map(c => [String(c.id), c]));
        const approvedWithEmail = v.companies.filter(co => !missingRequirements(v, co).length && emailContacts(v, co.id).length);

        let rows = codes.slice().sort((a, b) => codeSort(a.code, b.code));
        const hiddenCount = rows.filter(c => hiddenCodes.has(c.code)).length;
        $("bdSheetShowHidden").textContent = st.showHidden ? "Hide hidden codes" : `Show hidden codes${hiddenCount ? ` (${hiddenCount})` : ""}`;
        $("bdSheetShowHidden").classList.toggle("hidden", !hiddenCount && !st.showHidden);
        rows = rows.filter(c => st.showHidden || !hiddenCodes.has(c.code));
        if (div) rows = rows.filter(c => c.division_code === div);
        if (q) rows = rows.filter(c => `${c.code} ${c.description} ${c.division_name}`.toLowerCase().includes(q)
            || Array.from(vendorsByCode.get(c.code) || []).some(id => String(coById.get(id)?.Name || "").toLowerCase().includes(q)));
        if (st.needOnly) rows = rows.filter(c => !hiddenCodes.has(c.code) && rowMissing(c.code).length);

        let lastDiv = null;
        const html = rows.map(c => {
            const head = c.division_code !== lastDiv ? `<div class="bd-sheet-div">${esc(c.division_code)} · ${esc(c.division_name)}</div>` : "";
            lastDiv = c.division_code;
            return head + sheetRowHtml(c, { v, vendorsByCode, coById, approvedWithEmail });
        }).join("");
        $("bdSheetTable").innerHTML = `<div class="bd-sheet-row bd-row--head"><div>Cost code</div><div>Vendors to invite</div><div>Budget</div><div>Status</div><div></div></div>`
            + (html || `<div class="bl-empty"><p>${st.needOnly ? "Every cost code is ready." : "No cost codes match."}</p></div>`);
        sheetCounts();
        mountCards();
    }

    function sheetRowHtml(c, ctx) {
        const st = sheet, code = c.code;
        const { v, vendorsByCode, coById, approvedWithEmail } = ctx;
        const hidden = hiddenCodes.has(code);
        const pkg = packageForCode(code);
        const invited = new Map((pkg ? pkgInvites(pkg) : []).map(i => [String(i.company_id), i]));
        const sel = st.sel.get(code) || new Set();
        const lock = hidden || st.sending;
        const ids = new Set([...(vendorsByCode.get(code) || []), ...(st.extra.get(code) || []), ...invited.keys()]);
        const chips = Array.from(ids).map(id => coById.get(id)).filter(Boolean)
            .sort((a, b) => String(a.Name).localeCompare(String(b.Name)))
            .map(co => {
                const id = String(co.id);
                const inv = invited.get(id);
                if (inv) return `<span class="bd-sheet-chip is-sent" title="${esc(STATUS[inv.status] || inv.status || "")}"><span class="bl-check" aria-hidden="true"></span>${esc(co.Name)}<em>${esc(STATUS[inv.status] || "Invited")}</em></span>`;
                const miss = missingRequirements(v, co);
                const noEmail = !emailContacts(v, co.id).length;
                if (miss.length || noEmail) return `<span class="bd-sheet-chip is-blocked" title="${esc(noEmail ? "No contact with an email" : `Not approved: ${miss.join(", ")}`)}">${esc(co.Name)}<em>${noEmail ? "No email" : "Not approved"}</em></span>`;
                const extra = (st.extra.get(code) || new Set()).has(id);
                return `<label class="bd-sheet-chip ${sel.has(id) ? "is-on" : ""}"><input type="checkbox" data-sheet-pick="${esc(code)}" value="${esc(id)}" ${sel.has(id) ? "checked" : ""} ${lock ? "disabled" : ""}>${esc(co.Name)}${extra && !lock ? `<button type="button" class="bd-sheet-x" data-sheet-unextra="${esc(code)}" data-id="${esc(id)}" aria-label="Remove ${esc(co.Name)}">✕</button>` : ""}</label>`;
            }).join("");
        const addable = approvedWithEmail.filter(co => !ids.has(String(co.id)));
        const add = lock ? "" : `<select class="bd-sheet-add" data-sheet-add="${esc(code)}" aria-label="Add a vendor to ${esc(code)}"><option value="">+ Add vendor</option>${addable.map(co => `<option value="${esc(co.id)}">${esc(co.Name)}</option>`).join("")}</select>`;
        const count = (pkg ? invited.size : 0) + sel.size;
        const warn3 = !hidden && count > 0 && count < 3 ? `<span class="bd-sheet-warn" title="Three bids per cost code is the goal">Only ${count} vendor${count === 1 ? "" : "s"}, 3 recommended</span>` : "";

        const budget = shownAreas().length
            ? `<div class="bd-sheet-budgets">${budgetAreas(code).map(a => {
                const b = budgetFor(a.id, code);
                return `<label class="bd-sheet-budget" title="${esc(a.name)}${isSection(a) ? " (whole site)" : " (per building)"}"><span>${esc(a.name)}${isSection(a) ? "" : ` <em>/bldg</em>`}</span><span class="bid-money-input"><span>$</span><input type="text" inputmode="decimal" data-sheet-budget="${esc(code)}" data-area="${esc(a.id)}" value="${esc(b == null ? "" : plainAmount(b))}" placeholder="0" ${hidden || !can("bids.own_number") ? "disabled" : ""}></span></label>`;
            }).join("")}</div>`
            : `<span class="bl-soft bl-small">Set up buildings</span>`;

        let status;
        if (hidden) status = `<span class="bl-soft bl-small">Hidden</span>`;
        else if (pkg) {
            const t = packageTotals(pkg);
            status = `<button type="button" class="bl-link-btn" data-sheet-open="${esc(pkg.id)}">${pkg.status === "awarded" ? "Awarded" : `Sent · ${t.bids} of ${t.invited} bids`}</button>`;
        } else {
            const miss = rowMissing(code);
            status = miss.length ? `<span class="bd-chip bd-chip--warn" title="Still needs: ${esc(miss.join(", "))}">Needs ${esc(miss[0])}${miss.length > 1 ? ` +${miss.length - 1}` : ""}</span>` : `<span class="bd-chip bd-chip--done">Ready</span>`;
        }
        const isOpen = st.open.has(code);
        const act = `<div class="bd-sheet-actbtns">${!hidden && !pkg ? `<button type="button" class="bl-link-btn" data-sheet-details="${esc(code)}" aria-expanded="${isOpen}">${isOpen ? "Close" : "Details"}</button>` : ""}<button type="button" class="bl-link-btn bd-sheet-hide" data-sheet-hide="${esc(code)}" ${pkg && !hidden ? "hidden" : ""}>${hidden ? "Show" : "Hide"}</button></div>`;
        return `<div class="bd-sheet-row ${hidden ? "is-hidden" : ""} ${isOpen ? "is-open" : ""}" data-code="${esc(code)}">
            <div class="bd-sheet-code"><span class="bl-code">${esc(code)}</span><span>${esc(c.description)}</span>${hidden ? `<em>Hidden on this project</em>` : ""}</div>
            <div class="bd-sheet-vendors">${chips || (hidden ? "" : `<span class="bl-soft bl-small">No vendors tagged with this code.</span>`)}${add}${warn3}</div>
            <div class="bd-sheet-budgetcell">${budget}</div>
            <div class="bd-sheet-status">${status}</div>
            <div class="bd-sheet-act">${act}</div>
        </div>${isOpen && !hidden && !pkg ? sheetDetailsHtml(c) : ""}`;
    }

    function sheetDetailsHtml(c) {
        const code = c.code, r = rowData(code), d = sheetDefaults(), vals = rowValues(code);
        const files = new Set(vals.files.map(String));
        const fq = (r._fileSearch || "").toLowerCase();
        const fileList = sheetFiles.filter(f => files.has(String(f.id)) || !fq || String(f.file_name).toLowerCase().includes(fq)).slice(0, fq ? 30 : 6);
        const picked = Array.from(sheet.sel.get(code) || []).map(id => sheetVendors.companies.find(co => String(co.id) === id)).filter(Boolean);
        const field = (key, label, input) => `<label class="bd-sd-field"><span>${label}</span>${input}</label>`;
        const inp = (key, type, value, ph, extra) => `<input type="${type}" data-sheet-field="${esc(code)}" data-key="${key}" value="${esc(value || "")}" placeholder="${esc(ph || "")}" ${extra || ""}>`;
        return `<div class="bd-sheet-details" data-details="${esc(code)}">
            <div class="bd-sd-grid">
                <div class="bd-sd-col">
                    <h4>1 · Bid details</h4>
                    ${field("scope", "Scope of work (optional)", `<textarea rows="4" data-sheet-field="${esc(code)}" data-key="scope" placeholder="What this cost code covers: sheets, inclusions, exclusions">${esc(r.scope || "")}</textarea>`)}
                    <div class="bd-sd-two">
                        ${field("due", "Bids due <b>*</b>", inp("due", "date", r.due || "", "", `data-default="${esc(d.due)}"`))}
                        ${field("time", "Time", inp("time", "time", r.time || d.time))}
                    </div>
                    <div class="bd-sd-two">
                        ${field("walk", "Walkthrough (optional)", inp("walk", "datetime-local", r.walk))}
                        ${field("walkWhere", "Where to meet", inp("walkWhere", "text", r.walkWhere, "Project site"))}
                    </div>
                    ${field("questions", "Questions due (optional)", inp("questions", "datetime-local", r.questions))}
                    <div class="bd-sd-two">
                        ${field("cname", "Contact name <b>*</b>", inp("cname", "text", r.cname, d.cname))}
                        ${field("cemail", "Contact email <b>*</b>", inp("cemail", "email", r.cemail, d.cemail))}
                    </div>
                    <p class="bid-field-hint">Blank due date or contact uses the one in the bar at the bottom.</p>
                </div>
                <div class="bd-sd-col">
                    <h4>2 · Plans &amp; specs <em>(optional)</em></h4>
                    <label class="bl-search"><span class="bl-search-icon" aria-hidden="true"></span><input type="search" data-sheet-filesearch="${esc(code)}" value="${esc(r._fileSearch || "")}" placeholder="Search project files" aria-label="Search project files"></label>
                    <div class="bd-files">${fileList.length ? fileList.map(f => `<label class="bd-file-pick"><input type="checkbox" data-sheet-file="${esc(code)}" value="${esc(f.id)}" ${files.has(String(f.id)) ? "checked" : ""}><span>${esc(f.file_name)}</span></label>`).join("") : `<p class="bl-soft bl-small">${sheetFiles.length ? "No files match." : "No files in this project yet."}</p>`}</div>
                    <h4>3 · Who gets it</h4>
                    <div class="bd-sd-email">
                        <p><span>From</span>The Leeward Group</p>
                        <p><span>Reply-to</span>${esc(vals.cemail || "—")}</p>
                        <p><span>Subject</span>Invitation to bid: ${esc(project.name || "")}</p>
                        <p><span>Sending to</span>${picked.length ? esc(picked.map(co => co.Name).join(", ")) : "<em>No vendors checked yet</em>"}</p>
                    </div>
                    <p class="bid-field-hint">Each vendor gets one email with all their cost codes, and can't see the others. They price one building of each type in the Vendor Portal.</p>
                    <label class="form-toggle-row"><input type="checkbox" data-sheet-field="${esc(code)}" data-key="remindNo" ${vals.remindNo ? "checked" : ""}><span>Remind if no response in 3 days</span></label>
                    <label class="form-toggle-row"><input type="checkbox" data-sheet-field="${esc(code)}" data-key="remindDue" ${vals.remindDue ? "checked" : ""}><span>Remind 1 day before bids are due</span></label>
                </div>
            </div>
        </div>`;
    }

    function sheetCounts() {
        const vis = visibleCodes();
        const todo = vis.filter(code => !packageForCode(code));
        const notReady = todo.filter(code => rowMissing(code).length);
        const r = reviewGroups();
        $("bdSheetCount").innerHTML = !todo.length && !r.length
            ? `Everything showing has been sent.`
            : `<strong>${r.length} vendor${r.length === 1 ? "" : "s"}</strong> picked, one email each${notReady.length ? ` · <button type="button" class="bl-link-btn" data-sheet-needonly>${sheet.needOnly ? "Show all" : `Show the ${notReady.length} codes that need work`}</button>` : ""}`;
        const ok = !sheet.sending && r.length > 0;
        $("bdSheetSendBtn").disabled = !ok;
        $("bdSheetSendBtn").classList.toggle("is-ready", ok);
        $("bdSheetSendBtn").textContent = "Review the invites";
    }

    async function sheetToggleHidden(code) {
        if (!sheetReady) { toast("Run sql/supabase-bid-invite-sheet-setup.sql in Supabase first.", "error"); return; }
        const hide = !hiddenCodes.has(code);
        const res = hide
            ? await client().from("bid_project_hidden_codes").insert({ project_id: project.id, cost_code: code, hidden_by_name: staffName() })
            : await client().from("bid_project_hidden_codes").delete().eq("project_id", project.id).eq("cost_code", code);
        if (res.error) { toast(`Couldn't ${hide ? "hide" : "show"} ${code}: ${res.error.message}`, "error"); return; }
        if (hide) { hiddenCodes.add(code); sheet.sel.delete(code); sheet.touched.delete(code); sheet.open.delete(code); sheetSave(); } else hiddenCodes.delete(code);
        toast(hide ? `${code} hidden on this project` : `${code} is back on this project`);
        renderSheet();
    }

    async function saveSheetBudget(code, areaId, text) {
        const val = parseMoney(text);
        if (Number.isNaN(val)) { toast("Budgets have to be numbers, like 312000.", "error"); return; }
        const l = lines.find(x => x.area_id === areaId && x.cost_code === code);
        if (l && Number(l.budget ?? NaN) === val) return;
        const res = l
            ? await client().from("bid_lines").update({ budget: val, updated_by_name: staffName() }).eq("id", l.id).select("*")
            : await client().from("bid_lines").insert({ project_id: project.id, area_id: areaId, cost_code: code, budget: val, updated_by_name: staffName() }).select("*");
        if (res.error || !res.data || !res.data.length) { toast(`Couldn't save the budget: ${res.error ? res.error.message : "permission denied"}`, "error"); return; }
        if (l) Object.assign(l, res.data[0]); else lines.push(res.data[0]);
        refreshRowStatus(code);
    }

    function refreshRowStatus(code) {
        const row = document.querySelector(`.bd-sheet-row[data-code="${CSS.escape(code)}"] .bd-sheet-status`);
        if (row && !packageForCode(code) && !hiddenCodes.has(code)) {
            const miss = rowMissing(code);
            row.innerHTML = miss.length ? `<span class="bd-chip bd-chip--warn" title="Still needs: ${esc(miss.join(", "))}">Needs ${esc(miss[0])}${miss.length > 1 ? ` +${miss.length - 1}` : ""}</span>` : `<span class="bd-chip bd-chip--done">Ready</span>`;
        }
        sheetCounts();
    }

    /* ---------- review the invites: one email per vendor ---------- */
    const UNSENT = ["pending", "failed"];
    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const openDue = pkg => pkg && pkg.status === "open" && new Date(pkg.due_at) > new Date();

    // [{ id, name, co, codes: [cost codes to add], waiting: [invites saved but not sent] }]
    function reviewGroups() {
        const v = sheetVendors;
        if (!v || !sheet) return [];
        const map = new Map();
        const add = (id, name) => { if (!map.has(id)) map.set(id, { id, name, co: v.companies.find(c => String(c.id) === id) || null, codes: [], waiting: [] }); return map.get(id); };
        visibleCodes().forEach(code => {
            const pkg = packageForCode(code);
            if (pkg && !openDue(pkg)) return;
            const already = new Set(pkg ? pkgInvites(pkg).map(i => String(i.company_id)) : []);
            (sheet.sel.get(code) || new Set()).forEach(id => {
                const co = v.companies.find(c => String(c.id) === id);
                if (co && !already.has(id) && emailContacts(v, id).length) add(id, co.Name).codes.push(code);
            });
        });
        invites.filter(i => UNSENT.includes(i.status) && i.company_id != null && openDue(packages.find(p => p.id === i.package_id)))
            .forEach(i => add(String(i.company_id), i.company_name).waiting.push(i));
        return Array.from(map.values()).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    }
    function reviewScopes(g) {
        return [...g.codes.slice().sort(codeSort).map(c => `${c} ${codeLabel(c)}`), ...g.waiting.map(i => (packages.find(p => p.id === i.package_id) || {}).name || "Bid")];
    }
    function reviewContact(g) {
        const list = emailContacts(sheetVendors, g.id);
        const was = g.waiting[0] ? String(g.waiting[0].contact_email || "").toLowerCase() : null;
        return list.find(c => String(c.id) === sheet.contacts.get(g.id)) || list.find(c => was && String(c.Email).trim().toLowerCase() === was) || list[0] || null;
    }
    // Problems that would stop a send, for the codes someone is being invited to.
    function reviewProblems(groups) {
        const need = new Set(groups.flatMap(g => g.codes).filter(code => !packageForCode(code)));
        const out = new Set();
        need.forEach(code => rowMissing(code).filter(m => m !== "vendors").forEach(m => out.add(m)));
        if (groups.some(g => !reviewContact(g))) out.add("a contact email for every vendor");
        return Array.from(out);
    }
    function defaultDescription() {
        const n = areas.filter(a => a.kind === "building" && a.enabled !== false).reduce((t, a) => t + (Number(a.building_count) || 0), 0);
        const type = setupType ? setupType.name.toLowerCase() : "";
        return [n > 1 ? `${n}-building` : n === 1 ? "One-building" : "", type, "project"].filter(Boolean).join(" ").replace(/^./, c => c.toUpperCase());
    }

    async function openReview() {
        if (!shownAreas().length) { openSetup(() => renderSheet()); return; }
        if (!sheetVendors) sheetVendors = await loadVendorData();
        reviewing = true;
        if (!sheet.desc) sheet.desc = defaultDescription();
        render();
        window.scrollTo(0, 0);
        const main = document.querySelector(".main-content");
        if (main) main.scrollTop = 0;
    }

    function renderReview() {
        renderParts(false);
        const v = sheetVendors, st = sheet, all = reviewGroups(), going = all.filter(g => !st.skip.has(g.id));
        const d = sheetDefaults();
        $("bdRevKicker").textContent = [project.name || "Project", setupType ? setupType.name : ""].filter(Boolean).join(", ");
        $("bdRevCount").textContent = plural(going.length, "email") + " ready";
        if (document.activeElement !== $("bdRevDue")) $("bdRevDue").value = d.due;
        if (document.activeElement !== $("bdRevTime")) $("bdRevTime").value = d.time;
        if (document.activeElement !== $("bdRevName")) $("bdRevName").value = d.cname;
        if (document.activeElement !== $("bdRevEmail")) $("bdRevEmail").value = d.cemail;
        if (document.activeElement !== $("bdRevDesc")) $("bdRevDesc").value = st.desc;
        const own = [...new Set(going.flatMap(g => g.codes))].filter(c => !packageForCode(c) && (rowData(c).due || rowData(c).cemail));
        $("bdRevOwn").textContent = own.length ? `${plural(own.length, "cost code")} ${own.length === 1 ? "has its" : "have their"} own due date or contact in Details: ${own.slice(0, 5).join(", ")}${own.length > 5 ? "…" : ""}` : "";

        const shown = st.showAll ? all : all.slice(0, 12);
        $("bdRevRows").innerHTML = shown.map(g => {
            const list = emailContacts(v, g.id), pick = reviewContact(g), on = !st.skip.has(g.id), failed = g.waiting.find(i => i.status === "failed");
            return `<div class="bd-rev-row ${on ? "" : "is-off"}">
                <label class="bd-rev-vendor"><input type="checkbox" data-rev-skip="${esc(g.id)}" ${on ? "checked" : ""} ${st.sending ? "disabled" : ""}><strong>${esc(g.name)}</strong></label>
                <div><span>${esc(reviewScopes(g).join(", "))}</span>${failed ? `<em class="bd-rev-bad">Didn't send last time: ${esc(failed.send_error || "unknown error")}</em>` : ""}</div>
                <div>${list.length > 1 ? `<select data-rev-contact="${esc(g.id)}" aria-label="Contact for ${esc(g.name)}" ${st.sending ? "disabled" : ""}>${list.map(c => `<option value="${esc(c.id)}" ${pick && c.id === pick.id ? "selected" : ""}>${esc(c.Name || c.Email)}</option>`).join("")}</select>` : `<span>${esc(pick ? pick.Name || pick.Email : "No email on file")}</span>`}</div>
                <div><button type="button" class="bl-link-btn" data-rev-see="${esc(g.id)}">See email</button></div></div>`;
        }).join("") || `<div class="bl-empty"><p>No vendors picked yet. Go back and check the vendors you want.</p></div>`;
        $("bdRevMore").classList.toggle("hidden", all.length <= 12 || st.showAll);
        $("bdRevMore").textContent = `${all.length - 12} more vendors. Show all`;

        const find = st.fileFind.trim().toLowerCase(), plans = (sheetFiles || []).filter(f => st.files.has(String(f.id)) || !find || String(f.file_name).toLowerCase().includes(find)).sort((a, b) => st.files.has(String(b.id)) - st.files.has(String(a.id)));
        $("bdRevFileFind").parentElement.classList.toggle("hidden", (sheetFiles || []).length < 9);
        $("bdRevFiles").innerHTML = plans.slice(0, 40).map(f => `<label class="bd-rev-other"><input type="checkbox" data-rev-file="${esc(f.id)}" ${st.files.has(String(f.id)) ? "checked" : ""} ${st.sending ? "disabled" : ""}><span>${esc(f.file_name)}</span></label>`).join("")
            + (plans.length > 40 ? `<p class="bl-soft">${plans.length - 40} more. Search to find them.</p>` : "") || `<p class="bl-soft">${(sheetFiles || []).length ? "No files match." : "No files in this project yet. Add the plans in Project Files first."}</p>`;

        const todo = visibleCodes().filter(c => !packageForCode(c));
        const ready = co => !missingRequirements(v, co).length && emailContacts(v, co.id).length > 0;
        const typed = new Set(setupType ? v.companyTags.filter(t => String(t.tag_id) === setupType.id).map(t => String(t.company_id)) : []);
        const other = new Map(), blocked = new Map();
        todo.forEach(code => vendorsWith(v, code).forEach(id => {
            const co = v.companies.find(c => String(c.id) === id);
            if (!co || (st.sel.get(code) || new Set()).has(id)) return;
            if (!ready(co)) { blocked.set(id, co.Name); return; }
            if (!setupType || typed.has(id)) return;
            if (!other.has(id)) other.set(id, { co, codes: [] });
            other.get(id).codes.push(code);
        }));
        $("bdRevOther").classList.toggle("hidden", !other.size);
        if (other.size) {
            $("bdRevOtherTitle").textContent = `Has the cost code, but not tagged ${setupType.name}`;
            $("bdRevOtherRows").innerHTML = Array.from(other.values()).sort((a, b) => String(a.co.Name).localeCompare(String(b.co.Name))).map(o => `<label class="bd-rev-other"><input type="checkbox" data-rev-add="${esc(o.co.id)}" data-codes="${esc(o.codes.join(","))}" ${st.sending ? "disabled" : ""}><span><strong>${esc(o.co.Name)}</strong>, ${esc(o.codes.sort(codeSort).map(c => `${c} ${codeLabel(c)}`).join(", "))}</span></label>`).join("");
        }
        const none = todo.filter(c => !(st.sel.get(c) || new Set()).size);
        const noScope = [...new Set(going.flatMap(g => g.codes))].filter(c => !packageForCode(c) && !rowValues(c).scope);
        const say = (list, n = 6) => `${list.slice(0, n).join(", ")}${list.length > n ? ` and ${list.length - n} more` : ""}`;
        const noPlans = [...new Set(going.flatMap(g => g.codes))].filter(c => !packageForCode(c) && !st.files.size && !rowValues(c).files.length);
        $("bdRevNotes").innerHTML = [
            noPlans.length ? `<p><strong>${noPlans.length === 1 ? "1 cost code goes" : `${noPlans.length} cost codes go`} out with no plans.</strong> Check the plans above so vendors can open them.</p>` : "",
            none.length ? `<p><strong>${esc(say(none.map(codeLabel)))} ${none.length === 1 ? "has" : "have"} no vendors.</strong> Go back to add one, or leave ${none.length === 1 ? "it" : "them"} and use your own number.</p>` : "",
            blocked.size ? `<p><strong>${plural(blocked.size, "vendor")} can't be invited yet.</strong> ${esc(say(Array.from(blocked.values())))}. They aren't approved, or have no email.</p>` : "",
            noScope.length ? `<p><strong>${plural(noScope.length, "cost code")} ${noScope.length === 1 ? "has" : "have"} no scope of work written.</strong> That's okay if the plans cover it. You can add one in Details.</p>` : "",
        ].join("");

        const problems = reviewProblems(going);
        const btn = $("bdRevSend");
        btn.disabled = st.sending || !going.length || problems.length > 0;
        btn.textContent = st.sending ? "Sending…" : `Send ${plural(going.length, "email")}`;
        $("bdRevSave").disabled = $("bdRevBack").disabled = st.sending;
        if (!st.sending && !$("bdRevMessage").classList.contains("error")) formMsg("bdRevMessage", going.length && problems.length ? `Still needs ${problems.join(", ")}.` : "", "error-soft");
    }

    async function reviewSaveDraft() {
        sheetSave();
        $("bdRevSave").disabled = true;
        const { error } = await client().from("bid_invite_drafts").upsert({ project_id: project.id, data: sheetData(), updated_by_name: staffName(), updated_at: new Date().toISOString() });
        $("bdRevSave").disabled = false;
        if (error) { toast(/bid_invite_drafts/.test(error.message) ? "Saved on this computer only. Run supabase-one-email-invites.sql to save it for everyone." : `Saved on this computer only: ${error.message}`, "error"); return; }
        toast("Saved. Anyone who sends invites can pick this up.");
    }

    async function reviewSee(id) {
        const g = reviewGroups().find(x => x.id === id);
        if (!g) return;
        const c = reviewContact(g), d = sheetDefaults();
        $("bdMailTo").textContent = c ? `To ${c.Name || g.name}, ${c.Email}` : g.name;
        $("bdMailSubject").textContent = "Loading…";
        $("bdMailFrame").srcdoc = "";
        openOverlay("bdMailOverlay");
        const scopes = [...g.codes.map(code => { const p = packageForCode(code); return { name: `${code} ${codeLabel(code)}`, due_at: p ? p.due_at : dueIsoFor(rowValues(code)) }; }),
            ...g.waiting.map(i => { const p = packages.find(x => x.id === i.package_id) || {}; return { name: p.name, cost_codes: p.cost_codes, due_at: p.due_at }; })];
        const first = g.codes[0] ? rowValues(g.codes[0]) : {};
        const { data, error } = await callBidFunction({ action: "preview", draft: {
            project_id: project.id, scopes, due_at: dueIsoFor({ due: d.due, time: d.time }), project_description: sheet.desc.trim() || null,
            walkthrough_at: first.walk ? new Date(first.walk).toISOString() : null, walkthrough_location: first.walk ? first.walkWhere || "Project site" : null, questions_due_at: first.questions ? new Date(first.questions).toISOString() : null,
            contact_name: d.cname, contact_email: d.cemail, sample_company_name: g.name, sample_contact_name: c ? c.Name : null,
        } });
        $("bdMailSubject").textContent = error ? `Couldn't load the email: ${error}` : data.subject;
        $("bdMailFrame").srcdoc = error ? "" : data.html;
    }

    async function reviewSend() {
        const st = sheet, going = reviewGroups().filter(g => !st.skip.has(g.id));
        if (st.sending || !going.length || reviewProblems(going).length) return;
        if (!confirm(`Send ${plural(going.length, "email")}? They go out right away.`)) return;
        const d = sheetDefaults();
        try { localStorage.setItem(CONTACT_STORAGE_KEY, JSON.stringify({ name: d.cname, email: d.cemail, phone: "" })); } catch (e) {  }
        sheetSave();
        st.sending = true;
        formMsg("bdRevMessage", "Getting the invites ready…");
        renderReview();
        // Someone else may have sent some of these since this page opened.
        const ours = new Set(packages.map(p => p.id));
        const now = await client().from("bid_packages").select("id").eq("project_id", project.id);
        if (now.error || (now.data || []).some(p => !ours.has(p.id))) {
            st.sending = false;
            if (!now.error) await load(); else renderReview();
            formMsg("bdRevMessage", now.error ? `No emails were sent. ${now.error.message}` : "Someone else just sent invites on this project, so nothing was sent. Check the list again, then press Send.", "error");
            return;
        }
        const location = [project.site_address, [project.site_city, project.site_state].filter(Boolean).join(", "), project.site_zip].filter(Boolean).join(" ") || null;
        const toIso = x => (x ? new Date(x).toISOString() : null);
        const ids = new Map(going.map(g => [g.id, g.waiting.map(i => i.id)]));
        const done = [];
        // 1. Save everything first. If anything fails here, no email goes out and "Send" picks up where it stopped.
        try {
            for (const code of [...new Set(going.flatMap(g => g.codes))].sort(codeSort)) {
                let pkg = packageForCode(code);
                if (!pkg) {
                    const vals = rowValues(code);
                    const { data, error } = await client().from("bid_packages").insert({
                        project_id: project.id, name: `${code} ${codeLabel(code)}`, scope: vals.scope || null, location, project_description: st.desc.trim() || null,
                        due_at: dueIsoFor(vals), walkthrough_at: toIso(vals.walk), walkthrough_location: vals.walk ? (vals.walkWhere || "Project site") : null,
                        questions_due_at: toIso(vals.questions), contact_name: vals.cname, contact_email: vals.cemail,
                        remind_no_response: vals.remindNo, remind_before_due: vals.remindDue,
                        cost_codes: [code], area_ids: pricedAreas(code).map(a => a.id), status: "open", created_by_name: staffName(),
                    }).select("*").single();
                    if (error) throw error;
                    pkg = data; packages.unshift(pkg);
                    const known = new Set((sheetFiles || []).map(f => String(f.id)));
                    const plans = [...new Set([...st.files, ...vals.files.map(String)])].filter(f => known.has(f));
                    if (plans.length) {
                        const { error: fErr } = await client().from("bid_package_files").insert(plans.map((f, n) => ({ package_id: pkg.id, project_file_id: f, sort_order: n })));
                        if (fErr) {
                            await client().from("bid_packages").delete().eq("id", pkg.id);
                            packages = packages.filter(p => p.id !== pkg.id);
                            throw fErr;
                        }
                    }
                }
                const rows = going.filter(g => g.codes.includes(code)).map(g => {
                    const c = reviewContact(g);
                    return { package_id: pkg.id, company_id: g.co.id, company_name: String(g.co.Name || "").trim() || "Vendor", contact_name: c.Name || null, contact_email: String(c.Email).trim() };
                });
                const { data: ins, error } = await client().from("bid_invites").insert(rows).select("*");
                if (error) throw error;
                if (!ins || ins.length !== rows.length) throw new Error("the invites weren't saved");
                ins.forEach(i => { invites.push(i); ids.get(String(i.company_id)).push(i.id); });
                done.push(code);
            }
            for (const g of going) {
                const c = reviewContact(g), stale = c ? g.waiting.filter(i => String(i.contact_email).trim().toLowerCase() !== String(c.Email).trim().toLowerCase()) : [];
                if (!stale.length) continue;
                const { data, error } = await client().from("bid_invites").update({ contact_name: c.Name || null, contact_email: String(c.Email).trim() }).in("id", stale.map(i => i.id)).select("id");
                if (error || (data || []).length !== stale.length) throw error || new Error(`couldn't change the contact for ${g.name}`);
            }
        } catch (err) {
            st.sending = false;
            done.forEach(code => { st.sel.delete(code); st.extra.delete(code); st.rows.delete(code); st.touched.delete(code); });
            sheetSave();
            await load();
            formMsg("bdRevMessage", `No emails were sent. ${err && err.message ? err.message : err}. Press Send to try again.`, "error");
            return;
        }
        done.forEach(code => { st.sel.delete(code); st.extra.delete(code); st.rows.delete(code); st.touched.delete(code); });
        sheetSave();

        // 2. Send, a few vendors at a time.
        let emails = 0;
        const failed = new Map();
        for (let i = 0; i < going.length; i += 10) {
            const part = going.slice(i, i + 10);
            formMsg("bdRevMessage", `Sending ${Math.min(i + 10, going.length)} of ${going.length}…`);
            const { data, error } = await callBidFunction({ action: "send", invite_ids: part.flatMap(g => ids.get(g.id)) });
            if (error) part.forEach(g => failed.set(g.name, error));
            else { emails += data.emails != null ? data.emails : part.length; (data.failed || []).forEach(f => failed.set(f.company_name, f.error)); }
        }
        st.sending = false;
        client().from("bid_invite_drafts").delete().eq("project_id", project.id).then(() => {}, () => {});
        if (!failed.size) { reviewing = false; st.desc = ""; st.files.clear(); st.skip.clear(); st.contacts.clear(); sheetSave(); }
        await load();
        if (failed.size) formMsg("bdRevMessage", `${plural(emails, "email")} sent. These didn't go out: ${Array.from(failed).map(([n, e]) => `${n} (${e})`).join("; ")}`, "error");
        else toast(`Sent ${plural(emails, "email")}`);
    }

    function wireReview() {
        $("bdRevBack").addEventListener("click", () => { reviewing = false; formMsg("bdRevMessage", ""); render(); });
        $("bdRevSave").addEventListener("click", reviewSaveDraft);
        $("bdRevSend").addEventListener("click", reviewSend);
        $("bdRevMore").addEventListener("click", () => { sheet.showAll = true; renderReview(); });
        $("bdMailClose").addEventListener("click", () => closeOverlay("bdMailOverlay"));
        $("bdMailOverlay").addEventListener("click", e => { if (e.target === $("bdMailOverlay")) closeOverlay("bdMailOverlay"); });
        document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("bdMailOverlay").classList.contains("hidden")) closeOverlay("bdMailOverlay"); });
        [["bdRevDue", "bdSheetDueDate"], ["bdRevTime", "bdSheetDueTime"], ["bdRevName", "bdSheetContactName"], ["bdRevEmail", "bdSheetContactEmail"]].forEach(([from, to]) => $(from).addEventListener("input", () => { $(to).value = $(from).value; formMsg("bdRevMessage", ""); sheetSave(); renderReview(); }));
        $("bdRevFileFind").addEventListener("input", () => { sheet.fileFind = $("bdRevFileFind").value; renderReview(); });
        $("bdRevDesc").addEventListener("input", () => { sheet.desc = $("bdRevDesc").value; sheetSave(); });
        $("bdReviewView").addEventListener("click", e => { const b = e.target.closest("[data-rev-see]"); if (b) reviewSee(b.dataset.revSee); });
        $("bdReviewView").addEventListener("change", e => {
            const t = e.target;
            if (t.dataset.revSkip) { if (t.checked) sheet.skip.delete(t.dataset.revSkip); else sheet.skip.add(t.dataset.revSkip); }
            else if (t.dataset.revFile) { if (t.checked) sheet.files.add(t.dataset.revFile); else sheet.files.delete(t.dataset.revFile); }
            else if (t.dataset.revContact) sheet.contacts.set(t.dataset.revContact, t.value);
            else if (t.dataset.revAdd) {
                t.dataset.codes.split(",").forEach(code => { if (!sheet.sel.has(code)) sheet.sel.set(code, new Set()); sheet.sel.get(code).add(t.dataset.revAdd); sheet.touched.add(code); });
                sheet.skip.delete(t.dataset.revAdd);
            } else return;
            formMsg("bdRevMessage", "");
            sheetSave(); renderReview();
        });
    }

    function wireSheet() {
        ["bdSheetSearch", "bdSheetDivision"].forEach(id => $(id).addEventListener(id === "bdSheetSearch" ? "input" : "change", () => renderSheet()));
        $("bdSheetShowHidden").addEventListener("click", () => { sheet.showHidden = !sheet.showHidden; renderSheet(); });
        $("bdSheetSendBtn").addEventListener("click", openReview);
        ["bdSheetDueDate", "bdSheetDueTime", "bdSheetContactName", "bdSheetContactEmail"].forEach(id => $(id).addEventListener("input", () => { if (sheet) { sheetSave(); renderSheet(); } }));
        $("bdSheetView").addEventListener("click", e => {
            if (e.target.closest("[data-sheet-setup]")) { openSetup(() => renderSheet()); return; }
            if (e.target.closest("[data-sheet-needonly]")) { sheet.needOnly = !sheet.needOnly; renderSheet(); return; }
            const hide = e.target.closest("[data-sheet-hide]");
            if (hide) { sheetToggleHidden(hide.dataset.sheetHide); return; }
            const open = e.target.closest("[data-sheet-open]");
            if (open) {
                const one = packages.find(p => p.id === open.dataset.sheetOpen), code = one && (one.cost_codes || []).length === 1 ? one.cost_codes[0] : null;
                if (!code || !window.BidSheet) { go(open.dataset.sheetOpen); return; }
                const params = new URLSearchParams(window.location.search); params.delete("view"); params.set("code", code);
                history.pushState(null, "", `${window.location.pathname}?${params}`); render(); return;
            }
            const det = e.target.closest("[data-sheet-details]");
            if (det) { const c = det.dataset.sheetDetails; if (sheet.open.has(c)) sheet.open.delete(c); else sheet.open.add(c); renderSheet(); return; }
            const x = e.target.closest("[data-sheet-unextra]");
            if (x) {
                e.preventDefault();
                const code = x.dataset.sheetUnextra, id = x.dataset.id;
                sheet.extra.get(code)?.delete(id); sheet.sel.get(code)?.delete(id); sheet.touched.add(code);
                sheetSave(); renderSheet();
            }
        });
        $("bdSheetTable").addEventListener("change", e => {
            const t = e.target;
            if (t.dataset.sheetPick) {
                const code = t.dataset.sheetPick;
                if (!sheet.sel.has(code)) sheet.sel.set(code, new Set());
                if (t.checked) sheet.sel.get(code).add(t.value); else sheet.sel.get(code).delete(t.value);
                sheet.touched.add(code);
                sheetSave(); renderSheet();
            } else if (t.dataset.sheetAdd && t.value) {
                const code = t.dataset.sheetAdd;
                if (!sheet.extra.has(code)) sheet.extra.set(code, new Set());
                if (!sheet.sel.has(code)) sheet.sel.set(code, new Set());
                sheet.extra.get(code).add(t.value); sheet.sel.get(code).add(t.value);
                sheet.touched.add(code);
                sheetSave(); renderSheet();
            } else if (t.dataset.sheetBudget) {
                saveSheetBudget(t.dataset.sheetBudget, t.dataset.area, t.value);
            } else if (t.dataset.sheetFile) {
                const r = rowData(t.dataset.sheetFile);
                const set = new Set((r.files || []).map(String));
                if (t.checked) set.add(t.value); else set.delete(t.value);
                r.files = Array.from(set); sheetSave();
            } else if (t.dataset.sheetField && t.type === "checkbox") {
                rowData(t.dataset.sheetField)[t.dataset.key] = t.checked; sheetSave();
            }
        });
        $("bdSheetTable").addEventListener("input", e => {
            const t = e.target;
            if (t.dataset.sheetField && t.type !== "checkbox") {
                const code = t.dataset.sheetField;
                rowData(code)[t.dataset.key] = t.value; sheetSave();
                refreshRowStatus(code);
                if (t.dataset.key === "cemail") {
                    const p = t.closest(".bd-sheet-details")?.querySelector(".bd-sd-email p:nth-child(2)");
                    if (p) p.innerHTML = `<span>Reply-to</span>${esc(rowValues(code).cemail || "—")}`;
                }
            } else if (t.dataset.sheetFilesearch) {
                const code = t.dataset.sheetFilesearch;
                rowData(code)._fileSearch = t.value;
                const pos = t.selectionStart;
                renderSheet().then(() => {
                    const el = document.querySelector(`[data-sheet-filesearch="${CSS.escape(code)}"]`);
                    if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (err) {  } }
                });
            } else if (t.dataset.sheetBudget) {
                const code = t.dataset.sheetBudget, key = `${code}|${t.dataset.area}`;
                clearTimeout(budgetTimers.get(key));
                budgetTimers.set(key, setTimeout(() => saveSheetBudget(code, t.dataset.area, t.value), 700));
            }
        });
    }

    let xlsxPromise = null;
    function loadXlsx() {
        if (window.XLSX) return Promise.resolve(window.XLSX);
        if (!xlsxPromise) xlsxPromise = new Promise((resolve, reject) => {
            const s = document.createElement("script");
            s.src = XLSX_URL;
            s.onload = () => resolve(window.XLSX);
            s.onerror = () => { xlsxPromise = null; reject(new Error("Couldn't load the Excel library. Check your connection.")); };
            document.head.appendChild(s);
        });
        return xlsxPromise;
    }

    function download(name, blob) {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }

    async function exportQuickBooks() {
        const safe = s => String(s || "").replace(/[\t\r\n"]+/g, " ").trim();
        const fname = String(project.name || "Project").replace(/[\\/:*?"<>|]+/g, "-");
        const stamp = new Date().toISOString().slice(0, 10);
        const v = await loadVendorData();
        const awardedInv = invites.filter(i => i.status === "awarded");
        const vendorIds = Array.from(new Set(awardedInv.map(i => String(i.company_id))));

        const iif = [
            "!CUST\tNAME\tJOBDESC",
            `CUST\t${safe(project.name)}\t${safe([project.site_address, project.site_city, project.site_state].filter(Boolean).join(", "))}`,
            "!VEND\tNAME\tADDR1\tADDR2\tADDR3\tEMAIL\tPHONE1",
            ...vendorIds.map(id => {
                const co = v.companies.find(c => String(c.id) === id) || {};
                const contact = emailContacts(v, id)[0] || {};
                return `VEND\t${safe(co.Name)}\t${safe(co.Name)}\t${safe(co.Street)}\t${safe([co.City, co.State, co.Zip].filter(Boolean).join(" "))}\t${safe(contact.Email)}\t${safe(contact.MobilePhone || contact.Phone)}`;
            }),
        ].join("\r\n") + "\r\n";
        download(`${fname} - QuickBooks vendors and job - ${stamp}.iif`, new Blob([iif], { type: "text/plain" }));

        let XLSX;
        try { XLSX = await loadXlsx(); } catch (err) { toast(err.message, "error"); return; }
        const wb = XLSX.utils.book_new();
        const budget = [["Cost code", "Description", "Building type", "Buildings", "Budget per building", "Budget total", "Winner", "Winner price per building", "Winner total"]];
        lines.slice().sort((a, b) => codeSort(a.cost_code, b.cost_code)).forEach(l => {
            const a = areas.find(x => x.id === l.area_id);
            if (!a) return;
            const w = l.winner_invite_id ? invites.find(i => i.id === l.winner_invite_id) : null;
            const wp = w ? prices.find(p => p.invite_id === w.id && p.area_id === a.id && p.cost_code === l.cost_code) : null;
            budget.push([l.cost_code, codeLabel(l.cost_code), a.name, mult(a), num(l.budget), l.budget != null ? Number(l.budget) * mult(a) : null, w ? w.company_name : "", wp ? Number(wp.amount) : null, wp ? Number(wp.amount) * mult(a) : null]);
        });
        const contracts = [["Vendor", "Bid package", "Cost codes won", "Contract amount", "Awarded on"]];
        awardedInv.forEach(i => {
            const pkg = packages.find(p => p.id === i.package_id) || {};
            const won = lines.filter(l => l.winner_invite_id === i.id).map(l => l.cost_code);
            contracts.push([i.company_name, pkg.name || "", Array.from(new Set(won)).sort(codeSort).join(", ") || (pkg.cost_codes || []).join(", "), Number(i.awarded_amount ?? i.bid_amount ?? 0), pkg.awarded_at ? String(pkg.awarded_at).slice(0, 10) : ""]);
        });
        const ws1 = XLSX.utils.aoa_to_sheet(budget);
        ws1["!cols"] = [10, 30, 22, 10, 16, 16, 20, 18, 16].map(w => ({ wch: w }));
        const ws2 = XLSX.utils.aoa_to_sheet(contracts);
        ws2["!cols"] = [24, 30, 24, 16, 12].map(w => ({ wch: w }));
        XLSX.utils.book_append_sheet(wb, ws1, "Budgets");
        XLSX.utils.book_append_sheet(wb, ws2, "Contracts");
        XLSX.writeFile(wb, `${fname} - QuickBooks budgets and contracts - ${stamp}.xlsx`);
        toast("Downloaded the IIF (vendors, job) and Excel (budgets, contracts) files");
    }

    function onClick(e) {
        const el = e.target.closest("[data-act]");
        if (!el) return;
        const act = el.dataset.act;
        if (act === "open") { if (!e.target.closest("select, input")) go(el.dataset.pkg); }
        else if (act === "continue") openNew(packages.find(p => p.id === el.dataset.pkg));
        else if (act === "setup") openSetup();
        else if (act === "setup-from-new") { closeOverlay("bdNewOverlay"); openSetup(() => { renderNewAreas(); openOverlay("bdNewOverlay"); }); }
        else if (act === "budget") editBudget(el.dataset.area, el.dataset.code, el);
        else if (act === "proposal") openFile(files.get(String(el.dataset.file)));
        else if (act === "plan") openFile((pkgFiles.get(openPkgId) || [])[Number(el.dataset.index)]);
        else if (act === "remind") { const inv = invites.find(i => i.id === el.dataset.invite); if (inv) remind([inv.id], inv.company_name); }
        else if (act === "retry") { const inv = invites.find(i => i.id === el.dataset.invite); if (inv) retry(inv); }
        else if (act === "coi") { const inv = invites.find(i => i.id === el.dataset.invite); if (inv) requestCoi(inv); }
        else if (act === "remove-building") { readSetupRows(); setupRows.splice(Number(el.dataset.index), 1); if (!setupRows.length) setupRows.push(blankBuilding()); renderSetupRows(); }
    }

    function wire() {
        document.addEventListener("click", e => {
            if (e.target.closest("#bdListView, #bdPackageView, #bdSetupOverlay, #bdNewOverlay")) onClick(e);
        });
        window.addEventListener("popstate", () => { picks = new Map(); render(); });
        $("bdBackBtn").addEventListener("click", e => { e.preventDefault(); go(null); });
        $("bdMatrix").addEventListener("change", e => {
            const pkg = packages.find(p => p.id === openPkgId);
            if (!pkg) return;
            if (e.target.matches(".bd-winner")) { picks.set(e.target.dataset.key, e.target.value); renderPicks(pkg); }
            if (e.target.name === "bdSingle") { picks.set("single", e.target.value); renderPicks(pkg); }
        });
        $("bdAwardBtn").addEventListener("click", openAward);
        $("bdPicksAwardBtn").addEventListener("click", openAward);
        $("bdAwardForm").addEventListener("submit", confirmAward);
        $("bdAwardCancelBtn").addEventListener("click", () => closeOverlay("bdAwardOverlay"));
        $("bdRemindBtn").addEventListener("click", () => {
            const pkg = packages.find(p => p.id === openPkgId);
            const ids = pkg ? pkgInvites(pkg).filter(i => WAITING.includes(i.status)).map(i => i.id) : [];
            if (ids.length) remind(ids, `${ids.length} vendor${ids.length === 1 ? "" : "s"}`);
        });
        $("bdAddBidBtn").addEventListener("click", () => openAddBid());
        $("bdTabs").addEventListener("click", e => {
            const b = e.target.closest("[data-bd-tab]"); if (!b) return;
            const params = new URLSearchParams(window.location.search);
            if (b.dataset.bdTab === "invites") params.set("view", "invites"); else params.delete("view");
            history.pushState(null, "", `${window.location.pathname}?${params}`); render();
        });
        $("bdBidVendor").addEventListener("change", renderBidLines);
        $("bdBidForm").addEventListener("submit", saveBid);
        $("bdBidCancelBtn").addEventListener("click", () => closeOverlay("bdBidOverlay"));

        $("bdSetupForm").addEventListener("submit", saveSetup);
        $("bdParts").addEventListener("click", e => {
            const add = e.target.closest("[data-part-add]");
            if (add) addPart(add); else if (e.target.closest("[data-part-edit]")) openSetup();
        });
        $("bdSetupCancelBtn").addEventListener("click", () => { afterSetup = null; closeOverlay("bdSetupOverlay"); });
        // Typing the building numbers fills in how many.
        $("bdSetupRows").addEventListener("input", e => {
            if (e.target.dataset.field !== "building_numbers" || /[-–]/.test(e.target.value)) return;
            const n = (e.target.value.match(/[A-Za-z0-9]+/g) || []).length;
            if (n) e.target.closest("[data-setup-row]").querySelector('[data-field="building_count"]').value = String(n);
        });
        $("bdSetupAddBtn").addEventListener("click", () => { readSetupRows(); setupRows.push(blankBuilding()); renderSetupRows(); });

        $("bdNewBtn").addEventListener("click", () => openNew(null));
        $("bdNewBackBtn").addEventListener("click", () => { if (np && np.step === 2) { formMsg("bdNewMessage", ""); newStep(1); } else closeOverlay("bdNewOverlay"); });
        $("bdNewNextBtn").addEventListener("click", onNewNext);
        $("bdNewDraftBtn").addEventListener("click", saveDraft);
        $("bdNewCodeSearch").addEventListener("input", renderNewCodes);
        $("bdNewFileSearch").addEventListener("input", renderPlanFiles);
        $("bdNewVendorSearch").addEventListener("input", renderWho);
        $("bdNewTrade").addEventListener("change", renderWho);
        $("bdNewOverlay").addEventListener("change", e => {
            const t = e.target;
            if (t.dataset.npArea) { if (t.checked) np.areas.add(t.dataset.npArea); else np.areas.delete(t.dataset.npArea); renderNewAreas(); }
            if (t.dataset.npFile) { if (t.checked) np.files.add(t.dataset.npFile); else np.files.delete(t.dataset.npFile); }
            if (t.dataset.npVendor) {
                const v = vendorCache;
                if (t.checked) { const c = emailContacts(v, t.dataset.npVendor)[0]; if (c) np.vendors.set(String(t.dataset.npVendor), String(c.id)); }
                else np.vendors.delete(String(t.dataset.npVendor));
                renderWho();
            }
            if (t.dataset.npContact) np.vendors.set(String(t.dataset.npContact), t.value);
        });
        $("bdNewOverlay").addEventListener("click", e => {
            const add = e.target.closest("[data-np-add]");
            if (add) { np.codes.add(add.dataset.npAdd); $("bdNewCodeSearch").value = ""; renderNewCodes(); $("bdNewCodeSearch").focus(); return; }
            const rm = e.target.closest("[data-np-remove]");
            if (rm) { np.codes.delete(rm.dataset.npRemove); renderNewCodes(); }
        });
        $("bdNewCodeSearch").addEventListener("keydown", e => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            const first = $("bdNewCodeList").querySelector("[data-np-add]");
            if (first) first.click();
        });
        $("bdExportBtn").addEventListener("click", exportQuickBooks);
        $("bdSheetExportBtn").addEventListener("click", exportQuickBooks);
        wireSheet();
        wireReview();
        wireSetupSteps();
        document.addEventListener("keydown", e => {
            if (e.key !== "Escape") return;
            ["bdAwardOverlay", "bdBidOverlay", "bdSetupOverlay", "bdNewOverlay"].some(id => {
                if ($(id).classList.contains("hidden")) return false;
                closeOverlay(id);
                return true;
            });
        });
        window.addEventListener("coi-template:changed", e => {
            if (project && String(e.detail.projectId) === String(project.id)) {
                coiTemplate = e.detail.template;
                if (!$("bdSetupView").classList.contains("hidden")) renderSetupSteps();
            }
        });
    }

    window.addEventListener("project-shell:ready", async e => {
        const detail = e.detail || {};
        if (!detail.project) {
            $("bdLoading").style.display = "none";
            setMessage("Couldn't load this project.", "error");
            return;
        }
        project = detail.project;
        try { await (window.supabaseInitialProfilePromise || Promise.resolve()); } catch (err) {  }
        if (window.Permissions) { try { await window.Permissions.initPermissions(); } catch (err) {  } }
        canSend = can(SEND);
        canManage = can(MANAGE);
        if (!canSend && !canManage) {
            $("bdLoading").style.display = "none";
            $("bdNoAccess").style.display = "block";
            return;
        }
        $("bdKicker").textContent = `${project.name || "Project"} · Bids`;
        document.querySelectorAll("[data-help]").forEach(a => {
            a.href = `/pages/bids-help.html?id=${encodeURIComponent(project.id)}${a.dataset.help ? `#${a.dataset.help}` : ""}`;
        });
        load();
    });

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
    else wire();
})();
