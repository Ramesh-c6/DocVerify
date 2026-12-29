(async function () {
  const existing = await window.ui.getCurrentUser();
  if (existing) {
    window.location.href = window.ui.homeForRole(existing.role);
    return;
  }

  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');
  window.ui.renderNavbar(null, loginForm ? 'login' : 'register');

  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      window.ui.showError('login-error', '');
      const btn = document.getElementById('login-btn');
      btn.disabled = true;
      btn.textContent = 'Signing in...';
      try {
        const res = await window.api.post('/api/auth/login', {
          email: document.getElementById('email').value.trim(),
          password: document.getElementById('password').value,
        });
        window.location.href = window.ui.homeForRole(res.user.role);
      } catch (err) {
        window.ui.showError('login-error', err.message);
        btn.disabled = false;
        btn.textContent = 'Sign In';
      }
    });
  }

  if (registerForm) {
    const typeInput = document.getElementById('accountType');
    const orgFields = document.getElementById('org-fields');
    const orgNameInput = document.getElementById('orgName');
    const fullNameLabel = document.getElementById('fullNameLabel');

    document.querySelectorAll('[data-account-type]').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('[data-account-type]').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        const type = tab.getAttribute('data-account-type');
        typeInput.value = type;
        if (type === 'ORGANIZATION') {
          orgFields.classList.remove('hidden');
          orgNameInput.required = true;
          fullNameLabel.textContent = 'Representative Full Name';
        } else {
          orgFields.classList.add('hidden');
          orgNameInput.required = false;
          fullNameLabel.textContent = 'Full Name';
        }
      });
    });

    registerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      window.ui.showError('register-error', '');
      const btn = document.getElementById('register-btn');
      btn.disabled = true;
      btn.textContent = 'Creating account...';

      const payload = {
        accountType: typeInput.value,
        fullName: document.getElementById('fullName').value.trim(),
        email: document.getElementById('email').value.trim(),
        password: document.getElementById('password').value,
      };
      if (payload.accountType === 'ORGANIZATION') {
        payload.orgName = orgNameInput.value.trim();
        payload.orgType = document.getElementById('orgType').value;
      }

      try {
        const res = await window.api.post('/api/auth/register', payload);
        window.location.href = window.ui.homeForRole(res.user.role);
      } catch (err) {
        window.ui.showError('register-error', err.message);
        btn.disabled = false;
        btn.textContent = 'Create Account';
      }
    });
  }
})();
