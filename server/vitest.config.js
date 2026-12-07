import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    hookTimeout: 180000, // first run downloads a MongoDB binary
    testTimeout: 20000,
  },
});
