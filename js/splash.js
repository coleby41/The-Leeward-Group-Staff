(function () {
    "use strict";

    const today = new Date();
    const tm = today.getMonth(), td = today.getDate();
    const isChristmasSeason = (tm === 10 && td >= 20) || tm === 11 || (tm === 0 && td === 1);
    if (isChristmasSeason) document.documentElement.classList.add("is-christmas-season");

    const KEY = "leewardSplashShown";
    try {
        if (!window.matchMedia("(max-width: 768px)").matches) return;
        if (sessionStorage.getItem(KEY)) return;
        sessionStorage.setItem(KEY, "1");
    } catch (e) { return; }

    const splash = document.createElement("div");
    splash.className = "app-splash";
    splash.setAttribute("aria-hidden", "true");
    splash.innerHTML =
        '<div class="app-splash-logo">' +
            '<img class="app-splash-sail" src="/assets/logos/splash-sail.png" alt="">' +
            '<img class="app-splash-waves" src="/assets/logos/splash-waves.png" alt="">' +
        '</div>' +
        '<div class="app-splash-text">' +
            '<div class="app-splash-name">The Leeward Group</div>' +
            '<div class="app-splash-tagline">Your staff portal for everything you need</div>' +
        '</div>';

    if (isChristmasSeason) {
        splash.classList.add("is-christmas");
        splash.querySelector(".app-splash-logo").insertAdjacentHTML("beforeend",
            '<img class="app-splash-hat" src="/assets/logos/splash-hat.png" alt="">');

        const flake =
            '<svg viewBox="-10 -10 20 20" aria-hidden="true">' +
                '<g stroke="#7FC4EE" stroke-width="2.4" stroke-linecap="round">' +
                    '<line x1="-8" y1="0" x2="8" y2="0"/>' +
                    '<line x1="-4" y1="-6.9" x2="4" y2="6.9"/>' +
                    '<line x1="-4" y1="6.9" x2="4" y2="-6.9"/>' +
                '</g><circle r="2.2" fill="#fff"/></svg>';
        const snow = document.createElement("div");
        snow.className = "app-splash-snow";
        let html = "";
        for (let i = 0; i < 16; i++) {
            const size = 8 + Math.round(Math.random() * 10);
            const left = Math.round(Math.random() * 100);
            const delay = (Math.random() * 1.6).toFixed(2);
            const dur = (2.2 + Math.random() * 1.6).toFixed(2);
            const drift = Math.round(Math.random() * 40 - 20);
            html += '<span style="left:' + left + '%;width:' + size + 'px;height:' + size +
                'px;animation-delay:' + delay + 's;animation-duration:' + dur + 's;--drift:' + drift + 'px">' +
                flake + '</span>';
        }
        snow.innerHTML = html;
        splash.insertBefore(snow, splash.firstChild);
    }

    document.documentElement.appendChild(splash);

    const SHOW_MS = 2600;
    const started = Date.now();

    function hide() {
        const wait = Math.max(0, SHOW_MS - (Date.now() - started));
        setTimeout(() => {
            splash.classList.add("is-leaving");
            setTimeout(() => splash.remove(), 400);
        }, wait);
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hide, { once: true });
    else hide();
    setTimeout(() => splash.remove(), 4000);
})();
