// The yearly contest: countdown to the close of ratings, the winner, and the picture to share it.
import { api, photoUrl } from './api.js';
import { textFor } from './season.js';
import { h, icon, openDialog, toast } from './ui.js';

const DATE = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', day: 'numeric', month: 'long' });
const TIME = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit' });

/** "24 de dezembro, às 23:59" in Lisbon time, wherever the visitor is. */
export function closingText(closesAt) {
  const when = new Date(closesAt * 1000);
  return `${DATE.format(when)}, às ${TIME.format(when)}`;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Time left, coarse far away and down to the second in the last hour. */
export function timeLeft(closesAt, now = Date.now()) {
  const s = Math.max(0, Math.floor(closesAt - now / 1000));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  if (days > 0) return hours ? `${plural(days, 'dia', 'dias')} e ${plural(hours, 'hora', 'horas')}` : plural(days, 'dia', 'dias');
  if (hours > 0) return `${hours} h ${String(minutes).padStart(2, '0')} min`;
  return `${minutes} min ${String(seconds).padStart(2, '0')} s`;
}

/** Short form for the map: "9d 04h", "3h 12m", "12m 30s". */
export function shortTimeLeft(closesAt, now = Date.now()) {
  const s = Math.max(0, Math.floor(closesAt - now / 1000));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const pad = (n) => String(n).padStart(2, '0');
  if (days > 0) return `${days}d ${pad(hours)}h`;
  if (hours > 0) return `${hours}h ${pad(minutes)}m`;
  return `${minutes}m ${pad(s % 60)}s`;
}

/** The prize's name: "A casa mais iluminada de 2026". */
export function prizeTitle(season, year) {
  return `${textFor(season).prize} de ${year}`;
}

/** "2.º lugar" */
export const placeText = (place) => `${place}.º lugar`;

/** What a ranked house won: the prize for the first, its place for the others. */
export function resultTitle({ season, year, place, total }) {
  return place === 1 ? prizeTitle(season, year) : `${placeText(place)} entre ${total} casas · ${textFor(season).name} ${year}`;
}

/**
 * Calls tick now and every second until the close (the last call has done = true), while alive() holds.
 */
export function everySecond(closesAt, tick, alive = () => true) {
  let timer = null;
  const run = (first) => {
    if (!first && !alive()) return clearInterval(timer);
    const done = Date.now() / 1000 >= closesAt;
    tick(done);
    if (done) clearInterval(timer);
  };
  run(true);
  if (Date.now() / 1000 < closesAt) timer = setInterval(() => run(false), 1000);
}

// ---------- the picture to share ----------

const W = 1080;
const H = 1350;

const LOOK = {
  christmas: { bg: '#0b1020', bg2: '#1a2448', title: '#f3d48a', gold: '#ffc94d', accent: '#b3202a', text: '#f4f1e8', muted: '#a9b0c9', dots: 'rgba(255,255,255,' },
  halloween: { bg: '#120b18', bg2: '#2a1236', title: '#ffb066', gold: '#ff8a1f', accent: '#6b2fa0', text: '#f6efe6', muted: '#b9a9c6', dots: 'rgba(255,176,102,' },
};

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`image ${src}`));
    img.src = src;
  });
}

/** Shrinks the font until the text fits the width; returns the size used. */
function fitText(ctx, text, maxWidth, size, font) {
  let s = size;
  do {
    ctx.font = font(s);
    if (ctx.measureText(text).width <= maxWidth) return s;
    s -= 2;
  } while (s > 24);
  return s;
}

/** Breaks text in at most `lines` lines that fit the width, with an ellipsis on the last if needed. */
function wrap(ctx, text, maxWidth, lines) {
  const words = text.split(/\s+/).filter(Boolean);
  const out = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) line = next;
    else {
      out.push(line);
      line = word;
    }
  }
  if (line) out.push(line);
  if (out.length <= lines) return out;
  const kept = out.slice(0, lines);
  let last = kept[lines - 1];
  while (last && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1).trimEnd();
  kept[lines - 1] = `${last}…`;
  return kept;
}

function roundRect(ctx, x, y, w, hgt, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + hgt, r);
  ctx.arcTo(x + w, y + hgt, x, y + hgt, r);
  ctx.arcTo(x, y + hgt, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function star(ctx, cx, cy, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 ? r * 0.45 : r;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    ctx.lineTo(cx + radius * Math.cos(a), cy + radius * Math.sin(a));
  }
  ctx.closePath();
  ctx.fill();
}

