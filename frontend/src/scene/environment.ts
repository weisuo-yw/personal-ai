import * as THREE from 'three';
import type { RoomId, WeatherType, WorldWeather } from '@/api/types';
import { ROOM_BOUNDS as ROOM_BOXES, type RoomBounds } from './floorplan';
import { SCREEN_GLOW_COLORS, SCREEN_GLOW_INTENSITY, type ScreenGlowMode } from './screen-glow';

const BLACKOUT_SKY = new THREE.Color(0x0a0f1c);
const BLACKOUT_GRADE = new THREE.Color(0xc4cde0);
const DEFAULT_ENV_INTENSITY = 0.34;

export interface SolarLightingFrame {
  skyHex: number;
  sunHex: number;
  sunIntensity: number;
  hemiIntensity: number;
  lampIntensity: number;
  sunPosition: [number, number, number];
  avatarTintHex: number;
  isNight: boolean;
  /** Hemisphere fill: cool sky from above, warm ground bounce from below (this is what shadows are tinted with) */
  hemiSkyHex: number;
  hemiGroundHex: number;
  /** Scale on the neutral studio IBL: full by day, mostly off at night so the moonlit blue and lamp pools read */
  envScale: number;
  /** Darkness of sun / moon shadows, 0..1 (three LightShadow.intensity) */
  shadowStrength: number;
  /** Screen-space grade multiplied over the final image (display space, each channel <= 1) */
  gradeHex: number;
  /** Corner darkening of the vignette, 0..1 */
  vignette: number;
  /** Aerial haze: fog distance as a multiple of the camera distance (near, far) */
  fogNear: number;
  fogFar: number;
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpHex(hexA: number, hexB: number, t: number): number {
  const c = new THREE.Color(hexA).lerp(new THREE.Color(hexB), Math.max(0, Math.min(1, t)));
  return c.getHex();
}

/**
 * Computes continuous 4-phase solar lighting (Dawn -> Midday -> Sunset -> Night) using real
 * UTC sunrise/sunset timestamps when available, falling back to Beijing local clock or manual hour.
 * Pure function so it can be unit-tested deterministically.
 */
export function computeSolarLighting(
  weather: WeatherType,
  opts: {
    hourOverride?: number | null;
    nowMs?: number;
    sunriseMs?: number | null;
    sunsetMs?: number | null;
  } = {},
): SolarLightingFrame {
  const nowMs = opts.nowMs ?? Date.now();
  let phaseHours: number;

  if (opts.hourOverride !== null && opts.hourOverride !== undefined) {
    phaseHours = ((opts.hourOverride % 24) + 24) % 24;
  } else if (
    typeof opts.sunriseMs === 'number' &&
    typeof opts.sunsetMs === 'number' &&
    opts.sunsetMs > opts.sunriseMs + 60_000
  ) {
    // Map real sunrise..sunset to canonical solar hours 6.0..18.0 so arc & color transitions adapt to any city/season
    const dayMs = 86_400_000;
    const relNow = nowMs;
    let sr = opts.sunriseMs;
    let ss = opts.sunsetMs;
    while (relNow - ss > dayMs * 0.5) {
      sr += dayMs;
      ss += dayMs;
    }
    while (sr - relNow > dayMs * 0.5) {
      sr -= dayMs;
      ss -= dayMs;
    }
    if (relNow >= sr && relNow <= ss) {
      const f = (relNow - sr) / Math.max(1, ss - sr);
      phaseHours = 6 + f * 12;
    } else if (relNow > ss) {
      const nextSr = sr + dayMs;
      const f = (relNow - ss) / Math.max(1, nextSr - ss);
      phaseHours = 18 + f * 12;
    } else {
      const prevSs = ss - dayMs;
      const f = (relNow - prevSs) / Math.max(1, sr - prevSs);
      phaseHours = 18 + f * 12;
    }
    phaseHours = ((phaseHours % 24) + 24) % 24;
  } else {
    const d = new Date(nowMs);
    const utcMs = d.getTime() + d.getTimezoneOffset() * 60_000;
    const bj = new Date(utcMs + 8 * 3600_000);
    phaseHours = bj.getHours() + bj.getMinutes() / 60;
  }

  // Smooth keyframes: 0h night, 5.2h pre-dawn, 6.5h dawn, 9-15.5h day, 17.8h golden sunset, 19.6h blue hour, 24h night.
  // Key-to-fill ratio is ~2.5:1 by day so sun shadows read on the pastel diorama; the hemisphere fill carries the
  // shadow colour (cool sky above, warm ground bounce below), the grade pushes warm at golden hour and cool at night.
  type Key = {
    h: number; sky: number; sun: number; sunI: number; hemiI: number; lampI: number; tint: number;
    hSky: number; hGround: number; env: number; shadow: number; grade: number; vig: number;
  };
  const KEYFRAMES: Key[] = [
    { h: 0.0, sky: 0x111829, sun: 0x9db4e8, sunI: 0.65, hemiI: 0.8, lampI: 3.0, tint: 0xc9d4ee, hSky: 0x8ea3d8, hGround: 0x3a3f55, env: 0.12, shadow: 0.6, grade: 0xdbe1f0, vig: 0.34 },
    { h: 5.2, sky: 0x1a2340, sun: 0xa4b8e6, sunI: 0.7, hemiI: 0.85, lampI: 2.6, tint: 0xd2dbf0, hSky: 0x97a8da, hGround: 0x43465a, env: 0.13, shadow: 0.6, grade: 0xe0e5f2, vig: 0.32 },
    { h: 6.5, sky: 0xf2d6cb, sun: 0xffb27a, sunI: 3.0, hemiI: 0.95, lampI: 0.45, tint: 0xfff0e4, hSky: 0xe9cfdb, hGround: 0xc9a88a, env: 0.14, shadow: 0.88, grade: 0xfff1e6, vig: 0.24 },
    { h: 9.0, sky: 0xe3eef8, sun: 0xfff5e4, sunI: 3.8, hemiI: 1.1, lampI: 0.0, tint: 0xffffff, hSky: 0xd4e4f8, hGround: 0xcfbd9e, env: 0.14, shadow: 0.9, grade: 0xfffcf6, vig: 0.2 },
    { h: 15.5, sky: 0xe6eef6, sun: 0xfff1da, sunI: 3.7, hemiI: 1.1, lampI: 0.0, tint: 0xffffff, hSky: 0xd6e3f6, hGround: 0xd3bd9a, env: 0.14, shadow: 0.9, grade: 0xfffaf2, vig: 0.2 },
    { h: 17.8, sky: 0xe4b9a6, sun: 0xff8a4e, sunI: 3.4, hemiI: 0.85, lampI: 1.35, tint: 0xffe2cc, hSky: 0xb9a7d8, hGround: 0xcf9068, env: 0.12, shadow: 0.88, grade: 0xffecdc, vig: 0.28 },
    { h: 19.6, sky: 0x1b2440, sun: 0x8fa6dc, sunI: 0.68, hemiI: 0.85, lampI: 2.9, tint: 0xccd6ee, hSky: 0x8b9ad0, hGround: 0x3b3e56, env: 0.12, shadow: 0.6, grade: 0xdde3f2, vig: 0.34 },
    { h: 24.0, sky: 0x111829, sun: 0x9db4e8, sunI: 0.65, hemiI: 0.8, lampI: 3.0, tint: 0xc9d4ee, hSky: 0x8ea3d8, hGround: 0x3a3f55, env: 0.12, shadow: 0.6, grade: 0xdbe1f0, vig: 0.34 },
  ];

  let k0 = KEYFRAMES[0];
  let k1 = KEYFRAMES[KEYFRAMES.length - 1];
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    if (phaseHours >= KEYFRAMES[i].h && phaseHours <= KEYFRAMES[i + 1].h) {
      k0 = KEYFRAMES[i];
      k1 = KEYFRAMES[i + 1];
      break;
    }
  }
  const span = Math.max(0.001, k1.h - k0.h);
  const t = Math.max(0, Math.min(1, (phaseHours - k0.h) / span));

