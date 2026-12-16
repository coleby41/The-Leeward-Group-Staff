(function () {
    "use strict";

    const PROJECT_FILES_TABLE = "project_files";
    const FORM_TEMPLATES_TABLE = "form_templates";
    const PROJECT_DOCS_BUCKET = "project-documents";
    const FORM_SUBMISSIONS_BUCKET = "form-submissions";

    let currentProject = null;

    const COI_TPL_FOLDER = { category: "contracts_procurement", subfolder: "vendors" };
    let coiTpl = null;
    let coiTplView = false;
    let coiTplManage = false;
    let coiTplCard = null;
    let myProjectRole = null;
    let allFiles = [];
    let projectForms = [];
    let selectedCategory = null;
    let selectedSubfolder = null;
    let selectedSubSubfolder = null;
    let expandedCategory = null;
    let expandedSubfolder = null;
    let currentView = "list";
    let folderBrowseCategory = null;
    let pendingDeleteFile = null;
    let pendingRenameFile = null;
    let pendingPreviewFile = null;
    let filesCurrentPage = 1;
    let filesPageSize = 10;

    const PF_COLUMNS_STORAGE_KEY = "projectFilesColumnLayoutV1";
    const PF_COLUMN_DEFS = {
        name:     { label: "Name",      minWidth: 200, defaultWidth: 260 },
        kind:     { label: "Kind",      minWidth: 80,  defaultWidth: 170 },
        addedBy:  { label: "Added By",  minWidth: 80,  defaultWidth: 150 },
        uploaded: { label: "Uploaded",  minWidth: 80,  defaultWidth: 170 },
    };
    const PF_DEFAULT_COLUMN_ORDER = ["name", "kind", "addedBy", "uploaded"];

    function loadColumnLayout() {
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem(PF_COLUMNS_STORAGE_KEY) || "null"); } catch { saved = null; }

        const widths = {};
        Object.keys(PF_COLUMN_DEFS).forEach(key => {
            const savedWidth = saved?.widths?.[key];
            widths[key] = (typeof savedWidth === "number" && savedWidth >= PF_COLUMN_DEFS[key].minWidth)
                ? savedWidth
                : PF_COLUMN_DEFS[key].defaultWidth;
        });

        let order = Array.isArray(saved?.order) ? saved.order.filter(k => PF_COLUMN_DEFS[k]) : [];
        PF_DEFAULT_COLUMN_ORDER.forEach(k => { if (!order.includes(k)) order.push(k); });

        return { order, widths };
    }

    let columnLayout = loadColumnLayout();

    function saveColumnLayout() {
        try { localStorage.setItem(PF_COLUMNS_STORAGE_KEY, JSON.stringify(columnLayout)); } catch {  }
    }

    function columnGridTemplate() {
        return columnLayout.order.map(key =>
            key === "name" ? `minmax(${columnLayout.widths.name}px, 1fr)` : `${columnLayout.widths[key]}px`
        ).join(" ") + " 40px";
    }

    function applyColumnLayout() {
        const isNarrow = window.matchMedia("(max-width: 860px)").matches;
        const template = isNarrow ? "" : columnGridTemplate();
        const header = document.querySelector(".all-files-list-header");
        if (header) header.style.gridTemplateColumns = template;
        document.querySelectorAll(".all-files-file-row").forEach(row => { row.style.gridTemplateColumns = template; });
    }

    window.addEventListener("resize", () => {
        if (document.querySelector(".all-files-list-header")) applyColumnLayout();
    });

    function wireColumnHeaderInteractions(listEl) {
        const header = listEl.querySelector(".all-files-list-header");
        if (!header) return;

        let dragKey = null;
        header.querySelectorAll(".all-files-list-header-cell").forEach(cell => {
            cell.addEventListener("dragstart", (event) => {
                dragKey = cell.dataset.col;
                if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
                cell.classList.add("is-dragging");
            });
            cell.addEventListener("dragend", () => {
                cell.classList.remove("is-dragging");
                dragKey = null;
            });
            cell.addEventListener("dragover", (event) => {
                if (!dragKey || dragKey === cell.dataset.col) return;
                event.preventDefault();
                if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
            });
            cell.addEventListener("drop", (event) => {
                event.preventDefault();
                const targetKey = cell.dataset.col;
                if (!dragKey || dragKey === targetKey) return;

                const order = columnLayout.order.slice();
                const fromIndex = order.indexOf(dragKey);
                const toIndex = order.indexOf(targetKey);
                if (fromIndex === -1 || toIndex === -1) return;
                order.splice(fromIndex, 1);
                order.splice(toIndex, 0, dragKey);
                columnLayout.order = order;
                saveColumnLayout();
                renderMainPanel();
            });
        });

        header.querySelectorAll(".pf-col-resize-handle").forEach(handle => {
            handle.addEventListener("dragstart", (event) => event.preventDefault());

            handle.addEventListener("mousedown", (event) => {
                event.preventDefault();
                event.stopPropagation();
                const key = handle.dataset.resizeCol;
                const startX = event.clientX;
                const startWidth = columnLayout.widths[key];
                const minWidth = PF_COLUMN_DEFS[key].minWidth;

                function onMove(moveEvent) {
                    const delta = moveEvent.clientX - startX;
                    columnLayout.widths[key] = Math.max(minWidth, Math.round(startWidth + delta));
                    applyColumnLayout();
                }
                function onUp() {
                    document.removeEventListener("mousemove", onMove);
                    document.removeEventListener("mouseup", onUp);
                    saveColumnLayout();
                }
                document.addEventListener("mousemove", onMove);
                document.addEventListener("mouseup", onUp);
            });
        });
    }

    function escapeHtmlFiles(str) {
        const d = document.createElement("div");
        d.textContent = str ?? "";
        return d.innerHTML;
    }

    function getFilesStaffProfile() {
        return window.currentSupabaseProfile
            || (() => { try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch { return null; } })();
    }

    function getFilesStaffName() {
        const profile = getFilesStaffProfile();
        return (profile && (profile.full_name || profile.username)) || "Staff";
    }

    function getFilesStaffId() {
        const profile = getFilesStaffProfile();
        return profile?.id || profile?.uid || null;
    }

    function setFilesPageMessage(text, type) {
        const el = document.getElementById("filesPageMessage");
        if (!el) return;
        if (!text) { el.style.display = "none"; return; }
        el.textContent = text;
        el.className = `workbook-page-message ${type || ""}`.trim();
        el.style.display = "block";
        if (type === "success") setTimeout(() => { el.style.display = "none"; }, 4000);
    }

    function formatFileDate(isoString) {
        try {
            return new Date(isoString).toLocaleString(undefined, {
                month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit"
            });
        } catch {
            return isoString;
        }
    }

    function canManageFiles() {
        return myProjectRole === "project_admin" || myProjectRole === "project_manager";
    }

    function canDeleteFile(file) {
        return canManageFiles() || String(file.uploaded_by) === String(getFilesStaffId());
    }

    const VFA = () => (window.VendorFileAccess && window.VendorFileAccess.ready ? window.VendorFileAccess : null);
    function canShareWithVendors() { return Boolean(VFA()) && (canManageFiles() || coiTplManage); }
    function folderLabelFor(categoryKey, subfolderKey, subSubfolderKey) {
        const c = window.ProjectFields.findFileCategory(categoryKey);
        const sf = subfolderKey ? window.ProjectFields.findFileSubfolder(categoryKey, subfolderKey) : null;
        const ss = subSubfolderKey ? window.ProjectFields.findFileSubSubfolder(categoryKey, subfolderKey, subSubfolderKey) : null;
        return [c?.label, sf?.label, ss?.label].filter(Boolean).join(" / ");
    }
    function mountFolderVendorAccess(actionsEl) {
        const vfa = VFA();
        if (!vfa || !selectedCategory || !selectedSubfolder) return;
        const r = vfa.folderRule(selectedCategory, selectedSubfolder, selectedSubSubfolder);
        const shared = r.access !== "staff";
        const text = `Vendor access: ${vfa.summary(r)}`;
        const el = document.createElement(canShareWithVendors() ? "button" : "span");
        el.className = `workbook-btn pf-vendor-access ${shared ? "is-shared" : ""}`;
        if (el.tagName === "BUTTON") el.type = "button";
        el.textContent = text;
        el.title = "Which vendors can see this folder in the Vendor Portal";
        if (el.tagName === "BUTTON") el.addEventListener("click", async () => {
            const saved = await vfa.openFolder({ category: selectedCategory, subfolder: selectedSubfolder, subSubfolder: selectedSubSubfolder, label: folderLabelFor(selectedCategory, selectedSubfolder, selectedSubSubfolder) });
            if (saved) { renderMainPanel(); showToastSafe("Vendor access saved", "success"); }
        });
        actionsEl.appendChild(el);
    }

    const getFileTypeMeta = window.ProjectFields.getFileTypeMeta;

    function splitFileNameExt(fileName) {
        const name = String(fileName || "");
        const idx = name.lastIndexOf(".");
        if (idx <= 0) return { base: name, ext: "" };
        return { base: name.slice(0, idx), ext: name.slice(idx) };
    }

    const PREVIEWABLE_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "heic", "heif"]);

    function getPreviewKind(fileName) {
        const ext = splitFileNameExt(fileName).ext.replace(/^\./, "").toLowerCase();
        if (PREVIEWABLE_IMAGE_EXTENSIONS.has(ext)) return "image";
        if (ext === "pdf") return "pdf";
        return "none";
    }

    function previewKindFor(file) {
        return file.source === "form_submission" ? "pdf" : getPreviewKind(file.file_name);
    }

    function downloadNameFor(file) {
        if (file.source === "form_submission" && !/\.pdf$/i.test(file.file_name || "")) {
            return `${file.file_name}.pdf`;
        }
        return file.file_name;
    }

    async function loadMyProjectRole(projectId) {
        const { data, error } = await window.supabaseClient.rpc("project_role", { p_project_id: projectId });
        if (error) { console.error("Failed to resolve project role:", error); myProjectRole = null; return; }
        myProjectRole = data;
    }

    async function loadFiles(projectId) {
        const { data, error } = await window.supabaseClient
            .from(PROJECT_FILES_TABLE)
            .select("*, form_submissions(form_title)")
            .eq("project_id", projectId)
            .order("created_at", { ascending: false });

        if (error) {
            console.error("Failed to load project files:", error);
            setFilesPageMessage("Couldn't load this project's files. Please try again.", "error");
            allFiles = [];
            return;
        }

        allFiles = data || [];
    }

    async function loadProjectForms() {
        const { data, error } = await window.supabaseClient
            .from(FORM_TEMPLATES_TABLE)
            .select("id, title, default_category, default_subfolder")
            .not("default_category", "is", null)
            .not("default_subfolder", "is", null);

        if (error) {
            console.error("Failed to load project-mapped form templates:", error);
            projectForms = [];
            return;
        }

        projectForms = data || [];
    }

    function filesInFolder(categoryKey, subfolderKey, subSubfolderKey) {
        const wantSubSub = subSubfolderKey || null;
        return allFiles.filter(f => f.category === categoryKey && f.subfolder === subfolderKey && (f.sub_subfolder || null) === wantSubSub);
    }

    function filesInCategory(categoryKey) {
        return allFiles.filter(f => f.category === categoryKey);
    }

    function folderAcceptsFiles(categoryKey, subfolderKey, subSubfolderKey) {
        if (!categoryKey || !subfolderKey) return false;
        if (subSubfolderKey) return true;
        const subfolder = window.ProjectFields.findFileSubfolder(categoryKey, subfolderKey);
        return !(subfolder?.subfolders?.length);
    }

    function filesInSubfolderTree(categoryKey, subfolderKey) {
        const subfolder = window.ProjectFields.findFileSubfolder(categoryKey, subfolderKey);
        const direct = filesInFolder(categoryKey, subfolderKey).length;
        const children = subfolder?.subfolders || [];
        if (!children.length) return direct;
        return direct + children.reduce((sum, child) => sum + filesInFolder(categoryKey, subfolderKey, child.key).length, 0);
    }

    function renderTree() {
        const treeEl = document.getElementById("filesTree");
        if (!treeEl) return;

        const categories = (window.ProjectFields && window.ProjectFields.PROJECT_FILE_CATEGORIES) || [];

        treeEl.innerHTML = categories.map(category => {
            const isExpanded = expandedCategory === category.key;
            const categoryCount = filesInCategory(category.key).length;

            const subfoldersHtml = category.subfolders.map(subfolder => {
                const children = subfolder.subfolders || [];
                const hasChildren = children.length > 0;
                const groupKey = `${category.key}::${subfolder.key}`;
                const isSubExpanded = hasChildren && expandedSubfolder === groupKey;

                const isSelected = !hasChildren && selectedCategory === category.key && selectedSubfolder === subfolder.key && !selectedSubSubfolder;
                const count = hasChildren ? filesInSubfolderTree(category.key, subfolder.key) : filesInFolder(category.key, subfolder.key).length;

                const childrenHtml = hasChildren ? `
                    <div class="all-files-subsubfolder-list${isSubExpanded ? "" : " is-collapsed"}">
                        ${children.map(child => {
                            const childSelected = selectedCategory === category.key && selectedSubfolder === subfolder.key && selectedSubSubfolder === child.key;
                            const childCount = filesInFolder(category.key, subfolder.key, child.key).length;
                            return `
                                <button type="button" class="all-files-subfolder-btn all-files-subsubfolder-btn${childSelected ? " is-selected" : ""}"
                                        data-category="${escapeHtmlFiles(category.key)}" data-subfolder="${escapeHtmlFiles(subfolder.key)}" data-subsubfolder="${escapeHtmlFiles(child.key)}">
                                    <span class="all-files-subfolder-label">${escapeHtmlFiles(child.label)}</span>
                                    <span class="all-files-folder-count${childCount ? "" : " all-files-folder-count--zero"}">${childCount}</span>
                                </button>
                            `;
                        }).join("")}
                    </div>
                ` : "";

                const groupClass = hasChildren ? ` all-files-subfolder-btn--group${isSubExpanded ? " is-expanded" : ""}` : "";
                return `
                    <button type="button" class="all-files-subfolder-btn${isSelected ? " is-selected" : ""}${groupClass}"
                            data-category="${escapeHtmlFiles(category.key)}" data-subfolder="${escapeHtmlFiles(subfolder.key)}"${hasChildren ? ' data-has-children="1"' : ""}>
                        ${hasChildren ? `<span class="all-files-subfolder-caret">${isSubExpanded ? "⌄" : "›"}</span>` : ""}
                        <span class="all-files-subfolder-label">${escapeHtmlFiles(subfolder.label)}</span>
                        <span class="all-files-folder-count${count ? "" : " all-files-folder-count--zero"}">${count}</span>
                    </button>
                    ${childrenHtml}
                `;
            }).join("");

            return `
                <div class="all-files-category${isExpanded ? " is-expanded" : ""}">
                    <button type="button" class="all-files-category-btn" data-category="${escapeHtmlFiles(category.key)}">
                        <span class="all-files-category-caret">${isExpanded ? "⌄" : "›"}</span>
                        <span class="all-files-category-label">${escapeHtmlFiles(category.number)} — ${escapeHtmlFiles(category.label)}</span>
                        <span class="all-files-folder-count${categoryCount ? "" : " all-files-folder-count--zero"}">${categoryCount}</span>
                    </button>
                    <div class="all-files-subfolder-list">${subfoldersHtml}</div>
                </div>
            `;
        }).join("");

        treeEl.querySelectorAll(".all-files-category-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                const key = btn.dataset.category;
                expandedCategory = expandedCategory === key ? null : key;
                renderTree();
            });
        });

        treeEl.querySelectorAll(".all-files-subfolder-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                if (btn.dataset.hasChildren) {
                    const key = `${btn.dataset.category}::${btn.dataset.subfolder}`;
                    expandedSubfolder = expandedSubfolder === key ? null : key;
                    renderTree();
                    return;
                }
                selectFolder(btn.dataset.category, btn.dataset.subfolder, btn.dataset.subsubfolder);
            });
        });
    }

    function selectFolder(categoryKey, subfolderKey, subSubfolderKey) {
        selectedCategory = categoryKey;
        selectedSubfolder = subfolderKey;
        selectedSubSubfolder = subSubfolderKey || null;
        expandedCategory = categoryKey;
        folderBrowseCategory = categoryKey;
        const subfolder = window.ProjectFields.findFileSubfolder(categoryKey, subfolderKey);
        if (subfolder?.subfolders?.length) {
            expandedSubfolder = `${categoryKey}::${subfolderKey}`;
        }
        filesCurrentPage = 1;
        render();
    }

    function renderMainPanel() {
        const titleEl = document.getElementById("filesCurrentFolderTitle");
        const actionsEl = document.getElementById("filesFolderActions");
        const hintEl = document.getElementById("filesNoFolderHint");
        const emptyEl = document.getElementById("filesFolderEmpty");
        const listEl = document.getElementById("filesFolderList");
        const childGridEl = document.getElementById("filesPanelChildGrid");
        if (!titleEl || !actionsEl || !listEl) return;

        const tplSlot = document.getElementById("filesCoiTemplateSlot");
        const inVendors = coiTplView && selectedCategory === COI_TPL_FOLDER.category && selectedSubfolder === COI_TPL_FOLDER.subfolder && !selectedSubSubfolder;
        if (tplSlot) {
            if (inVendors && !coiTplCard && currentProject) coiTplCard = window.CoiTemplate.mount(tplSlot, { project: currentProject, canManage: coiTplManage });
            tplSlot.style.display = inVendors ? "" : "none";
        }

        if (!selectedCategory || !selectedSubfolder) {
            titleEl.textContent = "Select a folder";
            actionsEl.innerHTML = "";
            if (hintEl) hintEl.style.display = "block";
            if (emptyEl) emptyEl.style.display = "none";
            if (childGridEl) { childGridEl.style.display = "none"; childGridEl.innerHTML = ""; }
            listEl.innerHTML = "";
            renderFilesPagination(0);
            return;
        }

        if (hintEl) hintEl.style.display = "none";

        if (emptyEl) emptyEl.innerHTML = `<p>No files in this folder yet. Drag and drop files here, or use Upload File(s) above.</p>`;

        const category = window.ProjectFields.findFileCategory(selectedCategory);
        const subfolder = window.ProjectFields.findFileSubfolder(selectedCategory, selectedSubfolder);
        const subSubfolder = selectedSubSubfolder
            ? window.ProjectFields.findFileSubSubfolder(selectedCategory, selectedSubfolder, selectedSubSubfolder)
            : null;

        const titleParts = [category?.label, subfolder?.label, subSubfolder?.label].filter(Boolean);
        titleEl.textContent = titleParts.length ? titleParts.join(" / ") : "Folder";

        const children = (!selectedSubSubfolder && subfolder?.subfolders) || [];
        if (childGridEl) {
            if (children.length) {
                childGridEl.style.display = "grid";
                childGridEl.innerHTML = "";
                children.forEach(child => {
                    childGridEl.appendChild(folderIconTile({
                        key: child.key,
                        label: child.label,
                        count: filesInFolder(selectedCategory, selectedSubfolder, child.key).length,
                        onClick: () => selectFolder(selectedCategory, selectedSubfolder, child.key)
                    }));
                });
            } else {
                childGridEl.style.display = "none";
                childGridEl.innerHTML = "";
            }
        }

        if (children.length) {
            actionsEl.innerHTML = "";
            mountFolderVendorAccess(actionsEl);
            listEl.innerHTML = "";
            if (emptyEl) {
                emptyEl.style.display = "block";
                emptyEl.innerHTML = `<p>This folder just organizes the folders above — choose one to view or upload files.</p>`;
            }
            renderFilesPagination(0);
            return;
        }

        const matchingForms = selectedSubSubfolder
            ? []
            : projectForms.filter(f => f.default_category === selectedCategory && f.default_subfolder === selectedSubfolder);

        actionsEl.innerHTML = `
            <button type="button" class="workbook-btn workbook-btn--preview" id="filesUploadBtn">+ Upload File(s)</button>
            ${matchingForms.map(f => `
                <a class="workbook-btn workbook-btn--edit" href="/pages/form-template.html?project=${encodeURIComponent(currentProject.id)}&template=${encodeURIComponent(f.id)}">+ Fill ${escapeHtmlFiles(f.title)}</a>
            `).join("")}
        `;

        document.getElementById("filesUploadBtn")?.addEventListener("click", () => {
            document.getElementById("filesUploadInput")?.click();
        });
        mountFolderVendorAccess(actionsEl);

        const files = filesInFolder(selectedCategory, selectedSubfolder, selectedSubSubfolder);

        if (!files.length) {
            if (emptyEl) emptyEl.style.display = "block";
            listEl.innerHTML = "";
            renderFilesPagination(0);
            return;
        }
        if (emptyEl) emptyEl.style.display = "none";

        const totalPages = Math.max(1, Math.ceil(files.length / filesPageSize));
        if (filesCurrentPage > totalPages) filesCurrentPage = totalPages;
        if (filesCurrentPage < 1) filesCurrentPage = 1;
        const startIndex = (filesCurrentPage - 1) * filesPageSize;
        const pageFiles = files.slice(startIndex, startIndex + filesPageSize);

        function vendorChip(file) {
            const vfa = VFA();
            if (!vfa) return "";
            const r = vfa.rule(file);
            return r.access === "staff" ? "" : ` <span class="chip chip--info pf-vendor-chip" title="Visible in the Vendor Portal${r.from === "folder" ? " (from the folder)" : ""}">Vendors: ${escapeHtmlFiles(vfa.summary(r))}</span>`;
        }
        function fileCellHtml(key, file, meta, isFormFiled) {
            if (key === "name") {
                return `
                    <div class="all-files-file-name-cell">
                        <span class="file-type-icon file-type-icon--${meta.type}"></span>
                        <div class="all-files-file-name-text">
                            <div class="all-files-file-name-main">${escapeHtmlFiles(file.file_name)}${coiTpl && String(coiTpl.file.id) === String(file.id) ? ` <span class="chip chip--success">COI template</span>` : ""}${vendorChip(file)}</div>
                            ${isFormFiled ? `
                                <div class="all-files-file-name-sub">
                                    <span class="chip chip--info">Form: ${escapeHtmlFiles(file.form_submissions?.form_title || "submission")}</span>
                                </div>
                            ` : ""}
                        </div>
                    </div>
                `;
            }
            if (key === "kind") return `<div class="all-files-file-kind-cell">${escapeHtmlFiles(meta.kind)}</div>`;
            if (key === "addedBy") return `<div class="all-files-file-added-by-cell">${escapeHtmlFiles(file.uploaded_by_name || "Staff")}</div>`;
            return `<div class="all-files-file-date-cell">${escapeHtmlFiles(formatFileDate(file.created_at))}</div>`;
        }

        const rowsHtml = pageFiles.map(file => {
            const isFormFiled = file.source === "form_submission";
            const canManage = file.source === "invoice" || canDeleteFile(file);
            const meta = getFileTypeMeta(file.file_name);

            const dataCellsHtml = columnLayout.order.map(key => fileCellHtml(key, file, meta, isFormFiled)).join("");

            return `
                <div class="all-files-file-row" data-file-id="${file.id}">
                    ${dataCellsHtml}
                    <div class="all-files-file-actions-cell">
                        <button type="button" class="all-files-file-menu-btn" data-action="menu" aria-label="File actions" aria-haspopup="true" aria-expanded="false">
                            <span class="all-files-file-menu-icon"></span>
                        </button>
                        <div class="all-files-file-menu-dropdown">
                            <button type="button" class="all-files-file-menu-item" data-action="preview">Preview</button>
                            <button type="button" class="all-files-file-menu-item" data-action="download">Download</button>
                            ${canManage ? `<button type="button" class="all-files-file-menu-item" data-action="rename">Rename</button>` : ""}
                            <button type="button" class="all-files-file-menu-item" data-action="copy-link">Copy link</button>
                            ${canShareWithVendors() ? `<button type="button" class="all-files-file-menu-item" data-action="vendor-access">Vendor access…</button>` : ""}
                            ${coiTplManage && /\.pdf$/i.test(file.file_name || "") ? (coiTpl && String(coiTpl.file.id) === String(file.id)
                                ? `<button type="button" class="all-files-file-menu-item" data-action="coi-tpl-unset">Remove as COI template</button>`
                                : `<button type="button" class="all-files-file-menu-item" data-action="coi-tpl-set">${coiTpl ? "Use as COI template (replaces current)" : "Set as COI template"}</button>`) : ""}
                            ${canManage ? `
                                <div class="all-files-file-menu-divider"></div>
                                <button type="button" class="all-files-file-menu-item all-files-file-menu-item--danger" data-action="delete">Delete</button>
                            ` : ""}
                        </div>
                    </div>
                </div>
            `;
        }).join("");

        const headerCellsHtml = columnLayout.order.map(key => `
            <span class="all-files-list-header-cell" draggable="true" data-col="${key}">
                ${escapeHtmlFiles(PF_COLUMN_DEFS[key].label)}
                <span class="pf-col-resize-handle" data-resize-col="${key}"></span>
            </span>
        `).join("");

        listEl.innerHTML = `
            <div class="all-files-list">
                <div class="all-files-list-header">
                    ${headerCellsHtml}
                    <span></span>
                </div>
                ${rowsHtml}
            </div>
        `;

        applyColumnLayout();
        wireColumnHeaderInteractions(listEl);

        listEl.querySelectorAll(".all-files-file-row").forEach(row => {
            const file = files.find(f => String(f.id) === row.dataset.fileId);
            if (!file) return;

            const menuBtn = row.querySelector('[data-action="menu"]');
            const dropdown = row.querySelector(".all-files-file-menu-dropdown");

            menuBtn?.addEventListener("click", (event) => {
                event.stopPropagation();
                toggleFileRowMenu(menuBtn, dropdown);
            });

            row.addEventListener("contextmenu", (event) => {
                event.preventDefault();
                event.stopPropagation();
                openFileRowMenu(menuBtn, dropdown, { x: event.clientX, y: event.clientY });
            });

            row.querySelector('[data-action="preview"]')?.addEventListener("click", () => { closeAllFileMenus(); previewFile(file); });
            row.querySelector('[data-action="download"]')?.addEventListener("click", () => { closeAllFileMenus(); downloadFile(file); });
            row.querySelector('[data-action="rename"]')?.addEventListener("click", () => { closeAllFileMenus(); openRenameFileModal(file); });
            row.querySelector('[data-action="copy-link"]')?.addEventListener("click", () => { closeAllFileMenus(); copyFileLink(file); });
            row.querySelector('[data-action="vendor-access"]')?.addEventListener("click", async () => {
                closeAllFileMenus();
                const saved = await window.VendorFileAccess.openFile(file, folderLabelFor(file.category, file.subfolder, file.sub_subfolder));
                if (saved) { renderMainPanel(); showToastSafe("Vendor access saved", "success"); }
            });
            row.querySelector('[data-action="delete"]')?.addEventListener("click", () => { closeAllFileMenus(); openDeleteFileConfirm(file); });
            row.querySelector('[data-action="coi-tpl-set"]')?.addEventListener("click", () => { closeAllFileMenus(); setCoiTemplate(file); });
            row.querySelector('[data-action="coi-tpl-unset"]')?.addEventListener("click", () => { closeAllFileMenus(); unsetCoiTemplate(); });
        });

        renderFilesPagination(files.length);
    }

    function renderFilesPagination(totalCount) {
        const wrap = document.getElementById("filesPagination");
        const summary = document.getElementById("filesPaginationSummary");
        const pageNumbers = document.getElementById("filesPageNumbers");
        const prevBtn = document.getElementById("filesPrevPageBtn");
        const nextBtn = document.getElementById("filesNextPageBtn");
        if (!wrap || !summary || !pageNumbers || !prevBtn || !nextBtn) return;

        if (!totalCount) {
            wrap.style.display = "none";
            return;
        }
        wrap.style.display = "flex";

        const totalPages = Math.max(1, Math.ceil(totalCount / filesPageSize));
        const startIndex = (filesCurrentPage - 1) * filesPageSize;
        const endIndex = Math.min(totalCount, startIndex + filesPageSize);

        summary.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${totalCount} files`;

        prevBtn.disabled = filesCurrentPage <= 1;
        nextBtn.disabled = filesCurrentPage >= totalPages;

        pageNumbers.innerHTML = "";
        for (let page = 1; page <= totalPages; page++) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `project-page-number ${page === filesCurrentPage ? "active" : ""}`;
            btn.textContent = String(page);
            btn.addEventListener("click", () => {
                filesCurrentPage = page;
                renderMainPanel();
            });
            pageNumbers.appendChild(btn);
        }
    }

    function openFileRowMenu(menuBtn, dropdown, atPoint) {
        closeAllFileMenus();
        if (!dropdown || !menuBtn) return;
        dropdown.classList.add("is-open");
        menuBtn.classList.add("is-open");
        menuBtn.setAttribute("aria-expanded", "true");

        if (window.matchMedia("(max-width: 820px)").matches) {
            sheetHome = { dropdown, parent: dropdown.parentNode, next: dropdown.nextSibling };
            const backdrop = document.createElement("div");
            backdrop.className = "pf-menu-backdrop";
            backdrop.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
            document.body.appendChild(backdrop);
            sheetScrollY = window.scrollY;
            document.documentElement.classList.add("pf-sheet-lock");
            document.body.style.top = `-${sheetScrollY}px`;
            const name = dropdown.closest(".all-files-file-row")?.querySelector(".all-files-file-name-main")?.firstChild?.textContent?.trim();
            if (name && !dropdown.querySelector(".pf-menu-sheet-title")) {
                dropdown.insertAdjacentHTML("afterbegin", `<p class="pf-menu-sheet-title">${escapeHtmlFiles(name)}</p>`);
            }
            dropdown.classList.add("is-sheet");
            dropdown.style.position = dropdown.style.left = dropdown.style.top = dropdown.style.right = "";
            document.body.appendChild(dropdown);
            return;
        }

        if (atPoint) {
            dropdown.style.position = "fixed";
            dropdown.style.right = "auto";
            dropdown.style.left = `${atPoint.x}px`;
            dropdown.style.top = `${atPoint.y}px`;

            const rect = dropdown.getBoundingClientRect();
            const overflowX = rect.right - window.innerWidth;
            const overflowY = rect.bottom - window.innerHeight;
            if (overflowX > 0) dropdown.style.left = `${Math.max(4, atPoint.x - overflowX)}px`;
            if (overflowY > 0) dropdown.style.top = `${Math.max(4, atPoint.y - overflowY)}px`;
        } else {
            dropdown.style.position = "";
            dropdown.style.right = "";
            dropdown.style.left = "";
            dropdown.style.top = "";
        }
    }

    function toggleFileRowMenu(menuBtn, dropdown) {
        const isOpen = dropdown?.classList.contains("is-open");
        if (isOpen) { closeAllFileMenus(); return; }
        openFileRowMenu(menuBtn, dropdown);
    }

    let sheetHome = null;
    let sheetScrollY = 0;

    function closeAllFileMenus() {
        if (sheetHome) {
            const { dropdown, parent, next } = sheetHome;
            sheetHome = null;
            dropdown.classList.remove("is-sheet", "is-open");
            dropdown.querySelector(".pf-menu-sheet-title")?.remove();
            if (parent && parent.isConnected) parent.insertBefore(dropdown, next && next.parentNode === parent ? next : null);
            else dropdown.remove();
        }
        document.querySelectorAll(".pf-menu-backdrop").forEach(b => b.remove());
        if (document.documentElement.classList.contains("pf-sheet-lock")) {
            document.documentElement.classList.remove("pf-sheet-lock");
            document.body.style.top = "";
            window.scrollTo(0, sheetScrollY);
        }
        document.querySelectorAll(".all-files-file-menu-dropdown.is-open").forEach(d => d.classList.remove("is-open"));
        document.querySelectorAll(".all-files-file-menu-btn.is-open").forEach(b => {
            b.classList.remove("is-open");
            b.setAttribute("aria-expanded", "false");
        });
    }

    function folderIconTile({ key, label, count, onClick }) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "all-files-folder-tile";
        btn.dataset.key = key;
        btn.innerHTML = `
            <span class="all-files-folder-icon"></span>
            <span class="all-files-folder-tile-label">${escapeHtmlFiles(label)}</span>
            <span class="all-files-folder-count${count ? "" : " all-files-folder-count--zero"}">${count}</span>
        `;
        btn.addEventListener("click", onClick);
        return btn;
    }

    function renderFolderBreadcrumb() {
        const el = document.getElementById("filesFolderBreadcrumb");
        if (!el) return;

        const category = folderBrowseCategory ? window.ProjectFields.findFileCategory(folderBrowseCategory) : null;
        const subfolder = (category && selectedSubfolder && selectedCategory === folderBrowseCategory)
            ? window.ProjectFields.findFileSubfolder(folderBrowseCategory, selectedSubfolder)
            : null;
        const subSubfolder = (subfolder && selectedSubSubfolder)
            ? window.ProjectFields.findFileSubSubfolder(folderBrowseCategory, selectedSubfolder, selectedSubSubfolder)
            : null;

        const crumbs = [];
        crumbs.push(category
            ? `<button type="button" class="all-files-folder-breadcrumb-link" data-crumb="root">All Files</button>`
            : `<span class="all-files-folder-breadcrumb-current">All Files</span>`);

        if (category) {
            crumbs.push(`<span class="all-files-folder-breadcrumb-sep">/</span>`);
            crumbs.push(subfolder
                ? `<button type="button" class="all-files-folder-breadcrumb-link" data-crumb="category">${escapeHtmlFiles(category.label)}</button>`
                : `<span class="all-files-folder-breadcrumb-current">${escapeHtmlFiles(category.label)}</span>`);
        }

        if (subfolder) {
            crumbs.push(`<span class="all-files-folder-breadcrumb-sep">/</span>`);
            crumbs.push(subSubfolder
                ? `<button type="button" class="all-files-folder-breadcrumb-link" data-crumb="subfolder">${escapeHtmlFiles(subfolder.label)}</button>`
                : `<span class="all-files-folder-breadcrumb-current">${escapeHtmlFiles(subfolder.label)}</span>`);
        }

        if (subSubfolder) {
            crumbs.push(`<span class="all-files-folder-breadcrumb-sep">/</span>`);
            crumbs.push(`<span class="all-files-folder-breadcrumb-current">${escapeHtmlFiles(subSubfolder.label)}</span>`);
        }

        el.innerHTML = crumbs.join("");

        el.querySelector('[data-crumb="root"]')?.addEventListener("click", () => {
            folderBrowseCategory = null;
            selectedCategory = null;
            selectedSubfolder = null;
            selectedSubSubfolder = null;
            render();
        });
        el.querySelector('[data-crumb="category"]')?.addEventListener("click", () => {
            selectedCategory = null;
            selectedSubfolder = null;
            selectedSubSubfolder = null;
            render();
        });
        el.querySelector('[data-crumb="subfolder"]')?.addEventListener("click", () => {
            selectedSubSubfolder = null;
            render();
        });
    }

    function renderFolderView() {
        const gridEl = document.getElementById("filesFolderGrid");
        if (!gridEl) return;

        renderFolderBreadcrumb();

        const categories = (window.ProjectFields && window.ProjectFields.PROJECT_FILE_CATEGORIES) || [];
        gridEl.innerHTML = "";

        const inFolder = Boolean(selectedCategory && selectedSubfolder);
        if (inFolder) return;

        if (folderBrowseCategory) {
            const category = window.ProjectFields.findFileCategory(folderBrowseCategory);
            if (!category) { folderBrowseCategory = null; return renderFolderView(); }
            category.subfolders.forEach(subfolder => {
                const count = subfolder.subfolders?.length
                    ? filesInSubfolderTree(category.key, subfolder.key)
                    : filesInFolder(category.key, subfolder.key).length;
                gridEl.appendChild(folderIconTile({
                    key: subfolder.key,
                    label: subfolder.label,
                    count,
                    onClick: () => selectFolder(category.key, subfolder.key)
                }));
            });
        } else {
            categories.forEach(category => {
                gridEl.appendChild(folderIconTile({
                    key: category.key,
                    label: `${category.number} — ${category.label}`,
                    count: filesInCategory(category.key).length,
                    onClick: () => { folderBrowseCategory = category.key; render(); }
                }));
            });
        }
    }

    function placeMainPanel() {
        const panel = document.getElementById("filesMainPanel");
        const listSlot = document.getElementById("filesListMainSlot");
        const folderSlot = document.getElementById("filesFolderMainSlot");
        const gridEl = document.getElementById("filesFolderGrid");
        if (!panel || !listSlot || !folderSlot) return;

        const inFolder = Boolean(selectedCategory && selectedSubfolder);

        if (currentView === "list") {
            listSlot.appendChild(panel);
            panel.style.display = "";
        } else {
            folderSlot.appendChild(panel);
            panel.style.display = inFolder ? "" : "none";
            if (gridEl) gridEl.style.display = inFolder ? "none" : "grid";
        }
    }

    function switchView(view) {
        currentView = view;
        document.querySelectorAll(".all-files-view-toggle-btn").forEach(btn => {
            btn.classList.toggle("is-active", btn.dataset.view === view);
        });
        const listViewEl = document.getElementById("filesListView");
        const folderViewEl = document.getElementById("filesFolderView");
        if (listViewEl) listViewEl.style.display = view === "list" ? "flex" : "none";
        if (folderViewEl) folderViewEl.style.display = view === "folders" ? "block" : "none";
        render();
    }

    function render() {
        const totalEl = document.getElementById("filesTotal");
        if (totalEl) totalEl.textContent = `Total files: ${allFiles.length.toLocaleString()}`;
        renderTree();
        renderMainPanel();
        renderFolderView();
        placeMainPanel();
    }

    async function downloadFile(file) {
        const bucket = file.bucket === FORM_SUBMISSIONS_BUCKET ? FORM_SUBMISSIONS_BUCKET : PROJECT_DOCS_BUCKET;

        const { data, error } = await window.supabaseClient
            .storage
            .from(bucket)
            .createSignedUrl(file.storage_path, 60 * 5, { download: downloadNameFor(file) });

        if (error || !data?.signedUrl) {
            console.error("Failed to create signed URL for file:", error);
            setFilesPageMessage("Couldn't download that file. Please try again.", "error");
            return;
        }

        window.FilePreview ? window.FilePreview.download(data.signedUrl, downloadNameFor(file)) : (window.location.href = data.signedUrl);
    }

    async function previewFile(file) {
        pendingPreviewFile = file;
        const overlay = document.getElementById("filePreviewModalOverlay");
        const titleEl = document.getElementById("filePreviewTitle");
        const bodyEl = document.getElementById("filePreviewBody");
        if (!overlay || !bodyEl) return;

        if (titleEl) titleEl.textContent = file.file_name;
        bodyEl.innerHTML = `<div class="file-preview-loading">Loading preview…</div>`;
        overlay.classList.remove("hidden");

        const bucket = file.bucket === FORM_SUBMISSIONS_BUCKET ? FORM_SUBMISSIONS_BUCKET : PROJECT_DOCS_BUCKET;
        const { data, error } = await window.supabaseClient
            .storage
            .from(bucket)
            .createSignedUrl(file.storage_path, 60 * 5);

        if (pendingPreviewFile !== file) return;

        if (error || !data?.signedUrl) {
            console.error("Failed to create signed URL for preview:", error);
            bodyEl.innerHTML = `<div class="file-preview-error">Couldn't load a preview for this file.</div>`;
            return;
        }

        const kind = previewKindFor(file);
        if (kind === "image") {
            bodyEl.innerHTML = `<img class="file-preview-image" id="filePreviewImg" alt="${escapeHtmlFiles(file.file_name)}">`;
            const imgEl = document.getElementById("filePreviewImg");
            imgEl?.addEventListener("error", () => {
                if (pendingPreviewFile !== file) return;
                renderUnsupportedPreview(file, bodyEl, "Your browser can't display this image. This is common for HEIC/HEIF photos outside Safari.");
            }, { once: true });
            if (imgEl) imgEl.src = data.signedUrl;
        } else if (kind === "pdf") {
            if (window.FilePreview?.renderPdf) window.FilePreview.renderPdf(bodyEl, data.signedUrl, file.file_name);
            else bodyEl.innerHTML = `<iframe class="file-preview-frame" src="${escapeHtmlFiles(data.signedUrl)}" title="${escapeHtmlFiles(file.file_name)}"></iframe>`;
        } else {
            renderUnsupportedPreview(file, bodyEl, "Preview isn't available for this file type.");
        }
    }

    function renderUnsupportedPreview(file, bodyEl, message) {
        bodyEl.innerHTML = `
            <div class="file-preview-unsupported">
                <p>${escapeHtmlFiles(message)}</p>
                <button type="button" class="workbook-btn workbook-btn--preview" id="filePreviewDownloadBtn">Download instead</button>
            </div>
        `;
        document.getElementById("filePreviewDownloadBtn")?.addEventListener("click", () => downloadFile(file));
    }

    function closeFilePreviewModal() {
        document.getElementById("filePreviewModalOverlay")?.classList.add("hidden");
        const bodyEl = document.getElementById("filePreviewBody");
        if (bodyEl) bodyEl.innerHTML = "";
        pendingPreviewFile = null;
    }

    async function copyFileLink(file) {
        const bucket = file.bucket === FORM_SUBMISSIONS_BUCKET ? FORM_SUBMISSIONS_BUCKET : PROJECT_DOCS_BUCKET;

        const { data, error } = await window.supabaseClient
            .storage
            .from(bucket)
            .createSignedUrl(file.storage_path, 60 * 60);

        if (error || !data?.signedUrl) {
            console.error("Failed to create signed URL for file:", error);
            setFilesPageMessage("Couldn't create a link for that file. Please try again.", "error");
            return;
        }

        try {
            await navigator.clipboard.writeText(data.signedUrl);
            setFilesPageMessage("Link copied — it expires in 1 hour.", "success");
        } catch (err) {
            console.error("Failed to copy link to clipboard:", err);
            setFilesPageMessage("Couldn't copy the link. Please try again.", "error");
        }
    }

    let uploadStatusItems = [];
    let uploadStatusIdSeq = 0;

    function renderUploadStatusWidget() {
        const widget = document.getElementById("uploadStatusWidget");
        const listEl = document.getElementById("uploadStatusList");
        const titleEl = document.getElementById("uploadStatusTitle");
        if (!widget || !listEl || !titleEl) return;

        if (!uploadStatusItems.length) {
            widget.classList.add("hidden");
            return;
        }

        widget.classList.remove("hidden");

        const total = uploadStatusItems.length;
        const inProgress = uploadStatusItems.filter(i => i.status === "uploading").length;
        const failed = uploadStatusItems.filter(i => i.status === "error").length;

        if (inProgress > 0) {
            const doneSoFar = total - inProgress;
            titleEl.textContent = total === 1 ? "Uploading 1 file…" : `Uploading ${doneSoFar + 1} of ${total}…`;
        } else if (failed > 0) {
            titleEl.textContent = failed === total
                ? (total === 1 ? "Couldn't upload 1 file" : `Couldn't upload ${failed} files`)
                : `${total - failed} of ${total} uploaded — ${failed} failed`;
        } else {
            titleEl.textContent = total === 1 ? "1 upload complete" : `${total} uploads complete`;
        }

        listEl.innerHTML = uploadStatusItems.map(item => {
            const meta = getFileTypeMeta(item.name);
            const statusHtml = item.status === "uploading"
                ? `<span class="upload-status-item-spinner"></span>`
                : item.status === "error"
                    ? `<span class="upload-status-item-icon upload-status-item-icon--error" title="Upload failed">✕</span>`
                    : `<span class="upload-status-item-icon upload-status-item-icon--done">✓</span>`;

            return `
                <div class="upload-status-item upload-status-item--${item.status}">
                    <span class="file-type-icon file-type-icon--${meta.type} upload-status-item-file-icon"></span>
                    <span class="upload-status-item-name">${escapeHtmlFiles(item.name)}</span>
                    ${statusHtml}
                </div>
            `;
        }).join("");
    }

    async function uploadFiles(fileList) {
        const files = Array.from(fileList || []).filter(Boolean);
        if (!files.length || !currentProject || !selectedCategory || !selectedSubfolder) return;

        if (!folderAcceptsFiles(selectedCategory, selectedSubfolder, selectedSubSubfolder)) {
            setFilesPageMessage("Choose one of the folders inside this one before uploading.", "error");
            return;
        }

        const total = files.length;
        let succeeded = 0;
        const failedNames = [];

        document.getElementById("uploadStatusWidget")?.classList.remove("is-collapsed");
        const batchItems = files.map(file => {
            const item = { id: ++uploadStatusIdSeq, name: file.name, status: "uploading" };
            uploadStatusItems.push(item);
            return item;
        });
        renderUploadStatusWidget();

        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            setFilesPageMessage(total > 1 ? `Uploading ${i + 1} of ${total}…` : "Uploading…", "");

            try {
                const path = await window.ProjectFields.uploadFile(currentProject.id, file, null, {
                    pathSegments: [selectedCategory, selectedSubfolder, selectedSubSubfolder]
                });

                const { data: inserted, error } = await window.supabaseClient
                    .from(PROJECT_FILES_TABLE)
                    .insert({
                        project_id: currentProject.id,
                        category: selectedCategory,
                        subfolder: selectedSubfolder,
                        sub_subfolder: selectedSubSubfolder,
                        bucket: PROJECT_DOCS_BUCKET,
                        storage_path: path,
                        file_name: file.name,
                        source: "upload",
                        uploaded_by_name: getFilesStaffName()
                    })
                    .select("*, form_submissions(form_title)")
                    .single();

                if (error) throw error;

                allFiles.unshift(inserted);
                succeeded++;
                batchItems[i].status = "done";
            } catch (error) {
                console.error(`Failed to upload "${file.name}":`, error);
                failedNames.push(file.name);
                batchItems[i].status = "error";
            }

            renderUploadStatusWidget();
        }

        filesCurrentPage = 1;
        render();

        if (!failedNames.length) {
            setFilesPageMessage(succeeded === 1 ? `"${files[0].name}" was uploaded.` : `${succeeded} files were uploaded.`, "success");
        } else if (succeeded) {
            setFilesPageMessage(`${succeeded} of ${total} uploaded. Couldn't upload: ${failedNames.join(", ")}.`, "error");
        } else {
            setFilesPageMessage("Something went wrong uploading. Please try again.", "error");
        }
    }

    async function handleUploadInputChange(event) {
        const files = Array.from(event.target.files || []);
        event.target.value = "";
        await uploadFiles(files);
    }

    function dragCarriesFiles(event) {
        return !!(event.dataTransfer && Array.from(event.dataTransfer.types || []).includes("Files"));
    }

    function deleteFileConfirmNameMatches() {
        const expected = (pendingDeleteFile && pendingDeleteFile.file_name) || "";
        const typed = document.getElementById("deleteFileConfirmNameInput").value;
        return expected.length > 0 && typed.trim() === expected;
    }

    function deleteFileConfirmReady() {
        return deleteFileConfirmNameMatches()
            && document.getElementById("deleteFileConfirmUnderstandCheckbox").checked;
    }

    function updateDeleteFileConfirmBtnState() {
        document.getElementById("confirmDeleteFileBtn").disabled = !deleteFileConfirmReady();
    }

    function showInvoiceFileLockedPopup(action) {
        let overlay = document.getElementById("invoiceFileLockedOverlay");
        if (!overlay) {
            overlay = document.createElement("div");
            overlay.className = "popup-overlay hidden";
            overlay.id = "invoiceFileLockedOverlay";
            overlay.innerHTML = `
                <div class="popup" role="alertdialog" aria-modal="true" aria-labelledby="invoiceFileLockedTitle">
                    <h2 id="invoiceFileLockedTitle">This is an invoice</h2>
                    <p class="auth-inline-copy" id="invoiceFileLockedText"></p>
                    <div class="popup-buttons">
                        <button type="button" class="auth-button auth-button--secondary" id="invoiceFileLockedOkBtn">OK</button>
                        <a class="auth-button" id="invoiceFileLockedGoBtn" href="#">Go to Accounting</a>
                    </div>
                </div>`;
            document.body.appendChild(overlay);
            const close = () => overlay.classList.add("hidden");
            overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
            overlay.querySelector("#invoiceFileLockedOkBtn").addEventListener("click", close);
            document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
        }
        overlay.querySelector("#invoiceFileLockedText").textContent =
            `Invoice files can't be ${action} on the Files page. Open the Accounting page's Invoices tab to edit or delete this invoice — deleting it there removes the file too.`;
        overlay.querySelector("#invoiceFileLockedGoBtn").href =
            `/pages/project-accounting.html?id=${encodeURIComponent(currentProject ? currentProject.id : "")}#invoices`;
        overlay.classList.remove("hidden");
    }

    function openDeleteFileConfirm(file) {
        if (file && file.source === "invoice") { showInvoiceFileLockedPopup("deleted"); return; }
        pendingDeleteFile = file;
        document.getElementById("deleteFileConfirmName").textContent = file.file_name || "this file";
        const input = document.getElementById("deleteFileConfirmNameInput");
        input.value = "";
        document.getElementById("deleteFileConfirmUnderstandCheckbox").checked = false;
        const messageEl = document.getElementById("deleteFileConfirmMessage");
        if (messageEl) messageEl.textContent = "";
        document.getElementById("deleteFileConfirmOverlay")?.classList.remove("hidden");
        updateDeleteFileConfirmBtnState();
        input.focus();
    }

    function closeDeleteFileConfirm() {
        document.getElementById("deleteFileConfirmOverlay")?.classList.add("hidden");
        pendingDeleteFile = null;
    }

    async function confirmDeleteFile() {
        if (!pendingDeleteFile) return;
        if (!deleteFileConfirmReady()) return;
        const file = pendingDeleteFile;
        const messageEl = document.getElementById("deleteFileConfirmMessage");
        const confirmBtn = document.getElementById("confirmDeleteFileBtn");

        if (confirmBtn) confirmBtn.disabled = true;
        if (messageEl) { messageEl.textContent = "Deleting…"; messageEl.className = "auth-message"; }

        try {
            const { error } = await window.supabaseClient
                .from(PROJECT_FILES_TABLE)
                .delete()
                .eq("id", file.id);
            if (error) throw error;

            const bucket = file.bucket === FORM_SUBMISSIONS_BUCKET ? FORM_SUBMISSIONS_BUCKET : PROJECT_DOCS_BUCKET;
            window.supabaseClient.storage.from(bucket).remove([file.storage_path])
                .catch(err => console.warn("Couldn't remove file from storage:", err));

            allFiles = allFiles.filter(f => f.id !== file.id);
            closeDeleteFileConfirm();
            render();
            setFilesPageMessage("File deleted.", "success");
        } catch (error) {
            console.error("Failed to delete file:", error);
            if (messageEl) { messageEl.textContent = "Something went wrong deleting this file. Please try again."; messageEl.className = "auth-message error"; }
        } finally {
            if (confirmBtn) confirmBtn.disabled = false;
        }
    }

    function openRenameFileModal(file) {
        if (file && file.source === "invoice") { showInvoiceFileLockedPopup("renamed"); return; }
        pendingRenameFile = file;
        const { base, ext } = splitFileNameExt(file.file_name);
        const input = document.getElementById("renameFileInput");
        const extEl = document.getElementById("renameFileExtSuffix");
        const messageEl = document.getElementById("renameFileMessage");
        if (input) input.value = base;
        if (extEl) extEl.textContent = ext;
        if (messageEl) { messageEl.textContent = ""; messageEl.className = "auth-message"; }
        document.getElementById("renameFileModalOverlay")?.classList.remove("hidden");
        input?.focus();
        input?.select();
    }

    function closeRenameFileModal() {
        document.getElementById("renameFileModalOverlay")?.classList.add("hidden");
        pendingRenameFile = null;
    }

    async function confirmRenameFile(event) {
        event.preventDefault();
        if (!pendingRenameFile) return;

        const file = pendingRenameFile;
        const input = document.getElementById("renameFileInput");
        const messageEl = document.getElementById("renameFileMessage");
        const submitBtn = document.getElementById("confirmRenameFileBtn");
        const newBase = (input?.value || "").trim();

        if (!newBase) {
            if (messageEl) { messageEl.textContent = "Enter a file name."; messageEl.className = "auth-message error"; }
            return;
        }

        const { ext } = splitFileNameExt(file.file_name);
        const newName = `${newBase}${ext}`;

        if (newName === file.file_name) {
            closeRenameFileModal();
            return;
        }

        if (submitBtn) submitBtn.disabled = true;
        if (messageEl) { messageEl.textContent = "Renaming…"; messageEl.className = "auth-message"; }

        try {
            const updatePayload = { file_name: newName };

            if (file.source === "upload") {
                const dir = file.storage_path.includes("/")
                    ? file.storage_path.slice(0, file.storage_path.lastIndexOf("/") + 1)
                    : "";
                const safeName = newName.replace(/[^a-zA-Z0-9_.-]/g, "_");
                const newStoragePath = `${dir}${Date.now()}-${safeName}`;

                const { error: moveError } = await window.supabaseClient
                    .storage
                    .from(PROJECT_DOCS_BUCKET)
                    .move(file.storage_path, newStoragePath);
                if (moveError) throw moveError;

                updatePayload.storage_path = newStoragePath;
            }

            const { data: updated, error } = await window.supabaseClient
                .from(PROJECT_FILES_TABLE)
                .update(updatePayload)
                .eq("id", file.id)
                .select("*, form_submissions(form_title)")
                .single();
            if (error) throw error;

            if (file.source === "form_submission" && file.form_submission_id) {
                const { error: subError } = await window.supabaseClient
                    .from("form_submissions")
                    .update({ file_name: newName })
                    .eq("id", file.form_submission_id);
                if (subError) console.warn("Renamed in All Files, but couldn't sync form_submissions.file_name:", subError);
            }

            const idx = allFiles.findIndex(f => f.id === file.id);
            if (idx !== -1) allFiles[idx] = updated;

            closeRenameFileModal();
            render();
            setFilesPageMessage("File renamed.", "success");
        } catch (error) {
            console.error("Failed to rename file:", error);
            if (messageEl) { messageEl.textContent = "Something went wrong renaming this file. Please try again."; messageEl.className = "auth-message error"; }
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    }

    document.getElementById("filesUploadInput")?.addEventListener("change", handleUploadInputChange);

    document.getElementById("uploadStatusCloseBtn")?.addEventListener("click", (event) => {
        event.stopPropagation();
        uploadStatusItems = [];
        renderUploadStatusWidget();
    });
    document.getElementById("uploadStatusToggleBtn")?.addEventListener("click", (event) => {
        event.stopPropagation();
        document.getElementById("uploadStatusWidget")?.classList.toggle("is-collapsed");
    });
    document.getElementById("uploadStatusHeader")?.addEventListener("click", () => {
        document.getElementById("uploadStatusWidget")?.classList.toggle("is-collapsed");
    });

    const filesMainPanel = document.getElementById("filesMainPanel");
    let dragCounter = 0;

    filesMainPanel?.addEventListener("dragover", (event) => {
        if (!dragCarriesFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
    });

    filesMainPanel?.addEventListener("dragenter", (event) => {
        if (!dragCarriesFiles(event)) return;
        event.preventDefault();
        dragCounter++;
        if (selectedCategory && selectedSubfolder && folderAcceptsFiles(selectedCategory, selectedSubfolder, selectedSubSubfolder)) filesMainPanel.classList.add("is-drag-over");
    });

    filesMainPanel?.addEventListener("dragleave", (event) => {
        if (!dragCarriesFiles(event)) return;
        dragCounter = Math.max(0, dragCounter - 1);
        if (dragCounter === 0) filesMainPanel.classList.remove("is-drag-over");
    });

    filesMainPanel?.addEventListener("drop", async (event) => {
        if (!dragCarriesFiles(event)) return;
        event.preventDefault();
        dragCounter = 0;
        filesMainPanel.classList.remove("is-drag-over");

        if (!selectedCategory || !selectedSubfolder) {
            setFilesPageMessage("Pick a folder first, then drop files to upload them.", "error");
            return;
        }
        if (!folderAcceptsFiles(selectedCategory, selectedSubfolder, selectedSubSubfolder)) {
            setFilesPageMessage("Choose one of the folders inside this one before uploading.", "error");
            return;
        }

        await uploadFiles(event.dataTransfer.files);
    });

    document.getElementById("cancelDeleteFileBtn")?.addEventListener("click", closeDeleteFileConfirm);
    document.getElementById("confirmDeleteFileBtn")?.addEventListener("click", confirmDeleteFile);
    document.getElementById("deleteFileConfirmOverlay")?.addEventListener("click", function (e) {
        if (e.target === this) closeDeleteFileConfirm();
    });
    document.getElementById("deleteFileConfirmNameInput")?.addEventListener("input", updateDeleteFileConfirmBtnState);
    document.getElementById("deleteFileConfirmUnderstandCheckbox")?.addEventListener("change", updateDeleteFileConfirmBtnState);

    document.getElementById("renameFileForm")?.addEventListener("submit", confirmRenameFile);
    document.getElementById("cancelRenameFileBtn")?.addEventListener("click", closeRenameFileModal);
    document.getElementById("renameFileModalOverlay")?.addEventListener("click", function (e) {
        if (e.target === this) closeRenameFileModal();
    });

    document.getElementById("filePreviewCloseBtn")?.addEventListener("click", closeFilePreviewModal);
    document.getElementById("filePreviewModalOverlay")?.addEventListener("click", function (e) {
        if (e.target === this) closeFilePreviewModal();
    });

    document.addEventListener("click", (event) => {
        if (!event.target.closest(".all-files-file-actions-cell") && !event.target.closest(".all-files-file-menu-dropdown.is-sheet .pf-menu-sheet-title")) closeAllFileMenus();
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            closeAllFileMenus();
            if (!document.getElementById("filePreviewModalOverlay")?.classList.contains("hidden")) {
                closeFilePreviewModal();
            }
        }
    });

    document.querySelectorAll(".all-files-view-toggle-btn").forEach(btn => {
        btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    document.getElementById("filesPrevPageBtn")?.addEventListener("click", () => {
        if (filesCurrentPage > 1) { filesCurrentPage--; renderMainPanel(); }
    });
    document.getElementById("filesNextPageBtn")?.addEventListener("click", () => {
        filesCurrentPage++;
        renderMainPanel();
    });
    document.getElementById("filesPageSizeSelect")?.addEventListener("change", (event) => {
        filesPageSize = Number(event.target.value) || 10;
        filesCurrentPage = 1;
        renderMainPanel();
    });

    async function setCoiTemplate(file) {
        try {
            coiTpl = await window.CoiTemplate.useExisting(currentProject.id, file.id);
            showToastSafe(`${file.file_name} is now this project's COI template`);
        } catch (err) { showToastSafe(`Couldn't set the COI template: ${err.message || err}`, "error"); }
        renderMainPanel();
    }
    async function unsetCoiTemplate() {
        try {
            await window.CoiTemplate.remove(currentProject.id);
            coiTpl = null;
            showToastSafe("COI template removed (the file stays here). Vendors can't upload their COI until a new one is posted.");
        } catch (err) { showToastSafe(`Couldn't remove it: ${err.message || err}`, "error"); }
        renderMainPanel();
    }
    function showToastSafe(text, type) {
        if (typeof window.showToast === "function") window.showToast(text, { type: type || "success" });
    }
    async function loadCoiTemplate(projectId) {
        if (!window.CoiTemplate || !window.Permissions) return;
        try { await window.Permissions.initPermissions(); } catch (e) {  }
        coiTplManage = window.Permissions.hasPermission("projects.manage_bid_invites");
        coiTplView = coiTplManage || window.Permissions.hasPermission("vendors.send_bid_invites");
        if (coiTplView) coiTpl = await window.CoiTemplate.load(projectId);
    }
    window.addEventListener("coi-template:changed", (event) => {
        if (!currentProject || String(event.detail.projectId) !== String(currentProject.id)) return;
        coiTpl = event.detail.template;
        loadFiles(currentProject.id).then(() => render()).catch(() => render());
    });

    window.addEventListener("project-shell:ready", async (event) => {
        const { project, error } = event.detail;
        currentProject = project;

        if (error || !project) {
            setFilesPageMessage("No project selected. Pick one from Project Overview.", "error");
            document.getElementById("filesLoadingState").style.display = "none";
            return;
        }

        await Promise.all([
            loadMyProjectRole(project.id),
            loadFiles(project.id),
            loadProjectForms(),
            loadCoiTemplate(project.id),
            window.VendorFileAccess ? window.VendorFileAccess.load(project.id) : null
        ]);

        document.getElementById("filesLoadingState").style.display = "none";
        document.getElementById("filesBody").style.display = "block";

        const urlParams = new URLSearchParams(window.location.search);
        const categoryParam = urlParams.get("category");
        const subfolderParam = urlParams.get("subfolder");
        const subSubfolderParam = urlParams.get("sub_subfolder");
        const validSubSubfolder = subSubfolderParam && window.ProjectFields.findFileSubSubfolder(categoryParam, subfolderParam, subSubfolderParam)
            ? subSubfolderParam
            : null;
        if (categoryParam && subfolderParam && window.ProjectFields.findFileSubfolder(categoryParam, subfolderParam)) {
            selectFolder(categoryParam, subfolderParam, validSubSubfolder);
        } else {
            render();
        }
    });

})();
