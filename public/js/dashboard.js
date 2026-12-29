(async function () {
  const user = await window.ui.requireAuth(['USER', 'ORGANIZATION', 'ADMIN'], 'dashboard');
  if (!user) return;

  window.ui.wireModalCloseButtons();
  document.getElementById('user-digital-id').textContent = user.digitalId;
  document.getElementById('copy-digital-id').addEventListener('click', () => {
    window.ui.copyText(user.digitalId, 'Digital ID copied');
  });

  let documents = [];
  let shares = [];

  // Tab switching
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.getAttribute('data-tab');
      document.getElementById('tab-docs').classList.toggle('hidden', tab !== 'docs');
      document.getElementById('tab-shares').classList.toggle('hidden', tab !== 'shares');
    });
  });

  async function loadVerifiedOrgs() {
    try {
      const res = await window.api.get('/api/documents/meta/verified-orgs');
      const select = document.getElementById('upload-org');
      res.organizations.forEach((org) => {
        const opt = document.createElement('option');
        opt.value = org.id;
        opt.textContent = `${org.orgName} (${org.orgType})`;
        select.appendChild(opt);
      });
    } catch {
      // Non-fatal
    }
  }

  function updateStats() {
    document.getElementById('stat-total').textContent = documents.length;
    document.getElementById('stat-verified').textContent = documents.filter((d) => d.status === 'VERIFIED').length;
    document.getElementById('stat-pending').textContent = documents.filter((d) => d.status === 'PENDING').length;
    document.getElementById('stat-shares').textContent = shares.filter((s) => s.state === 'ACTIVE').length;
  }

  function renderDocs() {
    const tbody = document.getElementById('docs-tbody');
    const q = document.getElementById('doc-search').value.trim().toLowerCase();
    const st = document.getElementById('doc-status-filter').value;
    const cat = document.getElementById('doc-cat-filter').value;

    const filtered = documents.filter((d) => {
      if (st && d.status !== st) return false;
      if (cat && d.category !== cat) return false;
      if (q && !d.title.toLowerCase().includes(q) && !d.documentId.toLowerCase().includes(q)) return false;
      return true;
    });

    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-state">No documents match your view. Upload your first document to get started.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map((d) => {
        const issuerText = d.issuer
          ? `Issued by ${d.issuer.orgName || d.issuer.fullName}`
          : d.assignedOrg
            ? `Assigned: ${d.assignedOrg.orgName}`
            : 'Admin review';
        return `
          <tr>
            <td>
              <strong>${window.ui.escapeHtml(d.title)}</strong>
              <div class="text-sm text-subtle">${window.ui.escapeHtml(window.ui.formatBytes(d.fileSize))}</div>
            </td>
            <td><code class="mono">${window.ui.escapeHtml(d.documentId)}</code></td>
            <td>${window.ui.escapeHtml(window.ui.formatCategory(d.category))}</td>
            <td>${window.ui.statusBadge(d.status)}</td>
            <td class="text-sm text-muted">${window.ui.escapeHtml(issuerText)}</td>
            <td class="text-sm text-muted">${window.ui.escapeHtml(window.ui.formatShortDate(d.createdAt))}</td>
            <td>
              <div class="btn-group">
                <button type="button" class="btn btn-outline btn-sm" data-action="qr" data-id="${window.ui.escapeHtml(d.id)}">QR</button>
                <button type="button" class="btn btn-primary btn-sm" data-action="share" data-id="${window.ui.escapeHtml(d.id)}">Share</button>
                <a class="btn btn-outline btn-sm" href="/api/documents/${encodeURIComponent(d.id)}/download">Download</a>
                <button type="button" class="btn btn-danger-outline btn-sm" data-action="delete" data-id="${window.ui.escapeHtml(d.id)}">Delete</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function renderShares() {
    const tbody = document.getElementById('shares-tbody');
    if (shares.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-state">No share links created yet. Click "Share" on any document to generate a time-limited link.</td></tr>';
      return;
    }

    tbody.innerHTML = shares
      .map((s) => {
        const views = s.maxViews === null ? `${s.viewCount} / ∞` : `${s.viewCount} / ${s.maxViews}`;
        const prot = s.hasPasscode
          ? '<span class="badge badge-info">Passcode</span>'
          : '<span class="badge badge-neutral">Link Only</span>';
        const revokeBtn =
          s.state === 'ACTIVE'
            ? `<button type="button" class="btn btn-danger-outline btn-sm" data-revoke-id="${window.ui.escapeHtml(s.id)}">Revoke</button>`
            : '—';
        return `
          <tr>
            <td>
              <strong>${window.ui.escapeHtml(s.documentTitle || 'Document')}</strong>
              <div class="mono text-sm text-subtle">${window.ui.escapeHtml(s.documentPublicId || '')}</div>
            </td>
            <td>
              <div>${window.ui.escapeHtml(s.recipientName)}</div>
              <div class="text-sm text-subtle">${window.ui.escapeHtml(s.recipientType)}</div>
            </td>
            <td>${prot}</td>
            <td class="mono text-sm">${window.ui.escapeHtml(views)}</td>
            <td class="text-sm text-muted">${window.ui.escapeHtml(window.ui.formatDate(s.expiresAt))}</td>
            <td>${window.ui.statusBadge(s.state)}</td>
            <td>${revokeBtn}</td>
          </tr>
        `;
      })
      .join('');
  }

  async function refreshAll() {
    try {
      const [docsRes, sharesRes] = await Promise.all([
        window.api.get('/api/documents'),
        window.api.get('/api/shares'),
      ]);
      documents = docsRes.documents;
      shares = sharesRes.shares;
      updateStats();
      renderDocs();
      renderShares();
    } catch (err) {
      window.ui.toast(err.message, 'error');
    }
  }

  // Filters
  ['doc-search', 'doc-status-filter', 'doc-cat-filter'].forEach((id) => {
    document.getElementById(id).addEventListener('input', renderDocs);
    document.getElementById(id).addEventListener('change', renderDocs);
  });

  // Upload modal & dropzone
  document.getElementById('open-upload-btn').addEventListener('click', () => {
    window.ui.showError('upload-error', '');
    document.getElementById('upload-form').reset();
    window.ui.openModal('upload-modal');
  });

  const dropzone = document.getElementById('upload-dropzone');
  const fileInput = document.getElementById('upload-file');
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      fileInput.files = e.dataTransfer.files;
    }
  });

  document.getElementById('upload-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    window.ui.showError('upload-error', '');
    const file = fileInput.files[0];
    if (!file) {
      window.ui.showError('upload-error', 'Please select a file.');
      return;
    }
    const fd = new FormData();
    fd.append('title', document.getElementById('upload-title').value.trim());
    fd.append('category', document.getElementById('upload-category').value);
    fd.append('description', document.getElementById('upload-desc').value.trim());
    fd.append('assignedOrgId', document.getElementById('upload-org').value);
    fd.append('file', file);

    const btn = document.getElementById('upload-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Encrypting & Uploading...';
    try {
      const res = await window.api.upload('/api/documents', fd);
      window.ui.closeModal('upload-modal');
      window.ui.toast(`Uploaded ${res.document.documentId}`, 'success');
      await refreshAll();
    } catch (err) {
      window.ui.showError('upload-error', err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Encrypt & Upload';
    }
  });

  // Document row actions
  document.getElementById('docs-tbody').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    const id = btn.getAttribute('data-id');
    const doc = documents.find((d) => d.id === id);
    if (!doc) return;

    if (action === 'qr') {
      try {
        const res = await window.api.get(`/api/documents/${encodeURIComponent(id)}/qr?format=json`);
        document.getElementById('qr-image').src = res.dataUrl;
        document.getElementById('qr-doc-title').textContent = doc.title;
        document.getElementById('qr-doc-id').textContent = doc.documentId;
        document.getElementById('qr-verify-url').value = res.verifyUrl;
        document.getElementById('qr-hash').value = doc.sha256Hash;
        document.getElementById('qr-download-link').href = `/api/documents/${encodeURIComponent(id)}/qr`;
        document.getElementById('qr-download-link').download = `${doc.documentId}-qr.png`;
        document.getElementById('qr-open-verify').href = res.verifyUrl;
        window.ui.openModal('qr-modal');
      } catch (err) {
        window.ui.toast(err.message, 'error');
      }
    } else if (action === 'share') {
      window.ui.showError('share-error', '');
      document.getElementById('share-form').reset();
      document.getElementById('share-doc-id').value = doc.id;
      document.getElementById('share-doc-name').textContent = `${doc.title} (${doc.documentId})`;
      document.getElementById('share-custom-expiry-group').classList.add('hidden');
      document.getElementById('share-form-view').classList.remove('hidden');
      document.getElementById('share-result-view').classList.add('hidden');
      window.ui.openModal('share-modal');
    } else if (action === 'delete') {
      if (!window.confirm(`Delete "${doc.title}" (${doc.documentId})? This also revokes its share links.`)) return;
      try {
        await window.api.del(`/api/documents/${encodeURIComponent(id)}`);
        window.ui.toast('Document deleted', 'success');
        await refreshAll();
      } catch (err) {
        window.ui.toast(err.message, 'error');
      }
    }
  });

  document.getElementById('qr-copy-url').addEventListener('click', () => {
    window.ui.copyText(document.getElementById('qr-verify-url').value, 'Verification URL copied');
  });

  document.getElementById('share-expires').addEventListener('change', (e) => {
    document
      .getElementById('share-custom-expiry-group')
      .classList.toggle('hidden', e.target.value !== 'custom');
  });

  document.getElementById('share-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    window.ui.showError('share-error', '');
    const maxViewsRaw = document.getElementById('share-max-views').value.trim();
    const payload = {
      documentId: document.getElementById('share-doc-id').value,
      recipientName: document.getElementById('share-recipient').value.trim(),
      recipientType: document.getElementById('share-recipient-type').value,
      expiresIn: document.getElementById('share-expires').value,
      customExpiresAt: document.getElementById('share-custom-expiry').value || undefined,
      maxViews: maxViewsRaw ? Number(maxViewsRaw) : null,
      passcode: document.getElementById('share-passcode').value,
    };

    const btn = document.getElementById('share-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Generating...';
    try {
      const res = await window.api.post('/api/shares', payload);
      document.getElementById('share-created-url').value = res.shareUrl;
      const parts = [
        `Expires: ${window.ui.formatDate(res.share.expiresAt)}`,
        res.share.maxViews ? `Max views: ${res.share.maxViews}` : 'Unlimited views',
        res.share.hasPasscode ? 'Passcode protected' : 'No passcode',
      ];
      document.getElementById('share-created-summary').textContent = parts.join(' • ');
      document.getElementById('share-form-view').classList.add('hidden');
      document.getElementById('share-result-view').classList.remove('hidden');
      await refreshAll();
    } catch (err) {
      window.ui.showError('share-error', err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Generate Share Link';
    }
  });

  document.getElementById('share-copy-created').addEventListener('click', () => {
    window.ui.copyText(document.getElementById('share-created-url').value, 'Share URL copied');
  });

  document.getElementById('shares-tbody').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-revoke-id]');
    if (!btn) return;
    const sid = btn.getAttribute('data-revoke-id');
    if (!window.confirm('Revoke this share link immediately? Recipients will lose access.')) return;
    try {
      await window.api.patch(`/api/shares/${encodeURIComponent(sid)}/revoke`, {});
      window.ui.toast('Share link revoked', 'success');
      await refreshAll();
    } catch (err) {
      window.ui.toast(err.message, 'error');
    }
  });

  await Promise.all([loadVerifiedOrgs(), refreshAll()]);
})();
