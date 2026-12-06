import { useCallback, useEffect, useRef, useState } from 'react';
import { InfoModal } from './components/InfoModal';
import { LeftSourceSidebar, type CustomPortraitEntry } from './components/LeftSourceSidebar';
import { PreviewViewport } from './components/PreviewViewport';
import { RightInspector, type InspectorTab } from './components/RightInspector';
import { TopBar, type ModalTopic } from './components/TopBar';
import { computeAlignmentMetrics, drawAlignmentAssistantOverlay } from './engine/alignmentAnalyzer';
import { SkinColorSampler, type ColorStats } from './engine/colorMatcher';
import { PRESET_FACES } from './engine/faceConstants';
import { faceLandmarkerService } from './engine/faceLandmarkerService';
import { FaceMaskManager } from './engine/faceMaskManager';
import { buildFaceMeshTopology, type FaceMeshTopology } from './engine/faceMeshTopology';
import { modelCache } from './engine/modelCache';
import { generateSampleStudioVideo } from './engine/sampleVideoGenerator';
import { TemporalPostProcessor } from './engine/temporalPostProcessor';
import { startUnlimitedVideoExport, type ExportJobController } from './engine/videoExporter';
import { drawMeshOverlay, WebGLFaceSwapRenderer } from './engine/webglFaceSwapRenderer';
import {
  DEFAULT_MASK_BRUSH,
  DEFAULT_POST_PROCESS,
  DEFAULT_SWAP_SETTINGS,
  type AlignmentMetrics,
  type CacheStats,
  type ExportConfig,
  type ExportProgressState,
  type FaceSlotBinding,
  type FaceSlotMap,
  type LoadedSourceIdentity,
  type MaskBrushSettings,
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

  const [modalTopic, setModalTopic] = useState<ModalTopic>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('adjust');
  const [viewMode, setViewMode] = useState<ViewMode>('swapped');
  const [splitRatio, setSplitRatio] = useState(0.5);

  const [settings, setSettings] = useState<SwapSettings>(DEFAULT_SWAP_SETTINGS);
  const [maskBrush, setMaskBrush] = useState<MaskBrushSettings>(DEFAULT_MASK_BRUSH);
  const [maskHasEdits, setMaskHasEdits] = useState(false);

  const [showAlignmentAssistant, setShowAlignmentAssistant] = useState(false);
  const [alignmentMetrics, setAlignmentMetrics] = useState<AlignmentMetrics | null>(null);

  const [videoInfo, setVideoInfo] = useState<VideoSourceInfo | null>(null);
  const [isLoadingSample, setIsLoadingSample] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [liveFps, setLiveFps] = useState(0);
  const [detectedFacesCount, setDetectedFacesCount] = useState(0);

  // Multi-face source registry & per-face slot bindings
  const [sourceRegistry, setSourceRegistry] = useState<Record<string, LoadedSourceIdentity>>({});
  const [customPortraits, setCustomPortraits] = useState<CustomPortraitEntry[]>([]);
  const [activeAssignSlot, setActiveAssignSlot] = useState<number | 'all'>('all');
  const [fallbackSourceId, setFallbackSourceId] = useState<string | null>(PRESET_FACES[0].id);
  const [faceSlotMap, setFaceSlotMap] = useState<FaceSlotMap>({});
  const [sourceDetecting, setSourceDetecting] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);

  const [cacheStats, setCacheStats] = useState<CacheStats>(() => modelCache.getStats());

  const [exportConfig, setExportConfig] = useState<ExportConfig>({
    speedMode: 'frame-accurate',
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
  const sourceRegistryRef = useRef(sourceRegistry);
  const videoInfoRef = useRef(videoInfo);
  const latestMetricsRef = useRef<AlignmentMetrics | null>(null);

  settingsRef.current = settings;
  maskBrushRef.current = maskBrush;
  viewModeRef.current = viewMode;
  splitRatioRef.current = splitRatio;
  showAlignmentAssistantRef.current = showAlignmentAssistant;
  activeAssignSlotRef.current = activeAssignSlot;
  fallbackSourceIdRef.current = fallbackSourceId;
  faceSlotMapRef.current = faceSlotMap;
  sourceRegistryRef.current = sourceRegistry;
  videoInfoRef.current = videoInfo;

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

  useEffect(() => {
    colorSamplerRef.current = new SkinColorSampler();
    loadSourceIdentity(PRESET_FACES[0].id, PRESET_FACES[0].name, PRESET_FACES[0].imageUrl);

    return () => {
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
  }, [videoInfo]);

  // Real-time 60fps detection, multi-face expression rendering, alignment overlay & UV mask sync
  useEffect(() => {
    if (!videoInfo) return;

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

        // Ensure all loaded source portraits are registered in GPU texture pool
        for (const src of Object.values(registry)) {
          if (!renderer.hasRegisteredSource(src.id)) {
            renderer.registerSourceImage(src.id, src.image);
          }
        }

        let faces = latestTrackedRef.current.faces;
        let colorStats = latestTrackedRef.current.colorStats;

        if (!isStill && video) {
          const isPausedStaticFrame =
            !isLive &&
            video.paused &&
            Math.abs(vTime - latestTrackedRef.current.videoTime) < 1e-4 &&
            latestTrackedRef.current.faces.length > 0;

          if (!isPausedStaticFrame) {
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
            latestTrackedRef.current = { videoTime: vTime, faces, colorStats };
            setDetectedFacesCount((prev) => (prev !== faces.length ? faces.length : prev));
          }
        }

        // Build per-face simultaneous bindings
        const faceBindings: Array<FaceSlotBinding | null> = faces.map((_, idx) => {
          const src = resolveSourceForSlot(idx, slotMap, fallbackId, registry);
          if (!src) return null;
          return {
            sourceId: src.id,
            sourceLandmarks: src.landmarks,
            topology: src.topology,
            srcColorStats: src.colorStats,
          };
        });

        renderer.syncMaskCanvas(
          faceMaskManagerRef.current.getCanvas(),
          faceMaskManagerRef.current.getVersion()
        );

        renderer.renderFrame({
          video: isStill ? stillImg! : video!,
          targetFaces: faces,
          faceBindings,
          settings: currentSettings,
          dstColorStatsList: colorStats,
          viewMode: viewModeRef.current,
          splitRatio: splitRatioRef.current,
          showMaskTint: brush.active && brush.showOverlay,
        });

        // Draw 2D overlays (Mesh and/or Alignment Assistant)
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
                activeAssignSlotRef.current === 'all' ? 0 : activeAssignSlotRef.current;
              const inspectSlot = preferredSlot < faces.length ? preferredSlot : 0;
              const targetLms = faces[inspectSlot];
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
                  settings: currentSettings,
                  videoWidth: ow,
                  videoHeight: oh,
                });

                drawAlignmentAssistantOverlay({
                  ctx: oCtx,
                  width: ow,
                  height: oh,
                  targetLandmarks: targetLms,
                  sourceLandmarks: boundSource.landmarks,
                  settings: currentSettings,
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
  }, [videoInfo, refreshCacheStats]);

  const stopActiveStreams = useCallback(() => {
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
    latestTrackedRef.current = { videoTime: -1, faces: [], colorStats: [] };
    faceLandmarkerService.resetVideoTimestamp();
    setIsPlaying(false);
    setCurrentTime(0);
    setDetectedFacesCount(0);
  }, []);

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
      video.loop = params.isSample;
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

      const vWithAudio = video as HTMLVideoElement & {
        mozHasAudio?: boolean;
        webkitAudioDecodedByteCount?: number;
        audioTracks?: { length: number };
      };

      const hasAudio = params.isSample
        ? false
        : Boolean(
            vWithAudio.mozHasAudio ||
              (vWithAudio.audioTracks && vWithAudio.audioTracks.length > 0) ||
              (vWithAudio.webkitAudioDecodedByteCount &&
                vWithAudio.webkitAudioDecodedByteCount > 0) ||
              true
          );

      const info: VideoSourceInfo = {
        name: params.name,
        url: params.url,
        isLiveCamera: false,
        isSample: params.isSample,
        isStillImage: false,
        duration: video.duration,
        width: video.videoWidth || 1280,
        height: video.videoHeight || 720,
        hasAudio,
        fileSizeBytes: params.fileSizeBytes,
      };

      setVideoInfo(info);
      setExportConfig((prev) => ({
        ...prev,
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
    },
    [isMuted, playbackRate, stopActiveStreams]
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

        targetImageRef.current = img;
        latestTrackedRef.current = { videoTime: 0, faces, colorStats };
        setDetectedFacesCount(faces.length);

        if (faces.length === 0) {
          setStatusError('No faces detected in uploaded target photo. Try a clearer front view.');
        }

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
    setCustomPortraits((prev) => [{ id, name: baseName, url }, ...prev]);
    await handleAssignSourceToActiveSlot(id, baseName, url);
  };

  const handleSnapAlign = useCallback(() => {
    const metrics = latestMetricsRef.current;
    if (!metrics) return;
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

  const handleDownloadStillImage = () => {
    const canvas = canvasRef.current;
    if (!canvas || !videoInfo?.isStillImage) return;

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const url = registerObjectUrl(URL.createObjectURL(blob));
        const baseName = videoInfo.name.replace(/\.[^/.]+$/, '') || 'swapped_photo';
        const link = document.createElement('a');
        link.href = url;
        link.download = `${baseName}_swapped.png`;
        link.click();
      },
      'image/png',
      1.0
    );
  };

  const handleStartExport = () => {
    if (!videoInfo || videoInfo.isLiveCamera || videoInfo.isStillImage) return;
    if (Object.keys(sourceRegistry).length === 0) return;

    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
      setIsPlaying(false);
    }

    if (exportProgress.downloadUrl) {
      URL.revokeObjectURL(exportProgress.downloadUrl);
    }

    setInspectorTab('export');
    setExportProgress({
      ...INITIAL_EXPORT_PROGRESS,
      status: 'rendering',
      startTime: exportConfig.useTrimRange ? exportConfig.inTime : 0,
      endTime: exportConfig.useTrimRange ? exportConfig.outTime : videoInfo.duration,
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
      maskCanvas: faceMaskManagerRef.current.getCanvas(),
      maskVersion: faceMaskManagerRef.current.getVersion(),
      settings,
      config: exportConfig,
      onProgress: (state) => {
        if (state.downloadUrl) {
          registerObjectUrl(state.downloadUrl);
        }
        setExportProgress(state);
        refreshCacheStats();
      },
    });

    exportControllerRef.current = controller;
  };

  const handleClearCaches = async () => {
    await modelCache.clearAllCaches();
    refreshCacheStats();
  };

  const [mobilePanel, setMobilePanel] = useState<'media' | 'adjust' | 'smooth' | 'export'>('media');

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

  const handleMobileTabChange = (panel: 'media' | 'adjust' | 'smooth' | 'export') => {
    setMobilePanel(panel);
    if (panel !== 'media') {
      setInspectorTab(panel);
    }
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
        hasSeekableVideo={hasExportableMedia}
        isExporting={isExporting}
        onPrimaryAction={() => {
          if (hasExportableMedia) {
            setInspectorTab('export');
            setMobilePanel('export');
          } else {
            topUploadInputRef.current?.click();
          }
        }}
        onFocusFaceLibrary={() => {
          setMobilePanel('media');
          faceLibraryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
        onOpenModal={(topic) => setModalTopic(topic)}
        onResetWorkspaceFocus={() => {
          setInspectorTab('adjust');
          setModalTopic(null);
        }}
      />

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
            canvasRef={canvasRef}
            overlayCanvasRef={overlayCanvasRef}
            onChangeViewMode={setViewMode}
            onChangeSplitRatio={setSplitRatio}
            onChangeMaskBrush={setMaskBrush}
            onToggleAlignmentAssistant={() => setShowAlignmentAssistant((v) => !v)}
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
          <div className="grid grid-cols-4 gap-1 p-1 bg-[#151820] rounded border border-white/[0.06]">
            {(
              [
                { id: 'media', label: 'Media' },
                { id: 'adjust', label: 'Adjust' },
                { id: 'smooth', label: 'Smooth' },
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
            activeTab={inspectorTab}
            onChangeTab={(tab) => {
              setInspectorTab(tab);
              setMobilePanel(tab);
            }}
            settings={settings}
            onChangeSettings={setSettings}
            onResetAdjust={() =>
              setSettings((prev) => ({
                ...DEFAULT_SWAP_SETTINGS,
                postProcess: prev.postProcess,
                architecture: prev.architecture,
              }))
            }
            onResetTemporal={() =>
              setSettings((prev) => ({
                ...prev,
                temporalSmoothing: DEFAULT_POST_PROCESS.jitterSuppression,
                postProcess: DEFAULT_POST_PROCESS,
              }))
            }
            cacheStats={cacheStats}
            onClearCaches={handleClearCaches}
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

      <InfoModal topic={modalTopic} onClose={() => setModalTopic(null)} />
    </div>
  );
}
