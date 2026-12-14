import { navigationLink, pickMedia, reportDialog, reviewMedia, RULES_TEXT, shareHouse } from '../actions.js';
import { api, photoUrl } from '../api.js';
import { adminAvatar, commentAvatar } from '../avatars.js';
import { appendPhotos, MAX_PHOTOS_PER_HOUSE, uploadTooBig } from '../images.js';
import { focusHouse, upsertHouse } from '../map.js';
import { lightsText } from '../hours.js';
import { getTurnstileToken } from '../turnstile.js';
import { confirmDialog, fill, formatDate, h, icon, starsRow, storageGet, storageSet, toast } from '../ui.js';
import { closingText, everySecond, placeText, resultTitle, sharePrize, timeLeft } from '../contest.js';
import { season } from '../season.js';

function deviceId() {
  let id = storageGet('deviceId', null);
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(id)) {
    id = crypto.randomUUID();
    storageSet('deviceId', id);
  }
  return id;
}

function summary(data) {
  const { house } = data;
  return {
    id: house.id,
    title: house.title,
    lat: house.lat,
    lng: house.lng,
    rating: house.rating,
    ratingCount: house.ratingCount,
    commentCount: house.commentCount,
    photoCount: house.photoCount,
    views: house.views,
    cover: data.photos[0]?.id ?? null,
  };
}

export async function renderHouse(panel, id, { close, reload, keepView = false, isCurrent = () => true }) {
  // A reload after rating or commenting keeps the scroll position and the map where they are.
  const scroll = panel.scrollTop;
  if (!keepView) fill(panel, h('div', { class: 'sheet-loading' }, h('span', { class: 'spinner' }), 'A carregar…'));
  let data;
  try {
    data = await api.house(id);
  } catch (err) {
    if (!isCurrent()) return;
    fill(panel,
      h('div', { class: 'sheet-head' }, h('h1', { text: 'Casa não encontrada' }), closeButton(close)),
      h('p', { class: 'muted', text: err.message }),
    );
    return;
  }
  if (!isCurrent()) return;
  const { house, photos, comments, contest } = data;
  // Where it finished in its year's contest (kept for houses of earlier years too).
  const result = data.result;
  const viewsText = (n) => `${n} ${n === 1 ? 'visita' : 'visitas'}`;
  const viewsLabel = h('span', { text: viewsText(house.views) });
  const viewsBadge = h('span', { class: 'views' }, icon('eye'), viewsLabel);
  // Counted once per opening (not on reloads after a rating or comment); the server counts a network once a day.
  if (!keepView) {
    api.view(house.id).then((r) => {
      if (r.views !== house.views) viewsLabel.textContent = viewsText(r.views);
    }).catch(() => undefined);
  }
  // A house from another season, opened by link, stays off this season's map and list.
  if (house.inSeason) upsertHouse(summary(data));

  fill(panel,
    h('div', { class: 'sheet-head' }, h('h1', { text: house.title }), closeButton(close)),
    // This year's badge opens the ranking; an earlier year's ranking is no longer published.
    result
      ? h(house.inSeason ? 'a' : 'p', { class: 'prize-badge', href: house.inSeason ? '/ranking' : null, 'data-link': house.inSeason }, icon('star'), h('span', { text: resultTitle(result) }))
      : null,
    house.address ? h('p', { class: 'address' }, icon('pin'), h('span', { text: house.address })) : null,
    lightsText(house.lightsOn, house.lightsOff) ? h('p', { class: 'address' }, icon('clock'), h('span', { text: lightsText(house.lightsOn, house.lightsOff) })) : null,
    h('div', { class: 'rating-line' }, starsRow(house.rating, house.ratingCount), viewsBadge),
    gallery(photos, house, reload),
    (() => {
      const link = navigationLink(house);
      return h(
        'a',
        {
          class: 'button nav-link',
          href: link.href,
          target: link.sameTab ? null : '_blank',
          rel: 'noopener noreferrer',
        },
        icon('navigate'),
        h('span', { text: 'Ir para lá' }),
      );
    })(),
    result
      ? h(
          'button',
          { type: 'button', class: 'button primary prize-share', onclick: () => sharePrize({ ...result, house }) },
          icon('share'),
          result.place === 1 ? 'Partilhar a vitória' : `Partilhar o ${placeText(result.place)}`,
        )
      : null,
    h(
      'div',
      { class: 'button-row wrap' },
      h('button', { type: 'button', class: 'button secondary', onclick: () => shareHouse(house) }, icon('share'), 'Partilhar'),
      house.inSeason ? h('button', { type: 'button', class: 'button secondary', onclick: () => showOnMap(house) }, icon('map'), 'Ver no mapa') : null,
      house.inSeason ? h('button', { type: 'button', class: 'button secondary', onclick: () => addPhotosFlow(house, reload) }, icon('camera'), 'Adicionar fotos ou vídeos') : null,
    ),
    house.description ? h('p', { class: 'description', text: house.description }) : null,
    !house.inSeason
      ? h('p', { class: 'notice', text: offSiteText(house) })
      : contest?.closed
        ? h('p', { class: 'notice', text: `As avaliações fecharam a ${closingText(contest.closesAt)}. Obrigado a todos os que votaram!` })
        : ratingBlock(house, reload, contest, isCurrent),
    commentsBlock(house, comments, reload),
    h(
      'p',
      { class: 'sheet-foot' },
      h('span', { class: 'muted', text: `Registada a ${formatDate(house.createdAt)}` }),
      h('button', { type: 'button', class: 'link-button', onclick: () => reportDialog('house', house.id, house.season).then((ok) => ok && reload()) }, icon('flag'), 'Denunciar'),
    ),
  );
  if (keepView) panel.scrollTop = scroll;
  else focusHouse(house, panel);
}

