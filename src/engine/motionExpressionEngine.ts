import type {
  LiveTrackingTelemetry,
  MotionLevel,
  NormalizedLandmark,
  SwapSettings,
} from '../types/studio';
import type { ColorStats } from './colorMatcher';
import { computeFaceExpressionState, type FaceExpressionState } from './faceMeshTopology';

export interface ExpressionSignature {
  mouthOpenRatio: number;
  smileFactor: number;
  browRaiseFactor: number;
  headYaw: number;
  headPitch: number;
  blinkFactor: number;
}

export interface MotionEvaluationOutput {
  telemetry: LiveTrackingTelemetry;
  adaptedSettings: SwapSettings;
  shouldCapture: boolean;
  captureReason: string;
}

function getFaceCenterAndSize(lms: NormalizedLandmark[]): {
  cx: number;
  cy: number;
  width: number;
  height: number;
} {
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  let sx = 0;
  let sy = 0;
  const count = Math.min(468, lms.length);
  for (let i = 0; i < count; i += 4) {
    const lm = lms[i];
    sx += lm.x;
    sy += lm.y;
    if (lm.x < minX) minX = lm.x;
    if (lm.x > maxX) maxX = lm.x;
    if (lm.y < minY) minY = lm.y;
    if (lm.y > maxY) maxY = lm.y;
  }
  const n = Math.max(1, Math.ceil(count / 4));
  return {
    cx: sx / n,
    cy: sy / n,
    width: Math.max(0.01, maxX - minX),
    height: Math.max(0.01, maxY - minY),
  };
}

export function classifyExpressionLabel(expr: FaceExpressionState): string {
  if (expr.blinkFactor > 0.65) return 'Blinking';
  if (expr.browRaiseFactor > 0.52 && expr.mouthOpenRatio > 0.032) return 'Surprised';
  if (expr.smileFactor > 0.48 && expr.mouthOpenRatio > 0.035) return 'Laughing / Open';
  if (expr.smileFactor > 0.42) return 'Smiling';
  if (expr.mouthOpenRatio > 0.03) return 'Talking / Open';
  if (expr.browRaiseFactor > 0.55) return 'Raised Brows';
  if (Math.abs(expr.headYaw) > 0.34) return 'Head Turn';
  return 'Neutral';
}

function expressionDistance(a: ExpressionSignature, b: ExpressionSignature): number {
  const mouthDiff = Math.abs(a.mouthOpenRatio - b.mouthOpenRatio) * 7.5;
  const smileDiff = Math.abs(a.smileFactor - b.smileFactor) * 1.1;
  const browDiff = Math.abs(a.browRaiseFactor - b.browRaiseFactor) * 0.9;
  const yawDiff = Math.abs(a.headYaw - b.headYaw) * 0.85;
  const pitchDiff = Math.abs(a.headPitch - b.headPitch) * 0.75;
  return mouthDiff + smileDiff + browDiff + yawDiff + pitchDiff;
}

/**
 * Tracks live facial motion, camera vibrations, and changing expressions across video/live frames
 * to continuously adapt face matching parameters and trigger automatic best-frame captures.
 */
export class MotionExpressionEngine {
  private prevCenter: { x: number; y: number } | null = null;
  private prevVelocity: { vx: number; vy: number } = { vx: 0, vy: 0 };
  private prevTimestampSec: number | null = null;
  private smoothedVibration = 0;
  private smoothedSpeed = 0;

  private lastCaptureWallMs = 0;
  private lastCaptureSignature: ExpressionSignature | null = null;
  private lastCaptureCenter: { x: number; y: number } | null = null;
  private lastCaptureLabel = '';
  private firstFrameLockedAtMs: number | null = null;

  public reset(): void {
    this.prevCenter = null;
    this.prevVelocity = { vx: 0, vy: 0 };
    this.prevTimestampSec = null;
    this.smoothedVibration = 0;
    this.smoothedSpeed = 0;
    this.lastCaptureWallMs = 0;
    this.lastCaptureSignature = null;
    this.lastCaptureCenter = null;
    this.lastCaptureLabel = '';
    this.firstFrameLockedAtMs = null;
  }

