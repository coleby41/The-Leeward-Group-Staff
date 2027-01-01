const PROJECTS_TABLE = window.ProjectFields.PROJECTS_TABLE;
const PROJECTS_READ_VIEW = window.ProjectFields.PROJECTS_READ_VIEW;
const PROJECT_DOCS_BUCKET = window.ProjectFields.PROJECT_DOCS_BUCKET;
const WIZARD_STEPS = window.ProjectFields.WIZARD_STEPS;
const storagePathFromPublicUrl = window.ProjectFields.storagePathFromPublicUrl;

let allProjects = [];
let projectWizardState = null;

function projectsCan(permissionKey) {
    return window.Permissions ? window.Permissions.hasPermission(permissionKey) : true;
}

async function applyProjectPermissionsToUI() {
    if (window.Permissions) {
        try { await window.Permissions.initPermissions(); } catch {  }
    }
    const addBtn = document.getElementById("addProjectBtn");
    if (addBtn) addBtn.classList.toggle("hidden", !projectsCan("projects.create"));
}

function tabCountElementId(statusValue) {
    return "projectTabCount" + statusValue.split("_").map(w => w[0].toUpperCase() + w.slice(1)).join("");
}

const PROJECT_STATUS_META = {};
window.ProjectFields.PROJECT_STATUSES.forEach(status => {
    PROJECT_STATUS_META[status.value] = {
        label: status.label,
        chip: status.chip,
        tabCountId: tabCountElementId(status.value)
    };
});

let projectActiveTab = "all";
let projectCurrentPage = 1;
let projectPageSize = 6;
let projectQuickEditId = null;
let projectQuickEditFromStatus = null;

let addressAutocompleteTimer = null;

function attachAddressAutocomplete() {
    const state = projectWizardState;
    if (!state) return;

    const step = WIZARD_STEPS[state.stepIndex];
    const field = step.fields.find(f => f.addressLookup);
    if (!field) return;

    const input = document.querySelector(`#projectWizardStepBody input[name="${field.name}"]`);
    const dropdown = document.getElementById(`addressSuggestions-${field.name}`);
    if (!input || !dropdown) return;

    input.addEventListener("input", () => {
        clearTimeout(addressAutocompleteTimer);
        const query = input.value.trim();

        if (query.length < 4) {
            dropdown.classList.add("hidden");
            dropdown.innerHTML = "";
            return;
        }

        addressAutocompleteTimer = setTimeout(() => fetchAddressSuggestions(query, input, dropdown), 450);
    });

    input.addEventListener("focus", () => {
        if (dropdown.innerHTML.trim()) dropdown.classList.remove("hidden");
    });

    document.addEventListener("click", (event) => {
        if (!event.target.closest(".address-autocomplete-field") && !event.target.closest(".address-suggestions")) {
            dropdown.classList.add("hidden");
        }
    });
}

async function fetchAddressSuggestions(query, input, dropdown) {
    try {
        const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(query)}`);
        if (!res.ok) throw new Error(`Nominatim request failed: ${res.status}`);
        const results = await res.json();

        if (!results.length) {
            dropdown.classList.remove("hidden");
            dropdown.innerHTML = `<p class="address-suggestion-empty">No matches found.</p>`;
            return;
        }

        dropdown.classList.remove("hidden");
        dropdown.innerHTML = results.map(r => `
            <button type="button" class="address-suggestion-option" data-value="${escapeHtmlProject(r.display_name)}">
                ${escapeHtmlProject(r.display_name)}
            </button>
        `).join("") + `<p class="address-suggestion-attribution">Search by OpenStreetMap</p>`;

        dropdown.querySelectorAll(".address-suggestion-option").forEach(btn => {
            btn.addEventListener("click", () => {
                input.value = btn.dataset.value;
                if (projectWizardState) projectWizardState.values[input.name] = btn.dataset.value;
                dropdown.classList.add("hidden");
                dropdown.innerHTML = "";
            });
        });

    } catch (error) {
        console.warn("Address autocomplete failed:", error);
        dropdown.classList.add("hidden");
    }
}

function escapeHtmlProject(str) {
    const d = document.createElement("div");
    d.textContent = str ?? "";
    return d.innerHTML;
}

function isBlankProjectValue(value) {
    return window.ProjectFields.isBlank(value);
}

function currentStaffInfo() {
    const profile = window.currentSupabaseProfile
        || JSON.parse(localStorage.getItem("staffProfile") || "null");
    return {
        id: profile && (profile.id ?? profile.uid) != null ? String(profile.id ?? profile.uid) : null,
        name: (profile && (profile.full_name || profile.username)) || "Staff Portal"
    };
}

function setProjectPageMessage(text, type) {
    const el = document.getElementById("projectMessage");
    if (!el) return;
    if (!text) { el.style.display = "none"; return; }
    el.textContent = text;
    el.className = `workbook-page-message ${type || ""}`.trim();
    el.style.display = "block";
}

function setWizardMessage(text, type) {
    const el = document.getElementById("projectWizardMessage");
    if (!el) return;
    el.textContent = text || "";
    el.className = `auth-message ${type || ""}`.trim();
}

function formatSiteAddress(project) {
    const line2 = [project.site_city, project.site_state].filter(Boolean).join(", ");
    const full = [line2, project.site_zip].filter(Boolean).join(" ");
    return [project.site_address, full].filter(Boolean).join(" · ");
}

function formatProjectValue(value) {
    if (value === null || value === undefined || value === "") return "—";
    const num = Number(value);
    if (Number.isNaN(num)) return "—";
    if (Math.abs(num) >= 1000000) return `$${(num / 1000000).toFixed(1)}M`;
    if (Math.abs(num) >= 1000) return `$${(num / 1000).toFixed(1)}k`;
    return `$${num.toLocaleString()}`;
}

function formatProjectDate(dateStr) {
    if (!dateStr) return null;
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function computeDueDateInfo(project) {
    const sched = projectSchedules.get(project.id);
    const dueISO = (sched && sched.finishDate) || project.due_date;
    const formatted = formatProjectDate(dueISO);
    if (!formatted) return { text: "No due date set", subtext: "", subClass: "" };

    if (project.status === "completed") {
        return { text: formatted, subtext: "Completed", subClass: "" };
    }

    const due = new Date(`${String(dueISO).slice(0, 10)}T00:00:00`);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diffDays = Math.round((due - today) / 86400000);

    if (diffDays < 0) {
        return { text: formatted, subtext: `${Math.abs(diffDays)} days overdue`, subClass: "project-due-overdue" };
    }
    if (diffDays <= 7) {
        return { text: formatted, subtext: `${diffDays} days left`, subClass: "project-due-soon" };
    }
    return { text: formatted, subtext: `${diffDays} days left`, subClass: "" };
}

function computeSchedulePace(project) {
    const statusKey = project.status || "onboarding";
    if (statusKey !== "active" && statusKey !== "onboarding") return null;

    const sched = projectSchedules.get(project.id);
    if (sched && sched.hasPlan) {
        if (sched.daysBehind > 0) return { label: "Behind", cls: "behind" };
        if (sched.daysBehind < 0) return { label: "Ahead of Schedule", cls: "ahead" };
        return { label: "On Time", cls: "on-time" };
    }
    if (sched && sched.hasTasks) return null;
    if (!project.due_date) return null;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const due = new Date(`${project.due_date}T00:00:00`);
    if (Number.isNaN(due.getTime())) return null;

    const progress = Math.max(0, Math.min(100, Number(project.progress_percent) || 0));

    if (due < today && progress < 100) {
        return { label: "Behind", cls: "behind" };
    }

    const created = project.created_at ? new Date(project.created_at) : null;
    if (!created || Number.isNaN(created.getTime())) {
        return due < today ? { label: "Behind", cls: "behind" } : { label: "On Time", cls: "on-time" };
    }
    created.setHours(0, 0, 0, 0);

    const totalDays = (due - created) / 86400000;
    const elapsedDays = (today - created) / 86400000;

    if (totalDays <= 0) {
        return due < today ? { label: "Behind", cls: "behind" } : { label: "On Time", cls: "on-time" };
    }

    const expectedProgress = Math.max(0, Math.min(100, (elapsedDays / totalDays) * 100));
    const delta = progress - expectedProgress;

    if (delta >= 10) return { label: "Ahead of Schedule", cls: "ahead" };
    if (delta <= -10) return { label: "Behind", cls: "behind" };
    return { label: "On Time", cls: "on-time" };
}

function projectManagerInitials(name) {
    const words = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!words.length) return "—";
    return words.length >= 2
        ? `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase()
        : words[0].substring(0, 2).toUpperCase();
}

