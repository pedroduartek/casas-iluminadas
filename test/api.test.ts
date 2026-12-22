import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { sanitizeJpeg } from '../src/images';
import { formatPlace } from '../src/geocode';
import { lightsText } from '../src/hours';
import { networkOf } from '../src/util';
import { closingTime } from '../src/contest';
import worker from '../src/index';
import { HUGE_SIDE, PHOTO_WITH_EXIF, PNG, PROGRESSIVE_WITH_COMMENT, THUMB } from './fixtures';

const ORIGIN = 'https://luzes.example';
const testEnv = env as unknown as Env;

// Admin sits behind Cloudflare Access: tests sign their own Access tokens with a local key pair.
const TEAM = 'luzes.cloudflareaccess.com';
const AUD = 'aud-tag-0123456789';
const b64url = (data: Uint8Array) => btoa(String.fromCharCode(...data)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64json = (value: unknown) => b64url(new TextEncoder().encode(JSON.stringify(value)));
const rsa = () =>
  crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  ) as Promise<CryptoKeyPair>;
const accessKeys = await rsa();
const otherKeys = await rsa();
const accessJwk = (await crypto.subtle.exportKey('jwk', accessKeys.publicKey)) as JsonWebKey;

async function signAccess(claims: Record<string, unknown> = {}, key = accessKeys.privateKey): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64json({ alg: 'RS256', kid: 'k1' })}.${b64json({ aud: [AUD], iss: `https://${TEAM}`, exp: now + 3600, iat: now, email: 'admin@example.com', ...claims })}`;
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(body)));
  return `${body}.${b64url(signature)}`;
}
const ADMIN_JWT = await signAccess();

let ipCounter = 0;
function newIp(): string {
  ipCounter++;
  return `198.${Math.floor(ipCounter / 250) % 250}.${ipCounter % 250}.7`;
}

function bytes(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

// The contest freezes ratings after Christmas Eve, so the suite runs on a clock that starts a few weeks
// before it (and keeps ticking), whatever the real date. Contest tests move it where they need it.
const realNow = Date.now.bind(Date);
const TEST_CLOCK_START = Date.UTC(2026, 10, 20, 12);
const clockOffset = TEST_CLOCK_START - realNow();
function setClock(ms: number): void {
  vi.spyOn(Date, 'now').mockImplementation(() => ms);
}

let turnstileOk = true;
let turnstileCalls = 0;
let turnstileHost = '';
let geocoderCalls = 0;
let geocoderDown = false;

beforeEach(() => {
  vi.spyOn(Date, 'now').mockImplementation(() => realNow() + clockOffset);
  turnstileOk = true;
  turnstileCalls = 0;
  turnstileHost = '';
  geocoderCalls = 0;
  geocoderDown = false;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith('https://challenges.cloudflare.com/turnstile/v0/siteverify')) {
      turnstileCalls++;
      return Response.json({ success: turnstileOk, ...(turnstileHost ? { hostname: turnstileHost } : {}) });
    }
    if (url.startsWith('https://geo.test/reverse?')) {
      geocoderCalls++;
      if (geocoderDown) throw new Error('timeout');
      return Response.json({ address: { road: 'Rua João Vilarett', village: 'Fernão Ferro', city: 'Seixal' } });
    }
    if (url.startsWith('https://geo.test/search?')) {
      geocoderCalls++;
      if (geocoderDown) throw new Error('timeout');
      const q = new URL(url).searchParams;
      expect(q.get('countrycodes')).toBe('pt');
      return Response.json([
        { lat: '38.5701', lon: '-9.1102', address: { road: 'Rua da Juventude', house_number: '12', village: 'Fernão Ferro' } },
        { lat: '38.5702', lon: '-9.1103', address: { road: 'Rua da Juventude', house_number: '12', village: 'Fernão Ferro' } },
        { lat: '38.6', lon: '-9.2', display_name: 'Seixal, Setúbal, Portugal, 2840' },
        { lat: 'x', lon: '-9.2', address: { road: 'Sem coordenadas' } },
      ]);
    }
    if (url === `https://${TEAM}/cdn-cgi/access/certs`) return Response.json({ keys: [{ kid: 'k1', kty: 'RSA', n: accessJwk.n, e: accessJwk.e }] });
    throw new Error(`unexpected outbound fetch: ${url}`);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

interface CallOptions {
  method?: string;
  ip?: string;
  origin?: string | null;
  headers?: Record<string, string>;
  json?: unknown;
  form?: FormData;
  envOverride?: Partial<Env>;
}

async function call(path: string, opts: CallOptions = {}): Promise<Response> {
  const headers = new Headers(opts.headers);
  headers.set('CF-Connecting-IP', opts.ip ?? newIp());
  if (opts.origin !== null) headers.set('Origin', opts.origin ?? ORIGIN);
  let body: BodyInit | undefined;
  if (opts.json !== undefined) {
    body = JSON.stringify(opts.json);
    headers.set('Content-Type', 'application/json');
  } else if (opts.form) {
    const encoded = new Request('https://x.invalid', { method: 'POST', body: opts.form });
    const buffer = await encoded.arrayBuffer();
    headers.set('Content-Type', encoded.headers.get('Content-Type')!);
    headers.set('Content-Length', String(buffer.byteLength));
    body = buffer;
  }
  const req = new Request(`${ORIGIN}${path}`, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body });
  return worker.fetch(req as Request<unknown, IncomingRequestCfProperties>, { ...testEnv, ...opts.envOverride } as Env);
}

let latSeed = 0;
function houseForm(fields: Record<string, string> = {}, photos = 0): FormData {
  latSeed++;
  const form = new FormData();
  form.set('title', 'Casa do Pai Natal');
  form.set('description', 'Luzes todas as noites das 18h às 23h.');
  form.set('address', 'Rua das Flores 12, 2840-123 Seixal');
  // Each house far from the others so the duplicate check does not trigger by accident.
  form.set('lat', String(38.5 + latSeed * 0.01));
  form.set('lng', String(-9.1 - latSeed * 0.01));
  form.set('consent', 'yes');
  form.set('turnstileToken', 'token');
  for (let i = 0; i < photos; i++) {
    // Two different pictures: the same file twice is stored once.
    form.set(`photo${i}`, new File([bytes(i % 2 ? PROGRESSIVE_WITH_COMMENT : PHOTO_WITH_EXIF)], `p${i}.jpg`, { type: 'image/jpeg' }));
    form.set(`thumb${i}`, new File([bytes(THUMB)], `t${i}.jpg`, { type: 'image/jpeg' }));
  }
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return form;
}

