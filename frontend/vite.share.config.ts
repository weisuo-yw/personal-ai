import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

/**
 * Public read-only viewer bundle -> dist-share/
 *  - sets VITE_SHARE_MODE=true so the app defaults to same-origin `proxy` mode and hides admin write UI
 *  - envPrefix is restricted to VITE_SHARE_* so .env.local secrets (VITE_TERRARIUM_TOKEN) are never bundled
 */
process.env.VITE_SHARE_MODE = 'true';

const OUT_DIR = 'dist-share';

export default defineConfig({
  envPrefix: 'VITE_SHARE_',
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    outDir: OUT_DIR,
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/')) return 'vendor-three';
          if (id.includes('node_modules/vue') || id.includes('node_modules/pinia') || id.includes('node_modules/lucide-vue-next')) {
            return 'vendor-ui';
          }
        },
      },
    },
  },
});
