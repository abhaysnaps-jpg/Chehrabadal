import type {
  FaceSlotBinding,
  NormalizedLandmark,
  SwapSettings,
  ViewMode,
} from '../types/studio';
import type { ColorStats } from './colorMatcher';
import { computeFaceExpressionState, type FaceMeshTopology } from './faceMeshTopology';

const BG_VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = a_uv;
}`;

const BG_FRAGMENT_SHADER = `#version 300 es
precision mediump float;
uniform sampler2D u_targetTex;
in vec2 v_uv;
out vec4 outColor;
void main() {
  outColor = texture(u_targetTex, v_uv);
}`;

const FACE_VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
in float a_edgeAlpha;
in vec2 a_regionWeights;
out vec2 v_uv;
out float v_edgeAlpha;
out vec2 v_regionWeights;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = a_uv;
  v_edgeAlpha = a_edgeAlpha;
  v_regionWeights = a_regionWeights;
}`;

const FACE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D u_sourceTex;
uniform sampler2D u_maskTex;
uniform sampler2D u_targetTex;
uniform vec2 u_resolution;
uniform vec2 u_faceBlurUv;
uniform vec2 u_srcBlurUv;
uniform float u_splitX;
uniform float u_opacity;
uniform float u_feather;
uniform float u_colorMatch;
uniform float u_lightingMatch;
uniform float u_expressionTransfer;
uniform float u_expressionIntensity;
uniform float u_mouthOpenCut;
uniform float u_eyeBlinkBlend;
uniform float u_brightness;
uniform float u_warmth;
uniform float u_showMaskTint;
uniform vec3 u_srcMean;
uniform vec3 u_srcStd;
uniform vec3 u_dstMean;
uniform vec3 u_dstStd;

in vec2 v_uv;
in float v_edgeAlpha;
in vec2 v_regionWeights;
out vec4 outColor;

vec3 rgbToYCbCr(vec3 c) {
  float y  =  0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
  float cb = -0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b;
  float cr =  0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b;
  return vec3(y, cb, cr);
}

vec3 yCbCrToRgb(vec3 ycc) {
  float r = ycc.x + 1.402 * ycc.z;
  float g = ycc.x - 0.344136 * ycc.y - 0.714136 * ycc.z;
  float b = ycc.x + 1.772 * ycc.y;
  return clamp(vec3(r, g, b), 0.0, 1.0);
}

