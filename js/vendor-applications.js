(function () {
    "use strict";

    const PERMISSION = "vendors.approve_applications";
    const $ = id => document.getElementById(id);

    let applications = [];
    let selectedId = null;
    let busy = false;
    let revealed = false;

    function esc(str) {
        const d = document.createElement("div");
        d.textContent = str ?? "";
        return d.innerHTML;
    }
    const client = () => window.supabaseClient;
    const can = () => (window.Permissions ? window.Permissions.hasPermission(PERMISSION) : false);

    function shortDate(iso) {
        if (!iso) return "";
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }

    let companies = [];
    const mergeChoice = new Map();
    const normName = v => String(v || "").toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
    const vendorId = id => `V-${String(id).padStart(4, "0")}`;

    function nameMatch(app) {
        const names = [app.legal_name, app.friendly_name].map(normName).filter(Boolean);
        return companies.find(c => [c.Name, c.FriendlyName].map(normName).some(n => n && names.includes(n))) || null;
    }

    function renderMerge(app) {
        const match = nameMatch(app);
        if (!mergeChoice.has(app.id)) mergeChoice.set(app.id, match ? String(match.id) : "");
        const chosen = mergeChoice.get(app.id);
        const label = c => `${c.Name || c.FriendlyName || "Vendor"} (${vendorId(c.id)})`;
        const others = companies.filter(c => !match || c.id !== match.id);
        $("vendorAppMergeSelect").innerHTML =
            `<option value="">A new vendor</option>` +
            (match ? `<option value="${esc(match.id)}">Existing vendor: ${esc(label(match))} — same name</option>` : "") +
            (others.length ? `<optgroup label="Merge into another existing vendor">${others.map(c => `<option value="${esc(c.id)}">${esc(label(c))}</option>`).join("")}</optgroup>` : "");
        $("vendorAppMergeSelect").value = chosen;
        const target = companies.find(c => String(c.id) === chosen);
        $("vendorAppMergeNote").innerHTML = target
            ? `<strong>Merging into ${esc(target.Name || "this vendor")} (${esc(vendorId(target.id))}).</strong> The vendor keeps its ID and everything on file — projects, COIs, invoices, contacts, notes. The application only fills in what's blank, and the applicant's login goes on this vendor.`
            : match
                ? `<strong>${esc(match.Name)} is already on file as ${esc(vendorId(match.id))}.</strong> Pick it above to merge instead of making a second vendor.`
                : "Creates a new vendor with a new ID.";
        $("vendorAppApproveBtn").textContent = target ? "Merge & Send Sign-in Link" : "Approve & Send Sign-in Link";
    }

    function maskTaxId(value) {
        const raw = String(value || "").replace(/[^0-9A-Za-z]/g, "");
        return raw ? `•••••${raw.slice(-4)}` : "—";
    }

    function setMessage(text, type) {
        const el = $("vendorAppMessage");
        el.textContent = text || "";
        el.className = `auth-message ${type || ""}`.trim();
    }

    async function callAdmin(body) {
        try {
            const { data, error } = await client().functions.invoke("vendor-admin", { body });
            if (error) {
                let message = error.message || "The vendor service didn't respond.";
                try {
                    const payload = error.context && typeof error.context.json === "function" ? await error.context.json() : null;
                    if (payload && payload.error) message = payload.error;
                } catch (e) {  }
                return { error: message };
            }
            if (data && data.ok === false) return { error: data.error || "Something went wrong." };
            return { data };
        } catch (err) {
            return { error: err && err.message ? err.message : "The vendor service didn't respond." };
        }
    }

    async function load() {
        const { data, error } = await client()
            .from("vendor_applications")
            .select("*")
            .eq("status", "pending")
            .order("created_at", { ascending: true });
        if (error) {
            console.error("Couldn't load vendor applications:", error);
            applications = [];
            return false;
        }
        applications = data || [];
        await loadExistingLogins();
        return true;
    }

    // One login, many companies (2026-12-17): the applicant may already be
    // an account holder or member on other vendors. email -> [{ company, role }].
    let existingLogins = new Map();
    async function loadExistingLogins() {
        existingLogins = new Map();
        const emails = [...new Set(applications.map(a => String(a.contact_email || "").toLowerCase()).filter(Boolean))];
        if (!emails.length) return;
        const { data, error } = await client().from("vendor_users")
            .select("email, role, status, company_id, Companies(id, Name, FriendlyName)")
            .in("email", emails).eq("status", "active").not("company_id", "is", null);
        if (error) { console.error("Couldn't load existing vendor logins:", error); return; }
        (data || []).forEach(u => {
            const c = Array.isArray(u.Companies) ? u.Companies[0] : u.Companies;
            if (!c) return;
            const key = String(u.email).toLowerCase();
            if (!existingLogins.has(key)) existingLogins.set(key, []);
            existingLogins.get(key).push({ id: c.id, name: c.FriendlyName || c.Name, role: u.role });
        });
    }
    const loginsFor = app => existingLogins.get(String(app.contact_email || "").toLowerCase()) || [];

    async function loadCompanies() {
        const { data, error } = await client().from("Companies").select("id, Name, FriendlyName").order("Name", { ascending: true });
        companies = error ? [] : data || [];
    }

    function updateCount() {
        const count = $("vendorAppsCount");
        if (!count) return;
        count.textContent = String(applications.length);
        count.classList.toggle("hidden", applications.length === 0);
    }

    function render() {
        $("vendorAppsLoading").classList.add("hidden");
        $("vendorAppsEmpty").classList.toggle("hidden", applications.length > 0);
        $("vendorAppsTableWrap").classList.toggle("hidden", applications.length === 0);
        if (!applications.some(a => a.id === selectedId)) selectedId = applications[0]?.id || null;

        $("vendorAppsTableBody").innerHTML = applications.map(a => `
            <tr data-app="${esc(a.id)}" class="vendor-app-row ${a.id === selectedId ? "is-selected" : ""}" tabindex="0">
                <td><strong>${esc(a.legal_name)}</strong>${loginsFor(a).length ? ` <span class="chip chip--info">Added by an existing vendor</span>` : ""}<span class="bid-cell-sub">${esc([a.city, a.state].filter(Boolean).join(", "))}</span></td>
                <td>${esc(a.contact_name)}<span class="bid-cell-sub">${esc(a.contact_email)}</span></td>
                <td>${a.w9_path ? `<span class="chip chip--success">On file</span>` : `<span class="chip chip--danger">Missing</span>`}</td>
                <td>${esc(shortDate(a.created_at))}</td>
            </tr>`).join("");

        renderDetail();
        updateCount();
    }

    const BUSINESS_TYPES = { llc: "LLC", corporation: "Corporation", s_corporation: "S corporation", partnership: "Partnership", sole_proprietor: "Sole proprietor" };

    function renderDetail() {
        const app = applications.find(a => a.id === selectedId);
        $("vendorAppDetail").classList.toggle("hidden", !app);
        if (!app) return;
        $("vendorAppDetailName").textContent = app.legal_name;
        const others = loginsFor(app);
        const link = o => `<a href="/pages/vendor.html?id=${encodeURIComponent(o.id)}">${esc(o.name)}</a>`;
        const holderOf = others.filter(o => o.role === "holder"), memberOf = others.filter(o => o.role !== "holder");
        const rows = [
            ...(others.length ? [["Existing login", `${esc(app.contact_name || app.contact_email)} already has a Vendor Portal login.`
                + (holderOf.length ? `<br>Account holder for: ${holderOf.map(link).join(" · ")}` : "")
                + (memberOf.length ? `<br>Member of: ${memberOf.map(link).join(" · ")}` : "")
                + `<br><span class="bid-cell-sub">Same approval checks as any new vendor. Approving doesn't change their other companies.</span>`]] : []),
            ["Friendly name", esc(app.friendly_name || "—")],
            ...(app.business_type ? [["Business type", esc(BUSINESS_TYPES[app.business_type] || app.business_type)]] : []),
            ...(app.company_phone || app.company_email ? [["Company", esc([app.company_phone, app.company_email].filter(Boolean).join(" · "))]] : []),
            ...(app.website ? [["Website", esc(app.website)]] : []),
            ["Address", esc([[app.street, app.suite].filter(Boolean).join(", "), [app.city, app.state].filter(Boolean).join(", "), app.zip].filter(Boolean).join(" ") || "—")],
            ...(app.contact_first_name ? [["Mail checks to", esc(app.mail_to_business !== false ? "The business address"
                : [app.mail_street, [app.mail_city, app.mail_state].filter(Boolean).join(", "), app.mail_zip].filter(Boolean).join(" "))]] : []),
            [app.contact_first_name ? "Account holder" : "Contact", esc([app.contact_name, app.contact_title, app.contact_email,
                app.contact_first_name ? (app.contact_phone ? `Mobile ${app.contact_phone}` : "") : app.contact_phone,
                app.contact_office_phone ? `Office ${app.contact_office_phone}` : ""].filter(Boolean).join(" · "))],
            ...(app.contact_first_name ? [["Confirmed", esc([app.attest_authorized ? "Authorized to act for the company" : "", app.attest_accurate ? "Information is accurate" : ""].filter(Boolean).join(" · ") || "—")]] : []),
            ["SSN / FID", `${esc(revealed ? app.ssn_fid : maskTaxId(app.ssn_fid))} <button type="button" class="bid-link-btn" id="vendorAppRevealBtn">${revealed ? "Hide" : "Reveal"}</button>`],
            ["W-9", app.w9_path ? `<button type="button" class="bid-link-btn" id="vendorAppW9Btn">View W-9</button>` : "Missing"],
            ...(app.coi_expires_on ? [["COI expires", esc(new Date(`${app.coi_expires_on}T00:00:00`).toLocaleDateString("en-US"))]] : []),
            ["Language", app.language === "es" ? "Spanish" : "English"],
            ["Applied", esc(new Date(app.created_at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }))],
            ["Terms of Use", app.terms_accepted_at
                ? esc(`Accepted (version ${app.terms_version || "?"}) on ${new Date(app.terms_accepted_at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}${app.terms_accepted_ip ? ` · IP ${app.terms_accepted_ip}` : ""}`)
                : "Not recorded"],
        ];
        $("vendorAppDetailList").innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("");
        $("vendorAppRevealBtn").addEventListener("click", () => { revealed = !revealed; renderDetail(); });
        const w9Btn = $("vendorAppW9Btn");
        if (w9Btn) w9Btn.addEventListener("click", () => viewW9(app));
        renderMerge(app);
    }

    async function viewW9(app) {
        window.FilePreview.open({
            name: `${app.legal_name || "Applicant"} - W-9.pdf`,
            kind: "pdf",
            getUrl: async () => {
                const { data, error } = await callAdmin({ action: "w9_url", application_id: app.id });
                if (error || !data?.url) throw new Error(error || "no link");
                return data.url;
            },
        });
    }

    async function open() {
        if (!can()) return;
        $("vendorAppsOverlay").classList.remove("hidden");
        document.body.classList.add("popup-active");
        $("vendorAppsLoading").classList.remove("hidden");
        $("vendorAppsEmpty").classList.add("hidden");
        $("vendorAppsTableWrap").classList.add("hidden");
        $("vendorAppDetail").classList.add("hidden");
        resetReview();
        const [ok] = await Promise.all([load(), loadCompanies()]);
        if (!ok) {
            $("vendorAppsLoading").textContent = "Couldn't load applications. Make sure sql/supabase-vendor-portal-setup.sql has been run, then try again.";
            return;
        }
        render();
    }

    function close() {
        if (busy) return;
        $("vendorAppsOverlay").classList.add("hidden");
        document.body.classList.remove("popup-active");
    }

    function resetReview() {
        revealed = false;
        $("vendorAppRejectBox").classList.add("hidden");
        $("vendorAppRejectReason").value = "";
        $("vendorAppRejectBtn").textContent = "Reject";
        $("vendorAppApproveBtn").classList.remove("hidden");
        $("vendorAppMergeBox").classList.remove("hidden");
        if ($("vendorAppNoPo")) $("vendorAppNoPo").checked = false;
        if ($("vendorAppNoPoRow")) $("vendorAppNoPoRow").classList.remove("hidden");
        setMessage("");
    }

    function setBusy(on) {
        busy = on;
        $("vendorAppApproveBtn").disabled = on;
        $("vendorAppRejectBtn").disabled = on;
    }

    async function approve() {
        const app = applications.find(a => a.id === selectedId);
        if (!app || busy) return;
        setBusy(true);
        setMessage("Approving…");
        const mergeId = mergeChoice.get(app.id) || "";
        const target = companies.find(c => String(c.id) === mergeId);
        const noPo = Boolean($("vendorAppNoPo") && $("vendorAppNoPo").checked);
        const { data, error } = await callAdmin({ action: "approve", application_id: app.id, can_bill_without_po: noPo, ...(mergeId ? { merge_company_id: Number(mergeId) } : {}) });
        setBusy(false);
        if (error) { setMessage(`Couldn't approve: ${error}`, "error"); return; }
        const done = target ? `${app.legal_name} merged into ${target.Name} (${vendorId(target.id)})` : `${app.legal_name} approved`;
        window.showToast?.(data.emailed ? `${done} — sign-in link sent` : `${done}, but the email didn't send`);
        if (!data.emailed) console.warn("Approval email failed:", data.email_error);
        await afterReview();
        if (typeof window.initCompaniesPage === "function" && typeof loadCompanies === "function") {
            try { await loadAllContacts(); await loadCompanies(); } catch (e) {  }
        }
    }

    async function reject() {
        const app = applications.find(a => a.id === selectedId);
        if (!app || busy) return;
        const box = $("vendorAppRejectBox");
        if (box.classList.contains("hidden")) {
            box.classList.remove("hidden");
            $("vendorAppRejectBtn").textContent = "Reject & Email Applicant";
            $("vendorAppApproveBtn").classList.add("hidden");
            $("vendorAppMergeBox").classList.add("hidden");
            if ($("vendorAppNoPoRow")) $("vendorAppNoPoRow").classList.add("hidden");
            $("vendorAppRejectReason").focus();
            return;
        }
        setBusy(true);
        setMessage("Rejecting…");
        const { data, error } = await callAdmin({ action: "reject", application_id: app.id, reason: $("vendorAppRejectReason").value.trim() });
        setBusy(false);
        if (error) { setMessage(`Couldn't reject: ${error}`, "error"); return; }
        window.showToast?.(data.emailed ? `${app.legal_name} rejected — applicant emailed` : `${app.legal_name} rejected, but the email didn't send`);
        await afterReview();
    }

    async function afterReview() {
        resetReview();
        await load();
        render();
    }

    async function start() {
        if (!window.supabaseClient) { setTimeout(start, 150); return; }
        try { await (window.supabaseInitialProfilePromise || Promise.resolve()); } catch (e) {  }
        if (window.Permissions) {
            try { await window.Permissions.initPermissions(); } catch (e) {  }
        }
        const preview = $("vendorPreviewLink");
        if (preview) {
            const ok = Boolean(window.Permissions && window.Permissions.hasPermission("vendors.view_as_vendor"));
            preview.classList.toggle("hidden", !ok);
            if (ok) $("vendorAppsDivider")?.classList.remove("hidden");
        }
        const btn = $("vendorAppsBtn");
        if (!btn || !$("vendorAppsOverlay")) return;
        const allowed = can();
        btn.classList.toggle("hidden", !allowed);
        $("vendorAppsDivider")?.classList.toggle("hidden", !allowed && !(preview && !preview.classList.contains("hidden")));
        if (!allowed) return;

        btn.addEventListener("click", open);
        $("vendorAppsCloseBtn").addEventListener("click", close);
        $("vendorAppsOverlay").addEventListener("click", e => { if (e.target === $("vendorAppsOverlay")) close(); });
        document.addEventListener("keydown", e => {
            if (e.key === "Escape" && !$("vendorAppsOverlay").classList.contains("hidden")) close();
        });
        $("vendorAppsTableBody").addEventListener("click", e => {
            const row = e.target.closest("[data-app]");
            if (!row || busy) return;
            selectedId = row.dataset.app;
            resetReview();
            render();
        });
        $("vendorAppsTableBody").addEventListener("keydown", e => {
            if (e.key === "Enter") e.target.closest("[data-app]")?.click();
        });
        $("vendorAppApproveBtn").addEventListener("click", approve);
        $("vendorAppMergeSelect").addEventListener("change", e => {
            const app = applications.find(a => a.id === selectedId);
            if (!app) return;
            mergeChoice.set(app.id, e.target.value);
            renderMerge(app);
        });
        $("vendorAppRejectBtn").addEventListener("click", reject);

        if (await load()) updateCount();

        if (new URLSearchParams(window.location.search).get("applications") === "1") {
            history.replaceState(null, "", window.location.pathname);
            open();
        }
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