function computeProjectCompleteness(project) {
    return window.ProjectFields.computeCompleteness(project);
}

function anyProjectOverlayOpen() {
    return [
        "projectWizardModalOverlay",
        "deleteProjectConfirmOverlay",
        "projectQuickEditOverlay"
    ].some(id => {
        const el = document.getElementById(id);
        return el && !el.classList.contains("hidden");
    });
}

let projectSchedules = new Map();
let projectMoney = new Map();

async function loadProjectMoney(projects) {
    const out = new Map();
    const ids = projects.map(p => p.id);
    if (!ids.length) return out;
    const sb = window.supabaseClient;
    const [inv, vpo] = await Promise.all([
        sb.from("project_invoices").select("project_id, total_due").in("project_id", ids),
        sb.from("vpos").select("project_id, price").in("project_id", ids)
    ]);
    const sum = (rows, key) => {
        const m = new Map();
        (rows || []).forEach(r => m.set(r.project_id, (m.get(r.project_id) || 0) + (Number(r[key]) || 0)));
        return m;
    };
    const spent = sum(inv.data, "total_due");
    const vpos = sum(vpo.data, "price");
    projects.forEach(p => {
        const original = p.contract_value == null ? null : Number(p.contract_value) || 0;
        const vpoTotal = vpos.get(p.id) || 0;
        out.set(p.id, {
            contract: original == null ? null : original + vpoTotal,
            original,
            vpoTotal,
            spent: spent.get(p.id) || 0
        });
    });
    return out;
}

async function loadProjects() {
    const loadingState = document.getElementById("projectLoadingState");
    const emptyState = document.getElementById("projectEmptyState");
    const grid = document.getElementById("projectsGrid");

    if (!window.supabaseClient) {
        console.error("Supabase client not ready yet");
        return;
    }

    if (loadingState) loadingState.style.display = "block";
    if (emptyState) emptyState.style.display = "none";

    const { data, error } = await window.supabaseClient
        .from(PROJECTS_READ_VIEW)
        .select("*")
        .order("name", { ascending: true });

    if (loadingState) loadingState.style.display = "none";

    if (error) {
        console.error("Failed to load projects:", error);
        setProjectPageMessage("Couldn't load projects. The projects table may not be set up yet — run SQL FILES/supabase-projects-setup.sql (and supabase-projects-status-fields-setup.sql) in Supabase, then refresh.", "error");
        return;
    }

    allProjects = data || [];

    projectSchedules = new Map();
    if (window.ProjectMetrics && allProjects.length) {
        try { projectSchedules = await window.ProjectMetrics.loadScheduleForProjects(allProjects); }
        catch (e) { console.warn("Couldn't load timeline numbers for the cards:", e); }
        try { projectMoney = await loadProjectMoney(allProjects); }
        catch (e) { console.warn("Couldn't load invoice / VPO totals for the cards:", e); }
    }

    if (allProjects.length === 0) {
        if (emptyState) emptyState.style.display = "block";
        if (grid) grid.innerHTML = "";
        renderProjectStatsBar([]);
        renderProjectTabCounts([]);
        renderProjectPagination(0);
        return;
    }

    refreshProjectsView();
}

