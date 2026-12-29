(async function () {
  const user = await window.ui.getCurrentUser();
  window.ui.renderNavbar(user, '');

  const form = document.getElementById('quick-verify-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const id = document.getElementById('quick-doc-id').value.trim().toUpperCase();
    if (!id) return;
    window.location.href = `/verify/${encodeURIComponent(id)}`;
  });
})();
