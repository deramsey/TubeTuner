import { defineConfig } from 'vitest/config';

// Pure/unit tests (shared, worker/schedule, src hooks). Codex adds a Workers-pool project for Worker integration tests.
export default defineConfig({
  test: { include: ['shared/**/*.test.ts', 'worker/**/*.test.ts', 'src/**/*.test.{ts,tsx}', 'seed/**/*.test.ts'], environment: 'node' },
});
