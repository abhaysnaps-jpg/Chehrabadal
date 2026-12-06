import Delaunator from 'delaunator';
import type { NormalizedLandmark } from '../types/studio';
import {
  CHIN_BOTTOM_IDX,
  FACE_OVAL_INDICES,
  FOREHEAD_TOP_IDX,
  INNER_MOUTH_INDICES,
  LEFT_EYE_INDICES,
  LOWER_INNER_LIP_IDX,
  RIGHT_EYE_INDICES,
  UPPER_INNER_LIP_IDX,
} from './faceConstants';

export interface FaceMeshTopology {
  /** Flattened triangle vertex indices [i0, i1, i2, ...] inside the face oval */
  triangles: Uint16Array;
  /** Number of valid triangles */
  triangleCount: number;
  /** Whether each triangle is inside the inner mouth opening */
  innerMouthFlags: Uint8Array;
  /** Per-landmark feather alpha (0.0 at outer oval -> 1.0 deep interior) for all 468 points */
  baseEdgeAlphas: Float32Array;
  /** Set of outer face oval landmark indices for optional jaw scaling */
  outerRingMask: Uint8Array;
  /** Per-landmark inner mouth feather weight (0..1) for smooth lip/teeth transitions */
  innerMouthVertexWeights: Float32Array;
  /** Per-landmark eye opening weight (0..1) for natural blink & gaze adaptation */
  eyeRegionWeights: Float32Array;
}

export interface FaceExpressionState {
  mouthOpenRatio: number;
  leftEyeOpenness: number;
  rightEyeOpenness: number;
  blinkFactor: number;
  /** Estimated horizontal head yaw (-1 turned left .. 0 frontal .. +1 turned right) */
  headYaw: number;
  /** Estimated vertical head pitch (-1 looking up .. 0 level .. +1 looking down) */
  headPitch: number;
  /** Normalized smile intensity (0 neutral .. 1 broad smile) */
  smileFactor: number;
  /** Normalized brow elevation (0 relaxed .. 1 raised/surprised) */
  browRaiseFactor: number;
}

function pointInPolygon(x: number, y: number, polygon: Array<{ x: number; y: number }>): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Builds deterministic Delaunay triangulation on the 468 source face landmarks,
 * trims triangles outside the FACE_OVAL boundary, marks inner mouth & eye weights,
 * and computes BFS topological distance from FACE_OVAL for smooth edge feathering.
 */
