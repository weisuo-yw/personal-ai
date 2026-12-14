import * as THREE from 'three';

/**
 * Render layer of a mesh whose pixels are drawn by a StaticBatcher batch instead. The camera never enables it, so
 * the source mesh is not drawn twice, while it stays in the scene graph exactly as before: raycasts (layers
 * enableAll), collision extraction (names + `.visible`), getObjectByName lookups, occlusion fading and visibility
 * toggles keep working on it.
 */
export const LAYER_BATCHED_SOURCE = 3;

/**
 * Layer of the batches themselves. Opaque passes enable it next to layer 0; keeping batches apart lets the shadow and
 * AO G-buffer passes give them their own override material, so three never flips one shared depth / normal material
 * between its batching and non-batching program (that re-resolves the program on every draw).
 */
export const LAYER_BATCH = 4;

/** Camera layer mask for "draw everything": every layer except batched sources. */
export const RENDER_ALL_MASK = 0xffffffff & ~(1 << LAYER_BATCHED_SOURCE);

/** Never batched: picked, animated by material/geometry swaps or pulled out by name at runtime. */
const DEFAULT_EXCLUDE =
  /^(HIT_VENUE_|ROOM_HIT_|WP_|NPC_|ANCHOR_|BOARD_|SCREEN_|LAMP_SHADE_|WINDOW_GLOW_|ROOF_|WALL_FRONT_|LIGHT_|SLOT_|THOUGHT_|STRESS_|INNER_|NOTE_)/;

export interface StaticBatcherOptions {
  /** Extra name test: return true to keep a mesh (and, with `subtree`, everything under it) out of the batches. */
  exclude?: (obj: THREE.Object3D) => boolean;
  /** Names whose whole subtree stays out (PROP_ objects are raycast as subtrees and moved as a whole). */
  excludeSubtree?: RegExp;
  /**
   * Share materials that are equal in every rendering-relevant property (the town GLBs ship one copy of
   * "LP_wood" per module). Off for roots whose code mutates one mesh's material in place.
   */
  dedupeMaterials?: boolean;
}

interface Entry {
  mesh: THREE.Mesh;
  batch: THREE.BatchedMesh;
  instanceId: number;
  material: THREE.Material;
  geometry: THREE.BufferGeometry;
  /** Mesh currently drawn by the batch (on LAYER_BATCHED_SOURCE) */
  inBatch: boolean;
  /** Last matrixWorld pushed to the batch */
  matrix: Float64Array;
  /** Set when the mesh is drawn through the shared palette material */
  palette: PaletteSource | null;
}

const BASE_MATERIAL_HOOK = THREE.Material.prototype.onBeforeCompile;

function attributeSignature(geo: THREE.BufferGeometry): string {
  const parts: string[] = [];
  for (const name of Object.keys(geo.attributes).sort()) {
    const a = geo.attributes[name] as THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
    parts.push(`${name}:${a.itemSize}:${a.array.constructor.name}:${a.normalized ? 1 : 0}`);
  }
  return `${parts.join(',')}|${geo.index ? 'i' : 'n'}`;
}

function texKey(t: THREE.Texture | null | undefined): string {
  return t ? t.uuid : '-';
}

/** Rendering-relevant identity of a material; null when it must not be shared (custom shader hooks, tint targets). */
export function materialKey(m: THREE.Material): string | null {
  if (m.onBeforeCompile !== BASE_MATERIAL_HOOK) return null;
  if (m.name.startsWith('MAT_TINT_')) return null;
  if (Object.keys(m.userData).length) return null;
  const s = m as THREE.MeshStandardMaterial & THREE.MeshPhysicalMaterial;
  const parts: Array<string | number | boolean> = [
    m.type,
    m.side,
    m.transparent,
    m.opacity,
    m.alphaTest,
    m.depthWrite,
    m.depthTest,
    m.blending,
    m.vertexColors,
    m.polygonOffset,
    m.polygonOffsetFactor,
    m.polygonOffsetUnits,
    m.colorWrite,
    m.visible,
  ];
  if (s.color) parts.push(s.color.getHexString());
  if (s.emissive) parts.push(s.emissive.getHexString(), s.emissiveIntensity);
  if (typeof s.roughness === 'number') parts.push(s.roughness, s.metalness, s.envMapIntensity, s.flatShading);
  if (typeof s.clearcoat === 'number') parts.push(s.clearcoat, s.transmission, s.ior, s.sheen);
  for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'lightMap', 'bumpMap'] as const) {
    parts.push(texKey((s as unknown as Record<string, THREE.Texture | null>)[k]));
  }
  if (s.normalScale) parts.push(s.normalScale.x, s.normalScale.y);
  return parts.join('|');
}