/** Why a house opened from an old link is not on the map, and what to do about it. */
function offSiteText(house) {
  // Same season as the site but not on the map: it is from an earlier year.
  if (house.season === season() && house.seasonYear) {
    return `Esta casa foi registada em ${house.seasonYear} e já não está no mapa. Se voltou a ser decorada este ano, regista-a outra vez.`;
  }
  return 'Esta casa não está no mapa neste momento, por isso não recebe fotos, avaliações nem comentários.';
}

/** Leaves the house for the whole map, centred on it; tapping its pin opens it again. */
function showOnMap(house) {
  window.dispatchEvent(new CustomEvent('app:navigate', { detail: { path: '/mapa' } }));
  focusHouse(house);
}

function closeButton(close) {
  return h('button', { type: 'button', class: 'icon-button close', 'aria-label': 'Fechar', onclick: close }, icon('close'));
}

function gallery(photos, house, reload) {
  if (photos.length === 0) {
    return h('div', { class: 'gallery-empty' }, icon('camera'), h('span', { text: house.inSeason ? 'Ainda não há fotos. Sê o primeiro a adicionar.' : 'Esta casa não tem fotos.' }));
  }
  return h(
    'div',
    { class: 'gallery', role: 'list' },
    photos.map((photo, index) =>
      h(
        'button',
        {
          type: 'button',
          class: `gallery-item${photo.kind === 'video' ? ' video' : ''}`,
          role: 'listitem',
          'aria-label': `Abrir ${photo.kind === 'video' ? 'vídeo' : 'foto'} ${index + 1} de ${photos.length}`,
          onclick: () => openViewer(photos, index, house, reload),
        },
        h('img', {
          src: photoUrl(photo.id, true),
          alt: `Foto ${index + 1} de ${house.title}`,
          loading: index < 2 ? 'eager' : 'lazy',
          decoding: 'async',
          width: 240,
          height: Math.round((240 * photo.height) / photo.width),
        }),
      ),
    ),
  );
}

