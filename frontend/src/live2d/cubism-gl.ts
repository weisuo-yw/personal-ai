import { ConstantFlag, DynamicFlag, type CubismCoreModel } from './cubism-core';

/** model units -> NDC: ndc = pos * (sx, sy) + (tx, ty) */
export interface FitTransform {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
}

/**
 * Fits the model canvas into a surface of `aspect` (w/h) without stretching: `contain` by height (or by width
 * when the model is wider than the surface), horizontally centred, bottom-aligned (feet / bust on the edge)
 * or centred. Assumes the model origin is the canvas centre, as Cubism's own matrices do.
 */
export function computeFit(canvasW: number, canvasH: number, pixelsPerUnit: number, aspect: number, align: 'bottom' | 'center' = 'bottom', margin = 0.98): FitTransform {
  const ppu = pixelsPerUnit > 0 ? pixelsPerUnit : 1;
  const cw = Math.max(1e-6, canvasW / ppu);
  const ch = Math.max(1e-6, canvasH / ppu);
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  const hFrac = Math.min(1, a / (cw / ch)) * margin;
  const sy = (2 * hFrac) / ch;
  return { sx: sy / a, sy, tx: 0, ty: align === 'bottom' ? -1 + hFrac + (1 - margin) : 0 };
}

/** Framing knobs (structurally the same as Live2DView in ./types, kept local so this file stays dependency-free). */
export interface FitView {
  fit: 'contain' | 'width';
  zoom: number;
  centerX: number | null;
  centerY: number | null;
}

/**
 * computeFit plus the manifest's optional framing. No view = exactly computeFit. With a view:
 *  - fit 'width': the canvas width fills the surface (half-body busts), else the computeFit 'contain' scale
 *  - zoom multiplies that scale
 *  - centerX / centerY (0..1 of the canvas, from its top-left) are placed at the surface centre; without them the
 *    model keeps its bottom edge where computeFit puts it (or stays centred for align 'center')
 * The aspect of the result is always preserved (sx * aspect == sy).
 */
export function computeViewFit(
  canvasW: number,
  canvasH: number,
  pixelsPerUnit: number,
  aspect: number,
  align: 'bottom' | 'center' = 'bottom',
  view: FitView | null | undefined = null,
  margin = 0.98,
): FitTransform {
  if (!view) return computeFit(canvasW, canvasH, pixelsPerUnit, aspect, align, margin);
  const ppu = pixelsPerUnit > 0 ? pixelsPerUnit : 1;
  const cw = Math.max(1e-6, canvasW / ppu);
  const ch = Math.max(1e-6, canvasH / ppu);
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  const zoom = Number.isFinite(view.zoom) && view.zoom > 0 ? view.zoom : 1;
  let sy: number;
  let gap: number;
  if (view.fit === 'width') {
    sy = (2 / cw) * a;
    gap = 0;
  } else {
    sy = computeFit(canvasW, canvasH, pixelsPerUnit, a, align, margin).sy;
    gap = 1 - margin;
  }
  sy *= zoom;
  const sx = sy / a;
  if (view.centerX !== null || view.centerY !== null) {
    const px = ((view.centerX ?? 0.5) - 0.5) * cw;
    const py = (0.5 - (view.centerY ?? 0.5)) * ch;
    return { sx, sy, tx: -px * sx, ty: -py * sy };
  }
  return { sx, sy, tx: 0, ty: align === 'bottom' ? -1 + gap + (ch / 2) * sy : 0 };
}

/** Draw order: sortedIndex[renderOrders[i]] = i, tolerant of duplicates / out-of-range values. */
export function sortDrawOrder(renderOrders: ArrayLike<number>, out: number[] = []): number[] {
  const n = renderOrders.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = i;
  return out.sort((a, b) => renderOrders[a] - renderOrders[b] || a - b);
}

/** Key of a drawable's clip-mask set; drawables with the same key share one mask render. '' = unmasked. */
export function maskKeyOf(masks: ArrayLike<number> | undefined, count: number): string {
  if (!masks || count <= 0) return '';
  const ids: number[] = [];
  for (let i = 0; i < count; i++) ids.push(masks[i]);
  return ids.sort((a, b) => a - b).join(',');
}

const VS = `#version 300 es
in vec2 aPos;
in vec2 aUv;
uniform vec4 uXf;
out vec2 vUv;
void main() {
  vUv = vec2(aUv.x, 1.0 - aUv.y);
  gl_Position = vec4(aPos * uXf.xy + uXf.zw, 0.0, 1.0);
}`;

