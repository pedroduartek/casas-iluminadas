import type { Env } from './env';
import { HttpError } from './http';

const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const ID_PATTERN = /^[A-Za-z0-9]{12}$/;

export function newId(): string {
  // Rejection sampling keeps every character uniformly distributed.
  let out = '';
  while (out.length < 12) {
    for (const b of crypto.getRandomValues(new Uint8Array(24))) {
      if (b < 248 && out.length < 12) out += ID_ALPHABET[b % 62];
    }
  }
  return out;
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

const encoder = new TextEncoder();

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function requireSalt(env: Env): string {
  const salt = env.HASH_SALT;
  if (!salt || salt.length < 16) {
    throw new HttpError(503, 'not_configured', 'O serviço está temporariamente indisponível.');
  }
  return salt;
}

/** Salted, purpose-scoped hash: raw IPs and device ids are never stored. */
export async function privateHash(env: Env, purpose: string, value: string): Promise<string> {
  return sha256Hex(`${requireSalt(env)}|${purpose}|${value}`);
}

export function clientIp(req: Request): string {
  return req.headers.get('CF-Connecting-IP') ?? '0.0.0.0';
}

/**
 * The client's network: the IPv4 address, or the /64 prefix for IPv6 (one phone or
 * home owns a whole /64, so per-address limits would be trivial to rotate around).
 */
/** Wider grouping for votes and reports: IPv6 /48 (a whole home or site allocation), IPv4 unchanged. */
export function wideNetworkOf(ip: string): string {
  const network = networkOf(ip);
  if (!network.endsWith('::/64')) return network;
  return `${network.slice(0, -5).split(':').slice(0, 3).join(':')}::/48`;
}

export function networkOf(ip: string): string {
  if (!ip.includes(':')) return ip;
  const lower = ip.toLowerCase().split('%')[0]!;
  let groups: string[];
  if (lower.includes('::')) {
    const [head = '', tail = ''] = lower.split('::');
    const h = head ? head.split(':') : [];
    const t = tail ? tail.split(':') : [];
    groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  } else {
    groups = lower.split(':');
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

export function clientNetwork(req: Request): string {
  return networkOf(clientIp(req));
}

export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}
