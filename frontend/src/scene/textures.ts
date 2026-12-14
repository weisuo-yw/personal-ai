import * as THREE from 'three';

const cache = new Map<string, THREE.Texture>();

function makeCanvasTexture(
  key: string,
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  options?: { repeatX?: number; repeatY?: number; srgb?: boolean },
): THREE.Texture {
  const cached = cache.get(key);
  if (cached) return cached;

  if (typeof document === 'undefined') {
    return new THREE.Texture();
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, width, height);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = options?.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (options?.repeatX || options?.repeatY) {
    tex.repeat.set(options.repeatX || 1, options.repeatY || 1);
  }
  tex.anisotropy = 4;
  cache.set(key, tex);
  return tex;
}

export function getOakPlankTexture(repeatX = 4, repeatY = 3): THREE.Texture {
  return makeCanvasTexture(
    `oak_${repeatX}_${repeatY}`,
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#d4b896';
      ctx.fillRect(0, 0, w, h);
      const planks = 4;
      const ph = h / planks;
      const tones = ['#d5b996', '#cfb18c', '#dac09e', '#cca983'];
      for (let i = 0; i < planks; i++) {
        ctx.fillStyle = tones[i % tones.length];
        ctx.fillRect(0, i * ph, w, ph);
        // Wood grain streaks
        ctx.fillStyle = 'rgba(130, 92, 54, 0.08)';
        for (let g = 0; g < 14; g++) {
          const gy = i * ph + ((g * 17 + i * 7) % ph);
          ctx.fillRect(0, gy, w, 1.5);
        }
        // Plank horizontal seam
        ctx.fillStyle = 'rgba(92, 62, 34, 0.22)';
        ctx.fillRect(0, i * ph, w, 1.5);
        // Staggered vertical joint
        const jx = ((i * 97 + 40) % (w - 32)) + 16;
        ctx.fillRect(jx, i * ph, 1.5, ph);
      }
    },
    { repeatX, repeatY },
  );
}

export function getBirchFloorTexture(tintHex: string): THREE.Texture {
  return makeCanvasTexture(
    `birch_${tintHex}`,
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = tintHex;
      ctx.fillRect(0, 0, w, h);
      const planks = 4;
      const ph = h / planks;
      for (let i = 0; i < planks; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.03)';
        ctx.fillRect(0, i * ph, w, ph);
        ctx.fillStyle = 'rgba(90, 75, 60, 0.14)';
        ctx.fillRect(0, i * ph, w, 1.5);
        const jx = ((i * 83 + 50) % (w - 24)) + 12;
        ctx.fillRect(jx, i * ph, 1.5, ph);
      }
    },
    { repeatX: 2, repeatY: 2 },
  );
}

export function getKitchenTileTexture(): THREE.Texture {
  return makeCanvasTexture(
    'kitchen_tile',
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#ebe6dc';
      ctx.fillRect(0, 0, w, h);
      const cells = 4;
      const s = w / cells;
      for (let y = 0; y < cells; y++) {
        for (let x = 0; x < cells; x++) {
          ctx.fillStyle = (x + y) % 2 === 0 ? '#efeae0' : '#e4ded3';
          ctx.fillRect(x * s + 2, y * s + 2, s - 4, s - 4);
        }
      }
      ctx.strokeStyle = 'rgba(130, 122, 110, 0.25)';
      ctx.lineWidth = 2;
      for (let i = 0; i <= cells; i++) {
        ctx.beginPath();
        ctx.moveTo(i * s, 0);
        ctx.lineTo(i * s, h);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i * s);
        ctx.lineTo(w, i * s);
        ctx.stroke();
      }
    },
    { repeatX: 2.5, repeatY: 2 },
  );
}

export function getBalconyDeckTexture(): THREE.Texture {
  return makeCanvasTexture(
    'balcony_deck',
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#b8a284';
      ctx.fillRect(0, 0, w, h);
      const slats = 8;
      const sw = w / slats;
      for (let i = 0; i < slats; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#bfa88a' : '#b29a7c';
        ctx.fillRect(i * sw + 2, 0, sw - 4, h);
        ctx.fillStyle = 'rgba(65, 50, 35, 0.26)';
        ctx.fillRect(i * sw, 0, 2, h);
      }
    },
    { repeatX: 1.5, repeatY: 3 },
  );
}

export function getPlasterWallTexture(): THREE.Texture {
  return makeCanvasTexture(
    'plaster_wall',
    128,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = '#f4eee4';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 420; i++) {
        const x = (i * 73) % w;
        const y = (i * 41) % h;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(140,120,95,0.06)';
        ctx.fillRect(x, y, 2, 2);
      }
    },
    { repeatX: 3, repeatY: 2 },
  );
}

export function getLinenFabricTexture(baseHex: string): THREE.Texture {
  return makeCanvasTexture(
    `linen_${baseHex}`,
    128,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = baseHex;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.06)';
      for (let x = 0; x < w; x += 4) ctx.fillRect(x, 0, 1, h);
    },
    { repeatX: 3, repeatY: 3 },
  );
}

export function getRugTexture(baseHex = '#d1b392', borderHex = '#a67f5c'): THREE.Texture {
  return makeCanvasTexture(`rug_${baseHex}_${borderHex}`, 256, 256, (ctx, w, h) => {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = borderHex;
    ctx.lineWidth = 14;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    for (let y = 24; y < h - 24; y += 6) {
      ctx.fillRect(24, y, w - 48, 2);
    }
  });
}

export function getContactShadowTexture(): THREE.Texture {
  return makeCanvasTexture(
    'contact_shadow',
    128,
    128,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
      grad.addColorStop(0, 'rgba(20, 22, 30, 0.34)');
      grad.addColorStop(0.65, 'rgba(20, 22, 30, 0.14)');
      grad.addColorStop(1, 'rgba(20, 22, 30, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    },
    { srgb: true },
  );
}

export function disposeCachedTextures(): void {
  for (const tex of cache.values()) {
    tex.dispose();
  }
  cache.clear();
}
