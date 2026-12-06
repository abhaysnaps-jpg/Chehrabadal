import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import {
  AiServerClient,
  type Image3DDepthAnalysisResponse,
} from './aiServerClient';

export interface DecodedAnyImage {
  fileName: string;
  pngDataUrl: string;
  image: HTMLImageElement;
  width: number;
  height: number;
  hasAlpha: boolean;
}

export interface ExtractedPixelField {
  sampleW: number;
  sampleH: number;
  luminance: Float32Array;
  microDetail: Float32Array;
  alpha: Float32Array;
  foregroundProb: Float32Array;
  dominantColorHex: number;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image failed browser decode'));
    img.src = src;
  });
}

function normalizeImageViaCanvas(
  img: HTMLImageElement,
  maxDim = 1024
): { pngDataUrl: string; width: number; height: number; hasAlpha: boolean } {
  const rawW = img.naturalWidth || img.width || 512;
  const rawH = img.naturalHeight || img.height || 512;
  const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
  const width = Math.max(32, Math.round(rawW * scale));
  const height = Math.max(32, Math.round(rawH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas for image normalization');
  }
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const imgData = ctx.getImageData(0, 0, width, height).data;
  let hasAlpha = false;
  for (let i = 3; i < imgData.length; i += 16) {
    if (imgData[i] < 250) {
      hasAlpha = true;
      break;
    }
  }

  return {
    pngDataUrl: canvas.toDataURL('image/png'),
    width,
    height,
    hasAlpha,
  };
}

/**
 * Decodes ANY uploaded image format (PNG, JPEG, WebP, GIF, BMP, ICO, AVIF, SVG,
 * plus HEIC, HEIF, TIFF, TGA via server-side normalization).
 */
export async function decodeAnyImageFile(file: File): Promise<DecodedAnyImage> {
  const needsServerFirst = /\.(heic|heif|tif|tiff|tga|psd|raw|dng)$/i.test(file.name) ||
    /heic|heif|tiff/i.test(file.type);

  if (!needsServerFirst) {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await loadImageElement(objectUrl);
      const normalized = normalizeImageViaCanvas(img, 1024);
      const cleanImg = await loadImageElement(normalized.pngDataUrl);
      return {
        fileName: file.name,
        pngDataUrl: normalized.pngDataUrl,
        image: cleanImg,
        width: normalized.width,
        height: normalized.height,
        hasAlpha: normalized.hasAlpha,
      };
    } catch {
      // Fall through to server-side universal decoder
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  const serverRes = await AiServerClient.normalizeImageFor3D(file);
  const cleanImg = await loadImageElement(serverRes.pngDataUrl);
  return {
    fileName: file.name,
    pngDataUrl: serverRes.pngDataUrl,
    image: cleanImg,
    width: serverRes.width,
    height: serverRes.height,
    hasAlpha: serverRes.hasAlpha,
  };
}

/**
 * Extracts luminance, high-frequency micro-relief, alpha, and border-contrast
 * foreground likelihood on a fast 256px working grid.
 */
export function extractPixelDepthAndMask(img: HTMLImageElement): ExtractedPixelField {
  const maxSample = 256;
  const w0 = img.naturalWidth || img.width || 256;
  const h0 = img.naturalHeight || img.height || 256;
  const scale = Math.min(1, maxSample / Math.max(w0, h0));
  const sampleW = Math.max(32, Math.round(w0 * scale));
  const sampleH = Math.max(32, Math.round(h0 * scale));

  const canvas = document.createElement('canvas');
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, sampleW, sampleH);
  const data = ctx.getImageData(0, 0, sampleW, sampleH).data;

  const total = sampleW * sampleH;
  const luminance = new Float32Array(total);
  const microDetail = new Float32Array(total);
  const alpha = new Float32Array(total);
  const foregroundProb = new Float32Array(total);

  // Estimate border background color from perimeter ring
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgCount = 0;
  for (let y = 0; y < sampleH; y++) {
    for (let x = 0; x < sampleW; x++) {
      if (x <= 2 || x >= sampleW - 3 || y <= 2 || y >= sampleH - 3) {
        const idx = (y * sampleW + x) * 4;
        if (data[idx + 3] > 20) {
          bgR += data[idx];
          bgG += data[idx + 1];
          bgB += data[idx + 2];
          bgCount++;
        }
      }
    }
  }
  if (bgCount > 0) {
    bgR /= bgCount;
    bgG /= bgCount;
    bgB /= bgCount;
  }

  let centerR = 0;
  let centerG = 0;
  let centerB = 0;
  let centerCount = 0;

  for (let y = 0; y < sampleH; y++) {
    for (let x = 0; x < sampleW; x++) {
      const i = y * sampleW + x;
      const idx = i * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3] / 255;

      luminance[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      alpha[i] = a;

      const colorDist = Math.hypot(r - bgR, g - bgG, b - bgB) / 441.67;
      const centerDist = Math.hypot(
        (x / sampleW - 0.5) * 1.6,
        (y / sampleH - 0.5) * 1.4
      );
      const radialBias = Math.max(0, 1 - centerDist * 0.72);
      const fg = a < 0.12 ? 0 : Math.min(1, colorDist * 1.85 + radialBias * 0.35);
      foregroundProb[i] = fg;

      if (x > sampleW * 0.3 && x < sampleW * 0.7 && y > sampleH * 0.25 && y < sampleH * 0.75) {
        centerR += r;
        centerG += g;
        centerB += b;
        centerCount++;
      }
    }
  }

  // Local high-pass micro-relief (3x3 box subtraction)
  for (let y = 1; y < sampleH - 1; y++) {
    for (let x = 1; x < sampleW - 1; x++) {
      const i = y * sampleW + x;
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          sum += luminance[(y + dy) * sampleW + (x + dx)];
        }
      }
      const localMean = sum / 9;
      microDetail[i] = Math.max(-0.25, Math.min(0.25, (luminance[i] - localMean) * 1.4));
    }
  }

  const domColor = new THREE.Color(
    centerCount > 0 ? centerR / (centerCount * 255) : 0.65,
    centerCount > 0 ? centerG / (centerCount * 255) : 0.65,
    centerCount > 0 ? centerB / (centerCount * 255) : 0.68
  );

  return {
    sampleW,
    sampleH,
    luminance,
    microDetail,
    alpha,
    foregroundProb,
    dominantColorHex: domColor.getHex(),
  };
}