function renderProjectStatsBar(projects) {
    const byStatus = (key) => projects.filter(p => (p.status || "onboarding") === key).length;
    const nonArchived = projects.filter(p => (p.status || "onboarding") !== "archived");
    const totalValue = nonArchived.reduce((sum, p) => sum + (Number(p.contract_value) || 0), 0);

    const setText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    };

    setText("projectStatTotal", String(nonArchived.length));
    setText("projectStatActive", String(byStatus("active")));
    setText("projectStatOnboarding", String(byStatus("onboarding")));
    setText("projectStatCompleted", String(byStatus("completed")));
    setText("projectStatValue", formatProjectValue(totalValue));

    const active = projects.filter(p => (p.status || "onboarding") === "active");
    const contract = active.reduce((sum, p) => {
        const m = projectMoney.get(p.id);
        return sum + (m && m.contract != null ? m.contract : (Number(p.contract_value) || 0));
    }, 0);
    const behind = active.filter(p => { const s = projectSchedules.get(p.id); return s && s.hasPlan && s.daysBehind > 0; }).length;
    const bits = [`${active.length} active`];
    if (contract) bits.push(`${formatProjectValue(contract)} under contract`);
    bits.push(behind ? `${behind} behind plan` : "none behind plan");
    setText("projectSummaryLine", projects.length ? bits.join(" · ") : "No projects yet");
}

function renderProjectTabCounts(projects) {
    const setText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    };

    setText("projectTabCountAll", String(projects.filter(p => (p.status || "onboarding") !== "archived").length));
    Object.entries(PROJECT_STATUS_META).forEach(([key, meta]) => {
        setText(meta.tabCountId, String(projects.filter(p => (p.status || "onboarding") === key).length));
    });
}

function filterProjectsForGrid() {
    const searchInput = document.getElementById("projectSearchInput");
    const query = (searchInput ? searchInput.value.trim().toLowerCase() : "");

    return allProjects.filter(project => {
        const status = project.status || "onboarding";
        if (projectActiveTab === "all") {
            if (status === "archived") return false;
        } else if (status !== projectActiveTab) {
            return false;
        }
        if (!query) return true;
        const haystack = [
            project.name, project.site_address, project.site_city, project.site_state,
            project.gc_name, project.project_manager_name
        ].filter(Boolean).join(" ").toLowerCase();
        return haystack.includes(query);
    });
}

function sortProjectsByDueDate(projects) {
    const dueOf = p => (projectSchedules.get(p.id) || {}).finishDate || p.due_date || null;
    return [...projects].sort((a, b) => {
        const da = dueOf(a), db = dueOf(b);
        if (!da && !db) return 0;
        if (!da) return 1;
        if (!db) return -1;
        return String(da).localeCompare(String(db));
    });
}

function refreshProjectsView() {
    renderProjectStatsBar(allProjects);
    renderProjectTabCounts(allProjects);

    const filtered = sortProjectsByDueDate(filterProjectsForGrid());
    const noResultsState = document.getElementById("projectNoResultsState");

    const totalPages = Math.max(1, Math.ceil(filtered.length / projectPageSize));
    if (projectCurrentPage > totalPages) projectCurrentPage = totalPages;
    if (projectCurrentPage < 1) projectCurrentPage = 1;

    const startIndex = (projectCurrentPage - 1) * projectPageSize;
    const pageItems = filtered.slice(startIndex, startIndex + projectPageSize);

    renderProjectCards(pageItems);
    renderProjectPagination(filtered.length);

    if (noResultsState) {
        noResultsState.style.display = (allProjects.length > 0 && filtered.length === 0) ? "block" : "none";
    }
}

function pgShortMoney(n) {
    if (n == null) return "—";
    const v = Number(n) || 0;
    if (Math.abs(v) >= 1e6) return `$${(v / 1e6).toFixed(2).replace(/\.?0+$/, "")}M`;
    if (Math.abs(v) >= 1e3) return `$${(v / 1e3).toFixed(v >= 1e5 ? 0 : 1).replace(/\.0$/, "")}k`;
    return `$${Math.round(v).toLocaleString()}`;
}

