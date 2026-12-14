/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_TERRARIUM_URL?: string;
  readonly VITE_TERRARIUM_TOKEN?: string;
  readonly VITE_WALLPAPER_MODE?: string;
  readonly VITE_SHARE_MODE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
