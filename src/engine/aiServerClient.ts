export interface ServerHealthStatus {
  status: string;
  engine: string;
  aiModel: string;
  aiConfigured: boolean;
  activeJobs: number;
  totalJobs: number;
  uptimeSec: number;
}

export interface NeuralCalibrationResponse {
  model: string;
  calibratedAt: number;
  settings: {
    realismStrength: number;
    expressionIntensity: number;
    colorMatch: number;
    lightingMatch: number;
    brightness: number;
    warmth: number;
    feather: number;
  };
  diagnostics: {
    identityCompatibilityScore: number;
    occlusionRisk: 'low' | 'moderate' | 'high';
    lightingDirection: string;
    calibrationSummary: string;
  };
}

export interface PortraitAuditResponse {
  model: string;
  suitabilityScore: number;
  lightingQuality: string;
  poseAssessment: string;
  occlusionDetected: boolean;
  recommendation: string;
}

export interface ServerRenderJobReceipt {
  id: string;
  projectKey: string;
  title: string;
  mode: 'photo' | '3d' | 'video';
  status: 'queued' | 'analyzing' | 'rendering' | 'completed' | 'failed';
  createdAt: number;
  updatedAt: number;
  framesRendered: number;
  estimatedFps: number;
  aiCalibrated: boolean;
  c2paSignature: string;
  errorMessage?: string;
}

/**
 * Captures a scaled JPEG base64 snapshot (max 512px) from an HTMLImageElement,
 * HTMLVideoElement, or HTMLCanvasElement for server-side Gemini Vision analysis.
 */
export function captureMediaBase64(
  media: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
  maxDim = 512
): { base64: string; mimeType: 'image/jpeg' } {
  let srcW = 0;
  let srcH = 0;
  if (media instanceof HTMLVideoElement) {
    srcW = media.videoWidth;
    srcH = media.videoHeight;
  } else if (media instanceof HTMLImageElement) {
    srcW = media.naturalWidth || media.width;
    srcH = media.naturalHeight || media.height;
  } else {
    srcW = media.width;
    srcH = media.height;
  }

  if (srcW <= 0 || srcH <= 0) {
    throw new Error('Target media has invalid dimensions for AI analysis');
  }

  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(32, Math.round(srcW * scale));
  const h = Math.max(32, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D context for AI snapshot capture');
  }
  ctx.drawImage(media, 0, 0, w, h);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
  const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
  return { base64, mimeType: 'image/jpeg' };
}

export async function fetchImageAsBase64(
  url: string,
  maxDim = 512
): Promise<{ base64: string; mimeType: 'image/jpeg' }> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Could not load portrait image for AI analysis'));
    img.src = url;
  });
  return captureMediaBase64(img, maxDim);
}

export interface Image3DNormalizationResponse {
  pngDataUrl: string;
  width: number;
  height: number;
  hasAlpha: boolean;
}

export interface Image3DDepthAnalysisResponse {
  model: string;
  subjectType: 'portrait' | 'character' | 'object' | 'architecture' | 'graphic';
  subjectTitle: string;
  recommendedDepth: number;
  isSymmetric: boolean;
  hasDarkOrFlatBackdrop: boolean;
  materialProfile: {
    roughness: number;
    metalness: number;
    clearcoat: number;
    sheen: number;
  };
  gridSize: number;
  depthGrid: number[];
}

export class AiServerClient {
  public static async getHealth(): Promise<ServerHealthStatus> {
    const res = await fetch('/api/health');
    if (!res.ok) {
      throw new Error(`Server health check failed (${res.status})`);
    }
    return res.json();
  }

  public static async normalizeImageFor3D(file: File): Promise<Image3DNormalizationResponse> {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    const rawBase64 = btoa(binary);

    const res = await fetch('/api/3d/normalize-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        rawBase64,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `Server image conversion failed (${res.status})`);
    }
    return data as Image3DNormalizationResponse;
  }

  public static async analyzeImageDepthFor3D(
    media: HTMLImageElement | HTMLCanvasElement
  ): Promise<Image3DDepthAnalysisResponse> {
    const captured = captureMediaBase64(media, 512);
    const res = await fetch('/api/3d/analyze-image-depth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: captured.base64,
        mimeType: captured.mimeType,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `Server AI 3D depth estimation failed (${res.status})`);
    }
    return data as Image3DDepthAnalysisResponse;
  }

  public static async calibrateFaceSwap(params: {
    sourceMedia: HTMLImageElement;
    targetMedia: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement;
    targetMode: 'photo' | '3d' | 'video';
  }): Promise<NeuralCalibrationResponse> {
    const src = captureMediaBase64(params.sourceMedia, 512);
    const dst = captureMediaBase64(params.targetMedia, 512);

    const res = await fetch('/api/ai/calibrate-swap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceImageBase64: src.base64,
        sourceMimeType: src.mimeType,
        targetImageBase64: dst.base64,
        targetMimeType: dst.mimeType,
        targetMode: params.targetMode,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `Server AI calibration failed (${res.status})`);
    }
    return data as NeuralCalibrationResponse;
  }

  public static async auditPortrait(imageUrl: string): Promise<PortraitAuditResponse> {
    const captured = await fetchImageAsBase64(imageUrl, 512);
    const res = await fetch('/api/ai/audit-portrait', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: captured.base64,
        mimeType: captured.mimeType,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `Server AI portrait audit failed (${res.status})`);
    }
    return data as PortraitAuditResponse;
  }

  public static async createRenderJob(params: {
    title: string;
    projectKey: string;
    mode: 'photo' | '3d' | 'video';
    aiCalibrated: boolean;
  }): Promise<ServerRenderJobReceipt | null> {
    try {
      const res = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return (data?.job as ServerRenderJobReceipt) || null;
    } catch {
      return null;
    }
  }

  public static async updateRenderJob(
    id: string,
    patch: {
      status?: 'queued' | 'analyzing' | 'rendering' | 'completed' | 'failed';
      framesRendered?: number;
      estimatedFps?: number;
      errorMessage?: string;
    }
  ): Promise<ServerRenderJobReceipt | null> {
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return (data?.job as ServerRenderJobReceipt) || null;
    } catch {
      return null;
    }
  }
}
