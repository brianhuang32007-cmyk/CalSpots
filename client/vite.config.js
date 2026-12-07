import { fileURLToPath } from 'node:url';
import { defineConfig, searchForWorkspaceRoot } from 'vite';
import react from '@vitejs/plugin-react';

// shared/ (repo root) holds code the client and server both use, e.g. the spot taxonomy: import '@shared/taxonomy.js'.
const shared = fileURLToPath(new URL('../shared', import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@shared': shared },
  },
  server: {
    port: 5173,
    strictPort: true,
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), shared] },
    proxy: {
      '/api': { target: 'http://127.0.0.1:4000', changeOrigin: false, ws: true }, // ws: chat sockets at /api/socket
    },
  },
});