  let skyHex = lerpHex(k0.sky, k1.sky, t);
  let sunHex = lerpHex(k0.sun, k1.sun, t);
  let sunIntensity = lerpNum(k0.sunI, k1.sunI, t);
  let hemiIntensity = lerpNum(k0.hemiI, k1.hemiI, t);
  const lampIntensity = lerpNum(k0.lampI, k1.lampI, t);
  const avatarTintHex = lerpHex(k0.tint, k1.tint, t);
  let hemiSkyHex = lerpHex(k0.hSky, k1.hSky, t);
  const hemiGroundHex = lerpHex(k0.hGround, k1.hGround, t);
  const envScale = lerpNum(k0.env, k1.env, t);
  let shadowStrength = lerpNum(k0.shadow, k1.shadow, t);
  let gradeHex = lerpHex(k0.grade, k1.grade, t);
  const vignette = lerpNum(k0.vig, k1.vig, t);
  let fogNear = 1.05;
  let fogFar = 3.4;
  const isNight = phaseHours >= 19.2 || phaseHours < 5.8;

  // Sun direction (unit vector, scene -> sun), framed for the SE diorama camera rather than for a compass: the
  // camera sits at +X+Z, so SCREEN_RIGHT = (+X, -Z) and TOWARD_CAMERA = (+X, +Z). The sun stays on the screen-left /
  // front side all day and swings from front-left (morning) to hard left (evening): the faces you look at are lit and
  // the shadows fall to the right across the ground where they can be seen. Elevation is kept low (12-40 deg) so the
  // shadows have length; an overhead or front sun hid every shadow under / behind its own building.
  let sunPosition: [number, number, number];
  const SCREEN_RIGHT = [0.66, -0.75];
  const TOWARD_CAMERA = [0.66, 0.75];
  const dirFrom = (side: number, front: number, elevDeg: number): [number, number, number] => {
    let hx = SCREEN_RIGHT[0] * side + TOWARD_CAMERA[0] * front;
    let hz = SCREEN_RIGHT[1] * side + TOWARD_CAMERA[1] * front;
    const hl = Math.hypot(hx, hz) || 1;
    hx /= hl;
    hz /= hl;
    const e = (elevDeg * Math.PI) / 180;
    return [hx * Math.cos(e), Math.sin(e), hz * Math.cos(e)];
  };
  if (!isNight) {
    const dayT = Math.max(0, Math.min(1, (phaseHours - 6) / 12));
    const arc = Math.sin(dayT * Math.PI);
    sunPosition = dirFrom(-0.4 - 0.6 * dayT, 0.7 - 0.5 * dayT, 12 + 28 * arc);
  } else {
    // Moon: front-right and higher, so night shadows lean the other way
    sunPosition = dirFrom(0.75, 0.5, 42);
  }

