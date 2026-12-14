import { assetUrl } from '@/utils/asset-url';
import { getLook } from './looks';
import { type CompiledLook, applyLook, compileLook, isEmptyLook } from './recolor';
import type { ResidentAvatarManifest, SheetActionSpec } from './types';

/**
 * Browser side of the in-place looks: reads one frame of the colour sheet + its parts sheet through two
 * small CPU canvases, recolours it (recolor.ts) and hands back the ImageData to blit.
 */

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

/** Shared, cached image loader (CORS-clean so the pixels can be read back). */
export function loadImage(url: string): Promise<HTMLImageElement | null> {
  let p = imageCache.get(url);
  if (!p) {
    p = new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
    imageCache.set(url, p);
  }
  return p;
}

function cpuCanvas(): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = false;
  return ctx;
}

function grab(ctx: CanvasRenderingContext2D, img: CanvasImageSource, sx: number, sy: number, w: number, h: number): ImageData {
  if (ctx.canvas.width < w || ctx.canvas.height < h) {
    ctx.canvas.width = Math.max(ctx.canvas.width, w);
    ctx.canvas.height = Math.max(ctx.canvas.height, h);
    ctx.imageSmoothingEnabled = false;
  }
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, sx, sy, w, h, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

/** Compiled look for a manifest (null = default clothes / manifest without parts). */
export function compileLookFor(manifest: ResidentAvatarManifest | null, residentId: string, lookId: string | null): CompiledLook | null {
  const look = getLook(residentId, lookId);
  if (!look || !manifest?.parts || !manifest.partStats) return null;
  const c = compileLook(look.parts, manifest.parts, manifest.partStats);
  return isEmptyLook(c) ? null : c;
}

export class LookPainter {
  private body = cpuCanvas();
  private partsCtx = cpuCanvas();
  private partsImages = new Map<string, HTMLImageElement | null>();
  private loading = new Set<string>();

  /** Parts sheet of a clip; starts loading it and returns null until decoded (or when the clip has none). */
  partsImage(spec: SheetActionSpec): HTMLImageElement | null {
    const url = spec.partsUrl;
    if (!url) return null;
    if (this.partsImages.has(url)) return this.partsImages.get(url) ?? null;
    if (!this.loading.has(url)) {
      this.loading.add(url);
      void loadImage(assetUrl(url)).then((img) => {
        this.loading.delete(url);
        this.partsImages.set(url, img);
        if (!img) console.warn(`[avatar] parts sheet missing: ${url}`);
      });
    }
    return null;
  }

  /** Starts loading every clip's parts sheet (once a look is worn, so clip switches do not blink). */
  preload(manifest: ResidentAvatarManifest): void {
    for (const spec of Object.values(manifest.actions)) if (spec) this.partsImage(spec);
  }

  /** true once the clip's parts sheet is decoded, or it will never be (missing / failed: drawn unchanged) */
  ready(spec: SheetActionSpec): boolean {
    return !spec.partsUrl || this.partsImages.has(spec.partsUrl);
  }

  /**
   * One recoloured frame crop. (sx, sy) = crop origin on the sheets, w x h its size; `frameIdx` picks the
   * sparkle seed. Patterns are anchored at the cell's horizontal centre on the ground line (stable per clip).
   */
  paint(
    img: CanvasImageSource,
    partsImg: CanvasImageSource,
    spec: SheetActionSpec,
    sx: number,
    sy: number,
    w: number,
    h: number,
    look: CompiledLook,
    unit: number,
    frameIdx: number,
  ): ImageData {
    const px = grab(this.body, img, sx, sy, w, h);
    const parts = grab(this.partsCtx, partsImg, sx, sy, w, h);
    const cellX = sx % spec.frameW;
    const cellY = sy % spec.frameH;
    applyLook(px.data, parts.data, w, h, look, {
      ox: spec.frameW / 2 - cellX,
      oy: spec.frameH * spec.footBottomRatio - cellY,
      unit,
      seed: frameIdx,
    });
    return px;
  }
}

// ---------- wardrobe thumbnails (idle frame 0 with the look applied) ----------

const manifestCache = new Map<string, Promise<ResidentAvatarManifest | null>>();
const thumbCache = new Map<string, Promise<string | null>>();
let thumbPainter: LookPainter | null = null;

function fetchManifest(residentId: string): Promise<ResidentAvatarManifest | null> {
  let p = manifestCache.get(residentId);
  if (!p) {
    p = fetch(assetUrl(`/assets/residents/${residentId}/manifest.json`))
      .then((r) => (r.ok ? (r.json() as Promise<ResidentAvatarManifest>) : null))
      .catch(() => null);
    manifestCache.set(residentId, p);
  }
  return p;
}

/** PNG data URL of the upper body in that look (null look id = default clothes). Cached. */
export function renderLookThumb(residentId: string, lookId: string | null, size = 64): Promise<string | null> {
  const key = `${residentId}|${lookId ?? ''}|${size}`;
  let p = thumbCache.get(key);
  if (p) return p;
  p = (async () => {
    const m = await fetchManifest(residentId);
    const spec = m?.actions.idle;
    if (!m || !spec) return null;
    const [img, partsImg] = await Promise.all([loadImage(assetUrl(spec.url)), spec.partsUrl ? loadImage(assetUrl(spec.partsUrl)) : null]);
    if (!img) return null;
    // the clothes: a square from the chin down, around the head's centre line
    const head = spec.head;
    const hw = head && head.w[0] > 0 ? head.w[0] : (m.headWidthRef ?? 90);
    const hcx = head && head.w[0] > 0 ? head.cx[0] : spec.frameW / 2;
    const htop = head && head.w[0] > 0 ? head.top[0] : (spec.cropY ?? 0);
    const cw = Math.round(hw * 1.15),
      ch = cw;
    const sx = Math.max(0, Math.round(hcx - cw / 2)),
      sy = Math.max(0, Math.min(spec.frameH - ch, Math.round(htop + hw * 0.72)));
    const look = compileLookFor(m, residentId, lookId);
    const src = document.createElement('canvas');
    src.width = cw;
    src.height = ch;
    const sctx = src.getContext('2d')!;
    if (look && partsImg) {
      thumbPainter ??= new LookPainter();
      sctx.putImageData(thumbPainter.paint(img, partsImg, spec, sx, sy, cw, ch, look, m.headWidthRef ?? 90, 0), 0, 0);
    } else {
      sctx.drawImage(img, sx, sy, cw, ch, 0, 0, cw, ch);
    }
    const out = document.createElement('canvas');
    out.width = out.height = size;
    const k = size / Math.max(cw, ch);
    const octx = out.getContext('2d')!;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(src, (size - cw * k) / 2, (size - ch * k) / 2, cw * k, ch * k);
    return out.toDataURL('image/png');
  })();
  thumbCache.set(key, p);
  return p;
}
