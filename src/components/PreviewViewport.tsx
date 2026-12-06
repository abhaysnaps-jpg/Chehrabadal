import React, { useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Film,
  Pause,
  Play,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { SAMPLE_TARGET_STILL_URL } from '../engine/faceConstants';
import { formatTimecode } from '../engine/timeFormat';
import type { ExportConfig, VideoSourceInfo, ViewMode } from '../types/studio';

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
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  overlayCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  onChangeViewMode: (mode: ViewMode) => void;
  onChangeSplitRatio: (ratio: number) => void;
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
  { id: 'swapped', label: 'Swapped' },
  { id: 'split', label: 'Split Wipe' },
  { id: 'original', label: 'Original' },
  { id: 'mesh', label: 'Mesh Overlay' },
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
  canvasRef,
  overlayCanvasRef,
  onChangeViewMode,
  onChangeSplitRatio,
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
  const stageRef = useRef<HTMLDivElement>(null);
  const emptyUploadRef = useRef<HTMLInputElement>(null);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const updateSplitFromPointer = (clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(0.95, Math.max(0.05, (clientX - rect.left) / Math.max(1, rect.width)));
    onChangeSplitRatio(ratio);
  };

  const duration = videoInfo?.duration || 0;
  const isSeekable = Boolean(videoInfo && !videoInfo.isLiveCamera && Number.isFinite(duration) && duration > 0);
  const inPercent = isSeekable ? (exportConfig.inTime / duration) * 100 : 0;
  const outPercent = isSeekable ? (exportConfig.outTime / duration) * 100 : 100;

  return (
    <section className="flex-1 min-w-0 flex flex-col bg-[#090b0f] overflow-hidden">
      {/* Top Viewport Toolbar */}
      <div className="h-12 px-4 border-b border-white/[0.08] bg-[#0e1117] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-1 p-1 bg-[#161b24] rounded-md border border-white/[0.06]">
          {VIEW_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onChangeViewMode(m.id)}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === m.id
                  ? 'bg-blue-600 text-white'
                  : 'text-[#9aa3b2] hover:text-white'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="hidden sm:flex items-center gap-2 text-xs font-mono text-[#8b95a5] tabular-nums whitespace-nowrap">
          {videoInfo ? (
            <>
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
            <span>Ready for local video</span>
          )}
        </div>
      </div>

      {/* Main Canvas Stage */}
      <div className="flex-1 relative flex items-center justify-center p-4 overflow-hidden select-none">
        {!videoInfo ? (
          <div className="relative w-full max-w-4xl aspect-video rounded-lg overflow-hidden border border-white/[0.1] bg-[#12161f]">
            {!heroImgFailed ? (
              <img
                src={SAMPLE_TARGET_STILL_URL}
                alt="Studio presenter preview scene"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-[#161c28] to-[#0d1017]" />
            )}

            {/* Measured contrast scrim */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/55 to-black/25 flex flex-col justify-end p-6 sm:p-8">
              <div className="max-w-xl">
                <h1
                  className="font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight"
                  style={{ textWrap: 'balance' }}
                >
                  Unlimited Video Face Swapping on Local Hardware
                </h1>
                <p className="text-sm text-[#cbd2df] mt-2 leading-relaxed">
                  Swap faces in clips of any duration—from 5 seconds to multi-hour recordings—with
                  parallel frame decoding, cached landmark tracking, and temporal anti-flicker
                  smoothing.
                </p>

                <input
                  ref={emptyUploadRef}
                  type="file"
                  accept="video/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onUploadVideoFile(file);
                    e.target.value = '';
                  }}
                />

                <div className="flex flex-wrap items-center gap-3 mt-5">
                  <button
                    type="button"
                    onClick={() => emptyUploadRef.current?.click()}
                    className="flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Video (Any Length)</span>
                  </button>

                  <button
                    type="button"
                    onClick={onLoadSampleClip}
                    disabled={isLoadingSample}
                    className="flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-white/[0.12] hover:bg-white/[0.2] border border-white/[0.18] rounded-md transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>{isLoadingSample ? 'Preparing Sample...' : 'Try Sample Studio Clip'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={onStartLiveCamera}
                    className="flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#e2e7f0] bg-black/50 hover:bg-black/70 border border-white/[0.16] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Start Live Camera</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div
            ref={stageRef}
            onPointerMove={(e) => {
              if (draggingSplit) updateSplitFromPointer(e.clientX);
            }}
            onPointerUp={() => setDraggingSplit(false)}
            onPointerLeave={() => setDraggingSplit(false)}
            className="relative max-w-full max-h-full flex items-center justify-center rounded-md overflow-hidden border border-white/[0.08] bg-black"
            style={{
              aspectRatio: `${videoInfo.width} / ${videoInfo.height}`,
              width: videoInfo.width >= videoInfo.height ? '100%' : 'auto',
              height: videoInfo.height > videoInfo.width ? '100%' : 'auto',
              maxHeight: '100%',
            }}
          >
            <canvas
              ref={canvasRef}
              className="w-full h-full block object-contain"
            />
            <canvas
              ref={overlayCanvasRef}
              className={`absolute inset-0 w-full h-full pointer-events-none ${
                viewMode === 'mesh' ? 'opacity-100' : 'opacity-0'
              }`}
            />

            {viewMode === 'split' && (
              <>
                <div
                  className="absolute top-3 left-3 px-2 py-1 text-[11px] font-mono text-white bg-black/65 rounded pointer-events-none"
                >
                  Original
                </div>
                <div
                  className="absolute top-3 right-3 px-2 py-1 text-[11px] font-mono text-white bg-black/65 rounded pointer-events-none"
                >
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
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDraggingSplit(true);
                    updateSplitFromPointer(e.clientX);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft') onChangeSplitRatio(Math.max(0.05, splitRatio - 0.03));
                    if (e.key === 'ArrowRight') onChangeSplitRatio(Math.min(0.95, splitRatio + 0.03));
                  }}
                  style={{ left: `${splitRatio * 100}%` }}
                  className="absolute inset-y-0 -translate-x-1/2 w-5 cursor-ew-resize flex items-center justify-center group"
                >
                  <div className="w-0.5 h-full bg-white/90" />
                  <div className="absolute w-7 h-7 rounded-full bg-[#11151d] border border-white/80 flex items-center justify-center text-[10px] font-mono text-white">
                    ↔
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Bottom Transport & Unlimited Timeline Bar */}
      <div className="border-t border-white/[0.08] bg-[#0e1117] px-4 py-3 shrink-0">
        {isSeekable ? (
          <div className="space-y-2.5">
            {/* Scrubber Row */}
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs text-white tabular-nums w-24 shrink-0">
                {formatTimecode(currentTime)}
              </span>

              <div className="relative flex-1 flex items-center">
                {exportConfig.useTrimRange && (
                  <div
                    className="absolute h-1.5 bg-blue-500/35 rounded pointer-events-none"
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

              <span className="font-mono text-xs text-[#8b95a5] tabular-nums w-24 text-right shrink-0">
                {formatTimecode(duration)}
              </span>
            </div>

            {/* Transport Controls Row */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onTogglePlay}
                  aria-label={isPlaying ? 'Pause video' : 'Play video'}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{isPlaying ? 'Pause' : 'Play'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onStepFrame(-1)}
                  title="Step back 1 frame"
                  aria-label="Step back 1 frame"
                  className="p-1.5 rounded bg-[#161b24] hover:bg-[#1e2430] border border-white/[0.08] text-[#c7cdd9] hover:text-white transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => onStepFrame(1)}
                  title="Step forward 1 frame"
                  aria-label="Step forward 1 frame"
                  className="p-1.5 rounded bg-[#161b24] hover:bg-[#1e2430] border border-white/[0.08] text-[#c7cdd9] hover:text-white transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                  className="p-1.5 rounded bg-[#161b24] hover:bg-[#1e2430] border border-white/[0.08] text-[#c7cdd9] hover:text-white transition-colors cursor-pointer"
                >
                  {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>

                <div className="flex items-center gap-0.5 ml-1 p-0.5 bg-[#161b24] rounded border border-white/[0.06]">
                  {[0.5, 1, 1.5, 2].map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => onChangePlaybackRate(rate)}
                      className={`px-2 py-1 text-[11px] font-mono rounded transition-colors cursor-pointer tabular-nums ${
                        playbackRate === rate
                          ? 'bg-white/[0.14] text-white'
                          : 'text-[#8b95a5] hover:text-white'
                      }`}
                    >
                      {rate}×
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional In / Out Range Trim for Multi-Hour Videos */}
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={onSetInPoint}
                  className="px-2.5 py-1 rounded bg-[#161b24] hover:bg-[#1e2430] border border-white/[0.08] text-[#c7cdd9] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  Set In
                </button>
                <button
                  type="button"
                  onClick={onSetOutPoint}
                  className="px-2.5 py-1 rounded bg-[#161b24] hover:bg-[#1e2430] border border-white/[0.08] text-[#c7cdd9] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  Set Out
                </button>
                {exportConfig.useTrimRange ? (
                  <>
                    <span className="font-mono text-[11px] text-blue-400 tabular-nums whitespace-nowrap">
                      {formatTimecode(exportConfig.inTime)} – {formatTimecode(exportConfig.outTime)}
                    </span>
                    <button
                      type="button"
                      onClick={onClearTrimRange}
                      className="text-[11px] text-[#8b95a5] hover:text-white underline cursor-pointer whitespace-nowrap"
                    >
                      Full Video
                    </button>
                  </>
                ) : (
                  <span className="text-[11px] text-[#8b95a5] whitespace-nowrap">
                    Full Video Scope
                  </span>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between text-xs text-[#8b95a5]">
            <span>
              {videoInfo?.isLiveCamera
                ? 'Live camera stream active — real-time WebGL2 face swap'
                : 'Load a video file of any duration, live camera, or sample clip to begin'}
            </span>
            <span className="font-mono tabular-nums">
              {videoInfo?.isLiveCamera ? 'LIVE' : '00:00:00.00'}
            </span>
          </div>
        )}
      </div>
    </section>
  );
};
