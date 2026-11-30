import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    testTimeout: 20000,
    // At most 4 workers: with more, a loaded machine (Spotlight indexing the
    // temp folders) times out vitest's worker RPC and drops the last files.
    maxWorkers: 4,
    include: ['tests/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
});
