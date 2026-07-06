import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const sharedSourceEntry = fileURLToPath(
  new URL('../../packages/shared/src/index.ts', import.meta.url),
);

export default defineConfig({
  resolve: {
    alias: {
      '@baby/shared': sharedSourceEntry,
    },
  },
  test: {
    fileParallelism: false,
  },
});
