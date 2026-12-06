// Runs before the page paints, so a returning visitor sees the last season's colours straight away.
try {
  const saved = JSON.parse(localStorage.getItem('season') || 'null');
  if (saved === 'halloween' || saved === 'christmas') document.documentElement.dataset.season = saved;
} catch {
  // Storage blocked: keep the default look until the server answers.
}
