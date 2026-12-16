(function () {
    "use strict";

    const sidebar = document.getElementById("sidebar");
    if (!sidebar) return;

    const isProjectPage = Boolean(document.getElementById("projectSwitcher"));

    const COMPANY_TABS = [
        { page: "dashboard.html", label: "Home" },
        { page: "project-home.html", label: "Projects" },
        { page: "incident-report.html", label: "Report" },
        { page: "timesheet.html", label: "Time" },
        { page: "vendors.html", label: "Vendors", fallback: true },
        { page: "account-activity.html", label: "Activity", fallback: true },
    ];

    const SHORT_LABELS = {
        "dashboard": "Home",
        "project-home": "Projects",
        "incident-report": "Report",
        "timesheet": "Time",
        "vendors": "Vendors",
        "account-activity": "Activity",
        "payroll-tools": "Payroll",
        "manage-employees": "Employees",
        "excel-workbook": "Workbooks",
        "form-template": "Forms",
        "admin-users": "New User",
        "staff-users": "Staff",
        "workgroups": "Groups",
    };

    const CUSTOM_TABS_KEY = "mobileTabbarCustom";

    function loadCustomTabs() {
        try {
            const list = JSON.parse(localStorage.getItem(CUSTOM_TABS_KEY) || "null");
            return Array.isArray(list) && list.length ? list.slice(0, 4).map(String) : null;
        } catch { return null; }
    }

    function saveCustomTabs(list) {
        try {
            if (list && list.length) localStorage.setItem(CUSTOM_TABS_KEY, JSON.stringify(list.slice(0, 4)));
            else localStorage.removeItem(CUSTOM_TABS_KEY);
        } catch {  }
    }

    const PROJECT_TABS = [
        { page: "projects.html", label: "Overview" },
        { page: "project-files.html", label: "Files" },
        { page: "project-form-logs.html", label: "Logs" },
        { page: "project-todo.html", label: "To-Do" },
        { page: "project-accounts.html", label: "Contacts", fallback: true },
    ];

    const MAX_TABS = 4;

    function baseName(path) {
        return String(path || "").split("?")[0].split("#")[0].split("/").pop().replace(/\.html$/i, "");
    }

    const currentPage = baseName(window.location.pathname) || "index";

    function findSidebarLink(page) {
        const want = baseName(page);
        return [...sidebar.querySelectorAll("a.nav-item:not(.nav-parent), a.subnav-item")].find(a => {
            const target = a.dataset.navPage || a.getAttribute("href") || "";
            return baseName(target) === want;
        }) || null;
    }

    function groupParentOf(link) {
        return link.closest(".nav-item-group")?.querySelector(".nav-parent") || null;
    }

    function isLinkVisible(link) {
        for (let el = link; el && el !== sidebar; el = el.parentElement) {
            if (el.hidden || getComputedStyle(el).display === "none") return false;
        }
        return true;
    }

    let tabPages = new Set();

    function isInMoreSheet() {
        return [...sidebar.querySelectorAll("a.nav-item:not(.nav-parent), a.subnav-item")].some(a =>
            baseName(a.dataset.navPage || a.getAttribute("href")) === currentPage);
    }

    const bar = document.createElement("nav");
    bar.className = "mobile-tabbar";
    bar.setAttribute("aria-label", "Main");
    document.body.appendChild(bar);
    document.body.classList.add("has-mobile-tabbar");

    let lastBarHtml = "";

    function render() {
        const custom = isProjectPage ? null : loadCustomTabs();
        const defs = isProjectPage
            ? PROJECT_TABS
            : custom
                ? custom.map(page => ({ page, label: null }))
                : COMPANY_TABS;
        const picked = [];

        for (const def of defs) {
            if (picked.length >= MAX_TABS) break;
            const link = findSidebarLink(def.page);
            if (!link || !isLinkVisible(link)) continue;
            picked.push({ def, link });
        }
        const tabs = picked;
        tabPages = new Set(tabs.map(t => baseName(t.def.page)));

        const html = tabs.map(({ def, link }) => {
            const iconClass = linkIconClass(link, groupParentOf(link));
            const label = def.label || tabLabel(link);
            const active = baseName(def.page) === currentPage;
            return `<a class="mobile-tab${active ? " is-active" : ""}" href="${link.getAttribute("href") || "#"}"${active ? ' aria-current="page"' : ""}>
                <span class="mobile-tab-icon ${iconClass}" aria-hidden="true"></span>
                <span class="mobile-tab-label">${esc(label)}</span>
            </a>`;
        }).join("");

        const onTabPage = tabs.some(({ def }) => baseName(def.page) === currentPage);
        const moreActive = !onTabPage && isInMoreSheet();

        const next = `<span class="mobile-tab-indicator" aria-hidden="true"></span>` + html + `
            <button type="button" class="mobile-tab mobile-tab--more${moreActive ? " is-active" : ""}" aria-label="More pages"${moreActive ? ' aria-current="page"' : ""}>
                <span class="mobile-tab-icon mobile-tab-icon--more" aria-hidden="true"></span>
                <span class="mobile-tab-label">More</span>
            </button>`;

        if (next === lastBarHtml) return;
        lastBarHtml = next;
        bar.innerHTML = next;

        bar.querySelector(".mobile-tab--more").addEventListener("click", openSheet);
        placeIndicator(bar.querySelector(".mobile-tab.is-active"), false);
    }

    const PILL_KEY = "mobileTabPill";
    let pillCarried = false;

    function pillEl() { return bar.querySelector(".mobile-tab-indicator"); }

    function setPill(left, width, animate) {
        const pill = pillEl();
        if (!pill) return;
        if (!animate) pill.style.transition = "none";
        pill.style.opacity = "1";
        pill.style.width = `${width}px`;
        pill.style.transform = `translateX(${left}px)`;
        if (!animate) { void pill.offsetWidth; pill.style.transition = ""; }
    }

    function placeIndicator(tab, animate) {
        const pill = pillEl();
        if (!pill) return;
        if (!tab) { pill.style.opacity = "0"; return; }

        if (!pillCarried) {
            pillCarried = true;
            let from = null;
            try { from = JSON.parse(sessionStorage.getItem(PILL_KEY) || "null"); sessionStorage.removeItem(PILL_KEY); } catch (e) {}
            if (from && Date.now() - from.t < 4000 && !reduceMotion()) {
                setPill(from.left, from.width, false);
                requestAnimationFrame(() => setPill(tab.offsetLeft, tab.offsetWidth, true));
                return;
            }
        }
        setPill(tab.offsetLeft, tab.offsetWidth, animate);
    }

    function reduceMotion() {
        return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }

    function savePill() {
        const pill = pillEl();
        if (!pill || pill.style.opacity === "0") return;
        const r = pill.getBoundingClientRect();
        const b = bar.getBoundingClientRect();
        if (!r.width) return;
        try {
            sessionStorage.setItem(PILL_KEY, JSON.stringify({ left: r.left - b.left - bar.clientLeft, width: r.width, t: Date.now() }));
        } catch (e) {}
    }
    window.addEventListener("pageswap", savePill);
    window.addEventListener("pagehide", savePill);
    window.addEventListener("pageshow", e => { if (e.persisted) placeIndicator(bar.querySelector(".mobile-tab.is-active"), false); });

    function markActive(tab) {
        bar.querySelectorAll(".mobile-tab.is-active").forEach(t => { t.classList.remove("is-active"); t.removeAttribute("aria-current"); });
        tab.classList.add("is-active");
    }

    bar.addEventListener("click", e => {
        const tab = e.target.closest("a.mobile-tab");
        if (!tab || tab.classList.contains("is-active") || e.metaKey || e.ctrlKey) return;
        markActive(tab);
        placeIndicator(tab, true);
    });

    window.addEventListener("resize", () => placeIndicator(bar.querySelector(".mobile-tab.is-active"), false));

    function luminance(el) {
        for (; el && el !== document.documentElement; el = el.parentElement) {
            if (/^(IMG|VIDEO|CANVAS|PICTURE)$/.test(el.tagName)) return 0.35;
            const cs = getComputedStyle(el);
            const m = cs.backgroundColor.match(/rgba?\(([^)]+)\)/);
            if (m) {
                const [r, g, b, a = 1] = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
                if (a > 0.5) return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
            }
            if (cs.backgroundImage && cs.backgroundImage !== "none") {
                const c = cs.backgroundImage.match(/rgba?\(([^)]+)\)/);
                if (c) {
                    const [r, g, b] = c[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
                    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
                }
                if (/url\(/.test(cs.backgroundImage)) return 0.35;
            }
        }
        return 1;
    }

    function checkContrast() {
        const r = bar.getBoundingClientRect();
        if (!r.width) return;
        const y = r.top + r.height / 2;
        let sum = 0;
        for (const fx of [0.15, 0.5, 0.85]) {
            const under = document.elementsFromPoint(r.left + r.width * fx, y).find(el => !bar.contains(el));
            sum += luminance(under);
        }
        bar.classList.toggle("on-dark", sum / 3 < 0.5);
    }

    let contrastQueued = false;
    function queueContrast() {
        if (contrastQueued) return;
        contrastQueued = true;
        setTimeout(() => { contrastQueued = false; requestAnimationFrame(checkContrast); }, 100);
    }
    window.addEventListener("scroll", queueContrast, { passive: true });
    window.addEventListener("resize", queueContrast);
    document.addEventListener("scroll", queueContrast, { passive: true, capture: true });
    window.addEventListener("load", queueContrast);
    queueContrast();

    let slide = null;

    function tabs() { return [...bar.querySelectorAll(".mobile-tab")]; }

    function tabAt(x) {
        const list = tabs();
        let best = list[0], bestDist = Infinity;
        for (const t of list) {
            const r = t.getBoundingClientRect();
            if (x >= r.left && x <= r.right) return t;
            const d = Math.min(Math.abs(x - r.left), Math.abs(x - r.right));
            if (d < bestDist) { bestDist = d; best = t; }
        }
        return best;
    }

    function endSlide() {
        bar.classList.remove("is-sliding");
        tabs().forEach(t => t.classList.remove("is-hover"));
    }

    bar.addEventListener("touchstart", e => {
        slide = e.touches.length === 1 ? { x0: e.touches[0].clientX, x: e.touches[0].clientX, moved: false } : null;
    }, { passive: true });

    bar.addEventListener("touchmove", e => {
        if (!slide) return;
        const x = e.touches[0].clientX;
        slide.x = x;
        if (!slide.moved) {
            if (Math.abs(x - slide.x0) < 8) return;
            slide.moved = true;
            bar.classList.add("is-sliding");
        }
        e.preventDefault();

        const under = tabAt(x);
        tabs().forEach(t => t.classList.toggle("is-hover", t === under));

        const list = tabs();
        const first = list[0], last = list[list.length - 1];
        const w = under.offsetWidth;
        const b = bar.getBoundingClientRect();
        const left = Math.max(first.offsetLeft, Math.min(last.offsetLeft + last.offsetWidth - w, x - b.left - bar.clientLeft - w / 2));
        setPill(left, w, false);
    }, { passive: false });

    bar.addEventListener("touchend", e => {
        if (!slide) return;
        const { moved, x } = slide;
        slide = null;
        if (!moved) return;
        e.preventDefault();
        endSlide();

        const target = tabAt(x);
        const current = bar.querySelector(".mobile-tab.is-active");
        if (target.classList.contains("mobile-tab--more")) {
            placeIndicator(current, true);
            openSheet();
        } else if (target === current) {
            placeIndicator(current, true);
        } else {
            markActive(target);
            placeIndicator(target, true);
            window.location.href = target.href;
        }
    }, { passive: false });

    bar.addEventListener("touchcancel", () => {
        if (!slide) return;
        slide = null;
        endSlide();
        placeIndicator(bar.querySelector(".mobile-tab.is-active"), true);
    });

    function esc(str) {
        return String(str ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }

    function tabLabel(link) {
        const page = baseName(link.dataset.navPage || link.getAttribute("href"));
        return SHORT_LABELS[page] || linkLabel(link).split(" ")[0];
    }

    function linkLabel(link) {
        return (link.querySelector(".nav-text")?.textContent || link.textContent || "").replace(/\s+/g, " ").trim();
    }

    function linkIconClass(link, fallbackLink) {
        const icon = link.querySelector('span[class$="-nav-icon"], span[class*="-nav-icon "]')
            || fallbackLink?.querySelector('span[class$="-nav-icon"], span[class*="-nav-icon "]');
        return icon ? icon.className : "docs-nav-icon";
    }

    function linkBadge(link) {
        const badge = link.querySelector(".nav-item-badge");
        if (!badge || getComputedStyle(badge).display === "none") return "";
        const n = badge.textContent.trim();
        return n ? `<span class="mobile-sheet-badge">${esc(n)}</span>` : "";
    }

    function linkTarget(link) {
        return link.getAttribute("target") === "_blank" ? ' target="_blank" rel="noopener"' : "";
    }

    function versionHtml() {
        const el = sidebar.querySelector(".version");
        if (!el) return "";
        const inApp = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
        const links = Array.from(el.querySelectorAll("a[href]"))
            .filter(a => !(inApp && a.closest(".get-app-link")));
        const clone = el.cloneNode(true);
        clone.querySelectorAll("a").forEach(a => a.remove());
        const text = clone.textContent.replace(/\s+/g, " ").replace(/[\s-]+$/, "").trim();
        if (!text) return "";
        const linkHtml = links.map(link =>
            ` - <a class="mobile-sheet-version-link" href="${esc(link.getAttribute("href"))}"${linkTarget(link)}>${esc(link.textContent.trim())}</a>`
        ).join("");
        return `<div class="mobile-sheet-version">${esc(text)}${linkHtml}</div>`;
    }

    function getProfile() {
        if (window.currentSupabaseProfile) return window.currentSupabaseProfile;
        try { return JSON.parse(localStorage.getItem("staffProfile") || "null"); } catch { return null; }
    }

    const scrim = document.createElement("div");
    scrim.className = "mobile-sheet-scrim";
    scrim.setAttribute("aria-hidden", "true");

    const sheet = document.createElement("section");
    sheet.className = "mobile-sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-label", "More pages");
    sheet.setAttribute("aria-hidden", "true");

    document.body.appendChild(scrim);
    document.body.appendChild(sheet);

    const CLOSE_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12"></path><path d="M18 6L6 18"></path></svg>`;
    const CHEVRON = `<svg class="mobile-sheet-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>`;

    const EXTERNAL = `<svg class="mobile-sheet-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"></path><path d="M20 4l-9 9"></path><path d="M18 14v6H4V6h6"></path></svg>`;

    function linkRow(link, iconFrom) {
        const href = link.getAttribute("href") || "#";
        const active = baseName(href) === currentPage;
        const external = link.getAttribute("target") === "_blank";
        return `<a class="mobile-sheet-row${active ? " is-active" : ""}" href="${esc(href)}"${linkTarget(link)}>
            <span class="mobile-sheet-row-icon"><span class="${linkIconClass(link, iconFrom)}" aria-hidden="true"></span></span>
            <span class="mobile-sheet-row-label">${esc(linkLabel(link))}</span>
            ${linkBadge(link)}
            ${external ? EXTERNAL : CHEVRON}
        </a>`;
    }

    function row(href, label, iconClass, extra, opts = {}) {
        const active = baseName(href) === currentPage;
        return `<a class="mobile-sheet-row${opts.muted ? " mobile-sheet-row--muted" : ""}${active ? " is-active" : ""}" href="${esc(href)}">
            <span class="mobile-sheet-row-icon"><span class="${iconClass}" aria-hidden="true"></span></span>
            <span class="mobile-sheet-row-label">${esc(label)}</span>
            ${extra || CHEVRON}
        </a>`;
    }

    function installRow() {
        const show = !!(window.LeewardInstall && window.LeewardInstall.available());
        return `<button type="button" class="mobile-sheet-row mobile-sheet-row--install" data-install-app data-action="install"${show ? "" : " hidden"}>
            <span class="mobile-sheet-row-icon"><span class="install-nav-icon" aria-hidden="true"></span></span>
            <span class="mobile-sheet-row-label">Install the app</span>
            ${CHEVRON}
        </button>`;
    }

    function buildCompanySheet() {
        const profile = getProfile();
        const name = profile?.full_name || profile?.username || "Signed in";
        const groups = Array.isArray(profile?.workgroup) ? profile.workgroup.join(" · ") : (profile?.workgroup || "");
        const initials = (document.getElementById("brandInitials")?.textContent || name.split(/\s+/).map(w => w[0]).join("").slice(0, 2)).trim();

        const nav = sidebar.querySelector(".sidebar-nav") || sidebar;
        const sections = [];
        const loose = [];
        for (const el of nav.children) {
            if (el.matches("a.nav-item")) {
                if (!isLinkVisible(el)) continue;
                loose.push(linkRow(el));
            } else if (el.matches(".nav-item-group") && isLinkVisible(el)) {
                const parent = el.querySelector(".nav-parent");
                const items = [...el.querySelectorAll("a.subnav-item")].filter(isLinkVisible).map(a => linkRow(a, parent));
                if (items.length) sections.push({ title: parent ? linkLabel(parent) : "", items });
            }
        }
        if (loose.length) sections.unshift({ title: "Pages", items: loose });

        return `
            <div class="mobile-sheet-handle"><span></span></div>
            <div class="mobile-sheet-head">
                <div class="mobile-sheet-avatar">${esc(initials)}</div>
                <div class="mobile-sheet-who">
                    <div class="mobile-sheet-name">${esc(name)}</div>
                    ${groups ? `<div class="mobile-sheet-sub">${esc(groups)}</div>` : ""}
                </div>
                <button type="button" class="mobile-sheet-close" aria-label="Close menu">${CLOSE_ICON}</button>
            </div>
            <div class="mobile-sheet-body">
                ${installRow()}
                ${sections.map(sec => `
                    ${sec.title ? `<div class="mobile-sheet-section">${esc(sec.title)}</div>` : ""}
                    ${sec.items.join("")}
                `).join("")}
                <div class="mobile-sheet-customize-link-wrap">
                    <button type="button" class="mobile-sheet-customize-link" data-action="customize">Customize tab bar</button>
                </div>
                ${versionHtml()}
            </div>`;
    }

    let customDraft = [];

    function customizablePages() {
        return [...sidebar.querySelectorAll("a.nav-item:not(.nav-parent), a.subnav-item")]
            .filter(a => isLinkVisible(a) && a.getAttribute("target") !== "_blank")
            .map(a => ({ page: baseName(a.dataset.navPage || a.getAttribute("href")), link: a }))
            .filter((p, i, all) => p.page && all.findIndex(q => q.page === p.page) === i);
    }

    function currentTabPages() {
        return [...tabPages];
    }

    function buildCustomizeSheet() {
        const options = customizablePages();
        const rows = options.map(({ page, link }) => {
            const pos = customDraft.indexOf(page);
            const picked = pos !== -1;
            return `<button type="button" class="mobile-sheet-row mobile-sheet-pick${picked ? " is-picked" : ""}" data-action="pick" data-page="${esc(page)}" aria-pressed="${picked}">
                <span class="mobile-sheet-row-icon"><span class="${linkIconClass(link, groupParentOf(link))}" aria-hidden="true"></span></span>
                <span class="mobile-sheet-row-label">${esc(linkLabel(link))}<small>${esc(SHORT_LABELS[page] || linkLabel(link).split(" ")[0])} on the bar</small></span>
                <span class="mobile-sheet-pick-mark">${picked ? pos + 1 : ""}</span>
            </button>`;
        }).join("");

        const preview = customDraft.map(page => {
            const opt = options.find(o => o.page === page);
            return opt ? `<span class="mobile-sheet-preview-tab">${esc(tabLabel(opt.link))}</span>` : "";
        }).join("") + `<span class="mobile-sheet-preview-tab mobile-sheet-preview-tab--more">More</span>`;

        return `
            <div class="mobile-sheet-handle"><span></span></div>
            <div class="mobile-sheet-head">
                <button type="button" class="mobile-sheet-back" data-action="back" aria-label="Back to menu">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"></path></svg>
                </button>
                <div class="mobile-sheet-who">
                    <div class="mobile-sheet-name">Customize tab bar</div>
                    <div class="mobile-sheet-sub">Tap up to 4, in order.</div>
                </div>
                <button type="button" class="mobile-sheet-close" aria-label="Close menu">${CLOSE_ICON}</button>
            </div>
            <div class="mobile-sheet-preview" aria-label="Preview">${preview}</div>
            <div class="mobile-sheet-body">${rows}</div>
            <div class="mobile-sheet-foot">
                <button type="button" class="mobile-sheet-btn" data-action="reset">Reset to default</button>
                <button type="button" class="mobile-sheet-btn mobile-sheet-btn--primary" data-action="save"${customDraft.length ? "" : " disabled"}>Save</button>
            </div>`;
    }

    function showCustomize() {
        customDraft = loadCustomTabs() || currentTabPages();
        sheet.innerHTML = buildCustomizeSheet();
        setSheetHeight("full", true);
    }

    function redrawCustomize() {
        const scroll = sheet.querySelector(".mobile-sheet-body")?.scrollTop || 0;
        sheet.innerHTML = buildCustomizeSheet();
        const body = sheet.querySelector(".mobile-sheet-body");
        if (body) body.scrollTop = scroll;
    }

    function buildProjectSheet() {
        const projectName = (document.getElementById("headerProjectName")?.textContent || "Project").trim();
        const nav = sidebar.querySelector(".sidebar-nav") || sidebar;
        const rows = [...nav.querySelectorAll("a.nav-item")]
            .filter(a => isLinkVisible(a))
            .map(a => {
                const page = baseName(a.dataset.navPage || a.getAttribute("href"));
                const extra = page === "project-timeline" ? `<span class="mobile-sheet-pill">Desktop</span>` : "";
                return row(a.getAttribute("href") || "#", linkLabel(a), linkIconClass(a), extra);
            });

        return `
            <div class="mobile-sheet-handle"><span></span></div>
            <div class="mobile-sheet-head mobile-sheet-head--project">
                <div class="mobile-sheet-project">
                    <span class="mobile-sheet-avatar mobile-sheet-avatar--project"><span class="projects-nav-icon" aria-hidden="true"></span></span>
                    <div class="mobile-sheet-who">
                        <div class="mobile-sheet-sub mobile-sheet-eyebrow">Current project</div>
                        <div class="mobile-sheet-name">${esc(projectName)}</div>
                    </div>
                    <button type="button" class="mobile-sheet-switch" data-action="switch">Switch</button>
                </div>
                <button type="button" class="mobile-sheet-close" aria-label="Close menu">${CLOSE_ICON}</button>
            </div>
            <div class="mobile-sheet-body">
                ${rows.join("")}
                <div class="mobile-sheet-divider"></div>
                ${row("/pages/dashboard.html", "Company Dashboard", "home-nav-icon", "", { muted: true })}
                ${row("/pages/project-home.html", "All Projects", "projects-nav-icon", "", { muted: true })}
                ${installRow()}
                ${versionHtml()}
            </div>`;
    }

    let lastFocus = null;

    function openSheet() {
        sheet.innerHTML = isProjectPage ? buildProjectSheet() : buildCompanySheet();
        setSheetHeight("half", false);
        lastFocus = document.activeElement;
        document.getElementById("notificationDropdown")?.classList.remove("active");
        document.body.classList.add("mobile-sheet-open");
        sheet.setAttribute("aria-hidden", "false");
        sheet.style.transform = "";
        sheet.querySelector(".mobile-sheet-close")?.focus({ preventScroll: true });
    }

    function closeSheet() {
        if (!document.body.classList.contains("mobile-sheet-open")) return;
        document.body.classList.remove("mobile-sheet-open");
        sheet.setAttribute("aria-hidden", "true");
        sheet.style.transform = "";
        lastFocus?.focus?.({ preventScroll: true });
    }

    scrim.addEventListener("click", closeSheet);
    document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheet(); });

    sheet.addEventListener("click", e => {
        if (e.target.closest(".mobile-sheet-close")) return closeSheet();
        const action = e.target.closest("[data-action]")?.dataset.action;
        if (action === "password") {
            closeSheet();
            if (typeof window.openChangePasswordModal === "function") window.openChangePasswordModal();
            else document.getElementById("changePasswordBtn")?.click();
        } else if (action === "signout") {
            if (typeof window.signOutUser === "function") window.signOutUser();
        } else if (action === "install") {
            closeSheet();
        } else if (action === "customize") {
            showCustomize();
        } else if (action === "back") {
            sheet.innerHTML = buildCompanySheet();
        } else if (action === "pick") {
            const page = e.target.closest("[data-page]")?.dataset.page;
            if (!page) return;
            const i = customDraft.indexOf(page);
            if (i !== -1) customDraft.splice(i, 1);
            else if (customDraft.length < MAX_TABS) customDraft.push(page);
            else {
                const sub = sheet.querySelector(".mobile-sheet-head .mobile-sheet-sub");
                if (sub) { sub.textContent = "4 tabs max. Tap one to remove it first."; sub.classList.add("is-warning"); }
                return;
            }
            redrawCustomize();
        } else if (action === "reset") {
            saveCustomTabs(null);
            render();
            customDraft = currentTabPages();
            redrawCustomize();
        } else if (action === "save") {
            if (!customDraft.length) return;
            saveCustomTabs(customDraft);
            render();
            closeSheet();
        } else if (action === "switch") {
            closeSheet();
            setTimeout(() => document.getElementById("projectSwitcherToggle")?.click(), 0);
        }
    });

    let sheetMode = "half";

    function sheetHeights() {
        const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
        return { half: Math.round(vh * 0.5), full: Math.round(vh * 0.92) };
    }

    function setSheetHeight(mode, animate) {
        sheetMode = mode;
        sheet.classList.toggle("is-dragging", !animate);
        sheet.style.height = `${sheetHeights()[mode]}px`;
        sheet.classList.toggle("is-full", mode === "full");
        if (!animate) requestAnimationFrame(() => sheet.classList.remove("is-dragging"));
    }

    let drag = null;

    sheet.addEventListener("touchstart", e => {
        if (!e.target.closest(".mobile-sheet-handle, .mobile-sheet-head")) return;
        if (e.target.closest("button")) return;
        drag = { startY: e.touches[0].clientY, startH: sheet.getBoundingClientRect().height, moved: false };
        sheet.classList.add("is-dragging");
    }, { passive: true });

    sheet.addEventListener("touchmove", e => {
        if (!drag) return;
        const dy = e.touches[0].clientY - drag.startY;
        if (Math.abs(dy) > 4) drag.moved = true;
        const { full } = sheetHeights();
        const h = Math.max(80, Math.min(full, drag.startH - dy));
        sheet.style.height = `${h}px`;
    }, { passive: true });

    sheet.addEventListener("touchend", e => {
        if (!drag) return;
        const wasTap = !drag.moved && e.target.closest(".mobile-sheet-handle");
        const h = sheet.getBoundingClientRect().height;
        drag = null;
        sheet.classList.remove("is-dragging");

        if (wasTap) {
            setSheetHeight(sheetMode === "half" ? "full" : "half", true);
            return;
        }
        const { half, full } = sheetHeights();
        if (h < half * 0.65) closeSheet();
        else setSheetHeight(h > (half + full) / 2 ? "full" : "half", true);
    });

    sheet.addEventListener("click", e => {
        if (e.target.closest(".mobile-sheet-handle") && e.detail !== 0 && !("ontouchstart" in window)) {
            setSheetHeight(sheetMode === "half" ? "full" : "half", true);
        }
    });

    window.addEventListener("resize", () => { if (window.innerWidth > 768) closeSheet(); });

    let lockedScrollY = null;

    function setScrollLocked(locked) {
        const body = document.body;
        if (locked && lockedScrollY === null) {
            lockedScrollY = window.scrollY;
            body.style.position = "fixed";
            body.style.top = `-${lockedScrollY}px`;
            body.style.left = "0";
            body.style.right = "0";
            body.style.width = "100%";
            document.documentElement.classList.add("is-scroll-locked");
        } else if (!locked && lockedScrollY !== null) {
            const y = lockedScrollY;
            lockedScrollY = null;
            body.style.position = "";
            body.style.top = "";
            body.style.left = "";
            body.style.right = "";
            body.style.width = "";
            document.documentElement.classList.remove("is-scroll-locked");
            window.scrollTo(0, y);
        }
    }

    function syncScrollLock() {
        const body = document.body;
        const somethingOpen =
            body.classList.contains("mobile-sheet-open") ||
            body.classList.contains("popup-active") ||
            body.classList.contains("photo-menu-open") ||
            body.classList.contains("photo-sheet-open") ||
            body.classList.contains("inv-form-open") ||
            body.classList.contains("acct-search-open") ||
            Boolean(document.querySelector(".notification-dropdown.active"));
        setScrollLocked(somethingOpen && window.innerWidth <= 768);
    }

    const lockObserver = new MutationObserver(syncScrollLock);
    lockObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    const notifDropdown = document.getElementById("notificationDropdown");
    if (notifDropdown) lockObserver.observe(notifDropdown, { attributes: true, attributeFilter: ["class"] });
    window.addEventListener("resize", syncScrollLock);

    let pending = null;
    const observer = new MutationObserver(() => {
        clearTimeout(pending);
        pending = setTimeout(render, 60);
    });
    observer.observe(sidebar, { subtree: true, attributes: true, attributeFilter: ["style", "class", "href", "hidden"] });

    render();
})();
