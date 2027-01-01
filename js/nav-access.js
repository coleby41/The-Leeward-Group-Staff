const NAV_ITEMS = [
    { key: "dashboard", selector: 'a[href="/pages/dashboard.html"]', permission: "general.view_dashboard", pageLabel: "Dashboard" },
    { key: "excel_workbook", selector: 'a[href="/pages/excel-workbook.html"]', permission: "general.view_excel_workbook_templates", pageLabel: "Excel Workbook Templates" },
    { key: "form_templates", selector: 'a[href="/pages/form-template.html"]', permission: "general.view_form_templates", pageLabel: "Form Templates" },
    { key: "personal_finance", selector: 'a[href="/pages/timesheet.html"]', permission: "general.view_personal_finance", pageLabel: "Personal Finance (Timesheet)" },
    { key: "vendor_contacts", selector: 'a[href="/pages/vendors.html"]', permission: "general.view_vendor_contacts", pageLabel: "Vendor Contacts" },
    { key: "company_files", selector: 'a[href="/pages/company-files.html"]', permission: "company_files.view", pageLabel: "Company Files" },
    { key: "payroll_tools", selector: 'a[href="/pages/payroll-tools.html"]', permission: "general.view_payroll_tools", pageLabel: "Payroll Tools" },
    { key: "manage_employees", selector: 'a[href="/pages/manage-employees.html"]', permission: "general.view_manage_employees", pageLabel: "Manage Employees" },
    { key: "create_account", selector: '.subnav a[href="/pages/admin-users.html"]', permission: "general.create_staff_account", pageLabel: "Create Account" },
    { key: "staff_users", selector: 'a[href="/pages/staff-users.html"]', permission: "general.view_staff_users", pageLabel: "Staff Users" },
    { key: "workgroups", selector: 'a[href="/pages/workgroups.html"]', permission: "general.manage_workgroups", pageLabel: "Workgroups" },
    { key: "vendor_settings", selector: 'a[href="/pages/vendor-settings.html"]', permission: "vendors.manage_portal_settings", pageLabel: "Vendor Settings" },
    { key: "help_builder", selector: 'a[href="/pages/help-center-builder.html"]', permission: "help.manage", pageLabel: "Vendor Help Center" },
    { key: "cost_codes", selector: 'a[href="/pages/cost-codes.html"]', permission: "cost_codes.view", pageLabel: "Cost Codes" },
    { key: "project_overview", selector: 'a[href="/pages/project-home.html"]', permission: "general.view_project_overview", pageLabel: "Project Overview" },
    { key: "incident_report", selector: 'a[href="/pages/incident-report.html"]', permission: null, pageLabel: "Incident Report" },
    { key: "account_activity", selector: 'a[href="/pages/account-activity.html"]', permission: null, pageLabel: "Account Activity" }
];

const PATH_TO_NAV_KEY = {
    "dashboard": "dashboard",
    "excel-workbook": "excel_workbook",
    "form-template": "form_templates",
    "timesheet": "personal_finance",
    "vendors": "vendor_contacts",
    "vendor-types": "vendor_contacts",
    "company-files": "company_files",
    "payroll-tools": "payroll_tools",
    "manage-employees": "manage_employees",
    "admin-users": "create_account",
    "staff-users": "staff_users",
    "workgroups": "workgroups",
    "vendor-settings": "vendor_settings",
    "help-center-builder": "help_builder",
    "cost-codes": "cost_codes",
    "project-home": "project_overview",
    "incident-report": "incident_report",
    "account-activity": "account_activity"
};

const PAGE_CONTENT_GATES = {
    payroll_tools: { contentId: "payrollToolsContent", restrictedId: "restrictedView" },
    manage_employees: { contentId: "manageEmployeesContent", restrictedId: "restrictedView" },
    vendor_settings: { contentId: "vendorSettingsContent", restrictedId: "restrictedView" },
    help_builder: { contentId: "helpBuilderContent", restrictedId: "restrictedView" },
    cost_codes: { contentId: "costCodesContent", restrictedId: "restrictedView" }
};

function navAccessCurrentFileName() {
    const lastSegment = decodeURIComponent(window.location.pathname.split("/").pop() || "");
    return lastSegment.replace(/\.html$/i, "");
}

function computeAccessibleKeys() {
    const keys = new Set();
    NAV_ITEMS.forEach(item => {
        if (!item.permission || window.Permissions.hasPermission(item.permission)) keys.add(item.key);
    });
    return keys;
}

function applyNavItemVisibility(keys) {
    NAV_ITEMS.forEach(item => {
        document.querySelectorAll(item.selector).forEach(el => {
            el.style.display = keys.has(item.key) ? "" : "none";
        });
    });
}