  // Overcast weather: the sun drops, the sky fill grows (soft light), shadows fade and the haze closes in
  if (weather === 'cloudy') {
    sunIntensity *= 0.6;
    hemiIntensity *= 1.18;
    shadowStrength *= 0.6;
    skyHex = isNight ? 0x131824 : lerpHex(skyHex, 0xcad3de, 0.65);
    hemiSkyHex = lerpHex(hemiSkyHex, 0xd9dfe6, 0.5);
    gradeHex = lerpHex(gradeHex, 0xf2f4f7, 0.5);
    fogNear = 0.95;
    fogFar = 2.9;
  } else if (weather === 'rainy') {
    sunIntensity *= 0.42;
    hemiIntensity *= 1.22;
    shadowStrength *= 0.45;
    skyHex = isNight ? 0x0f1522 : lerpHex(skyHex, 0x9aa8b8, 0.78);
    hemiSkyHex = lerpHex(hemiSkyHex, 0xb9c6d6, 0.6);
    gradeHex = lerpHex(gradeHex, 0xe6edf5, 0.6);
    fogNear = 0.85;
    fogFar = 2.4;
  } else if (weather === 'snowy') {
    sunIntensity *= 0.72;
    hemiIntensity *= 1.2;
    shadowStrength *= 0.6;
    skyHex = isNight ? 0x1a2236 : lerpHex(skyHex, 0xdce6f2, 0.75);
    hemiSkyHex = lerpHex(hemiSkyHex, 0xe6eef8, 0.6);
    gradeHex = lerpHex(gradeHex, 0xf0f5fc, 0.5);
    fogNear = 0.9;
    fogFar = 2.6;
  } else if (weather === 'foggy') {
    sunIntensity *= 0.55;
    hemiIntensity *= 1.2;
    shadowStrength *= 0.4;
    skyHex = isNight ? 0x1a2030 : lerpHex(skyHex, 0xd4dce6, 0.8);
    hemiSkyHex = lerpHex(hemiSkyHex, 0xdde3ea, 0.6);
    gradeHex = lerpHex(gradeHex, 0xf2f4f6, 0.5);
    fogNear = 0.55;
    fogFar = 1.7;
  }

