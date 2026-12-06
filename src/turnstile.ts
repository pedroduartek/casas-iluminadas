import type { Env } from './env';
import { HttpError } from './http';
import { clientIp } from './util';

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

interface SiteverifyResult {
  success: boolean;
  action?: string;
  hostname?: string;
  'error-codes'?: string[];
}

/** Cloudflare's public test secrets: their tokens report a placeholder hostname. */
const TEST_SECRET = /^[123]x0+AA$/;

export async function verifyTurnstile(env: Env, token: unknown, req: Request, action: string): Promise<void> {
  if (!env.TURNSTILE_SECRET_KEY) {
    throw new HttpError(503, 'not_configured', 'O serviço está temporariamente indisponível.');
  }
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
    throw new HttpError(400, 'captcha_missing', 'Falta a verificação anti-robô. Tenta outra vez.');
  }
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET_KEY);
  body.append('response', token);
  body.append('remoteip', clientIp(req));

  let result: SiteverifyResult;
  try {
    const res = await fetch(SITEVERIFY, { method: 'POST', body });
    if (!res.ok) throw new Error(`siteverify ${res.status}`);
    result = (await res.json()) as SiteverifyResult;
  } catch (err) {
    console.error('turnstile verify failed', err);
    throw new HttpError(503, 'captcha_unavailable', 'Não foi possível verificar o pedido. Tenta daqui a pouco.');
  }
  // The action is only checked when Turnstile reports one (test keys report none).
  if (!result.success || (result.action && result.action !== action)) {
    throw new HttpError(403, 'captcha_failed', 'A verificação anti-robô falhou. Tenta outra vez.');
  }
  // A token solved on another site (with our public site key) is not valid here.
  if (result.hostname && !TEST_SECRET.test(env.TURNSTILE_SECRET_KEY) && !allowedHosts(req, env).has(result.hostname)) {
    throw new HttpError(403, 'captcha_failed', 'A verificação anti-robô falhou. Tenta outra vez.');
  }
}

function allowedHosts(req: Request, env: Env): Set<string> {
  const hosts = new Set([new URL(req.url).hostname]);
  for (const origin of (env.ALLOWED_ORIGINS ?? '').split(',')) {
    try {
      if (origin.trim()) hosts.add(new URL(origin.trim()).hostname);
    } catch {
      // Ignore a malformed entry; the worker's own host is always allowed.
    }
  }
  return hosts;
}
