(function () {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar) return;

    const desktopQuery = window.matchMedia("(min-width: 821px)");
    const body = document.body;

    const OPEN_DELAY = 120;
    const CLOSE_DELAY = 200;
    let openTimer = null;
    let closeTimer = null;

    function clearTimers() {
        clearTimeout(openTimer);
        clearTimeout(closeTimer);
    }

    function open() {
        if (!desktopQuery.matches) return;
        clearTimers();
        body.classList.remove("sidebar-collapsed");
        body.classList.add("sidebar-peek");
    }

    function close() {
        clearTimers();
        if (!desktopQuery.matches) return;
        body.classList.remove("sidebar-peek");
        body.classList.add("sidebar-collapsed");
    }

    function setMode() {
        clearTimers();
        body.classList.remove("sidebar-peek");
        body.classList.toggle("sidebar-collapsed", desktopQuery.matches);
    }

    setMode();
    desktopQuery.addEventListener("change", setMode);

    sidebar.addEventListener("mouseenter", () => {
        if (!desktopQuery.matches) return;
        clearTimeout(closeTimer);
        if (body.classList.contains("sidebar-peek")) return;
        openTimer = setTimeout(open, OPEN_DELAY);
    });

    sidebar.addEventListener("mouseleave", () => {
        if (!desktopQuery.matches) return;
        clearTimeout(openTimer);
        if (sidebar.contains(document.activeElement) && document.activeElement.matches("input, textarea")) return;
        closeTimer = setTimeout(close, CLOSE_DELAY);
    });

    document.addEventListener("click", (e) => {
        if (body.classList.contains("sidebar-peek") && !sidebar.contains(e.target) && !sidebar.matches(":hover")) close();
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && body.classList.contains("sidebar-peek")) close();
    });

    window.SidebarRail = { open, close };
})();
