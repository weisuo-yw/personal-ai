import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';

/**
 * Wallpaper Engine bundle -> dist-wallpaper/
 *  - base "./": WE opens index.html from file://, every asset path must be relative
 *  - classic deferred IIFE script: Chromium blocks <script type="module"> on file:// (origin "null")
 *  - zero network dependencies: draco decoder, apartment.glb and resident sheets ship from public/
 *  - only VITE_WALLPAPER_* env vars reach the bundle: the dev token in .env.local must never be baked
 *    into a distributable wallpaper (the token comes from the WE `access_token` property instead)
 */
process.env.VITE_WALLPAPER_MODE = 'true';

const OUT_DIR = 'dist-wallpaper';
const PREVIEW_CANDIDATES = [
  'blender/previews/town_overview_v4.png',
  'blender/previews/town_overview_v3.png',
  'blender/previews/overview_modeled_v3.png',
];

function wallpaperPackaging(): Plugin {
  return {
    name: 'terrarium-wallpaper-packaging',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return html
          .replace(/<script type="module" crossorigin src=/g, '<script defer src=')
          .replace(/<script type="module" src=/g, '<script defer src=')
          .replace(/<link rel="stylesheet" crossorigin href=/g, '<link rel="stylesheet" href=')
          .replace(/<link rel="modulepreload"[^>]*>/g, '');
      },
    },
    closeBundle() {
      const out = path.resolve(OUT_DIR);
      fs.copyFileSync(path.resolve('wallpaper/project.json'), path.join(out, 'project.json'));
      const preview = PREVIEW_CANDIDATES.find((p) => fs.existsSync(p));
      if (preview) fs.copyFileSync(preview, path.join(out, 'preview.png'));
    },
  };
}

export default defineConfig({
  base: './',
  envPrefix: 'VITE_WALLPAPER_',
  plugins: [vue(), wallpaperPackaging()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    outDir: OUT_DIR,
    emptyOutDir: true,
    modulePreload: false,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1400,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: 'assets/terrarium-wallpaper.js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
