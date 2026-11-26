import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['server/tests/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Run concurrency tests sequentially to avoid interference across test files
    pool: 'forks',
    poolOptions: {
      forks: { singleFork: false },
    },
  },
  resolve: {
    alias: {
      'shared/': new URL('./shared/', import.meta.url).pathname,
      'server/': new URL('./server/', import.meta.url).pathname,
    },
  },
});