function openViewer(photos, start, house, reload) {
  const viewer = document.getElementById('viewer');
  const track = h(
    'div',
    { class: 'viewer-track' },
    photos.map((photo, index) =>
      h(
        'figure',
        { class: 'viewer-slide', 'data-index': index },
        h(
          'div',
          { class: 'viewer-zoom' },
          photo.kind === 'video'
            ? h('video', {
                src: photoUrl(photo.id, false, photo.mime),
                poster: photoUrl(photo.id, true),
                controls: true,
                playsinline: true,
                muted: true,
                loop: true,
                preload: 'none',
                'aria-label': `Vídeo ${index + 1} de ${house.title}`,
              })
            : h('img', { src: photoUrl(photo.id), alt: `Foto ${index + 1} de ${house.title}`, loading: 'lazy', decoding: 'async' }),
        ),
      ),
    ),
  );
  // One bar under the photos: it stays put and follows the photo on screen.
  let current = start;
  const counter = h('span', { 'aria-live': 'polite' });
  const reportLabel = h('span');
  const report = h('button', {
    type: 'button',
    class: 'link-button light',
    onclick: () => reportDialog('photo', photos[current].id, house.season).then((ok) => ok && (dismissViewer(), reload())),
  }, icon('flag'), reportLabel);
  const showCurrent = () => {
    counter.textContent = `${current + 1} / ${photos.length}`;
    reportLabel.textContent = photos[current].kind === 'video' ? 'Denunciar vídeo' : 'Denunciar foto';
  };
  showCurrent();
  track.addEventListener('scroll', () => {
    const index = Math.min(photos.length - 1, Math.max(0, Math.round(track.scrollLeft / Math.max(1, track.clientWidth))));
    if (index === current) return;
    current = index;
    showCurrent();
    // A clip that slid away stops playing.
    for (const video of track.querySelectorAll('video')) if (!video.paused) video.pause();
  }, { passive: true });

  fill(viewer,
    h('button', { type: 'button', class: 'icon-button viewer-close', 'aria-label': 'Fechar', onclick: dismissViewer }, icon('close')),
    track,
    h('div', { class: 'viewer-bar' }, counter, report),
  );
  for (const media of track.querySelectorAll('.viewer-zoom > img, .viewer-zoom > video')) makeZoomable(media, track);
  if (!viewer.dataset.zoomGuard) {
    viewer.dataset.zoomGuard = 'on';
    blockPageZoom(viewer);
  }
  viewer.hidden = false;
  document.addEventListener('keydown', onViewerKey);
  // Its own history entry: the phone's back button closes the viewer instead of the page.
  history.pushState({ fromApp: true, viewer: true }, '', location.pathname);
  requestAnimationFrame(() => {
    track.scrollLeft = start * track.clientWidth;
  });
}

// Two fingers anywhere in the viewer never zoom the page; the photo or clip zooms on its own.
function blockPageZoom(viewer) {
  const block = (event) => {
    if (event.touches.length > 1 && event.cancelable) event.preventDefault();
  };
  viewer.addEventListener('touchstart', block, { passive: false });
  viewer.addEventListener('touchmove', block, { passive: false });
  // Safari's own pinch events.
  for (const type of ['gesturestart', 'gesturechange']) viewer.addEventListener(type, (event) => event.preventDefault());
}

const MAX_ZOOM = 4;
const TAP_ZOOM = 2.5;

/**
 * Pinch, double-tap, wheel and drag zoom on one photo, without zooming the page.
 * While a photo is zoomed in, the track stops sliding so a drag pans the photo.
 */
