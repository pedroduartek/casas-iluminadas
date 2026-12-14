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

export const api = {
  config: () => request('/api/config'),
  featured: () => request('/api/featured'),
  ranking: () => request('/api/ranking'),
  houses: (bbox, signal) => request(`/api/houses?bbox=${bbox.map((n) => n.toFixed(5)).join(',')}`, { signal }),
  house: (id) => request(`/api/houses/${encodeURIComponent(id)}`),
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
