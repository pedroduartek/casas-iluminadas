export class ApiError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(path, { credentials: 'same-origin', ...options });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError(0, 'network', 'Sem ligação. Verifica a internet e tenta outra vez.');
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    // Non-JSON answer (for example a proxy error page).
  }
  if (!res.ok) {
    const error = body?.error ?? {};
    throw new ApiError(res.status, error.code ?? 'error', error.message ?? 'Ocorreu um erro. Tenta outra vez.', error);
  }
  return body;
}

function postJson(path, data) {
  return request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

// The admin's "Simular Fim do Concurso": this tab shows the contest as if it had closed now.
// Only reads change; nothing is stored and other visitors see the real site.
let preview = null;

export function setContestPreview(data) {
  preview = data;
}

export function contestPreviewOn() {
  return preview !== null;
}

function previewHouse(data) {
  if (!preview || !data.house.inSeason) return data;
  const { contest, houses } = preview;
  const ranked = houses.find((h) => h.id === data.house.id);
  return {
    ...data,
    contest: { year: contest.year, closesAt: contest.closesAt, closed: true, winner: contest.winner?.id === data.house.id },
    result: ranked ? { season: contest.season, year: contest.year, place: ranked.place, total: houses.length } : null,
  };
}

export const api = {
  config: async () => {
    const config = await request('/api/config');
    return preview ? { ...config, contest: preview.contest } : config;
  },
  featured: () => request('/api/featured'),
  ranking: () => {
    if (!preview) return request('/api/ranking');
    const { winner: _winner, ...contest } = preview.contest;
    return Promise.resolve({ contest, houses: preview.houses });
  },
  contestPreview: () => request('/api/admin/contest-preview'),
  houses: (bbox, signal) => request(`/api/houses?bbox=${bbox.map((n) => n.toFixed(5)).join(',')}`, { signal }),
  house: async (id) => previewHouse(await request(`/api/houses/${encodeURIComponent(id)}`)),
  createHouse: (form) => request('/api/houses', { method: 'POST', body: form }),
  addPhotos: (id, form) => request(`/api/houses/${encodeURIComponent(id)}/photos`, { method: 'POST', body: form }),
  comment: (id, data) => postJson(`/api/houses/${encodeURIComponent(id)}/comments`, data),
  view: (id) => postJson(`/api/houses/${encodeURIComponent(id)}/view`, {}),
  rate: (id, data) => postJson(`/api/houses/${encodeURIComponent(id)}/rating`, data),
  removeRating: (id, data) => postJson(`/api/houses/${encodeURIComponent(id)}/rating/remove`, data),
  report: (data) => postJson('/api/reports', data),
  places: (query) => request(`/api/places?q=${encodeURIComponent(query)}`),
  place: (point) => request(`/api/place?lat=${point.lat.toFixed(6)}&lng=${point.lng.toFixed(6)}`),
};

const EXTENSION = { 'image/jpeg': '.jpg', 'video/mp4': '.mp4', 'video/webm': '.webm' };

/** The thumbnail (always a JPEG) or the full photo or clip. */
export function photoUrl(id, thumb = false, mime = 'image/jpeg') {
  return `/photos/${encodeURIComponent(id)}${thumb ? '-t.jpg' : EXTENSION[mime] ?? '.jpg'}`;
}
