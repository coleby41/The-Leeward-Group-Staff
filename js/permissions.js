const PERMISSION_PREVIEW_KEY = "permissionPreviewWorkgroup";

let permissionsCatalogCache = null;
let workgroupPermissionsCache = null;
let permissionsLoadFailed = false;

function permGetProfile() {
    if (window.currentSupabaseProfile) return window.currentSupabaseProfile;
    try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); }
    catch { return null; }
}

function isSuperAdminProfile(profile) {
    return window.isSupabaseUserInGroup ? window.isSupabaseUserInGroup(profile, "Super Admin") : false;
}

function isManagerRoleProfile(profile) {
    return String(profile?.role || "").trim().toLowerCase() === "manager";
}

const MANAGER_ROLE_BONUS_PERMISSIONS = [
    "general.view_manage_employees",
    "manager.view_team_timesheets",
    "manager.approve_reject_timesheets",
    "manager.comment_on_timesheet",
];

function getPermissionPreview() {
    try {
        const raw = sessionStorage.getItem(PERMISSION_PREVIEW_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

function isPermissionPreviewActive() {
    return !!getPermissionPreview();
}

function startPermissionPreview(workgroupId, workgroupName, startPath) {
    try {
        sessionStorage.setItem(PERMISSION_PREVIEW_KEY, JSON.stringify({ id: workgroupId, name: workgroupName }));
    } catch (error) {
        console.error("Failed to start permission preview:", error);
        return;
    }
    window.location.href = startPath || "/pages/dashboard.html";
}

function exitPermissionPreview() {
    try { sessionStorage.removeItem(PERMISSION_PREVIEW_KEY); } catch {  }
    window.location.reload();
}

async function loadPermissionsCatalog() {
    if (permissionsCatalogCache) return permissionsCatalogCache;
    const { data, error } = await window.supabaseClient.from("permissions").select("*").order("sort_order", { ascending: true });
    if (error) throw error;
    permissionsCatalogCache = data || [];
    return permissionsCatalogCache;
}

async function loadWorkgroupPermissionsMap() {
    if (workgroupPermissionsCache) return workgroupPermissionsCache;

    const [{ data: groups, error: groupsError }, { data: rows, error: rowsError }] = await Promise.all([
        window.supabaseClient.from("workgroups").select("id, name"),
        window.supabaseClient.from("workgroup_permissions").select("workgroup_id, permission_key"),
    ]);
    if (groupsError || rowsError) throw (groupsError || rowsError);

    const idToName = new Map((groups || []).map(g => [g.id, String(g.name || "").trim().toLowerCase()]));
    const map = new Map();

    (rows || []).forEach(row => {
        const name = idToName.get(row.workgroup_id);
        if (!name) return;
        if (!map.has(name)) map.set(name, new Set());
        map.get(name).add(row.permission_key);
    });

    workgroupPermissionsCache = map;
    return map;
}

let permissionsInitPromise = null;

function initPermissions() {
    if ((permissionsCatalogCache && workgroupPermissionsCache) || permissionsLoadFailed) return Promise.resolve();
    if (!window.supabaseClient) return Promise.resolve();
    if (!permissionsInitPromise) {
        permissionsInitPromise = (async () => {
            try {
                await Promise.all([loadPermissionsCatalog(), loadWorkgroupPermissionsMap()]);
            } catch (error) {
                console.warn("permissions.js: permissions/workgroup_permissions not available yet, every check will fail open until the migration runs.", error);
                permissionsLoadFailed = true;
            }
        })();
    }
    return permissionsInitPromise;
}

function hasPermission(permissionKey, profileOverride) {
    if (permissionsLoadFailed || !workgroupPermissionsCache) return true;

    const preview = getPermissionPreview();
    if (preview && !profileOverride) {
        const set = workgroupPermissionsCache.get(String(preview.name || "").trim().toLowerCase());
        return !!(set && set.has(permissionKey));
    }

    const profile = profileOverride || permGetProfile();

    if (isSuperAdminProfile(profile)) return true;

    if (isManagerRoleProfile(profile) && MANAGER_ROLE_BONUS_PERMISSIONS.includes(permissionKey)) return true;

    const groups = window.getSupabaseUserGroups ? window.getSupabaseUserGroups(profile) : [];
    return groups.some(g => {
        const set = workgroupPermissionsCache.get(g);
        return !!(set && set.has(permissionKey));
    });
}

function workgroupsWithPermission(permissionKey) {
    const names = new Set();
    if (!workgroupPermissionsCache) return names;
    workgroupPermissionsCache.forEach((set, name) => { if (set.has(permissionKey)) names.add(name); });
    return names;
}

function getPermissionsCatalog() {
    return permissionsCatalogCache || [];
}

function permissionsForPage(pageLabel) {
    return getPermissionsCatalog().filter(p => p.page_label === pageLabel);
}

async function grantPermission(workgroupId, permissionKey) {
    const { error } = await window.supabaseClient
        .from("workgroup_permissions")
        .upsert({ workgroup_id: workgroupId, permission_key: permissionKey }, { onConflict: "workgroup_id,permission_key", ignoreDuplicates: true });
    if (error) throw error;
}

async function revokePermission(workgroupId, permissionKey) {
    const { error } = await window.supabaseClient
        .from("workgroup_permissions")
        .delete()
        .eq("workgroup_id", workgroupId)
        .eq("permission_key", permissionKey);
    if (error) throw error;
}

function applyPermissionChangeToCache(workgroupName, permissionKey, granted) {
    if (!workgroupPermissionsCache) return;
    const key = String(workgroupName || "").trim().toLowerCase();
    if (!workgroupPermissionsCache.has(key)) workgroupPermissionsCache.set(key, new Set());
    const set = workgroupPermissionsCache.get(key);
    if (granted) set.add(permissionKey); else set.delete(permissionKey);
}

window.Permissions = {
    initPermissions,
    hasPermission,
    workgroupsWithPermission,
    getPermissionsCatalog,
    permissionsForPage,
    grantPermission,
    revokePermission,
    applyPermissionChangeToCache,
    startPermissionPreview,
    exitPermissionPreview,
    isPermissionPreviewActive,
    getPermissionPreview,
};
