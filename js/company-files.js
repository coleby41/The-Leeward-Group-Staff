/* ===========================================================
   COMPANY FILES (2026-12-01) — pages/company-files.html
   Company-wide files, laid out like a project's Files page.

   Folders are fixed here. Files come from public.company_files
   (sql/supabase-company-files-setup.sql), stored in the private
   "company-files" bucket.

   Nobody adds files here by hand: saved all-vendors COI reports land in
   01 Company Insurance › COI Vendor Mass Report (js/coi-report.js).
   Workgroup permissions: company_files.view (open the page, view,
   download) and company_files.delete.
=========================================================== */
(function () {
    "use strict";

    const COMPANY_FILE_FOLDERS = [
        {
            key: "company_insurance", number: "01", label: "Company Insurance",
            subfolders: [
                { key: "coi_vendor_mass_report", label: "COI Vendor Mass Report",
                  note: "Saved all-vendors COI coverage reports (Vendors › Generate a report › COI coverage › Save)." },
            ],
        },
    ];
    window.COMPANY_FILE_FOLDERS = COMPANY_FILE_FOLDERS;

    const $ = id => document.getElementById(id);
    const db = () => window.supabaseClient;
    function esc(str) { const d = document.createElement("div"); d.textContent = str ?? ""; return d.innerHTML; }
    const can = key => (window.Permissions ? window.Permissions.hasPermission(key) : true);

    let files = [];
    let expanded = COMPANY_FILE_FOLDERS[0].key;
    let selected = { folder: COMPANY_FILE_FOLDERS[0].key, subfolder: COMPANY_FILE_FOLDERS[0].subfolders[0].key };
    let pendingDelete = null;
    let currentView = "list";      // "list" | "folders", same as Project Files
    let browseCategory = null;     // Folders view: the category whose tiles are showing
    const VIEW_KEY = "companyFilesView";
    try { if (localStorage.getItem(VIEW_KEY) === "folders") currentView = "folders"; } catch (e) { /* ignore */ }

    function message(text, type) {
        const el = $("cfMessage");
        if (!el) return;
        el.textContent = text || "";
        el.className = `workbook-page-message${type ? ` workbook-page-message--${type}` : ""}`;
        el.style.display = text ? "" : "none";
    }
    function inFolder(folder, subfolder) {
        return files.filter(f => f.folder === folder && (subfolder === undefined || (f.subfolder || null) === subfolder));
    }
    function fmtDate(iso) {
        try { return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }); }
        catch (e) { return iso || ""; }
    }
    function kindOf(name) {
        const ext = (String(name).split(".").pop() || "").toLowerCase();
        return ext === "pdf" ? { type: "pdf", kind: "PDF document" } : { type: "generic", kind: ext ? `${ext.toUpperCase()} file` : "File" };
    }

    function renderTree() {
        $("cfTree").innerHTML = COMPANY_FILE_FOLDERS.map(cat => {
            const open = expanded === cat.key;
            const subs = cat.subfolders.map(sub => {
                const n = inFolder(cat.key, sub.key).length;
                const sel = selected.folder === cat.key && selected.subfolder === sub.key;
                return `<button type="button" class="all-files-subfolder-btn${sel ? " is-selected" : ""}" data-folder="${esc(cat.key)}" data-subfolder="${esc(sub.key)}">
                    <span class="all-files-subfolder-label">${esc(sub.label)}</span>
                    <span class="all-files-folder-count${n ? "" : " all-files-folder-count--zero"}">${n}</span>
                </button>`;
            }).join("");
            const total = inFolder(cat.key).length;
            return `<div class="all-files-category${open ? " is-expanded" : ""}">
                <button type="button" class="all-files-category-btn" data-cat="${esc(cat.key)}">
                    <span class="all-files-category-caret">${open ? "⌄" : "›"}</span>
                    <span class="all-files-category-label">${esc(cat.number)} — ${esc(cat.label)}</span>
                    <span class="all-files-folder-count${total ? "" : " all-files-folder-count--zero"}">${total}</span>
                </button>
                <div class="all-files-subfolder-list">${subs}</div>
            </div>`;
        }).join("");
    }

    function renderList() {
        const cat = COMPANY_FILE_FOLDERS.find(c => c.key === selected.folder);
        const sub = cat && cat.subfolders.find(s => s.key === selected.subfolder);
        $("cfFolderTitle").textContent = sub ? `${cat.label} / ${sub.label}` : "Select a folder";
        $("cfHint").style.display = sub ? "none" : "";
        $("cfFolderNote").style.display = sub && sub.note ? "" : "none";
        $("cfFolderNote").textContent = sub && sub.note ? sub.note : "";
        if (!sub) { $("cfList").innerHTML = ""; $("cfEmpty").style.display = "none"; return; }
        const list = inFolder(cat.key, sub.key).slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
        $("cfEmpty").style.display = list.length ? "none" : "";
        const cols = "grid-template-columns: minmax(200px, 2.6fr) minmax(90px, 1fr) minmax(100px, 1fr) minmax(140px, 1.2fr) 44px";
        const canDelete = can("company_files.delete");
        $("cfList").innerHTML = list.length ? `<div class="all-files-list">
            <div class="all-files-list-header" style="${cols}">
                <span class="all-files-list-header-cell">Name</span><span class="all-files-list-header-cell">Kind</span>
                <span class="all-files-list-header-cell">Added By</span><span class="all-files-list-header-cell">Uploaded</span><span></span>
            </div>
            ${list.map(f => {
                const meta = kindOf(f.file_name);
                return `<div class="all-files-file-row" data-file-id="${esc(f.id)}" style="${cols}">
                    <div class="all-files-file-name-cell">
                        <span class="file-type-icon file-type-icon--${meta.type}"></span>
                        <div class="all-files-file-name-text"><div class="all-files-file-name-main">${esc(f.file_name)}</div></div>
                    </div>
                    <div class="all-files-file-kind-cell">${esc(meta.kind)}</div>
                    <div class="all-files-file-added-by-cell">${esc(f.uploaded_by_name || "Staff")}</div>
                    <div class="all-files-file-date-cell">${esc(fmtDate(f.created_at))}</div>
                    <div class="all-files-file-actions-cell">
                        <button type="button" class="all-files-file-menu-btn" data-act="menu" aria-label="File actions" aria-haspopup="true" aria-expanded="false"><span class="all-files-file-menu-icon"></span></button>
                        <div class="all-files-file-menu-dropdown">
                            <button type="button" class="all-files-file-menu-item" data-act="preview">Preview</button>
                            <button type="button" class="all-files-file-menu-item" data-act="download">Download</button>
                            ${canDelete ? `<div class="all-files-file-menu-divider"></div><button type="button" class="all-files-file-menu-item all-files-file-menu-item--danger" data-act="delete">Delete</button>` : ""}
                        </div>
                    </div>
                </div>`;
            }).join("")}
        </div>` : "";
    }

    /* ---------- Folders view (blue folder tiles) ---------- */

    function tile(key, label, count) {
        return `<button type="button" class="all-files-folder-tile" data-tile="${esc(key)}">
            <span class="all-files-folder-icon"></span>
            <span class="all-files-folder-tile-label">${esc(label)}</span>
            <span class="all-files-folder-count${count ? "" : " all-files-folder-count--zero"}">${count}</span>
        </button>`;
    }
    function renderFolderView() {
        const cat = browseCategory ? COMPANY_FILE_FOLDERS.find(c => c.key === browseCategory) : null;
        const sub = cat && selected.folder === cat.key ? cat.subfolders.find(x => x.key === selected.subfolder) : null;
        const crumbs = [cat ? `<button type="button" class="all-files-folder-breadcrumb-link" data-crumb="root">All Files</button>` : `<span class="all-files-folder-breadcrumb-current">All Files</span>`];
        if (cat) {
            crumbs.push(`<span class="all-files-folder-breadcrumb-sep">/</span>`);
            crumbs.push(sub ? `<button type="button" class="all-files-folder-breadcrumb-link" data-crumb="category">${esc(cat.label)}</button>` : `<span class="all-files-folder-breadcrumb-current">${esc(cat.label)}</span>`);
        }
        if (sub) crumbs.push(`<span class="all-files-folder-breadcrumb-sep">/</span><span class="all-files-folder-breadcrumb-current">${esc(sub.label)}</span>`);
        $("cfBreadcrumb").innerHTML = crumbs.join("");
        $("cfFolderGrid").innerHTML = sub ? ""
            : cat ? cat.subfolders.map(x => tile(`${cat.key}::${x.key}`, x.label, inFolder(cat.key, x.key).length)).join("")
            : COMPANY_FILE_FOLDERS.map(c => tile(c.key, `${c.number} — ${c.label}`, inFolder(c.key).length)).join("");
    }

    // One file panel, placed in whichever view is showing.
    function placePanel() {
        const panel = $("cfMain");
        if (currentView === "list") {
            $("cfListSlot").appendChild(panel);
            panel.style.display = "";
        } else {
            const inSub = Boolean(browseCategory && selected.folder === browseCategory && selected.subfolder);
            $("cfFolderSlot").appendChild(panel);
            panel.style.display = inSub ? "" : "none";
            $("cfFolderGrid").style.display = inSub ? "none" : "grid";
        }
    }

    function switchView(view) {
        currentView = view;
        try { localStorage.setItem(VIEW_KEY, view); } catch (e) { /* ignore */ }
        document.querySelectorAll("#cfViewToggle .all-files-view-toggle-btn").forEach(b => b.classList.toggle("is-active", b.dataset.view === view));
        $("cfListView").style.display = view === "list" ? "flex" : "none";
        $("cfFolderView").style.display = view === "folders" ? "block" : "none";
        if (view === "folders") { browseCategory = null; selected = { folder: null, subfolder: null }; }
        else if (!selected.subfolder) selected = { folder: COMPANY_FILE_FOLDERS[0].key, subfolder: COMPANY_FILE_FOLDERS[0].subfolders[0].key };
        render();
    }

    function render() {
        $("cfTotal").textContent = `Total files: ${files.length.toLocaleString()}`;
        renderTree(); renderList(); renderFolderView(); placePanel();
    }

    async function signedUrl(f) {
        const { data, error } = await db().storage.from(f.bucket || "company-files").createSignedUrl(f.storage_path, 600);
        if (error || !data) { message(`Couldn't open the file: ${error ? error.message : "no link"}`, "error"); return null; }
        return data.signedUrl;
    }
    async function preview(f) {
        const url = await signedUrl(f);
        if (!url) return;
        if (window.FilePreview) window.FilePreview.open({ url, name: f.file_name });
        else window.open(url, "_blank", "noopener");
    }
    async function download(f) {
        const url = await signedUrl(f);
        if (!url) return;
        if (window.FilePreview) window.FilePreview.download(url, f.file_name);
        else window.location.href = url;
    }
    function askDelete(f) {
        pendingDelete = f;
        $("cfDeleteText").textContent = `"${f.file_name}" will be deleted for everyone. This can't be undone.`;
        $("cfDeleteMsg").textContent = "";
        $("cfDeleteOverlay").classList.remove("hidden");
        document.body.classList.add("popup-active");
    }
    function closeDelete() {
        pendingDelete = null;
        $("cfDeleteOverlay").classList.add("hidden");
        document.body.classList.remove("popup-active");
    }
    async function confirmDelete() {
        const f = pendingDelete;
        if (!f) return;
        const btn = $("cfDeleteConfirm");
        btn.disabled = true;
        const { error } = await db().from("company_files").delete().eq("id", f.id);
        if (error) { btn.disabled = false; $("cfDeleteMsg").textContent = error.message; $("cfDeleteMsg").className = "auth-message error"; return; }
        await db().storage.from(f.bucket || "company-files").remove([f.storage_path]).catch(() => {});
        btn.disabled = false;
        files = files.filter(x => x.id !== f.id);
        closeDelete();
        render();
        message(`Deleted ${f.file_name}.`, "success");
    }

    function closeMenus() {
        document.querySelectorAll("#cfList .all-files-file-menu-dropdown.is-open").forEach(d => d.classList.remove("is-open"));
        document.querySelectorAll('#cfList [data-act="menu"]').forEach(b => b.setAttribute("aria-expanded", "false"));
    }

    function wire() {
        $("cfViewToggle").addEventListener("click", e => {
            const b = e.target.closest("[data-view]");
            if (b && b.dataset.view !== currentView) switchView(b.dataset.view);
        });
        $("cfFolderGrid").addEventListener("click", e => {
            const t = e.target.closest("[data-tile]");
            if (!t) return;
            const [cat, sub] = t.dataset.tile.split("::");
            if (sub) selected = { folder: cat, subfolder: sub };
            else { browseCategory = cat; selected = { folder: null, subfolder: null }; }
            render();
        });
        $("cfBreadcrumb").addEventListener("click", e => {
            const c = e.target.closest("[data-crumb]");
            if (!c) return;
            if (c.dataset.crumb === "root") browseCategory = null;
            selected = { folder: null, subfolder: null };
            render();
        });
        $("cfTree").addEventListener("click", e => {
            const c = e.target.closest("[data-cat]");
            if (c) { expanded = expanded === c.dataset.cat ? null : c.dataset.cat; renderTree(); return; }
            const s = e.target.closest("[data-subfolder]");
            if (s) { selected = { folder: s.dataset.folder, subfolder: s.dataset.subfolder }; render(); }
        });
        $("cfList").addEventListener("click", e => {
            const row = e.target.closest(".all-files-file-row");
            const b = e.target.closest("[data-act]");
            if (!row || !b) return;
            const f = files.find(x => String(x.id) === row.dataset.fileId);
            if (!f) return;
            e.stopPropagation();
            if (b.dataset.act === "menu") {
                const dd = row.querySelector(".all-files-file-menu-dropdown");
                const open = !dd.classList.contains("is-open");
                closeMenus();
                dd.classList.toggle("is-open", open);
                b.setAttribute("aria-expanded", String(open));
                return;
            }
            closeMenus();
            if (b.dataset.act === "preview") preview(f);
            if (b.dataset.act === "download") download(f);
            if (b.dataset.act === "delete") askDelete(f);
        });
        $("cfList").addEventListener("dblclick", e => {
            const row = e.target.closest(".all-files-file-row");
            const f = row && files.find(x => String(x.id) === row.dataset.fileId);
            if (f) preview(f);
        });
        document.addEventListener("click", closeMenus);
        $("cfDeleteCancel").addEventListener("click", closeDelete);
        $("cfDeleteConfirm").addEventListener("click", confirmDelete);
        $("cfDeleteOverlay").addEventListener("click", e => { if (e.target.id === "cfDeleteOverlay") closeDelete(); });
        document.addEventListener("keydown", e => { if (e.key === "Escape") { closeMenus(); if (pendingDelete) closeDelete(); } });
    }

    async function start() {
        if (!db()) { setTimeout(start, 100); return; }
        try { if (window.Permissions) await window.Permissions.initPermissions(); } catch (e) { /* fails open; the database still checks */ }
        $("cfLoading").style.display = "none";
        if (!can("company_files.view")) { $("cfNoAccess").style.display = ""; return; }
        const { data, error } = await db().from("company_files").select("*").order("created_at", { ascending: false });
        if (error) {
            message(/company_files/.test(error.message || "") ? "Run sql/supabase-company-files-setup.sql in Supabase first." : `Couldn't load files: ${error.message}`, "error");
        }
        files = data || [];
        $("cfBody").style.display = "";
        wire();
        switchView(currentView);
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
