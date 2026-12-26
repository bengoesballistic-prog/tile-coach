import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

export default defineConfig({root: import.meta.dirname, base: './', publicDir: false, plugins: [react()]});
