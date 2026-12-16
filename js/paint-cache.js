(function () {
    "use strict";

    let uid = "";
    try { uid = (JSON.parse(localStorage.getItem("staffProfile") || "null") || {}).id || ""; } catch (e) {}
    if (!uid) return;

    const page = location.pathname.replace(/\.html$/, "");
    const MAX = 300000;

    function read(key) { try { return sessionStorage.getItem(key); } catch (e) { return null; } }
    function write(key, val) { try { sessionStorage.setItem(key, val); } catch (e) {} }

    const count = read(`notifCount:${uid}`);
    const countEl = document.querySelector(".notification-count");
    if (countEl && count !== null) {
        const n = Number(count) || 0;
        countEl.textContent = n > 9 ? "9+" : String(n);
        countEl.style.display = n > 0 ? "inline-flex" : "none";
    }

    document.querySelectorAll("[data-paint-cache]").forEach(el => {
        const key = `paint:${uid}:${page}:${el.dataset.paintCache}`;
        const saved = read(key);
        if (saved) {
            el.innerHTML = saved;
            el.classList.add("paint-cached");
        }

        let timer = null;
        new MutationObserver(() => {
            el.classList.remove("paint-cached");
            clearTimeout(timer);
            timer = setTimeout(() => {
                const html = el.innerHTML;
                if (html.trim() && html.length < MAX) write(key, html);
            }, 500);
        }).observe(el, { childList: true, subtree: true, characterData: true });
    });
})();
