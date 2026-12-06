export interface Env {
  DB: D1Database;
  PHOTOS: R2Bucket;
  ASSETS: Fetcher;
  TURNSTILE_SITE_KEY: string;
  TURNSTILE_SECRET_KEY?: string;
  HASH_SALT?: string;
  ADMIN_TOKEN?: string;
  ALLOWED_ORIGINS?: string;
  CONTACT_EMAIL?: string;
}