  return {
    skyHex, sunHex, sunIntensity, hemiIntensity, lampIntensity, sunPosition, avatarTintHex, isNight,
    hemiSkyHex, hemiGroundHex, envScale, shadowStrength, gradeHex, vignette, fogNear, fogFar,
  };
}

export class EnvironmentController {
  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;
  private rainGroup: THREE.Group;
  private rainDrops: THREE.Mesh[] = [];
  private snowGroup: THREE.Group;
  private snowFlakes: THREE.Mesh[] = [];
  private fogOverlays = new Map<RoomId, THREE.Mesh>();
  readonly avatarTintColor = new THREE.Color(0xffffff);
  private particleBounds = { xMin: -12, xMax: 12, zMin: -7, zMax: 24, yMax: 8.5, yMin: -2.2 };
  private snowPhase = 0;
  private envScale = 1;
  private shadowHalfExtent = 8;

  /** Faint cold-blue glow from the shared QQ phone: the only light left during a blackout */
  private phoneLight: THREE.PointLight;
  private hostGlow: THREE.PointLight;
  private tiebaGlow: THREE.PointLight;
  private hostGlowMode: ScreenGlowMode = 'off';
  private tiebaGlowMode: ScreenGlowMode = 'off';
  private blackout = false;
  /** 0 = powered, 1 = full blackout (smoothed) */
  blackoutMix = 0;
  /** 0 = dry, 1 = wet (smoothed for cobblestone specular sheen) */
  wetnessMix = 0;
  /** Smoothed screen grade (display-space multiply) and vignette strength, read by ColorGrade every frame */
  readonly gradeColor = new THREE.Color(1, 1, 1);
  vignette = 0.2;
  /** Aerial haze; distances follow the camera distance (setFogDistance) */
  private readonly fog: THREE.Fog;
  private fogNearK = 1.05;
  private fogFarK = 3.4;
  /** `?grade=0`: no haze, no grade (A/B and very weak GPUs) */
  atmosphereEnabled = true;
  private readonly tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.hemiLight = new THREE.HemisphereLight(0xd4e4f8, 0xcfbd9e, 0.86);
    scene.add(this.hemiLight);
    // Fog stays on the scene for good (attaching / detaching it recompiles every material); "off" = pushed far away
    this.fog = new THREE.Fog(0xe6eff7, 400, 800);
    scene.fog = this.fog;

    this.sunLight = new THREE.DirectionalLight(0xfff1dc, 1.45);
    this.sunLight.position.set(7, 11, 8);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 45;
    this.sunLight.shadow.camera.left = -8;
    this.sunLight.shadow.camera.right = 8;
    this.sunLight.shadow.camera.top = 8;
    this.sunLight.shadow.camera.bottom = -8;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.012; // retuned per frustum in setShadowBounds
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // Accent lights stay in the scene permanently (intensity 0 when unused) so toggling never recompiles shaders
    this.phoneLight = new THREE.PointLight(0x8ec5ff, 0, 2.6, 2);
    this.phoneLight.name = 'LIGHT_blackout_phone';
    this.hostGlow = new THREE.PointLight(0xffffff, 0, 2.4, 1.8);
    this.hostGlow.name = 'LIGHT_screen_host_pc';
    this.tiebaGlow = new THREE.PointLight(0xffffff, 0, 2.2, 1.8);
    this.tiebaGlow.name = 'LIGHT_screen_tieba_pc';
    for (const l of [this.phoneLight, this.hostGlow, this.tiebaGlow]) {
      l.castShadow = false;
      scene.add(l);
    }

    // Rain particle group covering apartment + hillside courtyard/street
    this.rainGroup = new THREE.Group();
    const dropGeo = new THREE.BoxGeometry(0.016, 0.26, 0.016);
    const dropMat = new THREE.MeshBasicMaterial({
      color: 0xa5d8ff,
      transparent: true,
      opacity: 0.55,
    });
    for (let i = 0; i < 160; i++) {
      const m = new THREE.Mesh(dropGeo, dropMat);
      m.position.set(
        this.particleBounds.xMin + Math.random() * (this.particleBounds.xMax - this.particleBounds.xMin),
        this.particleBounds.yMin + Math.random() * (this.particleBounds.yMax - this.particleBounds.yMin),
        this.particleBounds.zMin + Math.random() * (this.particleBounds.zMax - this.particleBounds.zMin),
      );
      m.rotation.z = 0.14;
      this.rainGroup.add(m);
      this.rainDrops.push(m);
    }
    this.rainGroup.visible = false;
    scene.add(this.rainGroup);

