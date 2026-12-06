import type {
  AlignmentMetrics,
  NormalizedLandmark,
  SwapSettings,
} from '../types/studio';

const LEFT_EYE_IDX = 33;
const RIGHT_EYE_IDX = 263;
const NOSE_TIP_IDX = 1;
const MOUTH_CENTER_IDX = 13;

function getFaceBounds(lms: NormalizedLandmark[]) {
  let minX = 1, maxX = 0, minY = 1, maxY = 0;
  let cx = 0, cy = 0;
  const count = Math.min(468, lms.length);
  for (let i = 0; i < count; i++) {
    const lm = lms[i];
    cx += lm.x;
    cy += lm.y;
    if (lm.x < minX) minX = lm.x;
    if (lm.x > maxX) maxX = lm.x;
    if (lm.y < minY) minY = lm.y;
    if (lm.y > maxY) maxY = lm.y;
  }
  cx /= Math.max(1, count);
  cy /= Math.max(1, count);
  return {
    cx,
    cy,
    minX,
    maxX,
    minY,
    maxY,
    width: Math.max(0.01, maxX - minX),
    height: Math.max(0.01, maxY - minY),
  };
}

/**
 * Computes live pixel and ratio alignment metrics between a source portrait and a target face
 * under the active SwapSettings transform.
 * Because MediaPipe Delaunay UV warping already maps source landmarks 1:1 onto target landmarks,
 * any non-zero offsetX/offsetY or scale != 100 introduces geometric drift relative to exact lock.
 */
export function computeAlignmentMetrics(params: {
  slotIndex: number;
  sourceName: string;
  sourceLandmarks: NormalizedLandmark[];
  targetLandmarks: NormalizedLandmark[];
  settings: SwapSettings;
  videoWidth: number;
  videoHeight: number;
}): AlignmentMetrics {
  const {
    slotIndex,
    sourceName,
    sourceLandmarks,
    targetLandmarks,
    settings,
    videoWidth,
    videoHeight,
  } = params;

  const tBounds = getFaceBounds(targetLandmarks);

  const deltaXPx = (settings.offsetX / 100) * tBounds.width * videoWidth;
  const deltaYPx = (settings.offsetY / 100) * tBounds.height * videoHeight;

  const effectiveEyeRatio = settings.scale / 100;
  const jawRatio = settings.jawScale / 100;

  // Roll angle difference in degrees between source portrait pose and target video pose
  const sAngle = Math.atan2(
    sourceLandmarks[RIGHT_EYE_IDX].y - sourceLandmarks[LEFT_EYE_IDX].y,
    sourceLandmarks[RIGHT_EYE_IDX].x - sourceLandmarks[LEFT_EYE_IDX].x
  );
  const tAngle = Math.atan2(
    targetLandmarks[RIGHT_EYE_IDX].y - targetLandmarks[LEFT_EYE_IDX].y,
    targetLandmarks[RIGHT_EYE_IDX].x - targetLandmarks[LEFT_EYE_IDX].x
  );
  const rollDeg = ((tAngle - sAngle) * 180) / Math.PI;

  return {
    slotIndex,
    sourceName,
    deltaXPx,
    deltaYPx,
    eyeRatio: effectiveEyeRatio,
    rollDeg,
    jawRatio,
    recommendedOffsetX: 0,
    recommendedOffsetY: 0,
    recommendedScale: 100,
  };
}

/**
 * Draws the Alignment Assistant precision vector guides onto the 2D overlay canvas:
 * - Cyan crosshairs & horizon line for Target Face reference anchors
 * - Amber circles showing exact projected swap feature centers under active Scale/Offset
 */
