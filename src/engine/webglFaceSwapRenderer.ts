import type { NormalizedLandmark, SwapSettings, ViewMode } from '../types/studio';
import type { ColorStats } from './colorMatcher';
import { computeMouthOpenRatio, type FaceMeshTopology } from './faceMeshTopology';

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
out vec2 v_uv;
out float v_edgeAlpha;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = a_uv;
  v_edgeAlpha = a_edgeAlpha;
}`;

const FACE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D u_sourceTex;
uniform vec2 u_resolution;
uniform float u_splitX;
uniform float u_opacity;
uniform float u_feather;
uniform float u_colorMatch;
uniform float u_brightness;
uniform float u_warmth;
uniform vec3 u_srcMean;
uniform vec3 u_srcStd;
uniform vec3 u_dstMean;
uniform vec3 u_dstStd;

in vec2 v_uv;
in float v_edgeAlpha;
out vec4 outColor;

void main() {
  // Split wipe cutoff (original on left, swapped on right)
  float screenX = gl_FragCoord.x / max(1.0, u_resolution.x);
  if (screenX < u_splitX) {
    discard;
  }

  vec4 texColor = texture(u_sourceTex, v_uv);
  vec3 col = texColor.rgb;

  // Reinhard-style RGB mean/std transfer from source skin to target lighting
  vec3 normalized = (col - u_srcMean) / max(u_srcStd, vec3(0.03));
  vec3 matched = normalized * u_dstStd + u_dstMean;
  matched = clamp(matched, 0.0, 1.0);

  col = mix(col, matched, u_colorMatch);

  // Fine brightness and warmth/tint trim
  col += vec3(u_brightness);
  col.r += u_warmth;
  col.b -= u_warmth;
  col = clamp(col, 0.0, 1.0);

  float featherWidth = mix(0.06, 0.95, u_feather);
  float alpha = smoothstep(0.0, featherWidth, v_edgeAlpha) * u_opacity;

  outColor = vec4(col, alpha);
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
  private sourceTexture: WebGLTexture;
  private hasSourceTexture = false;

  // Reusable interleaved vertex array: [x, y, u, v, edgeAlpha] per vertex (3 per triangle)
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

    // Background quad setup
    this.bgProgram = createProgram(gl, BG_VERTEX_SHADER, BG_FRAGMENT_SHADER);
    const bgVao = gl.createVertexArray();
    if (!bgVao) throw new Error('Failed to create background VAO');
    this.bgVao = bgVao;

    const bgBuf = gl.createBuffer();
    gl.bindVertexArray(bgVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
    // Clip space quad + flipped Y UV for HTMLVideoElement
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

    // Face mesh setup
    this.faceProgram = createProgram(gl, FACE_VERTEX_SHADER, FACE_FRAGMENT_SHADER);
    const faceVao = gl.createVertexArray();
    const faceBuf = gl.createBuffer();
    if (!faceVao || !faceBuf) throw new Error('Failed to create face mesh buffers');
    this.faceVao = faceVao;
    this.faceBuffer = faceBuf;

    gl.bindVertexArray(faceVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, faceBuf);

    const fPosLoc = gl.getAttribLocation(this.faceProgram, 'a_pos');
    const fUvLoc = gl.getAttribLocation(this.faceProgram, 'a_uv');
    const fEdgeLoc = gl.getAttribLocation(this.faceProgram, 'a_edgeAlpha');
    gl.enableVertexAttribArray(fPosLoc);
    gl.vertexAttribPointer(fPosLoc, 2, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(fUvLoc);
    gl.vertexAttribPointer(fUvLoc, 2, gl.FLOAT, false, 20, 8);
    gl.enableVertexAttribArray(fEdgeLoc);
    gl.vertexAttribPointer(fEdgeLoc, 1, gl.FLOAT, false, 20, 16);

    gl.bindVertexArray(null);

    this.targetTexture = this.createConfiguredTexture();
    this.sourceTexture = this.createConfiguredTexture();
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

  public setSourceImage(image: HTMLImageElement | HTMLCanvasElement): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    this.hasSourceTexture = true;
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
    sourceLandmarks: NormalizedLandmark[] | null;
    topology: FaceMeshTopology | null;
    targetFaces: NormalizedLandmark[][];
    selectedFaceIndex: number | 'all';
    settings: SwapSettings;
    srcColorStats: ColorStats;
    dstColorStatsList: ColorStats[];
    viewMode: ViewMode;
    splitRatio: number;
  }): void {
    const {
      video,
      sourceLandmarks,
      topology,
      targetFaces,
      selectedFaceIndex,
      settings,
      srcColorStats,
      dstColorStatsList,
      viewMode,
      splitRatio,
    } = params;

    const gl = this.gl;

    // 1. Upload target video frame & draw full background
    gl.disable(gl.BLEND);
    gl.useProgram(this.bgProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.targetTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    gl.uniform1i(gl.getUniformLocation(this.bgProgram, 'u_targetTex'), 0);

    gl.bindVertexArray(this.bgVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    if (
      viewMode === 'original' ||
      !this.hasSourceTexture ||
      !sourceLandmarks ||
      !topology ||
      targetFaces.length === 0
    ) {
      gl.bindVertexArray(null);
      return;
    }

    // 2. Render each selected target face mesh
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.faceProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
    gl.uniform1i(gl.getUniformLocation(this.faceProgram, 'u_sourceTex'), 0);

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
      gl.getUniformLocation(this.faceProgram, 'u_brightness'),
      settings.brightness / 150
    );
    gl.uniform1f(gl.getUniformLocation(this.faceProgram, 'u_warmth'), settings.warmth / 200);
    gl.uniform3fv(gl.getUniformLocation(this.faceProgram, 'u_srcMean'), srcColorStats.mean);
    gl.uniform3fv(gl.getUniformLocation(this.faceProgram, 'u_srcStd'), srcColorStats.std);

    const triCount = topology.triangleCount;
    const neededFloats = triCount * 3 * 5;
    if (this.vertexStaging.length !== neededFloats) {
      this.vertexStaging = new Float32Array(neededFloats);
    }

    const jawFactor = settings.jawScale / 100;

    for (let faceIdx = 0; faceIdx < targetFaces.length; faceIdx++) {
      if (selectedFaceIndex !== 'all' && selectedFaceIndex !== faceIdx) continue;
      const dstLandmarks = targetFaces[faceIdx];
      if (!dstLandmarks || dstLandmarks.length < 468) continue;

      const dstStats = dstColorStatsList[faceIdx] || srcColorStats;
      gl.uniform3fv(gl.getUniformLocation(this.faceProgram, 'u_dstMean'), dstStats.mean);
      gl.uniform3fv(gl.getUniformLocation(this.faceProgram, 'u_dstStd'), dstStats.std);

      // Compute face center for subtle outer jaw scaling
      let cx = 0;
      let cy = 0;
      for (let i = 0; i < 468; i++) {
        cx += dstLandmarks[i].x;
        cy += dstLandmarks[i].y;
      }
      cx /= 468;
      cy /= 468;

      const mouthOpenRatio = computeMouthOpenRatio(dstLandmarks);
      const cutMouth = settings.preserveInnerMouth && mouthOpenRatio > 0.022;

      let ptr = 0;
      const tris = topology.triangles;
      const mouthFlags = topology.innerMouthFlags;
      const alphas = topology.baseEdgeAlphas;
      const outerMask = topology.outerRingMask;

      for (let t = 0; t < triCount; t++) {
        const isMouthTri = cutMouth && mouthFlags[t] === 1;
        for (let k = 0; k < 3; k++) {
          const vIdx = tris[t * 3 + k];
          const srcLm = sourceLandmarks[vIdx];
          const dstLm = dstLandmarks[vIdx];

          let dx = dstLm.x;
          let dy = dstLm.y;
          if (jawFactor !== 1 && outerMask[vIdx]) {
            dx = cx + (dx - cx) * jawFactor;
            dy = cy + (dy - cy) * jawFactor;
          }

          // Convert normalized [0..1] top-left coords to WebGL clip space [-1..1] bottom-left
          this.vertexStaging[ptr++] = dx * 2 - 1;
          this.vertexStaging[ptr++] = 1 - dy * 2;
          this.vertexStaging[ptr++] = srcLm.x;
          this.vertexStaging[ptr++] = srcLm.y;
          this.vertexStaging[ptr++] = isMouthTri ? 0.0 : alphas[vIdx];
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
    gl.deleteTexture(this.sourceTexture);
    gl.deleteBuffer(this.faceBuffer);
    gl.deleteVertexArray(this.faceVao);
    gl.deleteVertexArray(this.bgVao);
    gl.deleteProgram(this.faceProgram);
    gl.deleteProgram(this.bgProgram);
  }
}

/**
 * Draws crisp hairline Delaunay triangulation mesh overlay onto a 2D canvas for visual tracking inspection.
 */
export function drawMeshOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  targetFaces: NormalizedLandmark[][],
  topology: FaceMeshTopology | null,
  selectedFaceIndex: number | 'all'
): void {
  ctx.clearRect(0, 0, width, height);
  if (!topology || targetFaces.length === 0) return;

  ctx.save();
  ctx.lineWidth = 0.8;

  for (let faceIdx = 0; faceIdx < targetFaces.length; faceIdx++) {
    const isSelected = selectedFaceIndex === 'all' || selectedFaceIndex === faceIdx;
    const landmarks = targetFaces[faceIdx];
    if (!landmarks || landmarks.length < 468) continue;

    ctx.strokeStyle = isSelected ? 'rgba(59, 130, 246, 0.52)' : 'rgba(148, 163, 184, 0.25)';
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

    // Label face slot index cleanly near forehead
    const topLm = landmarks[10];
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.fillStyle = isSelected ? '#60a5fa' : '#94a3b8';
    ctx.fillText(`Face #${faceIdx + 1}`, topLm.x * width - 24, Math.max(16, topLm.y * height - 14));
  }

  ctx.restore();
}
