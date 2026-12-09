/* ===========================================================
   VENDOR FILE ACCESS (2026-12-08) — project Files page
   Staff choose which vendors can see a folder or a file in the Vendor
   Portal (view and download only; vendors are never emailed about it).

     folder:  Staff only (default) · All vendors on this project · Only these vendors
     file:    Same as folder (default) · Staff only · All vendors · Only these vendors

   Tables: project_folder_vendor_access, project_files.vendor_* —
   sql/supabase-vendor-file-sharing-setup.sql. Vendors get the files
   through vendor-api (shared_files / shared_file_url), which checks the
   same rules and only on unlocked projects.

   window.VendorFileAccess:
     load(projectId)                     folder rules + the project's vendors
     rule(file)                          { access, ids, from: "file"|"folder"|"default" }
     folderRule(cat, sub, subsub)        { access, ids, from }
     summary(rule)                       "Staff only" / "All vendors" / "2 vendors"
     openFolder({ category, subfolder, subSubfolder, label }) -> Promise<boolean saved>
     openFile(file, folderLabel)         -> Promise<boolean saved>
=========================================================== */
(function () {
    "use strict";
    const db = () => window.supabaseClient;
    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

    let projectId = null;
    let folders = new Map();     // "cat|sub|subsub" -> row
    let vendors = [];            // [{ id, name }]
    let ready = false;

    const key = (c, s, ss) => `${c}|${s || ""}|${ss || ""}`;

    // Who's on the project: awarded bids + vendors added by hand (not hidden)
    // + anyone with an invoice — same rule as the COI report.
    async function loadVendors(pid) {
        const { data: pk } = await db().from("bid_packages").select("id").eq("project_id", pid);
        const ids = (pk || []).map(p => p.id);
        const [inv, asg, invc] = await Promise.all([
            ids.length ? db().from("bid_invites").select("company_id").eq("status", "awarded").in("package_id", ids) : Promise.resolve({ data: [] }),
            db().from("vendor_project_assignments").select("company_id, hidden").eq("project_id", pid),
            db().from("project_invoices").select("vendor_id").eq("project_id", pid),
        ]);
        const hidden = new Set((asg.data || []).filter(a => a.hidden).map(a => Number(a.company_id)));
        const set = new Set();
        (inv.data || []).forEach(r => r.company_id != null && set.add(Number(r.company_id)));
        (asg.data || []).forEach(a => !a.hidden && set.add(Number(a.company_id)));
        (invc.data || []).forEach(r => r.vendor_id != null && set.add(Number(r.vendor_id)));
        hidden.forEach(id => set.delete(id));
        if (!set.size) return [];
        const { data: cos } = await db().from("Companies").select("id, Name, FriendlyName").in("id", [...set]);
        return (cos || []).map(c => ({ id: Number(c.id), name: c.FriendlyName || c.Name || `Vendor ${c.id}` }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    async function load(pid) {
        projectId = pid;
        ready = false;
        try {
            const [rows, list] = await Promise.all([
                db().from("project_folder_vendor_access").select("*").eq("project_id", pid),
                loadVendors(pid),
            ]);
            if (rows.error) throw rows.error;
            folders = new Map((rows.data || []).map(r => [key(r.category, r.subfolder, r.sub_subfolder), r]));
            vendors = list;
            ready = true;
        } catch (e) {
            // Setup SQL not run yet: the page works as before, no Vendor access controls.
            console.warn("Vendor file access unavailable:", e);
            folders = new Map();
            vendors = [];
        }
    }

    function folderRule(c, s, ss) {
        const row = folders.get(key(c, s, ss)) || (ss ? folders.get(key(c, s, "")) : null);
        return row ? { access: row.access, ids: (row.company_ids || []).map(Number), from: "folder" } : { access: "staff", ids: [], from: "default" };
    }
    function rule(file) {
        if (file.vendor_access && file.vendor_access !== "inherit") return { access: file.vendor_access, ids: (file.vendor_company_ids || []).map(Number), from: "file" };
        return folderRule(file.category, file.subfolder, file.sub_subfolder);
    }
    function summary(r) {
        if (r.access === "all") return "All vendors";
        if (r.access === "some") return r.ids.length === 1 ? (vendors.find(v => v.id === r.ids[0])?.name || "1 vendor") : `${r.ids.length} vendors`;
        return "Staff only";
    }

    /* ---------- the picker ---------- */
    function open({ title, sub, forFile, current, inherited }) {
        return new Promise(resolve => {
            const overlay = document.createElement("div");
            overlay.className = "popup-overlay vfa-overlay";
            const opt = (value, label, help) => `<label class="vfa-opt"><input type="radio" name="vfaAccess" value="${value}" ${current.access === value ? "checked" : ""}><span><strong>${esc(label)}</strong><small>${esc(help)}</small></span></label>`;
            overlay.innerHTML = `
                <div class="popup vfa-popup" role="dialog" aria-modal="true" aria-labelledby="vfaTitle">
                    <button type="button" class="hidden" aria-label="Close" data-vfa="cancel"></button>
                    <h2 id="vfaTitle">${esc(title)}</h2>
                    <p class="vfa-sub">${esc(sub)}</p>
                    <div class="vfa-opts">
                        ${forFile ? opt("inherit", `Same as folder (${summary(inherited)})`, "Follows the folder's setting, now and if it changes.") : ""}
                        ${opt("staff", "Staff only", "Vendors can't see it.")}
                        ${opt("all", "All vendors on this project", vendors.length ? `${vendors.length} vendor${vendors.length === 1 ? "" : "s"} today, and anyone added later.` : "No vendors on this project yet.")}
                        ${opt("some", "Only these vendors", "Pick who below.")}
                    </div>
                    <div class="vfa-vendors ${current.access === "some" ? "" : "hidden"}">
                        ${vendors.length ? vendors.map(v => `<label class="vfa-vendor"><input type="checkbox" value="${v.id}" ${current.ids.includes(v.id) ? "checked" : ""}><span>${esc(v.name)}</span></label>`).join("")
                            : `<p class="vfa-empty">No vendors are on this project yet. Award a bid or add a vendor from its page first.</p>`}
                    </div>
                    <p class="vfa-note">Vendors can view and download, never upload or delete. They aren't emailed; new files show as New in their portal. They only see files once their project paperwork is approved.</p>
                    <p class="auth-message hidden" data-vfa="msg"></p>
                    <div class="popup-buttons">
                        <button type="button" class="auth-button auth-button--secondary" data-vfa="cancel">Cancel</button>
                        <button type="button" class="auth-button" data-vfa="save">Save</button>
                    </div>
                </div>`;
            document.body.appendChild(overlay);
            document.body.classList.add("popup-active");
            const list = overlay.querySelector(".vfa-vendors");
            const msg = overlay.querySelector('[data-vfa="msg"]');
            const close = saved => {
                overlay.remove();
                if (!document.querySelector(".popup-overlay:not(.hidden)")) document.body.classList.remove("popup-active");
                resolve(saved);
            };
            overlay.addEventListener("change", e => {
                if (e.target.name === "vfaAccess") list.classList.toggle("hidden", e.target.value !== "some");
            });
            overlay.addEventListener("click", async e => {
                if (e.target === overlay || e.target.closest('[data-vfa="cancel"]')) { close(false); return; }
                const btn = e.target.closest('[data-vfa="save"]');
                if (!btn) return;
                const access = overlay.querySelector('input[name="vfaAccess"]:checked')?.value || "staff";
                const ids = access === "some" ? [...list.querySelectorAll("input:checked")].map(i => Number(i.value)) : [];
                if (access === "some" && !ids.length) { msg.textContent = "Pick at least one vendor."; msg.className = "auth-message error"; return; }
                btn.disabled = true; btn.textContent = "Saving…";
                try {
                    await open.save(access, ids);
                    close(true);
                } catch (err) {
                    console.error("Vendor access save failed:", err);
                    msg.textContent = "Couldn't save. Please try again."; msg.className = "auth-message error";
                    btn.disabled = false; btn.textContent = "Save";
                }
            });
            document.addEventListener("keydown", function onKey(e) {
                if (e.key !== "Escape" || !document.body.contains(overlay)) { if (!document.body.contains(overlay)) document.removeEventListener("keydown", onKey); return; }
                close(false);
            });
        });
    }

    function staffName() {
        let p = window.currentSupabaseProfile;
        if (!p) { try { p = JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch (e) { p = null; } }
        return (p && (p.full_name || p.username)) || null;
    }

    async function openFolder({ category, subfolder, subSubfolder, label }) {
        const k = key(category, subfolder, subSubfolder);
        const row = folders.get(k);
        const current = row ? { access: row.access, ids: (row.company_ids || []).map(Number) } : { access: "staff", ids: [] };
        open.save = async (access, ids) => {
            if (access === "staff") {
                if (row) { const { error } = await db().from("project_folder_vendor_access").delete().eq("id", row.id); if (error) throw error; }
                folders.delete(k);
                return;
            }
            const { data, error } = await db().from("project_folder_vendor_access").upsert({
                project_id: projectId, category, subfolder: subfolder || "", sub_subfolder: subSubfolder || "",
                access, company_ids: ids, label, updated_by_name: staffName(), updated_at: new Date().toISOString(),
            }, { onConflict: "project_id,category,subfolder,sub_subfolder" }).select().single();
            if (error) throw error;
            folders.set(k, data);
        };
        return open({ title: "Vendor access", sub: `Folder: ${label}. Files inside follow this unless a file has its own setting.`, forFile: false, current });
    }

    async function openFile(file, folderLabel) {
        const current = { access: file.vendor_access || "inherit", ids: (file.vendor_company_ids || []).map(Number) };
        const inherited = folderRule(file.category, file.subfolder, file.sub_subfolder);
        open.save = async (access, ids) => {
            const patch = { vendor_access: access, vendor_company_ids: ids, vendor_folder_label: folderLabel };
            if (access === "all" || access === "some") patch.vendor_shared_at = new Date().toISOString();
            const { error } = await db().from("project_files").update(patch).eq("id", file.id);
            if (error) throw error;
            Object.assign(file, patch);
        };
        return open({ title: "Vendor access", sub: file.file_name, forFile: true, current, inherited });
    }

    window.VendorFileAccess = {
        load, rule, folderRule, summary, openFolder, openFile,
        get ready() { return ready; },
    };
})();
