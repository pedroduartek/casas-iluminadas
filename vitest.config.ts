import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => {
  const migrations = await readD1Migrations('./migrations');
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            TURNSTILE_SECRET_KEY: 'test-secret',
            HASH_SALT: 'test-salt-test-salt-test-salt-1234',
            ACCESS_TEAM_DOMAIN: 'luzes.cloudflareaccess.com',
            ACCESS_AUD: 'aud-tag-0123456789',
            ADMIN_EMAILS: 'admin@example.com',
            // Tests never call OpenStreetMap.
            GEOCODER_URL: '',
          },
        },
      }),
    ],
    test: {
      setupFiles: ['./test/setup.ts'],
    },
  };
});
