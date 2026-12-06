export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly extra: Record<string, unknown> = {},
    public readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

export const API_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...API_SECURITY_HEADERS,
      ...headers,
    },
  });
}

export function errorResponse(err: HttpError): Response {
  return json({ error: { code: err.code, message: err.message, ...err.extra } }, err.status, err.headers);
}

const MAX_JSON_BYTES = 16 * 1024;

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  const type = req.headers.get('Content-Type') ?? '';
  if (!type.toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'unsupported_media_type', 'Pedido inválido.');
  }
  const text = new TextDecoder().decode(await readBodyCapped(req, MAX_JSON_BYTES, 'Pedido demasiado grande.'));
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'invalid_json', 'Pedido inválido.');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'invalid_json', 'Pedido inválido.');
  }
  return body as Record<string, unknown>;
}

// Five short videos of up to 6 MB each, plus their thumbnails.
export const MAX_MULTIPART_BYTES = 32 * 1024 * 1024;

export async function readMultipart(req: Request): Promise<FormData> {
  const type = req.headers.get('Content-Type') ?? '';
  if (!type.toLowerCase().startsWith('multipart/form-data')) {
    throw new HttpError(415, 'unsupported_media_type', 'Pedido inválido.');
  }
  const body = await readBodyCapped(req, MAX_MULTIPART_BYTES, 'As fotos são demasiado grandes.');
  try {
    return await new Response(body, { headers: { 'Content-Type': type } }).formData();
  } catch {
    throw new HttpError(400, 'invalid_form', 'Pedido inválido.');
  }
}

/**
 * Reads the body but stops as soon as it passes `max` bytes, whether or not the client
 * declared a Content-Length (HTTP/2 and HTTP/3 clients may leave it out).
 */
export async function readBodyCapped(req: Request, max: number, message: string): Promise<Uint8Array> {
  const declared = Number(req.headers.get('Content-Length') ?? '0');
  if (declared > max) throw new HttpError(413, 'too_large', message);
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new HttpError(413, 'too_large', message);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Writes must come from a page on this site (or an explicitly allowed origin). */
export function assertAllowedOrigin(req: Request, allowedOrigins: string | undefined): void {
  const origin = req.headers.get('Origin');
  const allowed = new Set([new URL(req.url).origin]);
  for (const o of (allowedOrigins ?? '').split(',')) {
    const trimmed = o.trim();
    if (trimmed) allowed.add(trimmed);
  }
  if (!origin || !allowed.has(origin)) {
    throw new HttpError(403, 'forbidden_origin', 'Pedido não autorizado.');
  }
}
