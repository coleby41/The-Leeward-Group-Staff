(function () {
  var STATUS_URL = "https://status.supabase.com/api/v2/status.json";
  var FETCH_TIMEOUT_MS = 6000;

  function showBanner() {
    var el = document.getElementById("supabaseStatusBanner");
    if (el) el.classList.remove("hidden");
  }

  function checkSupabaseStatus() {
    var banner = document.getElementById("supabaseStatusBanner");
    if (!banner) return;

    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timeoutId = controller
      ? setTimeout(function () { controller.abort(); }, FETCH_TIMEOUT_MS)
      : null;

    fetch(STATUS_URL, controller ? { signal: controller.signal } : {})
      .then(function (res) {
        if (!res.ok) throw new Error("Supabase status check returned " + res.status);
        return res.json();
      })
      .then(function (data) {
        var indicator = data && data.status && data.status.indicator;
        if (indicator && indicator !== "none") showBanner();
      })
      .catch(function (error) {
        console.warn("supabase-status-banner: couldn't check Supabase status, leaving banner hidden.", error);
      })
      .finally(function () {
        if (timeoutId) clearTimeout(timeoutId);
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", checkSupabaseStatus);
  } else {
    checkSupabaseStatus();
  }
})();
