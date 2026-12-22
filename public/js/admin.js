// Admin board: overview, reports queue, houses, blocked networks and settings.
import { confirmDialog, fill, formatDate, h, openDialog, toast } from './ui.js';
import { OFF_OPTIONS, ON_OPTIONS } from './hours.js';

const SEASON_LABELS = { christmas: 'Natal', halloween: 'Halloween' };
const REASON_LABELS = {
  inappropriate: 'impróprio',
  people: 'pessoas/matrículas',
  not_seasonal: 'não é da época',
  wrong_location: 'local errado/repetida',
  spam: 'spam',
  other: 'dono/outro',
};
const STATUS_LABELS = { visible: 'visível', hidden: 'oculto', deleted: 'apagado' };
const TYPE_LABELS = { house: 'casa', photo: 'foto', comment: 'comentário', network: 'rede' };
const ACTION_LABELS = {
  hide: 'Ocultou',
  show: 'Aprovou',
  delete: 'Apagou',
  edit: 'Editou',
  block: 'Bloqueou a rede de',
  block_hide_all: 'Bloqueou e ocultou tudo da rede de',
  unblock: 'Desbloqueou',
  settings: 'Mudou as definições',
  auto_release: 'Publicado automaticamente ao fim de 24 horas',
  surge_on: 'Proteção de pico ligada automaticamente',
  ratings_accept: 'Aceitou avaliações retidas de',
  ratings_discard: 'Descartou avaliações retidas de',
  comment: 'Comentou como Admin',
  rotate: 'Rodou',
};

const content = document.getElementById('content');
const seasonBadge = document.getElementById('admin-season');
const blobUrls = [];
let tab = 'overview';
let renderId = 0;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

async function call(path, options = {}) {
  const res = await fetch(path, { ...options, redirect: 'manual' });
  // The Cloudflare Access sign-in ran out: reloading shows its login page again.
  if (res.type === 'opaqueredirect') {
    location.reload();
    throw new Error('A sessão terminou.');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const error = new Error(body?.error?.message ?? `Erro ${res.status}`);
    error.code = body?.error?.code;
    throw error;
  }
  return res;
}

const getJson = async (path) => (await call(path)).json();
const postJson = async (path, body) =>
  (await call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

function setSeasonBadge(season) {
  seasonBadge.textContent = `Época: ${SEASON_LABELS[season] ?? season}`;
}

// ---------- shared pieces ----------

async function photoThumb(id) {
  const img = h('img', { alt: 'Foto' });
  try {
    const res = await call(`/api/admin/photos/${id}-t.jpg`);
    const url = URL.createObjectURL(await res.blob());
    blobUrls.push(url);
    img.src = url;
  } catch {
    img.alt = 'Foto indisponível';
  }
  return img;
}

/** Clips are fetched with the admin key, so they open from a local copy. */
async function openVideo(id) {
  try {
    const res = await call(`/api/admin/photos/${id}.jpg`);
    const url = URL.createObjectURL(await res.blob());
    blobUrls.push(url);
    window.open(url, '_blank', 'noopener');
  } catch {
    alert('Não foi possível abrir o vídeo.');
  }
}

const FULL_MAX_BYTES = 2.8 * 1024 * 1024;

/** Draws the image turned by 90° steps, at most maxSide on its longest side, as a JPEG. */
function rotatedJpeg(bitmap, degrees, maxSide, quality) {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h2 = Math.max(1, Math.round(bitmap.height * scale));
  const quarter = Math.abs(degrees) % 180 === 90;
  const canvas = document.createElement('canvas');
  canvas.width = quarter ? h2 : w;
  canvas.height = quarter ? w : h2;
  const ctx = canvas.getContext('2d');
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.drawImage(bitmap, -w / 2, -h2 / 2, w, h2);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Não foi possível rodar a foto.'))), 'image/jpeg', quality),
  );
}

/** Rotates a photo here in the browser and sends the result; the server keeps it under a new id. */
async function rotatePhoto(id, degrees) {
  const bitmap = await createImageBitmap(await (await call(`/api/admin/photos/${id}.jpg`)).blob());
  try {
    let full = await rotatedJpeg(bitmap, degrees, 2560, 0.9);
    if (full.size > FULL_MAX_BYTES) full = await rotatedJpeg(bitmap, degrees, 1600, 0.82);
    const thumb = await rotatedJpeg(bitmap, degrees, 480, 0.72);
    const form = new FormData();
    form.append('photo', full, 'photo.jpg');
    form.append('thumb', thumb, 'thumb.jpg');
    return (await call(`/api/admin/photos/${id}/rotate`, { method: 'POST', body: form })).json();
  } finally {
    bitmap.close();
  }
}

function reasons(item) {
  if (!item.reasons) return '';
  const counts = {};
  for (const r of item.reasons.split(',')) counts[r] = (counts[r] ?? 0) + 1;
  return Object.entries(counts)
    .map(([r, n]) => `${REASON_LABELS[r] ?? r} ×${n}`)
    .join(', ');
}

