import type { BrushMode, NormalizedLandmark, SwapSettings } from '../types/studio';

const MASK_RESOLUTION = 256;

// Outer eye corners used for stable similarity transform between target video frame and source UV space
const LEFT_EYE_OUTER = 33;
const RIGHT_EYE_OUTER = 263;

/**
 * Manages a 2D face-UV alpha mask canvas that lets users manually brush out
 * unwanted regions (hair, ears, forehead, beard edges) directly inside PreviewViewport.
 * Because strokes are projected into source-face UV space, they track with the face
 * across head turns and zooming throughout unlimited-length videos.
 */
export class FaceMaskManager {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private version = 1;
  private hasEdits = false;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = MASK_RESOLUTION;
    this.canvas.height = MASK_RESOLUTION;
    const ctx = this.canvas.getContext('2d', { willReadFrequently: false });
    if (!ctx) {
      throw new Error('Could not initialize 2D context for face mask');
    }
    this.ctx = ctx;
    this.reset();
  }

  public getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  public getVersion(): number {
    return this.version;
  }

  public hasUserEdits(): boolean {
    return this.hasEdits;
  }

  public reset(): void {
    this.ctx.fillStyle = '#ffffff';
    this.ctx.fillRect(0, 0, MASK_RESOLUTION, MASK_RESOLUTION);
    this.hasEdits = false;
    this.version++;
  }

  /**
   * Projects a normalized viewport pointer position (0..1 in video frame) into source-face UV space
   * using a similarity transform derived from the tracked eye line and face fit adjustments.
   */
  public paintAtNormalizedPoint(params: {
    normX: number;
    normY: number;
    targetLandmarks: NormalizedLandmark[];
    sourceLandmarks: NormalizedLandmark[];
    settings: SwapSettings;
    videoWidth: number;
    videoHeight: number;
    brushRadiusPx: number;
    viewportDisplayWidth: number;
    softness: number; // 0..100
    mode: BrushMode;
  }): boolean {
    const {
      normX,
      normY,
      targetLandmarks,
      sourceLandmarks,
      settings,
      videoWidth,
      videoHeight,
      brushRadiusPx,
      viewportDisplayWidth,
      softness,
      mode,
    } = params;

    if (targetLandmarks.length < 468 || sourceLandmarks.length < 468) return false;

    // Compute target face centroid & bounding dimensions (mirroring WebGLFaceSwapRenderer transform)
    let minX = 1, maxX = 0, minY = 1, maxY = 0;
    let cx = 0, cy = 0;
    for (let i = 0; i < 468; i++) {
      const lm = targetLandmarks[i];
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
    const overallScale = settings.scale / 100;
    const shiftX = (settings.offsetX / 100) * faceW;
    const shiftY = (settings.offsetY / 100) * faceH;

    const transformTargetPt = (lm: NormalizedLandmark) => ({
      x: (cx + (lm.x - cx) * overallScale + shiftX) * videoWidth,
      y: (cy + (lm.y - cy) * overallScale + shiftY) * videoHeight,
    });

    const tL = transformTargetPt(targetLandmarks[LEFT_EYE_OUTER]);
    const tR = transformTargetPt(targetLandmarks[RIGHT_EYE_OUTER]);
    const tCenter = { x: (tL.x + tR.x) * 0.5, y: (tL.y + tR.y) * 0.5 };
    const tVecX = tR.x - tL.x;
    const tVecY = tR.y - tL.y;
    const tDist = Math.hypot(tVecX, tVecY);
    if (tDist < 2) return false;
    const tAngle = Math.atan2(tVecY, tVecX);

    const sL = {
      x: sourceLandmarks[LEFT_EYE_OUTER].x * MASK_RESOLUTION,
      y: sourceLandmarks[LEFT_EYE_OUTER].y * MASK_RESOLUTION,
    };
    const sR = {
      x: sourceLandmarks[RIGHT_EYE_OUTER].x * MASK_RESOLUTION,
      y: sourceLandmarks[RIGHT_EYE_OUTER].y * MASK_RESOLUTION,
    };
    const sCenter = { x: (sL.x + sR.x) * 0.5, y: (sL.y + sR.y) * 0.5 };
    const sVecX = sR.x - sL.x;
    const sVecY = sR.y - sL.y;
    const sDist = Math.hypot(sVecX, sVecY);
    if (sDist < 2) return false;
    const sAngle = Math.atan2(sVecY, sVecX);

    const scaleRatio = sDist / tDist;
    const rot = sAngle - tAngle;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);

    // Transform pointer from normalized video coords -> pixel coords -> UV mask coords
    const px = normX * videoWidth - tCenter.x;
    const py = normY * videoHeight - tCenter.y;

    const uvX = sCenter.x + (px * cosR - py * sinR) * scaleRatio;
    const uvY = sCenter.y + (px * sinR + py * cosR) * scaleRatio;

    const displayToVideoScale = videoWidth / Math.max(1, viewportDisplayWidth);
    const radiusMaskPx = Math.max(
      2,
      brushRadiusPx * displayToVideoScale * scaleRatio
    );

    const colorRgb = mode === 'exclude' ? '0, 0, 0' : '255, 255, 255';
    const hardStop = Math.max(0.05, Math.min(0.95, 1 - (softness / 100) * 0.85));

    const grad = this.ctx.createRadialGradient(uvX, uvY, 0, uvX, uvY, radiusMaskPx);
    grad.addColorStop(0, `rgba(${colorRgb}, 1)`);
    grad.addColorStop(hardStop, `rgba(${colorRgb}, 0.85)`);
    grad.addColorStop(1, `rgba(${colorRgb}, 0)`);

    this.ctx.fillStyle = grad;
    this.ctx.beginPath();
    this.ctx.arc(uvX, uvY, radiusMaskPx, 0, Math.PI * 2);
    this.ctx.fill();

    this.hasEdits = mode === 'exclude' ? true : this.hasEdits;
    this.version++;
    return true;
  }
}
