// Phones hide the browser bars only in fullscreen, and browsers allow it only on a tap.
// The top bar button toggles it, and on touch screens the first tap of each visit turns it on.
// iPhone Safari has no fullscreen for pages: there the button stays hidden and nothing happens.
const root = document.documentElement;
const supported = typeof root.requestFullscreen === 'function' && document.fullscreenEnabled !== false;

const enter = () => root.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);

export function initFullscreen() {
  const installed = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
  if (!supported || installed) return;

  const button = document.getElementById('fullscreen-button');
  const sync = () => {
    const on = Boolean(document.fullscreenElement);
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', on ? 'Sair do ecrã inteiro' : 'Ecrã inteiro');
    button.classList.toggle('on', on);
  };
  button.hidden = false;
  button.addEventListener('click', () => (document.fullscreenElement ? document.exitFullscreen().catch(() => undefined) : enter()));
  document.addEventListener('fullscreenchange', sync);
  sync();

  if (!window.matchMedia('(pointer: coarse)').matches) return;
  const firstTap = (event) => {
    window.removeEventListener('touchend', firstTap, true);
    // A first tap on the button itself is left to the button.
    if (button.contains(event.target) || document.fullscreenElement) return;
    enter();
  };
  window.addEventListener('touchend', firstTap, { capture: true, passive: true });
}