function pgFullMoney(n) {
    return `$${(Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

function pgMonthYear(iso) {
    if (!iso) return "—";
    const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
    return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

function pgPace(project, sched) {
    const status = project.status || "onboarding";
    if (status === "completed" || status === "archived") return null;
    if (status === "on_hold") return { text: "Paused", cls: "muted" };
    if (sched && sched.hasPlan) {
        const d = sched.daysBehind;
        if (d > 0) return { text: `${d} day${d === 1 ? "" : "s"} behind`, cls: "behind" };
        if (d < 0) return { text: `${-d} day${d === -1 ? "" : "s"} ahead`, cls: "good" };
        return { text: "On plan", cls: "good" };
    }
    if (sched && sched.hasTasks) return { text: "No plan locked", cls: "muted" };
    const old = computeSchedulePace(project);
    return old ? { text: old.label, cls: old.cls === "behind" ? "behind" : "good" } : null;
}

function renderProjectCards(projects) {
    const grid = document.getElementById("projectsGrid");
    if (!grid) return;

    const canEdit = projectsCan("projects.edit");
    grid.innerHTML = "";

    projects.forEach(project => {
        const statusKey = project.status || "onboarding";
        const statusMeta = PROJECT_STATUS_META[statusKey] || PROJECT_STATUS_META.onboarding;
        const sched = projectSchedules.get(project.id);
        const money = projectMoney.get(project.id) || { contract: project.contract_value, spent: 0 };
        const progress = sched && sched.hasTasks
            ? sched.percentDone
            : Math.max(0, Math.min(100, Number(project.progress_percent) || 0));
        const pace = pgPace(project, sched);
        const finish = (sched && sched.finishDate) || project.due_date || null;
        const overdue = sched && Array.isArray(sched.overdue) ? sched.overdue.length : 0;
        const pmName = project.project_manager_name || "Unassigned";
        const address = formatSiteAddress(project);
        const cover = project.cover_photo_url
            ? ` style="background-image:url('${project.cover_photo_url.replace(/'/g, "%27")}')"`
            : "";
        const showItems = statusKey === "active" || statusKey === "onboarding";

        const card = document.createElement("div");
        card.className = `pg-card pg-card--${statusKey}`;
        card.dataset.projectId = project.id;
        card.setAttribute("role", "link");
        card.tabIndex = 0;
        card.setAttribute("aria-label", `Open ${project.name || "project"}`);

        card.innerHTML = `
            <span class="pg-card-sheen" aria-hidden="true"></span>
            <div class="pg-cover ${project.cover_photo_url ? "" : "pg-cover--empty"}"${cover}>
                <button type="button" class="pg-glass-tag pg-glass-tag--${statusKey} project-status-badge" data-id="${project.id}" title="Update status">${escapeHtmlProject(statusMeta.label)}</button>
                ${pace ? `<span class="pg-glass-tag pg-pace--${pace.cls}">${escapeHtmlProject(pace.text)}</span>` : ""}
                ${canEdit ? `<button type="button" class="pg-glass-icon project-edit-btn" data-id="${project.id}" aria-label="Edit project"><span class="project-edit-icon"></span></button>` : ""}
            </div>
            <div class="pg-body">
                <div>
                    <p class="pg-name">${escapeHtmlProject(project.name || "Untitled project")}</p>
                    <p class="pg-meta">${escapeHtmlProject([project.project_code, address].filter(Boolean).join(" · ") || "No site address on file")}</p>
                </div>
                <div>
                    <div class="pg-progress-head"><span>Progress</span><strong>${progress}%</strong></div>
                    <div class="pg-progress"><span style="width:${progress}%"></span></div>
                </div>
                <div class="pg-stats">
                    <div><p>Contract</p><strong>${pgShortMoney(money.contract)}</strong>${money.vpoTotal && money.original != null
                        ? `<span class="pg-contract-note" title="Original contract ${pgFullMoney(money.original)} + VPOs ${pgFullMoney(money.vpoTotal)} = ${pgFullMoney(money.contract)}">${pgShortMoney(money.original)} original<br>+ ${pgShortMoney(money.vpoTotal)} VPOs</span>` : ""}</div>
                    <div><p>Spent</p><strong>${pgShortMoney(money.spent)}</strong></div>
                    <div><p>Finish</p><strong>${escapeHtmlProject(pgMonthYear(finish))}</strong></div>
                </div>
                <div class="pg-foot">
                    <span class="pg-pm"><span class="pg-avatar">${projectManagerInitials(project.project_manager_name)}</span>${escapeHtmlProject(pmName)}</span>
                    ${showItems ? `<span class="pg-items ${overdue >= 3 ? "pg-items--bad" : overdue ? "pg-items--warn" : ""}">${overdue ? `${overdue} overdue` : "On track"}</span>` : ""}
                </div>
            </div>
        `;

        grid.appendChild(card);
    });

    const open = (card) => {
        const id = card.dataset.projectId;
        if (id) window.location.href = `/pages/projects.html?id=${encodeURIComponent(id)}`;
    };
    grid.querySelectorAll(".pg-card").forEach(card => {
        card.addEventListener("click", (event) => {
            if (event.target.closest(".project-edit-btn") || event.target.closest(".project-status-badge")) return;
            open(card);
        });
        card.addEventListener("keydown", (event) => {
            if (event.target === card && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); open(card); }
        });
    });

    grid.querySelectorAll(".project-edit-btn").forEach(btn => {
        btn.addEventListener("click", (event) => {
            event.stopPropagation();
            const project = allProjects.find(p => String(p.id) === String(btn.dataset.id));
            if (project) openProjectWizard(project);
        });
    });

    grid.querySelectorAll(".project-status-badge").forEach(btn => {
        btn.addEventListener("click", (event) => {
            event.stopPropagation();
            const project = allProjects.find(p => String(p.id) === String(btn.dataset.id));
            if (project) openProjectQuickEdit(project);
        });
    });
}

function renderProjectPagination(filteredCount) {
    const wrap = document.getElementById("projectPagination");
    const summary = document.getElementById("projectPaginationSummary");
    const pageNumbers = document.getElementById("projectPageNumbers");
    const prevBtn = document.getElementById("projectPrevPageBtn");
    const nextBtn = document.getElementById("projectNextPageBtn");
    if (!wrap || !summary || !pageNumbers || !prevBtn || !nextBtn) return;

    if (filteredCount === 0) {
        wrap.style.display = "none";
        return;
    }
    wrap.style.display = "flex";

    const totalPages = Math.max(1, Math.ceil(filteredCount / projectPageSize));
    const startIndex = (projectCurrentPage - 1) * projectPageSize;
    const endIndex = Math.min(filteredCount, startIndex + projectPageSize);

    summary.textContent = `Showing ${startIndex + 1} to ${endIndex} of ${filteredCount} projects`;

    prevBtn.disabled = projectCurrentPage <= 1;
    nextBtn.disabled = projectCurrentPage >= totalPages;

    pageNumbers.innerHTML = "";
    for (let page = 1; page <= totalPages; page++) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `project-page-number ${page === projectCurrentPage ? "active" : ""}`;
        btn.textContent = String(page);
        btn.addEventListener("click", () => {
            projectCurrentPage = page;
            refreshProjectsView();
        });
        pageNumbers.appendChild(btn);
    }
}

function initProjectViewToggle() {
    const grid = document.getElementById("projectsGrid");
    const toggle = document.getElementById("projectViewToggle");
    const cardBtn = document.getElementById("projectCardViewBtn");
    const listBtn = document.getElementById("projectListViewBtn");
    if (!grid || !toggle || !cardBtn || !listBtn) return;

    function setView(view) {
        const isList = view === "list";
        grid.classList.toggle("workbook-grid--list", isList);
        toggle.classList.toggle("view-toggle--list", isList);
        cardBtn.classList.toggle("active", !isList);
        listBtn.classList.toggle("active", isList);
        cardBtn.setAttribute("aria-pressed", String(!isList));
        listBtn.setAttribute("aria-pressed", String(isList));
    }

    cardBtn.addEventListener("click", () => setView("card"));
    listBtn.addEventListener("click", () => setView("list"));
}

function initProjectTabs() {
    const tabsWrap = document.getElementById("projectTabs");
    if (!tabsWrap) return;

    tabsWrap.querySelectorAll(".dash-tab").forEach(btn => {
        btn.addEventListener("click", () => {
            tabsWrap.querySelectorAll(".dash-tab").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            projectActiveTab = btn.dataset.status;
            projectCurrentPage = 1;
            refreshProjectsView();
        });
    });
}

function openProjectQuickEdit(project) {
    if (!projectsCan("projects.edit")) return;

    projectQuickEditId = project.id;
    projectQuickEditFromStatus = project.status || "onboarding";

    document.getElementById("projectQuickEditName").textContent = project.name || "Untitled project";
    document.getElementById("projectQuickEditStatus").value = project.status || "onboarding";

    const messageEl = document.getElementById("projectQuickEditMessage");
    if (messageEl) { messageEl.textContent = ""; messageEl.className = "auth-message"; }

    document.getElementById("projectQuickEditOverlay").classList.remove("hidden");
    document.body.classList.add("popup-active");
}

function closeProjectQuickEdit() {
    document.getElementById("projectQuickEditOverlay").classList.add("hidden");
    projectQuickEditId = null;
    if (!anyProjectOverlayOpen()) document.body.classList.remove("popup-active");
}

async function saveProjectQuickEdit() {
    if (!projectQuickEditId) return;

    const saveBtn = document.getElementById("projectQuickEditSaveBtn");
    const messageEl = document.getElementById("projectQuickEditMessage");

    if (!projectsCan("projects.edit")) {
        if (messageEl) { messageEl.textContent = "You don't have permission to do this."; messageEl.className = "auth-message error"; }
        return;
    }

    const nextStatus = document.getElementById("projectQuickEditStatus").value;
    if (projectQuickEditFromStatus === "archived" && nextStatus !== "archived") {
        const { data: canReopen } = await window.supabaseClient.rpc("project_can_reopen", { p_project_id: projectQuickEditId });
        if (canReopen !== true) {
            if (messageEl) { messageEl.textContent = "This project is archived. Only the project manager can reopen it."; messageEl.className = "auth-message error"; }
            return;
        }
    }

    if (saveBtn) saveBtn.disabled = true;
    if (messageEl) { messageEl.textContent = "Saving…"; messageEl.className = "auth-message"; }

    const staff = currentStaffInfo();
    const payload = {
        status: document.getElementById("projectQuickEditStatus").value,
        updated_by_id: staff.id,
        updated_by_name: staff.name
    };

    try {
        const { error } = await window.supabaseClient
            .from(PROJECTS_TABLE)
            .update(payload)
            .eq("id", projectQuickEditId);

        if (error) throw error;

        closeProjectQuickEdit();
        setProjectPageMessage("Project updated.", "success");
        await loadProjects();

    } catch (error) {
        console.error("Failed to save project tracking info:", error);
        if (messageEl) { messageEl.textContent = "Something went wrong saving this. Please try again."; messageEl.className = "auth-message error"; }
    } finally {
        if (saveBtn) saveBtn.disabled = false;
    }
}

function fieldDisplayValue(value) {
    return (value === null || value === undefined) ? "" : value;
}

function wizardFieldHtml(field, state) {
    const value = state.values[field.name];

    if (field.type === "textarea") {
        return `
            <label class="auth-field">
                ${escapeHtmlProject(field.label)}
                <textarea name="${field.name}" placeholder="${escapeHtmlProject(field.placeholder || "")}" autocomplete="off" data-lpignore="true" data-1p-ignore autocorrect="off" spellcheck="false">${escapeHtmlProject(fieldDisplayValue(value))}</textarea>
            </label>
        `;
    }

    if (field.type === "select") {
        const options = field.options.map(opt => {
            const optValue = typeof opt === "object" ? opt.value : opt;
            const optLabel = typeof opt === "object" ? opt.label : opt;
            return `<option value="${escapeHtmlProject(optValue)}" ${value === optValue ? "selected" : ""}>${escapeHtmlProject(optLabel)}</option>`;
        }).join("");
        return `
            <label class="auth-field">
                ${escapeHtmlProject(field.label)}
                <select name="${field.name}" autocomplete="off">
                    ${field.noBlankOption ? "" : `<option value="" ${!value ? "selected" : ""}>—</option>`}
                    ${options}
                </select>
            </label>
        `;
    }

    if (field.type === "file") {
        const existingPath = state.values[field.pathField];
        const pendingFile = state.pendingFiles[field.name];
        let note = "";
        if (pendingFile) {
            note = `<p class="wizard-file-existing-note">Selected: ${escapeHtmlProject(pendingFile.name)} (will upload on save)</p>`;
        } else if (existingPath) {
            if (field.publicBucket) {
                const fileName = existingPath.split("/").pop();
                note = `<p class="wizard-file-existing-note">On file: <a href="#" class="wizard-preview-url-link" data-url="${escapeHtmlProject(existingPath)}" data-name="${escapeHtmlProject(fileName)}">${escapeHtmlProject(fileName)}</a>. Choosing a new file replaces it.</p>`;
            } else {
                const fileName = existingPath.split("/").pop();
                note = `<p class="wizard-file-existing-note">On file: ${escapeHtmlProject(fileName)} — <a href="#" class="wizard-view-file-link" data-path="${escapeHtmlProject(existingPath)}">view</a>. Choosing a new file replaces it.</p>`;
            }
        }
        return `
            <label class="auth-field">
                ${escapeHtmlProject(field.label)}
                <input type="file" name="${field.name}" accept="${field.accept || ""}">
            </label>
            ${note}
        `;
    }

    const extraAttrs = [
        field.maxlength ? `maxlength="${field.maxlength}"` : "",
        field.uppercase ? `style="text-transform:uppercase;"` : ""
    ].filter(Boolean).join(" ");

    const noAutofillAttrs = `autocomplete="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore`;

    if (field.addressLookup) {
        return `
            <label class="auth-field address-autocomplete-field">
                ${escapeHtmlProject(field.label)}
                <input type="text" name="${field.name}" value="${escapeHtmlProject(fieldDisplayValue(value))}" placeholder="${escapeHtmlProject(field.placeholder || "")}" ${noAutofillAttrs} ${extraAttrs}>
                <div class="address-suggestions hidden" id="addressSuggestions-${field.name}"></div>
            </label>
        `;
    }

    return `
        <label class="auth-field">
            ${escapeHtmlProject(field.label)}
            <input type="${field.type}" name="${field.name}" value="${escapeHtmlProject(fieldDisplayValue(value))}" placeholder="${escapeHtmlProject(field.placeholder || "")}" ${noAutofillAttrs} ${extraAttrs}>
        </label>
    `;
}

