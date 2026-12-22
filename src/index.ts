import type { Env } from './env';
import { adminActivity, cleanActivity } from './activity';
import { assertAllowedOrigin, errorResponse, HttpError, json } from './http';
import {
  adminBlock,
  adminBlocks,
  adminDecideRatings,
  adminHeldRatings,
  adminHouseComments,
  adminHousePhotos,
  adminRotatePhoto,
  adminHouses,
  adminLog,
  adminModerate,
  adminPhoto,
  adminQueue,
  adminSettings,
  adminStats,
  adminUnblock,
  adminUpdateHouse,
  adminUpdateSettings,
  requireAdmin,
} from './routes/admin';
import { contestPreview, currentContest, rankingResponse, settleContest } from './contest';
import { emailAdmin, emailPending } from './notify';
import { releaseHeld } from './release';
import { getSettings, setSetting } from './settings';
import { isSharePage, sharePage } from './share';
import { addPhotos, createHouse, featuredHouses, getHouse, listHouses, servePhoto } from './routes/houses';
import { addAdminComment, addComment, rateHouse, removeRating, report } from './routes/interactions';
import { describePlace, findPlaces } from './routes/places';
import { nowSeconds } from './util';
import { cleanViews, countView } from './views';

type Handler = (req: Request, env: Env, params: string[]) => Promise<Response>;

interface Route {
  method: 'GET' | 'POST';
  pattern: RegExp;
  handler: Handler;
  write?: boolean;
  admin?: boolean;
}

const ID = '([A-Za-z0-9]{12})';

