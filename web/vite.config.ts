import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { vibeDesign } from 'vibe-design/vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const api = `http://127.0.0.1:${process.env.API_PORT || 3000}`;

export default defineConfig({
  root: here,
  plugins: [react(), tailwindcss(), vibeDesign({ app: 'watched' })],
  resolve: { alias: { '@': path.join(here, 'src'), '@shared': path.join(here, '..', 'shared') } },
  build: { outDir: path.join(here, '..', 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 800 },
  server: { proxy: { '/api': api } },
});