function makeZoomable(img, track) {
  let scale = 1;
  let x = 0;
  let y = 0;
  let gesture = null;
  let lastTap = null;

  const apply = (animate = false) => {
    img.style.transition = animate ? 'transform 0.2s ease' : '';
    img.style.transform = scale === 1 ? '' : `translate(${x}px, ${y}px) scale(${scale})`;
    img.classList.toggle('zoomed', scale > 1);
    track.classList.toggle('zoomed', scale > 1);
  };
  const clamp = () => {
    const maxX = ((scale - 1) * img.clientWidth) / 2;
    const maxY = ((scale - 1) * img.clientHeight) / 2;
    x = Math.min(maxX, Math.max(-maxX, x));
    y = Math.min(maxY, Math.max(-maxY, y));
  };
  // The photo's centre on screen without the pan.
  const centre = () => {
    const r = img.getBoundingClientRect();
    return { cx: r.left + r.width / 2 - x, cy: r.top + r.height / 2 - y };
  };
  // Zooms to `next` keeping the screen point (px, py) under the finger.
  const zoomAt = (next, px, py, base = { scale, x, y, ...centre() }) => {
    const target = Math.min(MAX_ZOOM, Math.max(1, next));
    const k = target / base.scale;
    const dx = px - base.cx;
    const dy = py - base.cy;
    scale = target;
    x = dx - k * (dx - base.x);
    y = dy - k * (dy - base.y);
  };
  const settle = () => {
    if (scale < 1.05) scale = 1;
    if (scale === 1) x = y = 0;
    clamp();
    apply(true);
  };
  const toggle = (px, py) => {
    if (scale > 1) {
      scale = 1;
      x = y = 0;
    } else {
      zoomAt(TAP_ZOOM, px, py);
      clamp();
    }
    apply(true);
  };

  const pinchStart = (touches) => {
    const [a, b] = touches;
    gesture = {
      kind: 'pinch',
      dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
      mx: (a.clientX + b.clientX) / 2,
      my: (a.clientY + b.clientY) / 2,
      base: { scale, x, y, ...centre() },
    };
  };
  const panStart = (touch) => {
    gesture = { kind: 'pan', sx: touch.clientX, sy: touch.clientY, x0: x, y0: y, at: Date.now(), moved: false };
  };

  img.addEventListener('touchstart', (event) => {
    if (event.touches.length >= 2) {
      event.preventDefault();
      pinchStart(event.touches);
    } else panStart(event.touches[0]);
  }, { passive: false });

  img.addEventListener('touchmove', (event) => {
    if (!gesture) return;
    const t = event.touches;
    if (gesture.kind === 'pinch' && t.length >= 2) {
      if (event.cancelable) event.preventDefault();
      const dist = Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
      const mx = (t[0].clientX + t[1].clientX) / 2;
      const my = (t[0].clientY + t[1].clientY) / 2;
      zoomAt((gesture.base.scale * dist) / gesture.dist, gesture.mx, gesture.my, gesture.base);
      x += mx - gesture.mx;
      y += my - gesture.my;
      apply();
    } else if (gesture.kind === 'pan') {
      const dx = t[0].clientX - gesture.sx;
      const dy = t[0].clientY - gesture.sy;
      if (Math.hypot(dx, dy) > 10) gesture.moved = true;
      // At normal size the drag belongs to the track (next or previous photo).
      if (scale === 1) return;
      if (event.cancelable) event.preventDefault();
      x = gesture.x0 + dx;
      y = gesture.y0 + dy;
      clamp();
      apply();
    }
  }, { passive: false });

  img.addEventListener('touchend', (event) => {
    if (!gesture) return;
    if (event.touches.length === 1) {
      // One finger left after a pinch keeps panning.
      panStart(event.touches[0]);
      gesture.moved = true;
      return;
    }
    if (event.touches.length > 1) return;
    const done = gesture;
    gesture = null;
    if (done.kind === 'pinch') {
      settle();
      return;
    }
    const touch = event.changedTouches[0];
    const tap = !done.moved && Date.now() - done.at < 300;
    if (tap && lastTap && Date.now() - lastTap.at < 320 && Math.hypot(touch.clientX - lastTap.x, touch.clientY - lastTap.y) < 40) {
      event.preventDefault();
      lastTap = null;
      toggle(touch.clientX, touch.clientY);
      return;
    }
    lastTap = tap ? { at: Date.now(), x: touch.clientX, y: touch.clientY } : null;
    if (scale > 1) settle();
  });
  img.addEventListener('touchcancel', () => {
    gesture = null;
    settle();
  });

  // Mouse and trackpad.
  img.addEventListener('dblclick', (event) => {
    // A clip would otherwise go full screen.
    event.preventDefault();
    toggle(event.clientX, event.clientY);
  });
  img.addEventListener('wheel', (event) => {
    event.preventDefault();
    zoomAt(scale * Math.exp(-event.deltaY * 0.002), event.clientX, event.clientY);
    if (scale < 1.05) scale = 1;
    if (scale === 1) x = y = 0;
    clamp();
    apply();
  }, { passive: false });
  img.addEventListener('mousedown', (event) => {
    if (scale === 1 || event.button !== 0) return;
    event.preventDefault();
    const sx = event.clientX - x;
    const sy = event.clientY - y;
    const move = (e) => {
      x = e.clientX - sx;
      y = e.clientY - sy;
      clamp();
      apply();
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
}

function onViewerKey(event) {
  if (event.key === 'Escape') dismissViewer();
}

/** Closes the viewer through history, so its entry is consumed. */
function dismissViewer() {
  if (history.state?.viewer) history.back();
  else closeViewer();
}

/** Hides the viewer. Returns true if it was open. */
export function closeViewer() {
  const viewer = document.getElementById('viewer');
  if (viewer.hidden) return false;
  viewer.hidden = true;
  fill(viewer, );
  document.removeEventListener('keydown', onViewerKey);
  return true;
}

/** Under the stars while the contest runs: when ratings close, and how long is left. */
function contestNote(contest, isCurrent) {
  const left = h('strong');
  everySecond(contest.closesAt, () => (left.textContent = timeLeft(contest.closesAt)), () => isCurrent() && left.isConnected);
  return h('p', { class: 'contest-note' }, `As avaliações fecham a ${closingText(contest.closesAt)}. Faltam `, left, '.');
}

function ratingBlock(house, reload, contest, isCurrent) {
  const mine = storageGet('myRatings', {})[house.id] ?? 0;
  const buttons = [];
  const setActive = (value) => buttons.forEach((b, i) => b.classList.toggle('on', i < value));
  // Shown from the tap until the saved rating is back on screen.
  const saving = h('p', { class: 'rate-saving', role: 'status', hidden: true }, h('span', { class: 'spinner' }), 'A guardar a avaliação…');
  const removeButton = h(
    'button',
    {
      type: 'button',
      class: 'rate-remove',
      'aria-label': 'Remover a minha avaliação',
      title: 'Remover a minha avaliação',
      onclick: async () => {
        const ok = await confirmDialog({
          title: 'Remover a avaliação?',
          message: 'A tua avaliação deixa de contar para a média desta casa. Podes voltar a avaliar quando quiseres.',
          confirmLabel: 'Remover',
          danger: true,
        });
        if (!ok) return;
        removeButton.disabled = true;
        buttons.forEach((b) => (b.disabled = true));
        try {
          await api.removeRating(house.id, { deviceId: deviceId() });
          const ratings = storageGet('myRatings', {});
          delete ratings[house.id];
          storageSet('myRatings', ratings);
          await reload();
          toast('A tua avaliação foi removida.');
        } catch (err) {
          removeButton.disabled = false;
          buttons.forEach((b) => (b.disabled = false));
          toast(err.message, 'error');
        }
      },
    },
    icon('trash'),
  );
  const block = h(
    'section',
    { class: 'block' },
    h('h2', { text: mine ? 'A tua avaliação' : 'Avalia esta casa' }),
    h(
      'div',
      { class: 'rate-buttons', role: 'group', 'aria-label': 'Avaliação de 1 a 5 estrelas' },
      [1, 2, 3, 4, 5].map((stars) => {
        const button = h(
          'button',
          {
            type: 'button',
            class: 'rate-button',
            'aria-label': `${stars} ${stars === 1 ? 'estrela' : 'estrelas'}`,
            onclick: async () => {
              buttons.forEach((b) => (b.disabled = true));
              setActive(stars);
              saving.hidden = false;
              try {
                const turnstileToken = await getTurnstileToken('rate');
                const result = await api.rate(house.id, { stars, deviceId: deviceId(), turnstileToken });
                const ratings = storageGet('myRatings', {});
                ratings[house.id] = stars;
                storageSet('myRatings', ratings);
                await reload();
                toast(result.held ? 'Obrigado! A tua avaliação conta depois de revista pela moderação.' : 'Obrigado pela avaliação!');
              } catch (err) {
                saving.hidden = true;
                setActive(mine);
                buttons.forEach((b) => (b.disabled = false));
                toast(err.message, 'error');
              }
            },
          },
          icon('star'),
        );
        buttons.push(button);
        return button;
      }),
      mine ? removeButton : null,
    ),
    saving,
    contest ? contestNote(contest, isCurrent) : null,
  );
  setActive(mine);
  return block;
}

/** The comment's character (an elf, or a Halloween figure) and the name the person wrote. */
function commentAuthor(season, comment) {
  const { label, svg } = comment.admin ? adminAvatar(season) : commentAvatar(season, comment.avatar);
  const avatar = h('span', { class: comment.admin ? 'comment-avatar is-admin' : 'comment-avatar', role: 'img', 'aria-label': label, title: label });
  avatar.innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true">${svg}</svg>`; // static markup from avatars.js
  return h(
    'span',
    { class: 'comment-author' },
    avatar,
    h('strong', { class: comment.admin ? 'comment-admin-name' : null, text: comment.author }),
  );
}

function commentsBlock(house, comments, reload) {
  const savedName = storageGet('commentName', '');
  const author = h('input', { type: 'text', name: 'author', maxlength: 40, autocomplete: 'nickname', placeholder: 'O teu nome (opcional)', value: savedName });
  const body = h('textarea', { id: 'comment-body', name: 'body', required: true, minlength: 2, maxlength: 500, rows: 3, placeholder: 'Escreve um comentário…' });
  const honeypot = h('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', class: 'hp', 'aria-hidden': 'true' });
  const submit = h('button', { type: 'submit', class: 'button primary', text: 'Publicar comentário' });
  const form = h(
    'form',
    { class: 'comment-form' },
    h('label', { class: 'sr-only', for: 'comment-author', text: 'Nome' }),
    author,
    h('label', { class: 'sr-only', for: 'comment-body', text: 'Comentário' }),
    body,
    honeypot,
    h('p', { class: 'hint', text: 'Sê simpático. Links, emails e números de telefone não são publicados.' }),
    submit,
  );
  author.id = 'comment-author';
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submit.disabled = true;
    fill(submit, h('span', { class: 'spinner small', 'aria-hidden': 'true' }), 'A publicar…');
    try {
      const turnstileToken = await getTurnstileToken('comment');
      const result = await api.comment(house.id, { author: author.value, body: body.value, website: honeypot.value, turnstileToken });
      storageSet('commentName', author.value.trim());
      await reload();
      toast(result.pending ? 'Obrigado! Fica visível depois de revisto pela moderação.' : 'Comentário publicado.');
    } catch (err) {
      toast(err.message, 'error');
      submit.disabled = false;
      submit.textContent = 'Publicar comentário';
    }
  });

  return h(
    'section',
    { class: 'block' },
    h('h2', { text: comments.length ? `Comentários (${comments.length})` : 'Comentários' }),
    house.inSeason ? form : null,
    comments.length === 0
      ? h('p', { class: 'muted', text: 'Ainda não há comentários.' })
      : h(
          'ul',
          { class: 'comments' },
          comments.map((c) =>
            h(
              'li',
              { class: 'comment' },
              h('div', { class: 'comment-head' }, commentAuthor(house.season, c), h('span', { class: 'muted', text: formatDate(c.createdAt) })),
              h('p', { class: 'comment-body', text: c.body }),
              c.admin
                ? null
                : h('button', {
                    type: 'button',
                    class: 'link-button small',
                    onclick: () => reportDialog('comment', c.id, house.season).then((ok) => ok && reload()),
                  }, icon('flag'), 'Denunciar'),
            ),
          ),
        ),
  );
}

