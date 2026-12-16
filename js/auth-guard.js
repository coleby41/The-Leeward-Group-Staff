(function () {
  const lastSegment = window.location.pathname.split('/').pop() || '';
  const normalizedPage = lastSegment.replace(/\.html$/i, '');
  const isLoginPage = normalizedPage === '' || normalizedPage === 'index' || normalizedPage === 'login';

  async function checkSession() {
    if (!window.supabaseClient) {
      return;
    }

    const { data } = await window.supabaseClient.auth.getSession();
    const session = data?.session || null;

    if (!session) {
      if (!isLoginPage) window.location.replace('/pages/login.html');
      return;
    }

    const profileRow = await window.supabaseInitialProfilePromise;

    if (profileRow?.must_reset_password) {
      if (!isLoginPage) window.location.replace('/pages/login.html?mustReset=1');
      return;
    }

    if (isLoginPage) { window.location.replace('/pages/dashboard.html'); return; }

    window.supabaseClient.rpc('my_session_ok').then(function (res) {
      if (res && !res.error && res.data === false) {
        window.supabaseClient.auth.signOut({ scope: 'local' }).finally(function () {
          try { localStorage.removeItem('staffProfile'); } catch (e) {  }
          window.location.replace('/pages/login.html');
        });
      }
    }, function () {  });
  }

  checkSession();
})();
