(function () {
  "use strict";

  const CONFIG = {
    idleTimeoutMs: 5 * 60 * 1000,
    warningBeforeMs: 30 * 1000,
    loginPage: "/index.html",
  };
  const REMEMBER_KEY = "rememberDevice";
  const LAST_ACTIVITY_KEY = "lastActivityAt";

  function isRemembered() {
    try { return localStorage.getItem(REMEMBER_KEY) === "1"; } catch (e) { return false; }
  }

  function isPhone() {
    const mq = q => window.matchMedia && window.matchMedia(q).matches;
    return mq("(display-mode: standalone)") || window.navigator.standalone === true ||
      (mq("(pointer: coarse)") && Math.min(screen.width, screen.height) <= 820);
  }

  if (isRemembered() || isPhone()) return;

  let idleTimer = null;
  let warningTimer = null;
  let warningEl = null;
  let signingOut = false;

  function now() { return Date.now(); }

  function readLastActivity() {
    try {
      const v = Number(localStorage.getItem(LAST_ACTIVITY_KEY));
      return Number.isFinite(v) && v > 0 ? v : 0;
    } catch (e) { return 0; }
  }

  function writeLastActivity(t) {
    try { localStorage.setItem(LAST_ACTIVITY_KEY, String(t)); } catch (e) {  }
  }

  async function goToLogin() {
    if (signingOut || isRemembered()) return;
    signingOut = true;
    if (typeof window.signOutUser === "function") {
      await window.signOutUser();
    } else {
      localStorage.removeItem("staffProfile");
      window.location.href = CONFIG.loginPage + "?reason=idle";
    }
  }

  function showWarning() {
    if (warningEl) return;
    warningEl = document.createElement("div");
    warningEl.textContent = "You will be logged out soon due to inactivity.";
    warningEl.style.cssText =
      "position:fixed;bottom:20px;right:20px;z-index:9999;background:#333;color:#fff;" +
      "padding:12px 18px;border-radius:6px;font-family:sans-serif;font-size:14px;" +
      "box-shadow:0 2px 8px rgba(0,0,0,.3);";
    document.body.appendChild(warningEl);
  }

  function clearWarning() {
    if (warningEl) { warningEl.remove(); warningEl = null; }
  }

  function schedule() {
    clearTimeout(idleTimer);
    clearTimeout(warningTimer);
    const remaining = CONFIG.idleTimeoutMs - (now() - (readLastActivity() || now()));
    if (remaining <= 0) { goToLogin(); return; }
    if (remaining > CONFIG.warningBeforeMs) {
      warningTimer = setTimeout(showWarning, remaining - CONFIG.warningBeforeMs);
    } else {
      showWarning();
    }
    idleTimer = setTimeout(check, remaining);
  }

  function check() {
    if (isRemembered()) { clearWarning(); return; }
    const idleFor = now() - (readLastActivity() || now());
    if (idleFor >= CONFIG.idleTimeoutMs) goToLogin();
    else { clearWarning(); schedule(); }
  }

  let lastWrite = 0;
  function onActivity() {
    const t = now();
    clearWarning();
    if (t - lastWrite > 5000) { lastWrite = t; writeLastActivity(t); schedule(); }
  }

  ["mousemove", "mousedown", "keydown", "scroll", "touchstart", "click"].forEach((event) => {
    document.addEventListener(event, onActivity, { passive: true });
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") check();
  });
  window.addEventListener("pageshow", check);

  window.addEventListener("storage", (e) => {
    if (e.key === LAST_ACTIVITY_KEY) { clearWarning(); schedule(); }
    if (e.key === REMEMBER_KEY && isRemembered()) { clearTimeout(idleTimer); clearTimeout(warningTimer); clearWarning(); }
  });

  const last = readLastActivity();
  if (last && now() - last >= CONFIG.idleTimeoutMs) {
    goToLogin();
  } else {
    writeLastActivity(now());
    lastWrite = now();
    schedule();
  }
})();
