import type {
  AlignmentMetrics,
  NormalizedLandmark,
  SwapSettings,
} from '../types/studio';

const LEFT_EYE_IDX = 33;
const RIGHT_EYE_IDX = 263;
const NOSE_TIP_IDX = 1;
const MOUTH_CENTER_IDX = 13;
const LEFT_JAW_IDX = 234;
const RIGHT_JAW_IDX = 454;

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

function getInnerFeatureCenter(lms: NormalizedLandmark[]) {
  const lEye = lms[LEFT_EYE_IDX];
  const rEye = lms[RIGHT_EYE_IDX];
  const nose = lms[NOSE_TIP_IDX];
  const mouth = lms[MOUTH_CENTER_IDX];
  return {
    x: (lEye.x + rEye.x + nose.x + mouth.x) / 4,
    y: (lEye.y + rEye.y + nose.y + mouth.y) / 4,
  };
}

/**
 * Computes live pixel and ratio alignment metrics between a source portrait and a target face
 * under the active SwapSettings transform.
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

  const sBounds = getFaceBounds(sourceLandmarks);
  const tBounds = getFaceBounds(targetLandmarks);

  const sFeat = getInnerFeatureCenter(sourceLandmarks);
  const tFeat = getInnerFeatureCenter(targetLandmarks);

  // Relative feature position inside canonical oval box
  const sRelX = (sFeat.x - sBounds.cx) / sBounds.width;
  const sRelY = (sFeat.y - sBounds.cy) / sBounds.height;
  const tRelX = (tFeat.x - tBounds.cx) / tBounds.width;
  const tRelY = (tFeat.y - tBounds.cy) / tBounds.height;

  // Natural proportion offset + user manual offset
  const naturalDiffX = tRelX - sRelX;
  const naturalDiffY = tRelY - sRelY;

  const netOffsetFracX = naturalDiffX - settings.offsetX / 100;
  const netOffsetFracY = naturalDiffY - settings.offsetY / 100;

  const deltaXPx = netOffsetFracX * tBounds.width * videoWidth;
  const deltaYPx = netOffsetFracY * tBounds.height * videoHeight;

  // Eye-to-eye proportion ratio relative to face width
  const sEyeSpan = Math.hypot(
    sourceLandmarks[RIGHT_EYE_IDX].x - sourceLandmarks[LEFT_EYE_IDX].x,
    sourceLandmarks[RIGHT_EYE_IDX].y - sourceLandmarks[LEFT_EYE_IDX].y
  );
  const tEyeSpan = Math.hypot(
    targetLandmarks[RIGHT_EYE_IDX].x - targetLandmarks[LEFT_EYE_IDX].x,
    targetLandmarks[RIGHT_EYE_IDX].y - targetLandmarks[LEFT_EYE_IDX].y
  );

  const sEyeNorm = sEyeSpan / sBounds.width;
  const tEyeNorm = tEyeSpan / tBounds.width;
  const baseEyeRatio = tEyeNorm / Math.max(0.01, sEyeNorm);
  const effectiveEyeRatio = baseEyeRatio / Math.max(0.5, settings.scale / 100);

  // Jaw width ratio
  const sJawSpan = Math.hypot(
    sourceLandmarks[RIGHT_JAW_IDX].x - sourceLandmarks[LEFT_JAW_IDX].x,
    sourceLandmarks[RIGHT_JAW_IDX].y - sourceLandmarks[LEFT_JAW_IDX].y
  );
  const tJawSpan = Math.hypot(
    targetLandmarks[RIGHT_JAW_IDX].x - targetLandmarks[LEFT_JAW_IDX].x,
    targetLandmarks[RIGHT_JAW_IDX].y - targetLandmarks[LEFT_JAW_IDX].y
  );
  const jawRatio =
    (tJawSpan / tBounds.width) /
    Math.max(0.01, (sJawSpan / sBounds.width) * (settings.jawScale / 100));

  // Roll angle difference in degrees
  const sAngle = Math.atan2(
    sourceLandmarks[RIGHT_EYE_IDX].y - sourceLandmarks[LEFT_EYE_IDX].y,
    sourceLandmarks[RIGHT_EYE_IDX].x - sourceLandmarks[LEFT_EYE_IDX].x
  );
  const tAngle = Math.atan2(
    targetLandmarks[RIGHT_EYE_IDX].y - targetLandmarks[LEFT_EYE_IDX].y,
    targetLandmarks[RIGHT_EYE_IDX].x - targetLandmarks[LEFT_EYE_IDX].x
  );
  const rollDeg = ((tAngle - sAngle) * 180) / Math.PI;

  const recommendedOffsetX = Math.max(-15, Math.min(15, Math.round(naturalDiffX * 100)));
  const recommendedOffsetY = Math.max(-15, Math.min(15, Math.round(naturalDiffY * 100)));
  const recommendedScale = Math.max(85, Math.min(115, Math.round(baseEyeRatio * 100)));

  return {
    slotIndex,
    sourceName,
    deltaXPx,
    deltaYPx,
    eyeRatio: effectiveEyeRatio,
    rollDeg,
    jawRatio,
    recommendedOffsetX,
    recommendedOffsetY,
    recommendedScale,
  };
}

/**
 * Draws the Alignment Assistant precision vector guides onto the 2D overlay canvas:
 * - Cyan crosshairs & horizon line for Target Face reference anchors
 * - Amber crosshairs & projected box for Source Face transformed alignment anchors
 * - Delta connector vector between target and source centroids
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
  const sBounds = getFaceBounds(sourceLandmarks);

  const overallScale = settings.scale / 100;
  const shiftX = (settings.offsetX / 100) * tBounds.width;
  const shiftY = (settings.offsetY / 100) * tBounds.height;

  const toTargetPx = (lm: NormalizedLandmark) => ({
    x: lm.x * width,
    y: lm.y * height,
  });

  // Transform source landmarks into target space using current Scale + Offsets
  const toProjectedSourcePx = (idx: number) => {
    const sLm = sourceLandmarks[idx];
    const relX = (sLm.x - sBounds.cx) / sBounds.width;
    const relY = (sLm.y - sBounds.cy) / sBounds.height;
    const x = (tBounds.cx + relX * tBounds.width * overallScale + shiftX) * width;
    const y = (tBounds.cy + relY * tBounds.height * overallScale + shiftY) * height;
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

  // 2. Projected Source Anchor Crosshairs (Amber)
  const sL = toProjectedSourcePx(LEFT_EYE_IDX);
  const sR = toProjectedSourcePx(RIGHT_EYE_IDX);
  const sNose = toProjectedSourcePx(NOSE_TIP_IDX);
  const sMouth = toProjectedSourcePx(MOUTH_CENTER_IDX);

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

  // 3. Delta Vector between Target Nose & Projected Source Nose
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