function sampleBilinearGrid(grid: number[], gridSize: number, u: number, v: number): number {
  const gx = Math.max(0, Math.min(gridSize - 1, u * (gridSize - 1)));
  const gy = Math.max(0, Math.min(gridSize - 1, v * (gridSize - 1)));
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(gridSize - 1, x0 + 1);
  const y1 = Math.min(gridSize - 1, y0 + 1);
  const tx = gx - x0;
  const ty = gy - y0;

  const v00 = grid[y0 * gridSize + x0] ?? 0;
  const v10 = grid[y0 * gridSize + x1] ?? 0;
  const v01 = grid[y1 * gridSize + x0] ?? 0;
  const v11 = grid[y1 * gridSize + x1] ?? 0;

  const top = v00 * (1 - tx) + v10 * tx;
  const bottom = v01 * (1 - tx) + v11 * tx;
  return (top * (1 - ty) + bottom * ty) / 255;
}

function sampleFieldBilinear(
  arr: Float32Array,
  w: number,
  h: number,
  u: number,
  v: number
): number {
  const fx = Math.max(0, Math.min(w - 1, u * (w - 1)));
  const fy = Math.max(0, Math.min(h - 1, v * (h - 1)));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;

  const top = arr[y0 * w + x0] * (1 - tx) + arr[y0 * w + x1] * tx;
  const bottom = arr[y1 * w + x0] * (1 - tx) + arr[y1 * w + x1] * tx;
  return top * (1 - ty) + bottom * ty;
}

export interface BuildUniversal3DParams {
  texture: THREE.Texture;
  aspect: number;
  pixelField: ExtractedPixelField;
  aiDepth: Image3DDepthAnalysisResponse | null;
  depthExtrusion: number; // 0.04 .. 0.45
  smoothingPasses: number; // 0 .. 5
  backShellVolume: number; // 0 .. 1
  cutoutThreshold: number; // 0 .. 0.85
  gridResolution: number; // e.g. 112, 148, 184
  roughness: number;
  metalness: number;
  clearcoat: number;
  sheen: number;
  wireframe: boolean;
}

export interface BuiltUniversal3DResult {
  heroGroup: THREE.Group;
  materials: THREE.MeshPhysicalMaterial[];
  vertexCount: number;
  triangleCount: number;
}

/**
 * Reconstructs a solid, watertight dual-sided volumetric 3D BufferGeometry
 * from any 2D image using AI semantic depth + pixel micro-relief + rim stitching.
 */
