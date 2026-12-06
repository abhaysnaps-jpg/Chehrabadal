import type { NormalizedLandmark, TemporalPostProcessSettings } from '../types/studio';
import type { ColorStats } from './colorMatcher';

/**
 * Velocity-adaptive One-Euro Filter for individual scalar channels.
 * Eliminates micro-jitter during steady poses while preserving crisp response on rapid head turns.
 */
class OneEuroScalarFilter {
  private prevValue: number | null = null;
  private prevDerivative = 0;
  private prevTimestampSec: number | null = null;

  private alpha(cutoffHz: number, dtSec: number): number {
    const tau = 1.0 / (2.0 * Math.PI * Math.max(0.001, cutoffHz));
    return 1.0 / (1.0 + tau / Math.max(1e-4, dtSec));
  }

  public filter(
    value: number,
    timestampSec: number,
    minCutoffHz: number,
    beta: number,
    dCutoffHz = 1.0
  ): number {
    if (this.prevValue === null || this.prevTimestampSec === null) {
      this.prevValue = value;
      this.prevTimestampSec = timestampSec;
      this.prevDerivative = 0;
      return value;
    }

    const dt = Math.max(1 / 240, timestampSec - this.prevTimestampSec);
    // If user jumped timeline discontinuously (> 0.5s), reset state cleanly
    if (dt > 0.5 || timestampSec < this.prevTimestampSec) {
      this.prevValue = value;
      this.prevTimestampSec = timestampSec;
      this.prevDerivative = 0;
      return value;
    }

    const rawDeriv = (value - this.prevValue) / dt;
    const edAlpha = this.alpha(dCutoffHz, dt);
    const smoothedDeriv = edAlpha * rawDeriv + (1 - edAlpha) * this.prevDerivative;

    const cutoff = minCutoffHz + beta * Math.abs(smoothedDeriv);
    const valAlpha = this.alpha(cutoff, dt);
    const filtered = valAlpha * value + (1 - valAlpha) * this.prevValue;

    this.prevValue = filtered;
    this.prevDerivative = smoothedDeriv;
    this.prevTimestampSec = timestampSec;
    return filtered;
  }

  public reset(): void {
    this.prevValue = null;
    this.prevDerivative = 0;
    this.prevTimestampSec = null;
  }
}

interface FaceFilterState {
  filtersX: OneEuroScalarFilter[];
  filtersY: OneEuroScalarFilter[];
  filtersZ: OneEuroScalarFilter[];
  lastGoodLandmarks: NormalizedLandmark[] | null;
  lastCentroid: { x: number; y: number } | null;
  velocity: { vx: number; vy: number };
  lastTimestampSec: number | null;
  missedFramesCount: number;
  smoothedColor: ColorStats | null;
  recentHistory: NormalizedLandmark[][];
}

function createFaceFilterState(numLandmarks = 478): FaceFilterState {
  return {
    filtersX: Array.from({ length: numLandmarks }, () => new OneEuroScalarFilter()),
    filtersY: Array.from({ length: numLandmarks }, () => new OneEuroScalarFilter()),
    filtersZ: Array.from({ length: numLandmarks }, () => new OneEuroScalarFilter()),
    lastGoodLandmarks: null,
    lastCentroid: null,
    velocity: { vx: 0, vy: 0 },
    lastTimestampSec: null,
    missedFramesCount: 0,
    smoothedColor: null,
    recentHistory: [],
  };
}

function computeFaceCentroid(lms: NormalizedLandmark[]): { x: number; y: number } {
  const count = Math.min(468, lms.length);
  if (count === 0) return { x: 0.5, y: 0.5 };
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < count; i += 4) {
    sx += lms[i].x;
    sy += lms[i].y;
  }
  const n = Math.ceil(count / 4);
  return { x: sx / n, y: sy / n };
}

/**
 * Computes average inter-frame local shape jump (centered on face centroids)
 * so fast running / camera pan translation is NOT flagged as an outlier spike.
 */
function measureFaceShapeJump(
  a: NormalizedLandmark[],
  cA: { x: number; y: number },
  b: NormalizedLandmark[],
  cB: { x: number; y: number }
): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let total = 0;
  let count = 0;
  for (let i = 0; i < len; i += 12) {
    const ax = a[i].x - cA.x;
    const ay = a[i].y - cA.y;
    const bx = b[i].x - cB.x;
    const by = b[i].y - cB.y;
    total += Math.hypot(ax - bx, ay - by);
    count++;
  }
  return count > 0 ? total / count : 0;
}

