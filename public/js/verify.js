(async function () {
  const user = await window.ui.getCurrentUser();
  window.ui.renderNavbar(user, 'verify');

  const input = document.getElementById('verify-id-input');
  const resultEl = document.getElementById('verify-result');

  function getDocIdFromUrl() {
    const parts = window.location.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && parts[0] === 'verify') return decodeURIComponent(parts[1]);
    return new URLSearchParams(window.location.search).get('id') || '';
  }

  async function runVerification(docId) {
    const cleaned = docId.trim().toUpperCase();
    if (!cleaned) return;
    input.value = cleaned;
    resultEl.classList.remove('hidden');
    resultEl.innerHTML = '<div class="card empty-state">Checking authenticity and file integrity...</div>';

    try {
      const res = await window.api.get(`/api/verify/${encodeURIComponent(cleaned)}`);
      const d = res.document;
      const heroMap = {
        VERIFIED: { cls: 'banner-success', title: 'Authentic & Verified', desc: 'This document is verified and passed cryptographic SHA-256 integrity checks.' },
        PENDING: { cls: 'banner-warning', title: 'Pending Verification', desc: 'This document has been uploaded and registered, and is awaiting reviewer approval.' },
        REJECTED: { cls: 'banner-danger', title: 'Verification Rejected', desc: 'This document was rejected during review and should not be treated as verified.' },
        REVOKED: { cls: 'banner-danger', title: 'Document Revoked', desc: 'This credential was previously issued or verified and has since been revoked.' },
        TAMPERED: { cls: 'banner-danger', title: 'Integrity Check Failed', desc: 'Warning: the stored encrypted file failed its SHA-256 or GCM integrity verification.' },
      };
      const meta = heroMap[d.status] || heroMap.PENDING;

      resultEl.innerHTML = `
        <div class="card">
          <div class="status-hero ${meta.cls}">
            ${window.ui.statusBadge(d.status)}
            <h2>${window.ui.escapeHtml(meta.title)}</h2>
            <p>${window.ui.escapeHtml(meta.desc)}</p>
          </div>

          <div class="meta-grid">
            <div class="meta-item">
              <div class="meta-label">Document ID</div>
              <div class="meta-value mono">${window.ui.escapeHtml(d.documentId)}</div>
            </div>
            <div class="meta-item">
              <div class="meta-label">Document Title</div>
              <div class="meta-value">${window.ui.escapeHtml(d.title)}</div>
            </div>
            <div class="meta-item">
              <div class="meta-label">Category</div>
              <div class="meta-value">${window.ui.escapeHtml(window.ui.formatCategory(d.category))}</div>
            </div>
            <div class="meta-item">
              <div class="meta-label">Holder (Masked)</div>
              <div class="meta-value">${window.ui.escapeHtml(d.ownerName)}</div>
            </div>
            <div class="meta-item">
              <div class="meta-label">Issuer / Verifier</div>
              <div class="meta-value">${window.ui.escapeHtml(d.issuerName || d.verifierName || 'Not yet verified')}</div>
            </div>
            <div class="meta-item">
              <div class="meta-label">Cryptographic Integrity</div>
              <div class="meta-value">${d.integrityOk ? '<span class="badge badge-verified">Valid (SHA-256 Match)</span>' : '<span class="badge badge-danger">Mismatch</span>'}</div>
            </div>
            <div class="meta-item">
              <div class="meta-label">Registered</div>
              <div class="meta-value">${window.ui.escapeHtml(window.ui.formatDate(d.createdAt))}</div>
            </div>
            <div class="meta-item">
              <div class="meta-label">Verified At</div>
              <div class="meta-value">${window.ui.escapeHtml(window.ui.formatDate(d.verifiedAt))}</div>
            </div>
          </div>

          <div class="form-group mt-2">
            <label>SHA-256 Fingerprint</label>
            <input type="text" class="input mono text-sm" value="${window.ui.escapeHtml(d.sha256Hash)}" readonly />
          </div>

          <div class="qr-preview-box mb-0 mt-2">
            <img src="${d.qrDataUrl}" alt="Verification QR" style="width:160px;height:160px;" />
            <div class="text-sm text-subtle mt-1">Scan to verify this record anytime</div>
          </div>
        </div>
      `;
    } catch (err) {
      resultEl.innerHTML = `
        <div class="card">
          <div class="status-hero banner-danger mb-0">
            <span class="badge badge-danger">Not Found</span>
            <h2>Unable to Verify Document</h2>
            <p>${window.ui.escapeHtml(err.message)}</p>
          </div>
        </div>
      `;
    }
  }

  document.getElementById('verify-lookup-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = input.value.trim().toUpperCase();
    if (!id) return;
    window.history.replaceState({}, '', `/verify/${encodeURIComponent(id)}`);
    runVerification(id);
  });

  const initialId = getDocIdFromUrl();
  if (initialId) {
    runVerification(initialId);
  }
})();