async function createHouse(fields: Record<string, string> = {}, photos = 0): Promise<string> {
  const res = await call('/api/houses', { form: houseForm(fields, photos) });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function getHouse(id: string): Promise<any> {
  const res = await call(`/api/houses/${id}`);
  expect(res.status).toBe(200);
  return res.json();
}

describe('workers.dev host', () => {
  it('serves no API there, and keeps the photos and pages', async () => {
    const on = (path: string) =>
      worker.fetch(new Request(`https://casas-iluminadas.example.workers.dev${path}`) as Request<unknown, IncomingRequestCfProperties>, testEnv as Env);
    expect((await on('/api/houses')).status).toBe(403);
    expect((await on('/api/admin/queue')).status).toBe(403);
    expect((await on('/photos/missing.jpg')).status).toBe(404);
    expect((await call('/api/houses')).status).toBe(200);
  });
});

describe('houses', () => {
  it('creates, lists and shows a house', async () => {
    const id = await createHouse({ title: '  Casa   <b>bonita</b>  ' });
    const data = await getHouse(id);
    expect(data.house.title).toBe('Casa <b>bonita</b>');
    expect(data.house.rating).toBeNull();
    expect(data.photos).toEqual([]);

    const list = await call(`/api/houses?bbox=${data.house.lng - 0.001},${data.house.lat - 0.001},${data.house.lng + 0.001},${data.house.lat + 0.001}`);
    const body = (await list.json()) as any;
    expect(body.houses.map((h: any) => h.id)).toEqual([id]);
    expect(list.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('rejects an invalid bbox and unknown ids', async () => {
    expect((await call('/api/houses?bbox=1,2,3')).status).toBe(400);
    expect((await call('/api/houses?bbox=10,0,5,1')).status).toBe(400);
    expect((await call('/api/houses/AAAAAAAAAAAA')).status).toBe(404);
    expect((await call('/api/houses/../../etc')).status).toBe(404);
  });

  it('stores photos without metadata and serves them', async () => {
    const id = await createHouse({}, 2);
    const data = await getHouse(id);
    expect(data.photos).toHaveLength(2);
    expect(data.house.photoCount).toBe(2);
    const photo = data.photos.find((p: any) => p.width === 64);
    expect(photo).toBeDefined();
    expect(photo.height).toBe(48);

    const res = await call(`/photos/${photo.id}.jpg`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    const stored = new TextDecoder('latin1').decode(await res.arrayBuffer());
    expect(stored).not.toContain('SecretCameraMaker');
    expect(stored).not.toContain('secret-comment');
    expect(stored).not.toContain('Exif');

    const thumb = await call(`/photos/${photo.id}-t.jpg`);
    expect(thumb.status).toBe(200);
    const etag = thumb.headers.get('ETag')!;
    const cached = await call(`/photos/${photo.id}-t.jpg`, { headers: { 'If-None-Match': etag } });
    expect(cached.status).toBe(304);
  });

  it('sets the cover to the first photo', async () => {
    const id = await createHouse({}, 1);
    const data = await getHouse(id);
    const list = (await (await call(`/api/houses?bbox=${data.house.lng - 0.001},${data.house.lat - 0.001},${data.house.lng + 0.001},${data.house.lat + 0.001}`)).json()) as any;
    expect(list.houses[0].cover).toBe(data.photos[0].id);
  });

  it('rejects files that are not JPEG or too large in pixels', async () => {
    const png = houseForm();
    png.set('photo0', new File([bytes(PNG)], 'x.png'));
    png.set('thumb0', new File([bytes(THUMB)], 't.jpg'));
    expect((await call('/api/houses', { form: png })).status).toBe(400);

    const huge = houseForm();
    huge.set('photo0', new File([bytes(HUGE_SIDE)], 'x.jpg'));
    huge.set('thumb0', new File([bytes(THUMB)], 't.jpg'));
    expect((await call('/api/houses', { form: huge })).status).toBe(400);

  });

  it('adds photos to an existing house', async () => {
    const id = await createHouse();
    const form = new FormData();
    form.set('consent', 'yes');
    form.set('turnstileToken', 'token');
    form.set('photo0', new File([bytes(PHOTO_WITH_EXIF)], 'p.jpg'));
    form.set('thumb0', new File([bytes(THUMB)], 't.jpg'));
    const res = await call(`/api/houses/${id}/photos`, { form });
    expect(res.status).toBe(201);
    expect((await getHouse(id)).house.photoCount).toBe(1);
  });

  it('validates text fields', async () => {
    expect((await call('/api/houses', { form: houseForm({ title: 'ab' }) })).status).toBe(400);
    expect((await call('/api/houses', { form: houseForm({ title: 'Visita www.spam.com' }) })).status).toBe(400);
    expect((await call('/api/houses', { form: houseForm({ description: 'liga 912 345 678' }) })).status).toBe(400);
    expect((await call('/api/houses', { form: houseForm({ lat: '91' }) })).status).toBe(400);
    expect((await call('/api/houses', { form: houseForm({ lng: 'abc' }) })).status).toBe(400);
    expect((await call('/api/houses', { form: houseForm({ consent: 'no' }) })).status).toBe(400);
  });

  it('warns about a house already registered at the same spot', async () => {
    const id = await createHouse();
    const { house } = await getHouse(id);
    const near = { lat: String(house.lat + 0.00005), lng: String(house.lng) };
    const res = await call('/api/houses', { form: houseForm(near) });
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).error.existing.id).toBe(id);
    latSeed--;
    expect((await call('/api/houses', { form: houseForm({ ...near, confirmNotDuplicate: 'yes' }) })).status).toBe(201);
  });
});

describe('abuse protection', () => {
  it('requires the request to come from the site', async () => {
    expect((await call('/api/houses', { form: houseForm(), origin: null })).status).toBe(403);
    expect((await call('/api/houses', { form: houseForm(), origin: 'https://evil.example' })).status).toBe(403);
    const allowed = await call('/api/houses', {
      form: houseForm(),
      origin: 'https://www.luzes.example',
      envOverride: { ALLOWED_ORIGINS: 'https://www.luzes.example' },
    });
    expect(allowed.status).toBe(201);
  });

  it('rejects a failed or missing Turnstile check and writes nothing', async () => {
    turnstileOk = false;
    const form = houseForm({ title: 'Casa do robô' });
    const { lat, lng } = { lat: Number(form.get('lat')), lng: Number(form.get('lng')) };
    expect((await call('/api/houses', { form })).status).toBe(403);
    turnstileOk = true;
    expect((await call('/api/houses', { form: houseForm({ turnstileToken: '' }) })).status).toBe(400);
    const list = (await (await call(`/api/houses?bbox=${lng - 0.001},${lat - 0.001},${lng + 0.001},${lat + 0.001}`)).json()) as any;
    expect(list.houses).toEqual([]);
  });

  it('rejects the honeypot without calling Turnstile', async () => {
    expect((await call('/api/houses', { form: houseForm({ website: 'http://bot' }) })).status).toBe(400);
    expect(turnstileCalls).toBe(0);
  });

  it('rate limits house creation per IP', async () => {
    const ip = newIp();
    for (let i = 0; i < 5; i++) {
      expect((await call('/api/houses', { form: houseForm(), ip })).status).toBe(201);
    }
    const res = await call('/api/houses', { form: houseForm(), ip });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect((await call('/api/houses', { form: houseForm(), ip: newIp() })).status).toBe(201);

    // Once over the limit, further requests are refused without writing the counters again.
    const counters = () => testEnv.DB.prepare(`SELECT key, count FROM rate_limits WHERE key LIKE 'house:3600:%' ORDER BY key`).all();
    const before = (await counters()).results;
    const again = await call('/api/houses', { form: houseForm(), ip });
    expect(again.status).toBe(429);
    expect(Number(again.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect((await counters()).results).toEqual(before);
  });

  it('refuses links and contacts sent as the address', async () => {
    for (const address of ['Liga 912 345 678', 'loja.com', 'wa.me/351912345678']) {
      expect((await call('/api/houses', { form: houseForm({ address }) })).status).toBe(400);
    }
  });

  it('refuses writes when secrets are missing', async () => {
    const res = await call('/api/houses', { form: houseForm(), envOverride: { HASH_SALT: '' } });
    expect(res.status).toBe(503);
    const noCaptcha = await call('/api/houses', { form: houseForm(), envOverride: { TURNSTILE_SECRET_KEY: '' } });
    expect(noCaptcha.status).toBe(503);
  });

  it('rejects requests without a body length and wrong content types', async () => {
    const id = await createHouse();
    const res = await call(`/api/houses/${id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
    });
    expect(res.status).toBe(415);
    expect((await call('/api/houses', { method: 'PUT' })).status).toBe(405);
  });
});

describe('comments', () => {
  it('adds a comment and blocks spam and repeats', async () => {
    const id = await createHouse();
    const ip = newIp();
    const ok = await call(`/api/houses/${id}/comments`, {
      ip,
      json: { author: '', body: 'Que bonito, vale mesmo a visita!', turnstileToken: 't' },
    });
    expect(ok.status).toBe(201);
    const created = ((await ok.json()) as any).comment;
    expect(created.author).toBe('Anónimo');
    expect(Number.isInteger(created.avatar) && created.avatar >= 0 && created.avatar < 20).toBe(true);

    const repeat = await call(`/api/houses/${id}/comments`, { ip, json: { body: 'que   BONITO, vale mesmo a visita!', turnstileToken: 't' } });
    expect(repeat.status).toBe(409);

    const spam = await call(`/api/houses/${id}/comments`, { json: { body: 'Compra em https://x.ru', turnstileToken: 't' } });
    expect(spam.status).toBe(400);

    const data = await getHouse(id);
    expect(data.comments).toHaveLength(1);
    expect(data.comments[0].avatar).toBe(created.avatar);
    expect(data.comments[0].admin).toBe(false);
    expect(data.house.commentCount).toBe(1);
  });

  it('refuses names that pass for the admin', async () => {
    const id = await createHouse();
    for (const author of ['Admin', 'administrador', 'Ádmín', 'A.d.m.1.n', 'O Moderador']) {
      const res = await call(`/api/houses/${id}/comments`, { json: { author, body: 'Que bonito, parabéns!', turnstileToken: 't' } });
      expect(res.status, author).toBe(400);
    }
    expect((await getHouse(id)).comments).toHaveLength(0);
  });

  it('lets the admin comment as Admin from the admin board', async () => {
    const id = await createHouse();
    const path = `/api/admin/houses/${id}/comments`;
    expect((await call(path, { json: { body: 'Olá a todos!' } })).status).toBe(403);
    const res = await call(path, { headers: { 'Cf-Access-Jwt-Assertion': ADMIN_JWT }, json: { author: 'Outro', body: 'Bem-vindos ao mapa!' } });
    expect(res.status).toBe(201);
    const data = await getHouse(id);
    expect(data.comments).toHaveLength(1);
    expect(data.comments[0]).toMatchObject({ author: 'Admin', body: 'Bem-vindos ao mapa!', admin: true });
    expect(data.house.commentCount).toBe(1);

    const block = await call('/api/admin/block', { headers: { 'Cf-Access-Jwt-Assertion': ADMIN_JWT }, json: { type: 'comment', id: data.comments[0].id } });
    expect(block.status).toBe(400);
  });

  it('lists every comment on a house for the admin, so old unreported ones can be deleted', async () => {
    const id = await createHouse();
    const auth = { 'Cf-Access-Jwt-Assertion': ADMIN_JWT };
    const path = `/api/admin/houses/${id}/comments`;
    for (const body of ['Primeiro comentário aqui', 'Segundo comentário aqui']) {
      expect((await call(`/api/houses/${id}/comments`, { json: { body, turnstileToken: 't' } })).status).toBe(201);
    }
    expect((await call(path)).status).toBe(403);
    const list = (await (await call(path, { headers: auth })).json()) as any;
    expect(list.comments).toHaveLength(2);
    expect(list.comments[0]).toMatchObject({ status: 'visible', report_count: 0, admin: 0 });

    await call('/api/admin/moderate', { headers: auth, json: { type: 'comment', id: list.comments[0].id, action: 'delete' } });
    const after = (await (await call(path, { headers: auth })).json()) as any;
    expect(after.comments.map((c: any) => c.id)).toEqual([list.comments[1].id]);
    expect((await getHouse(id)).comments).toHaveLength(1);
  });

  it('refuses a short comment twice on one house but allows it on another', async () => {
    const id = await createHouse();
    const other = await createHouse();
    const ip = newIp();
    const post = (house: string) => call(`/api/houses/${house}/comments`, { ip, json: { body: 'Incrível', turnstileToken: 't' } });
    expect((await post(id)).status).toBe(201);
    expect((await post(id)).status).toBe(409);
    expect((await post(other)).status).toBe(201);
    expect((await getHouse(id)).comments).toHaveLength(1);
  });

  it('rate limits comments', async () => {
    const id = await createHouse();
    const ip = newIp();
    for (let i = 0; i < 6; i++) {
      const res = await call(`/api/houses/${id}/comments`, { ip, json: { body: `Comentário ${'!'.repeat(i + 1)}`, turnstileToken: 't' } });
      expect(res.status).toBe(201);
    }
    const res = await call(`/api/houses/${id}/comments`, { ip, json: { body: 'Mais um', turnstileToken: 't' } });
    expect(res.status).toBe(429);
  });
});

describe('ratings', () => {
  it('keeps one rating per device and averages them', async () => {
    const id = await createHouse();
    const device = 'device-aaaaaaaaaaaaaaaa';
    let res = await call(`/api/houses/${id}/rating`, { json: { stars: 2, deviceId: device, turnstileToken: 't' } });
    expect(res.status).toBe(200);
    res = await call(`/api/houses/${id}/rating`, { json: { stars: 4, deviceId: device, turnstileToken: 't' } });
    expect(await res.json()).toMatchObject({ rating: 4, ratingCount: 1 });
    res = await call(`/api/houses/${id}/rating`, { json: { stars: 5, deviceId: 'device-bbbbbbbbbbbbbbbb', turnstileToken: 't' } });
    expect(await res.json()).toMatchObject({ rating: 4.5, ratingCount: 2 });
  });

  it('lets a device remove only its own rating, and rate again', async () => {
    const id = await createHouse();
    const mine = 'device-cccccccccccccccc';
    const rate = (deviceId: string, stars: number) => call(`/api/houses/${id}/rating`, { json: { stars, deviceId, turnstileToken: 't' } });
    const remove = (deviceId: string) => call(`/api/houses/${id}/rating/remove`, { json: { deviceId } });
    await rate(mine, 1);
    await rate('device-dddddddddddddddd', 5);

    let res = await remove(mine);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ removed: true, rating: 5, ratingCount: 1 });
    expect((await getHouse(id)).house).toMatchObject({ rating: 5, ratingCount: 1 });

    res = await remove(mine);
    expect(await res.json()).toMatchObject({ removed: false, ratingCount: 1 });
    expect((await remove('x')).status).toBe(400);

    expect(await (await rate(mine, 3)).json()).toMatchObject({ rating: 4, ratingCount: 2 });
  });

  it('rejects invalid stars and device ids', async () => {
    const id = await createHouse();
    for (const stars of [0, 6, 2.5, '5']) {
      const res = await call(`/api/houses/${id}/rating`, { json: { stars, deviceId: 'device-aaaaaaaaaaaaaaaa', turnstileToken: 't' } });
      expect(res.status).toBe(400);
    }
    const res = await call(`/api/houses/${id}/rating`, { json: { stars: 3, deviceId: 'x', turnstileToken: 't' } });
    expect(res.status).toBe(400);
  });
});

describe('reports and moderation', () => {
  it('hides a comment after reports from three different networks', async () => {
    const id = await createHouse();
    const created = (await (await call(`/api/houses/${id}/comments`, { json: { body: 'Comentário mau', turnstileToken: 't' } })).json()) as any;
    const commentId = created.comment.id;
    const sameIp = newIp();
    const report = (ip: string) =>
      call('/api/reports', { ip, json: { type: 'comment', id: commentId, reason: 'spam', turnstileToken: 't' } });

    expect(await (await report(sameIp)).json()).toMatchObject({ counted: true });
    expect(await (await report(sameIp)).json()).toMatchObject({ counted: false });
    expect((await report(newIp())).status).toBe(200);
    expect((await getHouse(id)).comments).toHaveLength(1);
    expect((await report(newIp())).status).toBe(200);
    const after = await getHouse(id);
    expect(after.comments).toHaveLength(0);
    expect(after.house.commentCount).toBe(0);
  });

  it('hides a house and its photos once reported enough', async () => {
    const id = await createHouse({}, 1);
    const photoId = (await getHouse(id)).photos[0].id;
    for (let i = 0; i < 5; i++) {
      await call('/api/reports', { json: { type: 'house', id, reason: 'people', turnstileToken: 't' } });
    }
    expect((await call(`/api/houses/${id}`)).status).toBe(404);
    expect((await call(`/photos/${photoId}.jpg`)).status).toBe(404);
  });

  it('keeps the text people add to a report for the admin, with contacts but no links', async () => {
    const id = await createHouse();
    const auth = { 'Cf-Access-Jwt-Assertion': ADMIN_JWT };
    const link = await call('/api/reports', { json: { type: 'house', id, reason: 'other', details: 'Vejam www.loja.pt', turnstileToken: 't' } });
    expect(link.status).toBe(400);
    const tooLong = await call('/api/reports', { json: { type: 'house', id, reason: 'other', details: 'a'.repeat(301), turnstileToken: 't' } });
    expect(tooLong.status).toBe(400);

    const details = 'Sou o dono, retirem por favor. Contacto: dono@gmail.com ou 912 345 678';
    const ok = await call('/api/reports', { json: { type: 'house', id, reason: 'other', details, turnstileToken: 't' } });
    expect(ok.status).toBe(200);
    expect((await call('/api/reports', { json: { type: 'house', id, reason: 'spam', turnstileToken: 't' } })).status).toBe(200);

    const queue = (await (await call('/api/admin/queue?view=reported', { headers: auth })).json()) as any;
    const house = queue.houses.find((h: any) => h.id === id);
    expect(JSON.parse(house.report_details)).toEqual([{ reason: 'other', text: details, at: expect.any(Number) }]);
    // Leaves the shared reported queue as it found it.
    await call('/api/admin/moderate', { headers: auth, json: { type: 'house', id, action: 'delete' } });
  });

  it('lets the admin replace a photo with a rotated copy under a new id', async () => {
    const id = await createHouse({}, 2);
    const auth = { 'Cf-Access-Jwt-Assertion': ADMIN_JWT };
    const before = (await getHouse(id)).photos;
    const photoId = before[0].id;
    await call('/api/reports', { json: { type: 'photo', id: photoId, reason: 'people', turnstileToken: 't' } });

    const rotated = () => {
      const form = new FormData();
      form.set('photo', new File([bytes(THUMB)], 'photo.jpg', { type: 'image/jpeg' }));
      form.set('thumb', new File([bytes(THUMB)], 'thumb.jpg', { type: 'image/jpeg' }));
      return form;
    };
    expect((await call(`/api/admin/photos/${photoId}/rotate`, { form: rotated() })).status).toBe(403);
    const res = await call(`/api/admin/photos/${photoId}/rotate`, { headers: auth, form: rotated() });
    expect(res.status).toBe(200);
    const { id: newId } = (await res.json()) as any;
    expect(newId).not.toBe(photoId);

    const after = await getHouse(id);
    expect(after.photos.map((p: any) => p.id)).toEqual([newId, before[1].id]);
    expect(after.house.photoCount).toBe(2);
    expect((await call(`/photos/${photoId}.jpg`)).status).toBe(404);
    expect((await call(`/photos/${newId}-t.jpg`)).status).toBe(200);
    expect(await testEnv.PHOTOS.get(`h/${id}/${photoId}.jpg`)).toBeNull();

    const list = (await (await call(`/api/admin/houses/${id}/photos`, { headers: auth })).json()) as any;
    expect(list.photos[0]).toMatchObject({ id: newId, report_count: 1, reasons: 'people' });
  });

  it('rejects unknown report reasons and targets', async () => {
    expect((await call('/api/reports', { json: { type: 'house', id: 'AAAAAAAAAAAA', reason: 'spam', turnstileToken: 't' } })).status).toBe(404);
    expect((await call('/api/reports', { json: { type: 'user', id: 'AAAAAAAAAAAA', reason: 'spam', turnstileToken: 't' } })).status).toBe(400);
    const id = await createHouse();
    expect((await call('/api/reports', { json: { type: 'house', id, reason: 'boring', turnstileToken: 't' } })).status).toBe(400);
  });

  it('lets the admin restore and delete', async () => {
    const id = await createHouse({}, 1);
    const photoId = (await getHouse(id)).photos[0].id;
    const auth = { 'Cf-Access-Jwt-Assertion': ADMIN_JWT };

    expect((await call('/api/admin/queue')).status).toBe(403);

    await call('/api/admin/moderate', { headers: auth, json: { type: 'photo', id: photoId, action: 'hide' } });
    expect((await call(`/photos/${photoId}.jpg`)).status).toBe(404);
    const hidden = (await (await call('/api/admin/queue?view=hidden', { headers: auth })).json()) as any;
    expect(hidden.photos.map((p: any) => p.id)).toContain(photoId);
    expect((await call(`/api/admin/photos/${photoId}-t.jpg`, { headers: auth })).status).toBe(200);

    await call('/api/admin/moderate', { headers: auth, json: { type: 'photo', id: photoId, action: 'show' } });
    expect((await call(`/photos/${photoId}.jpg`)).status).toBe(200);

    const del = await call('/api/admin/moderate', { headers: auth, json: { type: 'house', id, action: 'delete' } });
    expect(del.status).toBe(200);
    expect((await call(`/api/houses/${id}`)).status).toBe(404);
    expect(await testEnv.PHOTOS.get(`h/${id}/${photoId}.jpg`)).toBeNull();

  });

  describe('behind Cloudflare Access', () => {
    const asAdmin = (jwt: string) => ({ headers: { 'Cf-Access-Jwt-Assertion': jwt } });

    it('lets in only the listed emails', async () => {
      expect((await call('/api/admin/queue', asAdmin(await signAccess({ email: 'ADMIN@example.com' })))).status).toBe(200);
      expect((await call('/api/admin/queue', asAdmin(await signAccess({ email: 'someone@example.com' })))).status).toBe(403);
      expect((await call('/api/admin/queue', { headers: { Authorization: 'Bearer anything' } })).status).toBe(403);
    });

    it('refuses forged, expired or foreign Access tokens', async () => {
      const now = Math.floor(Date.now() / 1000);
      for (const jwt of [
        await signAccess({}, otherKeys.privateKey),
        await signAccess({ exp: now - 3600 }),
        await signAccess({ aud: ['another-app'] }),
        await signAccess({ iss: 'https://other.cloudflareaccess.com' }),
        'not.a.jwt',
      ]) {
        expect((await call('/api/admin/queue', asAdmin(jwt))).status).toBe(403);
      }
    });

    it('stays closed when any part of the configuration is missing', async () => {
      for (const missing of ['ACCESS_TEAM_DOMAIN', 'ACCESS_AUD', 'ADMIN_EMAILS'] as const) {
        const res = await call('/api/admin/queue', { ...asAdmin(ADMIN_JWT), envOverride: { [missing]: '' } });
        expect(res.status).toBe(404);
      }
    });
  });
});
describe('sanitizeJpeg', () => {
  it('rejects truncated and non-JPEG data', () => {
    const photo = bytes(PHOTO_WITH_EXIF);
    expect(() => sanitizeJpeg(photo.subarray(0, 40), 4000)).toThrow();
    expect(() => sanitizeJpeg(photo.subarray(0, photo.length - 2), 4000)).toThrow();
    expect(() => sanitizeJpeg(bytes(PNG), 4000)).toThrow();
    expect(() => sanitizeJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 4000)).toThrow();
  });

  it('keeps the image data and drops metadata', () => {
    const photo = bytes(PHOTO_WITH_EXIF);
    const clean = sanitizeJpeg(photo, 4000);
    expect(clean.data.length).toBeLessThan(photo.length);
    expect(clean.width).toBe(64);
    expect(clean.data[0]).toBe(0xff);
    expect(clean.data[clean.data.length - 1]).toBe(0xd9);
  });
});

describe('review fixes', () => {
  it('groups IPv6 addresses by /64 network', () => {
    expect(networkOf('203.0.113.9')).toBe('203.0.113.9');
    expect(networkOf('2001:db8:aa:bb:1:2:3:4')).toBe('2001:db8:aa:bb::/64');
    expect(networkOf('2001:0db8:00aa:00bb::9')).toBe('2001:db8:aa:bb::/64');
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0::/64');
  });

  it('shares rate limits across one IPv6 /64', async () => {
    const id = await createHouse();
    for (let i = 0; i < 6; i++) {
      const res = await call(`/api/houses/${id}/comments`, { ip: `2001:db8:77:1::${i + 1}`, json: { body: `Olá ${i}`, turnstileToken: 't' } });
      expect(res.status).toBe(201);
    }
    const res = await call(`/api/houses/${id}/comments`, { ip: '2001:db8:77:1:ffff::1', json: { body: 'Mais', turnstileToken: 't' } });
    expect(res.status).toBe(429);
  });

  it('does not spend rate limits on requests that fail Turnstile', async () => {
    const id = await createHouse();
    const ip = newIp();
    turnstileOk = false;
    for (let i = 0; i < 10; i++) {
      expect((await call(`/api/houses/${id}/comments`, { ip, json: { body: `Bot ${i}`, turnstileToken: 't' } })).status).toBe(403);
    }
    turnstileOk = true;
    expect((await call(`/api/houses/${id}/comments`, { ip, json: { body: 'Pessoa real', turnstileToken: 't' } })).status).toBe(201);
  });

  it('caps ratings per network but lets a device change its own', async () => {
    const id = await createHouse();
    const ip = newIp();
    const rate = (deviceId: string, stars: number) =>
      call(`/api/houses/${id}/rating`, { ip, json: { stars, deviceId, turnstileToken: 't' } });
    for (const d of ['a', 'b', 'c']) expect((await rate(`device-${d.repeat(16)}`, 5)).status).toBe(200);
    expect((await rate(`device-${'d'.repeat(16)}`, 5)).status).toBe(409);
    const again = await rate(`device-${'a'.repeat(16)}`, 2);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ ratingCount: 3, rating: 4 });
  });

  it('never auto-hides an item a moderator approved', async () => {
    const id = await createHouse();
    const auth = { 'Cf-Access-Jwt-Assertion': ADMIN_JWT };
    const reportIt = () => call('/api/reports', { json: { type: 'house', id, reason: 'spam', turnstileToken: 't' } });
    for (let i = 0; i < 5; i++) await reportIt();
    expect((await call(`/api/houses/${id}`)).status).toBe(404);

    await call('/api/admin/moderate', { headers: auth, json: { type: 'house', id, action: 'show' } });
    expect((await call(`/api/houses/${id}`)).status).toBe(200);
    const reported = (await (await call('/api/admin/queue?view=reported', { headers: auth })).json()) as any;
    expect(reported.houses.map((h: any) => h.id)).not.toContain(id);

    for (let i = 0; i < 3; i++) await reportIt();
    expect((await call(`/api/houses/${id}`)).status).toBe(200);
    const again = (await (await call('/api/admin/queue?view=reported', { headers: auth })).json()) as any;
    expect(again.houses.map((h: any) => h.id)).toContain(id);
  });

  it('rejects prototype keys as types and views', async () => {
    const id = await createHouse();
    for (const type of ['constructor', 'toString', '__proto__']) {
      expect((await call('/api/reports', { json: { type, id, reason: 'spam', turnstileToken: 't' } })).status).toBe(400);
    }
    const auth = { 'Cf-Access-Jwt-Assertion': ADMIN_JWT };
    expect((await call('/api/admin/queue?view=constructor', { headers: auth })).status).toBe(400);
    expect((await call('/api/admin/moderate', { headers: auth, json: { type: 'constructor', id, action: 'hide' } })).status).toBe(400);
  });

  it('caps JSON bodies that arrive without a Content-Length', async () => {
    const id = await createHouse();
    const big = new TextEncoder().encode(JSON.stringify({ body: 'x'.repeat(40_000) }));
    const stream = new ReadableStream({
      start(controller) {
        for (let i = 0; i < big.length; i += 4096) controller.enqueue(big.subarray(i, i + 4096));
        controller.close();
      },
    });
    const req = new Request(`${ORIGIN}/api/houses/${id}/comments`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': newIp() },
      body: stream,
      // @ts-expect-error duplex is required for stream bodies
      duplex: 'half',
    });
    expect(req.headers.get('Content-Length')).toBeNull();
    const res = await worker.fetch(req as Request<unknown, IncomingRequestCfProperties>, testEnv);
    expect(res.status).toBe(413);
  });

  it('strips metadata hidden between progressive scans and refuses trailing data', () => {
    const progressive = bytes(PROGRESSIVE_WITH_COMMENT);
    expect(new TextDecoder('latin1').decode(progressive)).toContain('secret-between-scans');
    const clean = sanitizeJpeg(progressive, 4000);
    expect(new TextDecoder('latin1').decode(clean.data)).not.toContain('secret-between-scans');
    expect(clean.width).toBe(40);
    expect(clean.data[clean.data.length - 1]).toBe(0xd9);

    const withTrailer = new Uint8Array([...bytes(THUMB), ...new TextEncoder().encode('<html>payload</html>')]);
    expect(() => sanitizeJpeg(withTrailer, 4000)).toThrow();
  });
});

describe('seasons and admin board', () => {
  const auth = { 'Cf-Access-Jwt-Assertion': ADMIN_JWT };
  const setSeason = async (season: string) => {
    const res = await call('/api/admin/settings', { headers: auth, json: { season } });
    expect(res.status).toBe(200);
  };
  afterEach(async () => {
    await testEnv.DB.prepare(`UPDATE settings SET value = 'christmas' WHERE key = 'season'`).run();
    await testEnv.DB.prepare(`DELETE FROM settings WHERE key NOT IN ('season', 'surge_limit')`).run();
  });

  it('registers houses in the active season and lists only that season', async () => {
    const christmas = await createHouse();
    expect((await getHouse(christmas)).house).toMatchObject({ season: 'christmas', inSeason: true });

    await setSeason('halloween');
    const config = (await (await call('/api/config')).json()) as any;
    expect(config.season).toBe('halloween');
    // The client cannot pick the season.
    const halloween = await createHouse({ season: 'christmas' });
    const data = await getHouse(halloween);
    expect(data.house.season).toBe('halloween');

    const near = (h: any) => `/api/houses?bbox=${h.lng - 0.001},${h.lat - 0.001},${h.lng + 0.001},${h.lat + 0.001}`;
    const listed = (await (await call(near(data.house))).json()) as any;
    expect(listed.houses.map((h: any) => h.id)).toEqual([halloween]);
    const old = (await getHouse(christmas)).house;
    expect(old.inSeason).toBe(false);
    expect(((await (await call(near(old))).json()) as any).houses).toEqual([]);
  });

  it('refuses comments, ratings and photos on houses from another season but takes reports', async () => {
    const id = await createHouse();
    await setSeason('halloween');
    const comment = await call(`/api/houses/${id}/comments`, { json: { body: 'Muito bonita', turnstileToken: 't' } });
    expect(comment.status).toBe(409);
    expect(((await comment.json()) as any).error.code).toBe('out_of_season');
    const rate = await call(`/api/houses/${id}/rating`, {
      json: { stars: 5, deviceId: 'device-0123456789abcdef', turnstileToken: 't' },
    });
    expect(rate.status).toBe(409);
    const form = new FormData();
    form.set('consent', 'yes');
    form.set('turnstileToken', 't');
    form.set('photo0', new File([bytes(PHOTO_WITH_EXIF)], 'p.jpg', { type: 'image/jpeg' }));
    form.set('thumb0', new File([bytes(THUMB)], 't.jpg', { type: 'image/jpeg' }));
    expect((await call(`/api/houses/${id}/photos`, { form })).status).toBe(409);
    const reported = await call('/api/reports', { json: { type: 'house', id, reason: 'not_seasonal', turnstileToken: 't' } });
    expect(reported.status).toBe(200);
  });

  it('allows the same spot in each season', async () => {
    const at = { lat: '39.9001', lng: '-8.4001' };
    await createHouse(at);
    await setSeason('halloween');
    await createHouse(at);
  });

  it('uses the report threshold from the settings', async () => {
    expect((await call('/api/admin/settings', { headers: auth, json: { reportThreshold: 0 } })).status).toBe(400);
    expect((await call('/api/admin/settings', { headers: auth, json: { reportThreshold: 1 } })).status).toBe(200);
    const id = await createHouse();
    const posted = await call(`/api/houses/${id}/comments`, { json: { body: 'Comentário', turnstileToken: 't' } });
    const commentId = ((await posted.json()) as any).comment.id;
    await call('/api/reports', { json: { type: 'comment', id: commentId, reason: 'spam', turnstileToken: 't' } });
    expect((await getHouse(id)).comments).toEqual([]);
    // A whole house needs two more reports than the threshold.
    for (let i = 0; i < 2; i++) await call('/api/reports', { json: { type: 'house', id, reason: 'spam', turnstileToken: 't' } });
    expect((await call(`/api/houses/${id}`)).status).toBe(200);
    await call('/api/reports', { json: { type: 'house', id, reason: 'spam', turnstileToken: 't' } });
    expect((await call(`/api/houses/${id}`)).status).toBe(404);
  });

  it('validates settings and keeps a log', async () => {
    expect((await call('/api/admin/settings', { headers: auth, json: { season: 'easter' } })).status).toBe(400);
    expect((await call('/api/admin/settings', { headers: auth, json: { contactEmail: 'not an email' } })).status).toBe(400);
    expect((await call('/api/admin/settings', { headers: auth, json: {} })).status).toBe(400);
    const ok = await call('/api/admin/settings', { headers: auth, json: { contactEmail: 'ola@luzes.example' } });
    expect(((await ok.json()) as any).settings.contactEmail).toBe('ola@luzes.example');
    expect(((await (await call('/api/config')).json()) as any).contactEmail).toBe('ola@luzes.example');
    const log = (await (await call('/api/admin/log', { headers: auth })).json()) as any;
    expect(log.entries[0]).toMatchObject({ action: 'settings' });
    const foreign = await call('/api/admin/settings', { headers: auth, origin: 'https://evil.example', json: { season: 'halloween' } });
    expect(foreign.status).toBe(403);
  });

  it('blocks a network and can hide everything it published', async () => {
    const ip = newIp();
    const id = await createHouse();
    const commented = await call(`/api/houses/${id}/comments`, { ip, json: { body: 'Comentário de spam', turnstileToken: 't' } });
    const commentId = ((await commented.json()) as any).comment.id;
    const otherHouse = (await (await call('/api/houses', { ip, form: houseForm() })).json()) as any;

    const blocked = await call('/api/admin/block', {
      headers: auth,
      json: { type: 'comment', id: commentId, reason: 'spam test', hideAll: true },
    });
    expect(blocked.status).toBe(200);
    expect((await getHouse(id)).comments).toEqual([]);
    expect((await call(`/api/houses/${otherHouse.id}`)).status).toBe(404);

    const again = await call(`/api/houses/${id}/comments`, { ip, json: { body: 'Outra vez', turnstileToken: 't' } });
    expect(again.status).toBe(403);
    expect(((await again.json()) as any).error.code).toBe('blocked');

    const blocks = (await (await call('/api/admin/blocks', { headers: auth })).json()) as any;
    const entry = blocks.blocks.find((b: any) => b.reason === 'spam test');
    expect(entry).toMatchObject({ comments: 1, houses: 1 });
    expect((await call('/api/admin/unblock', { headers: auth, json: { hash: entry.hash } })).status).toBe(200);
    expect((await call(`/api/houses/${id}/comments`, { ip, json: { body: 'Agora sim', turnstileToken: 't' } })).status).toBe(201);
  });

  it('searches and edits houses', async () => {
    const id = await createHouse({ title: 'Casa 100% única_xyz' });
    const search = (q: string, extra = '') => call(`/api/admin/houses?q=${encodeURIComponent(q)}${extra}`, { headers: auth });
    const found = (await (await search('100% única_xyz', '&status=all')).json()) as any;
    expect(found.houses.map((h: any) => h.id)).toEqual([id]);
    expect(((await (await search('%_%')).json()) as any).houses).toEqual([]);
    expect((await call('/api/admin/houses?season=easter', { headers: auth })).status).toBe(400);

    const edit = await call(`/api/admin/houses/${id}`, {
      headers: auth,
      json: { title: 'Casa corrigida', description: '', address: 'Rua Nova 1', lat: 40.1, lng: -8.2, season: 'halloween' },
    });
    expect(edit.status).toBe(200);
    expect((await getHouse(id)).house).toMatchObject({ title: 'Casa corrigida', season: 'halloween', lat: 40.1, lng: -8.2 });
    const short = await call(`/api/admin/houses/${id}`, { headers: auth, json: { title: 'x', lat: 1, lng: 1, season: 'christmas' } });
    expect(short.status).toBe(400);
  });

  it('finds 12-letter titles, warns on duplicate edits and logs only real edits', async () => {
    const id = await createHouse({ title: 'Luzesdonatal' });
    const found = (await (await call('/api/admin/houses?q=Luzesdonatal', { headers: auth })).json()) as any;
    expect(found.houses.map((h: any) => h.id)).toEqual([id]);

    const other = (await getHouse(await createHouse())).house;
    const move = { title: 'Luzesdonatal', description: '', address: '', lat: other.lat, lng: other.lng, season: 'christmas' };
    const dup = await call(`/api/admin/houses/${id}`, { headers: auth, json: move });
    expect(dup.status).toBe(409);
    expect((await call(`/api/admin/houses/${id}`, { headers: auth, json: { ...move, confirmNotDuplicate: true } })).status).toBe(200);

    await call('/api/admin/moderate', { headers: auth, json: { type: 'house', id, action: 'delete' } });
    const before = ((await (await call('/api/admin/log', { headers: auth })).json()) as any).entries[0].id;
    expect((await call(`/api/admin/houses/${id}`, { headers: auth, json: { ...move, confirmNotDuplicate: true } })).status).toBe(404);
    expect(((await (await call('/api/admin/log', { headers: auth })).json()) as any).entries[0].id).toBe(before);
  });

  it('reports overview stats', async () => {
    await createHouse();
    const stats = (await (await call('/api/admin/stats', { headers: auth })).json()) as any;
    expect(stats.settings.season).toBe('christmas');
    expect(stats.seasons.christmas.visible).toBeGreaterThan(0);
    expect(stats.seasons.halloween).toBeDefined();
    expect(stats.totals.houses_24h).toBeGreaterThan(0);
    expect((await call('/api/admin/stats')).status).toBe(403);
  });
});

describe('abuse controls', () => {
  const auth = { 'Cf-Access-Jwt-Assertion': ADMIN_JWT };
  const settings = (json: Record<string, unknown>) => call('/api/admin/settings', { headers: auth, json });
  const comment = (houseId: string, body: string, ip?: string) =>
    call(`/api/houses/${houseId}/comments`, { ip, json: { body, turnstileToken: 't' } });
  const report = (type: string, id: string, ip: string, reason = 'spam') =>
    call('/api/reports', { ip, json: { type, id, reason, turnstileToken: 't' } });
  afterEach(async () => {
    await testEnv.DB.prepare(`DELETE FROM settings WHERE key NOT IN ('season', 'surge_limit')`).run();
    await testEnv.DB.prepare(`UPDATE settings SET value = '0' WHERE key = 'surge_limit'`).run();
  });

  it('refuses disguised contacts and ads', async () => {
    const id = await createHouse();
    for (const body of ['Segue @lojadasluzes', 'Liga 9 1 2 3 4 5 6 7 8', 'vejam lojaluzes ponto com', 'Temos promoção hoje', 'Fala no whatsapp']) {
      expect((await comment(id, body)).status).toBe(400);
    }
    expect((await comment(id, 'Lindo, 10 em 10! Vimos às 21h.')).status).toBe(201);
    for (const body of [
      'Luzes ligadas de 01/12/2026 a 06/01/2027, das 18h às 23h.',
      'Sigam a rua até ao fim, é a última casa.',
      'Está no ponto com estas luzes todas!',
      'Encomendas de bolos à parte, a casa é linda.',
    ]) {
      expect((await comment(id, body)).status).toBe(201);
    }
    for (const body of ['Liga 912-345-678', '+351 21 234 5678', 'loja ponto com', 'wa.me/351912345678', 'linktr.ee/loja']) {
      expect((await comment(id, body)).status).toBe(400);
    }
  });

  it('does not let one device freeze a house by re-rating', async () => {
    const id = await createHouse();
    const ip = newIp();
    for (let i = 0; i < 15; i++) {
      const res = await call(`/api/houses/${id}/rating`, {
        ip,
        json: { stars: (i % 5) + 1, deviceId: 'device-rerate-000001', turnstileToken: 't' },
      });
      expect(((await res.json()) as any).held).toBe(false);
    }
  });

  it('holds insults for review instead of refusing them', async () => {
    const id = await createHouse();
    const res = await comment(id, 'Que 0t4rio fez isto');
    expect(res.status).toBe(201);
    expect(((await res.json()) as any).pending).toBe(true);
    expect((await getHouse(id)).comments).toEqual([]);
    const queue = (await (await call('/api/admin/queue?view=pending', { headers: auth })).json()) as any;
    const held = queue.comments.find((c: any) => c.house_id === id);
    expect(held).toBeDefined();
    await call('/api/admin/moderate', { headers: auth, json: { type: 'comment', id: held.id, action: 'show' } });
    expect((await getHouse(id)).comments).toHaveLength(1);
  });

  it('holds new content in approval mode', async () => {
    expect((await settings({ moderation: 'review' })).status).toBe(200);
    const res = await call('/api/houses', { form: houseForm({}, 1) });
    const created = (await res.json()) as any;
    expect(created.pending).toBe(true);
    expect((await call(`/api/houses/${created.id}`)).status).toBe(404);
    const queue = (await (await call('/api/admin/queue?view=pending', { headers: auth })).json()) as any;
    expect(queue.houses.map((h: any) => h.id)).toContain(created.id);
    // The photos of a held house are held too, so the moderator sees each one before it goes public.
    const photo = queue.photos.find((p: any) => p.house_id === created.id);
    expect(photo).toBeDefined();
    await call('/api/admin/moderate', { headers: auth, json: { type: 'house', id: created.id, action: 'show' } });
    expect((await getHouse(created.id)).photos).toHaveLength(0);
    await call('/api/admin/moderate', { headers: auth, json: { type: 'photo', id: photo.id, action: 'show' } });
    expect((await getHouse(created.id)).photos).toHaveLength(1);
    expect(((await (await call('/api/admin/stats', { headers: auth })).json()) as any).totals.pending_items).toBe(0);
  });

  it('switches on surge protection and lets the admin end it', async () => {
    await createHouse();
    expect((await settings({ surgeLimit: 1 })).status).toBe(200);
    const held = (await (await call('/api/houses', { form: houseForm() })).json()) as any;
    expect(held.pending).toBe(true);
    const stats = (await (await call('/api/admin/stats', { headers: auth })).json()) as any;
    expect(stats.settings.surgeUntil).toBeGreaterThan(Date.now() / 1000);
    expect((await settings({ endSurge: true, surgeLimit: 0 })).status).toBe(200);
    const open = (await (await call('/api/houses', { form: houseForm() })).json()) as any;
    expect(open.pending).toBe(false);
  });

  it('does not let a network rate the house it registered', async () => {
    const ip = newIp();
    const created = (await (await call('/api/houses', { ip, form: houseForm() })).json()) as any;
    const res = await call(`/api/houses/${created.id}/rating`, {
      ip,
      json: { stars: 5, deviceId: 'device-own-house-0001', turnstileToken: 't' },
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as any).error.code).toBe('own_house');
  });

  it('holds a burst of ratings until the admin accepts them', async () => {
    const id = await createHouse();
    const rate = (i: number) =>
      call(`/api/houses/${id}/rating`, { json: { stars: 5, deviceId: `device-burst-${String(i).padStart(6, '0')}`, turnstileToken: 't' } });
    for (let i = 0; i < 12; i++) expect(((await (await rate(i)).json()) as any).held).toBe(false);
    const burst = (await (await rate(12)).json()) as any;
    expect(burst).toMatchObject({ held: true, ratingCount: 12 });
    const list = (await (await call('/api/admin/ratings', { headers: auth })).json()) as any;
    expect(list.houses.find((h: any) => h.id === id)).toMatchObject({ held_count: 1 });
    const accepted = await call('/api/admin/ratings', { headers: auth, json: { houseId: id, action: 'accept' } });
    expect(((await accepted.json()) as any).changed).toBe(1);
    expect((await getHouse(id)).house.ratingCount).toBe(13);
  });

  it('stops networks with rejected reports from hiding things', async () => {
    const id = await createHouse();
    const reporters = [newIp(), newIp(), newIp()];
    for (let round = 0; round < 2; round++) {
      const c = ((await (await comment(id, `Comentário ${round}`)).json()) as any).comment.id;
      for (const ip of reporters) await report('comment', c, ip);
      expect((await getHouse(id)).comments.map((x: any) => x.id)).not.toContain(c);
      await call('/api/admin/moderate', { headers: auth, json: { type: 'comment', id: c, action: 'show' } });
    }
    const third = ((await (await comment(id, 'Comentário 3')).json()) as any).comment.id;
    for (const ip of reporters) await report('comment', third, ip);
    expect((await getHouse(id)).comments.map((x: any) => x.id)).toContain(third);
    for (let i = 0; i < 3; i++) await report('comment', third, newIp());
    expect((await getHouse(id)).comments.map((x: any) => x.id)).not.toContain(third);
  });

  it('puts owner removal requests first and ranks by the lower bound of the rating', async () => {
    const id = await createHouse();
    await report('house', id, newIp(), 'other');
    const queue = (await (await call('/api/admin/queue?view=reported', { headers: auth })).json()) as any;
    expect(queue.houses[0]).toMatchObject({ id, owner_request: 1 });

    const rated = await createHouse();
    await call(`/api/houses/${rated}/rating`, { json: { stars: 5, deviceId: 'device-score-000001', turnstileToken: 't' } });
    const h = (await getHouse(rated)).house;
    const list = (await (await call(`/api/houses?bbox=${h.lng - 0.001},${h.lat - 0.001},${h.lng + 0.001},${h.lat + 0.001}`)).json()) as any;
    // One 5-star vote: the mean with one ghost vote per star is 3.33, minus 1.65 standard errors.
    expect(list.houses[0]).toMatchObject({ rating: 5, score: 2.404 });
  });

  it('refuses a Turnstile token solved on another site', async () => {
    turnstileHost = 'evil.example';
    expect((await call('/api/houses', { form: houseForm() })).status).toBe(403);
    turnstileHost = 'luzes.example';
    expect((await call('/api/houses', { form: houseForm() })).status).toBe(201);
    // Cloudflare's test secret (local development) reports a placeholder hostname.
    turnstileHost = 'example.com';
    const testSecret = { TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA' };
    expect((await call('/api/houses', { form: houseForm(), envOverride: testSecret })).status).toBe(201);
  });
});

describe('free-tier budget', () => {
  const auth = { 'Cf-Access-Jwt-Assertion': ADMIN_JWT };
  const counter = async () =>
    Number((await testEnv.DB.prepare(`SELECT value FROM usage_counters WHERE name = 'photo_bytes'`).first<{ value: number }>())?.value);
  afterEach(async () => {
    await testEnv.DB.prepare(`UPDATE usage_counters SET value = (SELECT COALESCE(SUM(bytes + thumb_bytes), 0) FROM photos WHERE status != 'deleted') WHERE name = 'photo_bytes'`).run();
    await testEnv.DB.prepare(`UPDATE photos SET created_at = created_at - 172800 WHERE creator_hash = 'budget-filler'`).run();
  });

  it('counts stored photo bytes and gives them back on delete', async () => {
    const before = await counter();
    const id = await createHouse({}, 2);
    const added = await counter();
    expect(added).toBeGreaterThan(before);
    const del = await call('/api/admin/moderate', { headers: auth, json: { type: 'house', id, action: 'delete' } });
    expect(del.status).toBe(200);
    expect(await counter()).toBe(before);
    const stats = (await (await call('/api/admin/stats', { headers: auth })).json()) as any;
    expect(stats.budget).toMatchObject({ bytes: before, bytesLimit: 9_000_000_000, photosDailyLimit: 2000 });
  });

  it('refuses photos before writing them when storage is full, but still takes houses without photos', async () => {
    await testEnv.DB.prepare(`UPDATE usage_counters SET value = 8999999999 WHERE name = 'photo_bytes'`).run();
    const put = vi.spyOn(testEnv.PHOTOS, 'put');
    const res = await call('/api/houses', { form: houseForm({}, 1) });
    expect(res.status).toBe(503);
    expect(((await res.json()) as any).error.code).toBe('photo_limit');
    expect(put).not.toHaveBeenCalled();
    expect((await call('/api/houses', { form: houseForm() })).status).toBe(201);
  });

  it('refuses photos once the daily limit is reached', async () => {
    const id = await createHouse();
    await testEnv.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
       INSERT INTO photos (id, house_id, width, height, bytes, thumb_bytes, creator_hash, created_at, status, pending)
       SELECT printf('budget%06d', i), ?1, 1, 1, 0, 0, 'budget-filler', ?2, 'deleted', 0 FROM n`,
    ).bind(id, Math.floor(Date.now() / 1000)).run();
    const form = new FormData();
    form.set('consent', 'yes');
    form.set('turnstileToken', 't');
    form.set('photo0', new File([bytes(PHOTO_WITH_EXIF)], 'p.jpg', { type: 'image/jpeg' }));
    form.set('thumb0', new File([bytes(THUMB)], 't.jpg', { type: 'image/jpeg' }));
    const res = await call(`/api/houses/${id}/photos`, { form });
    expect(res.status).toBe(503);
    expect(((await res.json()) as any).error.code).toBe('photo_limit');
  });
});

describe('videos', () => {
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  const box = (type: number[], payload: number[]) => {
    const size = 8 + payload.length;
    return [size >>> 24, (size >>> 16) & 255, (size >>> 8) & 255, size & 255, ...type, ...payload];
  };
  const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  function mp4(seconds: number, extraMoov: number[] = []): Uint8Array {
    const mvhd = box(ascii('mvhd'), [0, 0, 0, 0, ...u32(0), ...u32(0), ...u32(1000), ...u32(seconds * 1000), ...new Array(80).fill(0)]);
    const media = new Array(4000).fill(0).map((_, i) => (i * 7) & 255);
    return new Uint8Array([
      ...box(ascii('ftyp'), [...ascii('isom'), 0, 0, 2, 0]),
      ...box(ascii('moov'), [...mvhd, ...extraMoov]),
      ...box(ascii('mdat'), media),
    ]);
  }
  const webm = () => new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84, ...ascii('webm'), ...new Array(3000).fill(1)]);

  async function upload(id: string, clip: Uint8Array, type: string) {
    const form = new FormData();
    form.set('consent', 'yes');
    form.set('turnstileToken', 't');
    form.set('photo0', new File([clip], 'v', { type }));
    form.set('thumb0', new File([bytes(THUMB)], 't.jpg', { type: 'image/jpeg' }));
    return call(`/api/houses/${id}/photos`, { form });
  }

  it('stores a short clip and serves it in ranges', async () => {
    const id = await createHouse();
    const clip = mp4(5);
    expect((await upload(id, clip, 'video/mp4')).status).toBe(201);
    const video = (await getHouse(id)).photos[0];
    expect(video).toMatchObject({ kind: 'video', mime: 'video/mp4' });

    const whole = await call(`/photos/${video.id}.mp4`);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('Content-Type')).toBe('video/mp4');
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(clip);

    const part = await call(`/photos/${video.id}.mp4`, { headers: { Range: 'bytes=0-99' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('Content-Range')).toBe(`bytes 0-99/${clip.length}`);
    expect((await part.arrayBuffer()).byteLength).toBe(100);

    expect((await call(`/photos/${video.id}.jpg`)).status).toBe(404);
    const thumb = await call(`/photos/${video.id}-t.jpg`);
    expect(thumb.headers.get('Content-Type')).toBe('image/jpeg');
  });

  it('takes WebM clips from browsers without MP4 recording', async () => {
    const id = await createHouse();
    expect((await upload(id, webm(), 'video/webm')).status).toBe(201);
    expect((await getHouse(id)).photos[0]).toMatchObject({ kind: 'video', mime: 'video/webm' });
  });

  it('refuses clips longer than 5 seconds or carrying a location', async () => {
    const id = await createHouse();
    const long = await upload(id, mp4(12), 'video/mp4');
    expect(long.status).toBe(400);
    expect(((await long.json()) as any).error.message).toContain('5 segundos');
    const located = await upload(id, mp4(4, box(ascii('udta'), box([0xa9, 0x78, 0x79, 0x7a], ascii('+38.7-009.1/')))), 'video/mp4');
    expect(located.status).toBe(400);
    expect((await getHouse(id)).photos).toEqual([]);
  });

  it('refuses clips with sound and takes silent ones', async () => {
    const id = await createHouse();
    const handler = (kind: string) => box(ascii('trak'), box(ascii('hdlr'), [0, 0, 0, 0, 0, 0, 0, 0, ...ascii(kind), ...new Array(12).fill(0), 0]));
    const loud = await upload(id, mp4(4, [...handler('vide'), ...handler('soun')]), 'video/mp4');
    expect(loud.status).toBe(400);
    expect(((await loud.json()) as any).error.message).toContain('som');
    const loudWebm = new Uint8Array([...webm().subarray(0, 12), 0x86, 0x86, ...ascii('A_OPUS'), ...new Array(3000).fill(1)]);
    expect((await upload(id, loudWebm, 'video/webm')).status).toBe(400);
    expect((await getHouse(id)).photos).toEqual([]);
    expect((await upload(id, mp4(4, handler('vide')), 'video/mp4')).status).toBe(201);
  });
});

describe('home page', () => {
  it('lists the best rated houses of the season, and the newest ones', async () => {
    const plain = await createHouse();
    const loved = await createHouse();
    for (let i = 0; i < 3; i++) {
      const res = await call(`/api/houses/${loved}/rating`, { json: { stars: 5, deviceId: `device-home-${i}-0123456789`, turnstileToken: 't' } });
      expect(res.status).toBe(200);
    }
    const data = (await (await call('/api/featured')).json()) as any;
    expect(data.total).toBeGreaterThanOrEqual(2);
    expect(data.topRated.find((h: any) => h.id === loved)).toMatchObject({ rating: 5, ratingCount: 3 });
    expect(data.topRated.map((h: any) => h.id)).not.toContain(plain);
    expect(data.recent.map((h: any) => h.id)).toEqual(expect.arrayContaining([loved, plain]));
  });
});

describe('link previews', () => {
  const meta = (html: string, key: string) => new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`).exec(html)?.[1];

  it('writes the house name, rating, address and first photo into a shared house link', async () => {
    const id = await createHouse({ title: 'Casa do Zé & Ana' }, 1);
    await call(`/api/houses/${id}/rating`, { json: { stars: 4, deviceId: 'device-preview-0123456789', turnstileToken: 't' } });
    const res = await call(`/casa/${id}`, { origin: null });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html.match(/<meta property="og:title"/g)).toHaveLength(1);
    expect(meta(html, 'og:title')).toBe('Casa do Zé &amp; Ana · Casas Iluminadas');
    expect(meta(html, 'og:description')).toContain('★ 4,0 de 5 (1 avaliação)');
    expect(meta(html, 'og:description')).toContain('Rua das Flores 12');
    expect(meta(html, 'og:image')).toMatch(/^https:\/\/casasiluminadas\.com\/photos\/[A-Za-z0-9_-]+\.jpg$/);
    expect(meta(html, 'og:url')).toBe(`https://casasiluminadas.com/casa/${id}`);
    expect(html).toContain('<title>Casa do Zé &amp; Ana · Casas Iluminadas</title>');
    expect(html).toContain('id="map"');
  });

  it('sends the whole page again to a browser that has it cached', async () => {
    const first = await call('/', { origin: null });
    expect(first.headers.get('ETag')).toBeNull();
    const again = await call('/', { origin: null, headers: { 'If-None-Match': '"anything"', 'If-Modified-Since': new Date().toUTCString() } });
    expect(again.status).toBe(200);
    expect(await again.text()).toContain('id="map"');
  });

  it('falls back to the season card for the front page and unknown houses', async () => {
    for (const path of ['/', '/casa/naoexiste123']) {
      const html = await (await call(path, { origin: null })).text();
      expect(meta(html, 'og:title')).toBe('Casas Iluminadas: o mapa das casas mais iluminadas');
      expect(meta(html, 'og:image')).toBe('https://casasiluminadas.com/icons/og-christmas-2.jpg');
    }
  });
});

describe('address, lights and repeated photos', () => {
  const geo = { GEOCODER_URL: 'https://geo.test/reverse' };

  it('fills an empty address from the point on the map, best effort', async () => {
    const res = await call('/api/houses', { form: houseForm({ address: '' }), envOverride: geo });
    const id = ((await res.json()) as { id: string }).id;
    expect((await getHouse(id)).house.address).toBe('Rua João Vilarett, Fernão Ferro');

    const typed = await call('/api/houses', { form: houseForm(), envOverride: geo });
    expect((await getHouse(((await typed.json()) as { id: string }).id)).house.address).toBe('Rua das Flores 12, 2840-123 Seixal');
    expect(geocoderCalls).toBe(1);

    geocoderDown = true;
    const down = await call('/api/houses', { form: houseForm({ address: '' }), envOverride: geo });
    expect(down.status).toBe(201);
    expect((await getHouse(((await down.json()) as { id: string }).id)).house.address).toBe('');
  });

  it('searches addresses and names the chosen point', async () => {
    const found = await call('/api/places?q=Rua%20da%20Juventude%2012', { method: 'GET', envOverride: geo });
    expect(found.status).toBe(200);
    expect(((await found.json()) as any).results).toEqual([
      { label: 'Rua da Juventude 12, Fernão Ferro', lat: 38.5701, lng: -9.1102 },
      { label: 'Seixal, Setúbal, Portugal', lat: 38.6, lng: -9.2 },
    ]);

    expect((await call('/api/places?q=ab', { method: 'GET', envOverride: geo })).status).toBe(400);

    const place = await call('/api/place?lat=38.57&lng=-9.11', { method: 'GET', envOverride: geo });
    expect(((await place.json()) as any).place).toBe('Rua João Vilarett, Fernão Ferro');
    expect((await call('/api/place?lat=99&lng=-9.11', { method: 'GET', envOverride: geo })).status).toBe(400);

    geocoderDown = true;
    expect((await call('/api/places?q=Fernão Ferro', { method: 'GET', envOverride: geo })).status).toBe(503);
    expect(((await (await call('/api/place?lat=38.57&lng=-9.11', { method: 'GET', envOverride: geo })).json()) as any).place).toBe('');
  });

  it('formats places and lights', () => {
    expect(formatPlace({ road: 'Rua Teófilo Braga', town: 'Quinta do Conde' })).toBe('Rua Teófilo Braga, Quinta do Conde');
    expect(formatPlace({ village: 'Fernão Ferro' })).toBe('Fernão Ferro');
    expect(formatPlace(undefined)).toBe('');
    expect(lightsText('sunset', '23:30')).toBe('Luzes do pôr do sol às 23h30');
    expect(lightsText('17:30', '02:00')).toBe('Luzes das 17h30 às 2h');
    expect(lightsText('18:00', null)).toBe('Luzes a partir das 18h');
    expect(lightsText(null, '23:00')).toBe('Luzes até às 23h');
    expect(lightsText(null, null)).toBe('');
  });

  it('stores the lights hours and refuses odd values', async () => {
    const id = await createHouse({ lightsOn: 'sunset', lightsOff: '23:30' });
    expect((await getHouse(id)).house).toMatchObject({ lightsOn: 'sunset', lightsOff: '23:30' });
    const none = await createHouse();
    expect((await getHouse(none)).house).toMatchObject({ lightsOn: null, lightsOff: null });
    expect((await call('/api/houses', { form: houseForm({ lightsOn: '18:15' }) })).status).toBe(400);
    expect((await call('/api/houses', { form: houseForm({ lightsOff: 'sunset' }) })).status).toBe(400);
    const page = await (await call(`/casa/${id}`, { headers: { 'User-Agent': 'WhatsApp/2' } })).text();
    expect(page).toContain('Luzes do pôr do sol às 23h30');
  });

  it('keeps one copy of a photo sent twice', async () => {
    const twice = houseForm({}, 1);
    twice.set('photo1', new File([bytes(PHOTO_WITH_EXIF)], 'p1.jpg'));
    twice.set('thumb1', new File([bytes(THUMB)], 't1.jpg'));
    const created = await call('/api/houses', { form: twice });
    const id = ((await created.json()) as { id: string }).id;
    expect((await getHouse(id)).house.photoCount).toBe(1);

    const again = new FormData();
    again.set('consent', 'yes');
    again.set('turnstileToken', 'token');
    again.set('photo0', new File([bytes(PHOTO_WITH_EXIF)], 'p.jpg'));
    again.set('thumb0', new File([bytes(THUMB)], 't.jpg'));
    const res = await call(`/api/houses/${id}/photos`, { form: again });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.message).toBe('Estas fotos já estão nesta casa.');
    expect((await getHouse(id)).house.photoCount).toBe(1);
  });
});

describe('visits', () => {
  const view = (id: string, ip: string) => call(`/api/houses/${id}/view`, { method: 'POST', ip, json: {} });

  it('counts one visit per network and day and shows it', async () => {
    const id = await createHouse();
    const ip = newIp();
    expect(await (await view(id, ip)).json()).toEqual({ views: 1, counted: true });
    expect(await (await view(id, ip)).json()).toEqual({ views: 1, counted: false });
    expect(await (await view(id, newIp())).json()).toEqual({ views: 2, counted: true });
    expect((await getHouse(id)).house.views).toBe(2);
    const list = (await (await call('/api/houses')).json()) as any;
    expect(list.houses.find((h: any) => h.id === id).views).toBe(2);
    expect((await view('AAAAAAAAAAAA', newIp())).status).toBe(404);
    expect((await call(`/api/houses/${id}/view`, { method: 'POST', json: {}, origin: 'https://evil.example' })).status).toBe(403);
  });

  it('stops counting at the daily limit and cleans old days', async () => {
    const id = await createHouse();
    const day = Math.floor(Date.now() / 1000 / 86400);
    await testEnv.DB.prepare(`INSERT OR REPLACE INTO usage_counters (name, value) VALUES (?1, 5000)`).bind(`views:${day}`).run();
    expect(await (await view(id, newIp())).json()).toEqual({ views: 0, counted: false });
    await testEnv.DB.batch([
      testEnv.DB.prepare(`INSERT INTO house_views (house_id, viewer_hash, day) VALUES (?1, 'old', ?2)`).bind(id, day - 3),
      testEnv.DB.prepare(`INSERT INTO usage_counters (name, value) VALUES (?1, 5)`).bind(`views:${day - 3}`),
    ]);
    const { cleanViews } = await import('../src/views');
    await testEnv.DB.batch(cleanViews(testEnv));
    expect(await testEnv.DB.prepare(`SELECT COUNT(*) AS n FROM house_views WHERE day < ?1`).bind(day - 1).first('n')).toBe(0);
    expect(await testEnv.DB.prepare(`SELECT value FROM usage_counters WHERE name = ?1`).bind(`views:${day}`).first('value')).toBe(5000);
    expect(await testEnv.DB.prepare(`SELECT COUNT(*) AS n FROM usage_counters WHERE name = ?1`).bind(`views:${day - 3}`).first('n')).toBe(0);
  });
});

describe('photo limits', () => {
  // Same picture with one scan byte changed: a different file to the duplicate check.
  const variant = (n: number) => {
    const b = bytes(PHOTO_WITH_EXIF);
    b[b.length - 10] = n;
    return b;
  };

  it('takes more than 5 photos in one upload, up to the house limit', async () => {
    const form = houseForm();
    for (let i = 0; i < 7; i++) {
      form.set(`photo${i}`, new File([variant(i + 1)], `p${i}.jpg`));
      form.set(`thumb${i}`, new File([bytes(THUMB)], `t${i}.jpg`));
    }
    const res = await call('/api/houses', { form });
    expect(res.status).toBe(201);
    const id = ((await res.json()) as { id: string }).id;
    expect((await getHouse(id)).house.photoCount).toBe(7);

    const tooMany = houseForm();
    tooMany.set('photo40', new File([variant(50)], 'p.jpg'));
    tooMany.set('thumb40', new File([bytes(THUMB)], 't.jpg'));
    const refused = await call('/api/houses', { form: tooMany });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as any).error.message).toBe('Máximo de 40 fotos por casa.');
  });
});

