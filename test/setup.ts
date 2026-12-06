import { applyD1Migrations, env } from 'cloudflare:test';

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      PHOTOS: R2Bucket;
      TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1];
    }
  }
}

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
// The suite publishes far more per hour than a real site: surge protection is tested on its own.
await env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('surge_limit', '0', 0)`).run();