/**
 * Temporal Post-Processor implementing:
 * 1. Velocity-predicted centroid matching across frames so fast running faces stay locked
 * 2. Rigid translation boost + adaptive One-Euro filtering across all 468+ facial landmarks
 * 3. Bidirectional / multi-frame sliding window averaging (for batch & preview smoothing)
 * 4. Translation-invariant outlier spike rejection
 * 5. Velocity-coasted drop-frame hold on motion-blur frame drops
 * 6. Temporal exposure & RGB color stabilization
 */
export class TemporalPostProcessor {
  private faceStates: FaceFilterState[] = [];

  public reset(): void {
    this.faceStates = [];
  }

  public processFrame(params: {
    detectedFaces: NormalizedLandmark[][];
    rawColorStats: ColorStats[];
    timestampSec: number;
    settings: TemporalPostProcessSettings;
  }): {
    faces: NormalizedLandmark[][];
    colorStats: ColorStats[];
    stabilizedCount: number;
    isCoasting: boolean;
  } {
    const { detectedFaces, rawColorStats, timestampSec, settings } = params;

    if (!settings.enabled || settings.filterMode === 'off') {
      return {
        faces: detectedFaces,
        colorStats: rawColorStats,
        stabilizedCount: detectedFaces.length,
        isCoasting: false,
      };
    }

    // Map slider values (0..100) to physical One-Euro Filter parameters
    // Higher jitterSuppression -> lower minCutoffHz (0.45 Hz..6.2 Hz)
    const baseMinCutoffHz = 6.2 - (settings.jitterSuppression / 100) * 5.75;
    // Higher motionResponsiveness -> higher beta (0.4..34.0) for crisp response to vibrations & running
    const beta = 0.4 + (settings.motionResponsiveness / 100) * 33.6;

    // Color stabilization alpha (higher stabilization -> slower color adaptation)
    const colorAlpha = Math.max(0.08, 1.0 - (settings.colorStabilization / 100) * 0.88);

    // Handle video loop / backward seek cleanly before pairing centroids
    for (const st of this.faceStates) {
      if (st.lastTimestampSec !== null && timestampSec < st.lastTimestampSec - 0.05) {
        st.lastTimestampSec = null;
        st.velocity = { vx: 0, vy: 0 };
        st.recentHistory = [];
        for (const fx of st.filtersX) fx.reset();
        for (const fy of st.filtersY) fy.reset();
        for (const fz of st.filtersZ) fz.reset();
      }
    }

    // Pair incoming detections to existing filter states using velocity-predicted centroids
    const incomingCentroids = detectedFaces.map((f) => computeFaceCentroid(f));
    const slotToIncoming = new Map<number, number>();
    const usedIncoming = new Set<number>();

    const pairs: Array<{ slot: number; detIdx: number; dist: number }> = [];
    for (let slot = 0; slot < this.faceStates.length; slot++) {
      const state = this.faceStates[slot];
      const prevCenter = state.lastCentroid;
      if (!prevCenter) continue;

      const dtPred =
        state.lastTimestampSec !== null &&
        timestampSec >= state.lastTimestampSec &&
        timestampSec - state.lastTimestampSec < 0.35
          ? timestampSec - state.lastTimestampSec
          : 0;
      const predX = prevCenter.x + state.velocity.vx * dtPred;
      const predY = prevCenter.y + state.velocity.vy * dtPred;
      const speed = Math.hypot(state.velocity.vx, state.velocity.vy);
      const matchRadius = Math.min(0.38, 0.24 + speed * 0.14);

      for (let d = 0; d < detectedFaces.length; d++) {
        if (!detectedFaces[d] || detectedFaces[d].length < 468) continue;
        const c = incomingCentroids[d];
        const dist = Math.hypot(c.x - predX, c.y - predY);
        if (dist < matchRadius) {
          pairs.push({ slot, detIdx: d, dist });
        }
      }
    }
    pairs.sort((a, b) => a.dist - b.dist);
    for (const p of pairs) {
      if (slotToIncoming.has(p.slot) || usedIncoming.has(p.detIdx)) continue;
      slotToIncoming.set(p.slot, p.detIdx);
      usedIncoming.add(p.detIdx);
    }

    // Assign any unmatched incoming faces (sorted left-to-right for deterministic order) to free slots
    const unmatchedDet = detectedFaces
      .map((_, d) => d)
      .filter((d) => !usedIncoming.has(d) && detectedFaces[d] && detectedFaces[d].length >= 468)
      .sort((a, b) => incomingCentroids[a].x - incomingCentroids[b].x);

    for (const d of unmatchedDet) {
      let targetSlot = this.faceStates.findIndex(
        (st, idx) => !slotToIncoming.has(idx) && !st.lastGoodLandmarks
      );
      if (targetSlot === -1) {
        targetSlot = this.faceStates.length;
        this.faceStates.push(createFaceFilterState());
      }
      slotToIncoming.set(targetSlot, d);
      usedIncoming.add(d);
    }

    const outFaces: NormalizedLandmark[][] = [];
    const outStats: ColorStats[] = [];
    let anyCoasting = false;

    for (let slot = 0; slot < this.faceStates.length; slot++) {
      const state = this.faceStates[slot];
      const detIdx = slotToIncoming.get(slot);
      const incoming = detIdx !== undefined ? detectedFaces[detIdx] : undefined;

      if (!incoming || incoming.length < 468) {
        // Velocity-coasted drop-frame hold: keep swapped face locked on moving runner during brief blur drops
        const maxHold = Math.max(settings.dropFrameHold, 4);
        if (state.lastGoodLandmarks && state.missedFramesCount < maxHold) {
          state.missedFramesCount++;
          anyCoasting = true;
          const dt =
            state.lastTimestampSec !== null &&
            timestampSec > state.lastTimestampSec &&
            timestampSec - state.lastTimestampSec < 0.25
              ? timestampSec - state.lastTimestampSec
              : 1 / 30;
          const decay = Math.pow(0.78, state.missedFramesCount);
          const dx = state.velocity.vx * dt * decay;
          const dy = state.velocity.vy * dt * decay;
          const coasted =
            Math.abs(dx) > 1e-5 || Math.abs(dy) > 1e-5
              ? state.lastGoodLandmarks.map((lm) => ({
                  x: lm.x + dx,
                  y: lm.y + dy,
                  z: lm.z,
                }))
              : state.lastGoodLandmarks;

          state.lastGoodLandmarks = coasted;
          if (state.lastCentroid) {
            state.lastCentroid = {
              x: state.lastCentroid.x + dx,
              y: state.lastCentroid.y + dy,
            };
          }
          state.lastTimestampSec = timestampSec;
          outFaces.push(coasted);
          if (state.smoothedColor) outStats.push(state.smoothedColor);
        } else {
          state.lastGoodLandmarks = null;
          state.lastCentroid = null;
          state.velocity = { vx: 0, vy: 0 };
          state.lastTimestampSec = null;
          state.recentHistory = [];
        }
        continue;
      }

      const nextCentroid = incomingCentroids[detIdx!];
      const prevCentroid = state.lastCentroid;
      const dt =
        state.lastTimestampSec !== null &&
        timestampSec > state.lastTimestampSec &&
        timestampSec - state.lastTimestampSec < 0.4
          ? Math.max(1 / 240, timestampSec - state.lastTimestampSec)
          : 0;

      if (prevCentroid && dt > 0) {
        const instVx = (nextCentroid.x - prevCentroid.x) / dt;
        const instVy = (nextCentroid.y - prevCentroid.y) / dt;
        state.velocity = {
          vx: state.velocity.vx * 0.45 + instVx * 0.55,
          vy: state.velocity.vy * 0.45 + instVy * 0.55,
        };
      } else {
        state.velocity = { vx: 0, vy: 0 };
      }

      const globalShift = prevCentroid
        ? Math.hypot(nextCentroid.x - prevCentroid.x, nextCentroid.y - prevCentroid.y)
        : 0;
      const minCutoffHz =
        globalShift > 0.012
          ? Math.min(18, baseMinCutoffHz + globalShift * 320)
          : baseMinCutoffHz;

      // Outlier spike rejection on local facial deformation (preserves legitimate fast running motion)
      let candidate = incoming;
      if (settings.outlierRejection && state.lastGoodLandmarks && prevCentroid) {
        const shapeJump = measureFaceShapeJump(
          state.lastGoodLandmarks,
          prevCentroid,
          incoming,
          nextCentroid
        );
        if (shapeJump > 0.09 && shapeJump < 0.35) {
          candidate = incoming.map((lm, idx) => {
            const prev = state.lastGoodLandmarks![idx];
            const prevLocalX = prev.x - prevCentroid.x;
            const prevLocalY = prev.y - prevCentroid.y;
            const currLocalX = lm.x - nextCentroid.x;
            const currLocalY = lm.y - nextCentroid.y;
            return {
              x: nextCentroid.x + prevLocalX * 0.65 + currLocalX * 0.35,
              y: nextCentroid.y + prevLocalY * 0.65 + currLocalY * 0.35,
              z: prev.z * 0.65 + lm.z * 0.35,
            };
          });
        }
      }

      state.missedFramesCount = 0;
      state.lastCentroid = nextCentroid;
      state.lastTimestampSec = timestampSec;

      let filteredFace: NormalizedLandmark[];

      if (settings.filterMode === 'bidirectional') {
        // Sliding temporal Gaussian window over recent frames (radius 2..4 frames)
        const maxWin = Math.max(2, Math.round(2 + (settings.jitterSuppression / 100) * 4));
        state.recentHistory.push(candidate);
        if (state.recentHistory.length > maxWin) {
          state.recentHistory.shift();
        }

        const winLen = state.recentHistory.length;
        const weights: number[] = [];
        let weightSum = 0;
        for (let w = 0; w < winLen; w++) {
          const weight = (w + 1) / winLen;
          weights.push(weight);
          weightSum += weight;
        }

        filteredFace = candidate.map((lm, i) => {
          let sx = 0;
          let sy = 0;
          let sz = 0;
          for (let w = 0; w < winLen; w++) {
            const sample = state.recentHistory[w][i] || lm;
            sx += sample.x * weights[w];
            sy += sample.y * weights[w];
            sz += sample.z * weights[w];
          }
          return {
            x: sx / weightSum,
            y: sy / weightSum,
            z: sz / weightSum,
          };
        });
      } else {
        // Motion-adaptive One-Euro Filter: raises cutoff cleanly during fast camera shake/running
        filteredFace = candidate.map((lm, i) => {
          const fx = state.filtersX[i];
          const fy = state.filtersY[i];
          const fz = state.filtersZ[i];
          if (!fx || !fy || !fz) return lm;
          return {
            x: fx.filter(lm.x, timestampSec, minCutoffHz, beta),
            y: fy.filter(lm.y, timestampSec, minCutoffHz, beta),
            z: fz.filter(lm.z, timestampSec, minCutoffHz, beta),
          };
        });
      }

      state.lastGoodLandmarks = filteredFace;
      outFaces.push(filteredFace);

      // Stabilize color statistics over time
      const rawStat = rawColorStats[detIdx!];
      if (rawStat) {
        if (!state.smoothedColor) {
          state.smoothedColor = rawStat;
        } else {
          state.smoothedColor = {
            mean: [
              state.smoothedColor.mean[0] + (rawStat.mean[0] - state.smoothedColor.mean[0]) * colorAlpha,
              state.smoothedColor.mean[1] + (rawStat.mean[1] - state.smoothedColor.mean[1]) * colorAlpha,
              state.smoothedColor.mean[2] + (rawStat.mean[2] - state.smoothedColor.mean[2]) * colorAlpha,
            ],
            std: [
              state.smoothedColor.std[0] + (rawStat.std[0] - state.smoothedColor.std[0]) * colorAlpha,
              state.smoothedColor.std[1] + (rawStat.std[1] - state.smoothedColor.std[1]) * colorAlpha,
              state.smoothedColor.std[2] + (rawStat.std[2] - state.smoothedColor.std[2]) * colorAlpha,
            ],
          };
        }
        outStats.push(state.smoothedColor);
      }
    }

    return {
      faces: outFaces,
      colorStats: outStats,
      stabilizedCount: outFaces.length,
      isCoasting: anyCoasting,
    };
  }
}

