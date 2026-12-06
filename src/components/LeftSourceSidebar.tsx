import React, { useRef, useState } from 'react';
import { Camera, Film, ImagePlus, Upload, User, X } from 'lucide-react';
import { PRESET_FACES } from '../engine/faceConstants';
import { formatDurationCompact, formatFileSize } from '../engine/timeFormat';
import type {
  ExtractedTargetFace,
  FaceSlotMap,
  LoadedSourceIdentity,
  VideoSourceInfo,
} from '../types/studio';

export interface CustomPortraitEntry {
  id: string;
  name: string;
  url: string;
}

interface LeftSourceSidebarProps {
  videoInfo: VideoSourceInfo | null;
  isLoadingSample: boolean;
  isLiveCamera: boolean;
  activeAssignSlot: number | 'all';
  fallbackSourceId: string | null;
  faceSlotMap: FaceSlotMap;
  extractedFaces: ExtractedTargetFace[];
  isScanningFaces: boolean;
  scanProgress: { scanned: number; total: number } | null;
  customPortraits: CustomPortraitEntry[];
  sourceRegistry: Record<string, LoadedSourceIdentity>;
  sourceDetecting: boolean;
  sourceError: string | null;
  detectedVideoFacesCount: number;
  faceLibraryRef: React.RefObject<HTMLDivElement | null>;
  onUploadVideoFile: (file: File) => void;
  onStartLiveCamera: () => void;
  onStopLiveCamera: () => void;
  onLoadSampleClip: () => void;
  onOpenReplacementPicker: () => void;
  onAssignSourceToActiveSlot: (sourceId: string, name: string, url: string) => void;
  onUploadSourceFace: (file: File) => void;
  onSelectAssignSlot: (slot: number | 'all') => void;
  onClearSlotAssignment: (slotIndex: number) => void;
}

