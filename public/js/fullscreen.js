// Phones hide the browser bars only in fullscreen, and browsers allow it only on a tap.
// So the first tap of each visit asks for it. iPhone Safari has no fullscreen for pages: it is skipped there.
export function fullscreenOnFirstTap() {
  const root = document.documentElement;
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const installed = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
  if (!touch || installed || typeof root.requestFullscreen !== 'function') return;

  const enter = () => {
    window.removeEventListener('touchend', enter, true);
    if (document.fullscreenElement) return;
    root.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);
  };
  window.addEventListener('touchend', enter, { capture: true, passive: true });
}
