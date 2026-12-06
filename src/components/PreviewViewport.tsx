import React, { useRef, useState } from 'react';
import {
  Activity,
  Aperture,
  BookmarkCheck,
  BookmarkPlus,
  Camera,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Download,
  Eraser,
  Eye,
  Film,
  Paintbrush,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { SAMPLE_TARGET_STILL_URL } from '../engine/faceConstants';
import { formatTimecode } from '../engine/timeFormat';
import type {
  AlignmentMetrics,
  AutoCaptureItem,
  ExportConfig,
  LiveTrackingTelemetry,
  MaskBrushSettings,
  VideoSourceInfo,
  ViewMode,
} from '../types/studio';

interface PreviewViewportProps {
  videoInfo: VideoSourceInfo | null;
  viewMode: ViewMode;
  splitRatio: number;
  isPlaying: boolean;
  isMuted: boolean;
  playbackRate: number;
  currentTime: number;
  liveFps: number;
  detectedFacesCount: number;
  isLoadingSample: boolean;
  exportConfig: ExportConfig;
  maskBrush: MaskBrushSettings;
  maskHasEdits: boolean;
  showAlignmentAssistant: boolean;
  alignmentMetrics: AlignmentMetrics | null;
  extractedFacesCount: number;
  isScanningFaces: boolean;
  scanProgress: { scanned: number; total: number } | null;
  autoCaptureEnabled: boolean;
  liveTelemetry: LiveTrackingTelemetry | null;
  autoCaptures: AutoCaptureItem[];
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  overlayCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  onChangeViewMode: (mode: ViewMode) => void;
  onChangeSplitRatio: (ratio: number) => void;
  onChangeMaskBrush: (next: MaskBrushSettings) => void;
  onToggleAutoCapture: () => void;
  onManualCaptureNow: () => void;
  onDownloadAutoCapture: (item: AutoCaptureItem) => void;
  onSaveAutoCaptureToHistory: (item: AutoCaptureItem) => void;
  onClearAutoCaptures: () => void;
  onToggleAlignmentAssistant: () => void;
  onOpenReplacementPicker: () => void;
  onSnapAlign: () => void;
  onBrushStroke: (normX: number, normY: number, displayWidth: number) => void;
  onResetMask: () => void;
  onTogglePlay: () => void;
  onStepFrame: (deltaFrames: number) => void;
  onToggleMute: () => void;
  onChangePlaybackRate: (rate: number) => void;
  onSeek: (time: number) => void;
  onSetInPoint: () => void;
  onSetOutPoint: () => void;
  onClearTrimRange: () => void;
  onUploadVideoFile: (file: File) => void;
  onStartLiveCamera: () => void;
  onLoadSampleClip: () => void;
}

const VIEW_MODES: Array<{ id: ViewMode; label: string }> = [
  { id: 'swapped', label: 'Swap' },
  { id: 'split', label: 'Split' },
  { id: 'original', label: 'Original' },
  { id: 'mesh', label: 'Mesh' },
];

export const PreviewViewport: React.FC<PreviewViewportProps> = ({
  videoInfo,
  viewMode,
  splitRatio,
  isPlaying,
  isMuted,
  playbackRate,
  currentTime,
  liveFps,
  detectedFacesCount,
  isLoadingSample,
  exportConfig,
  maskBrush,
  maskHasEdits,
  showAlignmentAssistant,
  alignmentMetrics,
  extractedFacesCount,
  isScanningFaces,
  scanProgress,
  autoCaptureEnabled,
  liveTelemetry,
  autoCaptures,
  canvasRef,
  overlayCanvasRef,
  onChangeViewMode,
  onChangeSplitRatio,
  onChangeMaskBrush,
  onToggleAutoCapture,
  onManualCaptureNow,
  onDownloadAutoCapture,
  onSaveAutoCaptureToHistory,
  onClearAutoCaptures,
  onToggleAlignmentAssistant,
  onOpenReplacementPicker,
  onSnapAlign,
  onBrushStroke,
  onResetMask,
  onTogglePlay,
  onStepFrame,
  onToggleMute,
  onChangePlaybackRate,
  onSeek,
  onSetInPoint,
  onSetOutPoint,
  onClearTrimRange,
  onUploadVideoFile,
  onStartLiveCamera,
  onLoadSampleClip,
}) => {
  const stageContainerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const emptyUploadRef = useRef<HTMLInputElement>(null);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [isBrushing, setIsBrushing] = useState(false);
  const [brushCursor, setBrushCursor] = useState<{ x: number; y: number } | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [containerBox, setContainerBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  React.useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) return;
    const update = () => {
      const style = window.getComputedStyle(el);
      const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      setContainerBox({
        w: Math.max(0, el.clientWidth - padX),
        h: Math.max(0, el.clientHeight - padY),
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [videoInfo]);

  const fittedStageSize = React.useMemo(() => {
    if (!videoInfo || containerBox.w <= 0 || containerBox.h <= 0) return null;
    const mediaAspect = Math.max(1, videoInfo.width) / Math.max(1, videoInfo.height);
    const boxAspect = containerBox.w / containerBox.h;
    if (mediaAspect >= boxAspect) {
      const w = Math.floor(containerBox.w);
      const h = Math.max(1, Math.floor(w / mediaAspect));
      return { width: w, height: h };
    }
    const h = Math.floor(containerBox.h);
    const w = Math.max(1, Math.floor(h * mediaAspect));
    return { width: w, height: h };
  }, [videoInfo, containerBox]);

  const updateSplitFromPointer = (clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(0.95, Math.max(0.05, (clientX - rect.left) / Math.max(1, rect.width)));
    onChangeSplitRatio(ratio);
  };

  const paintFromPointer = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const normX = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    const normY = Math.min(1, Math.max(0, (clientY - rect.top) / Math.max(1, rect.height)));
    onBrushStroke(normX, normY, rect.width);
  };

  const duration = videoInfo?.duration || 0;
  const isSeekable = Boolean(
    videoInfo &&
      !videoInfo.isLiveCamera &&
      !videoInfo.isStillImage &&
      Number.isFinite(duration) &&
      duration > 0
  );
  const inPercent = isSeekable ? (exportConfig.inTime / duration) * 100 : 0;
  const outPercent = isSeekable ? (exportConfig.outTime / duration) * 100 : 100;

  return (
    <section className="flex-1 min-w-0 flex flex-col bg-[#07080b] lg:overflow-hidden">
      {/* Precision Stage Toolbar */}
      <div className="min-h-11 px-3 sm:px-3.5 py-1.5 border-b border-white/[0.07] bg-[#0c0e12] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          {/* View Mode Segmented Strip */}
          <div className="flex items-center gap-0.5 p-0.5 bg-[#151820] rounded border border-white/[0.06]">
            {VIEW_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onChangeViewMode(m.id)}
                className={`px-2.5 py-1.5 sm:py-1 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                  viewMode === m.id
                    ? 'bg-[#262b38] text-white'
                    : 'text-[#8b93a2] hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Extracted Faces Picker Button */}
          {videoInfo && !videoInfo.isLiveCamera && (extractedFacesCount > 0 || isScanningFaces) && (
            <button
              type="button"
              disabled={isScanningFaces}
              onClick={onOpenReplacementPicker}
              className="flex items-center gap-1.5 px-2.5 py-1.5 sm:py-1 rounded text-[11px] font-medium border bg-[#151820] border-blue-500/45 text-blue-200 hover:bg-blue-600/20 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              <Users className="w-3 h-3" />
              <span>
                {isScanningFaces
                  ? `Scanning ${scanProgress ? `${scanProgress.scanned}/${scanProgress.total}` : '...'}`
                  : `Faces (${extractedFacesCount})`}
              </span>
            </button>
          )}

          {/* Alignment Assistant Overlay Toggle */}
          <button
            type="button"
            disabled={!videoInfo}
            onClick={onToggleAlignmentAssistant}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 sm:py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
              showAlignmentAssistant
                ? 'bg-sky-500/20 border-sky-400/75 text-sky-200'
                : 'bg-[#151820] border-white/[0.06] text-[#a3abb8] hover:text-white'
            }`}
          >
            <Crosshair className="w-3 h-3" />
            <span>Align Guide</span>
          </button>

          {/* Visual Mask Brush Tool */}
          <button
            type="button"
            disabled={!videoInfo}
            onClick={() =>
              onChangeMaskBrush({ ...maskBrush, active: !maskBrush.active })
            }
            className={`flex items-center gap-1.5 px-2.5 py-1.5 sm:py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
              maskBrush.active
                ? 'bg-blue-600/20 border-blue-500/80 text-blue-200'
                : 'bg-[#151820] border-white/[0.06] text-[#a3abb8] hover:text-white'
            }`}
          >
            <Paintbrush className="w-3 h-3" />
            <span>Mask Brush</span>
          </button>

          {/* Auto-Capture Motion & Expression Toggle */}
          <button
            type="button"
            disabled={!videoInfo || videoInfo.isStillImage}
            onClick={onToggleAutoCapture}
            title="Automatically capture sharp expression and motion frames while keeping face lock"
            className={`flex items-center gap-1.5 px-2.5 py-1.5 sm:py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
              autoCaptureEnabled && videoInfo && !videoInfo.isStillImage
                ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-200'
                : 'bg-[#151820] border-white/[0.06] text-[#a3abb8] hover:text-white'
            }`}
          >
            <Aperture
              className={`w-3 h-3 ${
                autoCaptureEnabled && videoInfo && !videoInfo.isStillImage
                  ? 'text-emerald-400'
                  : ''
              }`}
            />
            <span>Auto-Capture</span>
            {autoCaptures.length > 0 && (
              <span className="font-mono text-[10px] text-emerald-300 tabular-nums">
                {autoCaptures.length}
              </span>
            )}
          </button>

          {maskBrush.active && videoInfo && (
            <div className="flex flex-wrap items-center gap-2 pl-2 border-l border-white/[0.08]">
              <div className="flex items-center gap-0.5 p-0.5 bg-[#151820] rounded border border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => onChangeMaskBrush({ ...maskBrush, mode: 'exclude' })}
                  className={`flex items-center gap-1 px-2 py-1 sm:py-0.5 rounded-sm text-[11px] font-medium transition-colors cursor-pointer ${
                    maskBrush.mode === 'exclude'
                      ? 'bg-red-500/25 text-red-200'
                      : 'text-[#8b93a2] hover:text-white'
                  }`}
                >
                  <Eraser className="w-3 h-3" />
                  <span>Erase Swap</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeMaskBrush({ ...maskBrush, mode: 'restore' })}
                  className={`px-2 py-1 sm:py-0.5 rounded-sm text-[11px] font-medium transition-colors cursor-pointer ${
                    maskBrush.mode === 'restore'
                      ? 'bg-emerald-500/25 text-emerald-200'
                      : 'text-[#8b93a2] hover:text-white'
                  }`}
                >
                  Restore
                </button>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-[#9aa3b2]">
                <span>Size</span>
                <input
                  type="range"
                  aria-label="Brush size"
                  min={8}
                  max={72}
                  value={maskBrush.size}
                  onChange={(e) =>
                    onChangeMaskBrush({ ...maskBrush, size: parseInt(e.target.value, 10) })
                  }
                  className="studio-slider w-16"
                />
                <span className="font-mono text-[#e5e8ee] tabular-nums w-6">{maskBrush.size}</span>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-[#9aa3b2]">
                <span>Soft</span>
                <input
                  type="range"
                  aria-label="Brush softness"
                  min={0}
                  max={100}
                  value={maskBrush.softness}
                  onChange={(e) =>
                    onChangeMaskBrush({ ...maskBrush, softness: parseInt(e.target.value, 10) })
                  }
                  className="studio-slider w-14"
                />
              </div>

              <button
                type="button"
                onClick={() =>
                  onChangeMaskBrush({ ...maskBrush, showOverlay: !maskBrush.showOverlay })
                }
                title="Toggle red mask preview tint"
                className={`flex items-center gap-1 px-2 py-1 sm:py-0.5 rounded text-[11px] border transition-colors cursor-pointer ${
                  maskBrush.showOverlay
                    ? 'bg-white/[0.08] border-white/[0.18] text-white'
                    : 'bg-transparent border-white/[0.06] text-[#8b93a2] hover:text-white'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>Tint</span>
              </button>

              {maskHasEdits && (
                <button
                  type="button"
                  onClick={onResetMask}
                  title="Reset brush mask"
                  className="flex items-center gap-1 px-2 py-1 sm:py-0.5 rounded text-[11px] text-[#9aa3b2] hover:text-white border border-white/[0.06] hover:border-white/[0.16] transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Quiet Tabular Telemetry */}
        <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono text-[#7e8796] tabular-nums whitespace-nowrap">
          {videoInfo ? (
            <>
              {!videoInfo.isStillImage && liveTelemetry && liveTelemetry.matchScore > 0 && (
                <>
                  <span className="text-emerald-300">
                    {liveTelemetry.matchScore}% match
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#c5cbd6]">{liveTelemetry.expressionLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      liveTelemetry.motionLevel === 'Vibration'
                        ? 'text-amber-300'
                        : liveTelemetry.motionLevel === 'Running'
                          ? 'text-sky-300'
                          : 'text-[#8b93a2]'
                    }
                  >
                    {liveTelemetry.motionLevel}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span>
                {videoInfo.width}×{videoInfo.height}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {detectedFacesCount} {detectedFacesCount === 1 ? 'face' : 'faces'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{liveFps} fps</span>
            </>
          ) : (
            <span>Standby</span>
          )}
        </div>
      </div>

      {/* Main Cinema Stage */}
      <div
        ref={stageContainerRef}
        className="flex-1 min-h-[260px] sm:min-h-[340px] lg:min-h-0 relative flex items-center justify-center p-2.5 sm:p-4 overflow-hidden select-none"
      >
        {!videoInfo ? (
          <div className="relative w-full max-w-4xl min-h-[280px] sm:min-h-0 sm:aspect-video rounded-md overflow-hidden border border-white/[0.08] bg-[#101218]">
            {!heroImgFailed ? (
              <img
                src={SAMPLE_TARGET_STILL_URL}
                alt="Studio presenter preview"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="absolute inset-0 w-full h-full object-cover"
              />
            ) : (
              <div className="absolute inset-0 w-full h-full bg-gradient-to-br from-[#141720] to-[#0a0b0e]" />
            )}

            <div className="relative sm:absolute sm:inset-0 bg-gradient-to-t from-black/95 via-black/65 to-black/30 flex flex-col justify-end p-4 sm:p-8 min-h-[280px] sm:min-h-0">
              <div className="max-w-lg">
                <h1
                  className="font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight"
                  style={{ textWrap: 'balance' }}
                >
                  Precision Video Face Compositing
                </h1>
                <p className="text-xs sm:text-sm text-[#c4cad6] mt-2 leading-relaxed">
                  Local WebGL2 face swapping with multi-face mapping, visual brush masking, live
                  alignment guides, and temporal anti-flicker smoothing.
                </p>

                <input
                  ref={emptyUploadRef}
                  type="file"
                  accept="video/*,image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onUploadVideoFile(file);
                    e.target.value = '';
                  }}
                />

                <div className="flex flex-wrap items-center gap-2.5 mt-5">
                  <button
                    type="button"
                    onClick={() => emptyUploadRef.current?.click()}
                    className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#0b0d11] bg-[#f2f4f8] hover:bg-white rounded transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Open Video or Photo</span>
                  </button>

                  <button
                    type="button"
                    onClick={onLoadSampleClip}
                    disabled={isLoadingSample}
                    className="flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-black/55 hover:bg-black/75 border border-white/[0.18] rounded transition-colors cursor-pointer whitespace-nowrap disabled:opacity-55"
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>{isLoadingSample ? 'Preparing Clip...' : 'Try Sample Clip'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={onStartLiveCamera}
                    className="flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#d5dbe6] bg-black/45 hover:bg-black/70 border border-white/[0.14] rounded transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Live Camera</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div
            ref={stageRef}
            onPointerDown={(e) => {
              if (maskBrush.active) {
                e.currentTarget.setPointerCapture(e.pointerId);
                setIsBrushing(true);
                paintFromPointer(e.clientX, e.clientY);
              }
            }}
            onPointerMove={(e) => {
              const el = stageRef.current;
              if (el && maskBrush.active) {
                const rect = el.getBoundingClientRect();
                setBrushCursor({ x: e.clientX - rect.left, y: e.clientY - rect.top });
              }
              if (isBrushing && maskBrush.active) {
                paintFromPointer(e.clientX, e.clientY);
              } else if (draggingSplit) {
                updateSplitFromPointer(e.clientX);
              }
            }}
            onPointerUp={() => {
              setIsBrushing(false);
              setDraggingSplit(false);
            }}
            onPointerLeave={() => {
              setIsBrushing(false);
              setDraggingSplit(false);
              setBrushCursor(null);
            }}
            className={`relative flex items-center justify-center rounded overflow-hidden border border-white/[0.08] bg-black ${
              maskBrush.active ? 'cursor-none touch-none' : viewMode === 'split' ? 'touch-none' : ''
            }`}
            style={
              fittedStageSize
                ? {
                    width: `${fittedStageSize.width}px`,
                    height: `${fittedStageSize.height}px`,
                  }
                : {
                    aspectRatio: `${videoInfo.width} / ${videoInfo.height}`,
                    maxWidth: '100%',
                    maxHeight: '100%',
                  }
            }
          >
            <canvas ref={canvasRef} className="w-full h-full block" />
            <canvas
              ref={overlayCanvasRef}
              className={`absolute inset-0 w-full h-full pointer-events-none ${
                viewMode === 'mesh' || showAlignmentAssistant ? 'opacity-100' : 'opacity-0'
              }`}
            />

            {/* Alignment Assistant Live Coordinate HUD */}
            {showAlignmentAssistant && alignmentMetrics && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute bottom-3 left-3 z-20 bg-[#0b0d12]/88 backdrop-blur-sm border border-white/[0.12] rounded px-3 py-2.5 text-[11px] min-w-[228px]"
              >
                <div className="flex items-center justify-between gap-4 pb-1.5 border-b border-white/[0.08]">
                  <span className="font-medium text-white">
                    Alignment · Face #{alignmentMetrics.slotIndex + 1}
                  </span>
                  <button
                    type="button"
                    onClick={onSnapAlign}
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/50 text-sky-200 text-[10px] font-medium transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-2.5 h-2.5" />
                    <span>Snap Align</span>
                  </button>
                </div>

                <div className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[10px] tabular-nums">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8b93a2]">ΔX</span>
                    <span className="text-sky-300">
                      {alignmentMetrics.deltaXPx >= 0 ? '+' : ''}
                      {alignmentMetrics.deltaXPx.toFixed(1)} px
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8b93a2]">ΔY</span>
                    <span className="text-sky-300">
                      {alignmentMetrics.deltaYPx >= 0 ? '+' : ''}
                      {alignmentMetrics.deltaYPx.toFixed(1)} px
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8b93a2]">Eye Ratio</span>
                    <span className="text-amber-300">
                      {alignmentMetrics.eyeRatio.toFixed(2)}×
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8b93a2]">Roll</span>
                    <span className="text-[#e5e8ee]">
                      {alignmentMetrics.rollDeg >= 0 ? '+' : ''}
                      {alignmentMetrics.rollDeg.toFixed(1)}°
                    </span>
                  </div>
                </div>

                <div className="mt-1.5 pt-1.5 border-t border-white/[0.06] flex items-center gap-3 text-[10px] text-[#8b93a2]">
                  <span className="text-sky-300">Cyan: Target</span>
                  <span className="text-amber-300">Amber: Source</span>
                </div>
              </div>
            )}

            {/* Floating Live Brush Cursor */}
            {maskBrush.active && brushCursor && (
              <div
                className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border ${
                  maskBrush.mode === 'exclude'
                    ? 'border-red-400 bg-red-500/15'
                    : 'border-emerald-300 bg-emerald-400/15'
                }`}
                style={{
                  left: `${brushCursor.x}px`,
                  top: `${brushCursor.y}px`,
                  width: `${maskBrush.size * 2}px`,
                  height: `${maskBrush.size * 2}px`,
                }}
              />
            )}

            {/* Interactive Split Wipe Divider */}
            {viewMode === 'split' && !maskBrush.active && (
              <>
                <div className="absolute top-3 left-3 px-2 py-0.5 text-[10px] font-mono text-white/90 bg-black/65 rounded pointer-events-none">
                  Original
                </div>
                <div className="absolute top-3 right-3 px-2 py-0.5 text-[10px] font-mono text-white/90 bg-black/65 rounded pointer-events-none">
                  Swapped
                </div>
                <div
                  role="slider"
                  aria-label="Split comparison divider"
                  aria-valuemin={5}
                  aria-valuemax={95}
                  aria-valuenow={Math.round(splitRatio * 100)}
                  tabIndex={0}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDraggingSplit(true);
                    updateSplitFromPointer(e.clientX);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft') onChangeSplitRatio(Math.max(0.05, splitRatio - 0.03));
                    if (e.key === 'ArrowRight') onChangeSplitRatio(Math.min(0.95, splitRatio + 0.03));
                  }}
                  style={{ left: `${splitRatio * 100}%` }}
                  className="absolute inset-y-0 -translate-x-1/2 w-5 cursor-ew-resize flex items-center justify-center"
                >
                  <div className="w-px h-full bg-white/85" />
                  <div className="absolute w-6 h-6 rounded-full bg-[#0e1015] border border-white/80 flex items-center justify-center text-[10px] font-mono text-white">
                    ↔
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Motion & Expression Auto-Capture Strip */}
      {((videoInfo && !videoInfo.isStillImage && autoCaptureEnabled) || autoCaptures.length > 0) && (
        <div className="border-t border-white/[0.07] bg-[#0a0c10] px-3 sm:px-4 py-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums min-w-0">
              <Activity
                className={`w-3.5 h-3.5 shrink-0 ${
                  autoCaptureEnabled ? 'text-emerald-400' : 'text-[#6d7583]'
                }`}
              />
              {liveTelemetry && liveTelemetry.matchScore > 0 ? (
                <span className="truncate text-[#a3abb8]">
                  <span className="text-emerald-300">Match {liveTelemetry.matchScore}%</span>
                  <span className="mx-1.5 text-[#4f5664]">·</span>
                  <span className="text-[#e5e8ee]">{liveTelemetry.expressionLabel}</span>
                  <span className="mx-1.5 text-[#4f5664]">·</span>
                  <span
                    className={
                      liveTelemetry.motionLevel === 'Vibration'
                        ? 'text-amber-300'
                        : liveTelemetry.motionLevel === 'Running'
                          ? 'text-sky-300'
                          : 'text-[#8b93a2]'
                    }
                  >
                    {liveTelemetry.motionLevel}
                  </span>
                </span>
              ) : (
                <span className="truncate text-[#7e8796]">
                  {autoCaptureEnabled
                    ? 'Auto-Capture active — snapping expression & motion transitions'
                    : `Auto-Capture paused · ${autoCaptures.length} captured`}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {videoInfo && !videoInfo.isStillImage && (
                <button
                  type="button"
                  onClick={onManualCaptureNow}
                  disabled={detectedFacesCount === 0}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-[#151820] hover:bg-[#1e222d] border border-white/[0.08] text-[11px] font-medium text-[#d5dbe6] hover:text-white transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <Aperture className="w-3 h-3 text-emerald-300" />
                  <span>Snap</span>
                </button>
              )}
              {autoCaptures.length > 0 && (
                <button
                  type="button"
                  onClick={onClearAutoCaptures}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-[#151820] hover:bg-[#1e222d] border border-white/[0.08] text-[11px] font-medium text-[#9aa3b2] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          </div>

          {autoCaptures.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto studio-scroll pt-2 pb-0.5">
              {autoCaptures.map((item) => (
                <div
                  key={item.id}
                  title={item.triggerReason}
                  className="w-36 sm:w-40 shrink-0 rounded border border-white/[0.08] bg-[#12151c] overflow-hidden relative group"
                >
                  <img
                    src={item.imageUrl}
                    alt={`${item.expressionLabel} at ${item.matchScore}% match`}
                    className="w-full h-16 object-cover block bg-black"
                  />

                  <div className="absolute top-1 right-1 flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onDownloadAutoCapture(item)}
                      title="Download captured frame PNG"
                      aria-label="Download captured frame PNG"
                      className="p-1 rounded bg-black/75 hover:bg-black text-[#e5e8ee] hover:text-white border border-white/[0.14] transition-colors cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSaveAutoCaptureToHistory(item)}
                      title={item.savedToHistory ? 'Saved to Render History' : 'Save to Render History'}
                      aria-label={item.savedToHistory ? 'Saved to Render History' : 'Save to Render History'}
                      className={`p-1 rounded bg-black/75 hover:bg-black border transition-colors cursor-pointer ${
                        item.savedToHistory
                          ? 'border-emerald-400/60 text-emerald-300'
                          : 'border-white/[0.14] text-[#e5e8ee] hover:text-white'
                      }`}
                    >
                      {item.savedToHistory ? (
                        <BookmarkCheck className="w-3 h-3" />
                      ) : (
                        <BookmarkPlus className="w-3 h-3" />
                      )}
                    </button>
                  </div>

                  <div className="px-1.5 py-1 flex items-center justify-between gap-1 text-[10px] font-mono tabular-nums border-t border-white/[0.06]">
                    <span className="truncate">
                      <span className="text-emerald-300">{item.matchScore}%</span>
                      <span className="text-[#6d7583] mx-1">·</span>
                      <span className="text-[#d5dbe6]">{item.expressionLabel}</span>
                    </span>
                    <span
                      className={`shrink-0 ${
                        item.motionLevel === 'Vibration'
                          ? 'text-amber-300'
                          : item.motionLevel === 'Running'
                            ? 'text-sky-300'
                            : 'text-[#7e8796]'
                      }`}
                    >
                      {item.motionLevel}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Slim Cinema Transport & Unlimited Timeline */}
      <div className="border-t border-white/[0.07] bg-[#0c0e12] px-4 py-2.5 shrink-0">
        {isSeekable ? (
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <span className="font-mono text-[11px] text-white tabular-nums w-20 shrink-0">
                {formatTimecode(currentTime)}
              </span>

              <div className="relative flex-1 flex items-center">
                {exportConfig.useTrimRange && (
                  <div
                    className="absolute h-1 bg-blue-500/45 rounded pointer-events-none"
                    style={{
                      left: `${inPercent}%`,
                      width: `${Math.max(0.5, outPercent - inPercent)}%`,
                    }}
                  />
                )}
                <input
                  type="range"
                  aria-label="Video timeline scrubber"
                  min={0}
                  max={duration}
                  step={0.01}
                  value={Math.min(duration, currentTime)}
                  onChange={(e) => onSeek(parseFloat(e.target.value))}
                  className="studio-slider w-full relative z-10"
                />
              </div>

              <span className="font-mono text-[11px] text-[#7e8796] tabular-nums w-20 text-right shrink-0">
                {formatTimecode(duration)}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onTogglePlay}
                  aria-label={isPlaying ? 'Pause video' : 'Play video'}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#f2f4f8] hover:bg-white text-[11px] font-semibold text-[#0b0d11] transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  <span>{isPlaying ? 'Pause' : 'Play'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onStepFrame(-1)}
                  title="Step back 1 frame"
                  aria-label="Step back 1 frame"
                  className="p-1.5 rounded bg-[#151820] hover:bg-[#1e222d] border border-white/[0.06] text-[#c7cdd9] hover:text-white transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => onStepFrame(1)}
                  title="Step forward 1 frame"
                  aria-label="Step forward 1 frame"
                  className="p-1.5 rounded bg-[#151820] hover:bg-[#1e222d] border border-white/[0.06] text-[#c7cdd9] hover:text-white transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                  className="p-1.5 rounded bg-[#151820] hover:bg-[#1e222d] border border-white/[0.06] text-[#c7cdd9] hover:text-white transition-colors cursor-pointer"
                >
                  {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>

                <div className="flex items-center gap-0.5 ml-1 p-0.5 bg-[#151820] rounded border border-white/[0.06]">
                  {[0.5, 1, 1.5, 2].map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => onChangePlaybackRate(rate)}
                      className={`px-1.5 py-0.5 text-[10px] font-mono rounded-sm transition-colors cursor-pointer tabular-nums ${
                        playbackRate === rate
                          ? 'bg-[#262b38] text-white'
                          : 'text-[#7e8796] hover:text-white'
                      }`}
                    >
                      {rate}×
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={onSetInPoint}
                  className="px-2 py-1 rounded bg-[#151820] hover:bg-[#1e222d] border border-white/[0.06] text-[#a3abb8] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  In
                </button>
                <button
                  type="button"
                  onClick={onSetOutPoint}
                  className="px-2 py-1 rounded bg-[#151820] hover:bg-[#1e222d] border border-white/[0.06] text-[#a3abb8] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  Out
                </button>
                {exportConfig.useTrimRange ? (
                  <>
                    <span className="font-mono text-[10px] text-blue-400 tabular-nums whitespace-nowrap">
                      {formatTimecode(exportConfig.inTime)} – {formatTimecode(exportConfig.outTime)}
                    </span>
                    <button
                      type="button"
                      onClick={onClearTrimRange}
                      className="text-[10px] text-[#7e8796] hover:text-white underline cursor-pointer whitespace-nowrap"
                    >
                      Full
                    </button>
                  </>
                ) : (
                  <span className="text-[11px] text-[#6d7583] whitespace-nowrap">Full Scope</span>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between text-[11px] text-[#7e8796]">
            <span>
              {videoInfo?.isLiveCamera
                ? 'Live camera active — toggle Align Guide or Mask Brush above'
                : videoInfo?.isStillImage
                  ? 'Target photo active — live expression, lighting & alignment ready'
                  : 'Load a video of any duration, target photo, live camera, or sample clip'}
            </span>
            <span className="font-mono tabular-nums">
              {videoInfo?.isLiveCamera
                ? 'LIVE'
                : videoInfo?.isStillImage
                  ? 'PHOTO'
                  : '00:00:00.00'}
            </span>
          </div>
        )}
      </div>
    </section>
  );
};
