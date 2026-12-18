import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';
import { buildSeedSql } from './seed/build-seed';

const testSeed = buildSeedSql(
  [{ slug: 'science', name: 'Seed Science', number_block: 100, color: '#fff', icon: 'atom' }],
  [{ channel_id: 'UCabcdefghijklmnopqrstuv', number: 101, title: 'Creator', primary_genre: 'science', genres: ['science'] }],
  1_700_000_000_000,
);

export default defineConfig(async () => ({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['shared/**/*.test.ts', 'worker/**/*.test.ts', 'src/**/*.test.{ts,tsx}', 'seed/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        plugins: [cloudflareTest({
          main: './worker/index.ts',
          miniflare: {
            // The pinned pool bundles workerd 2026-08-22. Production uses the Wrangler date.
            compatibilityDate: '2026-08-22',
            compatibilityFlags: ['nodejs_compat'],
            d1Databases: ['DB', 'COLD_DB'],
            kvNamespaces: ['CACHE', 'COLD_CACHE'],
            bindings: {
              SCHEDULE_SALT: 'test-salt',
              FEATURE_MIX_CHANNELS: '1',
              ADMIN_TOKEN: 'synthetic-admin-token',
              SESSION_SECRET: 'synthetic-test-session-signing-key',
              DAILY_QUOTA_STOP: '8000',
              TEST_INSERT_ONLY_SEED: testSeed,
              TEST_MIGRATIONS: await readD1Migrations('./migrations'),
            },
          },
        })],
        test: { name: 'worker', include: ['worker/**/*.worker-test.ts'] },
      },
    ],
  },
}));
