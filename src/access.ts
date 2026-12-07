// Cloudflare Access sits in front of /admin and /api/admin: the person signs in there first and
// Access adds a signed token (JWT) to every request. The Worker checks that token itself, so the
// admin API stays closed on any address Access does not cover, such as workers.dev.
import { HttpError } from './http';

interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
}

type KeyLoader = (teamDomain: string) => Promise<Jwk[]>;

const KEYS_TTL_MS = 60 * 60 * 1000;
const CLOCK_SKEW_SECONDS = 60;
let cached: { team: string; at: number; keys: Map<string, CryptoKey> } | null = null;

async function loadKeysFromAccess(teamDomain: string): Promise<Jwk[]> {
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access certs: ${res.status}`);
  return ((await res.json()) as { keys: Jwk[] }).keys;
}

async function signingKeys(teamDomain: string, load: KeyLoader, refresh: boolean): Promise<Map<string, CryptoKey>> {
  if (!refresh && cached && cached.team === teamDomain && Date.now() - cached.at < KEYS_TTL_MS) return cached.keys;
  const keys = new Map<string, CryptoKey>();
  for (const jwk of await load(teamDomain)) {
    if (jwk.kty !== 'RSA') continue;
    keys.set(
      jwk.kid,
      await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']),
    );
  }
  cached = { team: teamDomain, at: Date.now(), keys };
  return keys;
}

function base64UrlBytes(part: string): Uint8Array {
  const base64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function base64UrlJson<T>(part: string): T {
  return JSON.parse(new TextDecoder().decode(base64UrlBytes(part))) as T;
}

const denied = () => new HttpError(403, 'forbidden', 'Acesso negado.');

/**
 * Checks an Access token: signed by the team's current keys, issued by the team, for this
 * application (audience), and not expired. Returns the signed-in email.
 */
export async function verifyAccessJwt(
  token: string,
  teamDomain: string,
  audience: string,
  load: KeyLoader = loadKeysFromAccess,
): Promise<string> {
  const parts = token.split('.');
  if (parts.length !== 3) throw denied();
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  let header: { alg?: string; kid?: string };
  let payload: { aud?: string | string[]; iss?: string; exp?: number; nbf?: number; email?: string };
  try {
    header = base64UrlJson(headerPart);
    payload = base64UrlJson(payloadPart);
  } catch {
    throw denied();
  }
  if (header.alg !== 'RS256' || !header.kid) throw denied();

  let key = (await signingKeys(teamDomain, load, false)).get(header.kid);
  // Access rotates its keys: an unknown key id fetches the list again once.
  if (!key) key = (await signingKeys(teamDomain, load, true)).get(header.kid);
  if (!key) throw denied();

  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64UrlBytes(signaturePart),
    new TextEncoder().encode(`${headerPart}.${payloadPart}`),
  );
  if (!valid) throw denied();

  const now = Math.floor(Date.now() / 1000);
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(audience)) throw denied();
  if (payload.iss !== `https://${teamDomain}`) throw denied();
  if (typeof payload.exp !== 'number' || payload.exp < now - CLOCK_SKEW_SECONDS) throw denied();
  if (typeof payload.nbf === 'number' && payload.nbf > now + CLOCK_SKEW_SECONDS) throw denied();
  if (!payload.email) throw denied();
  return payload.email;
}

/** For tests: forget the cached keys. */
export function resetAccessKeys(): void {
  cached = null;
}