function applyGroupWrapperVisibility(groupId) {
    const group = document.getElementById(groupId);
    if (!group) return;
    const children = group.querySelectorAll(".subnav a");
    const anyVisible = Array.from(children).some(el => el.style.display !== "none");
    group.style.display = anyVisible ? "" : "none";
}

function applyCurrentPageGate(keys) {
    const key = PATH_TO_NAV_KEY[navAccessCurrentFileName()];
    if (!key) return;

    const hasAccess = keys.has(key);
    const gate = PAGE_CONTENT_GATES[key];

    if (gate) {
        const contentEl = document.getElementById(gate.contentId);
        const restrictedEl = document.getElementById(gate.restrictedId);
        if (contentEl) contentEl.style.display = hasAccess ? "" : "none";
        if (restrictedEl) restrictedEl.style.display = hasAccess ? "none" : "block";
        return;
    }

    if (!hasAccess && key !== "dashboard") {
        window.location.replace("/pages/dashboard.html");
    }
}

function wireRightClickEditors() {
    if (window.Permissions.isPermissionPreviewActive()) return;
    if (!window.Permissions.hasPermission("general.manage_workgroups")) return;
    if (!window.PermissionEditor) return;

    NAV_ITEMS.forEach(item => {
        document.querySelectorAll(item.selector).forEach(el => {
            el.addEventListener("contextmenu", function (event) {
                event.preventDefault();
                window.PermissionEditor.open(item.pageLabel, event.clientX, event.clientY);
            });
        });
    });
}

function renderPreviewBanner() {
    const preview = window.Permissions.getPermissionPreview();
    const existing = document.getElementById("permissionPreviewBanner");
    if (!preview) {
        if (existing) existing.remove();
        return;
    }
    if (existing) return;

    const banner = document.createElement("div");
    banner.id = "permissionPreviewBanner";
    banner.className = "permission-preview-banner";
    banner.innerHTML = `
        <span>Previewing as <strong>${(preview.name || "").replace(/</g, "&lt;")}</strong> — this is what that workgroup sees, not your own access.</span>
        <button type="button" id="exitPermissionPreviewBtn">Exit Preview</button>
    `;
    document.body.prepend(banner);
    document.getElementById("exitPermissionPreviewBtn")?.addEventListener("click", () => window.Permissions.exitPermissionPreview());
}

function ensureCompanyFilesNavLink() {
    if (document.querySelector('a.nav-item[href="/pages/company-files.html"]')) return;
    const vendors = document.querySelector('a.nav-item[href="/pages/vendors.html"]');
    if (!vendors) return;
    const a = document.createElement("a");
    a.href = "/pages/company-files.html";
    a.className = "nav-item" + (navAccessCurrentFileName() === "company-files" ? " active" : "");
    a.style.display = "none";
    a.innerHTML = '<span class="docs-nav-icon"></span><span class="nav-text">Company Files</span>';
    vendors.insertAdjacentElement("afterend", a);
}
ensureCompanyFilesNavLink();

function ensureCostCodesNavLink() {
    if (document.querySelector('a.nav-item[href="/pages/cost-codes.html"]')) return;
    const projects = document.querySelector('a.nav-item[href="/pages/project-home.html"]');
    if (!projects) return;
    const a = document.createElement("a");
    a.href = "/pages/cost-codes.html";
    a.className = "nav-item" + (navAccessCurrentFileName() === "cost-codes" ? " active" : "");
    a.style.display = "none";
    a.innerHTML = '<span class="docs-nav-icon"></span><span class="nav-text">Cost Codes</span>';
    projects.insertAdjacentElement("afterend", a);
}
ensureCostCodesNavLink();

async function initNavAccess() {
    if (!window.supabaseClient || !window.Permissions) return;
    ensureCompanyFilesNavLink();
    ensureCostCodesNavLink();

    await window.Permissions.initPermissions();

    const keys = computeAccessibleKeys();

    applyNavItemVisibility(keys);
    applyGroupWrapperVisibility("companyDocsNavGroup");
    applyGroupWrapperVisibility("adminNavGroup");
    applyCurrentPageGate(keys);
    renderPreviewBanner();
    wireRightClickEditors();

    window.NavAccessKeys = keys;
}

function pollAndInitNavAccess(attempts) {
    attempts = attempts || 0;
    const clientReady = !!window.supabaseClient;
    const profileReady = !!(window.currentSupabaseProfile || localStorage.getItem("staffProfile"));

    if (clientReady && (profileReady || attempts >= 25)) {
        initNavAccess();
        return;
    }
    if (attempts >= 25) {
        if (clientReady) initNavAccess();
        return;
    }
    setTimeout(function () { pollAndInitNavAccess(attempts + 1); }, 200);
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { pollAndInitNavAccess(); });
} else {
    pollAndInitNavAccess();
}
