import { useCallback, useEffect, useRef, useState } from 'react';
import { InfoModal } from './components/InfoModal';
import { LeftSourceSidebar } from './components/LeftSourceSidebar';
import { PreviewViewport } from './components/PreviewViewport';
import { RightInspector, type InspectorTab } from './components/RightInspector';
import { TopBar, type ModalTopic } from './components/TopBar';
import { SkinColorSampler, type ColorStats } from './engine/colorMatcher';
import { PRESET_FACES } from './engine/faceConstants';
import { faceLandmarkerService } from './engine/faceLandmarkerService';
import { buildFaceMeshTopology, type FaceMeshTopology } from './engine/faceMeshTopology';
import { modelCache } from './engine/modelCache';
import { generateSampleStudioVideo } from './engine/sampleVideoGenerator';
import { TemporalPostProcessor } from './engine/temporalPostProcessor';
import { startUnlimitedVideoExport, type ExportJobController } from './engine/videoExporter';
import { drawMeshOverlay, WebGLFaceSwapRenderer } from './engine/webglFaceSwapRenderer';
import {
  DEFAULT_POST_PROCESS,
  DEFAULT_SWAP_SETTINGS,
  type CacheStats,
  type ExportConfig,
  type ExportProgressState,
  type NormalizedLandmark,
  type SwapSettings,
  type VideoSourceInfo,
  type ViewMode,
} from './types/studio';

