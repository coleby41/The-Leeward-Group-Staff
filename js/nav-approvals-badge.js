const NAV_APPROVALS_POLL_MS = 60000;

function navApprovalsGetProfile() {
    if (window.currentSupabaseProfile) return window.currentSupabaseProfile;
    try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); }
    catch { return null; }
}

function navApprovalsGetStaffId() {
    const profile = navApprovalsGetProfile();
    return profile?.id || profile?.uid || null;
}

function renderNavApprovalsBadge(count) {
    const badge = document.getElementById("accountActivityNavBadge");
    if (!badge) return;
    if (count > 0) {
        badge.textContent = count > 9 ? "9+" : String(count);
        badge.style.display = "inline-flex";
    } else {
        badge.style.display = "none";
    }
}

async function loadNavApprovalsBadge() {
    if (!window.supabaseClient) return;
    const staffId = navApprovalsGetStaffId();
    if (!staffId) { renderNavApprovalsBadge(0); return; }

    const { count, error } = await window.supabaseClient
        .from("incident_reports")
        .select("id", { count: "exact", head: true })
        .eq("assigned_approver_id", staffId)
        .eq("status", "pending_approval");

    if (error) {
        console.warn("nav-approvals-badge: couldn't load pending-approval count:", error);
        return;
    }

    renderNavApprovalsBadge(count || 0);
}

function pollAndInitNavApprovalsBadge(attempts) {
    attempts = attempts || 0;
    const clientReady = !!window.supabaseClient;
    const profileReady = !!navApprovalsGetProfile();

    if (clientReady && (profileReady || attempts >= 25)) {
        loadNavApprovalsBadge();
        setInterval(loadNavApprovalsBadge, NAV_APPROVALS_POLL_MS);
        return;
    }
    setTimeout(function () { pollAndInitNavApprovalsBadge(attempts + 1); }, 200);
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { pollAndInitNavApprovalsBadge(); });
} else {
    pollAndInitNavApprovalsBadge();
}
