export interface Env {
  DB: D1Database;
  PHOTOS: R2Bucket;
  ASSETS: Fetcher;
  TURNSTILE_SITE_KEY: string;
  TURNSTILE_SECRET_KEY?: string;
  HASH_SALT?: string;
  /** Comma-separated emails allowed into admin (after the Access sign-in). */
  ADMIN_EMAILS?: string;
  /** Cloudflare Access team domain, e.g. name.cloudflareaccess.com. */
  ACCESS_TEAM_DOMAIN?: string;
  /** Audience (AUD) tag of the Access application in front of /admin. */
  ACCESS_AUD?: string;
  ALLOWED_ORIGINS?: string;
  CONTACT_EMAIL?: string;
  /** Sends the admin's emails; missing in tests. */
  EMAIL?: SendEmail;
  /** Nominatim reverse endpoint for the street and locality of new houses; empty turns it off. */
  GEOCODER_URL?: string;
}