export const LeftSourceSidebar: React.FC<LeftSourceSidebarProps> = ({
  videoInfo,
  isLoadingSample,
  isLiveCamera,
  activeAssignSlot,
  fallbackSourceId,
  faceSlotMap,
  extractedFaces,
  isScanningFaces,
  scanProgress,
  customPortraits,
  sourceRegistry,
  sourceDetecting,
  sourceError,
  detectedVideoFacesCount,
  faceLibraryRef,
  onUploadVideoFile,
  onStartLiveCamera,
  onStopLiveCamera,
  onLoadSampleClip,
  onOpenReplacementPicker,
  onAssignSourceToActiveSlot,
  onUploadSourceFace,
  onSelectAssignSlot,
  onClearSlotAssignment,
}) => {
  const videoInputRef = useRef<HTMLInputElement>(null);
  const faceInputRef = useRef<HTMLInputElement>(null);
  const [isDraggingVideo, setIsDraggingVideo] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const handleVideoDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingVideo(false);
    const file = e.dataTransfer.files?.[0];
    if (file && (file.type.startsWith('video/') || file.type.startsWith('image/'))) {
      onUploadVideoFile(file);
    }
  };

  // Determine which source ID is highlighted for the currently active target slot
  const activeHighlightedSourceId =
    activeAssignSlot === 'all'
      ? fallbackSourceId
      : activeAssignSlot in faceSlotMap
        ? faceSlotMap[activeAssignSlot]
        : fallbackSourceId;

  const slotCount = Math.max(2, detectedVideoFacesCount, extractedFaces.length);

  const getSourceLabel = (sourceId: string | null | undefined): string => {
    if (!sourceId) return 'Original';
    const loaded = sourceRegistry[sourceId];
    if (loaded) return loaded.name.split(' ')[0];
    const preset = PRESET_FACES.find((p) => p.id === sourceId);
    if (preset) return preset.name.split(' ')[0];
    const custom = customPortraits.find((c) => c.id === sourceId);
    if (custom) return custom.name;
    return 'Assigned';
  };

  return (
    <aside className="w-full lg:w-[256px] shrink-0 bg-[#0e1015] border-b lg:border-b-0 lg:border-r border-white/[0.07] flex flex-col overflow-y-auto studio-scroll">
      {/* Input Media */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingVideo(true);
        }}
        onDragLeave={() => setIsDraggingVideo(false)}
        onDrop={handleVideoDrop}
        className={`p-3.5 border-b border-white/[0.07] transition-colors ${
          isDraggingVideo ? 'bg-blue-500/10' : ''
        }`}
      >
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7e8796]">
            Target Input
          </span>
          <span className="text-[11px] font-mono text-[#7e8796]">Unlimited</span>
        </div>

        <input
          ref={videoInputRef}
          type="file"
          accept="video/*,image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUploadVideoFile(file);
            e.target.value = '';
          }}
        />

        <div className="grid grid-cols-3 gap-1 p-1 rounded bg-[#151820] border border-white/[0.06]">
          <button
            type="button"
            onClick={() => videoInputRef.current?.click()}
            className={`flex items-center justify-center gap-1 py-1.5 px-1.5 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              videoInfo && !videoInfo.isLiveCamera && !videoInfo.isSample
                ? 'bg-[#232834] text-white'
                : 'text-[#a3abb8] hover:text-white'
            }`}
          >
            <Upload className="w-3 h-3 shrink-0" />
            <span>File</span>
          </button>

          <button
            type="button"
            onClick={isLiveCamera ? onStopLiveCamera : onStartLiveCamera}
            className={`flex items-center justify-center gap-1 py-1.5 px-1.5 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              isLiveCamera
                ? 'bg-blue-600 text-white'
                : 'text-[#a3abb8] hover:text-white'
            }`}
          >
            <Camera className="w-3 h-3 shrink-0" />
            <span>{isLiveCamera ? 'Stop' : 'Camera'}</span>
          </button>

          <button
            type="button"
            onClick={onLoadSampleClip}
            disabled={isLoadingSample}
            className={`flex items-center justify-center gap-1 py-1.5 px-1.5 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
              videoInfo?.isSample
                ? 'bg-[#232834] text-white'
                : 'text-[#a3abb8] hover:text-white'
            }`}
          >
            <Film className="w-3 h-3 shrink-0" />
            <span>{isLoadingSample ? '...' : 'Sample'}</span>
          </button>
        </div>

        {videoInfo ? (
          <div className="mt-2.5 pt-2.5 border-t border-white/[0.05]">
            <div className="text-xs font-medium text-[#e5e8ee] truncate" title={videoInfo.name}>
              {videoInfo.name}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] font-mono text-[#7e8796] tabular-nums">
              <span>
                {videoInfo.width}×{videoInfo.height}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {videoInfo.isLiveCamera
                  ? 'Live'
                  : videoInfo.isStillImage
                    ? 'Photo'
                    : formatDurationCompact(videoInfo.duration)}
              </span>
              {videoInfo.fileSizeBytes ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formatFileSize(videoInfo.fileSizeBytes)}</span>
                </>
              ) : null}
            </div>
          </div>
        ) : (
          <p className="mt-2 text-[11px] text-[#6d7583]">
            Drop MP4, WebM, MOV video or target photo here.
          </p>
        )}
      </div>

      {/* Multi-Face Target Mapping Slots */}
      <div className="p-3.5 border-b border-white/[0.07]">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7e8796]">
            Multi-Face Map
          </span>
          {extractedFaces.length > 0 ? (
            <button
              type="button"
              onClick={onOpenReplacementPicker}
              className="text-[11px] font-medium text-blue-300 hover:text-blue-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              Pick Faces
            </button>
          ) : (
            <span className="text-[11px] font-mono text-[#7e8796] tabular-nums">
              {detectedVideoFacesCount} live
            </span>
          )}
        </div>

        {isScanningFaces && (
          <div className="mb-2 px-2.5 py-1.5 rounded bg-[#14171f] border border-white/[0.06] text-[11px] text-[#9aa3b2] flex items-center justify-between">
            <span>Extracting faces...</span>
            {scanProgress && (
              <span className="font-mono tabular-nums text-[#7e8796]">
                {scanProgress.scanned}/{scanProgress.total}
              </span>
            )}
          </div>
        )}

        <div className="space-y-1">
          <button
            type="button"
            onClick={() => onSelectAssignSlot('all')}
            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-[11px] border transition-colors cursor-pointer ${
              activeAssignSlot === 'all'
                ? 'bg-[#232834] border-white/30 text-white'
                : 'bg-[#14171f] border-white/[0.06] text-[#9aa3b2] hover:text-white'
            }`}
          >
            <span className="font-medium">All Faces (Global)</span>
            <span className="font-mono text-[10px] text-[#8b93a2]">
              {getSourceLabel(fallbackSourceId)}
            </span>
          </button>

          {Array.from({ length: slotCount }).map((_, idx) => {
            const isSelected = activeAssignSlot === idx;
            const mappedId = idx in faceSlotMap ? faceSlotMap[idx] : fallbackSourceId;
            const isExplicitlySkipped = idx in faceSlotMap && faceSlotMap[idx] === null;
            const extracted = extractedFaces.find((f) => f.slotIndex === idx);

            return (
              <div
                key={idx}
                className={`flex items-center justify-between rounded border transition-colors ${
                  isSelected
                    ? 'bg-[#232834] border-white/30 text-white'
                    : 'bg-[#14171f] border-white/[0.06] text-[#9aa3b2] hover:border-white/[0.16]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectAssignSlot(idx)}
                  className="flex-1 flex items-center justify-between gap-2 px-2 py-1.5 text-[11px] text-left cursor-pointer min-w-0"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {extracted?.thumbnailUrl ? (
                      <img
                        src={extracted.thumbnailUrl}
                        alt={extracted.label}
                        referrerPolicy="no-referrer"
                        className="w-5 h-5 rounded-sm object-cover shrink-0 border border-white/[0.1]"
                      />
                    ) : null}
                    <span className="font-mono tabular-nums truncate">
                      {extracted ? extracted.label : `Face #${idx + 1}`}
                    </span>
                  </div>
                  <span
                    className={`font-mono text-[10px] truncate ml-1 ${
                      isExplicitlySkipped || !mappedId ? 'text-[#6d7583]' : 'text-[#d1d6e0]'
                    }`}
                  >
                    {getSourceLabel(mappedId)}
                  </span>
                </button>
                <button
                  type="button"
                  title="Skip swapping this face"
                  aria-label={`Skip Face ${idx + 1}`}
                  onClick={() => onClearSlotAssignment(idx)}
                  className="px-1.5 py-1.5 text-[#6d7583] hover:text-red-400 transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>

        <p className="mt-2 text-[10px] text-[#6d7583] leading-snug">
          {extractedFaces.length > 0
            ? 'Click Pick Faces or choose a person above, then pick a portrait below.'
            : 'Select a slot above, then click a portrait below to assign unique faces.'}
        </p>
      </div>

      {/* Source Portrait Library */}
      <div ref={faceLibraryRef} className="p-3.5">
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7e8796]">
            {activeAssignSlot === 'all'
              ? 'Assign to All'
              : `Assign to Face #${activeAssignSlot + 1}`}
          </span>
          <button
            type="button"
            onClick={() => faceInputRef.current?.click()}
            className="text-[11px] font-medium text-[#d1d6e0] hover:text-white flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <ImagePlus className="w-3 h-3" />
            <span>Add Photo</span>
          </button>
        </div>

        <input
          ref={faceInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUploadSourceFace(file);
            e.target.value = '';
          }}
        />

        {customPortraits.length > 0 && (
          <div className="space-y-1.5 mb-2">
            {customPortraits.map((custom) => (
              <button
                key={custom.id}
                type="button"
                onClick={() => onAssignSourceToActiveSlot(custom.id, custom.name, custom.url)}
                className={`w-full flex items-center gap-2.5 p-1.5 rounded border text-left transition-colors cursor-pointer ${
                  activeHighlightedSourceId === custom.id
                    ? 'border-white/75 bg-[#1a1e28]'
                    : 'border-white/[0.07] bg-[#14171f] hover:border-white/[0.2]'
                }`}
              >
                <div className="w-8 h-8 rounded-sm overflow-hidden bg-[#1b202b] shrink-0 flex items-center justify-center">
                  {!failedImages[custom.id] ? (
                    <img
                      src={custom.url}
                      alt={custom.name}
                      referrerPolicy="no-referrer"
                      onError={() => setFailedImages((p) => ({ ...p, [custom.id]: true }))}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <User className="w-4 h-4 text-[#7e8796]" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white truncate">{custom.name}</div>
                  <div className="text-[10px] text-[#7e8796]">Custom upload</div>
                </div>
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-4 lg:grid-cols-2 gap-1.5">
          {PRESET_FACES.map((preset) => {
            const isSelected = activeHighlightedSourceId === preset.id;
            const hasFailed = failedImages[preset.id];
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onAssignSourceToActiveSlot(preset.id, preset.name, preset.imageUrl)}
                className={`group rounded border overflow-hidden text-left transition-all cursor-pointer ${
                  isSelected
                    ? 'border-white/80 bg-[#181c26]'
                    : 'border-white/[0.07] bg-[#13161e] hover:border-white/[0.22]'
                }`}
              >
                <div className="aspect-[4/3] w-full bg-[#181c26] overflow-hidden flex items-center justify-center">
                  {!hasFailed ? (
                    <img
                      src={preset.imageUrl}
                      alt={preset.name}
                      referrerPolicy="no-referrer"
                      onError={() => setFailedImages((p) => ({ ...p, [preset.id]: true }))}
                      className="w-full h-full object-cover object-top group-hover:scale-[1.03] transition-transform duration-150"
                    />
                  ) : (
                    <User className="w-4 h-4 text-[#7e8796]" />
                  )}
                </div>
                <div className="px-2 py-1 flex items-center justify-between gap-1">
                  <span className="text-[11px] font-medium text-[#dde1ea] truncate">
                    {preset.name.split(' ')[0]}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 text-[11px]">
          {sourceDetecting ? (
            <span className="text-[#9aa3b2]">Mapping portrait mesh...</span>
          ) : sourceError ? (
            <span className="text-red-400">{sourceError}</span>
          ) : (
            <span className="font-mono text-[#7e8796] tabular-nums">
              {Object.keys(sourceRegistry).length} portraits cached
            </span>
          )}
        </div>
      </div>
    </aside>
  );
};
