// Runs before the page paints, so a returning visitor sees the last season's look straight away.
try {
  const saved = JSON.parse(localStorage.getItem('season') || 'null');
  if (saved === 'halloween') {
    document.documentElement.dataset.season = saved;
    // The page ships with the Christmas name and icon: swap them before anything shows.
    document.addEventListener('DOMContentLoaded', () => {
      document.querySelectorAll('.brand-name').forEach((el) => (el.textContent = 'Casas Assombradas'));
      document.querySelectorAll('.brand-icon').forEach((el) => el.setAttribute('src', '/icons/icon-halloween.svg'));
    });
  } else if (saved === 'christmas') {
    document.documentElement.dataset.season = saved;
  }
} catch {
  // Storage blocked: keep the default look until the server answers.
}
