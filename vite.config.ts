import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@core': '/src/core',
      '@pipeline': '/src/pipeline',
      '@channel': '/src/channel',
      '@ui': '/src/ui',
    },
  },
});