describe('visitor activity log', () => {
  const auth = { 'Cf-Access-Jwt-Assertion': ADMIN_JWT };
  const activity = async (query = '') => (await (await call(`/api/admin/activity${query}`, { headers: auth })).json()) as any;

  it('records what visitors do, newest first, and filters by type and network', async () => {
    const ip = newIp();
    const id = await (async () => {
      const res = await call('/api/houses', { ip, form: houseForm({}, 1) });
      expect(res.status).toBe(201);
      return ((await res.json()) as { id: string }).id;
    })();
    const form = new FormData();
    form.set('consent', 'yes');
    form.set('turnstileToken', 'token');
    form.set('photo0', new File([bytes(PROGRESSIVE_WITH_COMMENT)], 'p.jpg'));
    form.set('thumb0', new File([bytes(THUMB)], 't.jpg'));
    expect((await call(`/api/houses/${id}/photos`, { ip, form })).status).toBe(201);
    const comment = await call(`/api/houses/${id}/comments`, { json: { author: 'Rita', body: 'Que luzes tão bonitas!', turnstileToken: 't' } });
    const commentId = ((await comment.json()) as any).comment.id;
    const device = 'device-activity00000001';
    const rate = (stars: number) => call(`/api/houses/${id}/rating`, { json: { stars, deviceId: device, turnstileToken: 't' } });
    expect((await rate(3)).status).toBe(200);
    expect((await rate(5)).status).toBe(200);
    expect((await call(`/api/houses/${id}/rating/remove`, { json: { deviceId: device } })).status).toBe(200);
    // Removing again changes nothing, so it is not logged twice.
    await call(`/api/houses/${id}/rating/remove`, { json: { deviceId: device } });
    const reportIp = newIp();
    const report = () =>
      call('/api/reports', { ip: reportIp, json: { type: 'comment', id: commentId, reason: 'spam', details: 'Repetido', turnstileToken: 't' } });
    await report();
    await report();
    // An earlier test leaves the daily visit counter at its limit.
    await testEnv.DB.prepare(`DELETE FROM usage_counters WHERE name LIKE 'views:%'`).run();
    await call(`/api/houses/${id}/view`, { method: 'POST', ip, json: {} });

    const mine = (await activity()).entries.filter((e: any) => e.house_id === id);
    expect(mine.map((e: any) => e.action)).toEqual([
      'view',
      'report',
      'rating_remove',
      'rating_change',
      'rating_new',
      'comment_new',
      'photos_new',
      'house_new',
    ]);
    const by = (action: string) => mine.find((e: any) => e.action === action);
    expect(by('house_new')).toMatchObject({ title: 'Casa do Pai Natal', season: 'christmas', detail: { photos: 1, videos: 0 }, pending: 0 });
    expect(by('photos_new').detail).toEqual({ photos: 1, videos: 0 });
    expect(by('comment_new').detail).toEqual({ author: 'Rita', text: 'Que luzes tão bonitas!' });
    expect(by('rating_change').detail).toEqual({ stars: 5, previous: 3, held: false });
    expect(by('rating_remove').detail).toEqual({ stars: 5 });
    expect(by('report').detail).toEqual({ type: 'comment', reason: 'spam', text: 'Repetido' });
    // The house, its photos and the visit came from one network, shown with the same short hash as elsewhere in the board.
    expect(by('house_new').network).toMatch(/^[0-9a-f]{8}$/);
    expect(by('view').network).toBe(by('house_new').network);

    const ratings = await activity('?type=ratings');
    expect(ratings.entries.every((e: any) => e.action.startsWith('rating_'))).toBe(true);
    const network = await activity(`?network=${by('house_new').network}`);
    expect(network.entries.map((e: any) => e.action)).toEqual(['view', 'photos_new', 'house_new']);

    expect((await call('/api/admin/activity')).status).toBe(403);
  });

  it('pages with before and drops entries older than 90 days', async () => {
    const id = await createHouse();
    const first = await activity();
    const page = await activity(`?before=${first.entries.at(-1).id}`);
    expect(page.entries.every((e: any) => e.id < first.entries.at(-1).id)).toBe(true);

    await testEnv.DB.prepare(`INSERT INTO activity_log (action, house_id, created_at) VALUES ('view', ?1, 1)`).bind(id).run();
    const { cleanActivity } = await import('../src/activity');
    await cleanActivity(testEnv).run();
    expect(await testEnv.DB.prepare(`SELECT COUNT(*) AS n FROM activity_log WHERE created_at = 1`).first('n')).toBe(0);
  });
});

