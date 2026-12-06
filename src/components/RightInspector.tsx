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

export type InspectorTab = 'adjust' | 'smooth' | 'export';

interface RightInspectorProps {
  activeTab: InspectorTab;
  onChangeTab: (tab: InspectorTab) => void;
  settings: SwapSettings;
  onChangeSettings: (next: SwapSettings) => void;
  onResetAdjust: () => void;
  onResetTemporal: () => void;
  cacheStats: CacheStats;
  onClearCaches: () => void;
  videoInfo: VideoSourceInfo | null;
  hasSourceFace: boolean;
  exportConfig: ExportConfig;
  onChangeExportConfig: (next: ExportConfig) => void;
  exportProgress: ExportProgressState;
  onStartExport: () => void;
  onDownloadStillImage: () => void;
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
  <div className={`space-y-1 ${disabled ? 'opacity-40 pointer-events-none' : ''}`}>
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-[#a3abb8]">{label}</span>
      <span className="font-mono text-[#e5e8ee] tabular-nums">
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
      <div className="text-[11px] font-medium text-[#e5e8ee]">{label}</div>
      {description && <p className="text-[10px] text-[#7e8796] mt-0.5 leading-snug">{description}</p>}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`w-8 h-4.5 rounded-full transition-colors p-0.5 shrink-0 cursor-pointer ${
        checked ? 'bg-blue-600' : 'bg-[#252a34]'
      }`}
    >
      <span
        className={`block w-3.5 h-3.5 rounded-full bg-white transition-transform duration-150 ${
          checked ? 'translate-x-3.5' : 'translate-x-0'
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
  onResetAdjust,
  onResetTemporal,
  cacheStats,
  onClearCaches,
  videoInfo,
  hasSourceFace,
  exportConfig,
  onChangeExportConfig,
  exportProgress,
  onStartExport,
  onDownloadStillImage,
  onPauseExport,
  onResumeExport,
  onStopAndSaveExport,
  onCancelExport,
  onResetExportState,
}) => {
  const isSeekableVideo = Boolean(
    videoInfo &&
      !videoInfo.isLiveCamera &&
      !videoInfo.isStillImage &&
      Number.isFinite(videoInfo.duration) &&
      videoInfo.duration > 0
  );
  const isStillPhoto = Boolean(videoInfo?.isStillImage);
  const canStartExport = isSeekableVideo && hasSourceFace;

  const totalSpan = Math.max(0.01, exportProgress.endTime - exportProgress.startTime);
  const doneSpan = Math.max(0, exportProgress.currentTime - exportProgress.startTime);
  const pct =
    exportProgress.status === 'completed'
      ? 100
      : Math.min(100, Math.round((doneSpan / totalSpan) * 100));

  const tabs: Array<{ id: InspectorTab; label: string }> = [
    { id: 'adjust', label: 'Adjust' },
    { id: 'smooth', label: 'Smooth & Cache' },
    { id: 'export', label: 'Export' },
  ];

  return (
    <aside className="w-full lg:w-[300px] shrink-0 bg-[#0e1015] border-t lg:border-t-0 lg:border-l border-white/[0.07] flex flex-col overflow-hidden">
      {/* Segmented Inspector Tabs */}
      <div className="p-2.5 border-b border-white/[0.07] shrink-0">
        <div className="grid grid-cols-3 gap-0.5 p-0.5 bg-[#151820] rounded border border-white/[0.06]">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onChangeTab(t.id)}
              className={`py-1.5 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === t.id
                  ? 'bg-[#262b38] text-white'
                  : 'text-[#8b93a2] hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Inspector Body */}
      <div className="flex-1 overflow-y-auto studio-scroll p-3.5 space-y-5">
        {activeTab === 'adjust' && (
          <>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7e8796]">
                  Position & Fit
                </span>
                <button
                  type="button"
                  onClick={onResetAdjust}
                  className="flex items-center gap-1 text-[10px] text-[#7e8796] hover:text-white transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  <span>Reset</span>
                </button>
              </div>

              <SliderRow
                label="Face Scale"
                value={settings.scale}
                min={85}
                max={115}
                unit="%"
                onChange={(v) => onChangeSettings({ ...settings, scale: v })}
              />
              <SliderRow
                label="Horizontal Offset"
                value={settings.offsetX}
                min={-15}
                max={15}
                unit="%"
                onChange={(v) => onChangeSettings({ ...settings, offsetX: v })}
              />
              <SliderRow
                label="Vertical Offset"
                value={settings.offsetY}
                min={-15}
                max={15}
                unit="%"
                onChange={(v) => onChangeSettings({ ...settings, offsetY: v })}
              />
              <SliderRow
                label="Forehead Crop"
                value={settings.foreheadCrop}
                min={0}
                max={45}
                unit="%"
                onChange={(v) => onChangeSettings({ ...settings, foreheadCrop: v })}
              />
              <SliderRow
                label="Jawline Fit"
                value={settings.jawScale}
                min={88}
                max={112}
                unit="%"
                onChange={(v) => onChangeSettings({ ...settings, jawScale: v })}
              />
            </div>

            <div className="pt-4 border-t border-white/[0.07] space-y-3">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#7e8796]">
                Blend & Tone
              </span>

              <SliderRow
                label="Opacity"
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
                label="Expression Sync"
                value={settings.expressionTransfer ?? 82}
                min={0}
                max={100}
                unit="%"
                onChange={(v) => onChangeSettings({ ...settings, expressionTransfer: v })}
              />
              <SliderRow
                label="3D Lighting Match"
                value={settings.lightingMatch ?? 78}
                min={0}
                max={100}
                unit="%"
                onChange={(v) => onChangeSettings({ ...settings, lightingMatch: v })}
              />
              <SliderRow
                label="Color Match"
                value={settings.colorMatch}
                min={0}
                max={100}
                unit="%"
                onChange={(v) => onChangeSettings({ ...settings, colorMatch: v })}
              />
              <SliderRow
                label="Brightness"
                value={settings.brightness}
                min={-30}
                max={30}
                onChange={(v) => onChangeSettings({ ...settings, brightness: v })}
              />
              <SliderRow
                label="Warmth"
                value={settings.warmth}
                min={-30}
                max={30}
                onChange={(v) => onChangeSettings({ ...settings, warmth: v })}
              />

              <div className="pt-2">
                <ToggleRow
                  label="Preserve Inner Mouth"
                  description="Shows target speaker teeth during open speech"
                  checked={settings.preserveInnerMouth}
                  onChange={(checked) =>
                    onChangeSettings({ ...settings, preserveInnerMouth: checked })
                  }
                />
              </div>
            </div>
          </>
        )}

