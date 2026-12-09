import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Step 1 of `npm run java:scenarios`: run the normal tests and record their inputs.
export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['tools/java-check/record-setup.ts'],
    env: { JAVA_RECORD_FILE: fileURLToPath(new URL('./recorded-inputs.jsonl', import.meta.url)) },
  },
});