describe('contest', () => {
  afterEach(async () => {
    await testEnv.DB.prepare(`DELETE FROM settings WHERE key LIKE 'contest_ranked_%'`).run();
    await testEnv.DB.prepare(`DELETE FROM contest_results`).run();
    await testEnv.DB.prepare(`UPDATE settings SET value = 'christmas' WHERE key = 'season'`).run();
  });

  const config = async () => ((await (await call('/api/config')).json()) as any).contest;
  const rate = (id: string, stars: number, deviceId: string) =>
    call(`/api/houses/${id}/rating`, { json: { stars, deviceId, turnstileToken: 't' } });

  it('closes at 23:59 Lisbon time on Christmas Eve and Halloween', () => {
    expect(closingTime('christmas', 2026)).toBe(Date.UTC(2026, 11, 24, 23, 59) / 1000);
    expect(closingTime('halloween', 2026)).toBe(Date.UTC(2026, 9, 31, 23, 59) / 1000);
  });

  it('shows nothing long before the close', async () => {
    setClock(Date.UTC(2026, 8, 1));
    expect(await config()).toBeNull();
  });

  it('counts down, freezes ratings at the close and keeps the winner it announced', async () => {
    setClock(Date.UTC(2026, 11, 20, 18));
    const open = await config();
    expect(open).toMatchObject({ season: 'christmas', year: 2026, closed: false, winner: null, closesAt: closingTime('christmas', 2026) });

    const winner = await createHouse({ title: 'A casa das renas' });
    const other = await createHouse({ title: 'A casa do lado' });
    // More ratings than any other house of the suite, spread over two hours so none is held as a burst.
    for (let i = 0; i < 20; i++) {
      if (i === 10) setClock(Date.UTC(2026, 11, 20, 20));
      const res = await rate(winner, 5, `device-winner-${String(i).padStart(8, '0')}`);
      expect(await res.json()).toMatchObject({ held: false });
    }
    expect((await rate(other, 5, 'device-other-000000001')).status).toBe(200);
    expect((await getHouse(winner)).contest).toMatchObject({ closed: false, winner: false });

    // One minute before the close a rating still counts; at 23:59 it no longer does.
    setClock(closingTime('christmas', 2026) * 1000 - 60_000);
    expect((await rate(other, 4, 'device-other-000000002')).status).toBe(200);
    setClock(closingTime('christmas', 2026) * 1000);
    const late = await rate(other, 5, 'device-other-000000003');
    expect(late.status).toBe(409);
    expect(((await late.json()) as any).error.code).toBe('contest_closed');
    const remove = await call(`/api/houses/${other}/rating/remove`, { json: { deviceId: 'device-other-000000001' } });
    expect(remove.status).toBe(409);

    const closed = await config();
    expect(closed).toMatchObject({ closed: true, year: 2026, winner: { id: winner, title: 'A casa das renas', rating: 5, ratingCount: 20 } });
    expect((await getHouse(winner)).contest).toMatchObject({ closed: true, winner: true });
    expect((await getHouse(other)).contest).toMatchObject({ closed: true, winner: false });

    // Moderation after the close does not change the announced winner.
    await testEnv.DB.prepare(`UPDATE houses SET rating_sum = 0, rating_count = 0 WHERE id = ?1`).bind(winner).run();
    setClock(Date.UTC(2027, 0, 3));
    expect((await config()).winner.id).toBe(winner);

    const page = await (await call(`/casa/${winner}`, { origin: null })).text();
    expect(page).toContain('A casa mais iluminada de 2026: A casa das renas');
    const home = await (await call('/', { origin: null })).text();
    expect(home).toContain('Já conhecemos a casa mais iluminada de 2026.');
  });

  it('publishes the whole ranking and every ranked house keeps its place, also by old links', async () => {
    setClock(Date.UTC(2026, 11, 20, 18));
    // Only this test's houses take part: earlier tests' houses are moved to last year.
    await testEnv.DB.prepare(`UPDATE houses SET season_year = 2025`).run();
    const ids: string[] = [];
    const stars = [5, 4, 3];
    for (const [n, title] of ['Primeira', 'Segunda', 'Terceira'].entries()) {
      const id = await createHouse({ title: `A ${title}` });
      ids.push(id);
      for (let i = 0; i < 6; i++) await rate(id, stars[n]!, `device-rank${n}-${String(i).padStart(10, '0')}`);
    }
    const unrated = await createHouse({ title: 'Sem votos' });
    expect(((await (await call('/api/ranking')).json()) as any).houses).toEqual([]);

    setClock(closingTime('christmas', 2026) * 1000 + 60_000);
    const ranking = (await (await call('/api/ranking')).json()) as any;
    expect(ranking.contest).toMatchObject({ closed: true, year: 2026, season: 'christmas' });
    expect(ranking.houses.map((h: any) => [h.place, h.id])).toEqual([[1, ids[0]], [2, ids[1]], [3, ids[2]]]);
    expect(ranking.houses[1]).toMatchObject({ title: 'A Segunda', rating: 4, ratingCount: 6 });
    expect((await getHouse(ids[1]!)).result).toEqual({ season: 'christmas', year: 2026, place: 2, total: 3 });
    expect((await getHouse(unrated)).result).toBeNull();
    const page = await (await call(`/casa/${ids[1]}`, { origin: null })).text();
    expect(page).toContain('2.º lugar no concurso de Natal 2026: A Segunda');
    const rankingPage = await (await call('/ranking', { origin: null })).text();
    expect(rankingPage).toContain('Ranking do concurso de Natal 2026');

    // A house the admin removes after the close leaves no gap; the others move up.
    await testEnv.DB.prepare(`UPDATE houses SET status = 'deleted' WHERE id = ?1`).bind(ids[0]).run();
    const after = (await (await call('/api/ranking')).json()) as any;
    expect(after.houses.map((h: any) => [h.place, h.id])).toEqual([[1, ids[1]], [2, ids[2]]]);
    expect((await config()).winner.id).toBe(ids[1]);

    // A year later the house is off the map but still shows where it finished.
    setClock(Date.UTC(2027, 10, 20));
    expect((await getHouse(ids[2]!)).house.inSeason).toBe(false);
    expect((await getHouse(ids[2]!)).result).toMatchObject({ year: 2026, place: 2, total: 2 });
  });

  it('lets the admin preview the closed contest without storing or closing anything', async () => {
    setClock(Date.UTC(2026, 11, 20, 18));
    await testEnv.DB.prepare(`UPDATE houses SET season_year = 2025`).run();
    const best = await createHouse({ title: 'A melhor' });
    const second = await createHouse({ title: 'A segunda' });
    for (let i = 0; i < 4; i++) await rate(best, 5, `device-prevA-${String(i).padStart(10, '0')}`);
    await rate(second, 3, 'device-prevB-0000000000');

    expect((await call('/api/admin/contest-preview')).status).toBe(403);
    const jwt = await signAccess();
    const res = await call('/api/admin/contest-preview', { headers: { 'Cf-Access-Jwt-Assertion': jwt } });
    expect(res.status).toBe(200);
    const preview = (await res.json()) as any;
    expect(preview.contest).toMatchObject({ season: 'christmas', year: 2026, closed: true, closesAt: closingTime('christmas', 2026), winner: { id: best } });
    expect(preview.houses.map((h: any) => [h.place, h.id])).toEqual([[1, best], [2, second]]);

    // Nothing frozen, and the real site still counts down and takes ratings.
    expect(await testEnv.DB.prepare(`SELECT COUNT(*) AS n FROM contest_results`).first('n')).toBe(0);
    expect(await config()).toMatchObject({ closed: false });
    expect((await rate(second, 4, 'device-prevB-0000000001')).status).toBe(200);
  });

  it('ranks by the lower bound of the rating: one 5-star vote never beats fifty 4-star ones', async () => {
    setClock(Date.UTC(2026, 11, 20, 18));
    await testEnv.DB.prepare(`UPDATE houses SET season_year = 2025`).run();
    const one = await createHouse({ title: 'Um voto de 5' });
    const many = await createHouse({ title: 'Cinquenta de 4' });
    const ten = await createHouse({ title: 'Dez de 5' });
    const few = await createHouse({ title: 'Tres de 5' });
    const now = Math.floor(Date.now() / 1000);
    const add = (id: string, stars: number, n: number) =>
      Array.from({ length: n }, (_, i) =>
        testEnv.DB.prepare(
          `INSERT INTO ratings (house_id, voter_hash, network_hash, stars, created_at, updated_at, held) VALUES (?1, ?2, ?2, ?3, ?4, ?4, 0)`,
        ).bind(id, `${id}-${i}`, stars, now),
      );
    const { refreshHouseStats } = await import('../src/stats');
    await testEnv.DB.batch([
      ...add(one, 5, 1),
      ...add(many, 4, 50),
      ...add(ten, 5, 10),
      ...add(few, 5, 3),
      ...[one, many, ten, few].map((id) => refreshHouseStats(testEnv, id)),
    ]);
    const res = await call('/api/admin/contest-preview', { headers: { 'Cf-Access-Jwt-Assertion': await signAccess() } });
    const order = ((await res.json()) as any).houses.map((h: any) => h.title);
    expect(order).toEqual(['Dez de 5', 'Cinquenta de 4', 'Tres de 5', 'Um voto de 5']);
    const featured = (await (await call('/api/featured')).json()) as any;
    expect(featured.topRated.map((h: any) => h.title)).toEqual(order);
  });

  it('announces the Halloween winner on the 31st of October', async () => {
    setClock(Date.UTC(2026, 9, 25));
    await testEnv.DB.prepare(`UPDATE settings SET value = 'halloween' WHERE key = 'season'`).run();
    const id = await createHouse({ title: 'A casa das abóboras' });
    for (let i = 0; i < 10; i++) await rate(id, 5, `device-pumpkin-${String(i).padStart(8, '0')}`);
    setClock(Date.UTC(2026, 10, 1, 0, 30));
    expect(await config()).toMatchObject({ season: 'halloween', closed: true, winner: { id } });
    const page = await (await call(`/casa/${id}`, { origin: null })).text();
    expect(page).toContain('A casa mais assustadora de 2026: A casa das abóboras');
  });
});