void main() {
  float screenX = gl_FragCoord.x / max(1.0, u_resolution.x);
  if (screenX < u_splitX) {
    discard;
  }

  vec2 screenUv = vec2(
    screenX,
    1.0 - gl_FragCoord.y / max(1.0, u_resolution.y)
  );

  vec4 texColor = texture(u_sourceTex, v_uv);
  float userMask = texture(u_maskTex, v_uv).r;
  vec3 dstRgb = texture(u_targetTex, screenUv).rgb;

  // Wide 13-tap dual-ring illumination field on target face so tattoos, brows & wrinkles average cleanly out
  vec2 d1 = u_faceBlurUv;
  vec2 d2 = vec2(-u_faceBlurUv.x, u_faceBlurUv.y);
  vec2 d3 = vec2(u_faceBlurUv.x * 1.35, 0.0);
  vec2 d4 = vec2(0.0, u_faceBlurUv.y * 1.35);
  vec2 d5 = u_faceBlurUv * 0.52;
  vec2 d6 = vec2(-u_faceBlurUv.x, u_faceBlurUv.y) * 0.52;
  vec3 dstWideRgb = (
    dstRgb +
    texture(u_targetTex, clamp(screenUv + d1, 0.001, 0.999)).rgb +
    texture(u_targetTex, clamp(screenUv - d1, 0.001, 0.999)).rgb +
    texture(u_targetTex, clamp(screenUv + d2, 0.001, 0.999)).rgb +
    texture(u_targetTex, clamp(screenUv - d2, 0.001, 0.999)).rgb +
    texture(u_targetTex, clamp(screenUv + d3, 0.001, 0.999)).rgb +
    texture(u_targetTex, clamp(screenUv - d3, 0.001, 0.999)).rgb +
    texture(u_targetTex, clamp(screenUv + d4, 0.001, 0.999)).rgb +
    texture(u_targetTex, clamp(screenUv - d4, 0.001, 0.999)).rgb +
    texture(u_targetTex, clamp(screenUv + d5, 0.001, 0.999)).rgb +
    texture(u_targetTex, clamp(screenUv - d5, 0.001, 0.999)).rgb +
    texture(u_targetTex, clamp(screenUv + d6, 0.001, 0.999)).rgb +
    texture(u_targetTex, clamp(screenUv - d6, 0.001, 0.999)).rgb
  ) / 13.0;

  vec2 sd1 = u_srcBlurUv;
  vec2 sd2 = vec2(-u_srcBlurUv.x, u_srcBlurUv.y);
  vec2 sd3 = vec2(u_srcBlurUv.x * 1.35, 0.0);
  vec2 sd4 = vec2(0.0, u_srcBlurUv.y * 1.35);
  vec3 srcWideRgb = (
    texColor.rgb +
    texture(u_sourceTex, clamp(v_uv + sd1, 0.001, 0.999)).rgb +
    texture(u_sourceTex, clamp(v_uv - sd1, 0.001, 0.999)).rgb +
    texture(u_sourceTex, clamp(v_uv + sd2, 0.001, 0.999)).rgb +
    texture(u_sourceTex, clamp(v_uv - sd2, 0.001, 0.999)).rgb +
    texture(u_sourceTex, clamp(v_uv + sd3, 0.001, 0.999)).rgb +
    texture(u_sourceTex, clamp(v_uv - sd3, 0.001, 0.999)).rgb +
    texture(u_sourceTex, clamp(v_uv + sd4, 0.001, 0.999)).rgb +
    texture(u_sourceTex, clamp(v_uv - sd4, 0.001, 0.999)).rgb
  ) / 9.0;

  vec3 colYcc = rgbToYCbCr(texColor.rgb);
  vec3 srcWideYcc = rgbToYCbCr(srcWideRgb);
  vec3 dstYcc = rgbToYCbCr(dstRgb);
  vec3 dstWideYcc = rgbToYCbCr(dstWideRgb);

  vec3 srcMeanYcc = rgbToYCbCr(u_srcMean);
  vec3 dstMeanYcc = rgbToYCbCr(u_dstMean);

  float srcLumaStd = max(0.06, 0.299 * u_srcStd.r + 0.587 * u_srcStd.g + 0.114 * u_srcStd.b);
  float dstLumaStd = max(0.06, 0.299 * u_dstStd.r + 0.587 * u_dstStd.g + 0.114 * u_dstStd.b);
  float lumaGain = clamp(dstLumaStd / srcLumaStd, 0.72, 1.36);

  // Identity-preserving skin luminance transfer with eye sclera & highlight protection
  float eyeProtect = 1.0 - 0.55 * v_regionWeights.y;
  float globalMatchedY = (colYcc.x - srcMeanYcc.x) * lumaGain + dstMeanYcc.x;
  float cbDelta = clamp(dstMeanYcc.y - srcMeanYcc.y, -0.14, 0.14) * mix(1.0, 0.55, v_regionWeights.y);
  float crDelta = clamp(dstMeanYcc.z - srcMeanYcc.z, -0.14, 0.14) * mix(1.0, 0.55, v_regionWeights.y);
  float globalMatchedCb = colYcc.y + cbDelta;
  float globalMatchedCr = colYcc.z + crDelta;

  // Smooth directional spotlight/shadow transfer (prevents copying target tattoos/eyebrows/stubble)
  float dstLightField = clamp(dstWideYcc.x - dstMeanYcc.x, -0.22, 0.22);
  float srcLightField = clamp(srcWideYcc.x - srcMeanYcc.x, -0.20, 0.20);
  float lightDelta = (dstLightField - srcLightField * 0.55) * eyeProtect;
  float subtleCrease = clamp(dstYcc.x - dstWideYcc.x, -0.08, 0.08) * u_expressionTransfer * 0.14 * (1.0 - v_regionWeights.y);
  float relitY = globalMatchedY + lightDelta * 0.72 + subtleCrease;

  float finalY = mix(globalMatchedY, relitY, u_lightingMatch);

  // Gentle ambient color temperature wrap from target wide illumination field
  float localCb = globalMatchedCb + clamp(dstWideYcc.y - dstMeanYcc.y, -0.07, 0.07) * 0.65 * eyeProtect;
  float localCr = globalMatchedCr + clamp(dstWideYcc.z - dstMeanYcc.z, -0.07, 0.07) * 0.65 * eyeProtect;
  float matchedCb = mix(globalMatchedCb, localCb, u_lightingMatch * 0.65);
  float matchedCr = mix(globalMatchedCr, localCr, u_lightingMatch * 0.65);

  vec3 matchedRgb = yCbCrToRgb(vec3(
    clamp(finalY, 0.0, 1.0),
    mix(colYcc.y, matchedCb, u_colorMatch),
    mix(colYcc.z, matchedCr, u_colorMatch)
  ));

  vec3 col = mix(texColor.rgb, matchedRgb, max(u_colorMatch, u_lightingMatch * 0.5));

  col += vec3(u_brightness);
  col.r += u_warmth;
  col.b -= u_warmth;
  col = clamp(col, 0.0, 1.0);

  // Smooth boundary feathering + dynamic mouth/blink adaptation
  float featherWidth = mix(0.12, 0.94, u_feather);
  float edgeBlend = smoothstep(0.0, featherWidth, v_edgeAlpha);

  // Converge perimeter lighting cleanly to target pixel to eliminate sticker seams
  float borderConvergence = (1.0 - edgeBlend) * 0.68;
  col = mix(col, dstRgb, borderConvergence);

  float baseAlpha = edgeBlend * u_opacity;
  float mouthAlpha = 1.0 - v_regionWeights.x * u_mouthOpenCut;
  float eyeAlpha = 1.0 - v_regionWeights.y * u_eyeBlinkBlend;
  float finalAlpha = baseAlpha * userMask * clamp(mouthAlpha, 0.0, 1.0) * clamp(eyeAlpha, 0.2, 1.0);

  if (u_showMaskTint > 0.5 && userMask < 0.95 && v_edgeAlpha > 0.05) {
    float maskOverlayAlpha = (1.0 - userMask) * 0.48;
    outColor = vec4(mix(col, vec3(0.92, 0.24, 0.24), 0.85), max(finalAlpha, maskOverlayAlpha));
    return;
  }

  outColor = vec4(col, finalAlpha);
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create WebGL shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${info}`);
  }
  return shader;
}

function createProgram(
  gl: WebGL2RenderingContext,
  vsSource: string,
  fsSource: string
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Failed to create WebGL program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Program link error: ${info}`);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return prog;
}