        {activeTab === 'smooth' && (
          <>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7e8796]">
                  Temporal Anti-Flicker
                </span>
                <button
                  type="button"
                  onClick={onResetTemporal}
                  className="flex items-center gap-1 text-[10px] text-[#7e8796] hover:text-white transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  <span>Reset</span>
                </button>
              </div>

              <ToggleRow
                label="Temporal Smoothing"
                description="Stabilizes facial landmarks and lighting across frames"
                checked={settings.postProcess.enabled}
                onChange={(checked) =>
                  onChangeSettings({
                    ...settings,
                    postProcess: { ...settings.postProcess, enabled: checked },
                  })
                }
              />

              <div className="grid grid-cols-3 gap-0.5 p-0.5 bg-[#151820] rounded border border-white/[0.06]">
                {(
                  [
                    { id: 'one-euro', label: 'One-Euro' },
                    { id: 'bidirectional', label: 'Window' },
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
                    className={`py-1 text-[11px] font-medium rounded-sm transition-colors cursor-pointer disabled:opacity-40 ${
                      settings.postProcess.filterMode === mode.id
                        ? 'bg-[#262b38] text-white'
                        : 'text-[#8b93a2] hover:text-white'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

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
                label="Motion Response"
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
                label="Exposure Stabilize"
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

              <ToggleRow
                label="Outlier Rejection"
                checked={settings.postProcess.outlierRejection}
                onChange={(checked) =>
                  onChangeSettings({
                    ...settings,
                    postProcess: { ...settings.postProcess, outlierRejection: checked },
                  })
                }
              />
            </div>

            <div className="pt-4 border-t border-white/[0.07] space-y-3">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#7e8796]">
                Parallel Pipeline & Cache
              </span>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#a3abb8]">Decode Workers</span>
                  <span className="font-mono text-[#e5e8ee] tabular-nums">
                    {settings.architecture.parallelWorkers}×
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-0.5 p-0.5 bg-[#151820] rounded border border-white/[0.06]">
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
                      className={`py-1 text-[11px] font-mono rounded-sm transition-colors cursor-pointer tabular-nums ${
                        settings.architecture.parallelWorkers === count
                          ? 'bg-[#262b38] text-white'
                          : 'text-[#8b93a2] hover:text-white'
                      }`}
                    >
                      {count}×
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#a3abb8]">Lookahead Batch</span>
                  <span className="font-mono text-[#e5e8ee] tabular-nums">
                    {settings.architecture.batchSize}f
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-0.5 p-0.5 bg-[#151820] rounded border border-white/[0.06]">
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
                      className={`py-1 text-[11px] font-mono rounded-sm transition-colors cursor-pointer tabular-nums ${
                        settings.architecture.batchSize === sz
                          ? 'bg-[#262b38] text-white'
                          : 'text-[#8b93a2] hover:text-white'
                      }`}
                    >
                      {sz}f
                    </button>
                  ))}
                </div>
              </div>

              <ToggleRow
                label="Model Cache (IndexedDB)"
                checked={settings.architecture.enableModelCache}
                onChange={(checked) =>
                  onChangeSettings({
                    ...settings,
                    architecture: { ...settings.architecture, enableModelCache: checked },
                  })
                }
              />

              <ToggleRow
                label="Frame Landmark Cache"
                checked={settings.architecture.enableFrameCache}
                onChange={(checked) =>
                  onChangeSettings({
                    ...settings,
                    architecture: { ...settings.architecture, enableFrameCache: checked },
                  })
                }
              />

              <div className="pt-2 border-t border-white/[0.05] space-y-1 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-[#7e8796]">Weights DB</span>
                  <span className="font-mono text-[#c7cdd9] tabular-nums">
                    {cacheStats.modelCachedInDb
                      ? `${(cacheStats.modelSizeBytes / (1024 * 1024)).toFixed(1)} MB`
                      : 'Memory'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#7e8796]">Cached Frames</span>
                  <span className="font-mono text-[#c7cdd9] tabular-nums">
                    {cacheStats.frameLandmarksCached} ({cacheStats.frameCacheHits} hits)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onClearCaches}
                  className="flex items-center gap-1 pt-1 text-[11px] text-[#7e8796] hover:text-red-400 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear Caches</span>
                </button>
              </div>
            </div>
          </>
        )}

        {activeTab === 'export' && (
          <>
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#7e8796]">
              Unlimited Export
            </span>

            {exportProgress.status === 'idle' && (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="text-[11px] text-[#a3abb8]">Render Pipeline</div>
                  <div className="grid grid-cols-2 gap-0.5 p-0.5 bg-[#151820] rounded border border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeExportConfig({ ...exportConfig, speedMode: 'frame-accurate' })
                      }
                      className={`py-1.5 px-2 text-[11px] font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                        exportConfig.speedMode === 'frame-accurate'
                          ? 'bg-[#262b38] text-white'
                          : 'text-[#8b93a2] hover:text-white'
                      }`}
                    >
                      Parallel Batch
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeExportConfig({ ...exportConfig, speedMode: 'audio-synced' })
                      }
                      className={`py-1.5 px-2 text-[11px] font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                        exportConfig.speedMode === 'audio-synced'
                          ? 'bg-[#262b38] text-white'
                          : 'text-[#8b93a2] hover:text-white'
                      }`}
                    >
                      Audio-Synced
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] text-[#a3abb8]">Resolution</div>
                  <div className="grid grid-cols-3 gap-0.5 p-0.5 bg-[#151820] rounded border border-white/[0.06]">
                    {(['original', '1080p', '720p'] as const).map((res) => (
                      <button
                        key={res}
                        type="button"
                        onClick={() => onChangeExportConfig({ ...exportConfig, resolution: res })}
                        className={`py-1 text-[11px] font-medium rounded-sm transition-colors cursor-pointer ${
                          exportConfig.resolution === res
                            ? 'bg-[#262b38] text-white'
                            : 'text-[#8b93a2] hover:text-white'
                        }`}
                      >
                        {res === 'original' ? 'Source' : res}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] text-[#a3abb8]">Frame Rate</div>
                  <div className="grid grid-cols-3 gap-0.5 p-0.5 bg-[#151820] rounded border border-white/[0.06]">
                    {[24, 30, 60].map((fps) => (
                      <button
                        key={fps}
                        type="button"
                        onClick={() => onChangeExportConfig({ ...exportConfig, fps })}
                        className={`py-1 text-[11px] font-mono rounded-sm transition-colors cursor-pointer tabular-nums ${
                          exportConfig.fps === fps
                            ? 'bg-[#262b38] text-white'
                            : 'text-[#8b93a2] hover:text-white'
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
                    checked={exportConfig.includeAudio}
                    onChange={(checked) =>
                      onChangeExportConfig({ ...exportConfig, includeAudio: checked })
                    }
                  />
                )}

                <div className="pt-3 border-t border-white/[0.07] space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#7e8796]">Duration</span>
                    <span className="font-mono text-[#e5e8ee] tabular-nums">
                      {isSeekableVideo
                        ? exportConfig.useTrimRange
                          ? formatDurationCompact(exportConfig.outTime - exportConfig.inTime)
                          : `${formatDurationCompact(videoInfo!.duration)} (Full)`
                        : 'No video'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#7e8796]">Time Limit</span>
                    <span className="font-mono text-emerald-400">None</span>
                  </div>
                </div>

                {isStillPhoto ? (
                  <button
                    type="button"
                    disabled={!hasSourceFace}
                    onClick={onDownloadStillImage}
                    className="w-full py-2 px-3 rounded text-xs font-semibold text-[#0b0d11] bg-[#f2f4f8] hover:bg-white disabled:bg-white/10 disabled:text-[#6d7583] transition-colors cursor-pointer"
                  >
                    {!hasSourceFace ? 'Select Source Face' : 'Download Swapped Photo (PNG)'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!canStartExport}
                    onClick={onStartExport}
                    className="w-full py-2 px-3 rounded text-xs font-semibold text-[#0b0d11] bg-[#f2f4f8] hover:bg-white disabled:bg-white/10 disabled:text-[#6d7583] transition-colors cursor-pointer"
                  >
                    {!videoInfo
                      ? 'Load Video First'
                      : videoInfo.isLiveCamera
                        ? 'Stop Camera to Export'
                        : !hasSourceFace
                          ? 'Select Source Face'
                          : 'Render Full Video'}
                  </button>
                )}
              </div>
            )}

            {(exportProgress.status === 'rendering' || exportProgress.status === 'paused') && (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-white">
                      {exportProgress.status === 'paused' ? 'Paused' : 'Rendering'}
                    </span>
                    <span className="font-mono text-[#e5e8ee] tabular-nums">{pct}%</span>
                  </div>

                  <div className="h-1.5 w-full rounded-full bg-[#1a1e28] overflow-hidden">
                    <div
                      className="h-full bg-blue-500 transition-all duration-150"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-1.5 text-[11px] pt-2 border-t border-white/[0.07]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#7e8796]">Timecode</span>
                    <span className="font-mono text-white tabular-nums">
                      {formatTimecode(exportProgress.currentTime)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#7e8796]">Frames</span>
                    <span className="font-mono text-white tabular-nums">
                      {exportProgress.framesRendered}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#7e8796]">Workers / Hits</span>
                    <span className="font-mono text-white tabular-nums">
                      {exportProgress.activeWorkers || 1}× / {exportProgress.cacheHits || 0}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#7e8796]">Speed</span>
                    <span className="font-mono text-white tabular-nums">
                      {exportProgress.estimatedFps.toFixed(1)} fps
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#7e8796]">Elapsed / ETA</span>
                    <span className="font-mono text-white tabular-nums">
                      {formatDurationCompact(exportProgress.elapsedSeconds)} /{' '}
                      {exportProgress.etaSeconds !== null
                        ? formatDurationCompact(exportProgress.etaSeconds)
                        : '—'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={
                      exportProgress.status === 'paused' ? onResumeExport : onPauseExport
                    }
                    className="flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded bg-[#151820] hover:bg-[#1e222d] border border-white/[0.08] text-[11px] font-medium text-white cursor-pointer"
                  >
                    {exportProgress.status === 'paused' ? (
                      <>
                        <Play className="w-3 h-3" />
                        <span>Resume</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3 h-3" />
                        <span>Pause</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={onStopAndSaveExport}
                    className="flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded bg-[#f2f4f8] hover:bg-white text-[11px] font-semibold text-[#0b0d11] cursor-pointer"
                  >
                    <Square className="w-3 h-3" />
                    <span>Save Now</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onCancelExport}
                  className="w-full py-1.5 text-[11px] text-[#7e8796] hover:text-red-400 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}

            {exportProgress.status === 'completed' && exportProgress.downloadUrl && (
              <div className="space-y-3">
                <div className="p-3 rounded bg-emerald-500/10 border border-emerald-500/25">
                  <div className="text-xs font-medium text-emerald-300">Render Complete</div>
                  <div className="text-[11px] text-[#c7cdd9] mt-1 font-mono tabular-nums">
                    {exportProgress.framesRendered} frames in{' '}
                    {formatDurationCompact(exportProgress.elapsedSeconds)}
                  </div>
                </div>

                <a
                  href={exportProgress.downloadUrl}
                  download={exportProgress.downloadFilename || 'swapped_video.webm'}
                  className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded text-xs font-semibold text-[#0b0d11] bg-[#f2f4f8] hover:bg-white transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Video</span>
                </a>

                <button
                  type="button"
                  onClick={onResetExportState}
                  className="w-full py-1.5 text-[11px] text-[#8b93a2] hover:text-white border border-white/[0.08] rounded transition-colors cursor-pointer"
                >
                  New Export
                </button>
              </div>
            )}

            {exportProgress.status === 'error' && (
              <div className="space-y-3">
                <div className="p-3 rounded bg-red-500/10 border border-red-500/25 text-xs text-red-300">
                  {exportProgress.errorMessage || 'Export failed'}
                </div>
                <button
                  type="button"
                  onClick={onResetExportState}
                  className="w-full py-1.5 text-xs font-medium text-white bg-[#151820] border border-white/[0.08] rounded cursor-pointer"
                >
                  Back
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
