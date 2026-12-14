// Link previews: WhatsApp, Facebook, X and the like read the page's meta tags without running
// JavaScript, so the worker writes them into index.html for the front page and each house.
import type { Env } from './env';
import { getSettings, type Season } from './settings';
import { lightsText } from './hours';
import { currentContest, houseResult } from './contest';

const SITE_URL = 'https://casasiluminadas.com';

const SEASON_TEXT: Record<Season, { brand: string; tagline: string; lead: string; image: string; alt: string; prize: string; contestName: string }> = {
  christmas: {
    prize: 'A casa mais iluminada de',
    contestName: 'concurso de Natal',
    brand: 'Casas Iluminadas',
    tagline: 'o mapa das casas mais iluminadas',
    lead: 'Descobre as casas mais iluminadas perto de ti, vê as fotos e vai lá ver as luzes ao vivo.',
    image: '/icons/og-christmas-2.jpg',
    alt: 'Casas Iluminadas: o mapa das casas mais iluminadas',
  },
  halloween: {
    prize: 'A casa mais assustadora de',
    contestName: 'concurso de Halloween',
    brand: 'Casas Iluminadas',
    tagline: 'o mapa das casas mais assustadoras',
    lead: 'Descobre as casas mais assustadoras perto de ti, vê as fotos e vai lá, se tiveres coragem.',
    image: '/icons/og-halloween-2.jpg',
    alt: 'Casas Iluminadas: o mapa das casas mais assustadoras',
  },
};

interface Preview {
  title: string;
  description: string;
  url: string;
  image: string;
  imageAlt: string;
  imageWidth?: number;
  imageHeight?: number;
  type: 'website' | 'article';
}

interface HouseRow {
  id: string;
  title: string;
  description: string | null;
  lights_on: string | null;
  lights_off: string | null;
  address: string | null;
  rating_sum: number;
  rating_count: number;
  season: Season;
}

interface PhotoRow {
  id: string;
  width: number;
  height: number;
  kind: string;
}

const HOUSE_PATH = /^\/casa\/([A-Za-z0-9_-]{6,32})$/;

/** True for the pages whose previews the worker writes. */
export function isSharePage(path: string): boolean {
  return path === '/' || path === '/ranking' || HOUSE_PATH.test(path);
}

export async function sharePage(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const { season } = await getSettings(env);
  const match = HOUSE_PATH.exec(url.pathname);
  const contest = await currentContest(env, season);
  const winnerOf = contest?.closed && contest.winner ? { id: contest.winner.id, year: contest.year } : null;
  const preview =
    (match?.[1] && (await housePreview(env, match[1]))) ||
    (url.pathname === '/ranking' && contest?.closed ? rankingPreview(season, contest.year) : null) ||
    homePreview(season, winnerOf);

  // Any path gives back index.html (single-page app); asking for / keeps it simple. No conditional
  // headers: a 304 for the static file would become an empty page once the tags are rewritten.
  const page = await env.ASSETS.fetch(new Request(new URL('/', url)));
  const remove = { element: (el: Element) => void el.remove() };
  const res = new HTMLRewriter()
    .on('title', { element: (el) => void el.setInnerContent(preview.title) })
    .on('meta[name="description"]', remove)
    .on('meta[property^="og:"]', remove)
    .on('meta[name^="twitter:"]', remove)
    .on('head', { element: (el) => void el.append(metaTags(preview), { html: true }) })
    .transform(page);

  const headers = new Headers(res.headers);
  // The page differs from the static file, so its validators would lie.
  headers.delete('ETag');
  headers.delete('Last-Modified');
  headers.set('Cache-Control', 'public, max-age=60');
  return new Response(req.method === 'HEAD' ? null : res.body, { status: 200, headers });
}

interface WinnerOf {
  id: string;
  year: number;
}

function homePreview(season: Season, winnerOf: WinnerOf | null): Preview {
  const t = SEASON_TEXT[season];
  return {
    title: `${t.brand}: ${t.tagline}`,
    description: winnerOf ? `Já conhecemos ${t.prize.charAt(0).toLowerCase()}${t.prize.slice(1)} ${winnerOf.year}. ${t.lead}` : t.lead,
    url: `${SITE_URL}/`,
    image: `${SITE_URL}${t.image}`,
    imageAlt: t.alt,
    imageWidth: 1200,
    imageHeight: 630,
    type: 'website',
  };
}