interface LoadedSourceIdentity {
  id: string;
  url: string;
  image: HTMLImageElement;
  landmarks: NormalizedLandmark[];
  topology: FaceMeshTopology;
  colorStats: ColorStats;
}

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

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const topUploadInputRef = useRef<HTMLInputElement>(null);
  const faceLibraryRef = useRef<HTMLDivElement>(null);

  const rendererRef = useRef<WebGLFaceSwapRenderer | null>(null);
  const colorSamplerRef = useRef<SkinColorSampler | null>(null);
  const livePostProcessorRef = useRef<TemporalPostProcessor>(new TemporalPostProcessor());
  const exportControllerRef = useRef<ExportJobController | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const createdObjectUrlsRef = useRef<string[]>([]);

  const [modalTopic, setModalTopic] = useState<ModalTopic>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('blend');
  const [viewMode, setViewMode] = useState<ViewMode>('swapped');
  const [splitRatio, setSplitRatio] = useState(0.5);

  const [settings, setSettings] = useState<SwapSettings>(DEFAULT_SWAP_SETTINGS);
  const [videoInfo, setVideoInfo] = useState<VideoSourceInfo | null>(null);
  const [isLoadingSample, setIsLoadingSample] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [liveFps, setLiveFps] = useState(0);
  const [detectedFacesCount, setDetectedFacesCount] = useState(0);

  const [selectedSourceId, setSelectedSourceId] = useState<string>(PRESET_FACES[0].id);
  const [customSourceUrl, setCustomSourceUrl] = useState<string | null>(null);
  const [sourceIdentity, setSourceIdentity] = useState<LoadedSourceIdentity | null>(null);
  const [sourceDetecting, setSourceDetecting] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [selectedFaceIndex, setSelectedFaceIndex] = useState<number | 'all'>('all');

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

  // Synced refs for 60fps animation loop without re-creating closures
  const settingsRef = useRef(settings);
  const viewModeRef = useRef(viewMode);
  const splitRatioRef = useRef(splitRatio);
  const selectedFaceIndexRef = useRef(selectedFaceIndex);
  const sourceIdentityRef = useRef(sourceIdentity);
  const videoInfoRef = useRef(videoInfo);

  settingsRef.current = settings;
  viewModeRef.current = viewMode;
  splitRatioRef.current = splitRatio;
  selectedFaceIndexRef.current = selectedFaceIndex;
  sourceIdentityRef.current = sourceIdentity;
  videoInfoRef.current = videoInfo;

  const refreshCacheStats = useCallback(() => {
    setCacheStats(modelCache.getStats());
  }, []);

  const registerObjectUrl = (url: string) => {
    createdObjectUrlsRef.current.push(url);
    return url;
  };

  // Load & cache a source face portrait
  const loadSourceFace = useCallback(
    async (id: string, url: string) => {
      setSelectedSourceId(id);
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
            setSourceError('No clear face detected in this photo. Try a front-facing portrait.');
            setSourceDetecting(false);
            return;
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
          url,
          image: img,
          landmarks: cached.landmarks,
          topology: cached.topology,
          colorStats: cached.colorStats,
        };

        setSourceIdentity(loaded);
        if (rendererRef.current) {
          rendererRef.current.setSourceImage(img);
        }
        refreshCacheStats();
      } catch (err) {
        setSourceError(err instanceof Error ? err.message : 'Failed to process source face');
      } finally {
        setSourceDetecting(false);
      }
    },
    [refreshCacheStats]
  );

  // Initialize default source portrait and MediaPipe model on mount
  useEffect(() => {
    colorSamplerRef.current = new SkinColorSampler();
    loadSourceFace(PRESET_FACES[0].id, PRESET_FACES[0].imageUrl);

    return () => {
      exportControllerRef.current?.cancel();
      liveStreamRef.current?.getTracks().forEach((t) => t.stop());
      rendererRef.current?.dispose();
      for (const url of createdObjectUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
    };
  }, [loadSourceFace]);

  // Initialize WebGL2 Renderer whenever preview canvas mounts for a loaded video
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !videoInfo) return;

    try {
      if (!rendererRef.current) {
        rendererRef.current = new WebGLFaceSwapRenderer(canvas);
      }
      rendererRef.current.resize(videoInfo.width, videoInfo.height);
      if (sourceIdentityRef.current?.image) {
        rendererRef.current.setSourceImage(sourceIdentityRef.current.image);
      }
      if (overlayCanvasRef.current) {
        overlayCanvasRef.current.width = videoInfo.width;
        overlayCanvasRef.current.height = videoInfo.height;
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'WebGL2 initialization failed');
    }
  }, [videoInfo]);

  // Main 60fps real-time tracking, temporal post-processing, and WebGL2 rendering loop
  useEffect(() => {
    if (!videoInfo) return;

    let rafId = 0;
    let framesInWindow = 0;
    let lastFpsStamp = performance.now();
    let lastDrawnVideoTime = -1;

    const loop = () => {
      const video = videoRef.current;
      const renderer = rendererRef.current;
      const sampler = colorSamplerRef.current;

      if (video && renderer && sampler && video.readyState >= 2 && video.videoWidth > 0) {
        const isLive = videoInfoRef.current?.isLiveCamera;
        const vTime = isLive ? performance.now() / 1000 : video.currentTime;
        const shouldProcess =
          isLive || !video.paused || Math.abs(vTime - lastDrawnVideoTime) > 1e-4;

        // Resize renderer if stream dimensions change dynamically
        if (
          canvasRef.current &&
          (canvasRef.current.width !== video.videoWidth ||
            canvasRef.current.height !== video.videoHeight)
        ) {
          renderer.resize(video.videoWidth, video.videoHeight);
          if (overlayCanvasRef.current) {
            overlayCanvasRef.current.width = video.videoWidth;
            overlayCanvasRef.current.height = video.videoHeight;
          }
        }

        const currentSettings = settingsRef.current;
        const srcId = sourceIdentityRef.current;

        const cacheKey =
          !isLive && currentSettings.architecture.enableFrameCache && videoInfoRef.current?.url
            ? videoInfoRef.current.url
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

        setDetectedFacesCount((prev) =>
          prev !== stabilized.faces.length ? stabilized.faces.length : prev
        );

        renderer.renderFrame({
          video,
          sourceLandmarks: srcId?.landmarks || null,
          topology: srcId?.topology || null,
          targetFaces: stabilized.faces,
          selectedFaceIndex: selectedFaceIndexRef.current,
          settings: currentSettings,
          srcColorStats: srcId?.colorStats || {
            mean: [0.55, 0.44, 0.38],
            std: [0.16, 0.14, 0.13],
          },
          dstColorStatsList: stabilized.colorStats,
          viewMode: viewModeRef.current,
          splitRatio: splitRatioRef.current,
        });

        if (overlayCanvasRef.current) {
          const oCtx = overlayCanvasRef.current.getContext('2d');
          if (oCtx) {
            if (viewModeRef.current === 'mesh') {
              drawMeshOverlay(
                oCtx,
                overlayCanvasRef.current.width,
                overlayCanvasRef.current.height,
                stabilized.faces,
                srcId?.topology || null,
                selectedFaceIndexRef.current
              );
            } else if (shouldProcess) {
              oCtx.clearRect(0, 0, overlayCanvasRef.current.width, overlayCanvasRef.current.height);
            }
          }
        }

        lastDrawnVideoTime = vTime;
        if (!isLive) {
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
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
      video.removeAttribute('src');
      video.load();
    }
    livePostProcessorRef.current.reset();
    faceLandmarkerService.resetVideoTimestamp();
    setIsPlaying(false);
    setCurrentTime(0);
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

  const handleUploadVideoFile = async (file: File) => {
    try {
      const url = registerObjectUrl(URL.createObjectURL(file));
      await attachSeekableVideo({
        url,
        name: file.name,
        isSample: false,
        fileSizeBytes: file.size,
      });
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to open video file');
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

  const handleUploadSourceFace = async (file: File) => {
    const url = registerObjectUrl(URL.createObjectURL(file));
    setCustomSourceUrl(url);
    await loadSourceFace('custom', url);
  };

  const handleTogglePlay = async () => {
    const video = videoRef.current;
    if (!video || !videoInfo || videoInfo.isLiveCamera) return;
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
    if (!video || !videoInfo || videoInfo.isLiveCamera) return;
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
    if (!video || !videoInfo || videoInfo.isLiveCamera) return;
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

  const handleStartExport = () => {
    if (!videoInfo || videoInfo.isLiveCamera || !sourceIdentity) return;

    // Pause live preview playback so GPU focuses cleanly on export render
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
      sourceImage: sourceIdentity.image,
      sourceLandmarks: sourceIdentity.landmarks,
      topology: sourceIdentity.topology,
      srcColorStats: sourceIdentity.colorStats,
      selectedFaceIndex,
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

  const hasSeekableVideo = Boolean(
    videoInfo && !videoInfo.isLiveCamera && Number.isFinite(videoInfo.duration) && videoInfo.duration > 0
  );
  const isExporting =
    exportProgress.status === 'rendering' || exportProgress.status === 'paused';

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0b0d11] text-[#eef1f6] overflow-hidden">
      {/* Offscreen video decoder element */}
      <video
        ref={videoRef}
        playsInline
        crossOrigin="anonymous"
        onEnded={() => setIsPlaying(false)}
        className="fixed -left-[9999px] top-0 w-px h-px opacity-0 pointer-events-none"
      />

      <input
        ref={topUploadInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleUploadVideoFile(file);
          e.target.value = '';
        }}
      />

      <TopBar
        hasSeekableVideo={hasSeekableVideo}
        isExporting={isExporting}
        onPrimaryAction={() => {
          if (hasSeekableVideo) {
            setInspectorTab('export');
          } else {
            topUploadInputRef.current?.click();
          }
        }}
        onFocusFaceLibrary={() => {
          faceLibraryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
        onOpenModal={(topic) => setModalTopic(topic)}
        onResetWorkspaceFocus={() => {
          setInspectorTab('blend');
          setModalTopic(null);
        }}
      />

      {statusError && (
        <div className="px-6 py-2 bg-red-500/15 border-b border-red-500/30 flex items-center justify-between text-xs text-red-200 shrink-0">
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

      <main className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        <LeftSourceSidebar
          videoInfo={videoInfo}
          isLoadingSample={isLoadingSample}
          isLiveCamera={Boolean(videoInfo?.isLiveCamera)}
          selectedSourceId={selectedSourceId}
          customSourceUrl={customSourceUrl}
          sourceFaceCount={sourceIdentity?.landmarks.length || null}
          sourceDetecting={sourceDetecting}
          sourceError={sourceError}
          detectedVideoFacesCount={detectedFacesCount}
          selectedFaceIndex={selectedFaceIndex}
          faceLibraryRef={faceLibraryRef}
          onUploadVideoFile={handleUploadVideoFile}
          onStartLiveCamera={handleStartLiveCamera}
          onStopLiveCamera={handleStopLiveCamera}
          onLoadSampleClip={handleLoadSampleClip}
          onSelectPresetFace={(id, url) => loadSourceFace(id, url)}
          onUploadSourceFace={handleUploadSourceFace}
          onSelectTargetFaceIndex={setSelectedFaceIndex}
        />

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
          canvasRef={canvasRef}
          overlayCanvasRef={overlayCanvasRef}
          onChangeViewMode={setViewMode}
          onChangeSplitRatio={setSplitRatio}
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
          onUploadVideoFile={handleUploadVideoFile}
          onStartLiveCamera={handleStartLiveCamera}
          onLoadSampleClip={handleLoadSampleClip}
        />

        <RightInspector
          activeTab={inspectorTab}
          onChangeTab={setInspectorTab}
          settings={settings}
          onChangeSettings={setSettings}
          onResetBlend={() =>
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
          hasSourceFace={Boolean(sourceIdentity)}
          exportConfig={exportConfig}
          onChangeExportConfig={setExportConfig}
          exportProgress={exportProgress}
          onStartExport={handleStartExport}
          onPauseExport={() => exportControllerRef.current?.pause()}
          onResumeExport={() => exportControllerRef.current?.resume()}
          onStopAndSaveExport={() => exportControllerRef.current?.stopAndSave()}
          onCancelExport={() => exportControllerRef.current?.cancel()}
          onResetExportState={() => setExportProgress(INITIAL_EXPORT_PROGRESS)}
        />
      </main>

      <InfoModal topic={modalTopic} onClose={() => setModalTopic(null)} />
    </div>
  );
}
