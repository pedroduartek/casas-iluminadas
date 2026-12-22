# Casas Iluminadas

A mobile-first map of decorated houses, for Christmas and for Halloween. Anyone can, without an account:

- see decorated houses on a map or in a list sorted by distance or rating;
- register a house, add photos and 5-second videos (taken with the site's own camera or picked from the gallery; gallery clips of up to 5 s are re-recorded on the phone, which drops sound and location data), comment and rate (1 to 5 stars);
- open the route in the phone's default maps app (geo: link on Android, Apple Maps on iPhone, Google Maps on a computer);
- report content that breaks the rules.

The UI is in Portuguese (pt-PT). It runs entirely on Cloudflare's free tier. The map asks for the visitor's location on load and centers on it; until then, or if refused, it shows Greater Lisbon (`DEFAULT_VIEW` in `public/js/map.js`).

## Seasons

The site is in one season at a time, `christmas` or `halloween`, chosen by the calendar (`src/calendar.ts`): Halloween from 1 October to 7 November, Christmas the rest of the year. A season picked by hand in the admin board lasts until the calendar's next change. Between the end of the Christmas winner (120 days) and October the site says "Voltamos em outubro". The season decides:

- the look (colours, map tint, star or pumpkin pins) and the texts;
- which houses the map and list show;
- the season stored on every new house (always the active one; the client cannot choose).

Houses from the other season stay stored and come back when the season switches again. Opened by a direct link, they show read-only: no new photos, ratings or comments (`409 out_of_season`), but reports still work. Visitors see a switch within a minute (`/api/config` is cached for 30 seconds).

## Running on its own

A job runs every hour (`scheduled` in `src/index.ts`):

- **Held for volume**: content held by surge protection, and ratings held by a burst, go through after 24 hours if nobody decided (`src/release.ts`). Ratings still held when the contest closes count. Insults, approval mode, reported items and blocked networks always wait for a moderator.
- **Emails** (`src/notify.ts`): an owner's removal request is emailed at once; at 09:00 UTC a summary goes out only if something waits for a decision. They go to the first address in `ADMIN_EMAILS`, which must be verified in Cloudflare Email Routing (enabled on the zone).
- **Health**: `/api/health` says when the job last finished without errors; [prod-monitor](https://github.com/pedroduartek/prod-monitor) checks it and the map every day.

Backups run weekly from a separate private repository.

## Stack

| Part | Technology |
| --- | --- |
| Hosting, API | Cloudflare Workers (static assets + `src/` worker) |
| Data | Cloudflare D1 (SQLite) |
| Photos | Cloudflare R2 |
| Bot protection | Cloudflare Turnstile |
| Map | Leaflet + OpenStreetMap tiles, self-hosted JS (no CDN) |
| Frontend | Plain HTML, CSS and ES modules. No build step. |

## Protection against abuse

- **Turnstile** on every write except visit counts and removing your own rating, verified on the server (`src/turnstile.ts`), including the hostname the token was solved on.
- **Rate limits** per network and action, two windows each (`src/ratelimit.ts`). A network is the IPv4 address or the IPv6 /64, so rotating addresses inside one IPv6 block does not help. Only requests that passed Turnstile count, so bots cannot use up a shared mobile IP's limits; address lookups and removing a rating have no Turnstile and count directly. A counter past its limit is not written again, so a flood of requests cannot use up D1's daily writes.
- **Ratings**: one per device per house, at most 3 devices per network per house (for votes and reports an IPv6 network is the whole /48), and never from the network that registered the house. After new ratings from 12 different networks on one house in an hour, more are held until a moderator accepts or discards them. Rankings use a Bayesian average (prior 3.5, weight 5), so a handful of fake 5-star ratings does not reach the top.
- **Same-origin check**: writes need an `Origin` header from the site itself.
- **Honeypot** field in every form.
- **Spam filter**: no links, emails, phone numbers (also spaced out), `@handles`, "ponto com" or ad words (Instagram, WhatsApp, promoção...) in names, titles, descriptions or comments; the same comment twice in 24 h is refused (short ones only on the same house). Insults are held for review instead of refused, so the list is not easy to probe.
- **Photos**: resized and re-encoded on the phone; the server accepts JPEG only, checks the structure and strips every metadata segment (EXIF/GPS, XMP, comments) before storing (`src/images.ts`). Served with `nosniff` and a sandbox CSP.
- **Videos**: recorded in the site's camera (`public/js/camera.js`), at most 5 seconds and without sound. A Worker cannot re-encode video, so the server (`src/video.ts`) accepts only MP4 or WebM up to 6 MB, refuses MP4 files whose header says they last more than 5 seconds, files with a sound track, and files with location or XMP metadata. The thumbnail is the first frame, as a cleaned JPEG. Clips are served with range requests, which phones need to play them.
- **Blocked networks**: a moderator can block the network behind any house, photo or comment, and optionally hide everything it published. Blocked networks cannot publish, rate or report.
- **Reports**: 3 reports (configurable) from different networks hide a photo or comment until a moderator reviews it at `/admin`; a whole house needs 2 more. Once a moderator approves an item after reports, reports no longer hide it on their own; new reports show up again in the queue. Rejecting a report about the content itself (inappropriate, people, spam) is a strike against the reporting network: with 2 strikes in 30 days its reports still reach the queue but no longer hide anything. Owner removal requests go first in the queue.
- **Held content**: in approval mode (a setting) new houses, photos and comments wait for a moderator; the photos of a held house are approved one by one. Surge protection turns approval on by itself for 6 hours when 40 or more different networks (configurable) publish in one hour.
- **No surprise bills**: hard ceilings in `src/budget.ts` keep R2 inside the free tier. New photos are refused (before anything is written) once stored photos reach 9 GB or 2,000 photos were added in 24 hours (at most ~124k R2 writes a month). On the Workers Free plan, Workers and D1 stop at their daily limits instead of charging, and photo reads go through the Worker, so they are capped by its 100k requests a day (under R2's free 10M reads a month). Stay on Workers Free and keep no public `r2.dev` URL on the bucket. The admin Overview shows usage against both ceilings. Visits stop being counted at 5,000 a day (`src/views.ts`), because each one is about 9 of the 100,000 rows D1 may write in a day.
- **Privacy**: raw IPs and device ids are never stored, only salted SHA-256 hashes. No cookies, no trackers.
- **Headers**: strict CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, `Permissions-Policy` (`public/_headers`).
- All SQL uses bound parameters; all user text is rendered with `textContent`.

## Local development

Requires Node 22.19+.

```sh
npm install
cp .dev.vars.example .dev.vars   # local secrets, never committed
npm run dev                      # http://localhost:8787
```

`.dev.vars.example` uses Cloudflare's public Turnstile test keys, which always pass.

```sh
npm run check   # typecheck + tests (run inside the Workers runtime)
```

## Deploy

1. Create the resources (once):

   ```sh
   npx wrangler login
   npx wrangler d1 create casas-iluminadas      # copy the database_id into wrangler.jsonc
   npx wrangler r2 bucket create casas-iluminadas-photos
   ```

2. Create a Turnstile widget in the Cloudflare dashboard (Turnstile > Add widget, mode **Managed**, add your domain). Put the **site key** in `wrangler.jsonc` (`TURNSTILE_SITE_KEY`).

3. Set the secrets (each command asks for the value):

   ```sh
   npx wrangler secret put TURNSTILE_SECRET_KEY   # Turnstile secret key
   npx wrangler secret put HASH_SALT              # random, 32+ chars
   npx wrangler secret put ADMIN_EMAILS           # comma-separated emails allowed into /admin
   ```

   Generate random values with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.

4. Deploy (applies D1 migrations, then the worker):

   ```sh
   npm run deploy
   ```

Writes fail closed with `503` while any of the three secrets is missing.

### Custom domain

The site runs on `https://casasiluminadas.com` (bought on Cloudflare Registrar). What is set up:

1. `routes` in `wrangler.jsonc` attach `casasiluminadas.com` and `www.casasiluminadas.com` to the worker as custom domains; `npm run deploy` creates their DNS records and certificates.
2. A Redirect Rule on the zone (Rules > Redirect Rules, "Redirect from WWW to root") sends `www` to the bare domain with a 301, keeping path and query string.
3. The Turnstile widget lists `casasiluminadas.com` (and the old workers.dev host) among its hostnames.
4. Link previews: crawlers do not run JavaScript, so the worker (`src/share.ts`) writes the title, description, image and canonical URL into `index.html` for `/` (per season) and `/casa/<id>` (house name, rating, address, first photo). Images are absolute URLs; `public/icons/og-*.jpg` are the season cards.
5. `workers_dev` stays on, so links shared before the domain still open; `public/js/host-redirect.js` sends those visitors on to the same path on the domain (workers.dev is not our zone, so no redirect rule can do it). The API answers 403 there, because the zone's rate limiting rule does not cover it.
6. Optional: set the contact email in the admin board (Settings) so the front page shows it. `CONTACT_EMAIL` in `wrangler.jsonc` is only the default until then.

The worker accepts writes from its own origin automatically. List extra origins only if a second domain must write (`ALLOWED_ORIGINS`, comma separated).

### Recommended Cloudflare settings

- Security > Security rules > Rate limiting rules: block an IP that sends more than 60 requests in 10 seconds to `/api/*`, except `/api/admin/*` (behind Access, and its photo lists load many images at once).
- Security > Bots: turn on Bot Fight Mode.
- SSL/TLS: Full (strict), Always Use HTTPS.

## Admin board

Open `/admin` and sign in with Cloudflare Access (below). Tabs:

- **Overview**: items waiting for approval, held ratings, pending reports, hidden items, blocked networks, the last 24 hours, houses per season, the season switch, a surge alert with an off button, and a log of every admin action.
- **Reports**: reported, waiting for approval, hidden and last 7 days. Actions: hide, approve or show (approves: reports no longer hide it on their own), delete (removes the photo files from R2 for good), block network, edit.
- **Houses**: search by name, address or id, filter by season and status, edit name, address, description, position and season.
- **Blocked networks**: list and unblock.
- **Ratings**: houses whose ratings were held after a burst; accept or discard them.
- **Settings**: active season, how many reports hide an item (1 to 50, default 3), contact email, publishing mode (immediate or with approval) and the surge limit.

### Cloudflare Access sign-in

In production `/admin` and `/api/admin` sit behind a Cloudflare Access application (Zero Trust Free): the moderator signs in with a one-time code sent to their email. Access adds a signed token to every request and the Worker checks it itself (`src/access.ts`: signature against the team's keys, audience, issuer, expiry), so the admin API stays closed on addresses Access does not cover, such as workers.dev. It then lets in only the emails in the `ADMIN_EMAILS` secret, so a loose Access policy cannot open admin either.

- Set `ACCESS_TEAM_DOMAIN` (e.g. `name.cloudflareaccess.com`) and `ACCESS_AUD` (the application's Audience tag) in `wrangler.jsonc` `vars`. Neither is secret.
- If `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` or `ADMIN_EMAILS` is missing, admin is off (404). That includes local development, where there is no Access in front.
- In the Access application, cover `casasiluminadas.com/admin`, `casasiluminadas.com/api/admin` and the same paths on `www`, with an Allow policy for the moderators' emails. `Sair` signs out of Access (`/cdn-cgi/access/logout`).

## Map tiles

The map uses the public OpenStreetMap tile servers, which allow moderate use with attribution under the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/). For heavy traffic, switch `TILE_URL` in `public/js/map.js` to a commercial provider and add its host to `img-src` in `public/_headers`.

## License

MIT