  public evaluateFrame(params: {
    faces: NormalizedLandmark[][];
    srcColorStats: ColorStats | null;
    dstColorStats: ColorStats | null;
    baseSettings: SwapSettings;
    timestampSec: number;
    isCoasting: boolean;
    autoCaptureActive: boolean;
    isPlaybackRunning: boolean;
  }): MotionEvaluationOutput {
    const {
      faces,
      srcColorStats,
      dstColorStats,
      baseSettings,
      timestampSec,
      isCoasting,
      autoCaptureActive,
      isPlaybackRunning,
    } = params;

    if (faces.length === 0 || !faces[0] || faces[0].length < 468) {
      this.firstFrameLockedAtMs = null;
      return {
        telemetry: {
          matchScore: 0,
          expressionLabel: 'Searching',
          motionLevel: 'Steady',
          vibrationLevel: 0,
          isCoasting: false,
        },
        adaptedSettings: baseSettings,
        shouldCapture: false,
        captureReason: '',
      };
    }

    const primaryFace = faces[0];
    const bounds = getFaceCenterAndSize(primaryFace);
    const expr = computeFaceExpressionState(primaryFace);
    const exprLabel = classifyExpressionLabel(expr);
    const nowWallMs = performance.now();

    if (this.firstFrameLockedAtMs === null) {
      this.firstFrameLockedAtMs = nowWallMs;
    }

    // Estimate linear speed (running/panning) and high-frequency acceleration reversals (camera vibration)
    let dt = 0;
    const isDuplicateTimestamp =
      this.prevTimestampSec !== null && Math.abs(timestampSec - this.prevTimestampSec) < 1e-5;
    const wrappedBackward = this.prevTimestampSec !== null && timestampSec < this.prevTimestampSec - 0.05;
    if (
      !isDuplicateTimestamp &&
      !wrappedBackward &&
      this.prevTimestampSec !== null &&
      timestampSec > this.prevTimestampSec &&
      timestampSec - this.prevTimestampSec < 0.35
    ) {
      dt = Math.max(1 / 120, timestampSec - this.prevTimestampSec);
    }

    if (this.prevCenter && dt > 0) {
      const vx = (bounds.cx - this.prevCenter.x) / dt;
      const vy = (bounds.cy - this.prevCenter.y) / dt;
      const speed = Math.hypot(vx, vy);

      // Vibration score detects rapid back-and-forth direction flips or sudden bounce
      const dvx = vx - this.prevVelocity.vx;
      const dvy = vy - this.prevVelocity.vy;
      const accel = Math.hypot(dvx, dvy);
      const dotSign = vx * this.prevVelocity.vx + vy * this.prevVelocity.vy;
      const reversalBoost = dotSign < 0 ? 1.45 : 1.0;

      const rawVib = Math.min(100, (accel * reversalBoost) * 14);
      this.smoothedSpeed = this.smoothedSpeed * 0.72 + speed * 0.28;
      this.smoothedVibration = this.smoothedVibration * 0.75 + rawVib * 0.25;
      this.prevVelocity = { vx, vy };
    } else if (wrappedBackward) {
      this.prevVelocity = { vx: 0, vy: 0 };
    } else if (!isDuplicateTimestamp) {
      this.smoothedSpeed *= 0.85;
      this.smoothedVibration *= 0.85;
      this.prevVelocity = { vx: 0, vy: 0 };
    }

    this.prevCenter = { x: bounds.cx, y: bounds.cy };
    this.prevTimestampSec = timestampSec;

    const motionLevel: MotionLevel =
      this.smoothedVibration >= 26
        ? 'Vibration'
        : this.smoothedSpeed >= 0.16
          ? 'Running'
          : 'Steady';

    // Continuous Face Match Score (0..100%)
    const yawPenalty = Math.min(18, Math.abs(expr.headYaw) * 16);
    const coastPenalty = isCoasting ? 10 : 0;
    const vibPenalty = Math.min(8, this.smoothedVibration * 0.08);
    let colorHarmony = 96;
    if (srcColorStats && dstColorStats) {
      const meanDelta = Math.hypot(
        srcColorStats.mean[0] - dstColorStats.mean[0],
        srcColorStats.mean[1] - dstColorStats.mean[1],
        srcColorStats.mean[2] - dstColorStats.mean[2]
      );
      colorHarmony = Math.max(76, 100 - meanDelta * 32);
    }
    const rawScore = 98 - yawPenalty * 0.5 - coastPenalty - vibPenalty;
    const matchScore = Math.round(Math.max(55, Math.min(99, rawScore * 0.65 + colorHarmony * 0.35)));

    // Continuous Face Matching adaptation (only adjusts dynamically when autoPilot is enabled)
    let adaptedSettings = baseSettings;
    if (baseSettings.autoPilot) {
      // Adapt forehead crop dynamically as head tilts up/down while running
      const pitchAdjust = Math.round(expr.headPitch * 5);
      const dynamicForehead = Math.max(12, Math.min(28, baseSettings.foreheadCrop + pitchAdjust));

      // Boost expression tracking responsiveness during active smiles / speech / surprise
      const exprEnergy = Math.min(
        1,
        expr.smileFactor * 0.6 + expr.browRaiseFactor * 0.5 + expr.mouthOpenRatio * 10
      );
      const dynamicExprTransfer = Math.round(
        Math.min(98, Math.max(baseSettings.expressionTransfer, 82 + exprEnergy * 14))
      );
      const dynamicColorMatch = Math.round(
        Math.min(96, Math.max(baseSettings.colorMatch, 84 + (motionLevel !== 'Steady' ? 6 : 0)))
      );
      const dynamicLightingMatch = Math.round(
        Math.min(96, Math.max(baseSettings.lightingMatch, 82 + (motionLevel !== 'Steady' ? 6 : 0)))
      );

      adaptedSettings = {
        ...baseSettings,
        foreheadCrop: dynamicForehead,
        expressionTransfer: dynamicExprTransfer,
        colorMatch: dynamicColorMatch,
        lightingMatch: dynamicLightingMatch,
      };
    }

    // Smart Auto-Capture evaluation on live playback / camera
    let shouldCapture = false;
    let captureReason = '';

    if (
      autoCaptureActive &&
      isPlaybackRunning &&
      !isCoasting &&
      expr.blinkFactor < 0.55 &&
      matchScore >= 64
    ) {
      const currSig: ExpressionSignature = {
        mouthOpenRatio: expr.mouthOpenRatio,
        smileFactor: expr.smileFactor,
        browRaiseFactor: expr.browRaiseFactor,
        headYaw: expr.headYaw,
        headPitch: expr.headPitch,
        blinkFactor: expr.blinkFactor,
      };

      const elapsedSinceLast = nowWallMs - this.lastCaptureWallMs;

      if (!this.lastCaptureSignature) {
        // Capture initial locked portrait cleanly once stabilized for 350ms
        if (nowWallMs - this.firstFrameLockedAtMs >= 350) {
          shouldCapture = true;
          captureReason = `Initial Lock · ${exprLabel}`;
        }
      } else {
        const expDelta = expressionDistance(currSig, this.lastCaptureSignature);
        const displacement = this.lastCaptureCenter
          ? Math.hypot(bounds.cx - this.lastCaptureCenter.x, bounds.cy - this.lastCaptureCenter.y)
          : 0;
        const labelChanged = exprLabel !== this.lastCaptureLabel && exprLabel !== 'Blinking';

        if ((labelChanged && elapsedSinceLast >= 950) || (expDelta >= 0.42 && elapsedSinceLast >= 1150)) {
          shouldCapture = true;
          captureReason = `Expression: ${exprLabel}`;
        } else if (displacement >= 0.13 && elapsedSinceLast >= 1350) {
          shouldCapture = true;
          captureReason = `${motionLevel === 'Steady' ? 'Motion' : motionLevel} Pose`;
        } else if (motionLevel !== 'Steady' && expDelta >= 0.25 && elapsedSinceLast >= 1800) {
          shouldCapture = true;
          captureReason = `${motionLevel} · ${exprLabel}`;
        }
      }

      if (shouldCapture) {
        this.lastCaptureWallMs = nowWallMs;
        this.lastCaptureSignature = currSig;
        this.lastCaptureCenter = { x: bounds.cx, y: bounds.cy };
        this.lastCaptureLabel = exprLabel;
      }
    }

    return {
      telemetry: {
        matchScore,
        expressionLabel: exprLabel,
        motionLevel,
        vibrationLevel: Math.round(this.smoothedVibration),
        isCoasting,
      },
      adaptedSettings,
      shouldCapture,
      captureReason,
    };
  }
}
