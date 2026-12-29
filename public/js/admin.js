(async function () {
  const admin = await window.ui.requireAuth(['ADMIN'], 'admin');
  if (!admin) return;

  let auditPage = 1;
  let auditTotalPages = 1;

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.getAttribute('data-tab');
      document.getElementById('tab-users').classList.toggle('hidden', tab !== 'users');
      document.getElementById('tab-documents').classList.toggle('hidden', tab !== 'documents');
      document.getElementById('tab-audit').classList.toggle('hidden', tab !== 'audit');
    });
  });

  async function loadStats() {
    const { stats } = await window.api.get('/api/admin/stats');
    document.getElementById('kpi-users').textContent = stats.totalUsers;
    document.getElementById('kpi-pending-orgs').textContent = stats.pendingOrgs;
    document.getElementById('kpi-total-orgs').textContent = `${stats.totalOrgs} total orgs`;
    document.getElementById('kpi-docs').textContent = stats.totalDocs;
    document.getElementById('kpi-docs-sub').textContent = `${stats.verifiedDocs} verified • ${stats.pendingDocs} pending`;
    document.getElementById('kpi-shares').textContent = stats.activeShares;
    document.getElementById('kpi-verifications').textContent = stats.totalVerifications;
    document.getElementById('kpi-verifications-sub').textContent = `${stats.recentVerifications} in last 7 days`;
  }

  async function loadUsers() {
    const q = new URLSearchParams();
    const search = document.getElementById('user-search').value.trim();
    const role = document.getElementById('user-role-filter').value;
    if (search) q.set('search', search);
    if (role) q.set('role', role);

    const { users } = await window.api.get(`/api/admin/users?${q.toString()}`);
    const tbody = document.getElementById('users-tbody');
    if (users.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No matching accounts found.</td></tr>';
      return;
    }

    tbody.innerHTML = users
      .map((u) => {
        const orgInfo = u.orgName
          ? `${window.ui.escapeHtml(u.orgName)} <span class="text-subtle text-sm">(${window.ui.escapeHtml(u.orgType)})</span>`
          : window.ui.escapeHtml(u.role);
        const badges = [
          u.isActive ? '<span class="badge badge-active">Active</span>' : '<span class="badge badge-revoked">Suspended</span>',
          u.role === 'ORGANIZATION'
            ? u.orgVerified
              ? '<span class="badge badge-verified">Verified Org</span>'
              : '<span class="badge badge-pending">Pending Org</span>'
            : '',
        ].join(' ');

        const orgBtn =
          u.role === 'ORGANIZATION'
            ? u.orgVerified
              ? `<button type="button" class="btn btn-outline btn-sm" data-user-id="${window.ui.escapeHtml(u.id)}" data-org-verified="false">Revoke Org</button>`
              : `<button type="button" class="btn btn-success btn-sm" data-user-id="${window.ui.escapeHtml(u.id)}" data-org-verified="true">Approve Org</button>`
            : '';
        const activeBtn =
          u.id !== admin.id
            ? u.isActive
              ? `<button type="button" class="btn btn-danger-outline btn-sm" data-user-id="${window.ui.escapeHtml(u.id)}" data-is-active="false">Suspend</button>`
              : `<button type="button" class="btn btn-outline btn-sm" data-user-id="${window.ui.escapeHtml(u.id)}" data-is-active="true">Activate</button>`
            : '';

        return `
          <tr>
            <td><strong>${window.ui.escapeHtml(u.fullName)}</strong><div class="text-sm text-subtle">${window.ui.escapeHtml(u.email)}</div></td>
            <td><code class="mono">${window.ui.escapeHtml(u.digitalId)}</code></td>
            <td>${orgInfo}</td>
            <td class="text-sm">${u.ownedDocumentCount} owned / ${u.issuedDocumentCount} issued</td>
            <td><div class="btn-group">${badges}</div></td>
            <td><div class="btn-group">${orgBtn}${activeBtn}</div></td>
          </tr>
        `;
      })
      .join('');
  }

  async function loadDocuments() {
    const q = new URLSearchParams();
    const search = document.getElementById('adoc-search').value.trim();
    const status = document.getElementById('adoc-status-filter').value;
    if (search) q.set('search', search);
    if (status) q.set('status', status);

    const { documents } = await window.api.get(`/api/admin/documents?${q.toString()}`);
    const tbody = document.getElementById('adocs-tbody');
    if (documents.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No matching documents found.</td></tr>';
      return;
    }

    tbody.innerHTML = documents
      .map((d) => `
        <tr>
          <td><strong>${window.ui.escapeHtml(d.title)}</strong><div class="text-sm text-subtle">${window.ui.escapeHtml(window.ui.formatCategory(d.category))}</div></td>
          <td><code class="mono">${window.ui.escapeHtml(d.documentId)}</code></td>
          <td>${window.ui.escapeHtml(d.owner.fullName)}<div class="text-sm text-subtle">${window.ui.escapeHtml(d.owner.email)}</div></td>
          <td>${window.ui.statusBadge(d.status)}</td>
          <td class="text-sm text-muted">${window.ui.escapeHtml(window.ui.formatShortDate(d.createdAt))}</td>
          <td>
            <div class="btn-group">
              <a class="btn btn-outline btn-sm" href="/api/documents/${encodeURIComponent(d.id)}/download">Download</a>
              <a class="btn btn-outline btn-sm" href="${window.ui.escapeHtml(d.verifyUrl)}" target="_blank" rel="noopener">Verify</a>
              ${d.status !== 'VERIFIED' ? `<button type="button" class="btn btn-success btn-sm" data-doc-review="${window.ui.escapeHtml(d.documentId)}" data-decision="VERIFIED">Verify</button>` : ''}
              ${d.status === 'PENDING' ? `<button type="button" class="btn btn-danger-outline btn-sm" data-doc-review="${window.ui.escapeHtml(d.documentId)}" data-decision="REJECTED">Reject</button>` : ''}
              ${d.status === 'VERIFIED' ? `<button type="button" class="btn btn-danger-outline btn-sm" data-doc-review="${window.ui.escapeHtml(d.documentId)}" data-decision="REVOKED">Revoke</button>` : ''}
            </div>
          </td>
        </tr>
      `)
      .join('');
  }

  function auditQueryParams() {
    const q = new URLSearchParams();
    const search = document.getElementById('audit-search').value.trim();
    const action = document.getElementById('audit-action-filter').value;
    const from = document.getElementById('audit-from').value;
    const to = document.getElementById('audit-to').value;
    if (search) q.set('search', search);
    if (action) q.set('action', action);
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    return q;
  }

  async function loadAuditLogs() {
    const q = auditQueryParams();
    q.set('page', String(auditPage));
    q.set('limit', '20');
    const res = await window.api.get(`/api/admin/audit-logs?${q.toString()}`);
    auditTotalPages = res.pagination.totalPages;
    document.getElementById('audit-page-info').textContent =
      `Page ${res.pagination.page} of ${res.pagination.totalPages} (${res.pagination.total} events)`;
    document.getElementById('audit-prev-btn').disabled = auditPage <= 1;
    document.getElementById('audit-next-btn').disabled = auditPage >= auditTotalPages;

    const tbody = document.getElementById('audit-tbody');
    if (res.logs.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No audit events match your filters.</td></tr>';
      return;
    }

    tbody.innerHTML = res.logs
      .map((l) => {
        const badgeCls = /FAILED|TAMPER|REVOKED|REJECTED|SUSPENDED|DENIED/.test(l.action)
          ? 'badge-danger'
          : /APPROVED|VERIFIED|ISSUED/.test(l.action)
            ? 'badge-verified'
            : 'badge-info';
        return `
          <tr>
            <td class="text-sm text-muted" style="white-space:nowrap;">${window.ui.escapeHtml(window.ui.formatDate(l.createdAt))}</td>
            <td><span class="badge ${badgeCls}">${window.ui.escapeHtml(l.action)}</span></td>
            <td class="text-sm">${window.ui.escapeHtml(l.actorEmail || 'PUBLIC / SYSTEM')}</td>
            <td class="mono text-sm">${window.ui.escapeHtml(l.targetId || l.targetType)}</td>
            <td class="mono text-sm text-subtle">${window.ui.escapeHtml(l.ipAddress || '—')}</td>
            <td class="text-sm text-muted">${window.ui.escapeHtml(l.details || '—')}</td>
          </tr>
        `;
      })
      .join('');
  }

  // Events
  document.getElementById('user-filter-btn').addEventListener('click', loadUsers);
  document.getElementById('adoc-filter-btn').addEventListener('click', loadDocuments);
  document.getElementById('audit-filter-btn').addEventListener('click', () => {
    auditPage = 1;
    loadAuditLogs();
  });
  document.getElementById('audit-prev-btn').addEventListener('click', () => {
    if (auditPage > 1) {
      auditPage -= 1;
      loadAuditLogs();
    }
  });
  document.getElementById('audit-next-btn').addEventListener('click', () => {
    if (auditPage < auditTotalPages) {
      auditPage += 1;
      loadAuditLogs();
    }
  });
  document.getElementById('audit-export-btn').addEventListener('click', () => {
    const q = auditQueryParams();
    window.location.href = `/api/admin/audit-logs/export?${q.toString()}`;
  });

  document.getElementById('users-tbody').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-user-id]');
    if (!btn) return;
    const uid = btn.getAttribute('data-user-id');
    const body = {};
    if (btn.hasAttribute('data-org-verified')) {
      body.orgVerified = btn.getAttribute('data-org-verified') === 'true';
    }
    if (btn.hasAttribute('data-is-active')) {
      body.isActive = btn.getAttribute('data-is-active') === 'true';
    }
    try {
      await window.api.patch(`/api/admin/users/${encodeURIComponent(uid)}`, body);
      window.ui.toast('Account updated', 'success');
      await Promise.all([loadStats(), loadUsers(), loadAuditLogs()]);
    } catch (err) {
      window.ui.toast(err.message, 'error');
    }
  });

  document.getElementById('adocs-tbody').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-doc-review]');
    if (!btn) return;
    const docId = btn.getAttribute('data-doc-review');
    const decision = btn.getAttribute('data-decision');
    if (!window.confirm(`Mark ${docId} as ${decision}?`)) return;
    try {
      await window.api.patch(`/api/verify/${encodeURIComponent(docId)}/review`, { decision });
      window.ui.toast(`Document marked as ${decision}`, 'success');
      await Promise.all([loadStats(), loadDocuments(), loadAuditLogs()]);
    } catch (err) {
      window.ui.toast(err.message, 'error');
    }
  });

  await Promise.all([loadStats(), loadUsers(), loadDocuments(), loadAuditLogs()]);
})();
