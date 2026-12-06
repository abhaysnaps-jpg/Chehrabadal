import Delaunator from 'delaunator';
import type { NormalizedLandmark } from '../types/studio';
import {
  CHIN_BOTTOM_IDX,
  FACE_OVAL_INDICES,
  FOREHEAD_TOP_IDX,
  INNER_MOUTH_INDICES,
  LOWER_INNER_LIP_IDX,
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
 * trims triangles outside the FACE_OVAL boundary, marks inner mouth triangles,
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
      baseEdgeAlphas[i] = 0.42;
    } else if (d === 2) {
      baseEdgeAlphas[i] = 0.82;
    } else {
      baseEdgeAlphas[i] = 1.0;
    }
  }

  return {
    triangles: new Uint16Array(validTriangles),
    triangleCount: validTriangles.length / 3,
    innerMouthFlags: new Uint8Array(validMouthFlags),
    baseEdgeAlphas,
    outerRingMask,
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