describe('one map per year', () => {
  const near = (h: any) => `/api/houses?bbox=${h.lng - 0.001},${h.lat - 0.001},${h.lng + 0.001},${h.lat + 0.001}`;

  it("keeps last year's houses in the database but off the map, the list, the front page and the contest", async () => {
    setClock(Date.UTC(2026, 11, 10));
    const at = { lat: '40.1234', lng: '-8.1234' };
    const old = await createHouse({ ...at, title: 'A casa de 2026' });
    const before = (await getHouse(old)).house;
    expect(before).toMatchObject({ seasonYear: 2026, inSeason: true });

    // Early January still belongs to the Christmas just gone.
    setClock(Date.UTC(2027, 0, 5));
    expect((await getHouse(old)).house.inSeason).toBe(true);

    setClock(Date.UTC(2027, 10, 20));
    expect(((await (await call(near(before))).json()) as any).houses).toEqual([]);
    const featured = (await (await call('/api/featured')).json()) as any;
    expect([...featured.topRated, ...featured.recent].map((h: any) => h.id)).not.toContain(old);
    // Still there by link, read only, and the same spot can be registered again this year.
    expect((await getHouse(old)).house).toMatchObject({ inSeason: false, seasonYear: 2026 });
    const late = await call(`/api/houses/${old}/rating`, { json: { stars: 5, deviceId: 'device-yearly-0000001', turnstileToken: 't' } });
    expect(((await late.json()) as any).error.code).toBe('out_of_season');
    const again = await createHouse({ ...at, title: 'A casa de 2027' });
    expect((await getHouse(again)).house).toMatchObject({ seasonYear: 2027, inSeason: true });
    expect(((await (await call(near(before))).json()) as any).houses.map((h: any) => h.id)).toEqual([again]);
    expect(await testEnv.DB.prepare(`SELECT status FROM houses WHERE id = ?1`).bind(old).first('status')).toBe('visible');
  });

  it('gives a house moved to the other season by the admin that season\'s year', async () => {
    setClock(Date.UTC(2026, 11, 10));
    const id = await createHouse();
    const jwt = await signAccess();
    const house = (await getHouse(id)).house;
    const res = await call(`/api/admin/houses/${id}`, {
      headers: { 'Cf-Access-Jwt-Assertion': jwt },
      json: { title: house.title, description: '', address: house.address, lat: house.lat, lng: house.lng, season: 'halloween', confirmNotDuplicate: true },
    });
    expect(res.status).toBe(200);
    expect(await testEnv.DB.prepare(`SELECT season_year FROM houses WHERE id = ?1`).bind(id).first('season_year')).toBe(2026);
  });
});