function renderWizardStep() {
    const state = projectWizardState;
    if (!state) return;

    const step = WIZARD_STEPS[state.stepIndex];
    const isFirst = state.stepIndex === 0;
    const isLast = state.stepIndex === WIZARD_STEPS.length - 1;

    document.getElementById("projectWizardTitle").textContent = state.id ? "Edit Project" : "New Project Onboarding";
    document.getElementById("projectWizardStepLabel").textContent = `Step ${state.stepIndex + 1} of ${WIZARD_STEPS.length}`;

    const bodyEl = document.getElementById("projectWizardStepBody");
    const fieldsHtml = step.fields.map(field => wizardFieldHtml(field, state)).join("");
    const fieldsBlock = step.layout === "contact"
        ? `<div class="wizard-contact-block"><div class="wizard-contact-block-label">${escapeHtmlProject(step.title)}</div>${fieldsHtml}</div>`
        : `<div class="wizard-field-grid">${fieldsHtml}</div>`;

    bodyEl.innerHTML = `
        <div class="wizard-step-header">
            <span class="wizard-step-number">${state.stepIndex + 1}</span>
            <div>
                <h3 class="wizard-step-header-title">${escapeHtmlProject(step.title)}</h3>
                ${step.hint ? `<p class="wizard-step-header-hint">${escapeHtmlProject(step.hint)}</p>` : ""}
            </div>
        </div>
        ${fieldsBlock}
    `;

    bodyEl.querySelectorAll(".wizard-view-file-link").forEach(link => {
        link.addEventListener("click", (event) => {
            event.preventDefault();
            viewProjectFile(link.dataset.path);
        });
    });
    bodyEl.querySelectorAll(".wizard-preview-url-link").forEach(link => {
        link.addEventListener("click", (event) => {
            event.preventDefault();
            window.FilePreview.open({ name: link.dataset.name, url: link.dataset.url });
        });
    });

    attachAddressAutocomplete();

    const progressEl = document.getElementById("projectWizardProgress");
    progressEl.innerHTML = WIZARD_STEPS.map((wizardStep, i) => {
        const cls = i < state.stepIndex ? "is-complete" : (i === state.stepIndex ? "is-current" : "");
        return `<div
            class="wizard-progress-dot ${cls}"
            data-step-index="${i}"
            role="button"
            tabindex="0"
            title="Step ${i + 1}: ${escapeHtmlProject(wizardStep.title)}"
        ></div>`;
    }).join("");

    progressEl.querySelectorAll(".wizard-progress-dot").forEach(dot => {
        const targetIndex = Number(dot.dataset.stepIndex);

        dot.addEventListener("click", () => wizardGoToStep(targetIndex));

        dot.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            wizardGoToStep(targetIndex);
        });

        dot.addEventListener("mouseenter", () => {
            progressEl.querySelectorAll(".wizard-progress-dot").forEach(other => {
                other.classList.toggle(
                    "wizard-progress-dot--dimmed",
                    Number(other.dataset.stepIndex) < targetIndex
                );
            });
        });

        dot.addEventListener("mouseleave", () => {
            progressEl.querySelectorAll(".wizard-progress-dot").forEach(other => {
                other.classList.remove("wizard-progress-dot--dimmed");
            });
        });
    });

    document.getElementById("projectWizardCancelBtn").style.display = isFirst ? "" : "none";
    document.getElementById("projectWizardBackBtn").style.display = isFirst ? "none" : "";
    document.getElementById("projectWizardNextBtn").textContent = isLast ? "Finish" : "Next";
    document.getElementById("deleteProjectBtn").style.display = (state.id && projectsCan("projects.delete")) ? "block" : "none";

    setWizardMessage("", "");
}