async function addPhotosFlow(house, reload) {
  const room = MAX_PHOTOS_PER_HOUSE - house.photoCount;
  if (room <= 0) {
    toast('Esta casa já tem o número máximo de fotos.', 'error');
    return;
  }
  const photos = await pickMedia(room);
  if (photos.length === 0) return;
  if (uploadTooBig(photos)) {
    photos.forEach((p) => URL.revokeObjectURL(p.preview));
    toast('Os vídeos são demasiado grandes para enviar de uma vez. Envia menos de cada vez.', 'error');
    return;
  }
  const ok = await reviewMedia(photos, { title: 'Rever antes de publicar', message: RULES_TEXT, confirmLabel: 'Aceito e publico' });
  if (!ok) {
    photos.forEach((p) => URL.revokeObjectURL(p.preview));
    return;
  }
  toast('A enviar…');
  try {
    const turnstileToken = await getTurnstileToken('add_photos');
    const form = new FormData();
    form.append('consent', 'yes');
    form.append('turnstileToken', turnstileToken);
    appendPhotos(form, photos);
    const result = await api.addPhotos(house.id, form);
    toast(result.pending ? 'Obrigado! Fica visível depois de revisto pela moderação.' : 'Publicado. Obrigado!');
    reload();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    photos.forEach((p) => URL.revokeObjectURL(p.preview));
  }
}
