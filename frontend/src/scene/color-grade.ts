import * as THREE from 'three';

/**
 * Final screen grade: one full-screen triangle multiplied onto the canvas (dst = dst * src). It never samples the
 * frame, so it needs no render target or extra copy: a single cheap fragment per pixel, ~0.05 ms at 1440p.
 *
 *   - colour: warm at dawn / golden hour, cool blue at night (EnvironmentController.gradeColor);
 *   - vignette: soft corner falloff that pulls the eye to the middle of the diorama.
 *
 * Multiply blending can only darken, so every channel stays <= 1 and the daytime grade is nearly white.
 */
export class ColorGrade {
  enabled = true;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly material: THREE.ShaderMaterial;
  private readonly mesh: THREE.Mesh;
  private readonly size = new THREE.Vector2();

  constructor() {
    const geo = new THREE.BufferGeometry();
    // One oversized triangle covers the viewport without a diagonal seam
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTint: { value: new THREE.Color(1, 1, 1) },
        uVignette: { value: 0.2 },
        uAspect: { value: 16 / 9 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = position.xy * 0.5 + 0.5;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTint;
        uniform float uVignette;
        uniform float uAspect;
        varying vec2 vUv;
        void main() {
          // Elliptical falloff that follows the screen shape, starting well outside the centre
          vec2 p = (vUv - 0.5) * vec2(mix(1.0, uAspect, 0.5), 1.0);
          float r = length(p);
          float v = 1.0 - uVignette * smoothstep(0.32, 0.95, r);
          gl_FragColor = vec4(uTint * v, 1.0);
        }
      `,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.DstColorFactor,
      blendDst: THREE.ZeroFactor,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  /** Draws the grade over whatever is on the canvas now (call after the frame's last scene render). */
  render(renderer: THREE.WebGLRenderer, tint: THREE.Color, vignette: number): void {
    if (!this.enabled) return;
    // Pure white and no vignette would be a no-op draw
    if (vignette < 0.005 && tint.r > 0.998 && tint.g > 0.998 && tint.b > 0.998) return;
    renderer.getSize(this.size);
    const u = this.material.uniforms;
    (u.uTint.value as THREE.Color).copy(tint);
    u.uVignette.value = vignette;
    u.uAspect.value = this.size.x / Math.max(1, this.size.y);
    const prevAutoClear = renderer.autoClear;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevShadowNeeds = renderer.shadowMap.needsUpdate;
    renderer.autoClear = false;
    // This scene has no lights or casters: keep three from re-rendering the shadow maps for it
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = false;
    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    renderer.shadowMap.needsUpdate = prevShadowNeeds;
    renderer.autoClear = prevAutoClear;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