const routes: Route[] = [
  {
    method: 'GET',
    pattern: /^\/api\/config$/,
    handler: async (_req, env) => {
      const { season, seasonUntil, contactEmail } = await getSettings(env);
      const contest = await currentContest(env, season);
      // Short cache: a season switch reaches visitors within a minute.
      return json({ turnstileSiteKey: env.TURNSTILE_SITE_KEY, contactEmail, season, contest, offSeason: !contest && !seasonUntil }, 200, {
        'Cache-Control': 'public, max-age=30',
      });
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/health$/,
    // For the daily monitor: when the hourly job last finished without errors.
    handler: async (_req, env) => {
      const row = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'cron_ok_at'`).first<{ value: string }>();
      return json({ cronOkAt: Number(row?.value ?? 0) }, 200, { 'Cache-Control': 'no-store' });
    },
  },
  { method: 'GET', pattern: /^\/api\/houses$/, handler: (req, env) => listHouses(req, env) },
  { method: 'GET', pattern: /^\/api\/featured$/, handler: (_req, env) => featuredHouses(env) },
  { method: 'GET', pattern: /^\/api\/ranking$/, handler: (_req, env) => rankingResponse(env) },
  { method: 'GET', pattern: /^\/api\/places$/, handler: (req, env) => findPlaces(req, env) },
  { method: 'GET', pattern: /^\/api\/place$/, handler: (req, env) => describePlace(req, env) },
  { method: 'POST', pattern: /^\/api\/houses$/, handler: (req, env) => createHouse(req, env), write: true },
  { method: 'GET', pattern: new RegExp(`^/api/houses/${ID}$`), handler: (_req, env, [id]) => getHouse(env, id!) },
  {
    method: 'POST',
    pattern: new RegExp(`^/api/houses/${ID}/photos$`),
    handler: (req, env, [id]) => addPhotos(req, env, id!),
    write: true,
  },
  {
    method: 'POST',
    pattern: new RegExp(`^/api/houses/${ID}/comments$`),
    handler: (req, env, [id]) => addComment(req, env, id!),
    write: true,
  },
  {
    method: 'POST',
    pattern: new RegExp(`^/api/houses/${ID}/rating$`),
    handler: (req, env, [id]) => rateHouse(req, env, id!),
    write: true,
  },
  {
    method: 'POST',
    pattern: new RegExp(`^/api/houses/${ID}/rating/remove$`),
    handler: (req, env, [id]) => removeRating(req, env, id!),
    write: true,
  },
  {
    method: 'POST',
    pattern: new RegExp(`^/api/houses/${ID}/view$`),
    handler: (req, env, [id]) => countView(req, env, id!),
    write: true,
  },
  { method: 'POST', pattern: /^\/api\/reports$/, handler: (req, env) => report(req, env), write: true },
  { method: 'GET', pattern: /^\/api\/admin\/queue$/, handler: (req, env) => adminQueue(req, env), admin: true },
  {
    method: 'GET',
    pattern: new RegExp(`^/api/admin/photos/${ID}(-t)?\\.jpg$`),
    handler: (_req, env, [id, thumb]) => adminPhoto(env, id!, thumb !== undefined),
    admin: true,
  },
  {
    method: 'POST',
    pattern: /^\/api\/admin\/moderate$/,
    handler: (req, env) => adminModerate(req, env),
    write: true,
    admin: true,
  },
  { method: 'GET', pattern: /^\/api\/admin\/stats$/, handler: (_req, env) => adminStats(env), admin: true },
  { method: 'GET', pattern: /^\/api\/admin\/contest-preview$/, handler: (_req, env) => contestPreview(env), admin: true },
  { method: 'GET', pattern: /^\/api\/admin\/houses$/, handler: (req, env) => adminHouses(req, env), admin: true },
  {
    method: 'POST',
    pattern: new RegExp(`^/api/admin/houses/${ID}$`),
    handler: (req, env, [id]) => adminUpdateHouse(req, env, id!),
    write: true,
    admin: true,
  },
  { method: 'GET', pattern: /^\/api\/admin\/blocks$/, handler: (_req, env) => adminBlocks(env), admin: true },
  { method: 'POST', pattern: /^\/api\/admin\/block$/, handler: (req, env) => adminBlock(req, env), write: true, admin: true },
  {
    method: 'POST',
    pattern: /^\/api\/admin\/unblock$/,
    handler: (req, env) => adminUnblock(req, env),
    write: true,
    admin: true,
  },
  { method: 'GET', pattern: /^\/api\/admin\/settings$/, handler: (_req, env) => adminSettings(env), admin: true },
  {
    method: 'POST',
    pattern: /^\/api\/admin\/settings$/,
    handler: (req, env) => adminUpdateSettings(req, env),
    write: true,
    admin: true,
  },
  { method: 'GET', pattern: /^\/api\/admin\/log$/, handler: (req, env) => adminLog(req, env), admin: true },
  { method: 'GET', pattern: /^\/api\/admin\/activity$/, handler: (req, env) => adminActivity(req, env), admin: true },
  { method: 'GET', pattern: /^\/api\/admin\/ratings$/, handler: (_req, env) => adminHeldRatings(env), admin: true },
  {
    method: 'GET',
    pattern: new RegExp(`^/api/admin/houses/${ID}/photos$`),
    handler: (_req, env, [id]) => adminHousePhotos(env, id!),
    admin: true,
  },
  {
    method: 'POST',
    pattern: new RegExp(`^/api/admin/photos/${ID}/rotate$`),
    handler: (req, env, [id]) => adminRotatePhoto(req, env, id!),
    write: true,
    admin: true,
  },
  {
    method: 'GET',
    pattern: new RegExp(`^/api/admin/houses/${ID}/comments$`),
    handler: (_req, env, [id]) => adminHouseComments(env, id!),
    admin: true,
  },
  {
    method: 'POST',
    pattern: new RegExp(`^/api/admin/houses/${ID}/comments$`),
    handler: (req, env, [id]) => addAdminComment(req, env, id!),
    write: true,
    admin: true,
  },
  {
    method: 'POST',
    pattern: /^\/api\/admin\/ratings$/,
    handler: (req, env) => adminDecideRatings(req, env),
    write: true,
    admin: true,
  },
];

async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;

  // The zone's rate limiting rule can't cover workers.dev; its pages send visitors to the domain.
  if (url.hostname.endsWith('.workers.dev') && path.startsWith('/api/')) {
    throw new HttpError(403, 'wrong_host', 'Abre o site em casasiluminadas.com.');
  }

  if (path.startsWith('/photos/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed', 'Método não permitido.');
    return servePhoto(req, env, path);
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && isSharePage(path)) return sharePage(req, env);

  let pathMatched = false;
  for (const route of routes) {
    const match = route.pattern.exec(path);
    if (!match) continue;
    pathMatched = true;
    if (route.method !== req.method) continue;
    if (route.write) assertAllowedOrigin(req, env.ALLOWED_ORIGINS);
    if (route.admin) await requireAdmin(req, env);
    return route.handler(req, env, match.slice(1) as string[]);
  }
  if (pathMatched) throw new HttpError(405, 'method_not_allowed', 'Método não permitido.');
  throw new HttpError(404, 'not_found', 'Não encontrado.');
}

export default {
  async fetch(req, env): Promise<Response> {
    try {
      return await handle(req, env);
    } catch (err) {
      if (err instanceof HttpError) return errorResponse(err);
      console.error('unhandled error', err);
      return errorResponse(new HttpError(500, 'internal', 'Ocorreu um erro. Tenta outra vez.'));
    }
  },

  /** Every hour. Each step runs even if another fails; a failure is emailed, at most twice a day. */
  async scheduled(controller, env): Promise<void> {
    const hour = new Date(controller.scheduledTime).getUTCHours();
    const steps: [string, () => Promise<unknown>][] = [
      ['release held content', () => releaseHeld(env)],
      ['settle contest', () => settleContest(env)],
    ];
    if (hour === 4) {
      steps.push([
        'clean old rows',
        // Old rate-limit windows are useless after two days.
        () =>
          env.DB.batch([
            env.DB.prepare(`DELETE FROM rate_limits WHERE window_start < ?1`).bind(nowSeconds() - 2 * 86400),
            ...cleanViews(env),
            cleanActivity(env),
          ]),
      ]);
    }
    if (hour === 9) steps.push(['email what is pending', () => emailPending(env)]);

    const failed: string[] = [];
    for (const [name, run] of steps) {
      try {
        await run();
      } catch (err) {
        console.error(`cron step failed: ${name}`, err);
        failed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (failed.length === 0) await setSetting(env, 'cron_ok_at', String(nowSeconds())).run();
    else if (hour === 4 || hour === 9) await emailAdmin(env, 'A tarefa automática do site falhou', failed.join('\n'));
  },
} satisfies ExportedHandler<Env>;
