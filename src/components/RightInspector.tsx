import React from 'react';
import { Download, Pause, Play, RotateCcw, Square, Trash2 } from 'lucide-react';
import { formatDurationCompact, formatTimecode } from '../engine/timeFormat';
import type {
  CacheStats,
  ExportConfig,
  ExportProgressState,
  SwapSettings,
  TemporalFilterMode,
  VideoSourceInfo,
} from '../types/studio';

export type InspectorTab = 'blend' | 'temporal' | 'engine' | 'export';

interface RightInspectorProps {
  activeTab: InspectorTab;
  onChangeTab: (tab: InspectorTab) => void;
  settings: SwapSettings;
  onChangeSettings: (next: SwapSettings) => void;
  onResetBlend: () => void;
  onResetTemporal: () => void;
  cacheStats: CacheStats;
  onClearCaches: () => void;
  videoInfo: VideoSourceInfo | null;
  hasSourceFace: boolean;
  exportConfig: ExportConfig;
  onChangeExportConfig: (next: ExportConfig) => void;
  exportProgress: ExportProgressState;
  onStartExport: () => void;
  onPauseExport: () => void;
  onResumeExport: () => void;
  onStopAndSaveExport: () => void;
  onCancelExport: () => void;
  onResetExportState: () => void;
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
  onChange: (val: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  disabled = false,
  onChange,
}) => (
  <div className={`space-y-1.5 ${disabled ? 'opacity-45 pointer-events-none' : ''}`}>
    <div className="flex items-center justify-between text-xs">
      <span className="text-[#c7cdd9]">{label}</span>
      <span className="font-mono text-[#e6eaf2] tabular-nums">
        {value > 0 && min < 0 ? `+${value}` : value}
        {unit}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="studio-slider w-full"
    />
  </div>
);