const FS_MAIN = `#version 300 es
precision mediump float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex;
uniform sampler2D uMask;
uniform float uOpacity;
uniform float uUseMask;
uniform float uInvert;
uniform vec2 uSize;
void main() {
  vec4 c = texture(uTex, vUv);
  c.rgb *= c.a;
  c *= uOpacity;
  if (uUseMask > 0.5) {
    float m = texture(uMask, gl_FragCoord.xy / uSize).a;
    c *= mix(m, 1.0 - m, uInvert);
  }
  o = c;
}`;

const FS_MASK = `#version 300 es
precision mediump float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex;
void main() {
  o = vec4(texture(uTex, vUv).a);
}`;

const VS_FULL = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// scratch holds premultiplied sRGB-encoded colour (as authored); the shared target is an sRGB8_ALPHA8 texture
// that hardware-encodes on write, so write straight-alpha *linear* colour
const FS_RESOLVE = `#version 300 es
precision mediump float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex;
vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
void main() {
  vec4 c = texture(uTex, vUv);
  vec3 rgb = c.a > 0.0001 ? clamp(c.rgb / c.a, 0.0, 1.0) : vec3(0.0);
  o = vec4(toLinear(rgb), c.a);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('createShader failed');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`shader compile failed: ${log ?? ''}`);
  }
  return sh;
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  const p = gl.createProgram();
  if (!p) throw new Error('createProgram failed');
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.bindAttribLocation(p, 0, 'aPos');
  gl.bindAttribLocation(p, 1, 'aUv');
  gl.linkProgram(p);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(p);
    gl.deleteProgram(p);
    throw new Error(`program link failed: ${log ?? ''}`);
  }
  return p;
}

/** Saves the GL state this renderer touches; the returned function puts it back (the host renderer keeps its own). */
export function saveGLState(gl: WebGL2RenderingContext): () => void {
  const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
  const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
  const fb = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const arrayBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null;
  const vp = gl.getParameter(gl.VIEWPORT) as Int32Array;
  const active = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  const tex: Array<WebGLTexture | null> = [];
  for (let u = 0; u < 2; u++) {
    gl.activeTexture(gl.TEXTURE0 + u);
    tex.push(gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null);
  }
  gl.activeTexture(active);
  const enabled = [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE, gl.SCISSOR_TEST, gl.STENCIL_TEST].map((cap) => [cap, gl.isEnabled(cap)] as const);
  const blend = [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map((p) => gl.getParameter(p) as number);
  const colorMask = gl.getParameter(gl.COLOR_WRITEMASK) as boolean[];
  const clear = gl.getParameter(gl.COLOR_CLEAR_VALUE) as Float32Array;
  const flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL) as boolean;
  const premul = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) as boolean;
  return () => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(vp[0], vp[1], vp[2], vp[3]);
    for (const [cap, on] of enabled) (on ? gl.enable : gl.disable).call(gl, cap);
    gl.blendFuncSeparate(blend[0], blend[1], blend[2], blend[3]);
    gl.colorMask(colorMask[0], colorMask[1], colorMask[2], colorMask[3]);
    gl.clearColor(clear[0], clear[1], clear[2], clear[3]);
    for (let u = 0; u < 2; u++) {
      gl.activeTexture(gl.TEXTURE0 + u);
      gl.bindTexture(gl.TEXTURE_2D, tex[u]);
    }
    gl.activeTexture(active);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, arrayBuf);
    gl.useProgram(program);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premul);
  };
}

interface DrawableGL {
  vao: WebGLVertexArrayObject;
  pos: WebGLBuffer;
  uv: WebGLBuffer;
  idx: WebGLBuffer;
  indexCount: number;
  vertexCount: number;
  maskKey: string;
  masks: number[];
}

interface OffscreenTarget {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

type Uniforms = Record<string, WebGLUniformLocation | null>;

function uniformsOf(gl: WebGL2RenderingContext, p: WebGLProgram, names: string[]): Uniforms {
  const u: Uniforms = {};
  for (const n of names) u[n] = gl.getUniformLocation(p, n);
  return u;
}

/**
 * Minimal Cubism 4/5 drawable renderer on WebGL2: masks (clipping, incl. inverted), normal / additive /
 * multiplicative blend, per-drawable opacity, render-order sorting.
 *  - 'direct': draws into whatever framebuffer is bound (the portrait overlay canvas), premultiplied alpha.
 *  - 'resolve': the model is drawn into a private scratch texture (as authored: sRGB-space blending), then
 *    resolved into the *host's* currently bound target (the town renderer's shared sRGB RenderTarget) as
 *    straight-alpha linear colour, so the plane materials need no special blend mode.
 * It never creates a context: it only uses the `gl` it is given, and restores the GL state it touched.
 * Not covered yet: multiply / screen colours (Cubism 4.2 recolour), physics, motions, culling.
 */
export class CubismGLRenderer {
  private readonly drawables: DrawableGL[] = [];
  private readonly textures: WebGLTexture[] = [];
  private mainProg!: WebGLProgram;
  private maskProg!: WebGLProgram;
  private resolveProg: WebGLProgram | null = null;
  private readonly uMain!: Uniforms;
  private readonly uMask!: Uniforms;
  private readonly uResolve: Uniforms | null = null;
  private emptyVao: WebGLVertexArrayObject | null = null;
  private mask: OffscreenTarget | null = null;
  private scratch: OffscreenTarget | null = null;
  private order: number[] = [];
  private lastOrder: Int32Array;
  private disposed = false;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly model: CubismCoreModel,
    sources: TexImageSource[],
    private readonly mode: 'direct' | 'resolve',
  ) {
    const restore = saveGLState(gl);
    try {
      this.mainProg = link(gl, VS, FS_MAIN);
      this.maskProg = link(gl, VS, FS_MASK);
      this.uMain = uniformsOf(gl, this.mainProg, ['uXf', 'uTex', 'uMask', 'uOpacity', 'uUseMask', 'uInvert', 'uSize']);
      this.uMask = uniformsOf(gl, this.maskProg, ['uXf', 'uTex']);
      if (mode === 'resolve') {
        this.resolveProg = link(gl, VS_FULL, FS_RESOLVE);
        this.uResolve = uniformsOf(gl, this.resolveProg, ['uTex']);
        this.emptyVao = gl.createVertexArray();
      }
      for (const src of sources) this.textures.push(this.uploadTexture(src));
      this.buildDrawables();
    } catch (e) {
      this.dispose();
      throw e;
    } finally {
      restore();
    }
    this.lastOrder = new Int32Array(model.drawables.count).fill(-1);
  }

  private uploadTexture(src: TexImageSource): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('createTexture failed');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private buildDrawables(): void {
    const gl = this.gl;
    const d = this.model.drawables;
    for (let i = 0; i < d.count; i++) {
      const vao = gl.createVertexArray();
      const pos = gl.createBuffer();
      const uv = gl.createBuffer();
      const idx = gl.createBuffer();
      if (!vao || !pos || !uv || !idx) throw new Error('GL buffer allocation failed');
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      gl.bufferData(gl.ARRAY_BUFFER, d.vertexPositions[i].byteLength, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, uv);
      gl.bufferData(gl.ARRAY_BUFFER, d.vertexUvs[i], gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, d.indices[i], gl.STATIC_DRAW);
      const maskCount = d.maskCounts[i];
      this.drawables.push({
        vao,
        pos,
        uv,
        idx,
        indexCount: d.indexCounts[i],
        vertexCount: d.vertexCounts[i],
        maskKey: maskKeyOf(d.masks[i], maskCount),
        masks: maskCount > 0 ? Array.from(d.masks[i].subarray(0, maskCount)) : [],
      });
    }
    gl.bindVertexArray(null);
  }

  private ensureTarget(prev: OffscreenTarget | null, w: number, h: number): OffscreenTarget {
    if (prev && prev.w === w && prev.h === h) return prev;
    const gl = this.gl;
    if (prev) this.freeTarget(prev);
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) throw new Error('offscreen target allocation failed');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w, h };
  }

  private freeTarget(t: OffscreenTarget): void {
    this.gl.deleteTexture(t.tex);
    this.gl.deleteFramebuffer(t.fbo);
  }

  private setBlend(flags: number): void {
    const gl = this.gl;
    if (flags & ConstantFlag.BlendAdditive) gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
    else if (flags & ConstantFlag.BlendMultiplicative) gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    else gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private drawGeometry(i: number, textureIndex: number): void {
    const gl = this.gl;
    const dg = this.drawables[i];
    const tex = this.textures[textureIndex];
    if (!tex || dg.indexCount === 0) return;
    gl.bindVertexArray(dg.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, dg.pos);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.model.drawables.vertexPositions[i]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.drawElements(gl.TRIANGLES, dg.indexCount, gl.UNSIGNED_SHORT, 0);
  }

  private renderMask(masks: number[], w: number, h: number, xf: FitTransform): void {
    const gl = this.gl;
    const d = this.model.drawables;
    const target = (this.mask = this.ensureTarget(this.mask, w, h));
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.maskProg);
    gl.uniform4f(this.uMask.uXf, xf.sx, xf.sy, xf.tx, xf.ty);
    gl.uniform1i(this.uMask.uTex, 0);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const m of masks) this.drawGeometry(m, d.textureIndices[m]);
  }

  /**
   * Draws the model (call after model.update()). `w` x `h` is the target size in pixels, `aspect` the w/h the
   * result is displayed at (see computeViewFit; `view` = optional manifest framing). Throws if the context is lost;
   * the caller falls back silently.
   */
  render(w: number, h: number, aspect: number, align: 'bottom' | 'center' = 'bottom', view: FitView | null = null): void {
    const gl = this.gl;
    if (this.disposed) return;
    if (gl.isContextLost()) throw new Error('webgl context lost');
    const width = Math.max(1, Math.round(w));
    const height = Math.max(1, Math.round(h));
    const restore = saveGLState(gl);
    try {
      const outFb = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
      const outVp = gl.getParameter(gl.VIEWPORT) as Int32Array;
      let drawFb = outFb;
      if (this.mode === 'resolve') {
        this.scratch = this.ensureTarget(this.scratch, width, height);
        drawFb = this.scratch.fbo;
      }
      const info = this.model.canvasinfo;
      const xf = computeViewFit(info.CanvasWidth, info.CanvasHeight, info.PixelsPerUnit, aspect, align, view);
      const d = this.model.drawables;

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.colorMask(true, true, true, true);
      gl.enable(gl.BLEND);

      gl.bindFramebuffer(gl.FRAMEBUFFER, drawFb);
      gl.viewport(0, 0, width, height);
      if (this.mode === 'resolve') {
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }

      let resort = this.order.length !== d.count;
      for (let i = 0; i < d.count && !resort; i++) if (this.lastOrder[i] !== d.renderOrders[i]) resort = true;
      if (resort) {
        this.order = sortDrawOrder(d.renderOrders, this.order);
        this.lastOrder.set(d.renderOrders);
      }

      gl.useProgram(this.mainProg);
      gl.uniform4f(this.uMain.uXf, xf.sx, xf.sy, xf.tx, xf.ty);
      gl.uniform1i(this.uMain.uTex, 0);
      gl.uniform1i(this.uMain.uMask, 1);
      gl.uniform2f(this.uMain.uSize, width, height);

      let currentMask = '';
      let maskReady = false;
      for (const i of this.order) {
        const dg = this.drawables[i];
        if (!(d.dynamicFlags[i] & DynamicFlag.IsVisible) || d.opacities[i] <= 0 || dg.vertexCount === 0) continue;
        const masked = dg.maskKey !== '';
        if (masked && (!maskReady || currentMask !== dg.maskKey)) {
          this.renderMask(dg.masks, width, height, xf);
          currentMask = dg.maskKey;
          maskReady = true;
          gl.bindFramebuffer(gl.FRAMEBUFFER, drawFb);
          gl.viewport(0, 0, width, height);
          gl.useProgram(this.mainProg);
        }
        this.setBlend(d.constantFlags[i]);
        gl.uniform1f(this.uMain.uOpacity, d.opacities[i]);
        gl.uniform1f(this.uMain.uUseMask, masked ? 1 : 0);
        gl.uniform1f(this.uMain.uInvert, d.constantFlags[i] & ConstantFlag.IsInvertedMask ? 1 : 0);
        if (masked && this.mask) {
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, this.mask.tex);
          gl.activeTexture(gl.TEXTURE0);
        }
        this.drawGeometry(i, d.textureIndices[i]);
      }

      if (this.mode === 'resolve' && this.scratch && this.resolveProg) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, outFb);
        gl.viewport(outVp[0], outVp[1], outVp[2], outVp[3]);
        gl.disable(gl.BLEND);
        gl.useProgram(this.resolveProg);
        gl.bindVertexArray(this.emptyVao);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.scratch.tex);
        gl.uniform1i(this.uResolve!.uTex, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    } finally {
      restore();
    }
  }

  /** Frees every GL object it created (safe to call twice; tolerates a lost context). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    for (const dg of this.drawables) {
      gl.deleteVertexArray(dg.vao);
      gl.deleteBuffer(dg.pos);
      gl.deleteBuffer(dg.uv);
      gl.deleteBuffer(dg.idx);
    }
    this.drawables.length = 0;
    for (const t of this.textures) gl.deleteTexture(t);
    this.textures.length = 0;
    if (this.mask) this.freeTarget(this.mask);
    if (this.scratch) this.freeTarget(this.scratch);
    this.mask = this.scratch = null;
    if (this.mainProg) gl.deleteProgram(this.mainProg);
    if (this.maskProg) gl.deleteProgram(this.maskProg);
    if (this.resolveProg) gl.deleteProgram(this.resolveProg);
    if (this.emptyVao) gl.deleteVertexArray(this.emptyVao);
  }
}
