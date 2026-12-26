import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

// The browser tests of the screens replace the reader with a scripted hand.
const standIn = process.env.TILE_COACH_STAND_IN
  ? [{find: './cameraParts.ts', replacement: new URL('./tests/e2e/stand-in/cameraParts.ts', import.meta.url).pathname}] : [];

export default defineConfig({
  resolve: {alias: standIn},
  // Relative paths, so the build works in any folder, such as username.github.io/tile-coach/.
  base: './',
  plugins: [react()],
  build: {chunkSizeWarningLimit: 700},
});