/**
 * Bidirectional centered Savitzky-Golay / Gaussian smoothing pass over an ordered batch
 * of pre-decoded lookahead frames (used by the parallel batch export pipeline).
 */
export function smoothBatchBidirectional(
  batchFaces: NormalizedLandmark[][][], // [frameIdx][faceSlot][landmarkIdx]
  batchColorStats: ColorStats[][],
  settings: TemporalPostProcessSettings
): {
  smoothedBatchFaces: NormalizedLandmark[][][];
  smoothedBatchColors: ColorStats[][];
} {
  if (!settings.enabled || settings.filterMode === 'off' || batchFaces.length < 3) {
    return {
      smoothedBatchFaces: batchFaces,
      smoothedBatchColors: batchColorStats,
    };
  }

  const radius = Math.max(1, Math.round((settings.jitterSuppression / 100) * 3));
  const colorStrength = settings.colorStabilization / 100;

  const smoothedBatchFaces: NormalizedLandmark[][][] = batchFaces.map((facesInFrame, fIdx) => {
    return facesInFrame.map((faceLandmarks, slot) => {
      if (!faceLandmarks || faceLandmarks.length < 468) return faceLandmarks;

      // Collect centered window [fIdx - radius .. fIdx + radius]
      const samples: Array<{ lms: NormalizedLandmark[]; weight: number }> = [];
      let totalW = 0;

      for (let offset = -radius; offset <= radius; offset++) {
        const neighborIdx = fIdx + offset;
        if (neighborIdx < 0 || neighborIdx >= batchFaces.length) continue;
        const neighborFace = batchFaces[neighborIdx][slot];
        if (!neighborFace || neighborFace.length < 468) continue;

        // Skip outlier frames if local facial shape jump is excessive
        if (settings.outlierRejection && offset !== 0) {
          const jump = measureFaceShapeJump(
            faceLandmarks,
            computeFaceCentroid(faceLandmarks),
            neighborFace,
            computeFaceCentroid(neighborFace)
          );
          if (jump > 0.14) continue;
        }

        const sigma = Math.max(0.8, radius * 0.75);
        const w = Math.exp(-(offset * offset) / (2 * sigma * sigma));
        samples.push({ lms: neighborFace, weight: w });
        totalW += w;
      }

      if (samples.length <= 1 || totalW <= 0) return faceLandmarks;

      return faceLandmarks.map((lm, i) => {
        let sx = 0;
        let sy = 0;
        let sz = 0;
        for (const s of samples) {
          sx += s.lms[i].x * s.weight;
          sy += s.lms[i].y * s.weight;
          sz += s.lms[i].z * s.weight;
        }
        return {
          x: sx / totalW,
          y: sy / totalW,
          z: sz / totalW,
        };
      });
    });
  });

  const smoothedBatchColors: ColorStats[][] = batchColorStats.map((colorsInFrame, fIdx) => {
    if (colorStrength <= 0.05) return colorsInFrame;
    return colorsInFrame.map((stat, slot) => {
      let meanR = 0;
      let meanG = 0;
      let meanB = 0;
      let stdR = 0;
      let stdG = 0;
      let stdB = 0;
      let count = 0;

      for (let offset = -radius; offset <= radius; offset++) {
        const neighborIdx = fIdx + offset;
        if (neighborIdx < 0 || neighborIdx >= batchColorStats.length) continue;
        const nStat = batchColorStats[neighborIdx][slot];
        if (!nStat) continue;
        meanR += nStat.mean[0];
        meanG += nStat.mean[1];
        meanB += nStat.mean[2];
        stdR += nStat.std[0];
        stdG += nStat.std[1];
        stdB += nStat.std[2];
        count++;
      }

      if (count <= 1) return stat;
      return {
        mean: [
          stat.mean[0] * (1 - colorStrength) + (meanR / count) * colorStrength,
          stat.mean[1] * (1 - colorStrength) + (meanG / count) * colorStrength,
          stat.mean[2] * (1 - colorStrength) + (meanB / count) * colorStrength,
        ],
        std: [
          stat.std[0] * (1 - colorStrength) + (stdR / count) * colorStrength,
          stat.std[1] * (1 - colorStrength) + (stdG / count) * colorStrength,
          stat.std[2] * (1 - colorStrength) + (stdB / count) * colorStrength,
        ],
      };
    });
  });

  return { smoothedBatchFaces, smoothedBatchColors };
}