function collectCurrentStepInputs() {
    const state = projectWizardState;
    if (!state) return;

    const step = WIZARD_STEPS[state.stepIndex];
    const bodyEl = document.getElementById("projectWizardStepBody");

    step.fields.forEach(field => {
        if (field.type === "file") {
            const input = bodyEl.querySelector(`[name="${field.name}"]`);
            if (input && input.files && input.files.length) {
                state.pendingFiles[field.name] = input.files[0];
            }
            return;
        }

        const input = bodyEl.querySelector(`[name="${field.name}"]`);
        if (!input) return;

        let value = input.value.trim();
        if (field.uppercase) value = value.toUpperCase();
        state.values[field.name] = value || null;
    });
}

function openProjectWizard(project) {
    if (!projectsCan(project ? "projects.edit" : "projects.create")) return;

    const values = {};
    WIZARD_STEPS.forEach(step => {
        step.fields.forEach(field => {
            if (field.type === "file") {
                values[field.pathField] = project ? project[field.pathField] ?? null : null;
            } else {
                const fallback = field.default !== undefined ? field.default : null;
                values[field.name] = project ? project[field.name] ?? fallback : fallback;
            }
        });
    });

    projectWizardState = {
        id: project ? project.id : null,
        stepIndex: 0,
        values,
        pendingFiles: {}
    };

    renderWizardStep();

    document.getElementById("projectWizardModalOverlay").classList.remove("hidden");
    document.body.classList.add("popup-active");
}

function closeProjectWizard() {
    document.getElementById("projectWizardModalOverlay").classList.add("hidden");
    projectWizardState = null;
    if (!anyProjectOverlayOpen()) document.body.classList.remove("popup-active");
}

function wizardGoBack() {
    if (!projectWizardState || projectWizardState.stepIndex === 0) return;
    collectCurrentStepInputs();
    projectWizardState.stepIndex--;
    renderWizardStep();
}

function wizardGoToStep(index) {
    if (!projectWizardState) return;
    if (index < 0 || index >= WIZARD_STEPS.length) return;
    if (index === projectWizardState.stepIndex) return;
    collectCurrentStepInputs();
    projectWizardState.stepIndex = index;
    renderWizardStep();
}

function wizardSkipStep() {
    if (!projectWizardState) return;
    if (projectWizardState.stepIndex === WIZARD_STEPS.length - 1) {
        finishProjectWizard();
        return;
    }
    projectWizardState.stepIndex++;
    renderWizardStep();
}

function wizardGoNext() {
    if (!projectWizardState) return;
    collectCurrentStepInputs();
    if (projectWizardState.stepIndex === WIZARD_STEPS.length - 1) {
        finishProjectWizard();
        return;
    }
    projectWizardState.stepIndex++;
    renderWizardStep();
}

