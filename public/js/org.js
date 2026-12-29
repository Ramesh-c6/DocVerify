(async function () {
  const user = await window.ui.requireAuth(['ORGANIZATION', 'ADMIN'], 'org');
  if (!user) return;
  window.ui.wireModalCloseButtons();

  const canVerify = user.role === 'ADMIN' || Boolean(user.orgVerified);
  document.getElementById('org-title').textContent = user.orgName || 'Organization Portal';
  document.getElementById('org-digital-id').textContent = user.digitalId;
  document.getElementById('org-verified-badge').innerHTML = canVerify
    ? '<span class="badge badge-verified">Verified Issuer</span>'
    : '<span class="badge badge-pending">Pending Approval</span>';

  if (!canVerify) {
    document.getElementById('org-unverified-banner').classList.remove('hidden');
    document.getElementById('issue-submit-btn').disabled = true;
  }

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.getAttribute('data-tab');
      document.getElementById('tab-queue').classList.toggle('hidden', tab !== 'queue');
      document.getElementById('tab-issue').classList.toggle('hidden', tab !== 'issue');
      document.getElementById('tab-issued').classList.toggle('hidden', tab !== 'issued');
    });
  });

  async function loadQueue() {
    try {
      const res = await window.api.get('/api/documents/org-queue');
      renderQueue(res.assigned || []);
      renderIssued(res.issued || []);
    } catch (err) {
      window.ui.toast(err.message, 'error');
    }
  }

  function renderQueue(items) {
    const tbody = document.getElementById('queue-tbody');
    if (items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No documents assigned to your organization yet.</td></tr>';
      return;
    }
    tbody.innerHTML = items
      .map((d) => {
        const actions = canVerify
          ? `
            <a class="btn btn-outline btn-sm" href="/api/documents/${encodeURIComponent(d.id)}/download">Inspect</a>
            ${d.status !== 'VERIFIED' ? `<button type="button" class="btn btn-success btn-sm" data-review-doc="${window.ui.escapeHtml(d.documentId)}" data-decision="VERIFIED" data-title="${window.ui.escapeHtml(d.title)}">Verify</button>` : ''}
            ${d.status === 'PENDING' ? `<button type="button" class="btn btn-danger-outline btn-sm" data-review-doc="${window.ui.escapeHtml(d.documentId)}" data-decision="REJECTED" data-title="${window.ui.escapeHtml(d.title)}">Reject</button>` : ''}
            ${d.status === 'VERIFIED' ? `<button type="button" class="btn btn-danger-outline btn-sm" data-review-doc="${window.ui.escapeHtml(d.documentId)}" data-decision="REVOKED" data-title="${window.ui.escapeHtml(d.title)}">Revoke</button>` : ''}
          `
          : '<span class="text-sm text-subtle">Awaiting approval</span>';
        return `
          <tr>
            <td><strong>${window.ui.escapeHtml(d.title)}</strong><div class="text-sm text-subtle">${window.ui.escapeHtml(window.ui.formatCategory(d.category))}</div></td>
            <td><code class="mono">${window.ui.escapeHtml(d.documentId)}</code></td>
            <td>${window.ui.escapeHtml(d.owner ? d.owner.fullName : '—')}<div class="text-sm text-subtle">${window.ui.escapeHtml(d.owner ? d.owner.digitalId : '')}</div></td>
            <td>${window.ui.statusBadge(d.status)}</td>
            <td class="text-sm text-muted">${window.ui.escapeHtml(window.ui.formatShortDate(d.createdAt))}</td>
            <td><div class="btn-group">${actions}</div></td>
          </tr>
        `;
      })
      .join('');
  }

  function renderIssued(items) {
    const tbody = document.getElementById('issued-tbody');
    if (items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No documents issued yet. Use the "Issue Document" tab to issue credentials.</td></tr>';
      return;
    }
    tbody.innerHTML = items
      .map((d) => `
        <tr>
          <td><strong>${window.ui.escapeHtml(d.title)}</strong><div class="text-sm text-subtle">${window.ui.escapeHtml(window.ui.formatCategory(d.category))}</div></td>
          <td><code class="mono">${window.ui.escapeHtml(d.documentId)}</code></td>
          <td>${window.ui.escapeHtml(d.owner ? d.owner.fullName : '—')}<div class="text-sm text-subtle">${window.ui.escapeHtml(d.owner ? d.owner.email : '')}</div></td>
          <td>${window.ui.statusBadge(d.status)}</td>
          <td class="text-sm text-muted">${window.ui.escapeHtml(window.ui.formatShortDate(d.issuedAt || d.createdAt))}</td>
          <td>
            <div class="btn-group">
              <a class="btn btn-outline btn-sm" href="${window.ui.escapeHtml(d.verifyUrl)}" target="_blank" rel="noopener">Verify Page</a>
              ${d.status === 'VERIFIED' && canVerify ? `<button type="button" class="btn btn-danger-outline btn-sm" data-review-doc="${window.ui.escapeHtml(d.documentId)}" data-decision="REVOKED" data-title="${window.ui.escapeHtml(d.title)}">Revoke</button>` : ''}
            </div>
          </td>
        </tr>
      `)
      .join('');
  }

  document.body.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-review-doc]');
    if (!btn) return;
    const docId = btn.getAttribute('data-review-doc');
    const decision = btn.getAttribute('data-decision');
    const title = btn.getAttribute('data-title');

    window.ui.showError('review-error', '');
    document.getElementById('review-doc-id').value = docId;
    document.getElementById('review-decision').value = decision;
    document.getElementById('review-note').value = '';
    document.getElementById('review-modal-title').textContent = `${decision} Document`;
    document.getElementById('review-summary').textContent = `Confirm marking "${title}" (${docId}) as ${decision}.`;
    const submitBtn = document.getElementById('review-submit-btn');
    submitBtn.className = `btn ${decision === 'VERIFIED' ? 'btn-success' : 'btn-danger'}`;
    submitBtn.textContent = `Mark as ${decision}`;
    window.ui.openModal('review-modal');
  });

  document.getElementById('review-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    window.ui.showError('review-error', '');
    const docId = document.getElementById('review-doc-id').value;
    const decision = document.getElementById('review-decision').value;
    const reviewNote = document.getElementById('review-note').value.trim();

    try {
      await window.api.patch(`/api/verify/${encodeURIComponent(docId)}/review`, { decision, reviewNote });
      window.ui.closeModal('review-modal');
      window.ui.toast(`Document marked as ${decision}`, 'success');
      await loadQueue();
    } catch (err) {
      window.ui.showError('review-error', err.message);
    }
  });

  document.getElementById('issue-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    window.ui.showError('issue-error', '');
    const file = document.getElementById('issue-file').files[0];
    if (!file) return;

    const fd = new FormData();
    fd.append('recipientIdentifier', document.getElementById('issue-recipient').value.trim());
    fd.append('title', document.getElementById('issue-title').value.trim());
    fd.append('category', document.getElementById('issue-category').value);
    fd.append('description', document.getElementById('issue-desc').value.trim());
    fd.append('file', file);

    const btn = document.getElementById('issue-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Issuing...';
    try {
      const res = await window.api.upload('/api/documents/issue', fd);
      document.getElementById('issue-form').reset();
      window.ui.toast(`Issued ${res.document.documentId} as VERIFIED`, 'success');
      await loadQueue();
    } catch (err) {
      window.ui.showError('issue-error', err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Issue Verified Document';
    }
  });

  await loadQueue();
})();
