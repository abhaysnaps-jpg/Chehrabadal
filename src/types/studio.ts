import type { ColorStats } from '../engine/colorMatcher';
import type { FaceMeshTopology } from '../engine/faceMeshTopology';

export type ViewMode = 'swapped' | 'split' | 'original' | 'mesh';

export type ExportSpeedMode = 'audio-synced' | 'frame-accurate';

export type TemporalFilterMode = 'one-euro' | 'bidirectional' | 'off';

export type BrushMode = 'exclude' | 'restore';

export interface MaskBrushSettings {
  active: boolean;
  mode: BrushMode;
  size: number; // 8 to 72 px
  softness: number; // 0 to 100 %
  showOverlay: boolean;
}

export const DEFAULT_MASK_BRUSH: MaskBrushSettings = {
  active: false,
  mode: 'exclude',
  size: 28,
  softness: 65,
  showOverlay: true,
};

export interface TemporalPostProcessSettings {
  enabled: boolean;
  filterMode: TemporalFilterMode;
  jitterSuppression: number;
  motionResponsiveness: number;
  colorStabilization: number;
  dropFrameHold: number;
  outlierRejection: boolean;
}

export interface ArchitectureSettings {
  parallelWorkers: number;
  batchSize: number;
  enableModelCache: boolean;
  enableFrameCache: boolean;
}

export interface SwapSettings {
  autoPilot: boolean;
  realismStrength: number;
  opacity: number;
  feather: number;
  colorMatch: number;
  lightingMatch: number;
  expressionTransfer: number;
  expressionIntensity: number;
  brightness: number;
  warmth: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  foreheadCrop: number;
  jawScale: number;
  preserveInnerMouth: boolean;
  temporalSmoothing: number;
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
  autoPilot: true,
  realismStrength: 86,
  opacity: 98,
  feather: 74,
  colorMatch: 86,
  lightingMatch: 84,
  expressionTransfer: 86,
  expressionIntensity: 35,
  brightness: 0,
  warmth: 0,
  scale: 100,
  offsetX: 0,
  offsetY: 0,
  foreheadCrop: 18,
  jawScale: 100,
  preserveInnerMouth: true,
  temporalSmoothing: 68,
  postProcess: DEFAULT_POST_PROCESS,
  architecture: DEFAULT_ARCHITECTURE,
};

export interface AutoCalibrationSummary {
  slotIndex: number;
  sourceName: string;
  scale: number;
  offsetX: number;
  offsetY: number;
  jawScale: number;
  foreheadCrop: number;
  calibratedAt: number;
}

export interface FacePreset {
  id: string;
  name: string;
  role: string;
  imageUrl: string;
}

export interface LoadedSourceIdentity {
  id: string;
  name: string;
  url: string;
  image: HTMLImageElement;
  landmarks: NormalizedLandmark[];
  topology: FaceMeshTopology;
  colorStats: ColorStats;
}

export interface FaceSlotBinding {
  sourceId: string;
  sourceLandmarks: NormalizedLandmark[];
  topology: FaceMeshTopology;
  srcColorStats: ColorStats;
}

export type FaceSlotMap = Record<number, string | null>;

export interface FaceDescriptor {
  cx: number;
  cy: number;
  width: number;
  height: number;
  eyeToFaceRatio: number;
  jawToFaceRatio: number;
  skinMean: [number, number, number];
}

export interface ExtractedTargetFace {
  slotIndex: number;
  label: string;
  thumbnailUrl: string;
  timestampSec: number;
  appearances: number;
  bestScore: number;
  landmarks: NormalizedLandmark[];
  descriptor: FaceDescriptor;
}

export interface AlignmentMetrics {
  slotIndex: number;
  sourceName: string;
  deltaXPx: number;
  deltaYPx: number;
  eyeRatio: number;
  rollDeg: number;
  jawRatio: number;
  recommendedOffsetX: number;
  recommendedOffsetY: number;
  recommendedScale: number;
}

export interface VideoSourceInfo {
  name: string;
  url: string;
  isLiveCamera: boolean;
  isSample: boolean;
  isStillImage?: boolean;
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

export type MotionLevel = 'Steady' | 'Running' | 'Vibration';

export interface LiveTrackingTelemetry {
  matchScore: number;
  expressionLabel: string;
  motionLevel: MotionLevel;
  vibrationLevel: number;
  isCoasting: boolean;
}

export interface AutoCaptureItem {
  id: string;
  imageUrl: string;
  timestampSec: number;
  capturedAt: number;
  triggerReason: string;
  expressionLabel: string;
  matchScore: number;
  motionLevel: MotionLevel;
  savedToHistory?: boolean;
}
