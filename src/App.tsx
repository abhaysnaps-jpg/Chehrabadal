import { useCallback, useEffect, useRef, useState } from 'react';
import { DashboardView } from './components/DashboardView';
import { FaceLibraryView } from './components/FaceLibraryView';
import { RenderHistoryView } from './components/RenderHistoryView';
import { SettingsView } from './components/SettingsView';
import { ThreeDCharacterStudio } from './components/ThreeDCharacterStudio';
import { ConsentModal } from './components/ConsentModal';
import { InfoModal } from './components/InfoModal';
import { LeftSourceSidebar, type CustomPortraitEntry } from './components/LeftSourceSidebar';
import { PreviewViewport } from './components/PreviewViewport';
import { ReplacementPickerModal } from './components/ReplacementPickerModal';
import { RightInspector } from './components/RightInspector';
import { TopBar, type ModalTopic, type StudioTab } from './components/TopBar';
import { AiServerClient } from './engine/aiServerClient';
import {
  computeAlignmentMetrics,
  computeAutoPilotCalibration,
  drawAlignmentAssistantOverlay,
} from './engine/alignmentAnalyzer';
import { SkinColorSampler, type ColorStats } from './engine/colorMatcher';
import { PRESET_FACES } from './engine/faceConstants';
import { faceLandmarkerService } from './engine/faceLandmarkerService';
import { FaceMaskManager } from './engine/faceMaskManager';
import { buildFaceMeshTopology, type FaceMeshTopology } from './engine/faceMeshTopology';
import { FaceLibraryStorage, type StoredRenderHistoryItem } from './engine/faceLibraryStorage';
import { modelCache } from './engine/modelCache';
import { generateSampleStudioVideo } from './engine/sampleVideoGenerator';
import { MotionExpressionEngine } from './engine/motionExpressionEngine';
import { TemporalPostProcessor } from './engine/temporalPostProcessor';
import { startUnlimitedVideoExport, type ExportJobController } from './engine/videoExporter';
import {
  extractFacesFromImage,
  extractFacesFromVideo,
  matchFacesToExtractedSlots,
} from './engine/videoFaceExtractor';
import { drawMeshOverlay, WebGLFaceSwapRenderer } from './engine/webglFaceSwapRenderer';
import {
  DEFAULT_MASK_BRUSH,
  DEFAULT_POST_PROCESS,
  DEFAULT_SWAP_SETTINGS,
  type AlignmentMetrics,
  type AutoCalibrationSummary,
  type AutoCaptureItem,
  type CacheStats,
  type ExportConfig,
  type ExportProgressState,
  type ExtractedTargetFace,
  type FaceSlotBinding,
  type FaceSlotMap,
  type LiveTrackingTelemetry,
  type LoadedSourceIdentity,
  type MaskBrushSettings,
  type MotionLevel,
  type NormalizedLandmark,
  type SwapSettings,
  type VideoSourceInfo,
  type ViewMode,
} from './types/studio';

const INITIAL_EXPORT_PROGRESS: ExportProgressState = {
  status: 'idle',
  currentTime: 0,
  startTime: 0,
  endTime: 0,
  framesRendered: 0,
  estimatedFps: 30,
  elapsedSeconds: 0,
  etaSeconds: null,
  downloadUrl: null,
  downloadFilename: null,
  mimeType: 'video/webm',
  errorMessage: null,
};

function resolveSourceForSlot(
  slotIdx: number,
  faceSlotMap: FaceSlotMap,
  fallbackSourceId: string | null,
  registry: Record<string, LoadedSourceIdentity>
): LoadedSourceIdentity | null {
  const mappedId = slotIdx in faceSlotMap ? faceSlotMap[slotIdx] : fallbackSourceId;
  if (!mappedId) return null;
  return registry[mappedId] || null;
}

function cloneSwapSettings(s: SwapSettings): SwapSettings {
  return {
    ...s,
    postProcess: { ...s.postProcess },
    architecture: { ...s.architecture },
  };
}

