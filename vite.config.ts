import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Everything (JS, CSS, map packs in public/) is served from this origin.
// Both `vite` and `vite preview` answer HTTP Range requests, which PMTiles needs.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, host: true },
  preview: { port: 4173, host: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000, sourcemap: true },
  test: { environment: 'node', include: ['tests/unit/**/*.test.ts'] },
} as any);