export function buildUniversal3DModelGroup(params: BuildUniversal3DParams): BuiltUniversal3DResult {
  const {
    texture,
    aspect,
    pixelField,
    aiDepth,
    depthExtrusion,
    smoothingPasses,
    backShellVolume,
    cutoutThreshold,
    gridResolution,
    roughness,
    metalness,
    clearcoat,
    sheen,
    wireframe,
  } = params;

  const cols = aspect >= 1 ? gridResolution : Math.max(48, Math.round(gridResolution * aspect));
  const rows = aspect <= 1 ? gridResolution : Math.max(48, Math.round(gridResolution / aspect));
  const stride = cols + 1;
  const vCount = (cols + 1) * (rows + 1);

  const depthMap = new Float32Array(vCount);
  const fgMap = new Float32Array(vCount);

  for (let r = 0; r <= rows; r++) {
    const v = r / rows; // 0 top -> 1 bottom
    for (let c = 0; c <= cols; c++) {
      const u = c / cols; // 0 left -> 1 right
      const idx = r * stride + c;

      const alpha = sampleFieldBilinear(pixelField.alpha, pixelField.sampleW, pixelField.sampleH, u, v);
      const lum = sampleFieldBilinear(pixelField.luminance, pixelField.sampleW, pixelField.sampleH, u, v);
      const micro = sampleFieldBilinear(pixelField.microDetail, pixelField.sampleW, pixelField.sampleH, u, v);
      const fgProb = sampleFieldBilinear(pixelField.foregroundProb, pixelField.sampleW, pixelField.sampleH, u, v);

      let macroDepth: number;
      let combinedFg: number;

      if (aiDepth && aiDepth.depthGrid.length > 0) {
        const aiD = sampleBilinearGrid(aiDepth.depthGrid, aiDepth.gridSize, u, v);
        // Smoothly blend AI semantic depth with luminance contour and micro-relief
        macroDepth = aiD * 0.78 + lum * 0.16 + micro * 0.65;
        combinedFg = alpha < 0.1 ? 0 : Math.max(aiD > 0.04 ? 0.45 : 0, aiD * 0.68 + fgProb * 0.32);
      } else {
        // Local heightfield mode when user opts for offline preview without AI depth
        const radial = Math.max(0, 1 - Math.hypot((u - 0.5) * 1.4, (v - 0.5) * 1.4) * 0.55);
        macroDepth = lum * 0.72 + radial * 0.25 + micro * 0.75;
        combinedFg = alpha < 0.1 ? 0 : fgProb;
      }

      depthMap[idx] = Math.max(0, Math.min(1.15, macroDepth));
      fgMap[idx] = alpha * combinedFg;
    }
  }

  // Separable 3x3 smoothing passes for organic sculptural curvature
  if (smoothingPasses > 0) {
    const temp = new Float32Array(vCount);
    for (let p = 0; p < smoothingPasses; p++) {
      temp.set(depthMap);
      for (let r = 1; r < rows; r++) {
        for (let c = 1; c < cols; c++) {
          const i = r * stride + c;
          depthMap[i] =
            (temp[i] * 4 +
              temp[i - 1] * 2 +
              temp[i + 1] * 2 +
              temp[i - stride] * 2 +
              temp[i + stride] * 2 +
              temp[i - stride - 1] +
              temp[i - stride + 1] +
              temp[i + stride - 1] +
              temp[i + stride + 1]) /
            16;
        }
      }
    }
  }

  // World dimensions normalized nicely to ~0.78m height or width
  const baseSize = 0.78;
  const worldW = aspect >= 1 ? baseSize : baseSize * aspect;
  const worldH = aspect >= 1 ? baseSize / aspect : baseSize;

  // Active cell mask for background cutout
  const activeCell = new Uint8Array(cols * rows);
  let activeCount = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i00 = r * stride + c;
      const i10 = i00 + 1;
      const i01 = i00 + stride;
      const i11 = i01 + 1;
      const avgFg = (fgMap[i00] + fgMap[i10] + fgMap[i01] + fgMap[i11]) * 0.25;
      const avgAlpha =
        (sampleFieldBilinear(pixelField.alpha, pixelField.sampleW, pixelField.sampleH, (c + 0.5) / cols, (r + 0.5) / rows));
      const isVisible = avgAlpha >= 0.12 && (cutoutThreshold <= 0.01 || avgFg >= cutoutThreshold);
      if (isVisible) {
        activeCell[r * cols + c] = 1;
        activeCount++;
      }
    }
  }

  // Guarantee at least center silhouette remains if threshold was pushed too high
  if (activeCount < 16) {
    activeCell.fill(1);
  }

  // Allocate front + back vertices (vCount * 2)
  const totalVerts = vCount * 2;
  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const backThicknessBase = 0.018;
  const isSymmetric = aiDepth ? aiDepth.isSymmetric : true;
  const backScale = isSymmetric ? backShellVolume : backShellVolume * 0.38;

  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const wy = (0.5 - v) * worldH;
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const wx = (u - 0.5) * worldW;
      const idx = r * stride + c;

      // Taper edge depth smoothly near image frame borders
      const borderFade = Math.min(
        1,
        Math.min(u, 1 - u, v, 1 - v) * 14
      );
      const d = depthMap[idx] * (0.25 + 0.75 * borderFade);
      const zFront = d * depthExtrusion;
      const zBack = -backThicknessBase - d * depthExtrusion * backScale * 0.78;

      // Front vertex [0 .. vCount - 1]
      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = wy;
      positions[idx * 3 + 2] = zFront;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = 1 - v;

      // Back vertex [vCount .. 2 * vCount - 1]
      const bIdx = vCount + idx;
      positions[bIdx * 3] = wx;
      positions[bIdx * 3 + 1] = wy;
      positions[bIdx * 3 + 2] = zBack;
      uvs[bIdx * 2] = u;
      uvs[bIdx * 2 + 1] = 1 - v;
    }
  }

  const indices: number[] = [];
  const isCellActive = (r: number, c: number) =>
    r >= 0 && r < rows && c >= 0 && c < cols && activeCell[r * cols + c] === 1;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!isCellActive(r, c)) continue;

      const f00 = r * stride + c;
      const f10 = f00 + 1;
      const f01 = f00 + stride;
      const f11 = f01 + 1;

      // Front face (CCW facing +Z)
      indices.push(f00, f01, f10);
      indices.push(f10, f01, f11);

      // Back face (CCW facing -Z)
      const b00 = vCount + f00;
      const b10 = vCount + f10;
      const b01 = vCount + f01;
      const b11 = vCount + f11;
      indices.push(b00, b10, b01);
      indices.push(b10, b11, b01);

      // Watertight perimeter side walls wherever neighboring cell is inactive
      if (!isCellActive(r - 1, c)) {
        indices.push(f00, f10, b00, f10, b10, b00);
      }
      if (!isCellActive(r + 1, c)) {
        indices.push(f11, f01, b11, f01, b01, b11);
      }
      if (!isCellActive(r, c - 1)) {
        indices.push(f01, f00, b01, f00, b00, b01);
      }
      if (!isCellActive(r, c + 1)) {
        indices.push(f10, f11, b10, f11, b11, b10);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();

  const material = new THREE.MeshPhysicalMaterial({
    map: texture,
    roughness,
    metalness,
    clearcoat,
    clearcoatRoughness: 0.35,
    sheen,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color(0xdbe7ff),
    wireframe,
    side: THREE.FrontSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = aiDepth?.subjectTitle || 'ImageTo3DMesh';
  mesh.userData.bakeRole = 'portrait';
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  // Position bottom slightly above studio floor for gallery presentation
  const bbox = geometry.boundingBox!;
  const heroGroup = new THREE.Group();
  heroGroup.name = 'UniversalImage3DModel';
  mesh.position.set(0, -bbox.min.y + 0.52, 0);
  heroGroup.add(mesh);

  return {
    heroGroup,
    materials: [material],
    vertexCount: totalVerts,
    triangleCount: Math.round(indices.length / 3),
  };
}

export interface ExportTextureBakeOptions {
  sourceImage?: HTMLImageElement | HTMLCanvasElement | null;
  skinColorHex?: number;
  maxTextureSize?: number;
}

function sanitizeExportBaseName(rawBaseName: string): string {
  return rawBaseName.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'model_3d';
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function canvasToPngBlobSync(canvas: HTMLCanvasElement): Blob {
  const dataUrl = canvas.toDataURL('image/png');
  const commaIdx = dataUrl.indexOf(',');
  const binary = atob(dataUrl.slice(commaIdx + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'image/png' });
}

type DrawableImageSource =
  | HTMLImageElement
  | HTMLCanvasElement
  | ImageBitmap
  | OffscreenCanvas;

function isDrawableImageSource(val: unknown): val is DrawableImageSource {
  if (!val || typeof val !== 'object') return false;
  return (
    (typeof HTMLImageElement !== 'undefined' && val instanceof HTMLImageElement) ||
    (typeof HTMLCanvasElement !== 'undefined' && val instanceof HTMLCanvasElement) ||
    (typeof ImageBitmap !== 'undefined' && val instanceof ImageBitmap) ||
    (typeof OffscreenCanvas !== 'undefined' && val instanceof OffscreenCanvas)
  );
}

/**
 * Bakes any source image/texture onto an offscreen sRGB canvas with optional
 * alpha-bleed dilation so 3D UV seams and cutout borders never render black fringes.
 */
export function bakeSourceImageToCanvas(
  source: DrawableImageSource,
  maxSize = 1024,
  fallbackColorHex = 0xc8a48e,
  preserveAlpha = false
): HTMLCanvasElement {
  const rawW =
    source instanceof HTMLImageElement
      ? source.naturalWidth || source.width || 512
      : source.width || 512;
  const rawH =
    source instanceof HTMLImageElement
      ? source.naturalHeight || source.height || 512
      : source.height || 512;

  const scale = Math.min(1, maxSize / Math.max(1, rawW, rawH));
  const width = Math.max(32, Math.round(rawW * scale));
  const height = Math.max(32, Math.round(rawH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas for texture baking');
  }

  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(source as CanvasImageSource, 0, 0, width, height);

  if (preserveAlpha) {
    return canvas;
  }

  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const fallback = new THREE.Color(fallbackColorHex);
  const fbR = Math.round(fallback.r * 255);
  const fbG = Math.round(fallback.g * 255);
  const fbB = Math.round(fallback.b * 255);

  // Dilate opaque border colors outward 3 passes to prevent dark UV seam halos
  let working = new Uint8ClampedArray(data);
  const next = new Uint8ClampedArray(data);
  for (let pass = 0; pass < 3; pass++) {
    next.set(working);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        if (working[idx + 3] >= 220) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const nIdx = (ny * width + nx) * 4;
            if (working[nIdx + 3] >= 180) {
              sr += working[nIdx];
              sg += working[nIdx + 1];
              sb += working[nIdx + 2];
              count++;
            }
          }
        }
        if (count > 0) {
          next[idx] = Math.round(sr / count);
          next[idx + 1] = Math.round(sg / count);
          next[idx + 2] = Math.round(sb / count);
          next[idx + 3] = 255;
        }
      }
    }
    working.set(next);
  }

  for (let i = 0; i < data.length; i += 4) {
    const origA = data[i + 3];
    if (origA >= 245) {
      data[i + 3] = 255;
    } else if (origA > 15 && working[i + 3] >= 200) {
      const t = origA / 255;
      data[i] = Math.round(data[i] * t + working[i] * (1 - t));
      data[i + 1] = Math.round(data[i + 1] * t + working[i + 1] * (1 - t));
      data[i + 2] = Math.round(data[i + 2] * t + working[i + 2] * (1 - t));
      data[i + 3] = 255;
    } else if (working[i + 3] >= 200) {
      data[i] = working[i];
      data[i + 1] = working[i + 1];
      data[i + 2] = working[i + 2];
      data[i + 3] = 255;
    } else {
      data[i] = fbR;
      data[i + 1] = fbG;
      data[i + 2] = fbB;
      data[i + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/**
 * Generates an organic skin-toned texture map canvas for auxiliary bust parts
 * (cranium, neck, oval collar) so exported GLB/OBJ models match portrait skin tones.
 */
function bakeSkinToneCanvas(skinColorHex: number, size = 256): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas for skin tone texture');
  }

  const base = new THREE.Color(skinColorHex);
  const top = base.clone().multiplyScalar(0.92);
  const mid = base.clone().multiplyScalar(0.86);
  const bottom = base.clone().multiplyScalar(0.76);

  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, `#${top.getHexString()}`);
  grad.addColorStop(0.55, `#${mid.getHexString()}`);
  grad.addColorStop(1, `#${bottom.getHexString()}`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  return canvas;
}

/**
 * Samples sRGB pixel colors from a baked canvas at each vertex's UV and writes
 * linear-space RGB vertex colors onto the geometry so OBJExporter outputs `v x y z r g b`.
 */
function bakeVertexColorsFromCanvas(
  geometry: THREE.BufferGeometry,
  canvas: HTMLCanvasElement,
  flipY: boolean,
  fallbackColorHex = 0xd8c2b4
): THREE.BufferGeometry {
  const cloned = geometry.clone();
  const posAttr = cloned.getAttribute('position');
  if (!posAttr) return cloned;

  const vCount = posAttr.count;
  const colors = new Float32Array(vCount * 3);
  const uvAttr = cloned.getAttribute('uv');
  const tmpColor = new THREE.Color();

  if (!uvAttr) {
    tmpColor.setHex(fallbackColorHex);
    for (let i = 0; i < vCount; i++) {
      colors[i * 3] = tmpColor.r;
      colors[i * 3 + 1] = tmpColor.g;
      colors[i * 3 + 2] = tmpColor.b;
    }
    cloned.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return cloned;
  }

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return cloned;

  const w = canvas.width;
  const h = canvas.height;
  const pixels = ctx.getImageData(0, 0, w, h).data;

  for (let i = 0; i < vCount; i++) {
    const uRaw = uvAttr.getX(i);
    const vRaw = uvAttr.getY(i);
    const u = Math.max(0, Math.min(1, Number.isFinite(uRaw) ? uRaw : 0.5));
    const v = Math.max(0, Math.min(1, Number.isFinite(vRaw) ? vRaw : 0.5));

    const fx = u * (w - 1);
    const fy = (flipY ? 1 - v : v) * (h - 1);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(w - 1, x0 + 1);
    const y1 = Math.min(h - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;

    const i00 = (y0 * w + x0) * 4;
    const i10 = (y0 * w + x1) * 4;
    const i01 = (y1 * w + x0) * 4;
    const i11 = (y1 * w + x1) * 4;

    const r =
      ((pixels[i00] * (1 - tx) + pixels[i10] * tx) * (1 - ty) +
        (pixels[i01] * (1 - tx) + pixels[i11] * tx) * ty) /
      255;
    const g =
      ((pixels[i00 + 1] * (1 - tx) + pixels[i10 + 1] * tx) * (1 - ty) +
        (pixels[i01 + 1] * (1 - tx) + pixels[i11 + 1] * tx) * ty) /
      255;
    const b =
      ((pixels[i00 + 2] * (1 - tx) + pixels[i10 + 2] * tx) * (1 - ty) +
        (pixels[i01 + 2] * (1 - tx) + pixels[i11 + 2] * tx) * ty) /
      255;

    tmpColor.setRGB(r, g, b, THREE.SRGBColorSpace);
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  cloned.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return cloned;
}

function normalizeTransformWrapper(clone: THREE.Object3D): THREE.Group {
  clone.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(clone);
  const center = new THREE.Vector3();
  box.getCenter(center);

  // Center X/Z at 0 and sit bottom flush on Y = 0 for Blender / Unity / Windows 3D Viewer
  const wrapper = new THREE.Group();
  wrapper.name = 'Exported3DModel';
  clone.position.set(
    clone.position.x - center.x,
    clone.position.y - box.min.y,
    clone.position.z - center.z
  );
  wrapper.add(clone);
  return wrapper;
}

function disposePreparedExportTree(
  wrapper: THREE.Group,
  disposableTextures: THREE.Texture[]
): void {
  wrapper.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry?.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else {
        obj.material?.dispose();
      }
    }
  });
  for (const tex of disposableTextures) {
    tex.dispose();
  }
}

export async function exportGroupToGLB(
  sourceGroup: THREE.Object3D,
  rawBaseName: string,
  options: ExportTextureBakeOptions = {}
): Promise<{ fileName: string; embeddedTextureCount: number }> {
  const maxTexSize = options.maxTextureSize ?? 1024;
  const clone = sourceGroup.clone(true);
  const disposableTextures: THREE.Texture[] = [];
  const cachedSubTextures = new Map<unknown, THREE.CanvasTexture>();

  let bakedPortraitTex: THREE.CanvasTexture | null = null;
  if (options.sourceImage) {
    const portraitCanvas = bakeSourceImageToCanvas(
      options.sourceImage,
      maxTexSize,
      options.skinColorHex ?? 0xc8a48e,
      false
    );
    bakedPortraitTex = new THREE.CanvasTexture(portraitCanvas);
    bakedPortraitTex.colorSpace = THREE.SRGBColorSpace;
    bakedPortraitTex.flipY = true;
    bakedPortraitTex.wrapS = THREE.ClampToEdgeWrapping;
    bakedPortraitTex.wrapT = THREE.ClampToEdgeWrapping;
    bakedPortraitTex.needsUpdate = true;
    disposableTextures.push(bakedPortraitTex);
  }

  let bakedSkinTex: THREE.CanvasTexture | null = null;
  if (options.skinColorHex !== undefined) {
    const skinCanvas = bakeSkinToneCanvas(options.skinColorHex, 256);
    bakedSkinTex = new THREE.CanvasTexture(skinCanvas);
    bakedSkinTex.colorSpace = THREE.SRGBColorSpace;
    bakedSkinTex.flipY = true;
    bakedSkinTex.wrapS = THREE.ClampToEdgeWrapping;
    bakedSkinTex.wrapT = THREE.ClampToEdgeWrapping;
    bakedSkinTex.needsUpdate = true;
    disposableTextures.push(bakedSkinTex);
  }

  let embeddedTextureCount = 0;

  clone.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;

    const srcMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const stdProps = srcMat as THREE.MeshStandardMaterial | undefined;
    const bakeRole = obj.userData?.bakeRole as 'portrait' | 'skin' | undefined;

    if (bakeRole === 'portrait' && bakedPortraitTex) {
      obj.geometry = obj.geometry.clone();
      obj.material = new THREE.MeshStandardMaterial({
        name: 'portrait_albedo',
        color: 0xffffff,
        map: bakedPortraitTex,
        roughness: stdProps?.roughness ?? 0.5,
        metalness: stdProps?.metalness ?? 0.05,
        side: srcMat?.side ?? THREE.FrontSide,
        wireframe: false,
      });
      embeddedTextureCount++;
      return;
    }

    if (bakeRole === 'skin' && bakedSkinTex) {
      obj.geometry = obj.geometry.clone();
      obj.material = new THREE.MeshStandardMaterial({
        name: 'skin_tone_albedo',
        color: 0xffffff,
        map: bakedSkinTex,
        roughness: stdProps?.roughness ?? 0.65,
        metalness: stdProps?.metalness ?? 0.02,
        side: srcMat?.side ?? THREE.FrontSide,
        wireframe: false,
      });
      embeddedTextureCount++;
      return;
    }

    // Preserve uploaded GLB secondary materials cleanly (hair/cloth/eyes) and force wireframe=false
    const bakeMaterialForGlb = (m: THREE.Material): THREE.Material => {
      const mStd = m as THREE.MeshStandardMaterial;
      const existingMap = mStd.map;
      if (existingMap && isDrawableImageSource(existingMap.image)) {
        let subTex = cachedSubTextures.get(existingMap.image);
        if (!subTex) {
          const subCanvas = bakeSourceImageToCanvas(
            existingMap.image,
            maxTexSize,
            0x808080,
            true
          );
          subTex = new THREE.CanvasTexture(subCanvas);
          subTex.colorSpace = THREE.SRGBColorSpace;
          subTex.flipY = existingMap.flipY;
          subTex.wrapS = existingMap.wrapS;
          subTex.wrapT = existingMap.wrapT;
          subTex.needsUpdate = true;
          cachedSubTextures.set(existingMap.image, subTex);
          disposableTextures.push(subTex);
        }
        embeddedTextureCount++;
        return new THREE.MeshStandardMaterial({
          name: m.name || 'submesh_material',
          color: mStd.color ? mStd.color.clone() : new THREE.Color(0xffffff),
          map: subTex,
          roughness: typeof mStd.roughness === 'number' ? mStd.roughness : 0.6,
          metalness: typeof mStd.metalness === 'number' ? mStd.metalness : 0.05,
          transparent: m.transparent,
          alphaTest: m.alphaTest,
          side: m.side,
          wireframe: false,
        });
      }

      const clonedMat = m.clone();
      if ('wireframe' in clonedMat) {
        (clonedMat as THREE.MeshStandardMaterial).wireframe = false;
      }
      return clonedMat;
    };

    obj.geometry = obj.geometry.clone();
    obj.material = Array.isArray(obj.material)
      ? obj.material.map(bakeMaterialForGlb)
      : bakeMaterialForGlb(obj.material);
  });

  const exportRoot = normalizeTransformWrapper(clone);

  try {
    const exporter = new GLTFExporter();
    const glbBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        exportRoot,
        (result) => {
          if (result instanceof ArrayBuffer) {
            resolve(result);
          } else {
            const json = JSON.stringify(result);
            resolve(new TextEncoder().encode(json).buffer);
          }
        },
        (err) => reject(err instanceof Error ? err : new Error('GLB export failed')),
        { binary: true, maxTextureSize: maxTexSize }
      );
    });

    const cleanName = sanitizeExportBaseName(rawBaseName);
    const fileName = `${cleanName}.glb`;
    const blob = new Blob([glbBuffer], { type: 'model/gltf-binary' });
    triggerBlobDownload(blob, fileName);
    return { fileName, embeddedTextureCount };
  } finally {
    disposePreparedExportTree(exportRoot, disposableTextures);
  }
}

