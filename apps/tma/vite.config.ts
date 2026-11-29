import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig(({ mode }) => ({
  envDir: resolve(__dirname, '../..'),
  plugins: [react()],
  server: {
    proxy: { '/api': 'http://127.0.0.1:3000' },
    // A tunnel hostname can be explicitly allowed without exposing every host.
    allowedHosts: loadEnv(mode, resolve(__dirname, '../..'), 'TMA_DEV_HOST')
      .TMA_DEV_HOST
      ? [
          loadEnv(mode, resolve(__dirname, '../..'), 'TMA_DEV_HOST')
            .TMA_DEV_HOST,
        ]
      : [],
  },
}));