function isBatchableMaterial(m: THREE.Material): boolean {
  // Transparent / alpha-tested materials go through the overlay pass and depth sorting: leave them alone
  return m.visible && m.colorWrite && !m.transparent && m.alphaTest === 0 && m.opacity >= 1;
}

const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'lightMap', 'bumpMap', 'displacementMap', 'envMap'] as const;

/**
 * Plain low-poly colour materials (the whole town / apartment palette: ~120 MeshStandardMaterials that differ only in
 * colour, roughness and metalness) can share ONE material: colour goes into a vertex `color` attribute, roughness /
 * metalness into a `pbr` attribute. Anything with textures, emission, custom shader hooks, runtime tint targets or
 * tags in userData keeps its own material.
 */
function isPaletteMaterial(m: THREE.Material): m is THREE.MeshStandardMaterial {
  if (m.type !== 'MeshStandardMaterial') return false;
  const s = m as THREE.MeshStandardMaterial;
  if (s.onBeforeCompile !== BASE_MATERIAL_HOOK || s.vertexColors || s.wireframe) return false;
  if (s.name.startsWith('MAT_TINT_') || Object.keys(s.userData).length) return false;
  if (s.emissiveIntensity > 0 && s.emissive.getHex() !== 0) return false;
  for (const k of TEXTURE_SLOTS) if ((s as unknown as Record<string, unknown>)[k]) return false;
  return true;
}

/** Everything a palette batch cannot express per vertex. */
function paletteKey(m: THREE.MeshStandardMaterial, mesh: THREE.Mesh): string {
  return [m.side, m.shadowSide, m.flatShading, m.envMapIntensity, m.fog, m.toneMapped, m.dithering, m.depthWrite, m.depthTest, +mesh.castShadow, +mesh.receiveShadow].join('|');
}

/** Material state the palette bakes; a change means the source must be drawn with its own material again. */
function paletteSnapshot(m: THREE.MeshStandardMaterial, out: Float64Array): void {
  out[0] = m.color.r;
  out[1] = m.color.g;
  out[2] = m.color.b;
  out[3] = m.roughness;
  out[4] = m.metalness;
  out[5] = m.emissive.r;
  out[6] = m.emissive.g;
  out[7] = m.emissive.b;
  out[8] = m.emissiveIntensity;
  out[9] = m.opacity;
  out[10] = m.version;
  out[11] = +m.transparent + 2 * +m.visible + 4 * m.side;
}

const PALETTE_VERTEX_DECL = /* glsl */ `
attribute vec2 pbr;
varying vec2 vPbr;`;

function makePaletteMaterial(ref: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 1,
    metalness: 1,
    side: ref.side,

    flatShading: ref.flatShading,
    envMapIntensity: ref.envMapIntensity,
    fog: ref.fog,
    toneMapped: ref.toneMapped,
    dithering: ref.dithering,
    depthWrite: ref.depthWrite,
    depthTest: ref.depthTest,
  });
  mat.shadowSide = ref.shadowSide;
  mat.name = 'PALETTE_static';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${PALETTE_VERTEX_DECL}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vPbr = pbr;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPbr;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = vPbr.x;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = vPbr.y;');
  };
  mat.customProgramCacheKey = () => 'terrarium-static-palette-v1';
  return mat;
}

/**
 * Copy of `src` in the palette layout: Float32 position / normal, per-vertex colour + (roughness, metalness), always
 * indexed, no UVs (palette materials have no textures). One layout for every source, so one batch can hold them all.
 */