async function wizardSaveAndFinishLater() {
    if (!projectWizardState) return;
    collectCurrentStepInputs();
    await saveProjectFromWizard("Project saved. Pick up where you left off anytime from its card.");
}

async function finishProjectWizard() {
    const isNew = !projectWizardState.id;
    const savedId = await saveProjectFromWizard(isNew ? "Project created." : "Project updated.");
    if (!isNew || !savedId) return;
    const { error } = await window.supabaseClient.from("project_setups").select("project_id").limit(1);
    if (!error) window.location.href = `/pages/project-setup.html?id=${encodeURIComponent(savedId)}`;
}

async function uploadProjectFile(projectId, file, existingValue, options = {}) {
    return window.ProjectFields.uploadFile(projectId, file, existingValue, options);
}

async function viewProjectFile(filePath) {
    if (!window.supabaseClient || !filePath) return;
    window.FilePreview.open({
        name: String(filePath).split("/").pop().replace(/^\d{10,}-/, ""),
        getUrl: async () => {
            const { data, error } = await window.supabaseClient.storage.from(PROJECT_DOCS_BUCKET).createSignedUrl(filePath, 60 * 5);
            if (error || !data?.signedUrl) throw error || new Error("no url");
            return data.signedUrl;
        },
    });
}

async function saveProjectFromWizard(successMessage) {
    const state = projectWizardState;
    if (!state) return;

    const nextBtn = document.getElementById("projectWizardNextBtn");
    const saveLaterBtn = document.getElementById("projectWizardSaveLaterBtn");

    if (!projectsCan(state.id ? "projects.edit" : "projects.create")) {
        setWizardMessage("You don't have permission to do this.", "error");
        return;
    }

    [nextBtn, saveLaterBtn].forEach(btn => { if (btn) btn.disabled = true; });
    setWizardMessage("Saving…", "");

    try {
        const staff = currentStaffInfo();

        const payload = { ...state.values };
        if (!payload.name) payload.name = "Untitled Project";

        let savedId = state.id;

        if (savedId) {
            const { error } = await window.supabaseClient
                .from(PROJECTS_TABLE)
                .update(payload)
                .eq("id", savedId);
            if (error) throw error;
        } else {
            payload.created_by_id = staff.id;
            payload.created_by_name = staff.name;
            const { data, error } = await window.supabaseClient
                .from(PROJECTS_TABLE)
                .insert(payload)
                .select()
                .single();
            if (error) throw error;
            savedId = data.id;
            state.id = savedId;
        }

        const fileUpdates = {};
        for (const step of WIZARD_STEPS) {
            for (const field of step.fields) {
                if (field.type !== "file") continue;
                const file = state.pendingFiles[field.name];
                if (!file) continue;
                const newValue = await uploadProjectFile(savedId, file, state.values[field.pathField], {
                    bucket: field.bucket,
                    publicBucket: field.publicBucket
                });
                fileUpdates[field.pathField] = newValue;
                state.values[field.pathField] = newValue;
            }
        }

        if (Object.keys(fileUpdates).length) {
            const { error } = await window.supabaseClient
                .from(PROJECTS_TABLE)
                .update(fileUpdates)
                .eq("id", savedId);
            if (error) throw error;
        }

        closeProjectWizard();
        setProjectPageMessage(successMessage, "success");
        await loadProjects();
        return savedId;

    } catch (error) {
        console.error("Failed to save project:", error);
        setWizardMessage("Something went wrong saving this project. Please try again.", "error");
    } finally {
        [nextBtn, saveLaterBtn].forEach(btn => { if (btn) btn.disabled = false; });
    }
}

function deleteProjectConfirmNameMatches() {
    const expected = (projectWizardState && projectWizardState.values && projectWizardState.values.name) || "";
    const typed = document.getElementById("deleteProjectConfirmNameInput").value;
    return expected.length > 0 && typed.trim() === expected;
}

function deleteProjectConfirmReady() {
    return deleteProjectConfirmNameMatches()
        && document.getElementById("deleteProjectConfirmUnderstandCheckbox").checked;
}

function updateDeleteProjectConfirmBtnState() {
    document.getElementById("confirmDeleteProjectBtn").disabled = !deleteProjectConfirmReady();
}

function openDeleteProjectConfirm() {
    if (!projectWizardState || !projectWizardState.id) return;
    if (!projectsCan("projects.delete")) return;
    const name = (projectWizardState.values && projectWizardState.values.name) || "this project";
    document.getElementById("deleteProjectConfirmName").textContent = name;
    const input = document.getElementById("deleteProjectConfirmNameInput");
    input.value = "";
    document.getElementById("deleteProjectConfirmUnderstandCheckbox").checked = false;
    document.getElementById("deleteProjectConfirmMessage").textContent = "";
    document.getElementById("deleteProjectConfirmOverlay").classList.remove("hidden");
    updateDeleteProjectConfirmBtnState();
    input.focus();
}

function closeDeleteProjectConfirm() {
    document.getElementById("deleteProjectConfirmOverlay").classList.add("hidden");
    if (!anyProjectOverlayOpen()) document.body.classList.remove("popup-active");
}

async function listStorageFolderRecursive(bucket, folder) {
    const files = [];
    const queue = [folder];
    while (queue.length) {
        const dir = queue.shift();
        for (let offset = 0; ; offset += 1000) {
            const { data, error } = await window.supabaseClient.storage.from(bucket)
                .list(dir, { limit: 1000, offset });
            if (error) throw error;
            (data || []).forEach(item => {
                const full = `${dir}/${item.name}`;
                if (item.id === null) queue.push(full); else files.push(full);
            });
            if (!data || data.length < 1000) break;
        }
    }
    return files;
}

