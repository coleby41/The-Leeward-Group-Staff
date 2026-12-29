(function () {
    "use strict";

    const today = new Date();
    const tm = today.getMonth(), td = today.getDate();
    // Christmas: Nov 20 - Dec 25. New Year: Dec 26 - Jan 15.
    const isChristmasSeason = (tm === 10 && td >= 20) || (tm === 11 && td <= 25);
    const isNewYearSeason = (tm === 11 && td >= 26) || (tm === 0 && td <= 15);
    if (isChristmasSeason) document.documentElement.classList.add("is-christmas-season");
    if (isNewYearSeason) document.documentElement.classList.add("is-newyear-season");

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

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let newYear = null;
    if (isNewYearSeason) {
        const year = tm === 11 ? today.getFullYear() + 1 : today.getFullYear();
        splash.querySelector(".app-splash-tagline").textContent = "Happy New Year";
        splash.querySelector(".app-splash-logo").insertAdjacentHTML("beforeend",
            '<div class="app-splash-year">' + year + '</div>');
        if (!reduceMotion) newYear = buildNewYear(splash);
    }

    document.documentElement.appendChild(splash);
    if (newYear) newYear.start();

    const SHOW_MS = newYear ? 2300 : 2600;
    const started = Date.now();

    function hide() {
        const wait = Math.max(0, SHOW_MS - (Date.now() - started));
        setTimeout(() => {
            if (newYear) { newYear.finale(); return; }
            splash.classList.add("is-leaving");
            setTimeout(() => splash.remove(), 400);
        }, wait);
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hide, { once: true });
    else hide();
    setTimeout(() => splash.remove(), newYear ? 6000 : 4000);

    // New Year: fireworks go off, then one last big one bursts and opens up the
    // page underneath. Its sparks lead the opening edge out and down the screen.
    function buildNewYear(root) {
        const BLUE = "#1f78c1", SKY = "#29abe2", GOLD = "#f2a81d";
        const RISE = 0.5;
        const OPEN = 1.25;
        const RAYS = 84;

        // The white sheet (logo + text) gets opened up; the canvas on top draws the sparks.
        const sheet = document.createElement("div");
        sheet.className = "app-splash-sheet";
        while (root.firstChild) sheet.appendChild(root.firstChild);
        const canvas = document.createElement("canvas");
        canvas.className = "app-splash-fireworks";
        root.append(sheet, canvas);
        root.classList.add("is-opening");

        const ctx = canvas.getContext("2d");
        let W = 0, H = 0, startAt = 0, last = 0, finaleAt = 0, reach = 0, opened = false;
        const sparks = [];

        // at = launch time (s), x / y = where it bursts (share of the screen)
        const shells = [
            { at: 0.20, x: 0.24, y: 0.20, n: 34, power: 250, colors: [SKY, BLUE] },
            { at: 0.55, x: 0.78, y: 0.15, n: 38, power: 280, colors: [GOLD, GOLD, SKY] },
            { at: 0.85, x: 0.18, y: 0.76, n: 28, power: 210, colors: [GOLD, SKY] },
            { at: 1.10, x: 0.82, y: 0.72, n: 32, power: 230, colors: [BLUE, SKY] },
            { at: 1.40, x: 0.28, y: 0.13, n: 34, power: 250, colors: [BLUE, GOLD] }
        ];
        const lastShell = { x: 0.5, y: 0.2, colors: [GOLD] };

        const rays = [];
        for (let i = 0; i < RAYS; i++) {
            rays.push({
                a: (i / RAYS) * Math.PI * 2,
                len: i % 2 ? 0.9 + Math.random() * 0.04 : 0.96 + Math.random() * 0.04,
                color: [GOLD, SKY, GOLD, BLUE][i % 4]
            });
        }

        function burst(s) {
            for (let i = 0; i < s.n; i++) {
                const a = (i / s.n) * Math.PI * 2 + Math.random() * 0.12;
                const v = s.power * (i % 3 === 0 ? 0.55 : 1) * (0.9 + Math.random() * 0.2);
                sparks.push({
                    x: s.x * W, y: s.y * H, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
                    age: 0, life: 1.1 + Math.random() * 0.5,
                    color: s.colors[i % s.colors.length], size: 2 + Math.random() * 1.4
                });
            }
        }

        function rocket(s, p) {
            const y = H + (s.y * H - H) * (1 - Math.pow(1 - p, 2));
            ctx.strokeStyle = s.colors[0];
            ctx.lineWidth = s === lastShell ? 5 : 3;
            ctx.beginPath();
            ctx.moveTo(s.x * W, y);
            ctx.lineTo(s.x * W, y + (s === lastShell ? 46 : 26) * (1 - p) + 4);
            ctx.stroke();
        }

        // Where a spark of the last firework is, p = 0..1: shoots out, then falls
        function rayPoint(ray, p, scale) {
            const q = Math.max(0, p);
            const d = reach * (1 - Math.pow(1 - q, 1.9)) * ray.len * scale;
            return [lastShell.x * W + Math.cos(ray.a) * d, lastShell.y * H + Math.sin(ray.a) * d + H * 0.35 * q * q];
        }

        function drawFinale(p, dt) {
            if (p < 1) {
                const hole = rays.map((r) => rayPoint(r, p, 1).map((v) => v.toFixed(1) + "px").join(" "));
                sheet.style.clipPath = "polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0," +
                    hole.join(",") + "," + hole[0] + ",0 0)";
            } else if (!opened) {
                opened = true;
                sheet.remove();
            }

            // Three rings of sparks: the front one rides the opening edge
            [[1, 0.075, 4.2], [0.72, 0.06, 3], [0.45, 0.05, 2.4]].forEach((ring, n) => {
                ctx.globalAlpha = Math.max(0, Math.min(1, (1.12 - p) / 0.3)) * (n ? 0.85 : 1);
                ctx.lineWidth = ring[2];
                rays.forEach((r, i) => {
                    if (n && i % 2 !== n % 2) return;
                    const a = rayPoint(r, p, ring[0]), b = rayPoint(r, p - ring[1], ring[0]);
                    ctx.strokeStyle = r.color;
                    ctx.beginPath();
                    ctx.moveTo(a[0], a[1]);
                    ctx.lineTo(b[0], b[1]);
                    ctx.stroke();
                    // The front sparks shed embers that keep falling over the page
                    if (!n && p < 0.9 && Math.random() < dt * 5) {
                        sparks.push({
                            x: a[0], y: a[1], vx: Math.cos(r.a) * 40, vy: 90 + Math.random() * 120,
                            age: 0, life: 0.5 + Math.random() * 0.5, color: r.color, size: 1.8 + Math.random() * 1.4
                        });
                    }
                });
            });
            ctx.globalAlpha = 1;
        }

        function frame(now) {
            if (!root.isConnected) return;
            const t = (now - startAt) / 1000;
            const dt = Math.min(0.04, (now - last) / 1000);
            last = now;
            ctx.clearRect(0, 0, W, H);
            ctx.lineCap = "round";

            shells.forEach((s) => {
                const p = (t - s.at) / RISE;
                if (p < 0 || s.done) return;
                if (p >= 1) { s.done = true; burst(s); return; }
                rocket(s, p);
            });

            for (let i = sparks.length - 1; i >= 0; i--) {
                const k = sparks[i];
                k.age += dt;
                if (k.age >= k.life) { sparks.splice(i, 1); continue; }
                const drag = Math.pow(0.12, dt);
                k.vx *= drag;
                k.vy = k.vy * drag + 260 * dt;
                k.x += k.vx * dt;
                k.y += k.vy * dt;
                ctx.globalAlpha = Math.min(1, (k.life - k.age) / 0.45);
                ctx.strokeStyle = k.color;
                ctx.lineWidth = k.size;
                ctx.beginPath();
                ctx.moveTo(k.x, k.y);
                ctx.lineTo(k.x - k.vx * 0.07, k.y - k.vy * 0.07);
                ctx.stroke();
            }
            ctx.globalAlpha = 1;

            if (finaleAt) {
                const f = (now - finaleAt) / 1000;
                if (f < RISE) rocket(lastShell, f / RISE);
                else {
                    const p = (f - RISE) / OPEN;
                    if (p < 1.12) drawFinale(p, dt);
                    else if (!sparks.length) { root.remove(); return; }
                }
            }
            requestAnimationFrame(frame);
        }

        return {
            start() {
                const dpr = Math.min(2, window.devicePixelRatio || 1);
                W = window.innerWidth;
                H = window.innerHeight;
                canvas.width = W * dpr;
                canvas.height = H * dpr;
                ctx.scale(dpr, dpr);
                // Far enough that the opening clears every corner of the screen
                reach = Math.max(Math.hypot(W / 2, H * 0.55), Math.hypot(W / 2, H * 0.45)) / 0.86;
                startAt = last = performance.now();
                requestAnimationFrame(frame);
            },
            finale() {
                finaleAt = performance.now();
                root.style.pointerEvents = "none";
            }
        };
    }
})();
