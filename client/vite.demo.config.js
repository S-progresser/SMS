import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { demoApi } from './demo-api.js';

export default defineConfig({
  plugins: [react(), demoApi()],
  define: { 'import.meta.env.VITE_CAMPUS_DEMO': JSON.stringify('true') },
  server: { host: '127.0.0.1', port: 5174, strictPort: true }
});
