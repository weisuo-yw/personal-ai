import * as THREE from 'three';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { LAYER_BATCH, RENDER_ALL_MASK } from './static-batcher';

/** Opaque geometry (receives / casts AO). */
const LAYER_OPAQUE = 0;
/** Transparent / alpha-tested things drawn after AO: resident billboards, glass, roofs, fog, VFX. */
const LAYER_OVERLAY = 1;
/**
 * Colourless shadow casters for overlay objects (billboard silhouettes). three renders shadow maps inside the
 * first render() of a frame using the main camera's layers, i.e. the opaque pass — so overlay meshes would
 * never cast. Proxies on this layer join the opaque pass (colorWrite/depthWrite off) and are excluded from the
 * GTAO G-buffer.
 */
const LAYER_SHADOW_PROXY = 2;

function isOverlay(obj: THREE.Object3D): boolean {
  if ((obj as THREE.Points).isPoints || (obj as THREE.Line).isLine || (obj as THREE.Sprite).isSprite) return true;
  const mesh = obj as THREE.Mesh;
  if (!mesh.isMesh) return false;
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return mats.some((m) => m && (m.transparent || m.alphaTest > 0));
}

/**
 * Real-time ground-truth ambient occlusion (three's GTAOPass) for the diorama.
 *
 * Frame = two renders straight to the canvas (no composer, so tone mapping / sRGB stay per-material):
 *   1. opaque layer -> canvas; GTAO computes AO from the same opaque layer and multiplies it onto the canvas;
 *   2. overlay layer (transparent / alpha-tested) drawn on top, reusing the depth buffer from step 1.
 * Billboards therefore are never darkened by AO and never write blocky quads into the AO G-buffer.
 */
