// On phones the bottom sheet shows a handle: dragging the sheet down from its top closes it.
// Only when the sheet is scrolled to the top and the drag is mostly vertical, so the photo strip
// and normal scrolling keep working.
const CLOSE_DISTANCE = 90;

export function initSheetDrag(panel, onClose) {
  const phone = window.matchMedia('(max-width: 759px)');
  let startX = 0;
  let startY = 0;
  let dy = 0;
  let tracking = false;
  let dragging = false;

  const isSheet = () => phone.matches && !panel.hidden && !panel.classList.contains('home') && !panel.classList.contains('page');

  const reset = () => {
    panel.style.transition = 'transform 0.2s ease';
    panel.style.transform = '';
    panel.addEventListener('transitionend', () => (panel.style.transition = ''), { once: true });
  };

  panel.addEventListener('touchstart', (event) => {
    tracking = isSheet() && panel.scrollTop <= 0 && event.touches.length === 1;
    dragging = false;
    dy = 0;
    if (!tracking) return;
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
  }, { passive: true });

  panel.addEventListener('touchmove', (event) => {
    if (!tracking) return;
    const x = event.touches[0].clientX - startX;
    const y = event.touches[0].clientY - startY;
    if (!dragging) {
      // Decide once: a sideways or upward gesture is left to the page.
      if (Math.abs(x) < 8 && Math.abs(y) < 8) return;
      if (y <= 0 || Math.abs(x) > Math.abs(y)) {
        tracking = false;
        return;
      }
      dragging = true;
    }
    dy = Math.max(0, y);
    panel.style.transition = 'none';
    panel.style.transform = `translateY(${dy}px)`;
    event.preventDefault();
  }, { passive: false });

  const end = () => {
    if (!dragging) {
      tracking = false;
      return;
    }
    tracking = false;
    dragging = false;
    if (dy > CLOSE_DISTANCE) {
      panel.style.transition = 'transform 0.18s ease-in';
      panel.style.transform = 'translateY(100%)';
      setTimeout(() => {
        panel.style.transition = '';
        panel.style.transform = '';
        onClose();
      }, 180);
    } else {
      reset();
    }
  };
  panel.addEventListener('touchend', end);
  panel.addEventListener('touchcancel', end);
}
