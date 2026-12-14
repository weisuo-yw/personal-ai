import type { AccessorySlot } from '../../api/types';
import type { PartRecipe } from './recolor';

/**
 * Outfit looks painted onto the original sprites (see recolor.ts). Part names come from
 * scripts/outfit-parts/<character>.json; parts a look does not mention keep their original pixels.
 */

export type LookCharacter = 'claude' | 'gemini' | 'deepseek';

export interface LookDef {
  id: string;
  name: string;
  character: LookCharacter;
  /** swatch for the wardrobe chip */
  swatch: string;
  /** accessory slots this look covers */
  hides?: AccessorySlot[];
  parts: Record<string, PartRecipe>;
}

export const RESIDENT_CHARACTER: Record<string, LookCharacter> = {
  'claude-a': 'claude',
  'claude-b': 'claude',
  'gemini-c': 'gemini',
  'deepseek-d': 'deepseek',
};

export const LOOKS: LookDef[] = [
  // ---- Claude (a + b) ----
  {
    id: 'winter_red',
    name: '冬日红',
    character: 'claude',
    swatch: '#a8323e',
    parts: {
      skirt: { color: '#b23a44' },
      skirt_panel: { color: '#2f5d46', pattern: { type: 'plaid', color: '#d9c27a', scale: 0.11, angle: 0, width: 0.18 } },
      skirt_dark: { color: '#3a1418' },
      hair_ribbon: { color: '#8e1f2c' },
      trim_gold: { finish: 'metal' },
    },
  },
  {
    id: 'navy_stripe',
    name: '海军条纹',
    character: 'claude',
    swatch: '#24345e',
    parts: {
      skirt: { color: '#f4f2ee', pattern: { type: 'stripes', color: '#2a3a66', scale: 0.13, angle: 90, width: 0.32 } },
      skirt_panel: { color: '#2a3a66' },
      skirt_dark: { color: '#141c33' },
      blouse: { color: '#ffffff' },
      hair_ribbon: { color: '#2a3a66' },
    },
  },
  {
    id: 'sakura',
    name: '樱花粉',
    character: 'claude',
    swatch: '#f2a7bd',
    parts: {
      skirt: { color: '#f6c6d4', pattern: { type: 'dots', color: '#fff6f8', scale: 0.12, width: 0.36 } },
      skirt_panel: { color: '#e07a9a' },
      skirt_dark: { color: '#7a3550' },
      blouse: { color: '#fff1f5' },
      hair_flower: { color: '#f4a3bd' },
    },
  },
  {
    id: 'noir_gold',
    name: '黑金礼服',
    character: 'claude',
    swatch: '#26232b',
    parts: {
      skirt: { color: '#2a262f', finish: 'satin' },
      blouse: { color: '#36313d' },
      skirt_panel: { color: '#b8892e', finish: 'metal' },
      skirt_dark: { color: '#121015' },
      trim_gold: { color: '#c9a14a', finish: 'metal' },
      hair_ribbon: { color: '#c9a14a' },
    },
  },
  {
    id: 'raincoat_warm',
    name: '雨天暖黄',
    character: 'claude',
    swatch: '#d99a3b',
    parts: {
      skirt: { color: '#e2a94b', finish: 'satin' },
      skirt_panel: { color: '#b5762c' },
      skirt_dark: { color: '#6b4218' },
      blouse: { color: '#fff8e6' },
      hair_ribbon: { color: '#c97b2c' },
    },
  },
  {
    id: 'snow_coat',
    name: '初雪毛呢',
    character: 'claude',
    swatch: '#4c5f7a',
    parts: {
      skirt: { color: '#516682' },
      skirt_panel: { color: '#e8eff7' },
      skirt_dark: { color: '#273447' },
      blouse: { color: '#f8fafc' },
      hair_ribbon: { color: '#a8323e' },
    },
  },
  {
    id: 'breeze_light',
    name: '晴日微风',
    character: 'claude',
    swatch: '#8ec5d6',
    parts: {
      skirt: { color: '#9cd0df' },
      skirt_panel: { color: '#f5fafc' },
      skirt_dark: { color: '#4c7b8c' },
      blouse: { color: '#ffffff' },
      hair_ribbon: { color: '#62a4ba' },
    },
  },
  // ---- Gemini ----
  {
    id: 'strawberry_milk',
    name: '草莓牛奶',
    character: 'gemini',
    swatch: '#e86a88',
    parts: {
      top_white: { color: '#ffe6ed' },
      top_navy: { color: '#d9506f' },
      frill: { color: '#ffd0dc', pattern: { type: 'dots', color: '#ffffff', scale: 0.12, width: 0.36 } },
      socks: { color: '#fff3f6' },
      shoes: { color: '#d9506f' },
      star_clip: { color: '#ff9bb5' },
    },
  },
  {
    id: 'starry_night',
    name: '星夜',
    character: 'gemini',
    swatch: '#15132a',
    parts: {
      top_navy: { color: '#17152e', pattern: { type: 'stars', color: '#f3e7a6', scale: 0.16 } },
      top_white: { color: '#cdd2ff' },
      frill: { color: '#2b2a52', finish: 'sparkle' },
      socks: { color: '#2b2a52' },
      shoes: { color: '#17152e' },
      star_clip: { color: '#e8c766', finish: 'metal' },
    },
  },
  {
    id: 'mint',
    name: '薄荷',
    character: 'gemini',
    swatch: '#3aa58b',
    parts: {
      top_white: { color: '#ecfff7' },
      top_navy: { color: '#2f8f7a' },
      frill: { color: '#bfeedd' },
      shoes: { color: '#2f8f7a' },
      star_clip: { color: '#9fe3cf' },
    },
  },
  {
    id: 'raincoat_honey',
    name: '雨天暖黄',
    character: 'gemini',
    swatch: '#e0a53e',
    parts: {
      top_white: { color: '#fff8e1' },
      top_navy: { color: '#d8962e', finish: 'satin' },
      frill: { color: '#f5d284' },
      socks: { color: '#fffdf5' },
      shoes: { color: '#b8741e' },
      star_clip: { color: '#facc15' },
    },
  },
  {
    id: 'snow_berry',
    name: '初雪毛呢',
    character: 'gemini',
    swatch: '#5a7399',
    parts: {
      top_white: { color: '#f1f5f9' },
      top_navy: { color: '#476187' },
      frill: { color: '#dbeafe' },
      socks: { color: '#e2e8f0' },
      shoes: { color: '#334155' },
      star_clip: { color: '#93c5fd' },
    },
  },
  {
    id: 'breeze_sky',
    name: '晴日微风',
    character: 'gemini',
    swatch: '#7ec8e3',
    parts: {
      top_white: { color: '#ffffff' },
      top_navy: { color: '#58b0cf' },
      frill: { color: '#d5f3fc' },
      shoes: { color: '#4699b8' },
      star_clip: { color: '#fde047' },
    },
  },
  // ---- DeepSeek ----
  {
    id: 'casual',
    name: '便装',
    character: 'deepseek',
    swatch: '#2c3a66',
    parts: {
      apron: { as: 'dress', flatten: 0.85 },
      apron_print: { as: 'dress', flatten: 0.9 },
      collar: { color: '#dfe6f5' },
    },
  },
  {
    id: 'wine_maid',
    name: '酒红女仆',
    character: 'deepseek',
    swatch: '#6b2238',
    parts: {
      dress: { color: '#6e2339' },
      hair_bow: { color: '#a0304a' },
      apron_print: { color: '#c0475f' },
      lace_hem: { color: '#f3e6e8' },
    },
  },
  {
    id: 'plaid_academy',
    name: '格子学院',
    character: 'deepseek',
    swatch: '#9b3040',
    parts: {
      dress: { color: '#2c3d6b', pattern: { type: 'plaid', color: '#9b3040', scale: 0.12, angle: 0, width: 0.16 } },
      apron: { as: 'dress', flatten: 0.85 },
      apron_print: { as: 'dress', flatten: 0.9 },
      collar: { color: '#ffffff' },
      hair_bow: { color: '#9b3040' },
    },
  },
  {
    id: 'raincoat_amber',
    name: '雨天暖黄',
    character: 'deepseek',
    swatch: '#d99a3b',
    parts: {
      dress: { color: '#d99938', finish: 'satin' },
      apron: { as: 'dress', flatten: 0.8 },
      apron_print: { color: '#f3d48c' },
      collar: { color: '#fff8e6' },
      hair_bow: { color: '#b4691e' },
    },
  },
  {
    id: 'snow_navy',
    name: '初雪毛呢',
    character: 'deepseek',
    swatch: '#465d7a',
    parts: {
      dress: { color: '#3b516e' },
      apron: { color: '#eef4fa' },
      apron_print: { color: '#cbd5e1' },
      collar: { color: '#ffffff' },
      hair_bow: { color: '#9f2a3d' },
    },
  },
  {
    id: 'breeze_mint',
    name: '晴日微风',
    character: 'deepseek',
    swatch: '#7ac7c4',
    parts: {
      dress: { color: '#63b5b2' },
      apron: { color: '#f7fffe' },
      apron_print: { color: '#b2e6e3' },
      collar: { color: '#ffffff' },
      hair_bow: { color: '#439693' },
    },
  },
];

export function looksFor(residentId: string): LookDef[] {
  const c = RESIDENT_CHARACTER[residentId];
  return c ? LOOKS.filter((l) => l.character === c) : [];
}

export function getLook(residentId: string, lookId: string | null | undefined): LookDef | null {
  if (!lookId) return null;
  return looksFor(residentId).find((l) => l.id === lookId) ?? null;
}