describe('running on its own', () => {
  const auth = { 'Cf-Access-Jwt-Assertion': ADMIN_JWT };
  const HOUR = 3_600_000;
  const config = async () => (await (await call('/api/config')).json()) as any;
  const sent: { to: string; subject: string; text: string }[] = [];
  const mailEnv = { EMAIL: { send: async (m: any) => void sent.push(m) } as unknown as SendEmail };
  const cron = (ms: number, extra: Partial<Env> = {}) =>
    worker.scheduled({ scheduledTime: ms } as ScheduledController, { ...testEnv, ...mailEnv, ...extra } as Env);
  const comment = (id: string, body: string) => call(`/api/houses/${id}/comments`, { json: { body, turnstileToken: 't' } });

  beforeEach(async () => {
    sent.length = 0;
    // Only what each test holds or reports counts.
    await testEnv.DB.batch([
      testEnv.DB.prepare(`DELETE FROM reports`),
      testEnv.DB.prepare(`UPDATE ratings SET held = 0`),
      ...['houses', 'photos', 'comments'].map((t) => testEnv.DB.prepare(`UPDATE ${t} SET pending = 0`)),
    ]);
  });
  afterEach(async () => {
    await testEnv.DB.prepare(`DELETE FROM settings WHERE key NOT IN ('season', 'surge_limit')`).run();
    await testEnv.DB.prepare(`UPDATE settings SET value = 'christmas' WHERE key = 'season'`).run();
    await testEnv.DB.prepare(`UPDATE settings SET value = '0' WHERE key = 'surge_limit'`).run();
    await testEnv.DB.prepare(`DELETE FROM contest_results`).run();
  });

  it('changes season by the calendar, Lisbon time, every year', async () => {
    const at = async (ms: number) => {
      setClock(ms);
      const { season, offSeason } = await config();
      return [season, offSeason];
    };
    for (const y of [2027, 2028, 2035]) {
      expect(await at(Date.UTC(y, 0, 10))).toEqual(['christmas', false]);
      expect(await at(Date.UTC(y, 5, 1))).toEqual(['christmas', true]);
      expect(await at(Date.UTC(y, 7, 15))).toEqual(['christmas', true]);
      // Midnight in Lisbon is 23:00 UTC in summer time.
      expect(await at(Date.UTC(y, 8, 30, 22, 59))).toEqual(['christmas', true]);
      expect(await at(Date.UTC(y, 8, 30, 23, 0))).toEqual(['halloween', false]);
      expect(await at(Date.UTC(y, 10, 7, 23, 59))).toEqual(['halloween', false]);
      expect(await at(Date.UTC(y, 10, 8))).toEqual(['christmas', false]);
    }
  });

  it('keeps a manual season only until the next change in the calendar', async () => {
    setClock(Date.UTC(2027, 7, 1));
    const jwt = { 'Cf-Access-Jwt-Assertion': await signAccess() };
    await call('/api/admin/settings', { headers: jwt, json: { season: 'halloween' } });
    expect(await config()).toMatchObject({ season: 'halloween', offSeason: false });
    await call('/api/admin/settings', { headers: jwt, json: { season: 'auto' } });
    expect(await config()).toMatchObject({ season: 'christmas', offSeason: true });
    setClock(Date.UTC(2027, 9, 10));
    await call('/api/admin/settings', { headers: { 'Cf-Access-Jwt-Assertion': await signAccess() }, json: { season: 'christmas' } });
    expect((await config()).season).toBe('christmas');
    setClock(Date.UTC(2028, 9, 10));
    expect((await config()).season).toBe('halloween');
  });

  it('publishes what a surge held after 24 hours, but not insults or blocked networks', async () => {
    const id = await createHouse();
    const start = Date.now();
    await call('/api/admin/settings', { headers: auth, json: { surgeLimit: 1 } });
    const held = (await (await call('/api/houses', { form: houseForm({}, 1) })).json()) as any;
    expect(held.pending).toBe(true);
    await comment(id, 'Que casa tão bonita');
    await comment(id, 'Que 0t4rio fez isto');
    const blocked = ((await (await comment(id, 'De uma rede bloqueada')).json()) as any).comment.id;
    await testEnv.DB.prepare(
      `INSERT INTO blocked_networks (network_hash, created_at) SELECT creator_hash, 0 FROM comments WHERE id = ?1`,
    ).bind(blocked).run();

    setClock(start + 23 * HOUR);
    await cron(start + 23 * HOUR);
    expect((await call(`/api/houses/${held.id}`)).status).toBe(404);
    setClock(start + 25 * HOUR);
    await cron(start + 25 * HOUR);
    expect((await getHouse(held.id)).photos).toHaveLength(1);
    const house = await getHouse(id);
    expect(house.comments.map((c: any) => c.body)).toEqual(['Que casa tão bonita']);
    expect(house.house.commentCount).toBe(1);
  });

  it('counts held ratings after 24 hours, and at the close whatever their age', async () => {
    const hold = async (id: string, ms: number) => {
      const t = Math.floor(ms / 1000);
      await testEnv.DB.batch(
        Array.from({ length: 5 }, (_, i) =>
          testEnv.DB.prepare(
            `INSERT INTO ratings (house_id, voter_hash, network_hash, stars, created_at, updated_at, held) VALUES (?1, ?2, ?2, 5, ?3, ?3, 1)`,
          ).bind(id, `${id}-${i}`, t),
        ),
      );
    };
    const now = Date.UTC(2026, 11, 20, 12);
    setClock(now);
    await testEnv.DB.prepare(`UPDATE houses SET season_year = 2025`).run();
    const early = await createHouse();
    await hold(early, now);
    setClock(now + 23 * HOUR);
    await cron(now + 23 * HOUR);
    expect((await getHouse(early)).house.ratingCount).toBe(0);
    setClock(now + 24 * HOUR);
    await cron(now + 24 * HOUR);
    expect((await getHouse(early)).house.ratingCount).toBe(5);

    const close = closingTime('christmas', 2026) * 1000;
    const late = await createHouse();
    await hold(late, close - HOUR);
    setClock(close + 1000);
    const ranking = (await (await call('/api/ranking')).json()) as any;
    expect(ranking.houses.map((h: any) => [h.id, h.ratingCount])).toEqual([[early, 5], [late, 5]]);
  });

  it('emails an owner request at once and a daily summary only when something waits', async () => {
    const day = Date.UTC(2026, 11, 1);
    setClock(day);
    const id = await createHouse({ title: 'A casa do dono' });
    await cron(day + 9 * HOUR);
    expect(sent).toEqual([]);

    const ask = () =>
      call('/api/reports', { envOverride: mailEnv, json: { type: 'house', id, reason: 'other', details: 'É a minha casa', turnstileToken: 't' } });
    expect((await ask()).status).toBe(200);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ to: 'admin@example.com', subject: 'Pedido de remoção: A casa do dono' });
    expect(sent[0]!.text).toContain('É a minha casa');
    // A second request on the same item waits for the summary.
    await ask();

    await cron(day + 8 * HOUR);
    expect(sent).toHaveLength(1);
    await cron(day + 9 * HOUR);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.text).toContain('1 item denunciado por rever');

    const jwt = { 'Cf-Access-Jwt-Assertion': await signAccess() };
    await call('/api/admin/moderate', { headers: jwt, json: { type: 'house', id, action: 'delete' } });
    await cron(day + 9 * HOUR);
    expect(sent).toHaveLength(2);
  });

  it('keeps going when a step fails, says so by email, and only then stops reporting itself healthy', async () => {
    const ms = Date.UTC(2026, 11, 2, 9);
    setClock(ms);
    await cron(ms);
    const health = async () => ((await (await call('/api/health')).json()) as any).cronOkAt;
    expect(await health()).toBe(ms / 1000);
    setClock(ms + 24 * HOUR);
    const DB = new Proxy(testEnv.DB, {
      get: (db, key) =>
        key === 'prepare'
          ? (sql: string) => {
              if (sql.includes('release_at <=')) throw new Error('D1 down');
              return db.prepare(sql);
            }
          : (db as any)[key].bind(db),
    });
    await cron(ms + 24 * HOUR, { DB });
    expect(sent.at(-1)).toMatchObject({ subject: 'A tarefa automática do site falhou' });
    expect(await health()).toBe(ms / 1000);
  });
});
