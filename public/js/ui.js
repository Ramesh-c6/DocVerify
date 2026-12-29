/* Shared UI helpers: XSS escaping, auth navbar, toasts, modals, formatting */
window.ui = (function () {
  function escapeHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function formatShortDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatCategory(cat) {
    const map = {
      ID_PROOF: 'ID Proof',
      EDUCATION: 'Education',
      EMPLOYMENT: 'Employment',
      GOVERNMENT: 'Government',
      CERTIFICATE: 'Certificate',
      OTHER: 'Other',
    };
    return map[cat] || cat || 'Other';
  }

  function statusBadge(status) {
    const s = String(status || 'PENDING').toUpperCase();
    const cls = s.toLowerCase();
    const label = s.replace(/_/g, ' ');
    return `<span class="badge badge-${escapeHtml(cls)}">${escapeHtml(label)}</span>`;
  }

  function toast(message, type = 'info') {
    let container = document.getElementById('toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }
    const el = document.createElement('div');
    el.className = `toast ${type === 'success' ? 'toast-success' : type === 'error' ? 'toast-error' : ''}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }

  async function copyText(text, label = 'Copied to clipboard') {
    try {
      await navigator.clipboard.writeText(text);
      toast(label, 'success');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast(label, 'success');
    }
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  function wireModalCloseButtons() {
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });
  }

  function homeForRole(role) {
    if (role === 'ADMIN') return '/admin.html';
    if (role === 'ORGANIZATION') return '/org.html';
    return '/dashboard.html';
  }

  async function getCurrentUser() {
    try {
      const res = await window.api.get('/api/auth/me');
      return res.user;
    } catch {
      return null;
    }
  }

  function renderNavbar(user, active = '') {
    const host = document.getElementById('navbar');
    if (!host) return;

    let links = `<a class="nav-link ${active === 'verify' ? 'active' : ''}" href="/verify">Verify ID</a>`;
    if (user) {
      if (user.role === 'USER') {
        links += `<a class="nav-link ${active === 'dashboard' ? 'active' : ''}" href="/dashboard.html">My Vault</a>`;
      } else if (user.role === 'ORGANIZATION') {
        links += `<a class="nav-link ${active === 'org' ? 'active' : ''}" href="/org.html">Org Portal</a>`;
        links += `<a class="nav-link ${active === 'dashboard' ? 'active' : ''}" href="/dashboard.html">My Vault</a>`;
      } else if (user.role === 'ADMIN') {
        links += `<a class="nav-link ${active === 'admin' ? 'active' : ''}" href="/admin.html">Admin</a>`;
        links += `<a class="nav-link ${active === 'dashboard' ? 'active' : ''}" href="/dashboard.html">My Vault</a>`;
      }
      const label = user.orgName ? `${user.orgName} (${user.role})` : user.fullName;
      links += `<span class="nav-user-chip">${escapeHtml(label)}</span>`;
      links += `<button type="button" class="btn btn-outline btn-sm" id="nav-logout-btn">Sign Out</button>`;
    } else {
      links += `<a class="nav-link ${active === 'login' ? 'active' : ''}" href="/login.html">Sign In</a>`;
      links += `<a class="btn btn-primary btn-sm" href="/register.html">Create Account</a>`;
    }

    host.innerHTML = `
      <div class="navbar-inner">
        <a class="brand" href="/">
          <span class="brand-mark">DV</span>
          <span>DocVerify</span>
        </a>
        <nav class="nav-links">${links}</nav>
      </div>
    `;

    const logoutBtn = document.getElementById('nav-logout-btn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        try {
          await window.api.post('/api/auth/logout');
        } finally {
          window.location.href = '/login.html';
        }
      });
    }
  }

  async function requireAuth(allowedRoles = null, activeNav = '') {
    const user = await getCurrentUser();
    if (!user) {
      window.location.href = '/login.html';
      return null;
    }
    if (allowedRoles && !allowedRoles.includes(user.role)) {
      window.location.href = homeForRole(user.role);
      return null;
    }
    renderNavbar(user, activeNav);
    return user;
  }

  function showError(elId, msg) {
    const el = document.getElementById(elId);
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  return {
    escapeHtml,
    formatDate,
    formatShortDate,
    formatBytes,
    formatCategory,
    statusBadge,
    toast,
    copyText,
    openModal,
    closeModal,
    wireModalCloseButtons,
    homeForRole,
    getCurrentUser,
    renderNavbar,
    requireAuth,
    showError,
  };
})();
