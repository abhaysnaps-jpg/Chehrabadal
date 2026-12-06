import type { NormalizedLandmark } from '../types/studio';
import { SKIN_SAMPLE_INDICES } from './faceConstants';

export interface ColorStats {
  mean: [number, number, number];
  std: [number, number, number];
}

const DEFAULT_STATS: ColorStats = {
  mean: [0.55, 0.44, 0.38],
  std: [0.16, 0.14, 0.13],
};

export class SkinColorSampler {
  private scratchCanvas: HTMLCanvasElement;
  private scratchCtx: CanvasRenderingContext2D;
  private readonly sampleSize = 128;

  constructor() {
    this.scratchCanvas = document.createElement('canvas');
    this.scratchCanvas.width = this.sampleSize;
    this.scratchCanvas.height = this.sampleSize;
    const ctx = this.scratchCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context for color matching');
    }
    this.scratchCtx = ctx;
  }

  public sampleSkinStats(
    media: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
    landmarks: NormalizedLandmark[]
  ): ColorStats {
    if (landmarks.length < 468) return DEFAULT_STATS;

    try {
      this.scratchCtx.drawImage(media, 0, 0, this.sampleSize, this.sampleSize);
      const imageData = this.scratchCtx.getImageData(0, 0, this.sampleSize, this.sampleSize).data;

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      const samples: Array<[number, number, number]> = [];

      for (const idx of SKIN_SAMPLE_INDICES) {
        const lm = landmarks[idx];
        const px = Math.min(this.sampleSize - 1, Math.max(0, Math.round(lm.x * (this.sampleSize - 1))));
        const py = Math.min(this.sampleSize - 1, Math.max(0, Math.round(lm.y * (this.sampleSize - 1))));
        const offset = (py * this.sampleSize + px) * 4;
        const r = imageData[offset] / 255;
        const g = imageData[offset + 1] / 255;
        const b = imageData[offset + 2] / 255;

        // Ignore completely black border pixels
        if (r + g + b > 0.04) {
          samples.push([r, g, b]);
          sumR += r;
          sumG += g;
          sumB += b;
        }
      }

      if (samples.length < 5) return DEFAULT_STATS;

      const n = samples.length;
      const meanR = sumR / n;
      const meanG = sumG / n;
      const meanB = sumB / n;

      let varR = 0;
      let varG = 0;
      let varB = 0;

      for (const [r, g, b] of samples) {
        varR += (r - meanR) * (r - meanR);
        varG += (g - meanG) * (g - meanG);
        varB += (b - meanB) * (b - meanB);
      }

      return {
        mean: [meanR, meanG, meanB],
        std: [
          Math.max(0.05, Math.sqrt(varR / n)),
          Math.max(0.05, Math.sqrt(varG / n)),
          Math.max(0.05, Math.sqrt(varB / n)),
        ],
      };
    } catch {
      return DEFAULT_STATS;
    }
  }
}

export function smoothColorStats(prev: ColorStats | null, next: ColorStats, alpha = 0.2): ColorStats {
  if (!prev) return next;
  return {
    mean: [
      prev.mean[0] + (next.mean[0] - prev.mean[0]) * alpha,
      prev.mean[1] + (next.mean[1] - prev.mean[1]) * alpha,
      prev.mean[2] + (next.mean[2] - prev.mean[2]) * alpha,
    ],
    std: [
      prev.std[0] + (next.std[0] - prev.std[0]) * alpha,
      prev.std[1] + (next.std[1] - prev.std[1]) * alpha,
      prev.std[2] + (next.std[2] - prev.std[2]) * alpha,
    ],
  };
}
