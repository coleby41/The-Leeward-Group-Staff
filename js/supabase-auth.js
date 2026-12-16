(function () {
  const config = window.SUPABASE_CONFIG || {};
  const isConfigured = Boolean(config.url && config.url !== 'YOUR_SUPABASE_URL' && config.anonKey && config.anonKey !== 'YOUR_SUPABASE_ANON_KEY');

  let supabaseClient = null;
  let currentProfile = null;

  function setStatusText(element, text, type) {
    if (!element) return;
    element.textContent = text;
    element.className = `auth-message ${type}`;
  }

  function getPageName() {
    return window.location.pathname.split('/').pop() || '/index.html';
  }

  function redirectToLogin() {
    if (getPageName() !== '/pages/login.html') window.location.href = '/pages/login.html';
  }

  window.getSupabaseUserGroups = function (profile) {
    if (!profile) return [];
    if (Array.isArray(profile.workgroup)) {
      return profile.workgroup.map((group) => String(group).trim().toLowerCase()).filter(Boolean);
    }
    if (typeof profile.workgroup === 'string') {
      return [profile.workgroup.trim().toLowerCase()].filter(Boolean);
    }
    return [];
  };

  window.isSupabaseUserInGroup = function (profile, group) {
    const normalizedGroup = String(group || '').trim().toLowerCase();
    if (!normalizedGroup) return false;
    return window.getSupabaseUserGroups(profile).includes(normalizedGroup);
  };

  window.isSupabaseConfigured = function () {
    return isConfigured;
  };

  function ensureClient() {
    if (supabaseClient) return supabaseClient;
    if (!isConfigured || !window.supabase) return null;
    const { createClient } = window.supabase;
    supabaseClient = window.supabaseClient = createClient(config.url, config.anonKey);
    return supabaseClient;
  }

  async function loadProfileForSession(session) {
    if (!session || !supabaseClient) {
      currentProfile = null;
      window.currentSupabaseProfile = null;
      localStorage.removeItem('staffProfile');
      return null;
    }

    const { data: profile, error } = await supabaseClient
      .from('staff_users')
      .select('id, username, full_name, workgroup, role, manager_id, employee_code, account_notes, active, created_at, auth_user_id, must_reset_password')
      .eq('auth_user_id', session.user.id)
      .maybeSingle();

    if (error || !profile) {
      console.warn('supabase-auth: signed in but no matching staff_users row', error);
      currentProfile = null;
      window.currentSupabaseProfile = null;
      localStorage.removeItem('staffProfile');
      return null;
    }

    currentProfile = { ...profile, uid: profile.id };
    window.currentSupabaseProfile = currentProfile;
    localStorage.setItem('staffProfile', JSON.stringify(currentProfile));
    return currentProfile;
  }

  window.signOutUser = async function () {
    if (supabaseClient) {
      await supabaseClient.auth.signOut();
    }
    currentProfile = null;
    window.currentSupabaseProfile = null;
    localStorage.removeItem('staffProfile');
    redirectToLogin();
  };

  window.signInWithSupabase = async function (username, password, statusElement) {
    if (!isConfigured) {
      setStatusText(statusElement, 'Supabase is not configured yet. Add your URL and anon key to supabase-config.js.', 'error');
      return null;
    }

    const client = ensureClient();
    if (!client) {
      setStatusText(statusElement, 'Unable to reach the server. Try again.', 'error');
      return null;
    }

    const { data: authEmail, error: lookupError } = await client.rpc('get_login_email', { p_username: username });

    if (lookupError || !authEmail) {
      setStatusText(statusElement, 'Incorrect username or password.', 'error');
      return null;
    }

    const { data: signInData, error: signInError } = await client.auth.signInWithPassword({
      email: authEmail,
      password,
    });

    if (signInError || !signInData?.session) {
      setStatusText(statusElement, 'Incorrect username or password.', 'error');
      return null;
    }

    const profile = await loadProfileForSession(signInData.session);

    if (!profile) {
      await client.auth.signOut();
      setStatusText(statusElement, 'This account is not set up correctly. Please contact the IT department.', 'error');
      return null;
    }

    if (profile.active === false) {
      await client.auth.signOut();
      setStatusText(statusElement, 'This account has been deactivated. Please contact the IT department for assistance.', 'error');
      return null;
    }

    return profile;
  };

  window.createSupabaseUser = async function (payload, statusElement) {
    if (!isConfigured) {
      setStatusText(statusElement, 'Supabase is not configured yet. Add your URL and anon key to supabase-config.js.', 'error');
      return null;
    }

    const client = ensureClient();
    if (!client) {
      setStatusText(statusElement, 'Unable to reach the server. Try again.', 'error');
      return null;
    }

    const { data: sessionData } = await client.auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) {
      setStatusText(statusElement, 'Your session has expired. Please sign in again.', 'error');
      return null;
    }

    let response;
    try {
      response = await fetch(`${config.url}/functions/v1/create-staff-account`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          full_name: payload.name,
          username: payload.username,
          workgroup: payload.group || 'Operations',
        }),
      });
    } catch (networkError) {
      console.error('createSupabaseUser: network error calling Edge Function', networkError);
      setStatusText(statusElement, 'Unable to reach the server. Try again.', 'error');
      return null;
    }

    const result = await response.json().catch(() => ({}));

    if (!response.ok || result.error) {
      setStatusText(statusElement, result.error || 'Unable to create user.', 'error');
      return null;
    }

    return { ...result.staff_user, temp_password: result.temp_password };
  };

  window.clearMustResetPassword = async function () {
    const client = ensureClient();
    if (!client) return;
    await client.rpc('clear_must_reset_password');
    if (currentProfile) {
      currentProfile = { ...currentProfile, must_reset_password: false };
      window.currentSupabaseProfile = currentProfile;
      localStorage.setItem('staffProfile', JSON.stringify(currentProfile));
    }
  };

  let resolveInitialProfile;
  window.supabaseInitialProfilePromise = new Promise((resolve) => { resolveInitialProfile = resolve; });

  const client = ensureClient();
  if (client) {
    let firstFire = true;
    client.auth.onAuthStateChange((_event, session) => {
      const profilePromise = loadProfileForSession(session);
      if (firstFire) {
        firstFire = false;
        profilePromise.then(resolveInitialProfile);
      }
    });
  } else {
    resolveInitialProfile(null);
  }
})();
