import * as THREE from 'three';

/**
 * Lush lawn treatment for the town terrain, applied in the Three material layer so town_base.glb does not have to be
 * re-exported from Blender.
 *
 * The Blender materials (`LP_grass` linear 0.227/0.423/0.171 = sRGB #83AF74, `LP_grass_light` = #97BF82) sit at hue
 * ~100-105°, saturation ~29-32 %, lightness ~57-62 %: under ACES tone mapping and the warm key light that reads as
 * dry, yellowed turf. The replacements move the hue toward blue-green (~129-135°), raise saturation to ~33-35 % and
 * drop lightness to ~41-48 %, which reads as well-watered grass (a first pass at 41 % saturation looked like
 * astroturf). Only materials whose name is in `LUSH_GRASS_COLORS` are touched, so cobbles, stone steps, soil, paving
 * and foliage keep their own colours.
 */
export const LUSH_GRASS_COLORS: Record<string, number> = {
  LP_grass: 0x438c55,
  LP_grass_light: 0x52a35e,
};

/** Roughness of the lawn: slightly more matte than the GLB's 0.92 so the key light does not sheen it pale. */
export const LUSH_GRASS_ROUGHNESS = 0.96;

const LUSH_VERTEX_DECL = /* glsl */ `
varying vec3 vLushWorld;`;

const LUSH_FRAGMENT_DECL = /* glsl */ `
varying vec3 vLushWorld;
float lushHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float lushNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(lushHash(i), lushHash(i + vec2(1.0, 0.0)), u.x),
    mix(lushHash(i + vec2(0.0, 1.0)), lushHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}`;

/**
 * Patchy variation in world XZ so a 30 m terrace is not one flat swatch:
 *  - broad patches (~4.5 m) blend between a deeper blue-green (shade, damp soil) and a sunlit yellow-green, ±10 %;
 *  - mid detail (~1.1 m) breaks up the patch edges;
 *  - fine grain (~0.3 m) adds ±5 % brightness like individual tufts.
 * The mean factor is ~0.95, so the noise does not lighten the lawn back toward the dry look.
 */
const LUSH_FRAGMENT_APPLY = /* glsl */ `
#include <color_fragment>
{
  vec2 lp = vLushWorld.xz;
  float patchN = lushNoise(lp * 0.22) * 0.65 + lushNoise(lp * 0.9 + 7.3) * 0.35;
  float grain = lushNoise(lp * 3.1 + 1.7);
  vec3 deep = diffuseColor.rgb * vec3(0.78, 0.88, 0.92);
  vec3 sunny = diffuseColor.rgb * vec3(1.08, 1.06, 0.88);
  diffuseColor.rgb = mix(deep, sunny, smoothstep(0.25, 0.8, patchN)) * (0.95 + 0.1 * grain);
}`;

export function isLushGrassMaterial(mat: THREE.Material | null | undefined): boolean {
  return !!mat && Object.prototype.hasOwnProperty.call(LUSH_GRASS_COLORS, mat.name);
}

/**
 * Returns a lush copy of a grass material (new colour, matte roughness, world-space patch noise). Materials that are
 * not grass are returned unchanged. The copy keeps the original name, so it can be recognised again.
 */
export function makeLushGrassMaterial(source: THREE.Material): THREE.Material {
  if (!isLushGrassMaterial(source) || !(source instanceof THREE.MeshStandardMaterial)) return source;
  const mat = source.clone();
  mat.name = source.name;
  mat.color.set(LUSH_GRASS_COLORS[source.name]);
  mat.roughness = LUSH_GRASS_ROUGHNESS;
  mat.metalness = 0;
  mat.userData.lushGrass = true;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${LUSH_VERTEX_DECL}`)
      // StaticBatcher draws the terrain as a BatchedMesh: the per-instance matrix sits between model and local space
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\n#ifdef USE_BATCHING\n  vLushWorld = (modelMatrix * batchingMatrix * vec4(transformed, 1.0)).xyz;\n#else\n  vLushWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#endif',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${LUSH_FRAGMENT_DECL}`)
      .replace('#include <color_fragment>', LUSH_FRAGMENT_APPLY);
  };
  mat.customProgramCacheKey = () => 'terrarium-lush-grass-v2';
  return mat;
}