export function buildFaceMeshTopology(
  sourceLandmarks: NormalizedLandmark[],
  imageWidth: number,
  imageHeight: number
): FaceMeshTopology {
  const numPoints = Math.min(468, sourceLandmarks.length);
  const coords = new Float64Array(numPoints * 2);

  for (let i = 0; i < numPoints; i++) {
    coords[i * 2] = sourceLandmarks[i].x * imageWidth;
    coords[i * 2 + 1] = sourceLandmarks[i].y * imageHeight;
  }

  const delaunay = new Delaunator(coords);
  const rawTriangles = delaunay.triangles;

  const ovalPoly = FACE_OVAL_INDICES.map((idx) => ({
    x: sourceLandmarks[idx].x * imageWidth,
    y: sourceLandmarks[idx].y * imageHeight,
  }));

  const mouthPoly = INNER_MOUTH_INDICES.map((idx) => ({
    x: sourceLandmarks[idx].x * imageWidth,
    y: sourceLandmarks[idx].y * imageHeight,
  }));

  const leftEyePoly = LEFT_EYE_INDICES.map((idx) => ({
    x: sourceLandmarks[idx].x * imageWidth,
    y: sourceLandmarks[idx].y * imageHeight,
  }));

  const rightEyePoly = RIGHT_EYE_INDICES.map((idx) => ({
    x: sourceLandmarks[idx].x * imageWidth,
    y: sourceLandmarks[idx].y * imageHeight,
  }));

  const validTriangles: number[] = [];
  const validMouthFlags: number[] = [];

  // Build adjacency graph for BFS distance from outer oval
  const adjacency: Set<number>[] = Array.from({ length: numPoints }, () => new Set<number>());

  for (let t = 0; t < rawTriangles.length; t += 3) {
    const a = rawTriangles[t];
    const b = rawTriangles[t + 1];
    const c = rawTriangles[t + 2];

    const cx = (coords[a * 2] + coords[b * 2] + coords[c * 2]) / 3;
    const cy = (coords[a * 2 + 1] + coords[b * 2 + 1] + coords[c * 2 + 1]) / 3;

    if (!pointInPolygon(cx, cy, ovalPoly)) {
      continue;
    }

    validTriangles.push(a, b, c);
    validMouthFlags.push(pointInPolygon(cx, cy, mouthPoly) ? 1 : 0);

    adjacency[a].add(b);
    adjacency[a].add(c);
    adjacency[b].add(a);
    adjacency[b].add(c);
    adjacency[c].add(a);
    adjacency[c].add(b);
  }

  // BFS topological hops inward from FACE_OVAL
  const hopDist = new Int16Array(numPoints).fill(-1);
  const outerRingMask = new Uint8Array(numPoints);
  const queue: number[] = [];

  for (const idx of FACE_OVAL_INDICES) {
    if (idx < numPoints) {
      hopDist[idx] = 0;
      outerRingMask[idx] = 1;
      queue.push(idx);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    const nextDist = hopDist[curr] + 1;
    for (const neighbor of adjacency[curr]) {
      if (hopDist[neighbor] === -1) {
        hopDist[neighbor] = nextDist;
        queue.push(neighbor);
      }
    }
  }

  const baseEdgeAlphas = new Float32Array(numPoints);
  for (let i = 0; i < numPoints; i++) {
    const d = hopDist[i];
    if (d <= 0) {
      baseEdgeAlphas[i] = 0.0;
    } else if (d === 1) {
      baseEdgeAlphas[i] = 0.32;
    } else if (d === 2) {
      baseEdgeAlphas[i] = 0.72;
    } else if (d === 3) {
      baseEdgeAlphas[i] = 0.94;
    } else {
      baseEdgeAlphas[i] = 1.0;
    }
  }

  // Per-vertex inner mouth & eye opening weights for expression blending
  const innerMouthVertexWeights = new Float32Array(numPoints);
  for (const idx of INNER_MOUTH_INDICES) {
    if (idx < numPoints) innerMouthVertexWeights[idx] = 0.9;
  }
  for (let i = 0; i < numPoints; i++) {
    if (innerMouthVertexWeights[i] === 0) {
      const px = coords[i * 2];
      const py = coords[i * 2 + 1];
      if (pointInPolygon(px, py, mouthPoly)) {
        innerMouthVertexWeights[i] = 1.0;
      }
    }
  }

  const eyeRegionWeights = new Float32Array(numPoints);
  for (const idx of LEFT_EYE_INDICES) {
    if (idx < numPoints) eyeRegionWeights[idx] = 0.85;
  }
  for (const idx of RIGHT_EYE_INDICES) {
    if (idx < numPoints) eyeRegionWeights[idx] = 0.85;
  }
  for (let i = 0; i < numPoints; i++) {
    if (eyeRegionWeights[i] === 0) {
      const px = coords[i * 2];
      const py = coords[i * 2 + 1];
      if (pointInPolygon(px, py, leftEyePoly) || pointInPolygon(px, py, rightEyePoly)) {
        eyeRegionWeights[i] = 1.0;
      }
    }
  }

  return {
    triangles: new Uint16Array(validTriangles),
    triangleCount: validTriangles.length / 3,
    innerMouthFlags: new Uint8Array(validMouthFlags),
    baseEdgeAlphas,
    outerRingMask,
    innerMouthVertexWeights,
    eyeRegionWeights,
  };
}

/**
 * Computes normalized mouth opening ratio relative to face vertical height.
 */
export function computeMouthOpenRatio(landmarks: NormalizedLandmark[]): number {
  if (landmarks.length < 468) return 0;
  const upper = landmarks[UPPER_INNER_LIP_IDX];
  const lower = landmarks[LOWER_INNER_LIP_IDX];
  const top = landmarks[FOREHEAD_TOP_IDX];
  const bottom = landmarks[CHIN_BOTTOM_IDX];

  const faceHeight = Math.hypot(bottom.x - top.x, bottom.y - top.y);
  if (faceHeight < 1e-5) return 0;
  const mouthGap = Math.hypot(lower.x - upper.x, lower.y - upper.y);
  return mouthGap / faceHeight;
}

/**
 * Computes live target eye openness and mouth opening state so the WebGL2 shader
 * can seamlessly adapt blinks, squints, and speech to the target face.
 */
export function computeFaceExpressionState(
  landmarks: NormalizedLandmark[]
): FaceExpressionState {
  if (landmarks.length < 468) {
    return {
      mouthOpenRatio: 0,
      leftEyeOpenness: 1,
      rightEyeOpenness: 1,
      blinkFactor: 0,
      headYaw: 0,
      headPitch: 0,
      smileFactor: 0,
      browRaiseFactor: 0,
    };
  }

  const mouthOpenRatio = computeMouthOpenRatio(landmarks);

  const lWidth = Math.max(
    1e-4,
    Math.hypot(landmarks[133].x - landmarks[33].x, landmarks[133].y - landmarks[33].y)
  );
  const lHeight = Math.hypot(landmarks[145].x - landmarks[159].x, landmarks[145].y - landmarks[159].y);
  const leftAspect = lHeight / lWidth;

  const rWidth = Math.max(
    1e-4,
    Math.hypot(landmarks[263].x - landmarks[362].x, landmarks[263].y - landmarks[362].y)
  );
  const rHeight = Math.hypot(landmarks[374].x - landmarks[386].x, landmarks[374].y - landmarks[386].y);
  const rightAspect = rHeight / rWidth;

  // Typical open eye aspect is ~0.24 - 0.36; closed blink is <= 0.14
  const leftEyeOpenness = Math.min(1, Math.max(0, (leftAspect - 0.11) / 0.17));
  const rightEyeOpenness = Math.min(1, Math.max(0, (rightAspect - 0.11) / 0.17));
  const minEyeOpen = Math.min(leftEyeOpenness, rightEyeOpenness);
  const blinkFactor = 1 - minEyeOpen;

  // 3D horizontal head yaw from nose tip (1) relative to left (234) and right (454) cheek anchors
  const leftCheekX = landmarks[234].x;
  const rightCheekX = landmarks[454].x;
  const midCheekX = (leftCheekX + rightCheekX) * 0.5;
  const halfSpan = Math.max(0.01, Math.abs(rightCheekX - leftCheekX) * 0.5);
  const headYaw = Math.max(-1, Math.min(1, (landmarks[1].x - midCheekX) / halfSpan));

  // Vertical head pitch from nose tip relative to eye midpoint and face height
  const faceHeight = Math.max(
    1e-4,
    Math.hypot(
      landmarks[CHIN_BOTTOM_IDX].x - landmarks[FOREHEAD_TOP_IDX].x,
      landmarks[CHIN_BOTTOM_IDX].y - landmarks[FOREHEAD_TOP_IDX].y
    )
  );
  const eyeMidY = (landmarks[33].y + landmarks[263].y) * 0.5;
  const noseOffsetRatio = (landmarks[1].y - eyeMidY) / faceHeight;
  const headPitch = Math.max(-1, Math.min(1, (noseOffsetRatio - 0.22) * 3.5));

  // Smile intensity from mouth corner width vs cheek span + corner lift relative to lip center
  const cheekWidth = Math.max(
    1e-4,
    Math.hypot(landmarks[454].x - landmarks[234].x, landmarks[454].y - landmarks[234].y)
  );
  const mouthWidth = Math.hypot(
    landmarks[291].x - landmarks[61].x,
    landmarks[291].y - landmarks[61].y
  );
  const cornerMidY = (landmarks[61].y + landmarks[291].y) * 0.5;
  const lipLift = (landmarks[UPPER_INNER_LIP_IDX].y - cornerMidY) / faceHeight;
  const widthSmile = Math.max(0, (mouthWidth / cheekWidth - 0.37) / 0.16);
  const liftSmile = Math.max(0, (lipLift + 0.01) / 0.045);
  const smileFactor = Math.min(1, Math.max(0, widthSmile * 0.65 + liftSmile * 0.35));

  // Brow elevation (surprise / emphasis) from brow-to-eyelid vertical gap
  const leftBrowGap = Math.max(0, landmarks[159].y - landmarks[105].y);
  const rightBrowGap = Math.max(0, landmarks[386].y - landmarks[334].y);
  const avgBrowRatio = ((leftBrowGap + rightBrowGap) * 0.5) / faceHeight;
  const browRaiseFactor = Math.min(1, Math.max(0, (avgBrowRatio - 0.075) / 0.065));

  return {
    mouthOpenRatio,
    leftEyeOpenness,
    rightEyeOpenness,
    blinkFactor,
    headYaw,
    headPitch,
    smileFactor,
    browRaiseFactor,
  };
}