export class AmbientOcclusion {
  enabled = true;
  /** Dev override (see engine.ts `__terrariumAO`). */
  forceOff = false;
  readonly pass: GTAOPass;
  private readonly drawingSize = new THREE.Vector2();
  private aoWidth = 0;
  private aoHeight = 0;
  private readonly batchNormalMaterial: THREE.Material;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
  ) {
    this.pass = new GTAOPass(scene, camera, 2, 2);
    // All distances are meters. ~28cm contact radius reads well at diorama scale (sofa/bed undersides,
    // wall corners). `thickness` is the depth window an occluder may sit in front of the receiver:
    // keep it small or silhouettes (fridge, cut walls) cast grey halos onto whatever is behind them.
    this.pass.updateGtaoMaterial({
      radius: 0.28,
      distanceExponent: 1.4,
      thickness: 0.35,
      scale: 1.15,
      samples: 16,
      distanceFallOff: 1.0,
    });
    // Denoise must stop at geometric edges: depthPhi is a plane-distance tolerance in meters
    // (three's example value 2 blurs AO across whole objects here), normalPhi sharpens crease edges.
    this.pass.updatePdMaterial({ lumaPhi: 10, depthPhi: 0.12, normalPhi: 8, radius: 4, samples: 16 });
    this.pass.output = GTAOPass.OUTPUT.Off; // we composite the denoised AO ourselves
    this.pass.blendIntensity = 0.85;

    // The pass hides Points / Lines with two whole-scene traversals per frame; those already live on the overlay layer,
    // which the G-buffer render never sees.
    this.pass.overrideVisibility = () => {};
    this.pass.restoreVisibility = () => {};
    // G-buffer in two renders into the same target: plain meshes, then the static batches with their own copy of the
    // normal material (one material shared by both kinds would recompile-check its program on every draw).
    const batchNormal = this.pass.normalMaterial.clone();
    this.batchNormalMaterial = batchNormal;
    const renderOverride = this.pass.renderOverride.bind(this.pass);
    this.pass.renderOverride = (r, material, target, clearColor, clearAlpha) => {
      if (material !== this.pass.normalMaterial) {
        renderOverride(r, material, target, clearColor, clearAlpha);
        return;
      }
      const mask = this.camera.layers.mask;
      this.camera.layers.mask = mask & ~(1 << LAYER_BATCH);
      renderOverride(r, material, target, clearColor, clearAlpha);
      this.camera.layers.mask = 1 << LAYER_BATCH;
      renderOverride(r, batchNormal, target, undefined, undefined);
      this.camera.layers.mask = mask;
    };
  }

  /** Assign render layers every frame (cheap traversal; materials can switch transparency at runtime). */
  private classify(): void {
    this.scene.traverse((obj) => {
      if ((obj as THREE.Light).isLight) {
        // Lights must light both passes (three filters lights by camera layers)
        obj.layers.enable(LAYER_OPAQUE);
        obj.layers.enable(LAYER_OVERLAY);
        // ...and the batch-only G-buffer render: a light set that changes between render() calls bumps the lights
        // state version, which makes every lit material of the next render re-resolve its program
        obj.layers.enable(LAYER_BATCH);
        return;
      }
      // Drawn by a StaticBatcher batch: stays on its own layer, which no camera pass enables
      if (obj.userData.batchedSource || obj.userData.staticBatch) return;
      if (obj.userData.aoLayer === 'shadowProxy') {
        obj.layers.set(LAYER_SHADOW_PROXY);
        return;
      }
      obj.layers.set(isOverlay(obj) ? LAYER_OVERLAY : LAYER_OPAQUE);
    });
  }

  private syncSize(): void {
    this.renderer.getDrawingBufferSize(this.drawingSize);
    // AO at CSS-pixel resolution: full res on 1x screens (half res there smeared AO across edges),
    // half res on 2x screens where it is still one AO texel per CSS pixel.
    const scale = 1 / Math.max(1, this.renderer.getPixelRatio());
    const w = Math.max(2, Math.round(this.drawingSize.x * scale));
    const h = Math.max(2, Math.round(this.drawingSize.y * scale));
    if (w !== this.aoWidth || h !== this.aoHeight) {
      this.aoWidth = w;
      this.aoHeight = h;
      this.pass.setSize(w, h);
    }
  }

  /**
   * Draws the frame. The caller updates the scene's world matrices once beforehand (engine loop): every render()
   * here would otherwise walk all ~3000 nodes again (opaque, G-buffer x2, overlay = 4 traversals per frame).
   */
  render(): void {
    const scene = this.scene;
    const prevMatrixAuto = scene.matrixWorldAutoUpdate;
    scene.matrixWorldAutoUpdate = false;
    try {
      this.renderPasses();
    } finally {
      scene.matrixWorldAutoUpdate = prevMatrixAuto;
    }
  }

  private renderPasses(): void {
    const { renderer, scene, camera } = this;
    if (!this.enabled) {
      // Everything except batched sources (their pixels come from the StaticBatcher batches)
      camera.layers.mask = RENDER_ALL_MASK;
      renderer.render(scene, camera);
      return;
    }

    this.classify();
    this.syncSize();
    const prevAutoClear = renderer.autoClear;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;

    // 1. Opaque geometry (this is the only render that may clear / draw the background)
    camera.layers.set(LAYER_OPAQUE);
    camera.layers.enable(LAYER_BATCH);
    camera.layers.enable(LAYER_SHADOW_PROXY);
    renderer.autoClear = true;
    renderer.render(scene, camera);
    camera.layers.set(LAYER_OPAQUE);
    camera.layers.enable(LAYER_BATCH);
    // A Color background makes three force-clear on every render() even with autoClear=false,
    // which would wipe step 1 (and pollute the AO normal buffer) — hide it for steps 2 and 3.
    const background = scene.background;
    scene.background = null;

    // 2. AO from the opaque layer, multiplied onto the canvas (no depth writes).
    //    Shadow maps were rendered in step 1; the G-buffer + overlay renders must not redo them.
    renderer.shadowMap.autoUpdate = false;
    this.pass.render(renderer, null as unknown as THREE.WebGLRenderTarget, null as unknown as THREE.WebGLRenderTarget, 0, false);
    renderer.setRenderTarget(null);
    renderer.autoClear = false;
    const blend = this.pass.blendMaterial;
    blend.uniforms.intensity.value = this.pass.blendIntensity;
    blend.uniforms.tDiffuse.value = this.pass.pdRenderTarget.texture;
    this.pass.fsQuad.material = blend;
    this.pass.fsQuad.render(renderer);

    // 3. Overlay on top, sharing the opaque depth buffer
    camera.layers.set(LAYER_OVERLAY);
    renderer.render(scene, camera);

    scene.background = background;
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    renderer.autoClear = prevAutoClear;
    camera.layers.mask = RENDER_ALL_MASK;
  }

  dispose(): void {
    this.batchNormalMaterial.dispose();
    this.pass.dispose();
  }
}