export function exportGroupToOBJ(
  sourceGroup: THREE.Object3D,
  rawBaseName: string,
  options: ExportTextureBakeOptions = {}
): { objFileName: string; hasTextureFiles: boolean } {
  const cleanName = sanitizeExportBaseName(rawBaseName);
  const maxTexSize = options.maxTextureSize ?? 1024;
  const clone = sourceGroup.clone(true);

  const bakedPortraitCanvas = options.sourceImage
    ? bakeSourceImageToCanvas(
        options.sourceImage,
        maxTexSize,
        options.skinColorHex ?? 0xc8a48e,
        false
      )
    : null;

  const bakedSkinCanvas =
    options.skinColorHex !== undefined ? bakeSkinToneCanvas(options.skinColorHex, 256) : null;

  const subMeshCanvases = new Map<unknown, HTMLCanvasElement>();
  const mtlDefinitions = new Map<string, string>();
  let portraitTextureUsed = false;

  clone.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;

    const srcMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const stdProps = srcMat as THREE.MeshStandardMaterial | undefined;
    const bakeRole = obj.userData?.bakeRole as 'portrait' | 'skin' | undefined;

    if (bakeRole === 'portrait' && bakedPortraitCanvas) {
      obj.geometry = bakeVertexColorsFromCanvas(
        obj.geometry,
        bakedPortraitCanvas,
        true,
        options.skinColorHex ?? 0xd8c2b4
      );
      const mat = new THREE.MeshStandardMaterial({
        name: 'portrait_albedo',
        color: 0xffffff,
        roughness: stdProps?.roughness ?? 0.5,
        metalness: stdProps?.metalness ?? 0.05,
        wireframe: false,
      });
      obj.material = mat;
      portraitTextureUsed = true;
      mtlDefinitions.set(
        'portrait_albedo',
        [
          'newmtl portrait_albedo',
          'Ka 1.0000 1.0000 1.0000',
          'Kd 1.0000 1.0000 1.0000',
          'Ks 0.1200 0.1200 0.1200',
          'Ns 32.0000',
          'd 1.0000',
          'illum 2',
          `map_Kd ${cleanName}_texture.png`,
        ].join('\n')
      );
      return;
    }

    if (bakeRole === 'skin' && bakedSkinCanvas) {
      const fallbackHex = options.skinColorHex ?? 0xc8a48e;
      obj.geometry = bakeVertexColorsFromCanvas(obj.geometry, bakedSkinCanvas, true, fallbackHex);
      const skinColor = new THREE.Color(fallbackHex).multiplyScalar(0.86);
      const mat = new THREE.MeshStandardMaterial({
        name: 'skin_tone_albedo',
        color: skinColor,
        roughness: stdProps?.roughness ?? 0.65,
        metalness: 0.02,
        wireframe: false,
      });
      obj.material = mat;
      mtlDefinitions.set(
        'skin_tone_albedo',
        [
          'newmtl skin_tone_albedo',
          `Ka ${skinColor.r.toFixed(4)} ${skinColor.g.toFixed(4)} ${skinColor.b.toFixed(4)}`,
          `Kd ${skinColor.r.toFixed(4)} ${skinColor.g.toFixed(4)} ${skinColor.b.toFixed(4)}`,
          'Ks 0.0800 0.0800 0.0800',
          'Ns 18.0000',
          'd 1.0000',
          'illum 2',
        ].join('\n')
      );
      return;
    }

    // Uploaded GLB sub-meshes
    const existingMap = stdProps?.map;
    if (existingMap && isDrawableImageSource(existingMap.image)) {
      let canvas = subMeshCanvases.get(existingMap.image);
      if (!canvas) {
        canvas = bakeSourceImageToCanvas(existingMap.image, maxTexSize, 0x808080, false);
        subMeshCanvases.set(existingMap.image, canvas);
      }
      obj.geometry = bakeVertexColorsFromCanvas(obj.geometry, canvas, existingMap.flipY, 0xcccccc);
    } else {
      const flatHex = stdProps?.color ? stdProps.color.getHex() : 0xcccccc;
      const flatCanvas = bakeSkinToneCanvas(flatHex, 16);
      obj.geometry = bakeVertexColorsFromCanvas(obj.geometry, flatCanvas, true, flatHex);
    }

    const matName =
      (srcMat?.name || obj.name || 'submesh_material').replace(/[^a-zA-Z0-9_-]+/g, '_') ||
      'submesh_material';
    const clonedMat = srcMat ? srcMat.clone() : new THREE.MeshStandardMaterial({ color: 0xcccccc });
    clonedMat.name = matName;
    if ('wireframe' in clonedMat) {
      (clonedMat as THREE.MeshStandardMaterial).wireframe = false;
    }
    obj.material = clonedMat;

    const c = (clonedMat as THREE.MeshStandardMaterial).color || new THREE.Color(0xcccccc);
    mtlDefinitions.set(
      matName,
      [
        `newmtl ${matName}`,
        `Ka ${c.r.toFixed(4)} ${c.g.toFixed(4)} ${c.b.toFixed(4)}`,
        `Kd ${c.r.toFixed(4)} ${c.g.toFixed(4)} ${c.b.toFixed(4)}`,
        'Ks 0.1000 0.1000 0.1000',
        'Ns 24.0000',
        'd 1.0000',
        'illum 2',
      ].join('\n')
    );
  });

  const exportRoot = normalizeTransformWrapper(clone);

  try {
    const exporter = new OBJExporter();
    const rawObjText = exporter.parse(exportRoot);
    const hasMtl = mtlDefinitions.size > 0;
    const objText = hasMtl ? `mtllib ${cleanName}.mtl\n${rawObjText}` : rawObjText;

    const objFileName = `${cleanName}.obj`;
    triggerBlobDownload(new Blob([objText], { type: 'text/plain;charset=utf-8' }), objFileName);

    if (hasMtl) {
      const mtlContent = `# Material library generated by swappy.fappy\n${Array.from(
        mtlDefinitions.values()
      ).join('\n\n')}\n`;
      triggerBlobDownload(
        new Blob([mtlContent], { type: 'text/plain;charset=utf-8' }),
        `${cleanName}.mtl`
      );
    }

    if (portraitTextureUsed && bakedPortraitCanvas) {
      const pngBlob = canvasToPngBlobSync(bakedPortraitCanvas);
      triggerBlobDownload(pngBlob, `${cleanName}_texture.png`);
    }

    return {
      objFileName,
      hasTextureFiles: portraitTextureUsed && Boolean(bakedPortraitCanvas),
    };
  } finally {
    disposePreparedExportTree(exportRoot, []);
  }
}

export function exportBakedTexturePNG(
  sourceImage: HTMLImageElement | HTMLCanvasElement,
  rawBaseName: string,
  fallbackColorHex = 0xc8a48e
): string {
  const cleanName = sanitizeExportBaseName(rawBaseName);
  const canvas = bakeSourceImageToCanvas(sourceImage, 1024, fallbackColorHex, false);
  const fileName = `${cleanName}_texture.png`;
  triggerBlobDownload(canvasToPngBlobSync(canvas), fileName);
  return fileName;
}
