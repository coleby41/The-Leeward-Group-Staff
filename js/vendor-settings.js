/* ===========================================================
   IT TOOLS › VENDOR SETTINGS (Coleby, 2026-12-11)

   Settings for the Vendor Portal, saved in vendor_portal_settings
   (sql/supabase-vendor-portal-settings.sql). Needs
   vendors.manage_portal_settings; nav-access.js shows / hides the page.

   Banner message: text, colour and pages. The Vendor Portal shows it right
   under its header (js/portal.js placeBanner, via vendor-auth "banner");
   vendors see changes within about 5 minutes (each tab remembers it that
   long).
=========================================================== */
(function () {
    "use strict";

    const $ = id => document.getElementById(id);
    const db = () => window.supabaseClient;
    const esc = s => { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; };

    // Same page names as BANNER_PAGES in the Vendor Portal's js/portal.js.
    const PAGES = [
        ["signin", "Sign in"],
        ["apply", "Access request (apply)"],
        ["pending", "Waiting for approval"],
        ["home", "Home"],
        ["invites", "Bid invites"],
        ["projects", "Projects"],
        ["billing", "Billing & purchase orders"],
        ["profile", "Company profile"],
        ["help", "Help Center & FAQ"],
        ["terms", "Terms of Use"],
    ];
    const SWATCHES = [
        ["#1A5F9E", "Blue"], ["#0B2545", "Navy"], ["#17663E", "Green"],
        ["#F5C451", "Yellow"], ["#9A4508", "Orange"], ["#B42318", "Red"],
    ];

    let color = "#1A5F9E";
    let loaded = false;

    function staffName() {
        const p = window.currentSupabaseProfile || (() => { try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch { return null; } })();
        return (p && (p.full_name || p.username)) || "Staff";
    }

    // White or navy text, whichever reads on the colour (same rule as the portal).
    function textOn(hex) {
        const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
            .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#0B2545" : "#FFFFFF";
    }

    function where() { return document.querySelector('input[name="vsWhere"]:checked').value; }
    function chosenPages() { return [...document.querySelectorAll("#vsPageList input:checked")].map(i => i.value); }

    function renderSwatches() {
        $("vsSwatches").innerHTML = SWATCHES.map(([hex, name]) =>
            `<button type="button" class="vs-swatch${hex.toLowerCase() === color.toLowerCase() ? " is-on" : ""}" role="radio" aria-checked="${hex.toLowerCase() === color.toLowerCase()}" aria-label="${esc(name)}" title="${esc(name)}" data-color="${hex}" style="background:${hex}"></button>`).join("");
    }

    function renderPreview() {
        const text = $("vsText").value.trim();
        const box = $("vsPreviewBanner");
        box.style.background = color;
        box.style.color = textOn(color);
        box.textContent = text || "Your message shows here.";
        box.classList.toggle("is-empty", !text);
        $("vsCount").textContent = `${$("vsText").value.length} / 600`;
        const pages = where() === "all" ? "every page" : (chosenPages().length ? `${chosenPages().length} page${chosenPages().length === 1 ? "" : "s"}` : "no pages yet");
        $("vsPreviewHint").textContent = $("vsEnabled").checked
            ? `Vendors see this under the header on ${pages}.`
            : "The banner is off. Vendors don't see it.";
    }

    function fill(v) {
        $("vsEnabled").checked = Boolean(v.enabled);
        $("vsText").value = v.text || "";
        color = /^#[0-9a-f]{6}$/i.test(v.color || "") ? v.color : "#1A5F9E";
        $("vsColor").value = color.toLowerCase();
        const all = v.pages === "all" || !Array.isArray(v.pages);
        document.querySelector(`input[name="vsWhere"][value="${all ? "all" : "some"}"]`).checked = true;
        const picked = new Set(all ? [] : v.pages);
        $("vsPageList").innerHTML = PAGES.map(([key, label]) =>
            `<label class="vs-check"><input type="checkbox" value="${key}"${picked.has(key) ? " checked" : ""}> ${esc(label)}</label>`).join("");
        $("vsPageList").classList.toggle("hidden", all);
        renderSwatches();
        renderPreview();
    }

    function setMeta(row) {
        $("vsMeta").textContent = row && row.updated_by_name
            ? `Last changed by ${row.updated_by_name} · ${new Date(row.updated_at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}`
            : "";
    }

    async function load() {
        const { data, error } = await db().from("vendor_portal_settings").select("value, updated_at, updated_by_name").eq("key", "banner").maybeSingle();
        if (error) {
            $("vsMessage").textContent = /vendor_portal_settings/.test(error.message || "")
                ? "Run sql/supabase-vendor-portal-settings.sql in Supabase first."
                : "Couldn't load the banner settings.";
            $("vsMessage").className = "auth-message error";
            fill({});
            return;
        }
        fill((data && data.value) || {});
        setMeta(data);
        loaded = true;
    }

    async function save(e) {
        e.preventDefault();
        const msg = $("vsMessage");
        const text = $("vsText").value.trim();
        const enabled = $("vsEnabled").checked;
        const pages = where() === "all" ? "all" : chosenPages();
        if (enabled && !text) { msg.textContent = "Write a message, or turn the banner off."; msg.className = "auth-message error"; $("vsText").focus(); return; }
        if (enabled && pages !== "all" && !pages.length) { msg.textContent = "Pick at least one page, or choose Every page."; msg.className = "auth-message error"; return; }
        const btn = $("vsSave");
        btn.disabled = true; btn.textContent = "Saving…";
        msg.textContent = ""; msg.className = "auth-message";
        try {
            const row = { key: "banner", value: { enabled, text, color, pages }, updated_at: new Date().toISOString(), updated_by_name: staffName() };
            const { error } = await db().from("vendor_portal_settings").upsert(row, { onConflict: "key" });
            if (error) throw error;
            setMeta(row);
            msg.textContent = enabled ? "Saved. Vendors will see it within a few minutes." : "Saved. The banner is off.";
            msg.className = "auth-message success";
            window.showToast?.("Vendor banner saved.");
        } catch (err) {
            console.error("Vendor banner save failed:", err);
            msg.textContent = "Couldn't save the banner. Check that you have the Vendor Settings permission.";
            msg.className = "auth-message error";
        } finally {
            btn.disabled = false; btn.textContent = "Save banner";
        }
    }

    function wire() {
        $("vsText").addEventListener("input", renderPreview);
        $("vsEnabled").addEventListener("change", renderPreview);
        $("vsSwatches").addEventListener("click", e => {
            const b = e.target.closest("[data-color]");
            if (!b) return;
            color = b.dataset.color;
            $("vsColor").value = color.toLowerCase();
            renderSwatches(); renderPreview();
        });
        $("vsColor").addEventListener("input", () => { color = $("vsColor").value.toUpperCase(); renderSwatches(); renderPreview(); });
        document.querySelectorAll('input[name="vsWhere"]').forEach(r => r.addEventListener("change", () => {
            $("vsPageList").classList.toggle("hidden", where() === "all");
            renderPreview();
        }));
        $("vsPageList").addEventListener("change", renderPreview);
        $("vsBannerForm").addEventListener("submit", save);
    }

    window.addEventListener("DOMContentLoaded", async () => {
        wire();
        fill({});
        const P = window.Permissions;
        if (P && typeof P.initPermissions === "function") { try { await P.initPermissions(); } catch { /* nav-access.js gates the page */ } }
        if (P && typeof P.hasPermission === "function" && !P.hasPermission("vendors.manage_portal_settings")) return;
        // The Supabase client is created by supabase-auth.js; wait for it briefly.
        for (let i = 0; i < 25 && !db(); i++) await new Promise(r => setTimeout(r, 200));
        if (db() && !loaded) load();
    });
})();
