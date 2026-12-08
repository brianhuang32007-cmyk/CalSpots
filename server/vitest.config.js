import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    env: { SHOWCASE: 'off' }, // showcase mode (lib/showcase.js) is off in tests; tests/showcase.test.js turns it on
    hookTimeout: 180000, // first run downloads a MongoDB binary
    testTimeout: 20000,
  },
});