function rankingPreview(season: Season, year: number): Preview {
  const t = SEASON_TEXT[season];
  return {
    ...homePreview(season, null),
    title: `Ranking do ${t.contestName} ${year} · ${t.brand}`,
    description: `Vê em que lugar ficou cada casa no ${t.contestName} ${year}. ${t.lead}`,
    url: `${SITE_URL}/ranking`,
  };
}

async function housePreview(env: Env, id: string): Promise<Preview | null> {
  const [houses, photos] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id, title, description, address, rating_sum, rating_count, season, lights_on, lights_off
         FROM houses WHERE id = ?1 AND status = 'visible'`,
    ).bind(id),
    env.DB.prepare(
      `SELECT id, width, height, kind FROM photos WHERE house_id = ?1 AND status = 'visible'
        ORDER BY (kind = 'photo') DESC, created_at ASC, COALESCE(sort_id, id) ASC LIMIT 1`,
    ).bind(id),
  ]);
  const house = (houses?.results?.[0] ?? null) as HouseRow | null;
  if (!house) return null;
  const photo = (photos?.results?.[0] ?? null) as PhotoRow | null;
  const t = SEASON_TEXT[house.season] ?? SEASON_TEXT.christmas;

  const rating = house.rating_count
    ? `★ ${(house.rating_sum / house.rating_count).toFixed(1).replace('.', ',')} de 5 (${house.rating_count === 1 ? '1 avaliação' : `${house.rating_count} avaliações`})`
    : 'Ainda sem avaliações';
  const parts = [rating, house.address, lightsText(house.lights_on, house.lights_off), clip(house.description, 140), 'Vê as fotos e vai lá.'].filter(Boolean);

  // Its place in its year's contest stays in the preview for good, so old shares keep saying it.
  const result = await houseResult(env, house.id);
  const rt = result ? SEASON_TEXT[result.season] : t;
  const place = !result ? '' : result.place === 1 ? `${rt.prize} ${result.year}: ` : `${result.place}.º lugar no ${rt.contestName} ${result.year}: `;
  const preview: Preview = {
    title: `${place}${house.title} · ${t.brand}`,
    description: parts.join(' · '),
    url: `${SITE_URL}/casa/${house.id}`,
    image: `${SITE_URL}${t.image}`,
    imageAlt: t.alt,
    imageWidth: 1200,
    imageHeight: 630,
    type: 'article',
  };
  if (photo) {
    // Videos have a JPEG of their first frame; photos are served whole.
    preview.image = photo.kind === 'photo' ? `${SITE_URL}/photos/${photo.id}.jpg` : `${SITE_URL}/photos/${photo.id}-t.jpg`;
    preview.imageAlt = `Decoração de ${house.title}`;
    preview.imageWidth = photo.kind === 'photo' ? photo.width : undefined;
    preview.imageHeight = photo.kind === 'photo' ? photo.height : undefined;
  }
  return preview;
}

function clip(text: string | null, max: number): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function attr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function metaTags(p: Preview): string {
  const tags: [string, string, string][] = [
    ['name', 'description', p.description],
    ['property', 'og:site_name', 'Casas Iluminadas'],
    ['property', 'og:locale', 'pt_PT'],
    ['property', 'og:type', p.type],
    ['property', 'og:url', p.url],
    ['property', 'og:title', p.title],
    ['property', 'og:description', p.description],
    ['property', 'og:image', p.image],
    ['property', 'og:image:alt', p.imageAlt],
    ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'twitter:title', p.title],
    ['name', 'twitter:description', p.description],
    ['name', 'twitter:image', p.image],
  ];
  if (p.imageWidth && p.imageHeight) {
    tags.push(['property', 'og:image:width', String(p.imageWidth)], ['property', 'og:image:height', String(p.imageHeight)]);
  }
  const meta = tags.map(([k, n, v]) => `<meta ${k}="${n}" content="${attr(v)}" />`);
  return `\n    ${meta.join('\n    ')}\n    <link rel="canonical" href="${attr(p.url)}" />\n  `;
}