function deriveProjectKey(rawName: string): string {
  return rawName.replace(/\s*\(Photo Swap\)$/i, '').trim() || 'Untitled Project';
}

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const topUploadInputRef = useRef<HTMLInputElement>(null);
  const faceLibraryRef = useRef<HTMLDivElement>(null);

  const rendererRef = useRef<WebGLFaceSwapRenderer | null>(null);
  const colorSamplerRef = useRef<SkinColorSampler | null>(null);
  const faceMaskManagerRef = useRef<FaceMaskManager>(new FaceMaskManager());
  const livePostProcessorRef = useRef<TemporalPostProcessor>(new TemporalPostProcessor());
  const motionEngineRef = useRef<MotionExpressionEngine>(new MotionExpressionEngine());
  const exportControllerRef = useRef<ExportJobController | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const targetImageRef = useRef<HTMLImageElement | null>(null);
  const createdObjectUrlsRef = useRef<string[]>([]);

  // Cached latest tracked faces for paused rendering, still targets, brush projection & alignment
  const latestTrackedRef = useRef<{
    videoTime: number;
    faces: NormalizedLandmark[][];
    colorStats: ColorStats[];
  }>({ videoTime: -1, faces: [], colorStats: [] });

  const [activeTab, setActiveTab] = useState<StudioTab>('dashboard');
  const [modalTopic, setModalTopic] = useState<ModalTopic>(null);
  const [showConsentModal, setShowConsentModal] = useState<boolean>(false);
  const [pendingActionAfterConsent, setPendingActionAfterConsent] = useState<(() => void) | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>('swapped');
  const [splitRatio, setSplitRatio] = useState(0.5);

  const [settings, setSettings] = useState<SwapSettings>(DEFAULT_SWAP_SETTINGS);
  const [maskBrush, setMaskBrush] = useState<MaskBrushSettings>(DEFAULT_MASK_BRUSH);
  const [maskHasEdits, setMaskHasEdits] = useState(false);

  const [showAlignmentAssistant, setShowAlignmentAssistant] = useState(false);
  const [alignmentMetrics, setAlignmentMetrics] = useState<AlignmentMetrics | null>(null);
  const [autoCalibration, setAutoCalibration] = useState<AutoCalibrationSummary | null>(null);
  const [hasManualOverride, setHasManualOverride] = useState(false);

  const [videoInfo, setVideoInfo] = useState<VideoSourceInfo | null>(null);
  const [isLoadingSample, setIsLoadingSample] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [autopilotToast, setAutopilotToast] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [liveFps, setLiveFps] = useState(0);
  const [detectedFacesCount, setDetectedFacesCount] = useState(0);
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(true);
  const [autoCaptures, setAutoCaptures] = useState<AutoCaptureItem[]>([]);
  const [liveTelemetry, setLiveTelemetry] = useState<LiveTrackingTelemetry | null>(null);

  // Multi-face source registry & per-face slot bindings
  const [sourceRegistry, setSourceRegistry] = useState<Record<string, LoadedSourceIdentity>>({});
  const [customPortraits, setCustomPortraits] = useState<CustomPortraitEntry[]>([]);
  const [renderHistory, setRenderHistory] = useState<StoredRenderHistoryItem[]>([]);
  const [activeParentByProject, setActiveParentByProject] = useState<Record<string, string | null>>({});
  const [activeAssignSlot, setActiveAssignSlot] = useState<number | 'all'>('all');
  const [fallbackSourceId, setFallbackSourceId] = useState<string | null>(PRESET_FACES[0].id);
  const [faceSlotMap, setFaceSlotMap] = useState<FaceSlotMap>({});
  const [sourceDetecting, setSourceDetecting] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);

  // Extracted faces from uploaded video / target photo for guided replacement selection
  const [extractedFaces, setExtractedFaces] = useState<ExtractedTargetFace[]>([]);
  const [isScanningFaces, setIsScanningFaces] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ scanned: number; total: number } | null>(null);
  const [showReplacementPicker, setShowReplacementPicker] = useState(false);
  const [uploadingPickerSlot, setUploadingPickerSlot] = useState<number | null>(null);
  const extractionAbortRef = useRef<AbortController | null>(null);

  const [cacheStats, setCacheStats] = useState<CacheStats>(() => modelCache.getStats());

  const [exportConfig, setExportConfig] = useState<ExportConfig>({
    speedMode: 'audio-synced',
    resolution: 'original',
    fps: 30,
    includeAudio: true,
    useTrimRange: false,
    inTime: 0,
    outTime: 0,
  });
  const [exportProgress, setExportProgress] = useState<ExportProgressState>(INITIAL_EXPORT_PROGRESS);

  // Refs synced for 60fps render loop
  const settingsRef = useRef(settings);
  const maskBrushRef = useRef(maskBrush);
  const viewModeRef = useRef(viewMode);
  const splitRatioRef = useRef(splitRatio);
  const showAlignmentAssistantRef = useRef(showAlignmentAssistant);
  const activeAssignSlotRef = useRef(activeAssignSlot);
  const fallbackSourceIdRef = useRef(fallbackSourceId);
  const faceSlotMapRef = useRef(faceSlotMap);
  const extractedFacesRef = useRef(extractedFaces);
  const sourceRegistryRef = useRef(sourceRegistry);
  const videoInfoRef = useRef(videoInfo);
  const latestMetricsRef = useRef<AlignmentMetrics | null>(null);
  const hasManualOverrideRef = useRef(hasManualOverride);
  const lastCalibratedKeyRef = useRef<string>('');
  const renderHistoryRef = useRef(renderHistory);
  const activeParentByProjectRef = useRef(activeParentByProject);
  const lastAiSummaryRef = useRef<string | undefined>(undefined);
  const autoCaptureEnabledRef = useRef(autoCaptureEnabled);
  const capturePendingRef = useRef(false);
  const lastTelemetryUpdateRef = useRef(0);

  settingsRef.current = settings;
  maskBrushRef.current = maskBrush;
  viewModeRef.current = viewMode;
  splitRatioRef.current = splitRatio;
  showAlignmentAssistantRef.current = showAlignmentAssistant;
  activeAssignSlotRef.current = activeAssignSlot;
  fallbackSourceIdRef.current = fallbackSourceId;
  faceSlotMapRef.current = faceSlotMap;
  extractedFacesRef.current = extractedFaces;
  sourceRegistryRef.current = sourceRegistry;
  videoInfoRef.current = videoInfo;
  hasManualOverrideRef.current = hasManualOverride;
  renderHistoryRef.current = renderHistory;
  activeParentByProjectRef.current = activeParentByProject;
  autoCaptureEnabledRef.current = autoCaptureEnabled;

  const captureSwappedCanvasFrame = useCallback(
    (meta: {
      timestampSec: number;
      triggerReason: string;
      expressionLabel: string;
      matchScore: number;
      motionLevel: MotionLevel;
    }) => {
      const canvas = canvasRef.current;
      if (!canvas || capturePendingRef.current) return;
      capturePendingRef.current = true;

      canvas.toBlob(
        (blob) => {
          capturePendingRef.current = false;
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          createdObjectUrlsRef.current.push(url);
          const item: AutoCaptureItem = {
            id: `cap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            imageUrl: url,
            timestampSec: meta.timestampSec,
            capturedAt: Date.now(),
            triggerReason: meta.triggerReason,
            expressionLabel: meta.expressionLabel,
            matchScore: meta.matchScore,
            motionLevel: meta.motionLevel,
            savedToHistory: false,
          };
          setAutoCaptures((prev) => [item, ...prev].slice(0, 24));
        },
        'image/png',
        0.95
      );
    },
    []
  );

  const saveVersionedHistoryItem = useCallback(
    async (base: Omit<StoredRenderHistoryItem, 'projectKey' | 'parentId' | 'versionLabel' | 'settingsSnapshot' | 'faceSlotMapSnapshot' | 'fallbackSourceIdSnapshot'> & { projectKey?: string }) => {
      const projectKey = base.projectKey || deriveProjectKey(base.title);
      const projectItems = renderHistoryRef.current.filter(
        (h) => (h.projectKey || deriveProjectKey(h.title)) === projectKey
      );
      const explicitParent = activeParentByProjectRef.current[projectKey];
      const latestItem = projectItems[0];
      const parentId = explicitParent !== undefined ? explicitParent : (latestItem?.id ?? null);
      const versionLabel = `v${projectItems.length + 1}`;

      const item: StoredRenderHistoryItem = {
        ...base,
        projectKey,
        parentId,
        versionLabel,
        settingsSnapshot: cloneSwapSettings(settingsRef.current),
        faceSlotMapSnapshot: { ...faceSlotMapRef.current },
        fallbackSourceIdSnapshot: fallbackSourceIdRef.current,
        aiCalibrationSummary: base.aiCalibrationSummary ?? lastAiSummaryRef.current,
      };

      await FaceLibraryStorage.saveHistory(item);
      setRenderHistory((prev) => [item, ...prev]);
      setActiveParentByProject((prev) => ({ ...prev, [projectKey]: item.id }));
      return item;
    },
    []
  );

  const runServerAiCalibration = useCallback(
    async (modeOverride?: 'photo' | '3d' | 'video', silent = false) => {
      const registry = sourceRegistryRef.current;
      const fallbackId = fallbackSourceIdRef.current;
      const slotMap = faceSlotMapRef.current;
      const preferredSlot = activeAssignSlotRef.current === 'all' ? 0 : activeAssignSlotRef.current;

      const sourceIdentity =
        resolveSourceForSlot(preferredSlot, slotMap, fallbackId, registry) ||
        (fallbackId ? registry[fallbackId] : Object.values(registry)[0]) ||
        null;

      const vInfo = videoInfoRef.current;
      const targetMedia = vInfo?.isStillImage ? targetImageRef.current : videoRef.current;
      if (!sourceIdentity || !targetMedia) return null;

      if (
        targetMedia instanceof HTMLVideoElement &&
        (targetMedia.videoWidth <= 0 || targetMedia.readyState < 2)
      ) {
        return null;
      }
      if (
        targetMedia instanceof HTMLImageElement &&
        (targetMedia.naturalWidth <= 0 || targetMedia.naturalHeight <= 0)
      ) {
        return null;
      }

      try {
        const result = await AiServerClient.calibrateFaceSwap({
          sourceMedia: sourceIdentity.image,
          targetMedia,
          targetMode: modeOverride || (vInfo?.isStillImage ? 'photo' : 'video'),
        });

        const updated: SwapSettings = {
          ...settingsRef.current,
          ...result.settings,
        };
        settingsRef.current = updated;
        setSettings(updated);

        const summary = `${result.diagnostics.calibrationSummary} (Compatibility ${result.diagnostics.identityCompatibilityScore}%)`;
        lastAiSummaryRef.current = summary;
        return { result, summary };
      } catch (err) {
        if (!silent) {
          const msg = err instanceof Error ? err.message : 'Server AI neural calibration failed';
          setStatusError(msg);
        }
        return null;
      }
    },
    []
  );

  const handleRollbackVersion = useCallback((item: StoredRenderHistoryItem) => {
    const projectKey = item.projectKey || deriveProjectKey(item.title);
    setActiveParentByProject((prev) => ({ ...prev, [projectKey]: item.id }));

    if (item.settingsSnapshot) {
      const restored = cloneSwapSettings(item.settingsSnapshot);
      setSettings(restored);
      settingsRef.current = restored;
      hasManualOverrideRef.current = true;
      setHasManualOverride(true);
    }

    if (item.faceSlotMapSnapshot) {
      setFaceSlotMap({ ...item.faceSlotMapSnapshot });
    }
    if (item.fallbackSourceIdSnapshot !== undefined) {
      setFallbackSourceId(item.fallbackSourceIdSnapshot);
    }

    setActiveTab(item.mode === '3d' ? '3d' : item.mode === 'photo' ? 'photo' : 'video');
    setAutopilotToast(
      `Rolled back to ${item.versionLabel || 'selected iteration'} of "${projectKey}". Settings restored and set as active parent branch.`
    );
    setTimeout(() => {
      setAutopilotToast(null);
    }, 6000);
  }, []);

  const refreshCacheStats = useCallback(() => {
    setCacheStats(modelCache.getStats());
  }, []);

  const registerObjectUrl = (url: string) => {
    createdObjectUrlsRef.current.push(url);
    return url;
  };

  const loadSourceIdentity = useCallback(
    async (id: string, name: string, url: string): Promise<LoadedSourceIdentity | null> => {
      const existing = sourceRegistryRef.current[id];
      if (existing) {
        rendererRef.current?.registerSourceImage(id, existing.image);
        return existing;
      }

      setSourceDetecting(true);
      setSourceError(null);

      try {
        await faceLandmarkerService.ensureInitialized(settingsRef.current.architecture.enableModelCache);

        const img = new Image();
        img.crossOrigin = 'anonymous';
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('Could not load portrait image'));
          img.src = url;
        });

        let cached = settingsRef.current.architecture.enableModelCache
          ? modelCache.getSourceIdentity(url)
          : null;

        if (!cached) {
          const landmarks = await faceLandmarkerService.detectSourceFace(img);
          if (!landmarks) {
            setSourceError('No clear face detected. Try a front-facing portrait.');
            return null;
          }

          const topology = buildFaceMeshTopology(
            landmarks,
            img.naturalWidth || img.width,
            img.naturalHeight || img.height
          );
          if (!colorSamplerRef.current) {
            colorSamplerRef.current = new SkinColorSampler();
          }
          const colorStats = colorSamplerRef.current.sampleSkinStats(img, landmarks);

          cached = {
            url,
            landmarks,
            topology,
            colorStats,
            width: img.naturalWidth || img.width,
            height: img.naturalHeight || img.height,
            cachedAt: Date.now(),
          };
          if (settingsRef.current.architecture.enableModelCache) {
            modelCache.setSourceIdentity(cached);
          }
        }

        const loaded: LoadedSourceIdentity = {
          id,
          name,
          url,
          image: img,
          landmarks: cached.landmarks,
          topology: cached.topology,
          colorStats: cached.colorStats,
        };

        setSourceRegistry((prev) => ({ ...prev, [id]: loaded }));
        rendererRef.current?.registerSourceImage(id, img);
        refreshCacheStats();
        return loaded;
      } catch (err) {
        setSourceError(err instanceof Error ? err.message : 'Failed to process source face');
        return null;
      } finally {
        setSourceDetecting(false);
      }
    },
    [refreshCacheStats]
  );

  // Initialize from IndexedDB FaceLibraryStorage
  useEffect(() => {
    colorSamplerRef.current = new SkinColorSampler();
    loadSourceIdentity(PRESET_FACES[0].id, PRESET_FACES[0].name, PRESET_FACES[0].imageUrl);

    FaceLibraryStorage.getPortraits().then((saved) => {
      if (saved.length > 0) {
        const customEntries = saved.map((s) => ({ id: s.id, name: s.name, url: s.url }));
        setCustomPortraits(customEntries);
        if (customEntries.length > 0) {
          loadSourceIdentity(customEntries[0].id, customEntries[0].name, customEntries[0].url);
        }
      }
    });

    FaceLibraryStorage.getHistory().then((hist) => {
      setRenderHistory(hist);
    });

    return () => {
      extractionAbortRef.current?.abort();
      exportControllerRef.current?.cancel();
      liveStreamRef.current?.getTracks().forEach((t) => t.stop());
      rendererRef.current?.dispose();
      for (const url of createdObjectUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
    };
  }, [loadSourceIdentity]);

  // Recreate WebGL2 renderer cleanly whenever preview canvas element mounts or target media changes
  useEffect(() => {
    if (activeTab !== 'photo' && activeTab !== 'video') return;
    const canvas = canvasRef.current;
    if (!canvas || !videoInfo) return;

    try {
      if (!rendererRef.current || rendererRef.current.getCanvas() !== canvas) {
        rendererRef.current?.dispose();
        rendererRef.current = new WebGLFaceSwapRenderer(canvas);
      }
      rendererRef.current.resize(videoInfo.width, videoInfo.height);
      for (const src of Object.values(sourceRegistryRef.current)) {
        rendererRef.current.registerSourceImage(src.id, src.image);
      }
      rendererRef.current.syncMaskCanvas(
        faceMaskManagerRef.current.getCanvas(),
        faceMaskManagerRef.current.getVersion()
      );
      if (overlayCanvasRef.current) {
        overlayCanvasRef.current.width = videoInfo.width;
        overlayCanvasRef.current.height = videoInfo.height;
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'WebGL2 initialization failed');
    }
  }, [videoInfo, activeTab]);

  // Real-time 60fps detection, multi-face expression rendering, alignment overlay & UV mask sync
  useEffect(() => {
    if ((activeTab !== 'photo' && activeTab !== 'video') || !videoInfo) return;

    let rafId = 0;
    let framesInWindow = 0;
    let lastFpsStamp = performance.now();

    const loop = () => {
      const video = videoRef.current;
      const stillImg = targetImageRef.current;
      const renderer = rendererRef.current;
      const sampler = colorSamplerRef.current;
      const vInfo = videoInfoRef.current;

      const isStill = Boolean(vInfo?.isStillImage && stillImg);
      const isVideoReady = Boolean(video && video.readyState >= 2 && video.videoWidth > 0);

      if (renderer && sampler && vInfo && (isStill || isVideoReady)) {
        const isLive = Boolean(vInfo.isLiveCamera);
        const mediaWidth = isStill ? stillImg!.naturalWidth || vInfo.width : video!.videoWidth;
        const mediaHeight = isStill ? stillImg!.naturalHeight || vInfo.height : video!.videoHeight;
        const vTime = isStill ? 0 : isLive ? performance.now() / 1000 : video!.currentTime;

        if (mediaWidth > 0 && mediaHeight > 0 && (mediaWidth !== vInfo.width || mediaHeight !== vInfo.height)) {
          setVideoInfo((prev) =>
            prev && (prev.width !== mediaWidth || prev.height !== mediaHeight)
              ? { ...prev, width: mediaWidth, height: mediaHeight }
              : prev
          );
        }

        if (
          canvasRef.current &&
          (canvasRef.current.width !== mediaWidth || canvasRef.current.height !== mediaHeight)
        ) {
          renderer.resize(mediaWidth, mediaHeight);
          if (overlayCanvasRef.current) {
            overlayCanvasRef.current.width = mediaWidth;
            overlayCanvasRef.current.height = mediaHeight;
          }
        }

        const currentSettings = settingsRef.current;
        const registry = sourceRegistryRef.current;
        const slotMap = faceSlotMapRef.current;
        const fallbackId = fallbackSourceIdRef.current;
        const brush = maskBrushRef.current;

        for (const src of Object.values(registry)) {
          if (!renderer.hasRegisteredSource(src.id)) {
            renderer.registerSourceImage(src.id, src.image);
          }
        }

        let faces = latestTrackedRef.current.faces;
        let colorStats = latestTrackedRef.current.colorStats;
        let isCoasting = false;

        if (!isStill && video) {
          const isSameDecodedFrame =
            !isLive &&
            Math.abs(vTime - latestTrackedRef.current.videoTime) < 1e-5 &&
            latestTrackedRef.current.faces.length > 0;

          if (!isSameDecodedFrame) {
            const cacheKey =
              !isLive && currentSettings.architecture.enableFrameCache && vInfo.url
                ? vInfo.url
                : undefined;

            const detected = faceLandmarkerService.detectTargetFaces(
              video,
              performance.now(),
              !isLive && video.paused,
              cacheKey
            );

            const rawColors = detected.map((face) => sampler.sampleSkinStats(video, face));
            const stabilized = livePostProcessorRef.current.processFrame({
              detectedFaces: detected,
              rawColorStats: rawColors,
              timestampSec: vTime,
              settings: currentSettings.postProcess,
            });

            faces = stabilized.faces;
            colorStats = stabilized.colorStats;
            isCoasting = stabilized.isCoasting;
            latestTrackedRef.current = { videoTime: vTime, faces, colorStats };
            setDetectedFacesCount((prev) => (prev !== faces.length ? faces.length : prev));
          }
        }

        const matchedSlots = matchFacesToExtractedSlots(
          faces,
          colorStats,
          extractedFacesRef.current
        );

        let effectiveSettings = currentSettings;
        if (faces.length > 0 && currentSettings.autoPilot && !hasManualOverrideRef.current) {
          const preferredSlot =
            activeAssignSlotRef.current === 'all' ? (matchedSlots[0] ?? 0) : activeAssignSlotRef.current;
          const faceArrayIdx = Math.max(
            0,
            matchedSlots.findIndex((s) => s === preferredSlot)
          );
          const resolvedSlot = matchedSlots[faceArrayIdx] ?? 0;
          const boundSource =
            resolveSourceForSlot(resolvedSlot, slotMap, fallbackId, registry) ||
            (fallbackId ? registry[fallbackId] : Object.values(registry)[0]) ||
            null;

          if (boundSource) {
            const mediaIdentity = vInfo.url || (vInfo.isLiveCamera ? 'live-cam' : vInfo.name);
            const calKey = `${mediaIdentity}::${resolvedSlot}::${boundSource.id}`;

            if (lastCalibratedKeyRef.current !== calKey) {
              lastCalibratedKeyRef.current = calKey;
              const cal = computeAutoPilotCalibration({
                sourceLandmarks: boundSource.landmarks,
                targetLandmarks: faces[faceArrayIdx],
              });
              effectiveSettings = {
                ...currentSettings,
                scale: cal.scale,
                offsetX: cal.offsetX,
                offsetY: cal.offsetY,
                jawScale: cal.jawScale,
                foreheadCrop: cal.foreheadCrop,
              };
              settingsRef.current = effectiveSettings;
              setSettings(effectiveSettings);
              setAutoCalibration({
                slotIndex: resolvedSlot,
                sourceName: boundSource.name.split(' ')[0],
                ...cal,
                calibratedAt: Date.now(),
              });
            }
          }
        }

        const faceBindings: Array<FaceSlotBinding | null> = faces.map((_, idx) => {
          const slotIdx = matchedSlots[idx] ?? idx;
          const src = resolveSourceForSlot(slotIdx, slotMap, fallbackId, registry);
          if (!src) return null;
          return {
            sourceId: src.id,
            sourceLandmarks: src.landmarks,
            topology: src.topology,
            srcColorStats: src.colorStats,
          };
        });

        const isPlaybackRunning =
          !isStill && Boolean(isLive || (video && !video.paused && !video.ended));

        const primaryBinding = faceBindings.find((b): b is FaceSlotBinding => b !== null) ?? null;
        const motionEval = motionEngineRef.current.evaluateFrame({
          faces,
          srcColorStats: primaryBinding?.srcColorStats ?? null,
          dstColorStats: colorStats[0] ?? null,
          baseSettings: effectiveSettings,
          timestampSec: vTime,
          isCoasting,
          autoCaptureActive: autoCaptureEnabledRef.current && viewModeRef.current !== 'original',
          isPlaybackRunning,
        });

        effectiveSettings = motionEval.adaptedSettings;

        const nowTelemetryMs = performance.now();
        if (nowTelemetryMs - lastTelemetryUpdateRef.current >= 220) {
          lastTelemetryUpdateRef.current = nowTelemetryMs;
          setLiveTelemetry(motionEval.telemetry);
        }

        renderer.syncMaskCanvas(
          faceMaskManagerRef.current.getCanvas(),
          faceMaskManagerRef.current.getVersion()
        );

        renderer.renderFrame({
          video: isStill ? stillImg! : video!,
          targetFaces: faces,
          faceBindings,
          settings: effectiveSettings,
          dstColorStatsList: colorStats,
          viewMode: viewModeRef.current,
          splitRatio: splitRatioRef.current,
          showMaskTint: brush.active && brush.showOverlay,
        });

        if (motionEval.shouldCapture && primaryBinding) {
          captureSwappedCanvasFrame({
            timestampSec: vTime,
            triggerReason: motionEval.captureReason,
            expressionLabel: motionEval.telemetry.expressionLabel,
            matchScore: motionEval.telemetry.matchScore,
            motionLevel: motionEval.telemetry.motionLevel,
          });
        }

        if (overlayCanvasRef.current) {
          const oCtx = overlayCanvasRef.current.getContext('2d');
          if (oCtx) {
            const ow = overlayCanvasRef.current.width;
            const oh = overlayCanvasRef.current.height;
            oCtx.clearRect(0, 0, ow, oh);

            if (viewModeRef.current === 'mesh') {
              const fallbackSrc = fallbackId ? registry[fallbackId] : Object.values(registry)[0];
              const fallbackTopology: FaceMeshTopology | null = fallbackSrc?.topology || null;
              drawMeshOverlay(oCtx, ow, oh, faces, faceBindings, fallbackTopology);
            }

            if (showAlignmentAssistantRef.current && faces.length > 0) {
              const preferredSlot =
                activeAssignSlotRef.current === 'all'
                  ? (matchedSlots[0] ?? 0)
                  : activeAssignSlotRef.current;
              const foundFaceIdx = matchedSlots.findIndex((s) => s === preferredSlot);
              const faceArrayIdx = foundFaceIdx >= 0 ? foundFaceIdx : 0;
              const inspectSlot = matchedSlots[faceArrayIdx] ?? 0;
              const targetLms = faces[faceArrayIdx];
              const boundSource =
                resolveSourceForSlot(inspectSlot, slotMap, fallbackId, registry) ||
                (fallbackId ? registry[fallbackId] : Object.values(registry)[0]) ||
                null;

              if (targetLms && boundSource) {
                const metrics = computeAlignmentMetrics({
                  slotIndex: inspectSlot,
                  sourceName: boundSource.name.split(' ')[0],
                  sourceLandmarks: boundSource.landmarks,
                  targetLandmarks: targetLms,
                  settings: effectiveSettings,
                  videoWidth: ow,
                  videoHeight: oh,
                });

                drawAlignmentAssistantOverlay({
                  ctx: oCtx,
                  width: ow,
                  height: oh,
                  targetLandmarks: targetLms,
                  sourceLandmarks: boundSource.landmarks,
                  settings: effectiveSettings,
                  metrics,
                });

                const prev = latestMetricsRef.current;
                const changed =
                  !prev ||
                  prev.slotIndex !== metrics.slotIndex ||
                  prev.sourceName !== metrics.sourceName ||
                  Math.abs(prev.deltaXPx - metrics.deltaXPx) > 0.2 ||
                  Math.abs(prev.deltaYPx - metrics.deltaYPx) > 0.2 ||
                  Math.abs(prev.eyeRatio - metrics.eyeRatio) > 0.01 ||
                  Math.abs(prev.rollDeg - metrics.rollDeg) > 0.2;

                if (changed) {
                  latestMetricsRef.current = metrics;
                  setAlignmentMetrics(metrics);
                }
              }
            } else if (latestMetricsRef.current !== null) {
              latestMetricsRef.current = null;
              setAlignmentMetrics(null);
            }
          }
        }

        if (!isLive && !isStill && video) {
          setCurrentTime(video.currentTime);
        }

        framesInWindow++;
        const now = performance.now();
        if (now - lastFpsStamp >= 500) {
          setLiveFps(Math.round((framesInWindow * 1000) / (now - lastFpsStamp)));
          framesInWindow = 0;
          lastFpsStamp = now;
          refreshCacheStats();
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [videoInfo, activeTab, refreshCacheStats, captureSwappedCanvasFrame]);

  const stopActiveStreams = useCallback(() => {
    extractionAbortRef.current?.abort();
    extractionAbortRef.current = null;
    setIsScanningFaces(false);
    setScanProgress(null);
    setShowReplacementPicker(false);

    if (liveStreamRef.current) {
      liveStreamRef.current.getTracks().forEach((t) => t.stop());
      liveStreamRef.current = null;
    }
    targetImageRef.current = null;
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
      video.removeAttribute('src');
      video.load();
    }
    livePostProcessorRef.current.reset();
    motionEngineRef.current.reset();
    latestTrackedRef.current = { videoTime: -1, faces: [], colorStats: [] };
    faceLandmarkerService.resetVideoTimestamp();
    setIsPlaying(false);
    setCurrentTime(0);
    setDetectedFacesCount(0);
    setLiveTelemetry(null);
    setExtractedFaces([]);
    setFaceSlotMap({});
    setActiveAssignSlot('all');
  }, []);

  const runVideoFaceExtraction = useCallback(
    async (videoUrl: string, duration: number) => {
      if (!videoUrl || !Number.isFinite(duration) || duration <= 0) return;

      extractionAbortRef.current?.abort();
      const abortController = new AbortController();
      extractionAbortRef.current = abortController;

      if (!colorSamplerRef.current) {
        colorSamplerRef.current = new SkinColorSampler();
      }

      setIsScanningFaces(true);
      setScanProgress({ scanned: 0, total: duration < 2 ? 3 : duration < 8 ? 6 : 9 });

      try {
        const extracted = await extractFacesFromVideo({
          videoUrl,
          duration,
          sampler: colorSamplerRef.current,
          useFrameCache: settingsRef.current.architecture.enableFrameCache,
          onProgress: (scanned, total) => setScanProgress({ scanned, total }),
          signal: abortController.signal,
        });

        if (abortController.signal.aborted) return;

        setExtractedFaces(extracted);
        if (extracted.length > 0) {
          setShowReplacementPicker(true);
        }
      } catch {
        // Non-fatal
      } finally {
        if (!abortController.signal.aborted) {
          setIsScanningFaces(false);
          setScanProgress(null);
        }
      }
    },
    []
  );

  const attachSeekableVideo = useCallback(
    async (params: {
      url: string;
      name: string;
      isSample: boolean;
      fileSizeBytes?: number;
    }) => {
      stopActiveStreams();
      setStatusError(null);
      setExportProgress(INITIAL_EXPORT_PROGRESS);

      const video = videoRef.current;
      if (!video) return;

      video.src = params.url;
      video.loop = true;
      video.muted = isMuted;
      video.playbackRate = playbackRate;

      await new Promise<void>((resolve, reject) => {
        const onLoaded = () => {
          cleanup();
          resolve();
        };
        const onErr = () => {
          cleanup();
          reject(new Error('Unsupported video codec or corrupted media file'));
        };
        const cleanup = () => {
          video.removeEventListener('loadedmetadata', onLoaded);
          video.removeEventListener('error', onErr);
        };
        video.addEventListener('loadedmetadata', onLoaded);
        video.addEventListener('error', onErr);
      });

      const info: VideoSourceInfo = {
        name: params.name,
        url: params.url,
        isLiveCamera: false,
        isSample: params.isSample,
        isStillImage: false,
        duration: video.duration,
        width: video.videoWidth || 1280,
        height: video.videoHeight || 720,
        hasAudio: true,
        fileSizeBytes: params.fileSizeBytes,
      };

      setVideoInfo(info);
      lastCalibratedKeyRef.current = '';
      setHasManualOverride(false);
      setAutoCalibration(null);
      setExportConfig((prev) => ({
        ...prev,
        speedMode: 'audio-synced',
        useTrimRange: false,
        inTime: 0,
        outTime: Number.isFinite(video.duration) ? video.duration : 0,
      }));

      try {
        await video.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }

      void runVideoFaceExtraction(params.url, video.duration);
    },
    [isMuted, playbackRate, runVideoFaceExtraction, stopActiveStreams]
  );

  const handleUploadTargetMedia = async (file: File) => {
    try {
      const url = registerObjectUrl(URL.createObjectURL(file));
      const isImageFile =
        file.type.startsWith('image/') || /\.(jpe?g|png|webp|bmp|avif)$/i.test(file.name);

      if (isImageFile) {
        stopActiveStreams();
        setStatusError(null);
        setExportProgress(INITIAL_EXPORT_PROGRESS);

        await faceLandmarkerService.ensureInitialized(settings.architecture.enableModelCache);

        const img = new Image();
        img.crossOrigin = 'anonymous';
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('Could not load target photo'));
          img.src = url;
        });

        const faces = await faceLandmarkerService.detectAllFacesInImage(img);
        if (!colorSamplerRef.current) {
          colorSamplerRef.current = new SkinColorSampler();
        }
        const sampler = colorSamplerRef.current;
        const colorStats = faces.map((face) => sampler.sampleSkinStats(img, face));
        const extracted = extractFacesFromImage(img, faces, sampler);

        targetImageRef.current = img;
        latestTrackedRef.current = { videoTime: 0, faces, colorStats };
        setDetectedFacesCount(faces.length);
        setExtractedFaces(extracted);

        if (faces.length === 0) {
          setStatusError('No faces detected in uploaded target photo. Try a clearer front view.');
        }

        lastCalibratedKeyRef.current = '';
        setHasManualOverride(false);
        setAutoCalibration(null);
        setVideoInfo({
          name: file.name,
          url,
          isLiveCamera: false,
          isSample: false,
          isStillImage: true,
          duration: 0,
          width: img.naturalWidth || img.width || 1280,
          height: img.naturalHeight || img.height || 720,
          hasAudio: false,
          fileSizeBytes: file.size,
        });

        if (extracted.length > 0) {
          setShowReplacementPicker(true);
        }
        return;
      }

      await attachSeekableVideo({
        url,
        name: file.name,
        isSample: false,
        fileSizeBytes: file.size,
      });
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to open target media file');
    }
  };

  const handleLoadSampleClip = async () => {
    setIsLoadingSample(true);
    setStatusError(null);
    try {
      await faceLandmarkerService.ensureInitialized(settings.architecture.enableModelCache);
      const sample = await generateSampleStudioVideo();
      registerObjectUrl(sample.url);
      await attachSeekableVideo({
        url: sample.url,
        name: 'Studio Presenter Sample.webm',
        isSample: true,
      });
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Could not prepare sample clip');
    } finally {
      setIsLoadingSample(false);
    }
  };

  const handleRunAutopilot = async () => {
    setActiveTab('video');
    const nextSettings: SwapSettings = {
      ...settingsRef.current,
      autoPilot: true,
      expressionTransfer: 85,
      temporalSmoothing: 80,
      postProcess: {
        ...settingsRef.current.postProcess,
        enabled: true,
        jitterSuppression: 80,
      },
    };
    setSettings(nextSettings);
    settingsRef.current = nextSettings;
    await handleLoadSampleClip();

    // Give video frame decoder a brief moment so Gemini AI Vision inspects a live frame
    await new Promise((r) => setTimeout(r, 350));
    const aiCal = await runServerAiCalibration('video');

    const receipt = await AiServerClient.createRenderJob({
      title: 'Studio Presenter Sample.webm',
      projectKey: 'Studio Presenter Sample.webm',
      mode: 'video',
      aiCalibrated: Boolean(aiCal),
    });
    if (receipt) {
      await AiServerClient.updateRenderJob(receipt.id, { status: 'completed', framesRendered: 150, estimatedFps: 30 });
    }

    setAutopilotToast(
      aiCal
        ? `Autopilot AI calibrated via Gemini 4 Hydrogen: ${aiCal.summary}`
        : 'Autopilot AI active: locked automatic neural landmark alignment.'
    );

    await saveVersionedHistoryItem({
      id: receipt?.id || `autopilot-${Date.now()}`,
      title: 'Studio Presenter Sample.webm',
      projectKey: 'Studio Presenter Sample.webm',
      mode: 'video',
      thumbnailUrl: PRESET_FACES[0].imageUrl,
      outputUrl: PRESET_FACES[0].imageUrl,
      createdAt: Date.now(),
      durationSec: 5.0,
      fileSizeMb: 14.2,
      c2paSignature: receipt?.c2paSignature,
      aiCalibrationSummary: aiCal?.summary,
    });

    setTimeout(() => {
      setAutopilotToast(null);
    }, 6500);
  };

  const handleStartLiveCamera = async () => {
    setStatusError(null);
    stopActiveStreams();

    try {
      await faceLandmarkerService.ensureInitialized(settings.architecture.enableModelCache);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false,
      });
      liveStreamRef.current = stream;

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      video.muted = true;
      await video.play();

      lastCalibratedKeyRef.current = '';
      setHasManualOverride(false);
      setAutoCalibration(null);
      setVideoInfo({
        name: 'Live Webcam Feed',
        url: '',
        isLiveCamera: true,
        isSample: false,
        isStillImage: false,
        duration: Infinity,
        width: video.videoWidth || 1280,
        height: video.videoHeight || 720,
        hasAudio: false,
      });
      setIsPlaying(true);
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : 'Camera access denied or unavailable'
      );
    }
  };

  const handleStopLiveCamera = () => {
    stopActiveStreams();
    setVideoInfo(null);
  };

  const handleAssignSourceToActiveSlot = useCallback(
    async (sourceId: string, name: string, url: string) => {
      const loaded = await loadSourceIdentity(sourceId, name, url);
      if (!loaded) return;

      lastCalibratedKeyRef.current = '';
      setHasManualOverride(false);

      if (activeAssignSlotRef.current === 'all') {
        setFallbackSourceId(sourceId);
        setFaceSlotMap({});
      } else {
        const slot = activeAssignSlotRef.current;
        setFaceSlotMap((prev) => ({ ...prev, [slot]: sourceId }));
      }
    },
    [loadSourceIdentity]
  );

  const handleClearSlotAssignment = useCallback((slotIndex: number) => {
    setFaceSlotMap((prev) => ({ ...prev, [slotIndex]: null }));
  }, []);

  const handleUploadSourceFace = async (file: File) => {
    const url = registerObjectUrl(URL.createObjectURL(file));
    const id = `custom-${Date.now()}`;
    const baseName = file.name.replace(/\.[^/.]+$/, '').slice(0, 18) || `Custom #${customPortraits.length + 1}`;
    const newEntry = { id, name: baseName, url };
    setCustomPortraits((prev) => [newEntry, ...prev]);
    await FaceLibraryStorage.savePortrait({ id, name: baseName, url, createdAt: Date.now() });
    await handleAssignSourceToActiveSlot(id, baseName, url);
  };

  const handleUploadFaceForPickerSlot = useCallback(
    async (slotIndex: number, file: File): Promise<string | null> => {
      setUploadingPickerSlot(slotIndex);
      try {
        const url = registerObjectUrl(URL.createObjectURL(file));
        const id = `custom-${Date.now()}-${slotIndex}`;
        const baseName = file.name.replace(/\.[^/.]+$/, '').slice(0, 18) || `Face Upload`;
        const loaded = await loadSourceIdentity(id, baseName, url);
        if (!loaded) return null;
        const newEntry = { id, name: baseName, url };
        setCustomPortraits((prev) => [newEntry, ...prev]);
        await FaceLibraryStorage.savePortrait({ id, name: baseName, url, createdAt: Date.now() });
        return id;
      } finally {
        setUploadingPickerSlot(null);
      }
    },
    [loadSourceIdentity]
  );

  const handleApplyReplacementPicker = useCallback(
    async (selectedSlotMap: FaceSlotMap) => {
      const uniqueIds = Array.from(
        new Set(Object.values(selectedSlotMap).filter((v): v is string => Boolean(v)))
      );

      for (const sourceId of uniqueIds) {
        if (sourceRegistryRef.current[sourceId]) continue;
        const custom = customPortraits.find((c) => c.id === sourceId);
        const preset = PRESET_FACES.find((p) => p.id === sourceId);
        const entry = custom
          ? { name: custom.name, url: custom.url }
          : preset
            ? { name: preset.name, url: preset.imageUrl }
            : null;
        if (entry) {
          await loadSourceIdentity(sourceId, entry.name, entry.url);
        }
      }

      lastCalibratedKeyRef.current = '';
      setHasManualOverride(false);
      setFallbackSourceId(null);
      setFaceSlotMap(selectedSlotMap);

      if (extractedFaces.length <= 1) {
        const onlyId = Object.values(selectedSlotMap).find((val) => val !== undefined);
        if (onlyId !== undefined) {
          setFallbackSourceId(onlyId);
        }
        setActiveAssignSlot('all');
      } else {
        const firstAssigned = Object.entries(selectedSlotMap).find(([, val]) => Boolean(val));
        if (firstAssigned) {
          setActiveAssignSlot(Number(firstAssigned[0]));
        }
      }
      setShowReplacementPicker(false);

      const video = videoRef.current;
      if (video && videoInfoRef.current && !videoInfoRef.current.isStillImage && video.paused) {
        try {
          await video.play();
          setIsPlaying(true);
        } catch {}
      }

      void runServerAiCalibration(undefined, true).then((res) => {
        if (res) {
          setAutopilotToast(`Gemini 4 Hydrogen tuned scene parameters: ${res.summary}`);
          setTimeout(() => setAutopilotToast(null), 5500);
        }
      });
    },
    [customPortraits, extractedFaces.length, loadSourceIdentity, runServerAiCalibration]
  );

  const handleRecalibrate = useCallback(() => {
    hasManualOverrideRef.current = false;
    setHasManualOverride(false);
    lastCalibratedKeyRef.current = '';

    const faces = latestTrackedRef.current.faces;
    if (faces.length === 0) return;

    const preferredSlot =
      activeAssignSlotRef.current === 'all' ? 0 : activeAssignSlotRef.current;
    const inspectSlot = preferredSlot < faces.length ? preferredSlot : 0;
    const registry = sourceRegistryRef.current;
    const fallbackId = fallbackSourceIdRef.current;
    const boundSource =
      resolveSourceForSlot(inspectSlot, faceSlotMapRef.current, fallbackId, registry) ||
      (fallbackId ? registry[fallbackId] : Object.values(registry)[0]) ||
      null;

    if (!boundSource) return;

    const cal = computeAutoPilotCalibration({
      sourceLandmarks: boundSource.landmarks,
      targetLandmarks: faces[inspectSlot],
    });
    setSettings((prev) => ({
      ...prev,
      autoPilot: true,
      scale: cal.scale,
      offsetX: cal.offsetX,
      offsetY: cal.offsetY,
      jawScale: cal.jawScale,
      foreheadCrop: cal.foreheadCrop,
    }));
    setAutoCalibration({
      slotIndex: inspectSlot,
      sourceName: boundSource.name.split(' ')[0],
      ...cal,
      calibratedAt: Date.now(),
    });
  }, []);

  const handleManualAdjustSettings = useCallback((next: SwapSettings) => {
    hasManualOverrideRef.current = true;
    setHasManualOverride(true);
    setSettings(next);
  }, []);

  const handleSnapAlign = useCallback(() => {
    const metrics = latestMetricsRef.current;
    if (!metrics) return;
    setHasManualOverride(true);
    setSettings((prev) => ({
      ...prev,
      offsetX: metrics.recommendedOffsetX,
      offsetY: metrics.recommendedOffsetY,
      scale: metrics.recommendedScale,
    }));
  }, []);

  const handleBrushStroke = useCallback((normX: number, normY: number, displayWidth: number) => {
    const vInfo = videoInfoRef.current;
    const faces = latestTrackedRef.current.faces;
    if (!vInfo || faces.length === 0) return;

    const preferredSlot = activeAssignSlotRef.current === 'all' ? 0 : activeAssignSlotRef.current;
    const faceIdx = preferredSlot < faces.length ? preferredSlot : 0;
    const targetLms = faces[faceIdx] || faces[0];
    const src =
      resolveSourceForSlot(
        faceIdx,
        faceSlotMapRef.current,
        fallbackSourceIdRef.current,
        sourceRegistryRef.current
      ) ||
      (fallbackSourceIdRef.current ? sourceRegistryRef.current[fallbackSourceIdRef.current] : null);

    if (!src || !targetLms) return;

    const painted = faceMaskManagerRef.current.paintAtNormalizedPoint({
      normX,
      normY,
      targetLandmarks: targetLms,
      sourceLandmarks: src.landmarks,
      settings: settingsRef.current,
      videoWidth: vInfo.width,
      videoHeight: vInfo.height,
      brushRadiusPx: maskBrushRef.current.size,
      viewportDisplayWidth: displayWidth,
      softness: maskBrushRef.current.softness,
      mode: maskBrushRef.current.mode,
    });

    if (painted) {
      setMaskHasEdits(faceMaskManagerRef.current.hasUserEdits());
    }
  }, []);

  const handleResetMask = useCallback(() => {
    faceMaskManagerRef.current.reset();
    setMaskHasEdits(false);
  }, []);

  const handleTogglePlay = async () => {
    const video = videoRef.current;
    if (!video || !videoInfo || videoInfo.isLiveCamera || videoInfo.isStillImage) return;
    if (video.paused) {
      try {
        await video.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const handleStepFrame = (deltaFrames: number) => {
    const video = videoRef.current;
    if (!video || !videoInfo || videoInfo.isLiveCamera || videoInfo.isStillImage) return;
    if (!video.paused) {
      video.pause();
      setIsPlaying(false);
    }
    const step = 1 / Math.max(24, exportConfig.fps);
    const nextTime = Math.min(videoInfo.duration, Math.max(0, video.currentTime + deltaFrames * step));
    video.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const handleSeek = (time: number) => {
    const video = videoRef.current;
    if (!video || !videoInfo || videoInfo.isLiveCamera || videoInfo.isStillImage) return;
    video.currentTime = time;
    setCurrentTime(time);
  };

  const handleToggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (videoRef.current && !videoInfo?.isLiveCamera) {
      videoRef.current.muted = nextMuted;
    }
  };

  const handleChangePlaybackRate = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
  };

  const handleManualCaptureNow = useCallback(() => {
    const vInfo = videoInfoRef.current;
    if (!vInfo || !canvasRef.current) return;
    const tSec = vInfo.isStillImage ? 0 : videoRef.current?.currentTime || 0;
    captureSwappedCanvasFrame({
      timestampSec: tSec,
      triggerReason: 'Manual Snap',
      expressionLabel: liveTelemetry?.expressionLabel || 'Snapshot',
      matchScore: liveTelemetry?.matchScore || 95,
      motionLevel: liveTelemetry?.motionLevel || 'Steady',
    });
  }, [captureSwappedCanvasFrame, liveTelemetry]);

  const handleDownloadAutoCapture = useCallback((item: AutoCaptureItem) => {
    const cleanExp = item.expressionLabel.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase();
    const a = document.createElement('a');
    a.href = item.imageUrl;
    a.download = `swappy_${cleanExp}_${item.matchScore}pct.png`;
    a.click();
  }, []);

  const handleSaveAutoCaptureToHistory = useCallback(
    async (item: AutoCaptureItem) => {
      const title = `${videoInfoRef.current?.name || 'Motion Capture'} (${item.expressionLabel})`;
      const projectKey = deriveProjectKey(videoInfoRef.current?.name || 'Motion Capture');
      const receipt = await AiServerClient.createRenderJob({
        title,
        projectKey,
        mode: 'photo',
        aiCalibrated: true,
      });
      if (receipt) {
        await AiServerClient.updateRenderJob(receipt.id, {
          status: 'completed',
          framesRendered: 1,
          estimatedFps: 60,
        });
      }
      await saveVersionedHistoryItem({
        id: receipt?.id || `autocap-${item.id}`,
        title,
        projectKey,
        mode: 'photo',
        thumbnailUrl: item.imageUrl,
        outputUrl: item.imageUrl,
        createdAt: item.capturedAt,
        c2paSignature: receipt?.c2paSignature,
        aiCalibrationSummary: `${item.triggerReason} · ${item.matchScore}% Face Match (${item.motionLevel})`,
      });
      setAutoCaptures((prev) =>
        prev.map((c) => (c.id === item.id ? { ...c, savedToHistory: true } : c))
      );
    },
    [saveVersionedHistoryItem]
  );

  const handleClearAutoCaptures = useCallback(() => {
    setAutoCaptures([]);
  }, []);

  const handleDownloadStillImage = () => {
    const canvas = canvasRef.current;
    if (!canvas || !videoInfo?.isStillImage) return;

    canvas.toBlob(
      async (blob) => {
        if (!blob) return;
        const url = registerObjectUrl(URL.createObjectURL(blob));
        const baseName = videoInfo.name.replace(/\.[^/.]+$/, '') || 'swapped_photo';
        const link = document.createElement('a');
        link.href = url;
        link.download = `${baseName}_swapped.png`;
        link.click();

        const title = `${videoInfo.name} (Photo Swap)`;
        const projectKey = deriveProjectKey(videoInfo.name);
        const receipt = await AiServerClient.createRenderJob({
          title,
          projectKey,
          mode: 'photo',
          aiCalibrated: Boolean(lastAiSummaryRef.current),
        });
        if (receipt) {
          await AiServerClient.updateRenderJob(receipt.id, {
            status: 'completed',
            framesRendered: 1,
            estimatedFps: 60,
          });
        }

        await saveVersionedHistoryItem({
          id: receipt?.id || `render-${Date.now()}`,
          title,
          projectKey,
          mode: 'photo',
          thumbnailUrl: url,
          outputUrl: url,
          createdAt: Date.now(),
          fileSizeMb: blob.size / (1024 * 1024),
          c2paSignature: receipt?.c2paSignature,
        });
      },
      'image/png',
      1.0
    );
  };

  const executeExport = () => {
    if (!videoInfo || videoInfo.isLiveCamera || videoInfo.isStillImage) return;
    if (Object.keys(sourceRegistry).length === 0) return;

    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
      setIsPlaying(false);
    }

    if (exportProgress.downloadUrl) {
      URL.revokeObjectURL(exportProgress.downloadUrl);
    }

    setMobilePanel('export');
    setExportProgress({
      ...INITIAL_EXPORT_PROGRESS,
      status: 'rendering',
      startTime: exportConfig.useTrimRange ? exportConfig.inTime : 0,
      endTime: exportConfig.useTrimRange ? exportConfig.outTime : videoInfo.duration,
    });

    const projectKey = deriveProjectKey(videoInfo.name);
    let activeJobReceipt: { id: string; c2paSignature: string } | null = null;
    void AiServerClient.createRenderJob({
      title: videoInfo.name,
      projectKey,
      mode: 'video',
      aiCalibrated: Boolean(lastAiSummaryRef.current),
    }).then((receipt) => {
      if (receipt) {
        activeJobReceipt = { id: receipt.id, c2paSignature: receipt.c2paSignature };
      }
    });

    const controller = startUnlimitedVideoExport({
      videoUrl: videoInfo.url,
      sourceName: videoInfo.name,
      sourceWidth: videoInfo.width,
      sourceHeight: videoInfo.height,
      sourceDuration: videoInfo.duration,
      hasAudio: videoInfo.hasAudio,
      sourceRegistry,
      faceSlotMap,
      fallbackSourceId,
      extractedFaces,
      maskCanvas: faceMaskManagerRef.current.getCanvas(),
      maskVersion: faceMaskManagerRef.current.getVersion(),
      settings,
      config: exportConfig,
      onProgress: async (state) => {
        if (state.status === 'error' && activeJobReceipt) {
          void AiServerClient.updateRenderJob(activeJobReceipt.id, {
            status: 'failed',
            errorMessage: state.errorMessage || 'Video export failed',
          });
        }
        if (state.downloadUrl) {
          registerObjectUrl(state.downloadUrl);
          if (activeJobReceipt) {
            await AiServerClient.updateRenderJob(activeJobReceipt.id, {
              status: 'completed',
              framesRendered: state.framesRendered,
              estimatedFps: state.estimatedFps,
            });
          }
          await saveVersionedHistoryItem({
            id: activeJobReceipt?.id || `render-${Date.now()}`,
            title: videoInfo.name,
            projectKey,
            mode: 'video',
            thumbnailUrl: state.downloadUrl,
            outputUrl: state.downloadUrl,
            createdAt: Date.now(),
            durationSec: videoInfo.duration,
            c2paSignature: activeJobReceipt?.c2paSignature,
          });
        }
        setExportProgress(state);
        refreshCacheStats();
      },
    });

    exportControllerRef.current = controller;
  };

  const handleStartExport = () => {
    setPendingActionAfterConsent(() => executeExport);
    setShowConsentModal(true);
  };

  const handleClearCaches = async () => {
    await modelCache.clearAllCaches();
    refreshCacheStats();
  };

  const [mobilePanel, setMobilePanel] = useState<'media' | 'export'>('media');

  const hasSeekableVideo = Boolean(
    videoInfo &&
      !videoInfo.isLiveCamera &&
      !videoInfo.isStillImage &&
      Number.isFinite(videoInfo.duration) &&
      videoInfo.duration > 0
  );
  const hasExportableMedia = Boolean(hasSeekableVideo || videoInfo?.isStillImage);
  const hasAnySourceFace = Object.keys(sourceRegistry).length > 0;
  const isExporting =
    exportProgress.status === 'rendering' || exportProgress.status === 'paused';

  const handleMobileTabChange = (panel: 'media' | 'export') => {
    setMobilePanel(panel);
  };

  return (
    <div className="min-h-[100dvh] lg:h-screen w-full flex flex-col bg-[#090a0d] text-[#eef0f4] lg:overflow-hidden">
      {/* Offscreen video decoder element */}
      <video
        ref={videoRef}
        playsInline
        crossOrigin="anonymous"
        onEnded={() => setIsPlaying(false)}
        className="fixed bottom-0 right-0 w-2 h-2 opacity-[0.01] pointer-events-none -z-10"
      />

      <input
        ref={topUploadInputRef}
        type="file"
        accept="video/*,image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleUploadTargetMedia(file);
          e.target.value = '';
        }}
      />

      <TopBar
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        hasSeekableVideo={hasExportableMedia}
        isExporting={isExporting}
        onPrimaryAction={() => {
          if (hasExportableMedia) {
            setActiveTab('photo');
            setMobilePanel('export');
          } else {
            setActiveTab('photo');
            topUploadInputRef.current?.click();
          }
        }}
        onOpenModal={(topic) => setModalTopic(topic)}
        onRunAutopilot={handleRunAutopilot}
      />

      {autopilotToast && (
        <div className="px-5 py-2.5 bg-emerald-500/15 border-b border-emerald-500/30 flex items-center justify-between text-xs text-emerald-200 shrink-0 animate-fade-in">
          <span className="font-medium">{autopilotToast}</span>
          <button
            type="button"
            onClick={() => setAutopilotToast(null)}
            className="text-emerald-300 hover:text-white underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {statusError && (
        <div className="px-5 py-2 bg-red-500/15 border-b border-red-500/30 flex items-center justify-between text-xs text-red-200 shrink-0">
          <span>{statusError}</span>
          <button
            type="button"
            onClick={() => setStatusError(null)}
            className="text-red-300 hover:text-white underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Studio View Switcher */}
      {activeTab === 'dashboard' && (
        <DashboardView
          onNavigateTab={setActiveTab}
          renderHistory={renderHistory}
          portraitCount={customPortraits.length + PRESET_FACES.length}
        />
      )}

      {activeTab === '3d' && (
        <ThreeDCharacterStudio
          customPortraits={customPortraits}
          onSaveRenderHistory={async (title, thumb, outUrl) => {
            const receipt = await AiServerClient.createRenderJob({
              title,
              projectKey: 'Image-to-3D Studio',
              mode: '3d',
              aiCalibrated: true,
            });
            if (receipt) {
              await AiServerClient.updateRenderJob(receipt.id, {
                status: 'completed',
                framesRendered: 1,
                estimatedFps: 60,
              });
            }
            await saveVersionedHistoryItem({
              id: receipt?.id || `render-${Date.now()}`,
              title,
              projectKey: 'Image-to-3D Studio',
              mode: '3d',
              thumbnailUrl: thumb,
              outputUrl: outUrl,
              createdAt: Date.now(),
              c2paSignature: receipt?.c2paSignature,
            });
          }}
        />
      )}

      {activeTab === 'library' && (
        <FaceLibraryView
          portraits={customPortraits}
          onAddPortrait={handleUploadSourceFace}
          onDeletePortrait={async (id) => {
            await FaceLibraryStorage.deletePortrait(id);
            setCustomPortraits((prev) => prev.filter((p) => p.id !== id));
            setSourceRegistry((prev) => {
              const next = { ...prev };
              delete next[id];
              return next;
            });
          }}
        />
      )}

      {activeTab === 'history' && (
        <RenderHistoryView
          history={renderHistory}
          activeParentByProject={activeParentByProject}
          onRollbackVersion={handleRollbackVersion}
          onDeleteHistory={async (id) => {
            await FaceLibraryStorage.deleteHistory(id);
            setRenderHistory((prev) => prev.filter((h) => h.id !== id));
          }}
        />
      )}

      {activeTab === 'settings' && (
        <SettingsView
          settings={settings}
          onChangeSettings={setSettings}
          cacheStats={cacheStats}
          onClearCaches={handleClearCaches}
        />
      )}

      {(activeTab === 'photo' || activeTab === 'video') && (
        <main className="flex-1 lg:min-h-0 flex flex-col lg:flex-row lg:overflow-hidden">
          {/* Preview Stage: First on mobile/Android, Center on Desktop */}
          <div className="order-1 lg:order-2 flex-1 min-w-0 flex flex-col lg:min-h-0">
            <PreviewViewport
              videoInfo={videoInfo}
              viewMode={viewMode}
              splitRatio={splitRatio}
              isPlaying={isPlaying}
              isMuted={isMuted}
              playbackRate={playbackRate}
              currentTime={currentTime}
              liveFps={liveFps}
              detectedFacesCount={detectedFacesCount}
              isLoadingSample={isLoadingSample}
              exportConfig={exportConfig}
              maskBrush={maskBrush}
              maskHasEdits={maskHasEdits}
              showAlignmentAssistant={showAlignmentAssistant}
              alignmentMetrics={alignmentMetrics}
              extractedFacesCount={extractedFaces.length}
              isScanningFaces={isScanningFaces}
              scanProgress={scanProgress}
              autoCaptureEnabled={autoCaptureEnabled}
              liveTelemetry={liveTelemetry}
              autoCaptures={autoCaptures}
              canvasRef={canvasRef}
              overlayCanvasRef={overlayCanvasRef}
              onChangeViewMode={setViewMode}
              onChangeSplitRatio={setSplitRatio}
              onChangeMaskBrush={setMaskBrush}
              onToggleAutoCapture={() => setAutoCaptureEnabled((v) => !v)}
              onManualCaptureNow={handleManualCaptureNow}
              onDownloadAutoCapture={handleDownloadAutoCapture}
              onSaveAutoCaptureToHistory={handleSaveAutoCaptureToHistory}
              onClearAutoCaptures={handleClearAutoCaptures}
              onToggleAlignmentAssistant={() => setShowAlignmentAssistant((v) => !v)}
              onOpenReplacementPicker={() => setShowReplacementPicker(true)}
              onSnapAlign={handleSnapAlign}
              onBrushStroke={handleBrushStroke}
              onResetMask={handleResetMask}
              onTogglePlay={handleTogglePlay}
              onStepFrame={handleStepFrame}
              onToggleMute={handleToggleMute}
              onChangePlaybackRate={handleChangePlaybackRate}
              onSeek={handleSeek}
              onSetInPoint={() => {
                if (!videoInfo) return;
                setExportConfig((prev) => ({
                  ...prev,
                  useTrimRange: true,
                  inTime: currentTime,
                  outTime: Math.max(currentTime + 0.5, prev.outTime || videoInfo.duration),
                }));
              }}
              onSetOutPoint={() => {
                if (!videoInfo) return;
                setExportConfig((prev) => ({
                  ...prev,
                  useTrimRange: true,
                  inTime: Math.min(prev.inTime, Math.max(0, currentTime - 0.5)),
                  outTime: currentTime,
                }));
              }}
              onClearTrimRange={() => {
                setExportConfig((prev) => ({
                  ...prev,
                  useTrimRange: false,
                  inTime: 0,
                  outTime: videoInfo?.duration || 0,
                }));
              }}
              onUploadVideoFile={handleUploadTargetMedia}
              onStartLiveCamera={handleStartLiveCamera}
              onLoadSampleClip={handleLoadSampleClip}
            />
          </div>

          {/* Mobile/Android Panel Switcher Bar (hidden on desktop) */}
          <div className="order-2 lg:hidden px-3 py-2 bg-[#0c0e12] border-t border-b border-white/[0.07] shrink-0">
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#151820] rounded border border-white/[0.06]">
              {(
                [
                  { id: 'media', label: 'Media & Faces' },
                  { id: 'export', label: 'Export' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleMobileTabChange(tab.id)}
                  className={`py-2 text-xs font-medium rounded-sm transition-colors cursor-pointer ${
                    mobilePanel === tab.id
                      ? 'bg-[#262b38] text-white'
                      : 'text-[#8b93a2] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Left Media Rail */}
          <div
            className={`order-3 lg:order-1 w-full lg:w-auto lg:flex lg:min-h-0 ${
              mobilePanel === 'media' ? 'flex' : 'hidden'
            }`}
          >
            <LeftSourceSidebar
              videoInfo={videoInfo}
              isLoadingSample={isLoadingSample}
              isLiveCamera={Boolean(videoInfo?.isLiveCamera)}
              activeAssignSlot={activeAssignSlot}
              fallbackSourceId={fallbackSourceId}
              faceSlotMap={faceSlotMap}
              extractedFaces={extractedFaces}
              isScanningFaces={isScanningFaces}
              scanProgress={scanProgress}
              customPortraits={customPortraits}
              sourceRegistry={sourceRegistry}
              sourceDetecting={sourceDetecting}
              sourceError={sourceError}
              detectedVideoFacesCount={detectedFacesCount}
              faceLibraryRef={faceLibraryRef}
              onUploadVideoFile={handleUploadTargetMedia}
              onStartLiveCamera={handleStartLiveCamera}
              onStopLiveCamera={handleStopLiveCamera}
              onLoadSampleClip={handleLoadSampleClip}
              onOpenReplacementPicker={() => setShowReplacementPicker(true)}
              onAssignSourceToActiveSlot={handleAssignSourceToActiveSlot}
              onUploadSourceFace={handleUploadSourceFace}
              onSelectAssignSlot={setActiveAssignSlot}
              onClearSlotAssignment={handleClearSlotAssignment}
            />
          </div>

          {/* Right Inspector */}
          <div
            className={`order-4 lg:order-3 w-full lg:w-auto lg:flex lg:min-h-0 ${
              mobilePanel !== 'media' ? 'flex' : 'hidden'
            }`}
          >
            <RightInspector
              videoInfo={videoInfo}
              hasSourceFace={hasAnySourceFace}
              exportConfig={exportConfig}
              onChangeExportConfig={setExportConfig}
              exportProgress={exportProgress}
              onStartExport={handleStartExport}
              onDownloadStillImage={handleDownloadStillImage}
              onPauseExport={() => exportControllerRef.current?.pause()}
              onResumeExport={() => exportControllerRef.current?.resume()}
              onStopAndSaveExport={() => exportControllerRef.current?.stopAndSave()}
              onCancelExport={() => exportControllerRef.current?.cancel()}
              onResetExportState={() => setExportProgress(INITIAL_EXPORT_PROGRESS)}
            />
          </div>
        </main>
      )}

      <ReplacementPickerModal
        open={showReplacementPicker}
        extractedFaces={extractedFaces}
        initialSlotMap={faceSlotMap}
        initialFallbackSourceId={fallbackSourceId}
        customPortraits={customPortraits}
        isUploadingSlot={uploadingPickerSlot}
        isStillImage={Boolean(videoInfo?.isStillImage)}
        onUploadFaceForSlot={handleUploadFaceForPickerSlot}
        onApply={handleApplyReplacementPicker}
        onClose={() => setShowReplacementPicker(false)}
      />

      <ConsentModal
        open={showConsentModal}
        onConsentGiven={() => {
          setShowConsentModal(false);
          pendingActionAfterConsent?.();
          setPendingActionAfterConsent(null);
        }}
        onCancel={() => {
          setShowConsentModal(false);
          setPendingActionAfterConsent(null);
        }}
      />

      <InfoModal topic={modalTopic} onClose={() => setModalTopic(null)} />
    </div>
  );
}
