import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Step 2 of `npm run java:scenarios`: write java/test/scenarios.txt.
export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  test: {
    include: ['tools/java-check/export.test.ts'],
    environment: 'node',
    testTimeout: 600000,
  },
});
