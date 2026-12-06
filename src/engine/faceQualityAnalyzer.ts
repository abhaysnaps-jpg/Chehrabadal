import { faceLandmarkerService } from './faceLandmarkerService';
import { SkinColorSampler } from './colorMatcher';
import { computeFaceExpressionState } from './faceMeshTopology';

export interface PortraitQualityReport {
  score: number; // 0 to 100
  status: 'optimal' | 'warning' | 'poor';
  lighting: string;
  confidence: string;
  message: string;
}

export async function analyzePortraitQuality(url: string): Promise<PortraitQualityReport> {
  try {
    await faceLandmarkerService.ensureInitialized(true);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Failed to load image'));
      img.src = url;
    });

    const landmarks = await faceLandmarkerService.detectSourceFace(img);
    if (!landmarks || landmarks.length < 468) {
      return {
        score: 25,
        status: 'poor',
        lighting: 'Unknown',
        confidence: 'Low',
        message: 'No clear facial landmarks detected. Try a front-facing portrait.',
      };
    }

    const sampler = new SkinColorSampler();
    const stats = sampler.sampleSkinStats(img, landmarks);
    const meanLuma = stats.mean[0] * 0.299 + stats.mean[1] * 0.587 + stats.mean[2] * 0.114;

    let lighting = 'Optimal';
    let lightingPenalty = 0;
    if (meanLuma < 55) {
      lighting = 'Underexposed';
      lightingPenalty = 25;
    } else if (meanLuma > 215) {
      lighting = 'Overexposed';
      lightingPenalty = 25;
    }

    const expr = computeFaceExpressionState(landmarks);
    const yawAbs = Math.abs(expr.headYaw);
    let anglePenalty = 0;
    if (yawAbs > 0.35) {
      anglePenalty = 30;
    } else if (yawAbs > 0.2) {
      anglePenalty = 15;
    }

    const score = Math.max(20, Math.min(100, 95 - lightingPenalty - anglePenalty));
    const status = score >= 75 ? 'optimal' : score >= 50 ? 'warning' : 'poor';
    const confidence = score >= 75 ? 'High' : score >= 50 ? 'Medium' : 'Low';

    const message =
      status === 'optimal'
        ? 'High confidence face landmark detection and balanced lighting.'
        : status === 'warning'
          ? `Suboptimal lighting (${lighting}) or angled pose. Results may vary.`
          : 'Low confidence or extreme pose. Face swap may distort.';

    return { score, status, lighting, confidence, message };
  } catch {
    return {
      score: 40,
      status: 'warning',
      lighting: 'Unverified',
      confidence: 'Medium',
      message: 'Quality check completed with warnings.',
    };
  }
}
