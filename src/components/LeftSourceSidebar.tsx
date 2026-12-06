import React, { useRef, useState } from 'react';
import { Camera, Film, ImagePlus, Upload, User } from 'lucide-react';
import { PRESET_FACES } from '../engine/faceConstants';
import { formatDurationCompact, formatFileSize } from '../engine/timeFormat';
import type { VideoSourceInfo } from '../types/studio';

interface LeftSourceSidebarProps {
  videoInfo: VideoSourceInfo | null;
  isLoadingSample: boolean;
  isLiveCamera: boolean;
  selectedSourceId: string;
  customSourceUrl: string | null;
  sourceFaceCount: number | null;
  sourceDetecting: boolean;
  sourceError: string | null;
  detectedVideoFacesCount: number;
  selectedFaceIndex: number | 'all';
  faceLibraryRef: React.RefObject<HTMLDivElement | null>;
  onUploadVideoFile: (file: File) => void;
  onStartLiveCamera: () => void;
  onStopLiveCamera: () => void;
  onLoadSampleClip: () => void;
  onSelectPresetFace: (presetId: string, url: string) => void;
  onUploadSourceFace: (file: File) => void;
  onSelectTargetFaceIndex: (index: number | 'all') => void;
}

export const LeftSourceSidebar: React.FC<LeftSourceSidebarProps> = ({
  videoInfo,
  isLoadingSample,
  isLiveCamera,
  selectedSourceId,
  customSourceUrl,
  sourceFaceCount,
  sourceDetecting,
  sourceError,
  detectedVideoFacesCount,
  selectedFaceIndex,
  faceLibraryRef,
  onUploadVideoFile,
  onStartLiveCamera,
  onStopLiveCamera,
  onLoadSampleClip,
  onSelectPresetFace,
  onUploadSourceFace,
  onSelectTargetFaceIndex,
}) => {
  const videoInputRef = useRef<HTMLInputElement>(null);
  const faceInputRef = useRef<HTMLInputElement>(null);
  const [isDraggingVideo, setIsDraggingVideo] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const handleVideoDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingVideo(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('video/')) {
      onUploadVideoFile(file);
    }
  };

  return (
    <aside className="w-full lg:w-[290px] shrink-0 bg-[#10141c] border-b lg:border-b-0 lg:border-r border-white/[0.08] flex flex-col overflow-y-auto studio-scroll">
      {/* Section 01: Target Video */}
      <div className="p-4 border-b border-white/[0.08]">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-display text-sm font-semibold text-white">01. Target Video</h2>
          <span className="text-xs text-[#8b95a5]">No duration cap</span>
        </div>

        <input
          ref={videoInputRef}
          type="file"
          accept="video/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUploadVideoFile(file);
            e.target.value = '';
          }}
        />

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingVideo(true);
          }}
          onDragLeave={() => setIsDraggingVideo(false)}
          onDrop={handleVideoDrop}
          className={`rounded-md border border-dashed p-3.5 transition-colors ${
            isDraggingVideo
              ? 'border-blue-500 bg-blue-500/10'
              : 'border-white/[0.14] bg-[#151a24] hover:border-white/[0.26]'
          }`}
        >
          <button
            type="button"
            onClick={() => videoInputRef.current?.click()}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-md bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span>Choose Video File</span>
          </button>
          <p className="text-[11px] text-[#8b95a5] text-center mt-2">
            Drop MP4, WebM, MOV, or MKV of any length
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 mt-2.5">
          <button
            type="button"
            onClick={isLiveCamera ? onStopLiveCamera : onStartLiveCamera}
            className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-md text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
              isLiveCamera
                ? 'bg-blue-600/20 border-blue-500 text-blue-300'
                : 'bg-[#151a24] border-white/[0.08] text-[#c7cdd9] hover:text-white hover:border-white/[0.18]'
            }`}
          >
            <Camera className="w-3.5 h-3.5 shrink-0" />
            <span>{isLiveCamera ? 'Stop Camera' : 'Live Camera'}</span>
          </button>

          <button
            type="button"
            onClick={onLoadSampleClip}
            disabled={isLoadingSample}
            className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-md text-xs font-medium bg-[#151a24] border border-white/[0.08] text-[#c7cdd9] hover:text-white hover:border-white/[0.18] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Film className="w-3.5 h-3.5 shrink-0" />
            <span>{isLoadingSample ? 'Preparing...' : 'Sample Clip'}</span>
          </button>
        </div>

        {videoInfo && (
          <div className="mt-3 pt-3 border-t border-white/[0.06] space-y-1">
            <div className="text-xs font-medium text-[#e6eaf2] truncate" title={videoInfo.name}>
              {videoInfo.name}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-[#8b95a5] tabular-nums">
              <span>
                {videoInfo.width}×{videoInfo.height}
              </span>
              <span aria-hidden="true">·</span>
              <span>{videoInfo.isLiveCamera ? 'Live Stream' : formatDurationCompact(videoInfo.duration)}</span>
              {videoInfo.fileSizeBytes ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formatFileSize(videoInfo.fileSizeBytes)}</span>
                </>
              ) : null}
              <span aria-hidden="true">·</span>
              <span>{videoInfo.hasAudio ? 'Audio' : 'Silent'}</span>
            </div>
          </div>
        )}
      </div>

      {/* Section 02: Source Face Identity */}
      <div ref={faceLibraryRef} className="p-4 border-b border-white/[0.08]">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-display text-sm font-semibold text-white">02. Source Face</h2>
          <button
            type="button"
            onClick={() => faceInputRef.current?.click()}
            className="text-xs font-medium text-blue-400 hover:text-blue-300 flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            <span>Upload Photo</span>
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

        {customSourceUrl && (
          <button
            type="button"
            onClick={() => onSelectPresetFace('custom', customSourceUrl)}
            className={`w-full mb-2.5 flex items-center gap-3 p-2 rounded-md border text-left transition-colors cursor-pointer ${
              selectedSourceId === 'custom'
                ? 'border-blue-500 bg-blue-500/10'
                : 'border-white/[0.08] bg-[#151a24] hover:border-white/[0.2]'
            }`}
          >
            <div className="w-10 h-10 rounded overflow-hidden bg-[#1e2430] shrink-0 flex items-center justify-center">
              {!failedImages['custom'] ? (
                <img
                  src={customSourceUrl}
                  alt="Uploaded custom face"
                  referrerPolicy="no-referrer"
                  onError={() => setFailedImages((p) => ({ ...p, custom: true }))}
                  className="w-full h-full object-cover"
                />
              ) : (
                <User className="w-4 h-4 text-[#8b95a5]" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-white truncate">Custom Upload</div>
              <div className="text-[11px] text-[#8b95a5]">User portrait</div>
            </div>
          </button>
        )}

        <div className="grid grid-cols-2 gap-2">
          {PRESET_FACES.map((preset) => {
            const isSelected = selectedSourceId === preset.id;
            const hasFailed = failedImages[preset.id];
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onSelectPresetFace(preset.id, preset.imageUrl)}
                className={`group rounded-md border overflow-hidden text-left transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-blue-500 ring-1 ring-blue-500 bg-[#171d29]'
                    : 'border-white/[0.08] bg-[#151a24] hover:border-white/[0.22]'
                }`}
              >
                <div className="aspect-square w-full bg-[#1a202c] overflow-hidden flex items-center justify-center">
                  {!hasFailed ? (
                    <img
                      src={preset.imageUrl}
                      alt={preset.name}
                      referrerPolicy="no-referrer"
                      onError={() => setFailedImages((p) => ({ ...p, [preset.id]: true }))}
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center gap-1 text-[#8b95a5] p-2">
                      <User className="w-5 h-5" />
                      <span className="text-[10px]">{preset.name}</span>
                    </div>
                  )}
                </div>
                <div className="px-2 py-1.5">
                  <div className="text-xs font-medium text-[#e6eaf2] truncate">{preset.name}</div>
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-3 text-xs">
          {sourceDetecting ? (
            <span className="text-[#9aa3b2]">Mapping facial landmarks...</span>
          ) : sourceError ? (
            <span className="text-red-400">{sourceError}</span>
          ) : sourceFaceCount ? (
            <span className="text-emerald-400 font-mono text-[11px] tabular-nums">
              {sourceFaceCount} landmarks mapped
            </span>
          ) : (
            <span className="text-[#8b95a5]">Select or upload a front-facing photo</span>
          )}
        </div>
      </div>

      {/* Section 03: Target Face Selection */}
      <div className="p-4">
        <div className="flex items-center justify-between mb-2.5">
          <h2 className="font-display text-sm font-semibold text-white">03. Target Face Slot</h2>
          <span className="text-[11px] font-mono text-[#8b95a5] tabular-nums">
            {detectedVideoFacesCount} detected
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => onSelectTargetFaceIndex('all')}
            className={`px-2.5 py-1.5 rounded text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
              selectedFaceIndex === 'all'
                ? 'bg-blue-600 border-blue-500 text-white'
                : 'bg-[#151a24] border-white/[0.08] text-[#c7cdd9] hover:text-white'
            }`}
          >
            All Faces
          </button>

          {Array.from({ length: Math.max(1, detectedVideoFacesCount) }).map((_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => onSelectTargetFaceIndex(idx)}
              className={`px-2.5 py-1.5 rounded text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                selectedFaceIndex === idx
                  ? 'bg-blue-600 border-blue-500 text-white'
                  : 'bg-[#151a24] border-white/[0.08] text-[#c7cdd9] hover:text-white'
              }`}
            >
              Face #{idx + 1}
            </button>
          ))}
        </div>

        <p className="text-[11px] text-[#8b95a5] mt-2.5 leading-relaxed">
          Swap all visible subjects or isolate a specific speaker in multi-person scenes.
        </p>
      </div>
    </aside>
  );
};