    // Snow particle group
    this.snowGroup = new THREE.Group();
    const flakeGeo = new THREE.IcosahedronGeometry(0.036, 0);
    const flakeMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.85,
    });
    for (let i = 0; i < 140; i++) {
      const m = new THREE.Mesh(flakeGeo, flakeMat);
      m.position.set(
        this.particleBounds.xMin + Math.random() * (this.particleBounds.xMax - this.particleBounds.xMin),
        this.particleBounds.yMin + Math.random() * (this.particleBounds.yMax - this.particleBounds.yMin),
        this.particleBounds.zMin + Math.random() * (this.particleBounds.zMax - this.particleBounds.zMin),
      );
      m.userData.phase = Math.random() * Math.PI * 2;
      m.userData.speed = 0.75 + Math.random() * 0.55;
      this.snowGroup.add(m);
      this.snowFlakes.push(m);
    }
    this.snowGroup.visible = false;
    scene.add(this.snowGroup);

    // Privacy fog overlays for single-resident POV mode
    for (const [roomId, box] of Object.entries(ROOM_BOXES) as Array<[RoomId, RoomBounds]>) {
      const geo = new THREE.BoxGeometry(box.w, 2.3, box.d);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x0f172a,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(box.x, (box.y ?? 0) + 1.15, box.z);
      mesh.visible = false;
      scene.add(mesh);
      this.fogOverlays.set(roomId, mesh);
    }
  }

  /**
   * Haze distance from the orbit distance: the focus stays clear at every zoom, the island's far side picks up a
   * little aerial perspective in the L0 overview. Called once per frame (two uniforms, no recompile).
   */
  setFogDistance(cameraDistance: number): void {
    if (!this.atmosphereEnabled) {
      this.fog.near = 400;
      this.fog.far = 800;
      return;
    }
    const d = Math.max(4, cameraDistance);
    this.fog.near = d * this.fogNearK;
    this.fog.far = d * Math.max(this.fogNearK + 0.4, this.fogFarK);
  }

  /**
   * Sun shadow resolution: 2048 in the standard profile (the 52 m L0 frustum is ~2.5 cm per texel, crisp building and
   * tree shadows), 1024 for gaming / eco / wallpaper. Only reallocates when the size actually changes.
   */
  setShadowMapSize(size: number): void {
    const shadow = this.sunLight.shadow;
    if (shadow.mapSize.x === size) return;
    shadow.mapSize.set(size, size);
    shadow.map?.dispose();
    shadow.map = null;
    this.retuneNormalBias();
  }

  private retuneNormalBias(): void {
    // Shadow acne on near-vertical faces (grey shelf end panels, wall sides) shows up as stripes / hatching: push the
    // lookup along the normal by ~1.5 shadow texels, so the offset follows the frustum size (L0 26 m vs L1 7 m).
    const texel = (this.shadowHalfExtent * 2) / this.sunLight.shadow.mapSize.x;
    this.sunLight.shadow.normalBias = Math.min(0.05, Math.max(0.012, texel * 1.5));
  }

  /** Dynamically adjust directional shadow frustum (e.g. +-18m for L0 Town Hub, +-8m for L1 interior). */
  setShadowBounds(halfExtent: number, targetCenter: THREE.Vector3 = new THREE.Vector3(0, 0, 0)): void {
    const cam = this.sunLight.shadow.camera;
    const changed = Math.abs(cam.right - halfExtent) > 0.25 || this.sunLight.target.position.distanceTo(targetCenter) > 0.25;
    if (!changed) return;
    cam.left = -halfExtent;
    cam.right = halfExtent;
    cam.top = halfExtent;
    cam.bottom = -halfExtent;
    this.shadowHalfExtent = halfExtent;
    cam.far = Math.max(50, halfExtent * 4.2);
    this.retuneNormalBias();
    cam.updateProjectionMatrix();
    this.sunLight.target.position.copy(targetCenter);
    this.sunLight.target.updateMatrixWorld();
  }

  /**
   * Places the accent lights from scene anchors. Screens face +Z (toward the room), so the desk glow
   * sits a little in front of and below each monitor.
   */
  placeAccentLights(phonePos: THREE.Vector3 | null, hostScreen: THREE.Object3D | null, tiebaScreen: THREE.Object3D | null): void {
    if (phonePos) this.phoneLight.position.set(phonePos.x, phonePos.y + 0.32, phonePos.z);
    const place = (light: THREE.PointLight, obj: THREE.Object3D | null) => {
      if (!obj) return;
      const p = new THREE.Vector3();
      obj.getWorldPosition(p);
      const n = new THREE.Vector3(0, 0, 1).applyQuaternion(obj.getWorldQuaternion(new THREE.Quaternion()));
      light.position.copy(p).addScaledVector(n, 0.38);
      light.position.y -= 0.12;
    };
    place(this.hostGlow, hostScreen);
    place(this.tiebaGlow, tiebaScreen);
  }

  setBlackout(active: boolean): void {
    this.blackout = active;
  }

  setScreenGlow(host: ScreenGlowMode, tieba: ScreenGlowMode): void {
    if (host !== this.hostGlowMode) {
      this.hostGlowMode = host;
      if (host !== 'off') this.hostGlow.color.setHex(SCREEN_GLOW_COLORS[host]);
    }
    if (tieba !== this.tiebaGlowMode) {
      this.tiebaGlowMode = tieba;
      if (tieba !== 'off') this.tiebaGlow.color.setHex(SCREEN_GLOW_COLORS[tieba]);
    }
  }

  static getBeijingHour(): number {
    const now = new Date();
    const utcMs = now.getTime() + now.getTimezoneOffset() * 60_000;
    const bj = new Date(utcMs + 8 * 3600_000);
    return bj.getHours() + bj.getMinutes() / 60;
  }

  update(
    dt: number,
    scene: THREE.Scene,
    lamps: THREE.PointLight[],
    lampShades: THREE.Mesh[],
    weather: WeatherType,
    povAllowedRoom: RoomId | null,
    hourOverride: number | null,
    worldWeather?: WorldWeather | null,
  ): void {
    const solar = computeSolarLighting(weather, {
      hourOverride,
      sunriseMs: worldWeather?.sunrise_ms ?? null,
      sunsetMs: worldWeather?.sunset_ms ?? null,
    });

    // Far enough out that the whole shadow box sits in front of the light (the L0 frustum is 52 m across)
    const sunDist = Math.max(18, this.shadowHalfExtent * 1.6);
    const targetSunPos = new THREE.Vector3(
      this.sunLight.target.position.x + solar.sunPosition[0] * sunDist,
      this.sunLight.target.position.y + solar.sunPosition[1] * sunDist,
      this.sunLight.target.position.z + solar.sunPosition[2] * sunDist,
    );
    this.sunLight.position.lerp(targetSunPos, 0.08);

    // Blackout: natural light, lamps and monitors all go out; only the phone keeps a faint blue glow
    this.blackoutMix += ((this.blackout ? 1 : 0) - this.blackoutMix) * Math.min(1, dt * 3.5);
    const b = this.blackoutMix;
    const sunInt = solar.sunIntensity * (1 - 0.985 * b);
    const hemiInt = solar.hemiIntensity * (1 - b) + 0.045 * b;
    const lampInt = solar.lampIntensity * (1 - b);
    const skyColor = new THREE.Color(solar.skyHex).lerp(BLACKOUT_SKY, b);
    this.envScale += (solar.envScale - this.envScale) * 0.08;
    scene.environmentIntensity = DEFAULT_ENV_INTENSITY * this.envScale * (1 - 0.94 * b);
    this.phoneLight.intensity += (1.3 * b - this.phoneLight.intensity) * 0.1;

    const screenPower = 1 - b;
    this.hostGlow.intensity += (SCREEN_GLOW_INTENSITY[this.hostGlowMode] * screenPower - this.hostGlow.intensity) * 0.08;
    this.tiebaGlow.intensity += (SCREEN_GLOW_INTENSITY[this.tiebaGlowMode] * screenPower - this.tiebaGlow.intensity) * 0.08;

    const bg = scene.background instanceof THREE.Color ? scene.background : skyColor.clone();
    bg.lerp(skyColor, 0.08);
    scene.background = bg;

    this.sunLight.color.lerp(new THREE.Color(solar.sunHex), 0.08);
    this.sunLight.intensity += (sunInt - this.sunLight.intensity) * 0.08;
    this.hemiLight.intensity += (hemiInt - this.hemiLight.intensity) * 0.08;
    this.hemiLight.color.lerp(this.tmpColor.setHex(solar.hemiSkyHex), 0.08);
    this.hemiLight.groundColor.lerp(this.tmpColor.setHex(solar.hemiGroundHex), 0.08);
    const shadow = this.sunLight.shadow as THREE.LightShadow & { intensity?: number };
    if (typeof shadow.intensity === 'number') shadow.intensity += (solar.shadowStrength - shadow.intensity) * 0.08;

    // Grade + haze. Fog colour is the sky colour, so the island's far edge melts into the background.
    // Blackout: grade goes neutral-cold, vignette heavier (the room is lit by one phone)
    const gradeTarget = this.tmpColor.setHex(solar.gradeHex).lerp(BLACKOUT_GRADE, b);
    this.gradeColor.lerp(gradeTarget, 0.08);
    this.vignette += (solar.vignette + 0.16 * b - this.vignette) * 0.08;
    this.fogNearK += (solar.fogNear - this.fogNearK) * 0.05;
    this.fogFarK += (solar.fogFar - this.fogFarK) * 0.05;
    this.fog.color.copy(bg);

    for (const lamp of lamps) {
      lamp.intensity += (lampInt - lamp.intensity) * 0.08;
    }
    const targetShadeEmissive = lampInt > 0.2 ? Math.min(1.2, lampInt * 0.52) : 0;
    for (const shade of lampShades) {
      const mat = shade.material as THREE.MeshStandardMaterial;
      if (mat && 'emissiveIntensity' in mat) {
        mat.emissiveIntensity += (targetShadeEmissive - mat.emissiveIntensity) * 0.08;
      }
    }

    // Subtle avatar tinting so 2D sprites blend into night/dawn mood without going muddy
    const targetTint = b > 0.5 ? new THREE.Color(0xa9b8d6) : new THREE.Color(solar.avatarTintHex);
    this.avatarTintColor.lerp(targetTint, 0.08);

    // Wetness mix (used by P3 cobblestone specular reflection)
    const targetWet = weather === 'rainy' ? 1 : 0;
    this.wetnessMix += (targetWet - this.wetnessMix) * Math.min(1, dt * 1.5);

    // Rain drops animation
    const { xMin, xMax, zMin, zMax, yMin, yMax } = this.particleBounds;
    this.rainGroup.visible = weather === 'rainy';
    if (this.rainGroup.visible) {
      for (const drop of this.rainDrops) {
        drop.position.y -= dt * 9.5;
        drop.position.x -= dt * 1.1;
        if (drop.position.y < yMin) {
          drop.position.y = yMax + Math.random() * 1.5;
          drop.position.x = xMin + Math.random() * (xMax - xMin);
          drop.position.z = zMin + Math.random() * (zMax - zMin);
        }
      }
    }

    // Snow flakes animation
    this.snowGroup.visible = weather === 'snowy';
    if (this.snowGroup.visible) {
      this.snowPhase += dt;
      for (const flake of this.snowFlakes) {
        const sp = Number(flake.userData.speed || 1);
        const ph = Number(flake.userData.phase || 0);
        flake.position.y -= dt * 1.25 * sp;
        flake.position.x += Math.sin(this.snowPhase * 1.4 + ph) * dt * 0.45;
        flake.position.z += Math.cos(this.snowPhase * 1.1 + ph) * dt * 0.25;
        if (flake.position.y < yMin) {
          flake.position.y = yMax + Math.random() * 1.5;
          flake.position.x = xMin + Math.random() * (xMax - xMin);
          flake.position.z = zMin + Math.random() * (zMax - zMin);
        }
      }
    }

    // Single-resident privacy fog
    for (const [roomId, mesh] of this.fogOverlays.entries()) {
      const mat = mesh.material as THREE.MeshBasicMaterial;
      const targetOp = povAllowedRoom && povAllowedRoom !== roomId ? 0.72 : 0;
      mat.opacity += (targetOp - mat.opacity) * 0.12;
      mesh.visible = mat.opacity > 0.02;
    }
  }

  dispose(): void {
    this.rainDrops[0]?.geometry.dispose();
    (this.rainDrops[0]?.material as THREE.Material | undefined)?.dispose();
    this.snowFlakes[0]?.geometry.dispose();
    (this.snowFlakes[0]?.material as THREE.Material | undefined)?.dispose();
    for (const m of this.fogOverlays.values()) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}