interface ToggleRowProps {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({ label, description, checked, onChange }) => (
  <div className="flex items-start justify-between gap-3">
    <div className="min-w-0">
      <div className="text-xs font-medium text-[#e6eaf2]">{label}</div>
      {description && <p className="text-[11px] text-[#8b95a5] mt-0.5 leading-snug">{description}</p>}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`w-9 h-5 rounded-full transition-colors p-0.5 shrink-0 cursor-pointer ${
        checked ? 'bg-blue-600' : 'bg-[#252b36]'
      }`}
    >
      <span
        className={`block w-4 h-4 rounded-full bg-white transition-transform duration-150 ${
          checked ? 'translate-x-4' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);

export const RightInspector: React.FC<RightInspectorProps> = ({
  activeTab,
  onChangeTab,
  settings,
  onChangeSettings,
  onResetBlend,
  onResetTemporal,
  cacheStats,
  onClearCaches,
  videoInfo,
  hasSourceFace,
  exportConfig,
  onChangeExportConfig,
  exportProgress,
  onStartExport,
  onPauseExport,
  onResumeExport,
  onStopAndSaveExport,
  onCancelExport,
  onResetExportState,
}) => {
  const isSeekableVideo = Boolean(
    videoInfo && !videoInfo.isLiveCamera && Number.isFinite(videoInfo.duration) && videoInfo.duration > 0
  );
  const canStartExport = isSeekableVideo && hasSourceFace;

  const totalSpan = Math.max(0.01, exportProgress.endTime - exportProgress.startTime);
  const doneSpan = Math.max(0, exportProgress.currentTime - exportProgress.startTime);
  const pct =
    exportProgress.status === 'completed'
      ? 100
      : Math.min(100, Math.round((doneSpan / totalSpan) * 100));

  const tabs: Array<{ id: InspectorTab; label: string }> = [
    { id: 'blend', label: 'Blend' },
    { id: 'temporal', label: 'Temporal' },
    { id: 'engine', label: 'Engine' },
    { id: 'export', label: 'Export' },
  ];

  return (
    <aside className="w-full lg:w-[316px] shrink-0 bg-[#10141c] border-t lg:border-t-0 lg:border-l border-white/[0.08] flex flex-col overflow-hidden">
      {/* Segmented Inspector Navigation */}
      <div className="p-3 border-b border-white/[0.08] shrink-0">
        <div className="grid grid-cols-4 gap-1 p-1 bg-[#161b24] rounded-md border border-white/[0.06]">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onChangeTab(t.id)}
              className={`py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === t.id
                  ? 'bg-blue-600 text-white'
                  : 'text-[#9aa3b2] hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto studio-scroll p-4 space-y-5">
        {activeTab === 'blend' && (
          <>
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-white">Face Blend & Color</h3>
              <button
                type="button"
                onClick={onResetBlend}
                className="flex items-center gap-1 text-[11px] text-[#8b95a5] hover:text-white transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>

            <div className="space-y-4">
              <SliderRow
                label="Swap Opacity"
                value={settings.opacity}
                min={0}
                max={100}
                unit="%"
                onChange={(v) => onChangeSettings({ ...settings, opacity: v })}
              />
              <SliderRow
                label="Edge Feather"
                value={settings.feather}
                min={0}
                max={100}
                unit="%"
                onChange={(v) => onChangeSettings({ ...settings, feather: v })}
              />
              <SliderRow
                label="Skin Color Match"
                value={settings.colorMatch}
                min={0}
                max={100}
                unit="%"
                onChange={(v) => onChangeSettings({ ...settings, colorMatch: v })}
              />
              <SliderRow
                label="Brightness Trim"
                value={settings.brightness}
                min={-30}
                max={30}
                onChange={(v) => onChangeSettings({ ...settings, brightness: v })}
              />
              <SliderRow
                label="Warmth / Tint"
                value={settings.warmth}
                min={-30}
                max={30}
                onChange={(v) => onChangeSettings({ ...settings, warmth: v })}
              />
              <SliderRow
                label="Jawline Fit"
                value={settings.jawScale}
                min={90}
                max={110}
                unit="%"
                onChange={(v) => onChangeSettings({ ...settings, jawScale: v })}
              />
            </div>

            <div className="pt-4 border-t border-white/[0.08]">
              <ToggleRow
                label="Preserve Inner Mouth"
                description="Reveals target speaker teeth and mouth interior during wide speech"
                checked={settings.preserveInnerMouth}
                onChange={(checked) =>
                  onChangeSettings({ ...settings, preserveInnerMouth: checked })
                }
              />
            </div>
          </>
        )}

        {activeTab === 'temporal' && (
          <>
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-white">
                Temporal Post-Processing
              </h3>
              <button
                type="button"
                onClick={onResetTemporal}
                className="flex items-center gap-1 text-[11px] text-[#8b95a5] hover:text-white transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>

            <p className="text-xs text-[#8b95a5] leading-relaxed">
              Stabilizes landmarks and skin exposure across consecutive frames to prevent facial
              shimmer and flickering.
            </p>

            <ToggleRow
              label="Enable Temporal Smoothing"
              description="Runs multi-frame landmark and color filtering on playback and export"
              checked={settings.postProcess.enabled}
              onChange={(checked) =>
                onChangeSettings({
                  ...settings,
                  postProcess: { ...settings.postProcess, enabled: checked },
                })
              }
            />

            <div className="space-y-1.5">
              <div className="text-xs text-[#c7cdd9]">Temporal Filter Mode</div>
              <div className="grid grid-cols-3 gap-1 p-1 bg-[#161b24] rounded-md border border-white/[0.06]">
                {(
                  [
                    { id: 'one-euro', label: 'One-Euro' },
                    { id: 'bidirectional', label: 'Bidirectional' },
                    { id: 'off', label: 'Off' },
                  ] as Array<{ id: TemporalFilterMode; label: string }>
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    disabled={!settings.postProcess.enabled}
                    onClick={() =>
                      onChangeSettings({
                        ...settings,
                        postProcess: { ...settings.postProcess, filterMode: mode.id },
                      })
                    }
                    className={`py-1.5 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45 ${
                      settings.postProcess.filterMode === mode.id
                        ? 'bg-blue-600 text-white'
                        : 'text-[#9aa3b2] hover:text-white'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-4 pt-2 border-t border-white/[0.08]">
              <SliderRow
                label="Jitter Suppression"
                value={settings.postProcess.jitterSuppression}
                min={0}
                max={100}
                unit="%"
                disabled={!settings.postProcess.enabled || settings.postProcess.filterMode === 'off'}
                onChange={(v) =>
                  onChangeSettings({
                    ...settings,
                    temporalSmoothing: v,
                    postProcess: { ...settings.postProcess, jitterSuppression: v },
                  })
                }
              />

              <SliderRow
                label="Motion Responsiveness"
                value={settings.postProcess.motionResponsiveness}
                min={0}
                max={100}
                unit="%"
                disabled={
                  !settings.postProcess.enabled || settings.postProcess.filterMode !== 'one-euro'
                }
                onChange={(v) =>
                  onChangeSettings({
                    ...settings,
                    postProcess: { ...settings.postProcess, motionResponsiveness: v },
                  })
                }
              />

              <SliderRow
                label="Color Exposure Stabilization"
                value={settings.postProcess.colorStabilization}
                min={0}
                max={100}
                unit="%"
                disabled={!settings.postProcess.enabled}
                onChange={(v) =>
                  onChangeSettings({
                    ...settings,
                    postProcess: { ...settings.postProcess, colorStabilization: v },
                  })
                }
              />

              <SliderRow
                label="Drop-Frame Hold"
                value={settings.postProcess.dropFrameHold}
                min={0}
                max={5}
                unit=" f"
                disabled={!settings.postProcess.enabled}
                onChange={(v) =>
                  onChangeSettings({
                    ...settings,
                    postProcess: { ...settings.postProcess, dropFrameHold: v },
                  })
                }
              />
            </div>

            <div className="pt-4 border-t border-white/[0.08]">
              <ToggleRow
                label="Outlier Spike Rejection"
                description="Clamps abrupt single-frame landmark jumps caused by motion blur"
                checked={settings.postProcess.outlierRejection}
                onChange={(checked) =>
                  onChangeSettings({
                    ...settings,
                    postProcess: { ...settings.postProcess, outlierRejection: checked },
                  })
                }
              />
            </div>
          </>
        )}

        {activeTab === 'engine' && (
          <>
            <h3 className="font-display text-sm font-semibold text-white">
              Parallel Processing & Cache
            </h3>
            <p className="text-xs text-[#8b95a5] leading-relaxed">
              Processes long videos in parallel lookahead batches while caching face models in
              IndexedDB and landmark meshes in memory.
            </p>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#c7cdd9]">Parallel Decode Workers</span>
                  <span className="font-mono text-[#e6eaf2] tabular-nums">
                    {settings.architecture.parallelWorkers}× concurrent
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1 p-1 bg-[#161b24] rounded-md border border-white/[0.06]">
                  {[1, 2, 3, 4].map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() =>
                        onChangeSettings({
                          ...settings,
                          architecture: { ...settings.architecture, parallelWorkers: count },
                        })
                      }
                      className={`py-1.5 text-xs font-mono rounded transition-colors cursor-pointer tabular-nums ${
                        settings.architecture.parallelWorkers === count
                          ? 'bg-blue-600 text-white'
                          : 'text-[#9aa3b2] hover:text-white'
                      }`}
                    >
                      {count}×
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#c7cdd9]">Lookahead Batch Size</span>
                  <span className="font-mono text-[#e6eaf2] tabular-nums">
                    {settings.architecture.batchSize} frames
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1 p-1 bg-[#161b24] rounded-md border border-white/[0.06]">
                  {[4, 8, 12, 16].map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() =>
                        onChangeSettings({
                          ...settings,
                          architecture: { ...settings.architecture, batchSize: sz },
                        })
                      }
                      className={`py-1.5 text-xs font-mono rounded transition-colors cursor-pointer tabular-nums ${
                        settings.architecture.batchSize === sz
                          ? 'bg-blue-600 text-white'
                          : 'text-[#9aa3b2] hover:text-white'
                      }`}
                    >
                      {sz}f
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-4 pt-4 border-t border-white/[0.08]">
              <ToggleRow
                label="Persistent Model Cache (IndexedDB)"
                description="Reuses cached 3.6 MB FaceLandmarker weights across parallel pools and reloads"
                checked={settings.architecture.enableModelCache}
                onChange={(checked) =>
                  onChangeSettings({
                    ...settings,
                    architecture: { ...settings.architecture, enableModelCache: checked },
                  })
                }
              />

              <ToggleRow
                label="Timeline Frame Landmark Cache"
                description="Caches detected target face meshes per timestamp for instant re-renders"
                checked={settings.architecture.enableFrameCache}
                onChange={(checked) =>
                  onChangeSettings({
                    ...settings,
                    architecture: { ...settings.architecture, enableFrameCache: checked },
                  })
                }
              />
            </div>

            {/* Live Cache Readout */}
            <div className="pt-4 border-t border-white/[0.08] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-white">Cache Utilization</span>
                <button
                  type="button"
                  onClick={onClearCaches}
                  className="flex items-center gap-1 text-[11px] text-[#8b95a5] hover:text-red-400 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear Caches</span>
                </button>
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[#8b95a5]">Model Weights DB</span>
                  <span className="font-mono text-[#e6eaf2] tabular-nums">
                    {cacheStats.modelCachedInDb
                      ? `Cached (${(cacheStats.modelSizeBytes / (1024 * 1024)).toFixed(1)} MB)`
                      : 'Memory only'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#8b95a5]">Source Topologies</span>
                  <span className="font-mono text-[#e6eaf2] tabular-nums">
                    {cacheStats.sourceTopologiesCached} cached
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#8b95a5]">Cached Video Frames</span>
                  <span className="font-mono text-[#e6eaf2] tabular-nums">
                    {cacheStats.frameLandmarksCached} ({cacheStats.frameCacheHits} hits)
                  </span>
                </div>
              </div>
            </div>
          </>
        )}

        {activeTab === 'export' && (
          <>
            <h3 className="font-display text-sm font-semibold text-white">Unlimited Export</h3>

            {exportProgress.status === 'idle' && (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="text-xs text-[#c7cdd9]">Render Pipeline</div>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-[#161b24] rounded-md border border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeExportConfig({ ...exportConfig, speedMode: 'frame-accurate' })
                      }
                      className={`py-1.5 px-2 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                        exportConfig.speedMode === 'frame-accurate'
                          ? 'bg-blue-600 text-white'
                          : 'text-[#9aa3b2] hover:text-white'
                      }`}
                    >
                      Parallel Batch
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeExportConfig({ ...exportConfig, speedMode: 'audio-synced' })
                      }
                      className={`py-1.5 px-2 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                        exportConfig.speedMode === 'audio-synced'
                          ? 'bg-blue-600 text-white'
                          : 'text-[#9aa3b2] hover:text-white'
                      }`}
                    >
                      Audio-Synced (1×)
                    </button>
                  </div>
                  <p className="text-[11px] text-[#8b95a5] leading-snug">
                    {exportConfig.speedMode === 'frame-accurate'
                      ? `Uses ${settings.architecture.parallelWorkers}× parallel decoders + bidirectional temporal smoothing (video only).`
                      : 'Streams video in real time with One-Euro temporal smoothing and preserves original audio.'}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs text-[#c7cdd9]">Output Resolution</div>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-[#161b24] rounded-md border border-white/[0.06]">
                    {(['original', '1080p', '720p'] as const).map((res) => (
                      <button
                        key={res}
                        type="button"
                        onClick={() => onChangeExportConfig({ ...exportConfig, resolution: res })}
                        className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                          exportConfig.resolution === res
                            ? 'bg-blue-600 text-white'
                            : 'text-[#9aa3b2] hover:text-white'
                        }`}
                      >
                        {res === 'original' ? 'Original' : res}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs text-[#c7cdd9]">Target Frame Rate</div>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-[#161b24] rounded-md border border-white/[0.06]">
                    {[24, 30, 60].map((fps) => (
                      <button
                        key={fps}
                        type="button"
                        onClick={() => onChangeExportConfig({ ...exportConfig, fps })}
                        className={`py-1.5 text-xs font-mono rounded transition-colors cursor-pointer tabular-nums ${
                          exportConfig.fps === fps
                            ? 'bg-blue-600 text-white'
                            : 'text-[#9aa3b2] hover:text-white'
                        }`}
                      >
                        {fps} fps
                      </button>
                    ))}
                  </div>
                </div>

                {exportConfig.speedMode === 'audio-synced' && (
                  <ToggleRow
                    label="Include Original Audio"
                    description={
                      videoInfo?.hasAudio
                        ? 'Muxes original soundtrack directly into export'
                        : 'Current clip has no audio track'
                    }
                    checked={exportConfig.includeAudio}
                    onChange={(checked) =>
                      onChangeExportConfig({ ...exportConfig, includeAudio: checked })
                    }
                  />
                )}

                <div className="pt-3 border-t border-white/[0.08] space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[#8b95a5]">Export Duration</span>
                    <span className="font-mono text-white tabular-nums">
                      {isSeekableVideo
                        ? exportConfig.useTrimRange
                          ? formatDurationCompact(exportConfig.outTime - exportConfig.inTime)
                          : `${formatDurationCompact(videoInfo!.duration)} (Full)`
                        : 'No video'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#8b95a5]">Duration Cap</span>
                    <span className="font-mono text-emerald-400">Unlimited</span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!canStartExport}
                  onClick={onStartExport}
                  className="w-full py-2.5 px-4 rounded-md text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:bg-white/[0.08] disabled:text-[#8b95a5] transition-colors cursor-pointer"
                >
                  {!videoInfo
                    ? 'Load a Video First'
                    : videoInfo.isLiveCamera
                      ? 'Stop Camera & Load Video to Export'
                      : !hasSourceFace
                        ? 'Select a Source Face'
                        : 'Start Unlimited Export'}
                </button>
              </div>
            )}

            {(exportProgress.status === 'rendering' || exportProgress.status === 'paused') && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-white">
                      {exportProgress.status === 'paused' ? 'Render Paused' : 'Rendering Video'}
                    </span>
                    <span className="font-mono text-blue-400 tabular-nums">{pct}%</span>
                  </div>

                  <div className="h-2 w-full rounded bg-[#1b202b] overflow-hidden">
                    <div
                      className="h-full bg-blue-500 transition-all duration-150"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-1.5 text-xs pt-2 border-t border-white/[0.08]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#8b95a5]">Timeline Position</span>
                    <span className="font-mono text-white tabular-nums">
                      {formatTimecode(exportProgress.currentTime)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#8b95a5]">Frames Rendered</span>
                    <span className="font-mono text-white tabular-nums">
                      {exportProgress.framesRendered}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#8b95a5]">Parallel Workers</span>
                    <span className="font-mono text-white tabular-nums">
                      {exportProgress.activeWorkers || 1}×
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#8b95a5]">Landmark Cache Hits</span>
                    <span className="font-mono text-white tabular-nums">
                      {exportProgress.cacheHits || 0}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#8b95a5]">Throughput</span>
                    <span className="font-mono text-white tabular-nums">
                      {exportProgress.estimatedFps.toFixed(1)} fps
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#8b95a5]">Elapsed / ETA</span>
                    <span className="font-mono text-white tabular-nums">
                      {formatDurationCompact(exportProgress.elapsedSeconds)} /{' '}
                      {exportProgress.etaSeconds !== null
                        ? formatDurationCompact(exportProgress.etaSeconds)
                        : 'Calculating'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2">
                  <button
                    type="button"
                    onClick={
                      exportProgress.status === 'paused' ? onResumeExport : onPauseExport
                    }
                    className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-md bg-[#161b24] hover:bg-[#1e2430] border border-white/[0.1] text-xs font-medium text-white cursor-pointer"
                  >
                    {exportProgress.status === 'paused' ? (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>Resume</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={onStopAndSaveExport}
                    className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Save Now</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onCancelExport}
                  className="w-full py-2 text-xs text-[#9aa3b2] hover:text-red-400 transition-colors cursor-pointer"
                >
                  Cancel Render
                </button>
              </div>
            )}

            {exportProgress.status === 'completed' && exportProgress.downloadUrl && (
              <div className="space-y-4">
                <div className="p-3 rounded-md bg-emerald-500/10 border border-emerald-500/30">
                  <div className="text-xs font-semibold text-emerald-300">Render Complete</div>
                  <div className="text-[11px] text-[#c7cdd9] mt-1 font-mono tabular-nums">
                    {exportProgress.framesRendered} frames in{' '}
                    {formatDurationCompact(exportProgress.elapsedSeconds)}
                  </div>
                </div>

                <a
                  href={exportProgress.downloadUrl}
                  download={exportProgress.downloadFilename || 'swapped_video.webm'}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-md text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Swapped Video</span>
                </a>

                <button
                  type="button"
                  onClick={onResetExportState}
                  className="w-full py-2 text-xs text-[#9aa3b2] hover:text-white border border-white/[0.08] rounded-md transition-colors cursor-pointer"
                >
                  Configure New Export
                </button>
              </div>
            )}

            {exportProgress.status === 'error' && (
              <div className="space-y-3">
                <div className="p-3 rounded-md bg-red-500/10 border border-red-500/30 text-xs text-red-300">
                  {exportProgress.errorMessage || 'Export failed'}
                </div>
                <button
                  type="button"
                  onClick={onResetExportState}
                  className="w-full py-2 text-xs font-medium text-white bg-[#161b24] hover:bg-[#1e2430] border border-white/[0.1] rounded-md cursor-pointer"
                >
                  Back to Export Settings
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
