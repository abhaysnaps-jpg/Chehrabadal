export type ViewMode = 'swapped' | 'split' | 'original' | 'mesh';

export type ExportSpeedMode = 'audio-synced' | 'frame-accurate';

export type TemporalFilterMode = 'one-euro' | 'bidirectional' | 'off';

export interface TemporalPostProcessSettings {
  enabled: boolean;
  filterMode: TemporalFilterMode;
  jitterSuppression: number; // 0 to 100 (controls minCutoff & window weight)
  motionResponsiveness: number; // 0 to 100 (controls One-Euro beta speed coef)
  colorStabilization: number; // 0 to 100 (temporal exposure/RGB smoothing)
  dropFrameHold: number; // 0 to 5 frames held on brief detection dropouts
  outlierRejection: boolean; // clamps single-frame landmark spikes
}

export interface ArchitectureSettings {
  parallelWorkers: number; // 1 to 4 concurrent decode/inference pipelines
  batchSize: number; // 4 to 16 frames per parallel lookahead batch
  enableModelCache: boolean; // IndexedDB binary model + topology caching
  enableFrameCache: boolean; // LRU timeline landmark caching
}

export interface SwapSettings {
  opacity: number; // 0 to 100
  feather: number; // 0 to 100
  colorMatch: number; // 0 to 100
  brightness: number; // -30 to 30
  warmth: number; // -30 to 30
  jawScale: number; // 90 to 110 (%)
  preserveInnerMouth: boolean;
  temporalSmoothing: number; // legacy quick-access sync (0 to 100)
  postProcess: TemporalPostProcessSettings;
  architecture: ArchitectureSettings;
}

export const DEFAULT_POST_PROCESS: TemporalPostProcessSettings = {
  enabled: true,
  filterMode: 'one-euro',
  jitterSuppression: 68,
  motionResponsiveness: 62,
  colorStabilization: 75,
  dropFrameHold: 3,
  outlierRejection: true,
};

export const DEFAULT_ARCHITECTURE: ArchitectureSettings = {
  parallelWorkers: 2,
  batchSize: 8,
  enableModelCache: true,
  enableFrameCache: true,
};

export const DEFAULT_SWAP_SETTINGS: SwapSettings = {
  opacity: 96,
  feather: 68,
  colorMatch: 82,
  brightness: 0,
  warmth: 0,
  jawScale: 100,
  preserveInnerMouth: true,
  temporalSmoothing: 68,
  postProcess: DEFAULT_POST_PROCESS,
  architecture: DEFAULT_ARCHITECTURE,
};

export interface FacePreset {
  id: string;
  name: string;
  role: string;
  imageUrl: string;
}

export interface VideoSourceInfo {
  name: string;
  url: string;
  isLiveCamera: boolean;
  isSample: boolean;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  fileSizeBytes?: number;
}

export interface ExportConfig {
  speedMode: ExportSpeedMode;
  resolution: 'original' | '1080p' | '720p';
  fps: number;
  includeAudio: boolean;
  useTrimRange: boolean;
  inTime: number;
  outTime: number;
}

export interface ExportProgressState {
  status: 'idle' | 'rendering' | 'paused' | 'completed' | 'error';
  currentTime: number;
  startTime: number;
  endTime: number;
  framesRendered: number;
  estimatedFps: number;
  elapsedSeconds: number;
  etaSeconds: number | null;
  downloadUrl: string | null;
  downloadFilename: string | null;
  mimeType: string;
  errorMessage: string | null;
  activeWorkers?: number;
  cacheHits?: number;
}

export interface CacheStats {
  modelCachedInDb: boolean;
  modelSizeBytes: number;
  sourceTopologiesCached: number;
  frameLandmarksCached: number;
  frameCacheHits: number;
}

export interface NormalizedLandmark {
  x: number;
  y: number;
  z: number;
}