export class WebGLFaceSwapRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;

  private bgProgram: WebGLProgram;
  private bgVao: WebGLVertexArrayObject;
  private targetTexture: WebGLTexture;

  private faceProgram: WebGLProgram;
  private faceVao: WebGLVertexArrayObject;
  private faceBuffer: WebGLBuffer;
  private sourceTextures = new Map<string, WebGLTexture>();
  private sourceAspects = new Map<string, number>();
  private maskTexture: WebGLTexture;
  private uploadedMaskVersion = -1;

  private vertexStaging = new Float32Array(0);

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      throw new Error('WebGL2 is required for GPU face swapping');
    }
    this.gl = gl;

    this.bgProgram = createProgram(gl, BG_VERTEX_SHADER, BG_FRAGMENT_SHADER);
    const bgVao = gl.createVertexArray();
    if (!bgVao) throw new Error('Failed to create background VAO');
    this.bgVao = bgVao;

    const bgBuf = gl.createBuffer();
    gl.bindVertexArray(bgVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
    const quadVerts = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
      -1,  1, 0, 0,
      -1,  1, 0, 0,
       1, -1, 1, 1,
       1,  1, 1, 0,
    ]);
    gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);

    const bgPosLoc = gl.getAttribLocation(this.bgProgram, 'a_pos');
    const bgUvLoc = gl.getAttribLocation(this.bgProgram, 'a_uv');
    gl.enableVertexAttribArray(bgPosLoc);
    gl.vertexAttribPointer(bgPosLoc, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(bgUvLoc);
    gl.vertexAttribPointer(bgUvLoc, 2, gl.FLOAT, false, 16, 8);

    this.faceProgram = createProgram(gl, FACE_VERTEX_SHADER, FACE_FRAGMENT_SHADER);
    const faceVao = gl.createVertexArray();
    const faceBuf = gl.createBuffer();
    if (!faceVao || !faceBuf) throw new Error('Failed to create face mesh buffers');
    this.faceVao = faceVao;
    this.faceBuffer = faceBuf;

    gl.bindVertexArray(faceVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, faceBuf);

    // Stride = 7 floats * 4 bytes = 28 bytes (pos.xy, uv.xy, edgeAlpha, regionWeights.xy)
    const fPosLoc = gl.getAttribLocation(this.faceProgram, 'a_pos');
    const fUvLoc = gl.getAttribLocation(this.faceProgram, 'a_uv');
    const fEdgeLoc = gl.getAttribLocation(this.faceProgram, 'a_edgeAlpha');
    const fRegionLoc = gl.getAttribLocation(this.faceProgram, 'a_regionWeights');
    gl.enableVertexAttribArray(fPosLoc);
    gl.vertexAttribPointer(fPosLoc, 2, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(fUvLoc);
    gl.vertexAttribPointer(fUvLoc, 2, gl.FLOAT, false, 28, 8);
    gl.enableVertexAttribArray(fEdgeLoc);
    gl.vertexAttribPointer(fEdgeLoc, 1, gl.FLOAT, false, 28, 16);
    gl.enableVertexAttribArray(fRegionLoc);
    gl.vertexAttribPointer(fRegionLoc, 2, gl.FLOAT, false, 28, 20);

    gl.bindVertexArray(null);

    this.targetTexture = this.createConfiguredTexture();
    this.maskTexture = this.createConfiguredTexture();

    gl.bindTexture(gl.TEXTURE_2D, this.maskTexture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([255, 255, 255, 255])
    );
  }

  public getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  private createConfiguredTexture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to create WebGL texture');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  /**
   * Registers or updates a named source face texture in the GPU texture pool
   * so multiple unique source portraits can be swapped simultaneously in one render pass.
   */
  public registerSourceImage(
    sourceId: string,
    image: HTMLImageElement | HTMLCanvasElement
  ): void {
    const gl = this.gl;
    let tex = this.sourceTextures.get(sourceId);
    if (!tex) {
      tex = this.createConfiguredTexture();
      this.sourceTextures.set(sourceId, tex);
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    const w = image instanceof HTMLImageElement ? image.naturalWidth || image.width : image.width;
    const h = image instanceof HTMLImageElement ? image.naturalHeight || image.height : image.height;
    this.sourceAspects.set(sourceId, Math.max(1, w) / Math.max(1, h));
  }

  public hasRegisteredSource(sourceId: string): boolean {
    return this.sourceTextures.has(sourceId);
  }

  public syncMaskCanvas(maskCanvas: HTMLCanvasElement, version: number): void {
    if (this.uploadedMaskVersion === version) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.maskTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas);
    this.uploadedMaskVersion = version;
  }

  public resize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, w, h);
  }

  public renderFrame(params: {
    video: TexImageSource;
    targetFaces: NormalizedLandmark[][];
    /** Per-target-face source binding (null skips swapping that specific face index) */
    faceBindings: Array<FaceSlotBinding | null>;
    settings: SwapSettings;
    dstColorStatsList: ColorStats[];
    viewMode: ViewMode;
    splitRatio: number;
    showMaskTint?: boolean;
  }): void {
    const {
      video,
      targetFaces,
      faceBindings,
      settings,
      dstColorStatsList,
      viewMode,
      splitRatio,
      showMaskTint = false,
    } = params;

    const gl = this.gl;

    gl.disable(gl.BLEND);
    gl.useProgram(this.bgProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.targetTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    gl.uniform1i(gl.getUniformLocation(this.bgProgram, 'u_targetTex'), 0);

    gl.bindVertexArray(this.bgVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    if (viewMode === 'original' || targetFaces.length === 0) {
      gl.bindVertexArray(null);
      return;
    }

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.faceProgram);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTexture);
    gl.uniform1i(gl.getUniformLocation(this.faceProgram, 'u_maskTex'), 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.targetTexture);
    gl.uniform1i(gl.getUniformLocation(this.faceProgram, 'u_targetTex'), 2);

    gl.uniform2f(
      gl.getUniformLocation(this.faceProgram, 'u_resolution'),
      this.canvas.width,
      this.canvas.height
    );
    gl.uniform1f(
      gl.getUniformLocation(this.faceProgram, 'u_splitX'),
      viewMode === 'split' ? splitRatio : -1.0
    );
    gl.uniform1f(gl.getUniformLocation(this.faceProgram, 'u_opacity'), settings.opacity / 100);
    gl.uniform1f(gl.getUniformLocation(this.faceProgram, 'u_feather'), settings.feather / 100);
    gl.uniform1f(
      gl.getUniformLocation(this.faceProgram, 'u_colorMatch'),
      settings.colorMatch / 100
    );
    gl.uniform1f(
      gl.getUniformLocation(this.faceProgram, 'u_lightingMatch'),
      (settings.lightingMatch ?? 78) / 100
    );
    const exprAmount = (settings.expressionTransfer ?? 86) / 100;
    const exprIntensity = Math.min(1, Math.max(0, (settings.expressionIntensity ?? 35) / 100));
    gl.uniform1f(gl.getUniformLocation(this.faceProgram, 'u_expressionTransfer'), exprAmount);
    gl.uniform1f(gl.getUniformLocation(this.faceProgram, 'u_expressionIntensity'), exprIntensity);
    gl.uniform1f(
      gl.getUniformLocation(this.faceProgram, 'u_brightness'),
      settings.brightness / 150
    );
    gl.uniform1f(gl.getUniformLocation(this.faceProgram, 'u_warmth'), settings.warmth / 200);
    gl.uniform1f(
      gl.getUniformLocation(this.faceProgram, 'u_showMaskTint'),
      showMaskTint ? 1.0 : 0.0
    );

    const overallScale = settings.scale / 100;
    const jawFactor = settings.jawScale / 100;
    const cropFraction = settings.foreheadCrop / 100;
    const dstAspect = this.canvas.width / Math.max(1, this.canvas.height);

    for (let faceIdx = 0; faceIdx < targetFaces.length; faceIdx++) {
      const binding = faceBindings[faceIdx];
      if (!binding) continue;

      const sourceTex = this.sourceTextures.get(binding.sourceId);
      if (!sourceTex) continue;

      const dstLandmarks = targetFaces[faceIdx];
      if (!dstLandmarks || dstLandmarks.length < 468) continue;

      const { sourceLandmarks, topology, srcColorStats } = binding;
      const triCount = topology.triangleCount;
      const neededFloats = triCount * 3 * 7;
      if (this.vertexStaging.length !== neededFloats) {
        this.vertexStaging = new Float32Array(neededFloats);
      }

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTex);
      gl.uniform1i(gl.getUniformLocation(this.faceProgram, 'u_sourceTex'), 0);

      gl.uniform3fv(gl.getUniformLocation(this.faceProgram, 'u_srcMean'), srcColorStats.mean);
      gl.uniform3fv(gl.getUniformLocation(this.faceProgram, 'u_srcStd'), srcColorStats.std);

      const dstStats = dstColorStatsList[faceIdx] || srcColorStats;
      gl.uniform3fv(gl.getUniformLocation(this.faceProgram, 'u_dstMean'), dstStats.mean);
      gl.uniform3fv(gl.getUniformLocation(this.faceProgram, 'u_dstStd'), dstStats.std);

      let cx = 0;
      let cy = 0;
      let minX = 1;
      let maxX = 0;
      let minY = 1;
      let maxY = 0;

      for (let i = 0; i < 468; i++) {
        const lm = dstLandmarks[i];
        cx += lm.x;
        cy += lm.y;
        if (lm.x < minX) minX = lm.x;
        if (lm.x > maxX) maxX = lm.x;
        if (lm.y < minY) minY = lm.y;
        if (lm.y > maxY) maxY = lm.y;
      }
      cx /= 468;
      cy /= 468;

      const faceW = Math.max(0.01, maxX - minX);
      const faceH = Math.max(0.01, maxY - minY);
      const shiftX = (settings.offsetX / 100) * faceW;
      const shiftY = (settings.offsetY / 100) * faceH;

      // Wide illumination field radii so high-frequency target features do not bleed into lighting map
      gl.uniform2f(
        gl.getUniformLocation(this.faceProgram, 'u_faceBlurUv'),
        Math.max(0.02, faceW * 0.24),
        Math.max(0.02, faceH * 0.22)
      );
      gl.uniform2f(
        gl.getUniformLocation(this.faceProgram, 'u_srcBlurUv'),
        0.085,
        0.085
      );

      const expr = computeFaceExpressionState(dstLandmarks);
      const mouthCutFactor = settings.preserveInnerMouth
        ? Math.min(1, Math.max(0, (expr.mouthOpenRatio - 0.012) / 0.022))
        : 0;
      const blinkRamp = expr.blinkFactor > 0.48 ? (expr.blinkFactor - 0.48) / 0.52 : 0;
      const eyeBlinkBlend = exprAmount * Math.pow(Math.min(1, blinkRamp), 1.1) * 0.68;

      gl.uniform1f(gl.getUniformLocation(this.faceProgram, 'u_mouthOpenCut'), mouthCutFactor);
      gl.uniform1f(gl.getUniformLocation(this.faceProgram, 'u_eyeBlinkBlend'), eyeBlinkBlend);

      // Similarity transform from source eye-line to target eye-line in metric aspect-corrected space
      const srcAspect = this.sourceAspects.get(binding.sourceId) ?? 1;
      const sLx = (sourceLandmarks[33].x + sourceLandmarks[133].x) * 0.5 * srcAspect;
      const sLy = (sourceLandmarks[33].y + sourceLandmarks[133].y) * 0.5;
      const sRx = (sourceLandmarks[263].x + sourceLandmarks[362].x) * 0.5 * srcAspect;
      const sRy = (sourceLandmarks[263].y + sourceLandmarks[362].y) * 0.5;

      const dLx = (dstLandmarks[33].x + dstLandmarks[133].x) * 0.5 * dstAspect;
      const dLy = (dstLandmarks[33].y + dstLandmarks[133].y) * 0.5;
      const dRx = (dstLandmarks[263].x + dstLandmarks[362].x) * 0.5 * dstAspect;
      const dRy = (dstLandmarks[263].y + dstLandmarks[362].y) * 0.5;

      const sMidX = (sLx + sRx) * 0.5;
      const sMidY = (sLy + sRy) * 0.5;
      const dMidX = (dLx + dRx) * 0.5;
      const dMidY = (dLy + dRy) * 0.5;

      const sVecX = sRx - sLx;
      const sVecY = sRy - sLy;
      const dVecX = dRx - dLx;
      const dVecY = dRy - dLy;

      const sEyeSpan = Math.max(1e-4, Math.hypot(sVecX, sVecY));
      const dEyeSpan = Math.max(1e-4, Math.hypot(dVecX, dVecY));
      const simScale = dEyeSpan / sEyeSpan;
      const deltaAngle = Math.atan2(dVecY, dVecX) - Math.atan2(sVecY, sVecX);

      const cosA = Math.cos(deltaAngle) * simScale;
      const sinA = Math.sin(deltaAngle) * simScale;
      const absYaw = Math.abs(expr.headYaw);
      const absPitch = Math.abs(expr.headPitch);
      // Dampen rigid structural pull during 3D turns, tilts, laughs, or blinks so target expressions stay 100% intact
      const poseDamp = Math.max(
        0,
        1 - Math.min(1, absYaw * 1.85 + absPitch * 1.45 + expr.mouthOpenRatio * 12 + expr.blinkFactor * 0.65)
      );
      const geomStrength = exprIntensity * 0.18 * poseDamp;

      let ptr = 0;
      const tris = topology.triangles;
      const mouthFlags = topology.innerMouthFlags;
      const alphas = topology.baseEdgeAlphas;
      const outerMask = topology.outerRingMask;
      const mouthWeights = topology.innerMouthVertexWeights;
      const eyeWeights = topology.eyeRegionWeights;

      for (let t = 0; t < triCount; t++) {
        const isMouthTri = settings.preserveInnerMouth && mouthFlags[t] === 1 && mouthCutFactor > 0.12;
        for (let k = 0; k < 3; k++) {
          const vIdx = tris[t * 3 + k];
          const srcLm = sourceLandmarks[vIdx];
          const dstLm = dstLandmarks[vIdx];

          let targetX = dstLm.x;
          let targetY = dstLm.y;
          const eWeight = eyeWeights?.[vIdx] ?? 0;
          const mVertexWeight = mouthWeights?.[vIdx] ?? 0;

          if (geomStrength > 0.005 && alphas[vIdx] > 0.72 && eWeight < 0.05 && mVertexWeight < 0.05) {
            const relSx = srcLm.x * srcAspect - sMidX;
            const relSy = srcLm.y - sMidY;
            const mappedX = (dMidX + relSx * cosA - relSy * sinA) / Math.max(0.01, dstAspect);
            const mappedY = dMidY + relSx * sinA + relSy * cosA;
            const vertexExprWeight = geomStrength * alphas[vIdx];
            targetX = dstLm.x + (mappedX - dstLm.x) * vertexExprWeight;
            targetY = dstLm.y + (mappedY - dstLm.y) * vertexExprWeight;
          }

          let dx = cx + (targetX - cx) * overallScale + shiftX;
          let dy = cy + (targetY - cy) * overallScale + shiftY;

          if (jawFactor !== 1 && outerMask[vIdx]) {
            const centerX = cx + shiftX;
            const centerY = cy + shiftY;
            dx = centerX + (dx - centerX) * jawFactor;
            dy = centerY + (dy - centerY) * jawFactor;
          }

          let edgeAlpha = alphas[vIdx];
          const mWeight = isMouthTri ? Math.max(0.85, mouthWeights?.[vIdx] ?? 1) : (mouthWeights?.[vIdx] ?? 0);

          if (cropFraction > 0.01 && edgeAlpha > 0) {
            const relY = (dstLm.y - minY) / faceH;
            if (relY < cropFraction) {
              const cropFactor = Math.max(0, relY / cropFraction);
              edgeAlpha *= cropFactor * cropFactor;
            }
          }

          // Pose-aware edge occlusion on 3/4 head turns so far cheek tucks behind target contour
          if (Math.abs(expr.headYaw) > 0.16 && edgeAlpha > 0) {
            const relX = (dstLm.x - cx) / Math.max(0.01, faceW * 0.5);
            const occludedSide = expr.headYaw > 0 ? relX : -relX;
            if (occludedSide > 0.52) {
              const yawStrength = Math.min(1, (Math.abs(expr.headYaw) - 0.16) / 0.55);
              const edgeFade = Math.min(1, (occludedSide - 0.52) / 0.48);
              edgeAlpha *= 1 - yawStrength * edgeFade * 0.72;
            }
          }

          this.vertexStaging[ptr++] = dx * 2 - 1;
          this.vertexStaging[ptr++] = 1 - dy * 2;
          this.vertexStaging[ptr++] = srcLm.x;
          this.vertexStaging[ptr++] = srcLm.y;
          this.vertexStaging[ptr++] = edgeAlpha;
          this.vertexStaging[ptr++] = mWeight;
          this.vertexStaging[ptr++] = eWeight;
        }
      }

      gl.bindVertexArray(this.faceVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.faceBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, this.vertexStaging, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, triCount * 3);
    }

    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  public dispose(): void {
    const gl = this.gl;
    gl.deleteTexture(this.targetTexture);
    for (const tex of this.sourceTextures.values()) {
      gl.deleteTexture(tex);
    }
    this.sourceTextures.clear();
    this.sourceAspects.clear();
    gl.deleteTexture(this.maskTexture);
    gl.deleteBuffer(this.faceBuffer);
    gl.deleteVertexArray(this.faceVao);
    gl.deleteVertexArray(this.bgVao);
    gl.deleteProgram(this.faceProgram);
    gl.deleteProgram(this.bgProgram);
  }
}