async function confirmDeleteProject() {
    if (!projectWizardState || !projectWizardState.id) return;
    if (!projectsCan("projects.delete")) return;
    if (!deleteProjectConfirmReady()) return;

    const confirmBtn = document.getElementById("confirmDeleteProjectBtn");
    confirmBtn.disabled = true;

    try {
        const projectId = projectWizardState.id;

        const { data: irRows } = await window.supabaseClient
            .from("incident_reports")
            .select("id")
            .eq("project_id", projectId);
        const irIds = (irRows || []).map(r => r.id);

        const { error } = await window.supabaseClient
            .from(PROJECTS_TABLE)
            .delete()
            .eq("id", projectId);

        if (error) throw error;

        const targets = [
            [PROJECT_DOCS_BUCKET, projectId],
            ["project-covers", projectId],
            ...irIds.map(id => ["incident-report-attachments", id]),
        ];
        let failed = 0;
        for (const [bucket, folder] of targets) {
            try {
                const paths = await listStorageFolderRecursive(bucket, folder);
                for (let i = 0; i < paths.length; i += 100) {
                    const { error: rmErr } = await window.supabaseClient.storage.from(bucket).remove(paths.slice(i, i + 100));
                    if (rmErr) throw rmErr;
                }
            } catch (err) {
                failed++;
                console.warn(`Couldn't remove project files from ${bucket}/${folder}: ${(err && err.message) || err}`);
            }
        }

        closeDeleteProjectConfirm();
        closeProjectWizard();
        setProjectPageMessage(
            failed ? "Project deleted, but some of its files couldn't be removed from storage." : "Project deleted.",
            failed ? "error" : "success"
        );
        await loadProjects();

    } catch (error) {
        const code = error && error.code;
        const message = (error && error.message) || String(error);
        const details = error && error.details;
        console.error(`Failed to delete project: [${code || "?"}] ${message}${details ? " — " + details : ""}`);

        const refTableMatch = details && details.match(/table "([^"]+)"/);
        document.getElementById("deleteProjectConfirmMessage").textContent = refTableMatch
            ? `Can't delete this project — it still has related records in "${refTableMatch[1]}" that are blocking the delete (error ${code}).`
            : "Something went wrong deleting this project. Please try again.";
        document.getElementById("deleteProjectConfirmMessage").className = "auth-message error";
    } finally {
        confirmBtn.disabled = false;
    }
}

document.addEventListener("DOMContentLoaded", () => {

    applyProjectPermissionsToUI();

    const addBtn = document.getElementById("addProjectBtn");
    if (addBtn) addBtn.addEventListener("click", () => openProjectWizard(null));

    const searchInput = document.getElementById("projectSearchInput");
    if (searchInput) searchInput.addEventListener("input", () => {
        projectCurrentPage = 1;
        refreshProjectsView();
    });

    initProjectViewToggle();
    initProjectTabs();

    const prevPageBtn = document.getElementById("projectPrevPageBtn");
    if (prevPageBtn) prevPageBtn.addEventListener("click", () => {
        if (projectCurrentPage > 1) { projectCurrentPage--; refreshProjectsView(); }
    });

    const nextPageBtn = document.getElementById("projectNextPageBtn");
    if (nextPageBtn) nextPageBtn.addEventListener("click", () => {
        projectCurrentPage++;
        refreshProjectsView();
    });

    const pageSizeSelect = document.getElementById("projectPageSizeSelect");
    if (pageSizeSelect) pageSizeSelect.addEventListener("change", () => {
        projectPageSize = Number(pageSizeSelect.value) || 6;
        projectCurrentPage = 1;
        refreshProjectsView();
    });

    const quickEditCancelBtn = document.getElementById("projectQuickEditCancelBtn");
    if (quickEditCancelBtn) quickEditCancelBtn.addEventListener("click", closeProjectQuickEdit);

    const quickEditSaveBtn = document.getElementById("projectQuickEditSaveBtn");
    if (quickEditSaveBtn) quickEditSaveBtn.addEventListener("click", saveProjectQuickEdit);

    const quickEditOverlay = document.getElementById("projectQuickEditOverlay");
    if (quickEditOverlay) {
        quickEditOverlay.addEventListener("click", (event) => {
            if (event.target === quickEditOverlay) closeProjectQuickEdit();
        });
    }

    const cancelBtn = document.getElementById("projectWizardCancelBtn");
    if (cancelBtn) cancelBtn.addEventListener("click", closeProjectWizard);

    const wizardOverlay = document.getElementById("projectWizardModalOverlay");
    if (wizardOverlay) {
        wizardOverlay.addEventListener("click", (event) => {
            if (event.target === wizardOverlay) closeProjectWizard();
        });
    }

    const backBtn = document.getElementById("projectWizardBackBtn");
    if (backBtn) backBtn.addEventListener("click", wizardGoBack);

    const skipBtn = document.getElementById("projectWizardSkipBtn");
    if (skipBtn) skipBtn.addEventListener("click", wizardSkipStep);

    const nextBtn = document.getElementById("projectWizardNextBtn");
    if (nextBtn) nextBtn.addEventListener("click", wizardGoNext);

    const saveLaterBtn = document.getElementById("projectWizardSaveLaterBtn");
    if (saveLaterBtn) saveLaterBtn.addEventListener("click", wizardSaveAndFinishLater);

    const deleteBtn = document.getElementById("deleteProjectBtn");
    if (deleteBtn) deleteBtn.addEventListener("click", openDeleteProjectConfirm);

    const cancelDeleteBtn = document.getElementById("cancelDeleteProjectBtn");
    if (cancelDeleteBtn) cancelDeleteBtn.addEventListener("click", closeDeleteProjectConfirm);

    const confirmDeleteBtn = document.getElementById("confirmDeleteProjectBtn");
    if (confirmDeleteBtn) confirmDeleteBtn.addEventListener("click", confirmDeleteProject);

    const deleteNameInput = document.getElementById("deleteProjectConfirmNameInput");
    if (deleteNameInput) deleteNameInput.addEventListener("input", updateDeleteProjectConfirmBtnState);

    const deleteUnderstandCheckbox = document.getElementById("deleteProjectConfirmUnderstandCheckbox");
    if (deleteUnderstandCheckbox) deleteUnderstandCheckbox.addEventListener("change", updateDeleteProjectConfirmBtnState);

    loadProjects().then(() => {
        const openWizardId = new URLSearchParams(window.location.search).get("openWizard");
        if (!openWizardId) return;

        const project = allProjects.find(p => String(p.id) === String(openWizardId));
        if (project) openProjectWizard(project);

        const url = new URL(window.location.href);
        url.searchParams.delete("openWizard");
        window.history.replaceState({}, "", url);
    });
});