function meta(item) {
  const parts = [
    item.owner_request ? 'PEDIDO DO DONO / OUTRO' : null,
    item.pending ? 'à espera de aprovação' : STATUS_LABELS[item.status] ?? item.status,
    item.season ? `${SEASON_LABELS[item.season]}${item.season_year ? ` ${item.season_year}` : ''}` : null,
    formatDate(item.created_at),
    plural(item.report_count, 'denúncia', 'denúncias') + (item.reasons ? ` (${reasons(item)})` : ''),
    item.network ? `rede ${item.network}${item.blocked ? ' (bloqueada)' : ''}` : null,
  ];
  const meta = h('p', { class: 'admin-meta', text: parts.filter(Boolean).join(' · ') });
  let details = [];
  try {
    details = item.report_details ? JSON.parse(item.report_details) : [];
  } catch {
    details = [];
  }
  if (details.length === 0) return meta;
  return h(
    'div',
    {},
    meta,
    h(
      'ul',
      { class: 'admin-report-details' },
      details.map((d) =>
        h('li', {}, h('span', { class: 'admin-meta', text: `${REASON_LABELS[d.reason] ?? d.reason} · ${formatDate(d.at)}` }), h('p', { text: d.text })),
      ),
    ),
  );
}

function button(label, onclick, kind = 'secondary') {
  return h('button', { type: 'button', class: `button ${kind}`, text: label, onclick });
}

