import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { '/api': 'http://127.0.0.1:3000' },
    // A tunnel hostname can be explicitly allowed without exposing every host.
    allowedHosts: process.env.TMA_DEV_HOST ? [process.env.TMA_DEV_HOST] : [],
  },
});
