(async function () {
  const user = await window.ui.getCurrentUser();
  window.ui.renderNavbar(user, '');

  const container = document.getElementById('share-container');

  function getTokenFromUrl() {
    const parts = window.location.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && parts[0] === 'share') return decodeURIComponent(parts[1]);
    return new URLSearchParams(window.location.search).get('token') || '';
  }

  const token = getTokenFromUrl();
  if (!token) {
    container.innerHTML = '<div class="status-hero banner-danger mb-0"><h2>Invalid Share Link</h2><p>No share token was provided in the URL.</p></div>';
    return;
  }

  async function loadShare() {
    try {
      const data = await window.api.get(`/api/shares/public/${encodeURIComponent(token)}`);

      if (data.requiresPasscode && !data.unlocked) {
        container.className = 'card';
        container.innerHTML = `
          <h1 class="page-title mb-1">Protected Document</h1>
          <p class="page-subtitle mb-2">
            Shared with <strong>${window.ui.escapeHtml(data.recipientName)}</strong> (${window.ui.escapeHtml(data.recipientType)}).
            Expires ${window.ui.escapeHtml(window.ui.formatDate(data.expiresAt))}.
          </p>
          <div id="unlock-error" class="form-error hidden"></div>
          <form id="unlock-form" style="max-width:360px;">
            <div class="form-group">
              <label for="unlock-passcode">Enter Share Passcode</label>
              <input type="password" id="unlock-passcode" class="input" required placeholder="Passcode provided by sender" autofocus />
            </div>
            <button type="submit" class="btn btn-primary btn-block" id="unlock-btn">Unlock Document</button>
          </form>
        `;

        document.getElementById('unlock-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          window.ui.showError('unlock-error', '');
          const btn = document.getElementById('unlock-btn');
          btn.disabled = true;
          btn.textContent = 'Verifying...';
          try {
            await window.api.post(`/api/shares/public/${encodeURIComponent(token)}/unlock`, {
              passcode: document.getElementById('unlock-passcode').value,
            });
            await loadShare();
          } catch (err) {
            window.ui.showError('unlock-error', err.message);
            btn.disabled = false;
            btn.textContent = 'Unlock Document';
          }
        });
        return;
      }

      const d = data.document;
      const viewsText =
        data.maxViews === null
          ? 'Unlimited'
          : `${data.remainingViews} of ${data.maxViews} remaining`;

      container.className = 'card';
      container.innerHTML = `
        <div class="page-header mb-2">
          <div>
            <h1 class="page-title">${window.ui.escapeHtml(d.title)}</h1>
            <p class="page-subtitle">
              Shared securely with <strong>${window.ui.escapeHtml(data.recipientName)}</strong> (${window.ui.escapeHtml(data.recipientType)})
            </p>
          </div>
          ${window.ui.statusBadge(d.status)}
        </div>

        <div class="meta-grid mb-2">
          <div class="meta-item">
            <div class="meta-label">Document ID</div>
            <div class="meta-value mono">${window.ui.escapeHtml(d.documentId)}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Category</div>
            <div class="meta-value">${window.ui.escapeHtml(window.ui.formatCategory(d.category))}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Document Holder</div>
            <div class="meta-value">${window.ui.escapeHtml(d.ownerName)}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Issuer</div>
            <div class="meta-value">${window.ui.escapeHtml(d.issuerName || 'Self-uploaded')}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Link Expires</div>
            <div class="meta-value">${window.ui.escapeHtml(window.ui.formatDate(data.expiresAt))}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Views Remaining</div>
            <div class="meta-value">${window.ui.escapeHtml(viewsText)}</div>
          </div>
        </div>

        <div class="banner banner-info text-sm">
          Downloading or opening the file consumes 1 view and is recorded in the audit log.
        </div>

        <div class="btn-group mt-1">
          <button type="button" class="btn btn-primary" id="share-download-btn">
            Download Document (${window.ui.escapeHtml(window.ui.formatBytes(d.fileSize))})
          </button>
          <a class="btn btn-outline" href="${window.ui.escapeHtml(d.verifyUrl)}" target="_blank" rel="noopener">
            Verify Authenticity
          </a>
        </div>
      `;

      document.getElementById('share-download-btn').addEventListener('click', () => {
        window.location.href = `/api/shares/public/${encodeURIComponent(token)}/file`;
        setTimeout(() => loadShare(), 1200);
      });
    } catch (err) {
      container.className = 'card';
      const title =
        err.data && err.data.state === 'EXPIRED'
          ? 'Link Expired'
          : err.data && err.data.state === 'REVOKED'
            ? 'Link Revoked'
            : err.data && err.data.state === 'LIMIT_REACHED'
              ? 'View Limit Reached'
              : 'Share Link Unavailable';
      container.innerHTML = `
        <div class="status-hero banner-danger mb-0">
          <h2>${window.ui.escapeHtml(title)}</h2>
          <p>${window.ui.escapeHtml(err.message)}</p>
        </div>
      `;
    }
  }

  await loadShare();
})();