export function drawMeshOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  targetFaces: NormalizedLandmark[][],
  faceBindings: Array<FaceSlotBinding | null>,
  fallbackTopology: FaceMeshTopology | null
): void {
  if (targetFaces.length === 0) return;

  ctx.save();
  ctx.lineWidth = 0.8;

  for (let faceIdx = 0; faceIdx < targetFaces.length; faceIdx++) {
    const binding = faceBindings[faceIdx];
    const topology = binding?.topology || fallbackTopology;
    const landmarks = targetFaces[faceIdx];
    if (!topology || !landmarks || landmarks.length < 468) continue;

    ctx.strokeStyle = binding ? 'rgba(59, 130, 246, 0.55)' : 'rgba(148, 163, 184, 0.25)';
    ctx.beginPath();

    const tris = topology.triangles;
    for (let t = 0; t < topology.triangleCount; t++) {
      const a = landmarks[tris[t * 3]];
      const b = landmarks[tris[t * 3 + 1]];
      const c = landmarks[tris[t * 3 + 2]];
      ctx.moveTo(a.x * width, a.y * height);
      ctx.lineTo(b.x * width, b.y * height);
      ctx.lineTo(c.x * width, c.y * height);
      ctx.closePath();
    }
    ctx.stroke();

    const topLm = landmarks[10];
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.fillStyle = binding ? '#60a5fa' : '#94a3b8';
    ctx.fillText(
      binding ? `Face #${faceIdx + 1}` : `Face #${faceIdx + 1} (Original)`,
      topLm.x * width - 26,
      Math.max(16, topLm.y * height - 14)
    );
  }

  ctx.restore();
}
