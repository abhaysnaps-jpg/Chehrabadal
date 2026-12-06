import type {
  ExtractedTargetFace,
  FaceDescriptor,
  NormalizedLandmark,
} from '../types/studio';
import type { ColorStats, SkinColorSampler } from './colorMatcher';
import { faceLandmarkerService } from './faceLandmarkerService';
import { computeFaceExpressionState } from './faceMeshTopology';

const LEFT_EYE_IDX = 33;
const RIGHT_EYE_IDX = 263;
const LEFT_JAW_IDX = 234;
const RIGHT_JAW_IDX = 454;

export function buildFaceDescriptor(
  landmarks: NormalizedLandmark[],
  colorStats: ColorStats
): { descriptor: FaceDescriptor; frontalScore: number } {
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  let sx = 0;
  let sy = 0;
  const count = Math.min(468, landmarks.length);

  for (let i = 0; i < count; i++) {
    const lm = landmarks[i];
    sx += lm.x;
    sy += lm.y;
    if (lm.x < minX) minX = lm.x;
    if (lm.x > maxX) maxX = lm.x;
    if (lm.y < minY) minY = lm.y;
    if (lm.y > maxY) maxY = lm.y;
  }

  const cx = sx / Math.max(1, count);
  const cy = sy / Math.max(1, count);
  const width = Math.max(0.01, maxX - minX);
  const height = Math.max(0.01, maxY - minY);

  const eyeSpan = Math.hypot(
    landmarks[RIGHT_EYE_IDX].x - landmarks[LEFT_EYE_IDX].x,
    landmarks[RIGHT_EYE_IDX].y - landmarks[LEFT_EYE_IDX].y
  );
  const jawSpan = Math.hypot(
    landmarks[RIGHT_JAW_IDX].x - landmarks[LEFT_JAW_IDX].x,
    landmarks[RIGHT_JAW_IDX].y - landmarks[LEFT_JAW_IDX].y
  );

  const expr = computeFaceExpressionState(landmarks);
  const frontalScore =
    (1 - Math.min(0.85, Math.abs(expr.headYaw) * 1.1)) * Math.sqrt(width * height);

  return {
    descriptor: {
      cx,
      cy,
      width,
      height,
      eyeToFaceRatio: eyeSpan / width,
      jawToFaceRatio: jawSpan / width,
      skinMean: [colorStats.mean[0], colorStats.mean[1], colorStats.mean[2]],
    },
    frontalScore,
  };
}

function descriptorDistance(a: FaceDescriptor, b: FaceDescriptor, spatialWeight = 0.65): number {
  const spatial = Math.hypot(a.cx - b.cx, a.cy - b.cy);
  const skin = Math.hypot(
    a.skinMean[0] - b.skinMean[0],
    a.skinMean[1] - b.skinMean[1],
    a.skinMean[2] - b.skinMean[2]
  );
  const prop =
    Math.abs(a.eyeToFaceRatio - b.eyeToFaceRatio) +
    Math.abs(a.jawToFaceRatio - b.jawToFaceRatio);
  return spatial * spatialWeight + skin * 1.55 + prop * 1.35;
}

export function cropFaceThumbnail(
  media: HTMLVideoElement | HTMLImageElement,
  landmarks: NormalizedLandmark[],
  size = 192
): string {
  const mediaW =
    media instanceof HTMLVideoElement
      ? media.videoWidth
      : media.naturalWidth || media.width;
  const mediaH =
    media instanceof HTMLVideoElement
      ? media.videoHeight
      : media.naturalHeight || media.height;

  if (mediaW <= 0 || mediaH <= 0 || landmarks.length < 468) return '';

  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (let i = 0; i < 468; i++) {
    const lm = landmarks[i];
    if (lm.x < minX) minX = lm.x;
    if (lm.x > maxX) maxX = lm.x;
    if (lm.y < minY) minY = lm.y;
    if (lm.y > maxY) maxY = lm.y;
  }

  const boxW = (maxX - minX) * mediaW;
  const boxH = (maxY - minY) * mediaH;
  const centerX = ((minX + maxX) * 0.5) * mediaW;
  const centerY = ((minY + maxY) * 0.48) * mediaH; // Slight upward bias to keep forehead/hair visible

  const cropSide = Math.max(48, Math.min(Math.max(mediaW, mediaH), Math.max(boxW, boxH) * 1.72));
  const sx = Math.max(0, Math.min(mediaW - cropSide, centerX - cropSide * 0.5));
  const sy = Math.max(0, Math.min(mediaH - cropSide, centerY - cropSide * 0.5));
  const sw = Math.min(cropSide, mediaW - sx);
  const sh = Math.min(cropSide, mediaH - sy);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.drawImage(media, sx, sy, sw, sh, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.88);
}