function moderationActions(type, item, refresh) {
  const act = async (action) => {
    if (action === 'delete') {
      const ok = await confirmDialog({
        title: 'Apagar de vez?',
        message:
          type === 'house'
            ? 'A casa, as fotos e os comentários deixam de existir. As fotos são apagadas do armazenamento e não podem ser recuperadas.'
            : 'Isto não pode ser desfeito.',
        confirmLabel: 'Apagar',
        danger: true,
      });
      if (!ok) return;
    }
    try {
      await postJson('/api/admin/moderate', { type, id: item.id, action });
      toast('Feito.');
      refresh();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  return h(
    'div',
    { class: 'admin-actions' },
    item.status === 'visible' ? button('Ocultar', () => act('hide')) : null,
    item.status === 'hidden' || (item.status === 'visible' && item.report_count > 0)
      ? button(item.pending ? 'Aprovar' : item.status === 'visible' ? 'Manter (aprovar)' : 'Mostrar', () => act('show'), 'primary')
      : null,
    item.status !== 'deleted' ? button('Apagar', () => act('delete'), 'danger') : null,
    item.blocked || item.network === 'admin' ? null : button('Bloquear rede', () => blockDialog(type, item, refresh)),
    type === 'house' && item.status !== 'deleted' ? button('Editar', () => editHouseDialog(item, refresh)) : null,
    h('a', { class: 'button secondary', href: `/casa/${item.house_id ?? item.id}`, target: '_blank', rel: 'noopener', text: 'Abrir' }),
  );
}

async function blockDialog(type, item, refresh) {
  const result = await openDialog((close) => {
    const reason = h('input', { type: 'text', maxlength: 200, placeholder: 'Motivo (só para ti)' });
    const hideAll = h('input', { type: 'checkbox' });
    const form = h(
      'form',
      { class: 'dialog-body', method: 'dialog' },
      h('h2', { text: 'Bloquear esta rede?' }),
      h('p', { text: `Quem publicou esta ${TYPE_LABELS[type]} deixa de poder publicar, avaliar e denunciar a partir da mesma rede. Atenção: numa rede partilhada (empresa, operador móvel) bloqueia também outras pessoas.` }),
      h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Motivo' }), reason),
      h('label', { class: 'consent' }, hideAll, h('span', { text: 'Ocultar também tudo o que esta rede já publicou' })),
      h(
        'div',
        { class: 'button-row' },
        h('button', { type: 'button', class: 'button secondary', text: 'Cancelar', onclick: () => close(null) }),
        h('button', { type: 'submit', class: 'button danger', text: 'Bloquear' }),
      ),
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      close({ reason: reason.value, hideAll: hideAll.checked });
    });
    return form;
  });
  if (!result) return;
  try {
    const res = await postJson('/api/admin/block', { type, id: item.id, ...result });
    toast(result.hideAll ? `Rede bloqueada. ${plural(res.housesTouched, 'casa afetada', 'casas afetadas')}.` : 'Rede bloqueada.');
    refresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function editHouseDialog(house, refresh) {
  const values = await openDialog((close) => {
    const title = h('input', { type: 'text', required: true, minlength: 3, maxlength: 80, value: house.title });
    const address = h('input', { type: 'text', maxlength: 140, value: house.address ?? '' });
    const description = h('textarea', { maxlength: 600, rows: 4 });
    const timeSelect = (options, value) => h('select', {}, options.map(([v, text]) => h('option', { value: v, text, selected: v === (value ?? '') })));
    const lightsOn = timeSelect(ON_OPTIONS, house.lights_on);
    const lightsOff = timeSelect(OFF_OPTIONS, house.lights_off);
    description.value = house.description ?? '';
    const lat = h('input', { type: 'text', inputmode: 'decimal', required: true, value: String(house.lat) });
    const lng = h('input', { type: 'text', inputmode: 'decimal', required: true, value: String(house.lng) });
    const season = h(
      'select',
      {},
      Object.entries(SEASON_LABELS).map(([value, label]) => h('option', { value, text: label, selected: value === house.season })),
    );
    const mapLink = h('a', { target: '_blank', rel: 'noopener noreferrer', text: 'Ver este ponto no OpenStreetMap' });
    const updateLink = () => {
      mapLink.href = `https://www.openstreetmap.org/?mlat=${encodeURIComponent(lat.value)}&mlon=${encodeURIComponent(lng.value)}#map=19/${encodeURIComponent(lat.value)}/${encodeURIComponent(lng.value)}`;
    };
    lat.addEventListener('input', updateLink);
    lng.addEventListener('input', updateLink);
    updateLink();
    const field = (label, input) => h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }), input);
    const form = h(
      'form',
      { class: 'dialog-body admin-edit', method: 'dialog' },
      h('h2', { text: 'Editar casa' }),
      field('Nome', title),
      field('Morada', address),
      h('p', { class: 'hint', text: 'Vazia: preenchida com a rua e a localidade do ponto no mapa.' }),
      field('Descrição', description),
      h('span', { class: 'field-label', text: 'A que horas ligam e desligam as luzes?' }),
      h('div', { class: 'admin-coords' }, field('Ligam', lightsOn), field('Desligam', lightsOff)),
      h('div', { class: 'admin-coords' }, field('Latitude', lat), field('Longitude', lng)),
      h('p', { class: 'hint' }, mapLink),
      field('Época', season),
      h(
        'div',
        { class: 'button-row' },
        h('button', { type: 'button', class: 'button secondary', text: 'Cancelar', onclick: () => close(null) }),
        h('button', { type: 'submit', class: 'button primary', text: 'Guardar' }),
      ),
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      close({
        title: title.value,
        address: address.value,
        description: description.value,
        lightsOn: lightsOn.value,
        lightsOff: lightsOff.value,
        lat: Number(lat.value.replace(',', '.')),
        lng: Number(lng.value.replace(',', '.')),
        season: season.value,
      });
    });
    return form;
  });
  if (!values) return;
  try {
    try {
      await postJson(`/api/admin/houses/${house.id}`, values);
    } catch (err) {
      if (err.code !== 'duplicate') throw err;
      const ok = await confirmDialog({ title: 'Guardar mesmo assim?', message: err.message, confirmLabel: 'Guardar' });
      if (!ok) return;
      await postJson(`/api/admin/houses/${house.id}`, { ...values, confirmNotDuplicate: true });
    }
    toast('Casa guardada.');
    refresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function adminCommentDialog(house, refresh) {
  const text = await openDialog((close) => {
    const body = h('textarea', { required: true, minlength: 2, maxlength: 500, rows: 4, placeholder: 'Escreve um comentário…' });
    const form = h(
      'form',
      { class: 'dialog-body admin-edit', method: 'dialog' },
      h('h2', { text: 'Comentar como Admin' }),
      h('p', { class: 'hint', text: `Em "${house.title}". Aparece logo, com o nome Admin e o elfo do admin.` }),
      h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Comentário' }), body),
      h(
        'div',
        { class: 'button-row' },
        h('button', { type: 'button', class: 'button secondary', text: 'Cancelar', onclick: () => close(null) }),
        h('button', { type: 'submit', class: 'button primary', text: 'Publicar' }),
      ),
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      close(body.value);
    });
    return form;
  });
  if (!text) return;
  try {
    await postJson(`/api/admin/houses/${house.id}/comments`, { body: text });
    toast('Comentário publicado.');
    refresh();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/** Opens or closes the list of all comments on a house, under the house, each with its moderation buttons. */
function houseCommentsToggle(house) {
  const box = h('div', { class: 'admin-house-comments', hidden: true });
  const load = async () => {
    fill(box, h('p', { class: 'muted', text: 'A carregar…' }));
    try {
      const { comments } = await getJson(`/api/admin/houses/${house.id}/comments`);
      fill(
        box,
        comments.length
          ? comments.map((c) =>
              h(
                'div',
                { class: 'admin-item' },
                h(
                  'div',
                  { class: 'admin-item-body' },
                  h('strong', { text: c.admin ? 'Admin (tu)' : c.author }),
                  h('p', { text: c.body }),
                  meta(c),
                  moderationActions('comment', c, load),
                ),
              ),
            )
          : h('p', { class: 'muted', text: 'Sem comentários.' }),
      );
    } catch (err) {
      fill(box, h('p', { class: 'muted', text: err.message }));
    }
  };
  const toggle = button(`Comentários (${house.comment_count})`, () => {
    box.hidden = !box.hidden;
    toggle.setAttribute('aria-expanded', String(!box.hidden));
    if (!box.hidden) load();
  });
  toggle.setAttribute('aria-expanded', 'false');
  return [toggle, box];
}

/** Opens or closes the photos of a house, under the house: rotate, hide or delete each one. */
function housePhotosToggle(house) {
  const box = h('div', { class: 'admin-house-comments', hidden: true });
  const load = async () => {
    fill(box, h('p', { class: 'muted', text: 'A carregar…' }));
    try {
      const { photos } = await getJson(`/api/admin/houses/${house.id}/photos`);
      const thumbs = await Promise.all(photos.map((p) => photoThumb(p.id)));
      const rotate = (p, degrees) => async (event) => {
        const row = event.target.closest('.admin-actions');
        row.querySelectorAll('button').forEach((b) => (b.disabled = true));
        try {
          await rotatePhoto(p.id, degrees);
          toast('Foto rodada.');
          load();
        } catch (err) {
          toast(err.message, 'error');
          row.querySelectorAll('button').forEach((b) => (b.disabled = false));
        }
      };
      fill(
        box,
        photos.length
          ? photos.map((p, i) =>
              h(
                'div',
                { class: 'admin-item' },
                thumbs[i],
                h(
                  'div',
                  { class: 'admin-item-body' },
                  h('strong', { text: p.kind === 'video' ? 'Vídeo' : `Foto ${i + 1}` }),
                  meta(p),
                  p.kind === 'video'
                    ? button('Ver vídeo', () => openVideo(p.id))
                    : h(
                        'div',
                        { class: 'admin-actions' },
                        button('Rodar ↺', rotate(p, -90)),
                        button('Rodar ↻', rotate(p, 90)),
                      ),
                  moderationActions('photo', p, load),
                ),
              ),
            )
          : h('p', { class: 'muted', text: 'Sem fotos.' }),
      );
    } catch (err) {
      fill(box, h('p', { class: 'muted', text: err.message }));
    }
  };
  const toggle = button(`Fotos (${house.photo_count})`, () => {
    box.hidden = !box.hidden;
    toggle.setAttribute('aria-expanded', String(!box.hidden));
    if (!box.hidden) load();
  });
  toggle.setAttribute('aria-expanded', 'false');
  return [toggle, box];
}

function section(title, list, render) {
  return h(
    'section',
    { class: 'admin-section' },
    h('h2', { text: `${title} (${list.length})` }),
    list.length ? list.map(render) : h('p', { class: 'muted', text: 'Nada.' }),
  );
}

// ---------- tabs ----------

async function renderOverview(isCurrent) {
  const [stats, log] = await Promise.all([getJson('/api/admin/stats'), getJson('/api/admin/log')]);
  if (!isCurrent()) return;
  setSeasonBadge(stats.settings.season);
  const t = stats.totals;
  const tile = (label, value, onclick) =>
    h(onclick ? 'button' : 'div', { class: 'admin-tile', type: onclick ? 'button' : null, onclick }, h('strong', { text: String(value ?? 0) }), h('span', { text: label }));
  const seasonCard = (season) => {
    const s = stats.seasons[season] ?? {};
    const active = stats.settings.season === season;
    return h(
      'div',
      { class: `admin-card${active ? ' active' : ''}` },
      h('h3', { text: `${SEASON_LABELS[season]}${active ? ' (ativa)' : ''}` }),
      h('p', { text: `${plural(s.visible ?? 0, 'casa visível', 'casas visíveis')}, ${s.hidden ?? 0} ocultas` }),
      h('p', { class: 'muted', text: `${plural(s.photos ?? 0, 'foto', 'fotos')} · ${plural(s.comments ?? 0, 'comentário', 'comentários')} · ${plural(s.ratings ?? 0, 'avaliação', 'avaliações')}` }),
      active ? null : button(`Mudar para ${SEASON_LABELS[season]}`, () => switchSeason(season), 'primary'),
    );
  };
  const surge = stats.settings.surgeUntil > Date.now() / 1000;
  const b = stats.budget;
  const gb = (bytes) => `${(bytes / 1e9).toLocaleString('pt-PT', { maximumFractionDigits: 2 })} GB`;
  const storageFull = b.bytes >= b.bytesLimit * 0.9;
  const dailyFull = b.photos24h >= b.photosDailyLimit * 0.9;
  fill(content,
    storageFull || dailyFull
      ? h(
          'div',
          { class: 'admin-alert' },
          h('strong', { text: 'Perto do limite gratuito de fotos' }),
          h('p', {
            text: storageFull
              ? 'O espaço das fotos está quase cheio. Ao chegar ao limite, o site deixa de aceitar fotos (nunca passa a pagar). Apaga fotos antigas para libertar espaço.'
              : 'Muitas fotos nas últimas 24 horas. Ao chegar ao limite diário, o site deixa de aceitar fotos até ao dia seguinte.',
          }),
        )
      : null,
    surge
      ? h(
          'div',
          { class: 'admin-alert' },
          h('strong', { text: 'Proteção de pico ligada' }),
          h('p', { text: `Houve demasiadas publicações numa hora. Até ${new Date(stats.settings.surgeUntil * 1000).toLocaleString('pt-PT')}, tudo o que é novo fica retido 24 horas, ou até decidires.` }),
          button('Desligar agora', () => endSurge(), 'primary'),
        )
      : null,
    stats.settings.moderation === 'review'
      ? h('div', { class: 'admin-alert' }, h('strong', { text: 'Publicação com aprovação' }), h('p', { text: 'Tudo o que é novo fica à espera de aprovação. Muda isto em Definições.' }))
      : null,
    h(
      'div',
      { class: 'admin-tiles' },
      tile('por aprovar', t.pending_items, () => openTab('reports', 'pending')),
      tile('casas com avaliações retidas', t.held_rating_houses, () => openTab('ratings')),
      tile('denúncias por rever', t.pending_reports, () => openTab('reports')),
      tile('itens ocultos', t.hidden_items, () => openTab('reports', 'hidden')),
      tile('redes bloqueadas', t.blocked_networks, () => openTab('blocks')),
    ),
    h('h2', { class: 'admin-subtitle', text: 'Últimas 24 horas' }),
    h(
      'div',
      { class: 'admin-tiles' },
      tile('casas novas', t.houses_24h),
      tile('fotos', t.photos_24h),
      tile('comentários', t.comments_24h),
      tile('denúncias', t.reports_24h),
    ),
    h('h2', { class: 'admin-subtitle', text: 'Limites gratuitos' }),
    h(
      'div',
      { class: 'admin-tiles' },
      tile(`de ${gb(b.bytesLimit)} de fotos guardadas`, gb(b.bytes)),
      tile(`de ${b.photosDailyLimit} fotos nas últimas 24 horas`, b.photos24h),
    ),
    h('h2', { class: 'admin-subtitle', text: 'Concurso' }),
    h(
      'div',
      { class: 'admin-card' },
      h('p', { text: 'Abre o site num separador novo como se as avaliações tivessem fechado agora: vencedora, ranking, selos e imagens de partilha, com as avaliações de neste momento.' }),
      h('p', { class: 'muted', text: 'Só tu vês a simulação. Nada é guardado e os visitantes continuam a ver a contagem decrescente.' }),
      button('Simular Fim do Concurso', () => window.open('/?simular=fim-do-concurso', '_blank', 'noopener'), 'primary'),
    ),
    h('h2', { class: 'admin-subtitle', text: 'Épocas' }),
    h('p', {
      class: 'muted',
      text: stats.settings.seasonUntil
        ? `Época escolhida à mão até ${dayText(stats.settings.seasonUntil)}. Depois volta a mudar sozinha.`
        : 'A época muda sozinha: Halloween de 1 de outubro a 7 de novembro, Natal no resto do ano.',
    }),
    stats.settings.seasonUntil ? button('Voltar já ao automático', () => switchSeason('auto')) : null,
    h('div', { class: 'admin-cards' }, Object.keys(SEASON_LABELS).map(seasonCard)),
    h('h2', { class: 'admin-subtitle', text: 'Registo de ações' }),
    log.entries.length
      ? h(
          'ul',
          { class: 'admin-log' },
          log.entries.map((e) =>
            h(
              'li',
              {},
              h('span', { class: 'muted', text: new Date(e.created_at * 1000).toLocaleString('pt-PT') }),
              h('span', {
                text: [ACTION_LABELS[e.action] ?? e.action, e.target_type ? TYPE_LABELS[e.target_type] ?? e.target_type : '', e.target_id, e.detail ? `(${e.detail})` : '']
                  .filter(Boolean)
                  .join(' '),
              }),
            ),
          ),
        )
      : h('p', { class: 'muted', text: 'Ainda não há ações.' }),
  );
}

const dayText = (seconds) => new Date(seconds * 1000).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', timeZone: 'Europe/Lisbon' });

async function switchSeason(season) {
  const auto = season === 'auto';
  const ok = await confirmDialog({
    title: auto ? 'Voltar ao automático?' : `Mudar para ${SEASON_LABELS[season]}?`,
    message: auto ? 'A época passa já a ser a do calendário.' : `O site passa a mostrar só as casas de ${SEASON_LABELS[season]} e as casas novas ficam registadas como ${SEASON_LABELS[season]}. As casas da outra época ficam guardadas e as deste ano voltam quando mudares outra vez. Casas de anos anteriores nunca voltam ao mapa. Os visitantes veem a mudança em menos de um minuto. A escolha dura até à próxima mudança automática.`,
    confirmLabel: 'Mudar',
  });
  if (!ok) return;
  try {
    const { settings } = await postJson('/api/admin/settings', { season });
    setSeasonBadge(settings.season);
    toast(`Época mudada para ${SEASON_LABELS[settings.season]}.`);
    render();
  } catch (err) {
    toast(err.message, 'error');
  }
}

let reportsView = 'reported';

async function renderReports(isCurrent) {
  const chips = h(
    'div',
    { class: 'chips', role: 'group', 'aria-label': 'Vista' },
    [
      ['reported', 'Por rever'],
      ['pending', 'Por aprovar'],
      ['hidden', 'Ocultos'],
      ['recent', 'Últimos 7 dias'],
    ].map(([value, label]) =>
      h('button', {
        type: 'button',
        class: value === reportsView ? 'chip on' : 'chip',
        text: label,
        onclick: () => {
          reportsView = value;
          render();
        },
      }),
    ),
  );
  fill(content, chips, h('p', { class: 'muted', text: 'A carregar…' }));
  const data = await getJson(`/api/admin/queue?view=${reportsView}`);
  if (!isCurrent()) return;
  const photos = await Promise.all(
    data.photos.map(async (p) =>
      h(
        'div',
        { class: 'admin-item' },
        await photoThumb(p.id),
        h(
          'div',
          { class: 'admin-item-body' },
          h('strong', { text: p.kind === 'video' ? `Vídeo · ${p.title}` : p.title }),
          meta(p),
          p.kind === 'video' ? button('Ver vídeo', () => openVideo(p.id)) : null,
          moderationActions('photo', p, render),
        ),
      ),
    ),
  );
  if (!isCurrent()) return;
  fill(content,
    chips,
    section('Casas', data.houses, (house) =>
      h(
        'div',
        { class: 'admin-item' },
        h(
          'div',
          { class: 'admin-item-body' },
          h('strong', { text: house.title }),
          house.address ? h('p', { text: house.address }) : null,
          house.description ? h('p', { text: house.description }) : null,
          meta(house),
          moderationActions('house', house, render),
        ),
      ),
    ),
    h('section', { class: 'admin-section' }, h('h2', { text: `Fotos (${photos.length})` }), photos.length ? photos : h('p', { class: 'muted', text: 'Nada.' })),
    section('Comentários', data.comments, (c) =>
      h(
        'div',
        { class: 'admin-item' },
        h('div', { class: 'admin-item-body' }, h('strong', { text: `${c.author} em “${c.title}”` }), h('p', { text: c.body }), meta(c), moderationActions('comment', c, render)),
      ),
    ),
  );
}

const houseFilters = { q: '', season: 'all', status: 'visible', offset: 0 };

async function renderHouses(isCurrent) {
  const q = h('input', { type: 'search', placeholder: 'Nome, morada ou id', value: houseFilters.q, 'aria-label': 'Pesquisar casas' });
  const select = (key, options, label) =>
    h(
      'select',
      { 'aria-label': label, onchange: (e) => { houseFilters[key] = e.target.value; houseFilters.offset = 0; render(); } },
      options.map(([value, text]) => h('option', { value, text, selected: houseFilters[key] === value })),
    );
  const form = h(
    'form',
    { class: 'admin-filters' },
    q,
    select('season', [['all', 'Todas as épocas'], ...Object.entries(SEASON_LABELS)], 'Época'),
    select('status', [['visible', 'Visíveis'], ['hidden', 'Ocultas'], ['deleted', 'Apagadas'], ['all', 'Todos os estados']], 'Estado'),
    h('button', { type: 'submit', class: 'button primary', text: 'Pesquisar' }),
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    houseFilters.q = q.value.trim();
    houseFilters.offset = 0;
    render();
  });
  fill(content, form, h('p', { class: 'muted', text: 'A carregar…' }));
  const params = new URLSearchParams({ q: houseFilters.q, season: houseFilters.season, status: houseFilters.status, offset: String(houseFilters.offset) });
  const data = await getJson(`/api/admin/houses?${params}`);
  if (!isCurrent()) return;
  const covers = await Promise.all(data.houses.map((house) => (house.cover_photo_id ? photoThumb(house.cover_photo_id) : null)));
  if (!isCurrent()) return;
  const page = (delta) => {
    houseFilters.offset = Math.max(0, houseFilters.offset + delta);
    render();
  };
  fill(content,
    form,
    data.houses.length
      ? h('div', {}, data.houses.map((house, i) =>
          h(
            'div',
            { class: 'admin-item' },
            covers[i],
            h(
              'div',
              { class: 'admin-item-body' },
              h('strong', { text: house.title }),
              house.address ? h('p', { text: house.address }) : null,
              h('p', {
                class: 'admin-meta',
                text: `${plural(house.photo_count, 'foto', 'fotos')} · ${plural(house.comment_count, 'comentário', 'comentários')} · ${plural(house.view_count ?? 0, 'visita', 'visitas')} · ${house.rating_count ? `${(house.rating_sum / house.rating_count).toFixed(1).replace('.', ',')} em ${plural(house.rating_count, 'avaliação', 'avaliações')}` : 'sem avaliações'} · id ${house.id}`,
              }),
              meta(house),
              moderationActions('house', { ...house, house_id: house.id }, render),
              ...(() => {
                const [photosToggle, photosBox] = housePhotosToggle(house);
                const [toggle, box] = houseCommentsToggle(house);
                return [
                  h(
                    'div',
                    { class: 'admin-actions' },
                    photosToggle,
                    toggle,
                    house.status === 'visible' ? button('Comentar como Admin', () => adminCommentDialog(house, render), 'primary') : null,
                  ),
                  photosBox,
                  box,
                ];
              })(),
            ),
          ),
        ))
      : h('p', { class: 'muted', text: 'Nenhuma casa encontrada.' }),
    h(
      'div',
      { class: 'button-row admin-pager' },
      houseFilters.offset > 0 ? button('Anteriores', () => page(-50)) : null,
      data.more ? button('Seguintes', () => page(50)) : null,
    ),
  );
}

async function renderBlocks(isCurrent) {
  const data = await getJson('/api/admin/blocks');
  if (!isCurrent()) return;
  fill(content,
    h('p', { class: 'muted', text: 'Para bloquear uma rede, usa “Bloquear rede” numa casa, foto ou comentário. Só guardamos uma impressão cifrada da rede, nunca o endereço.' }),
    section('Redes bloqueadas', data.blocks, (b) =>
      h(
        'div',
        { class: 'admin-item' },
        h(
          'div',
          { class: 'admin-item-body' },
          h('strong', { text: `Rede ${b.network}` }),
          b.reason ? h('p', { text: b.reason }) : null,
          h('p', { class: 'admin-meta', text: `Desde ${formatDate(b.created_at)} · publicou ${plural(b.houses, 'casa', 'casas')}, ${plural(b.photos, 'foto', 'fotos')}, ${plural(b.comments, 'comentário', 'comentários')}` }),
          h(
            'div',
            { class: 'admin-actions' },
            button('Desbloquear', async () => {
              const ok = await confirmDialog({ title: 'Desbloquear esta rede?', message: 'Volta a poder publicar. O que foi ocultado continua oculto.', confirmLabel: 'Desbloquear' });
              if (!ok) return;
              try {
                await postJson('/api/admin/unblock', { hash: b.hash });
                toast('Rede desbloqueada.');
                render();
              } catch (err) {
                toast(err.message, 'error');
              }
            }),
          ),
        ),
      ),
    ),
  );
}

async function renderSettings(isCurrent) {
  const { settings } = await getJson('/api/admin/settings');
  if (!isCurrent()) return;
  setSeasonBadge(settings.season);
  const activeSeason = settings.seasonUntil ? settings.season : 'auto';
  const season = h(
    'select',
    {},
    [['auto', 'Automática (recomendado)'], ...Object.entries(SEASON_LABELS)].map(([value, label]) => h('option', { value, text: label, selected: value === activeSeason })),
  );
  const threshold = h('input', { type: 'number', min: 1, max: 50, step: 1, required: true, value: String(settings.reportThreshold), inputmode: 'numeric' });
  const email = h('input', { type: 'email', maxlength: 120, value: settings.contactEmail, placeholder: 'ola@exemplo.pt' });
  const moderation = h(
    'select',
    {},
    h('option', { value: 'open', text: 'Imediata (recomendado)', selected: settings.moderation === 'open' }),
    h('option', { value: 'review', text: 'Com aprovação', selected: settings.moderation === 'review' }),
  );
  const surgeLimit = h('input', { type: 'number', min: 0, max: 10000, step: 1, required: true, value: String(settings.surgeLimit), inputmode: 'numeric' });
  const field = (label, input, hint) =>
    h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }), input, hint ? h('span', { class: 'hint', text: hint }) : null);
  const form = h(
    'form',
    { class: 'admin-settings' },
    field('Época ativa', season, 'Automática: Halloween de 1 de outubro a 7 de novembro, Natal no resto do ano. Uma escolha à mão dura até à próxima mudança automática.'),
    field('Denúncias para ocultar automaticamente', threshold, 'Denúncias de redes diferentes que ocultam uma foto ou comentário até ser revisto. Uma casa precisa de mais 2. Não contam redes cujas denúncias já rejeitaste 2 vezes, e um item que aprovaste depois de denúncias nunca é ocultado automaticamente.'),
    field('Email de contacto', email, 'Aparece na página Sobre. Deixa vazio para não mostrar.'),
    field('Publicação', moderation, 'Com aprovação, as casas, fotos e comentários novos só aparecem depois de os aprovares em Denúncias, Por aprovar.'),
    field('Proteção de pico', surgeLimit, 'Redes diferentes a publicar (casas, fotos ou comentários) numa hora que ligam a retenção durante 6 horas. O que fica retido publica-se sozinho ao fim de 24 horas, se não decidires antes. 0 desliga.'),
    h('button', { type: 'submit', class: 'button primary', text: 'Guardar' }),
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const changes = {};
    if (season.value !== activeSeason) changes.season = season.value;
    if (Number(threshold.value) !== settings.reportThreshold) changes.reportThreshold = Number(threshold.value);
    if (email.value.trim() !== settings.contactEmail) changes.contactEmail = email.value.trim();
    if (moderation.value !== settings.moderation) changes.moderation = moderation.value;
    if (Number(surgeLimit.value) !== settings.surgeLimit) changes.surgeLimit = Number(surgeLimit.value);
    if (Object.keys(changes).length === 0) {
      toast('Nada mudou.');
      return;
    }
    if (changes.season) {
      const ok = await confirmDialog({
        title: changes.season === 'auto' ? 'Voltar ao automático?' : `Mudar para ${SEASON_LABELS[changes.season]}?`,
        message: 'O site passa a mostrar só as casas da época escolhida. As outras ficam guardadas.',
        confirmLabel: 'Mudar',
      });
      if (!ok) return;
    }
    try {
      const res = await postJson('/api/admin/settings', changes);
      setSeasonBadge(res.settings.season);
      toast('Definições guardadas.');
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  fill(content, form);
}

async function endSurge() {
  const ok = await confirmDialog({
    title: 'Desligar a proteção de pico?',
    message: 'O que for novo volta a ser publicado logo. O que já está à espera continua em Por aprovar e publica-se sozinho ao fim de 24 horas.',
    confirmLabel: 'Desligar',
  });
  if (!ok) return;
  try {
    await postJson('/api/admin/settings', { endSurge: true });
    toast('Proteção de pico desligada.');
    render();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function renderRatings(isCurrent) {
  const data = await getJson('/api/admin/ratings');
  if (!isCurrent()) return;
  const decide = async (house, action) => {
    try {
      await postJson('/api/admin/ratings', { houseId: house.id, action });
      toast(action === 'accept' ? 'Avaliações aceites.' : 'Avaliações descartadas.');
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  const average = (house) =>
    house.rating_count ? `${(house.rating_sum / house.rating_count).toFixed(1).replace('.', ',')} em ${plural(house.rating_count, 'avaliação', 'avaliações')}` : 'sem avaliações';
  const when = (seconds) => new Date(seconds * 1000).toLocaleString('pt-PT');
  fill(content,
    h('p', { class: 'muted', text: 'Quando uma casa recebe muitas avaliações numa hora, as seguintes ficam retidas até decidires. Costuma ser alguém a inflacionar ou a afundar uma casa com vários telemóveis ou VPN.' }),
    section('Casas com avaliações retidas', data.houses, (house) =>
      h(
        'div',
        { class: 'admin-item' },
        h(
          'div',
          { class: 'admin-item-body' },
          h('strong', { text: house.title }),
          h('p', { text: `${plural(house.held_count, 'avaliação retida', 'avaliações retidas')}, média ${String(house.held_average).replace('.', ',')}, de ${plural(house.held_networks, 'rede', 'redes')}` }),
          h('p', { class: 'admin-meta', text: `Atual: ${average(house)} · ${SEASON_LABELS[house.season] ?? house.season} · entre ${when(house.first_at)} e ${when(house.last_at)}` }),
          h(
            'div',
            { class: 'admin-actions' },
            button('Aceitar', () => decide(house, 'accept'), 'primary'),
            button('Descartar', () => decide(house, 'discard'), 'danger'),
            h('a', { class: 'button secondary', href: `/casa/${house.id}`, target: '_blank', rel: 'noopener', text: 'Abrir' }),
          ),
        ),
      ),
    ),
  );
}

// ---------- visitor activity ----------

const ACTIVITY_FILTERS = [
  ['', 'Tudo'],
  ['houses', 'Casas'],
  ['photos', 'Fotos'],
  ['comments', 'Comentários'],
  ['ratings', 'Avaliações'],
  ['reports', 'Denúncias'],
  ['views', 'Visitas'],
];
const ACTIVITY_LABELS = {
  house_new: 'Casa nova',
  photos_new: 'Fotos novas',
  comment_new: 'Comentário',
  rating_new: 'Avaliação',
  rating_change: 'Avaliação alterada',
  rating_remove: 'Avaliação removida',
  report: 'Denúncia',
  view: 'Visita',
};
let activityFilter = { type: '', network: '' };

const stars = (n) => plural(Number(n), 'estrela', 'estrelas');
// Visits only keep their day, so they show no time.
const activityTime = (e) =>
  new Date(e.created_at * 1000).toLocaleString('pt-PT', e.action === 'view' && e.created_at % 86400 === 0
    ? { day: 'numeric', month: 'short' }
    : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function media(detail) {
  const parts = [];
  if (detail.photos) parts.push(plural(detail.photos, 'foto', 'fotos'));
  if (detail.videos) parts.push(plural(detail.videos, 'vídeo', 'vídeos'));
  return parts.join(' e ');
}

function activityDetail(e) {
  const d = e.detail ?? {};
  switch (e.action) {
    case 'house_new':
      return media(d) ? `com ${media(d)}` : 'sem fotos';
    case 'photos_new':
      return media(d);
    case 'comment_new':
      return `${d.author ?? 'Anónimo'}: "${d.text ?? ''}"`;
    case 'rating_new':
      return stars(d.stars) + (d.held ? ' (retida)' : '');
    case 'rating_change':
      return `de ${d.previous} para ${stars(d.stars)}` + (d.held ? ' (retida)' : '');
    case 'rating_remove':
      return `tinha ${stars(d.stars)}`;
    case 'report':
      return [`${TYPE_LABELS[d.type] ?? d.type}: ${REASON_LABELS[d.reason] ?? d.reason}`, d.text ? `"${d.text}"` : ''].filter(Boolean).join(' · ');
    default:
      return '';
  }
}

function activityRow(e) {
  const houseLabel = e.title ?? 'casa apagada';
  return h(
    'li',
    { class: 'activity-row' },
    h('span', { class: 'muted activity-time', text: activityTime(e) }),
    h('span', { class: `activity-badge activity-${e.action.split('_')[0]}`, text: ACTIVITY_LABELS[e.action] ?? e.action }),
    h(
      'span',
      { class: 'activity-body' },
      e.title && e.house_status !== 'deleted'
        ? h('a', { href: `/casa/${e.house_id}`, target: '_blank', rel: 'noopener', text: houseLabel })
        : h('span', { class: 'muted', text: houseLabel }),
      e.season ? h('span', { class: 'muted', text: ` · ${SEASON_LABELS[e.season] ?? e.season}` }) : null,
      activityDetail(e) ? h('span', { class: 'activity-detail', text: activityDetail(e) }) : null,
      e.pending ? h('span', { class: 'activity-flag', text: 'à espera de aprovação' }) : null,
    ),
    e.network
      ? h('button', {
          type: 'button',
          class: 'link-button activity-network',
          title: 'Ver só esta rede',
          text: `rede ${e.network}${e.blocked ? ' (bloqueada)' : ''}`,
          onclick: () => {
            activityFilter = { type: '', network: e.network };
            render();
          },
        })
      : null,
  );
}

async function renderActivity(isCurrent) {
  const query = (before) => {
    const p = new URLSearchParams();
    if (activityFilter.type) p.set('type', activityFilter.type);
    if (activityFilter.network) p.set('network', activityFilter.network);
    if (before) p.set('before', String(before));
    const s = p.toString();
    return `/api/admin/activity${s ? `?${s}` : ''}`;
  };
  const chips = h(
    'div',
    { class: 'chips', role: 'group', 'aria-label': 'Tipo' },
    ACTIVITY_FILTERS.map(([value, label]) =>
      h('button', {
        type: 'button',
        class: value === activityFilter.type ? 'chip on' : 'chip',
        text: label,
        onclick: () => {
          activityFilter = { ...activityFilter, type: value };
          render();
        },
      }),
    ),
  );
  const networkBar = activityFilter.network
    ? h(
        'p',
        { class: 'activity-filter' },
        h('span', { text: `Só a rede ${activityFilter.network}. ` }),
        button('Ver todas as redes', () => {
          activityFilter = { ...activityFilter, network: '' };
          render();
        }),
      )
    : null;
  fill(content, chips, networkBar, h('p', { class: 'muted', text: 'A carregar…' }));
  const data = await getJson(query());
  if (!isCurrent()) return;
  const list = h('ul', { class: 'admin-log activity-list' }, data.entries.map(activityRow));
  let last = data.entries.at(-1)?.id;
  const more = button('Ver mais', async () => {
    more.disabled = true;
    try {
      const next = await getJson(query(last));
      if (!isCurrent()) return;
      list.append(...next.entries.map(activityRow));
      last = next.entries.at(-1)?.id ?? last;
      more.hidden = !next.more;
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      more.disabled = false;
    }
  });
  more.hidden = !data.more;
  fill(
    content,
    chips,
    networkBar,
    h('p', { class: 'muted', text: 'O que os visitantes fizeram nos últimos 90 dias. As visitas contam uma vez por rede, casa e dia. Toca numa rede para ver só o que ela fez.' }),
    data.entries.length ? list : h('p', { class: 'muted', text: 'Nada para mostrar.' }),
    more,
  );
}

const TABS = { overview: renderOverview, activity: renderActivity, reports: renderReports, ratings: renderRatings, houses: renderHouses, blocks: renderBlocks, settings: renderSettings };

function openTab(name, view) {
  tab = name;
  if (view) reportsView = view;
  render();
}

async function render() {
  const id = ++renderId;
  const isCurrent = () => id === renderId;
  blobUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  for (const b of document.querySelectorAll('.admin-tab')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  if (!content.firstChild) fill(content, h('p', { class: 'muted', text: 'A carregar…' }));
  try {
    await TABS[tab](isCurrent);
  } catch (err) {
    if (isCurrent()) fill(content, h('p', { class: 'muted', text: err.message }));
  }
}

for (const b of document.querySelectorAll('.admin-tab')) {
  b.addEventListener('click', () => {
    fill(content, );
    openTab(b.dataset.tab);
  });
}

render();
