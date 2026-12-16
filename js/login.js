(function () {
  const remember = document.getElementById('rememberMe');
  if (!remember) return;
  let saved = null;
  try { saved = localStorage.getItem('rememberDevice'); } catch (e) {  }
  const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  const phone = standalone || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) <= 820);
  remember.checked = phone || saved === '1';
})();

const loginStep = document.getElementById('loginStep');
const resetStep = document.getElementById('resetStep');
const form = document.getElementById('loginForm');
const message = document.getElementById('loginMessage');
const resetForm = document.getElementById('resetForm');
const resetMessage = document.getElementById('resetMessage');
const loadingOverlay = document.getElementById('loginLoadingOverlay');
const loadingSpinner = document.getElementById('loginLoadingSpinner');
const loadingText = document.getElementById('loginLoadingText');
const errorIcon = document.getElementById('loginErrorIcon');
const errorOkayBtn = document.getElementById('loginErrorOkayBtn');

function setMessage(element, text, type) {
  if (!element) {
    return;
  }

  element.textContent = text;
  element.className = `auth-message ${type}`;
}

function showLoadingPopup() {
  if (!loadingOverlay) return;
  if (loadingSpinner) loadingSpinner.classList.remove('hidden');
  if (errorIcon) errorIcon.classList.add('hidden');
  if (errorOkayBtn) errorOkayBtn.classList.add('hidden');
  if (loadingText) {
    loadingText.textContent = 'Please wait...';
    loadingText.classList.remove('login-loading-text--error');
  }
  loadingOverlay.classList.remove('hidden');
}

function hideLoadingPopup() {
  if (loadingOverlay) loadingOverlay.classList.add('hidden');
}

function showErrorPopup(text) {
  if (!loadingOverlay) return;
  if (loadingSpinner) loadingSpinner.classList.add('hidden');
  if (errorIcon) errorIcon.classList.remove('hidden');
  if (errorOkayBtn) errorOkayBtn.classList.remove('hidden');
  if (loadingText) {
    loadingText.textContent = text;
    loadingText.classList.add('login-loading-text--error');
  }
  loadingOverlay.classList.remove('hidden');
}

if (errorOkayBtn) {
  errorOkayBtn.addEventListener('click', hideLoadingPopup);
}

function showResetStep() {
  if (loginStep) loginStep.style.display = 'none';
  if (resetStep) resetStep.style.display = 'block';
}

function showLoginStep() {
  if (resetStep) resetStep.style.display = 'none';
  if (loginStep) loginStep.style.display = 'block';
}

async function goToResetIfNeeded(profile) {
  if (profile && profile.must_reset_password) {
    showResetStep();
    return true;
  }
  return false;
}

const START_PAGES = { dashboard: '/pages/dashboard.html', projects: '/pages/projects.html', calendar: '/pages/calendar.html', 'my-tasks': '/pages/my-tasks.html' };

function thisDeviceName() {
  const ua = navigator.userAgent || '';
  const device = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'a device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) ? 'Safari' : /iPhone|iPad/.test(ua) ? 'Home-screen app' : '';
  return browser ? `${device} · ${browser}` : device;
}

async function afterSignIn(profile) {
  let page = START_PAGES.dashboard;
  try {
    const { data } = await window.supabaseClient.from('account_settings')
      .select('start_page, new_signin_alert').eq('staff_id', profile.id).maybeSingle();
    if (data && START_PAGES[data.start_page]) page = START_PAGES[data.start_page];
    if (!data || data.new_signin_alert !== false) {
      const when = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      await window.supabaseClient.from('notifications').insert({
        user_id: profile.id,
        title: 'New sign-in',
        message: `${thisDeviceName()} signed in to your account (${when}). Not you? Sign it out in Account settings and change your password.`,
        type: 'security',
        link_url: '/pages/account-settings.html#acctSecurity',
        link_label: 'Account settings',
      });
    }
  } catch (e) {  }
  return page;
}

if (form) {
  form.addEventListener('submit', async function (event) {
    event.preventDefault();

    const username = document.getElementById('username').value.trim();
    const password = document.getElementById('password').value.trim();

    if (!username || !password) {
      showErrorPopup('Please enter your username and password.');
      return;
    }

    setMessage(message, '', '');
    showLoadingPopup();

    const matchedUser = await window.signInWithSupabase(username, password, message);
    if (!matchedUser) {
      const errorText = message ? message.textContent : '';
      setMessage(message, '', '');
      showErrorPopup(errorText || 'Unable to sign in. Try again.');
      return;
    }

    try {
      const remember = document.getElementById('rememberMe');
      if (remember && remember.checked) localStorage.setItem('rememberDevice', '1');
      else localStorage.setItem('rememberDevice', '0');
      localStorage.setItem('lastActivityAt', String(Date.now()));
    } catch (e) {  }

    if (await goToResetIfNeeded(matchedUser)) {
      hideLoadingPopup();
      return;
    }

    const startPage = await afterSignIn(matchedUser);
    setTimeout(() => {
      window.location.href = startPage;
    }, 700);
  });
}

if (resetForm) {
  resetForm.addEventListener('submit', async function (event) {
    event.preventDefault();

    const newPassword = document.getElementById('newPassword').value;
    const confirmPassword = document.getElementById('confirmPassword').value;

    if (newPassword.length < 8) {
      showErrorPopup('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      showErrorPopup('Passwords do not match.');
      return;
    }
    if (!window.supabaseClient) {
      showErrorPopup('Unable to reach the server. Try again.');
      return;
    }

    showLoadingPopup();

    const { error } = await window.supabaseClient.auth.updateUser({ password: newPassword });
    if (error) {
      showErrorPopup(error.message || 'Unable to set your new password. Try again.');
      return;
    }

    if (typeof window.clearMustResetPassword === 'function') {
      await window.clearMustResetPassword();
    }

    setTimeout(() => {
      window.location.href = '/pages/dashboard.html';
    }, 700);
  });
}

if (new URLSearchParams(window.location.search).get('mustReset') === '1') {
  showResetStep();
}