function paletteGeometry(src: THREE.BufferGeometry, m: THREE.MeshStandardMaterial): THREE.BufferGeometry {
  const pos = src.getAttribute('position');
  const nrm = src.getAttribute('normal');
  const n = pos.count;
  const p = new Float32Array(n * 3);
  const no = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const pbr = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    p[i * 3] = pos.getX(i);
    p[i * 3 + 1] = pos.getY(i);
    p[i * 3 + 2] = pos.getZ(i);
    no[i * 3] = nrm.getX(i);
    no[i * 3 + 1] = nrm.getY(i);
    no[i * 3 + 2] = nrm.getZ(i);
    col[i * 3] = m.color.r;
    col[i * 3 + 1] = m.color.g;
    col[i * 3 + 2] = m.color.b;
    pbr[i * 2] = m.roughness;
    pbr[i * 2 + 1] = m.metalness;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(no, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('pbr', new THREE.BufferAttribute(pbr, 2));
  const srcIndex = src.getIndex();
  const count = srcIndex ? srcIndex.count : n;
  const idx = new Uint32Array(count);
  for (let i = 0; i < count; i++) idx[i] = srcIndex ? srcIndex.getX(i) : i;
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

interface PaletteSource {
  material: THREE.MeshStandardMaterial;
  snapshot: Float64Array;
  scratch: Float64Array;
  entries: Entry[];
  /** The material changed at runtime: its meshes are drawn on their own from now on */
  dead: boolean;
}

/**
 * Static batching for the GLB scenery. Eligible meshes under a root are copied into THREE.BatchedMeshes — one draw
 * call per batch and pass with WEBGL_multi_draw, shared geometry for repeated props — and each source mesh is moved
 * to LAYER_BATCHED_SOURCE. Plain colour materials are folded into a shared palette material (see isPaletteMaterial),
 * so most of the town + apartment ends up in one or two batches; the rest is batched per material.
 *
 * Sources stay authoritative. `sync()` (once per frame) mirrors their effective visibility (whole ancestor chain,
 * so module / slot / template toggles just work), world matrix (sway, doors) and identity: as soon as code gives a
 * source another material (occlusion fade, recolour) or geometry, its instance is hidden and the source is drawn
 * normally again; when the original material comes back, the batch takes it over again. A palette material whose
 * colour / roughness / emission is changed in place releases its meshes for good.
 */
export class StaticBatcher {
  readonly group = new THREE.Group();
  /** Shadow depth material shared by every batch (see LAYER_BATCH) */
  private readonly depthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  private entries: Entry[] = [];
  private batches: THREE.BatchedMesh[] = [];
  private materialPool = new Map<string, THREE.Material>();
  private paletteMaterials = new Map<string, THREE.MeshStandardMaterial>();
  private paletteSources = new Map<THREE.Material, PaletteSource>();
  private paletteGeometries: THREE.BufferGeometry[] = [];
  private readonly sceneRoot: THREE.Object3D;

  constructor(sceneRoot: THREE.Object3D) {
    this.sceneRoot = sceneRoot;
    this.group.name = 'STATIC_BATCHES';
    this.group.matrixAutoUpdate = false;
  }

  get stats(): { batches: number; sources: number; inBatch: number; materials: number; paletteMaterials: number } {
    let inBatch = 0;
    for (const e of this.entries) if (e.inBatch) inBatch++;
    return {
      batches: this.batches.length,
      sources: this.entries.length,
      inBatch,
      materials: this.materialPool.size,
      paletteMaterials: this.paletteSources.size,
    };
  }

  /** Batch every eligible mesh under `root` (call after the root is loaded and normalized). */
  add(root: THREE.Object3D, options: StaticBatcherOptions = {}): void {
    root.updateWorldMatrix(true, true);
    const candidates: THREE.Mesh[] = [];
    const walk = (obj: THREE.Object3D) => {
      const name = obj.name || '';
      if (options.excludeSubtree?.test(name)) return;
      if (options.exclude?.(obj)) return;
      if (
        obj instanceof THREE.Mesh &&
        !(obj as THREE.InstancedMesh).isInstancedMesh &&
        !(obj as THREE.SkinnedMesh).isSkinnedMesh &&
        !(obj as THREE.BatchedMesh).isBatchedMesh &&
        !DEFAULT_EXCLUDE.test(name) &&
        !obj.userData.aoLayer &&
        !obj.userData.noBatch &&
        obj.geometry?.attributes?.position &&
        !Object.keys(obj.geometry.morphAttributes).length &&
        !Array.isArray(obj.material) &&
        obj.geometry.groups.length <= 1 &&
        isBatchableMaterial(obj.material) &&
        obj.renderOrder === 0
      ) {
        candidates.push(obj);
      }
      for (const c of obj.children) walk(c);
    };
    walk(root);

    if (options.dedupeMaterials) {
      for (const mesh of candidates) {
        const mat = mesh.material as THREE.Material;
        const key = materialKey(mat);
        if (!key) continue;
        const shared = this.materialPool.get(key);
        if (!shared) this.materialPool.set(key, mat);
        else if (shared !== mat) mesh.material = shared;
      }
    }

    const paletteGroups = new Map<string, THREE.Mesh[]>();
    const groups = new Map<string, THREE.Mesh[]>();
    for (const mesh of candidates) {
      const mat = mesh.material as THREE.Material;
      if (isPaletteMaterial(mat) && mesh.geometry.getAttribute('normal')) {
        const key = paletteKey(mat, mesh);
        const list = paletteGroups.get(key);
        if (list) list.push(mesh);
        else paletteGroups.set(key, [mesh]);
        continue;
      }
      const key = `${mat.uuid}|${attributeSignature(mesh.geometry)}|${+mesh.castShadow}${+mesh.receiveShadow}`;
      const list = groups.get(key);
      if (list) list.push(mesh);
      else groups.set(key, [mesh]);
    }

    for (const [key, meshes] of paletteGroups) this.buildPaletteBatch(key, meshes);
    for (const meshes of groups.values()) {
      // A lone mesh gains nothing from a batch (and keeps its own frustum culling)
      if (meshes.length >= 2) this.buildMaterialBatch(meshes);
    }
    this.sync();
  }

  private newBatch(instances: number, vertices: number, indices: number, material: THREE.Material, mesh: THREE.Mesh): THREE.BatchedMesh {
    const batch = new THREE.BatchedMesh(instances, vertices, Math.max(indices, 1), material);
    batch.name = `BATCH_${material.name || material.type}_${this.batches.length}`;
    batch.castShadow = mesh.castShadow;
    batch.receiveShadow = mesh.receiveShadow;
    // Opaque: no per-pass CPU sort (the depth test does the work) and no per-instance culling: either one rebuilds
    // and re-uploads the draw list in every pass (main, shadow, AO). The whole town is ~400k triangles, which the
    // GPU clips faster than the CPU can cull; the list is rebuilt only when an instance shows / hides.
    batch.sortObjects = false;
    batch.perObjectFrustumCulled = false;
    batch.frustumCulled = false;
    batch.layers.set(LAYER_BATCH);
    // three r170 bug: WebGLRenderer.setProgram tests `object.colorTexture !== null` but BatchedMesh keeps it in
    // `_colorsTexture`; undefined !== null forces a full program re-resolve (getParameters) on every batched draw.
    // We never call setColorAt, so the texture is null: say so under the name the renderer reads.
    (batch as unknown as { colorTexture: THREE.DataTexture | null }).colorTexture = null;
    batch.customDepthMaterial = this.depthMaterial;
    batch.matrixAutoUpdate = false;
    batch.userData.staticBatch = true;
    this.batches.push(batch);
    this.group.add(batch);
    return batch;
  }

  private addEntry(mesh: THREE.Mesh, batch: THREE.BatchedMesh, geometryId: number): Entry {
    const instanceId = batch.addInstance(geometryId);
    batch.setMatrixAt(instanceId, mesh.matrixWorld);
    const entry: Entry = {
      mesh,
      batch,
      instanceId,
      material: mesh.material as THREE.Material,
      geometry: mesh.geometry,
      inBatch: false,
      matrix: new Float64Array(mesh.matrixWorld.elements),
      palette: null,
    };
    this.entries.push(entry);
    this.claim(entry);
    return entry;
  }

  private buildMaterialBatch(meshes: THREE.Mesh[]): void {
    const geos = new Map<THREE.BufferGeometry, number>();
    let vertexCount = 0;
    let indexCount = 0;
    for (const m of meshes) {
      if (geos.has(m.geometry)) continue;
      geos.set(m.geometry, -1);
      vertexCount += m.geometry.attributes.position.count;
      indexCount += m.geometry.index ? m.geometry.index.count : 0;
    }
    const batch = this.newBatch(meshes.length, vertexCount, indexCount, meshes[0].material as THREE.Material, meshes[0]);
    for (const [geo] of geos) geos.set(geo, batch.addGeometry(geo));
    for (const mesh of meshes) this.addEntry(mesh, batch, geos.get(mesh.geometry)!);
  }

  private buildPaletteBatch(key: string, meshes: THREE.Mesh[]): void {
    const ref = meshes[0].material as THREE.MeshStandardMaterial;
    let material = this.paletteMaterials.get(key);
    if (!material) {
      material = makePaletteMaterial(ref);
      this.paletteMaterials.set(key, material);
    }
    // One palette geometry per (source geometry, source material): a shared prop mesh painted two colours is two
    const converted = new Map<string, { geo: THREE.BufferGeometry; id: number }>();
    const order: Array<{ mesh: THREE.Mesh; k: string }> = [];
    let vertexCount = 0;
    let indexCount = 0;
    for (const mesh of meshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      const k = `${mesh.geometry.uuid}|${mat.uuid}`;
      order.push({ mesh, k });
      if (converted.has(k)) continue;
      const geo = paletteGeometry(mesh.geometry, mat);
      converted.set(k, { geo, id: -1 });
      this.paletteGeometries.push(geo);
      vertexCount += geo.attributes.position.count;
      indexCount += geo.index!.count;
    }
    const batch = this.newBatch(meshes.length, vertexCount, indexCount, material, meshes[0]);
    for (const c of converted.values()) c.id = batch.addGeometry(c.geo);
    for (const { mesh, k } of order) {
      const entry = this.addEntry(mesh, batch, converted.get(k)!.id);
      const src = mesh.material as THREE.MeshStandardMaterial;
      let ps = this.paletteSources.get(src);
      if (!ps) {
        ps = { material: src, snapshot: new Float64Array(12), scratch: new Float64Array(12), entries: [], dead: false };
        paletteSnapshot(src, ps.snapshot);
        this.paletteSources.set(src, ps);
      }
      ps.entries.push(entry);
      entry.palette = ps;
    }
  }

  private claim(e: Entry): void {
    e.inBatch = true;
    e.mesh.layers.set(LAYER_BATCHED_SOURCE);
    e.mesh.userData.batchedSource = true;
    e.batch.setVisibleAt(e.instanceId, this.effectiveVisible(e.mesh));
  }

  private release(e: Entry): void {
    e.inBatch = false;
    e.mesh.layers.set(0);
    e.mesh.userData.batchedSource = false;
    e.batch.setVisibleAt(e.instanceId, false);
  }

  /** Visible along the whole ancestor chain and still attached under the scene. */
  private effectiveVisible(obj: THREE.Object3D): boolean {
    let o: THREE.Object3D | null = obj;
    for (; o; o = o.parent) {
      if (!o.visible) return false;
      if (o === this.sceneRoot) return true;
    }
    return false;
  }

  /** Once per frame, before rendering: mirror source visibility / transform / identity into the batches. */
  sync(): void {
    for (const ps of this.paletteSources.values()) {
      if (ps.dead) continue;
      paletteSnapshot(ps.material, ps.scratch);
      let same = true;
      for (let i = 0; i < 12; i++) {
        if (ps.scratch[i] !== ps.snapshot[i]) {
          same = false;
          break;
        }
      }
      if (same) continue;
      // Recoloured in place (e.g. the balcony plant's growth palette): draw these meshes with their own material
      ps.dead = true;
      for (const e of ps.entries) if (e.inBatch) this.release(e);
    }
    for (const e of this.entries) {
      if (e.palette?.dead) continue;
      const own = e.mesh.material === e.material && e.mesh.geometry === e.geometry;
      if (!own) {
        if (e.inBatch) this.release(e);
        continue;
      }
      if (!e.inBatch) this.claim(e);
      const vis = this.effectiveVisible(e.mesh);
      if (e.batch.getVisibleAt(e.instanceId) !== vis) e.batch.setVisibleAt(e.instanceId, vis);
      if (!vis) continue;
      const src = e.mesh.matrixWorld.elements;
      const last = e.matrix;
      let changed = false;
      for (let i = 0; i < 16; i++) {
        if (last[i] !== src[i]) {
          changed = true;
          break;
        }
      }
      if (changed) {
        last.set(src);
        e.batch.setMatrixAt(e.instanceId, e.mesh.matrixWorld);
      }
    }
  }

  dispose(): void {
    for (const e of this.entries) {
      if (e.inBatch) {
        e.mesh.layers.set(0);
        e.mesh.userData.batchedSource = false;
      }
    }
    for (const b of this.batches) {
      b.geometry.dispose();
      b.dispose();
    }
    for (const g of this.paletteGeometries) g.dispose();
    for (const m of this.paletteMaterials.values()) m.dispose();
    this.entries = [];
    this.batches = [];
    this.paletteGeometries = [];
    this.paletteMaterials.clear();
    this.paletteSources.clear();
    this.materialPool.clear();
    this.depthMaterial.dispose();
    this.group.removeFromParent();
  }
}
