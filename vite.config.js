import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: { target: 'chrome140', outDir: 'dist', chunkSizeWarningLimit: 2400, rollupOptions: { input: ['index.html', 'studio.html'] } },
  server: { port: 5199 },
});