export function drawAlignmentAssistantOverlay(params: {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  targetLandmarks: NormalizedLandmark[];
  sourceLandmarks: NormalizedLandmark[];
  settings: SwapSettings;
  metrics: AlignmentMetrics;
}): void {
  const { ctx, width, height, targetLandmarks, sourceLandmarks, settings, metrics } = params;
  if (targetLandmarks.length < 468 || sourceLandmarks.length < 468) return;

  const tBounds = getFaceBounds(targetLandmarks);

  const overallScale = settings.scale / 100;
  const shiftX = (settings.offsetX / 100) * tBounds.width;
  const shiftY = (settings.offsetY / 100) * tBounds.height;

  const toTargetPx = (lm: NormalizedLandmark) => ({
    x: lm.x * width,
    y: lm.y * height,
  });

  // Exact vertex transform used by WebGLFaceSwapRenderer for each target landmark
  const toProjectedSwapPx = (idx: number) => {
    const tLm = targetLandmarks[idx];
    const x = (tBounds.cx + (tLm.x - tBounds.cx) * overallScale + shiftX) * width;
    const y = (tBounds.cy + (tLm.y - tBounds.cy) * overallScale + shiftY) * height;
    return { x, y };
  };

  ctx.save();

  // 1. Target Bounding Box & Corner Brackets (Cyan)
  const bx = tBounds.minX * width;
  const by = tBounds.minY * height;
  const bw = tBounds.width * width;
  const bh = tBounds.height * height;
  const tick = Math.max(10, Math.min(20, bw * 0.12));

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  // Top-left
  ctx.moveTo(bx, by + tick);
  ctx.lineTo(bx, by);
  ctx.lineTo(bx + tick, by);
  // Top-right
  ctx.moveTo(bx + bw - tick, by);
  ctx.lineTo(bx + bw, by);
  ctx.lineTo(bx + bw, by + tick);
  // Bottom-left
  ctx.moveTo(bx, by + bh - tick);
  ctx.lineTo(bx, by + bh);
  ctx.lineTo(bx + tick, by + bh);
  // Bottom-right
  ctx.moveTo(bx + bw - tick, by + bh);
  ctx.lineTo(bx + bw, by + bh);
  ctx.lineTo(bx + bw, by + bh - tick);
  ctx.stroke();

  // Target midline axis (vertical + eye-line)
  const tL = toTargetPx(targetLandmarks[LEFT_EYE_IDX]);
  const tR = toTargetPx(targetLandmarks[RIGHT_EYE_IDX]);
  const tNose = toTargetPx(targetLandmarks[NOSE_TIP_IDX]);
  const tMouth = toTargetPx(targetLandmarks[MOUTH_CENTER_IDX]);

  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.beginPath();
  ctx.moveTo(tL.x, tL.y);
  ctx.lineTo(tR.x, tR.y);
  ctx.moveTo(tBounds.cx * width, by);
  ctx.lineTo(tBounds.cx * width, by + bh);
  ctx.stroke();
  ctx.setLineDash([]);

  // Draw Cyan Target Anchor Crosshairs
  const drawCrosshair = (pt: { x: number; y: number }, color: string, size = 5) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(pt.x - size, pt.y);
    ctx.lineTo(pt.x + size, pt.y);
    ctx.moveTo(pt.x, pt.y - size);
    ctx.lineTo(pt.x, pt.y + size);
    ctx.stroke();
  };

  [tL, tR, tNose, tMouth].forEach((pt) => drawCrosshair(pt, '#38bdf8', 5));

  // 2. Projected Swap Anchor Crosshairs (Amber)
  const sL = toProjectedSwapPx(LEFT_EYE_IDX);
  const sR = toProjectedSwapPx(RIGHT_EYE_IDX);
  const sNose = toProjectedSwapPx(NOSE_TIP_IDX);
  const sMouth = toProjectedSwapPx(MOUTH_CENTER_IDX);

  ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(sL.x, sL.y);
  ctx.lineTo(sR.x, sR.y);
  ctx.stroke();

  [sL, sR, sNose, sMouth].forEach((pt) => {
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
    ctx.stroke();
  });

  // 3. Delta Vector between Target Nose & Projected Swap Nose
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(tNose.x, tNose.y);
  ctx.lineTo(sNose.x, sNose.y);
  ctx.stroke();

  // Slot Label
  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.fillStyle = '#38bdf8';
  ctx.fillText(
    `Face #${metrics.slotIndex + 1} · ${metrics.sourceName}`,
    bx,
    Math.max(14, by - 8)
  );

  ctx.restore();
}

export interface AutoPilotCalibrationResult {
  scale: number;
  offsetX: number;
  offsetY: number;
  jawScale: number;
  foreheadCrop: number;
}

/**
 * Locks exact 1:1 landmark-to-landmark correspondence (scale=100, offset=0, jawScale=100)
 * so swapped eyes, nose, and mouth never drift off the target face, while computing
 * adaptive forehead hairline feathering.
 */
export function computeAutoPilotCalibration(params: {
  sourceLandmarks: NormalizedLandmark[];
  targetLandmarks: NormalizedLandmark[];
}): AutoPilotCalibrationResult {
  const { sourceLandmarks, targetLandmarks } = params;
  if (sourceLandmarks.length < 468 || targetLandmarks.length < 468) {
    return { scale: 100, offsetX: 0, offsetY: 0, jawScale: 100, foreheadCrop: 18 };
  }

  const tBounds = getFaceBounds(targetLandmarks);

  // Adaptive forehead hairline crop: preserve target hair/forehead when eyebrows sit lower
  const browMidY = (targetLandmarks[105].y + targetLandmarks[334].y) * 0.5;
  const foreheadRatio = (browMidY - tBounds.minY) / tBounds.height;
  const foreheadCrop = Math.max(18, Math.min(26, Math.round(foreheadRatio * 84)));

  return {
    scale: 100,
    offsetX: 0,
    offsetY: 0,
    jawScale: 100,
    foreheadCrop,
  };
}