/**
 * Extracts unique faces from an uploaded still target photo instantly.
 */
export function extractFacesFromImage(
  image: HTMLImageElement,
  faces: NormalizedLandmark[][],
  sampler: SkinColorSampler
): ExtractedTargetFace[] {
  const ordered = faces
    .map((lms) => {
      const stats = sampler.sampleSkinStats(image, lms);
      const { descriptor, frontalScore } = buildFaceDescriptor(lms, stats);
      return { lms, descriptor, frontalScore };
    })
    .sort((a, b) => a.descriptor.cx - b.descriptor.cx);

  return ordered.map((item, idx) => ({
    slotIndex: idx,
    label: `Person #${idx + 1}`,
    thumbnailUrl: cropFaceThumbnail(image, item.lms),
    timestampSec: 0,
    appearances: 1,
    bestScore: item.frontalScore,
    landmarks: item.lms,
    descriptor: item.descriptor,
  }));
}

async function seekProbeVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  if (Math.abs(video.currentTime - timeSec) < 0.02 && video.readyState >= 2) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', onSeeked);
      clearTimeout(timer);
      resolve();
    };
    const onSeeked = () => finish();
    const timer = window.setTimeout(finish, 900);
    video.addEventListener('seeked', onSeeked);
    video.currentTime = timeSec;
  });
}

/**
 * Scans evenly spaced keyframes across an uploaded video to extract and cluster
 * every distinct person appearing in the clip, returning crisp portrait crops.
 */
