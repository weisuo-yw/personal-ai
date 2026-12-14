import * as THREE from 'three';

/** 512x512 (384 low tier) RGBA target with no depth/MSAA: a Live2D chibi is a flat alpha-blended sprite. */
export function createChibiRenderTarget(size: number): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(size, size, {
    depthBuffer: false,
    stencilBuffer: false,
    samples: 0,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  });
  rt.texture.colorSpace = THREE.SRGBColorSpace;
  return rt;
}

export interface RendererLike {
  getRenderTarget(): unknown;
  setRenderTarget(target: never): void;
  getClearAlpha(): number;
  getClearColor(target: THREE.Color): THREE.Color;
  setClearColor(color: number, alpha?: number): void;
  clear(): void;
  resetState?(): void;
}

const scratch = new THREE.Color();

/**
 * Binds `target`, clears it to transparent, runs `draw`, then restores the host renderer's target / clear
 * colour / GL state, so the Cubism renderer can share the town's WebGLRenderer without leaking state.
 */
export function renderIntoTarget(renderer: RendererLike, target: unknown, draw: () => void): void {
  const prevTarget = renderer.getRenderTarget();
  const prevAlpha = renderer.getClearAlpha();
  const prevColor = renderer.getClearColor(scratch).getHex();
  renderer.setRenderTarget(target as never);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  try {
    draw();
  } finally {
    renderer.setRenderTarget(prevTarget as never);
    renderer.setClearColor(prevColor, prevAlpha);
    renderer.resetState?.();
  }
}