/** Draws a ranked house's picture (1080 × 1350, the portrait size Instagram, Facebook and WhatsApp all show whole). */
export async function prizeImage({ season, year, house, photo, place = 1, total = 1 }) {
  const look = LOOK[season] ?? LOOK.christmas;
  const t = textFor(season);
  await Promise.all([
    document.fonts.load('italic 700 64px "Playfair Display"'),
    document.fonts.load('800 80px "Playfair Display"'),
    document.fonts.load('600 36px "Source Sans 3"'),
  ]).catch(() => undefined);
  const [picture, logo] = await Promise.all([
    photo ? loadImage(photo).catch(() => null) : null,
    loadImage(t.icon).catch(() => null),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Night sky with a few soft lights.
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, look.bg2);
  sky.addColorStop(0.55, look.bg);
  sky.addColorStop(1, look.bg);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  let seed = year * 7 + (season === 'halloween' ? 3 : 1);
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 70; i++) {
    ctx.fillStyle = `${look.dots}${(0.2 + rand() * 0.5).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(rand() * W, rand() * H, 1 + rand() * 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Thin frame like a postcard.
  ctx.strokeStyle = look.gold;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 3;
  roundRect(ctx, 28, 28, W - 56, H - 56, 26);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Brand.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (logo) ctx.drawImage(logo, W / 2 - 34, 70, 68, 68);
  ctx.fillStyle = look.title;
  ctx.font = '700 40px "Playfair Display", Georgia, serif';
  ctx.fillText(t.brand, W / 2, 190);

  // The prize.
  ctx.fillStyle = look.gold;
  ctx.font = '700 30px "Source Sans 3", system-ui, sans-serif';
  ctx.letterSpacing = '6px';
  ctx.fillText(place === 1 ? `VENCEDORA ${year}` : `CONCURSO DE ${t.name.toUpperCase()} ${year}`, W / 2, 262);
  ctx.letterSpacing = '0px';
  ctx.fillStyle = look.text;
  const prize = place === 1 ? prizeTitle(season, year) : `${placeText(place)} entre ${total} casas`;
  fitText(ctx, prize, W - 160, 64, (s) => `italic 700 ${s}px "Playfair Display", Georgia, serif`);
  ctx.fillText(prize, W / 2, 336);

  // A long name takes two lines, and the photo gives up the room for the second.
  ctx.font = '800 66px "Playfair Display", Georgia, serif';
  const titleLines = wrap(ctx, house.title, W - 180, 2);

  // The photo, cropped to fill its frame.
  const px = 90;
  const py = 380;
  const pw = W - 180;
  const ph = 540 - (titleLines.length - 1) * 74;
  ctx.save();
  ctx.shadowColor = look.gold;
  ctx.shadowBlur = 40;
  roundRect(ctx, px, py, pw, ph, 22);
  ctx.fillStyle = look.bg2;
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundRect(ctx, px, py, pw, ph, 22);
  ctx.clip();
  if (picture) {
    const scale = Math.max(pw / picture.naturalWidth, ph / picture.naturalHeight);
    const dw = picture.naturalWidth * scale;
    const dh = picture.naturalHeight * scale;
    ctx.drawImage(picture, px + (pw - dw) / 2, py + (ph - dh) / 2, dw, dh);
  } else if (logo) {
    ctx.globalAlpha = 0.5;
    ctx.drawImage(logo, W / 2 - 120, py + ph / 2 - 120, 240, 240);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  ctx.strokeStyle = look.gold;
  ctx.lineWidth = 5;
  roundRect(ctx, px, py, pw, ph, 22);
  ctx.stroke();

  // House name, place and rating.
  ctx.fillStyle = look.title;
  ctx.font = '800 66px "Playfair Display", Georgia, serif';
  let y = py + ph + 92;
  for (const line of titleLines) {
    ctx.fillText(line, W / 2, y);
    y += 74;
  }
  if (house.address) {
    ctx.fillStyle = look.muted;
    ctx.font = '400 34px "Source Sans 3", system-ui, sans-serif';
    ctx.fillText(wrap(ctx, house.address, W - 200, 1)[0], W / 2, y - 12);
    y += 46;
  }
  if (house.rating) {
    const label = `${house.rating.toFixed(1).replace('.', ',')} · ${house.ratingCount} ${house.ratingCount === 1 ? 'avaliação' : 'avaliações'}`;
    ctx.font = '600 34px "Source Sans 3", system-ui, sans-serif';
    const labelWidth = ctx.measureText(label).width;
    const starsWidth = 5 * 40;
    let x = W / 2 - (starsWidth + 18 + labelWidth) / 2;
    ctx.fillStyle = look.gold;
    for (let i = 0; i < 5; i++) {
      ctx.globalAlpha = house.rating >= i + 0.75 ? 1 : 0.3;
      star(ctx, x + 18 + i * 40, y + 6, 17);
    }
    ctx.globalAlpha = 1;
    x += starsWidth + 18;
    ctx.textAlign = 'left';
    ctx.fillStyle = look.text;
    ctx.fillText(label, x, y + 18);
    ctx.textAlign = 'center';
  }

  // Where to see it.
  ctx.fillStyle = look.accent;
  roundRect(ctx, W / 2 - 230, H - 130, 460, 64, 32);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = '700 32px "Source Sans 3", system-ui, sans-serif';
  ctx.fillText('casasiluminadas.com', W / 2, H - 87);

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob'))), 'image/jpeg', 0.9),
  );
}

/** The house's first photo at full size, or a video's first frame. */
async function winnerPhoto(houseId) {
  try {
    const { photos } = await api.house(houseId);
    const first = photos.find((p) => p.kind === 'photo') ?? photos[0];
    if (!first) return null;
    return first.kind === 'photo' ? photoUrl(first.id) : photoUrl(first.id, true);
  } catch {
    return null;
  }
}

const slug = (text) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'casa';

/**
 * Shows a ranked house's picture with Share (phones: straight to WhatsApp, Instagram, Facebook…) and
 * Download (computers, or to post it by hand). Without a place it is the winner.
 */
export async function sharePrize({ season, year, house, place = 1, total = 1 }) {
  const url = `${location.origin}/casa/${house.id}`;
  let blob;
  try {
    blob = await prizeImage({ season, year, house, place, total, photo: await winnerPhoto(house.id) });
  } catch {
    toast('Não foi possível preparar a imagem.', 'error');
    return;
  }
  const name = `${slug(house.title)}-${year}${place === 1 ? '' : `-${place}-lugar`}.jpg`;
  const file = new File([blob], name, { type: 'image/jpeg' });
  const preview = URL.createObjectURL(blob);
  const text =
    place === 1
      ? `${prizeTitle(season, year)}: ${house.title}. Vê no mapa: ${url}`
      : `${house.title} ficou em ${placeText(place)} no concurso de ${textFor(season).name} ${year} das Casas Iluminadas. Vê no mapa: ${url}`;
  const canShareFile = Boolean(navigator.canShare?.({ files: [file] }));

  await openDialog((close) =>
    h(
      'div',
      { class: 'dialog-body prize-dialog' },
      h('h2', { text: place === 1 ? 'Partilhar a vencedora' : `Partilhar o ${placeText(place)}` }),
      h('img', { class: 'prize-preview', src: preview, alt: `${resultTitle({ season, year, place, total })}: ${house.title}`, width: W, height: H }),
      h(
        'div',
        { class: 'button-row' },
        canShareFile
          ? h(
              'button',
              {
                type: 'button',
                class: 'button primary',
                onclick: async () => {
                  try {
                    await navigator.share({ files: [file], text });
                    close(true);
                  } catch (err) {
                    if (err?.name !== 'AbortError') toast('Não foi possível partilhar.', 'error');
                  }
                },
              },
              icon('share'),
              'Partilhar',
            )
          : null,
        h('a', { class: canShareFile ? 'button secondary' : 'button primary', href: preview, download: name, onclick: () => toast('Imagem guardada.') }, 'Descarregar'),
        h(
          'button',
          {
            type: 'button',
            class: 'button secondary',
            onclick: async () => {
              try {
                await navigator.clipboard.writeText(url);
                toast('Link copiado.');
              } catch {
                toast(url);
              }
            },
          },
          'Copiar link',
        ),
      ),
      h('button', { type: 'button', class: 'link-button prize-close', text: 'Fechar', onclick: () => close(false) }),
    ),
  );
  URL.revokeObjectURL(preview);
}