export async function extractFacesFromVideo(params: {
  videoUrl: string;
  duration: number;
  sampler: SkinColorSampler;
  useFrameCache?: boolean;
  onProgress?: (scanned: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<ExtractedTargetFace[]> {
  const { videoUrl, duration, sampler, useFrameCache = true, onProgress, signal } = params;
  if (!videoUrl || !Number.isFinite(duration) || duration <= 0) return [];

  await faceLandmarkerService.ensureInitialized(true);

  const probeVideo = document.createElement('video');
  probeVideo.src = videoUrl;
  probeVideo.crossOrigin = 'anonymous';
  probeVideo.muted = true;
  probeVideo.playsInline = true;
  probeVideo.preload = 'auto';

  try {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        probeVideo.removeEventListener('loadeddata', onReady);
        probeVideo.removeEventListener('error', onErr);
      };
      const onReady = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error('Could not decode video for face extraction'));
      };
      if (probeVideo.readyState >= 2) {
        resolve();
        return;
      }
      probeVideo.addEventListener('loadeddata', onReady);
      probeVideo.addEventListener('error', onErr);
    });

    if (signal?.aborted) return [];

    // Choose 3–9 distributed timestamps across the video
    const sampleCount = duration < 2 ? 3 : duration < 8 ? 6 : 9;
    const timestamps: number[] = [];
    for (let i = 0; i < sampleCount; i++) {
      const frac = 0.03 + (i / (sampleCount - 1)) * 0.9;
      timestamps.push(Math.min(Math.max(0, duration - 0.05), duration * frac));
    }

    const clusters: ExtractedTargetFace[] = [];

    for (let sIdx = 0; sIdx < timestamps.length; sIdx++) {
      if (signal?.aborted) return [];
      const tSec = timestamps[sIdx];
      await seekProbeVideo(probeVideo, tSec);
      if (signal?.aborted) return [];

      onProgress?.(sIdx + 1, timestamps.length);

      const detected = faceLandmarkerService.detectTargetFaces(
        probeVideo,
        tSec * 1000,
        true,
        useFrameCache ? videoUrl : undefined
      );

      if (detected.length === 0) continue;

      const frameCandidates = detected
        .filter((f) => f && f.length >= 468)
        .map((lms) => {
          const stats = sampler.sampleSkinStats(probeVideo, lms);
          const { descriptor, frontalScore } = buildFaceDescriptor(lms, stats);
          return { lms, descriptor, frontalScore };
        });

      // Enforce 1-to-1 within same frame: two faces visible simultaneously cannot share a cluster
      const usedClusters = new Set<number>();
      const matchedCandidate = new Set<number>();
      const candidatePairs: Array<{ cIdx: number; clIdx: number; dist: number }> = [];

      for (let cIdx = 0; cIdx < frameCandidates.length; cIdx++) {
        for (let clIdx = 0; clIdx < clusters.length; clIdx++) {
          const dist = descriptorDistance(
            frameCandidates[cIdx].descriptor,
            clusters[clIdx].descriptor,
            0.28
          );
          if (dist < 0.44) {
            candidatePairs.push({ cIdx, clIdx, dist });
          }
        }
      }

      candidatePairs.sort((a, b) => a.dist - b.dist);

      for (const pair of candidatePairs) {
        if (matchedCandidate.has(pair.cIdx) || usedClusters.has(pair.clIdx)) continue;
        matchedCandidate.add(pair.cIdx);
        usedClusters.add(pair.clIdx);

        const cand = frameCandidates[pair.cIdx];
        const cluster = clusters[pair.clIdx];
        cluster.appearances += 1;

        if (cand.frontalScore > cluster.bestScore) {
          const thumb = cropFaceThumbnail(probeVideo, cand.lms);
          if (thumb) {
            cluster.thumbnailUrl = thumb;
            cluster.timestampSec = tSec;
            cluster.bestScore = cand.frontalScore;
            cluster.landmarks = cand.lms;
            cluster.descriptor = cand.descriptor;
          }
        }
      }

      // Create new clusters for unmatched people (cap at 6 distinct slots)
      const unmatched = frameCandidates
        .map((cand, idx) => ({ cand, idx }))
        .filter(({ idx }) => !matchedCandidate.has(idx))
        .sort((a, b) => a.cand.descriptor.cx - b.cand.descriptor.cx);

      for (const { cand } of unmatched) {
        if (clusters.length >= 6) break;
        const thumb = cropFaceThumbnail(probeVideo, cand.lms);
        if (!thumb) continue;

        clusters.push({
          slotIndex: clusters.length,
          label: `Person #${clusters.length + 1}`,
          thumbnailUrl: thumb,
          timestampSec: tSec,
          appearances: 1,
          bestScore: cand.frontalScore,
          landmarks: cand.lms,
          descriptor: cand.descriptor,
        });
      }
    }

    // Order clusters intuitively left-to-right by their primary screen position and re-index
    clusters.sort((a, b) => a.descriptor.cx - b.descriptor.cx);
    return clusters.map((c, idx) => ({
      ...c,
      slotIndex: idx,
      label: `Person #${idx + 1}`,
    }));
  } finally {
    probeVideo.pause();
    probeVideo.removeAttribute('src');
    probeVideo.load();
  }
}

/**
 * Maps each detected face in a live/export frame to its matching extracted person slotIndex
 * so multi-face swaps stay locked to the exact person even across scene cuts or entrances.
 */
export function matchFacesToExtractedSlots(
  faces: NormalizedLandmark[][],
  colorStatsList: ColorStats[],
  extractedFaces: ExtractedTargetFace[]
): number[] {
  if (extractedFaces.length === 0) {
    return faces.map((_, idx) => idx);
  }
  if (extractedFaces.length === 1 && faces.length === 1) {
    return [extractedFaces[0].slotIndex];
  }

  const pairs: Array<{ fIdx: number; slotIndex: number; dist: number }> = [];
  for (let fIdx = 0; fIdx < faces.length; fIdx++) {
    const face = faces[fIdx];
    const stats = colorStatsList[fIdx];
    if (!face || face.length < 468 || !stats) continue;

    const { descriptor } = buildFaceDescriptor(face, stats);
    for (const ex of extractedFaces) {
      const dist = descriptorDistance(descriptor, ex.descriptor, 0.35);
      pairs.push({ fIdx, slotIndex: ex.slotIndex, dist });
    }
  }

  pairs.sort((a, b) => a.dist - b.dist);

  const assignedSlotForFace = new Array<number>(faces.length).fill(-1);
  const usedSlots = new Set<number>();

  for (const p of pairs) {
    if (assignedSlotForFace[p.fIdx] !== -1 || usedSlots.has(p.slotIndex)) continue;
    assignedSlotForFace[p.fIdx] = p.slotIndex;
    usedSlots.add(p.slotIndex);
  }

  return assignedSlotForFace.map((slot, idx) => (slot === -1 ? idx : slot));
}
