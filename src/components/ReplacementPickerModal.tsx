import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ImagePlus, Sparkles, User, X } from 'lucide-react';
import { PRESET_FACES } from '../engine/faceConstants';
import { formatDurationCompact } from '../engine/timeFormat';
import type { ExtractedTargetFace, FaceSlotMap } from '../types/studio';
import type { CustomPortraitEntry } from './LeftSourceSidebar';

interface ReplacementPickerModalProps {
  open: boolean;
  extractedFaces: ExtractedTargetFace[];
  initialSlotMap: FaceSlotMap;
  initialFallbackSourceId: string | null;
  customPortraits: CustomPortraitEntry[];
  isUploadingSlot: number | null;
  isStillImage?: boolean;
  onUploadFaceForSlot: (slotIndex: number, file: File) => Promise<string | null>;
  onApply: (slotMap: FaceSlotMap) => void;
  onClose: () => void;
}

export const ReplacementPickerModal: React.FC<ReplacementPickerModalProps> = ({
  open,
  extractedFaces,
  initialSlotMap,
  initialFallbackSourceId,
  customPortraits,
  isUploadingSlot,
  isStillImage = false,
  onUploadFaceForSlot,
  onApply,
  onClose,
}) => {
  const [draftMap, setDraftMap] = useState<Record<number, string | null>>({});
  const [failedImgs, setFailedImgs] = useState<Record<string, boolean>>({});
  const uploadTargetSlotRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const next: Record<number, string | null> = {};
    for (const face of extractedFaces) {
      if (face.slotIndex in initialSlotMap) {
        next[face.slotIndex] = initialSlotMap[face.slotIndex];
      } else {
        next[face.slotIndex] = initialFallbackSourceId;
      }
    }
    setDraftMap(next);
  }, [open, extractedFaces, initialSlotMap, initialFallbackSourceId]);

  if (!open || extractedFaces.length === 0) return null;

  const findPortraitInfo = (sourceId: string | null | undefined) => {
    if (!sourceId) return null;
    const custom = customPortraits.find((c) => c.id === sourceId);
    if (custom) return { id: custom.id, name: custom.name, url: custom.url };
    const preset = PRESET_FACES.find((p) => p.id === sourceId);
    if (preset) return { id: preset.id, name: preset.name.split(' ')[0], url: preset.imageUrl };
    return null;
  };

  const assignedCount = extractedFaces.filter((f) => Boolean(draftMap[f.slotIndex])).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88dvh] bg-[#0e1015] border border-white/[0.12] rounded-md flex flex-col overflow-hidden shadow-2xl"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            const slotIdx = uploadTargetSlotRef.current;
            const newId = await onUploadFaceForSlot(slotIdx, file);
            if (newId) {
              setDraftMap((prev) => ({ ...prev, [slotIdx]: newId }));
            }
          }}
        />

        {/* Modal Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-base font-semibold text-white">
                Extracted Faces ({extractedFaces.length})
              </h2>
              <span className="text-[11px] font-mono text-[#7e8796]">
                · Ready to assign
              </span>
            </div>
            <p className="text-xs text-[#9aa3b2] mt-0.5">
              Choose which face to replace each extracted person with, or keep them original.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close face picker"
            className="p-1.5 rounded text-[#8b93a2] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Extracted Face List */}
        <div className="flex-1 overflow-y-auto studio-scroll p-4 sm:p-5 space-y-3">
          {extractedFaces.map((face) => {
            const selectedId = draftMap[face.slotIndex] ?? null;
            const selectedPortrait = findPortraitInfo(selectedId);
            const isUploadingThis = isUploadingSlot === face.slotIndex;

            return (
              <div
                key={face.slotIndex}
                className="p-3 sm:p-3.5 rounded bg-[#141720] border border-white/[0.08] space-y-3"
              >
                {/* Top Pair Preview: Extracted Person -> Replacement */}
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3">
                    <div className="w-14 h-14 sm:w-16 sm:h-16 rounded overflow-hidden bg-[#1a1f2b] border border-white/[0.12] shrink-0 flex items-center justify-center">
                      {face.thumbnailUrl && !failedImgs[`ex-${face.slotIndex}`] ? (
                        <img
                          src={face.thumbnailUrl}
                          alt={face.label}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedImgs((p) => ({ ...p, [`ex-${face.slotIndex}`]: true }))
                          }
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <User className="w-6 h-6 text-[#7e8796]" />
                      )}
                    </div>

                    <div>
                      <div className="text-xs font-semibold text-white">{face.label}</div>
                      <div className="text-[11px] font-mono text-[#7e8796] tabular-nums mt-0.5">
                        {isStillImage
                          ? 'Target photo'
                          : `Seen at ${formatDurationCompact(face.timestampSec)}`}
                        {face.appearances > 1 ? ` · ${face.appearances} samples` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <ArrowRight className="w-4 h-4 text-[#6d7583] shrink-0" />

                    {selectedPortrait ? (
                      <div className="flex items-center gap-2 px-2 py-1.5 rounded bg-[#1b202c] border border-blue-500/45">
                        <div className="w-8 h-8 rounded-sm overflow-hidden bg-[#10131a] shrink-0 flex items-center justify-center">
                          {!failedImgs[`sel-${selectedPortrait.id}`] ? (
                            <img
                              src={selectedPortrait.url}
                              alt={selectedPortrait.name}
                              referrerPolicy="no-referrer"
                              onError={() =>
                                setFailedImgs((p) => ({
                                  ...p,
                                  [`sel-${selectedPortrait.id}`]: true,
                                }))
                              }
                              className="w-full h-full object-cover object-top"
                            />
                          ) : (
                            <User className="w-4 h-4 text-[#7e8796]" />
                          )}
                        </div>
                        <div className="pr-1">
                          <div className="text-[11px] font-medium text-white truncate max-w-[90px]">
                            {selectedPortrait.name}
                          </div>
                          <div className="text-[10px] font-mono text-blue-300">Swapping</div>
                        </div>
                      </div>
                    ) : (
                      <div className="px-2.5 py-2 rounded bg-[#10131a] border border-white/[0.08] text-[11px] text-[#9aa3b2]">
                        Keep Original
                      </div>
                    )}
                  </div>
                </div>

                {/* Quick Replacement Selector Strip */}
                <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setDraftMap((prev) => ({ ...prev, [face.slotIndex]: null }))
                    }
                    className={`px-2.5 py-1.5 rounded text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                      !selectedId
                        ? 'bg-[#262b38] border-white/40 text-white'
                        : 'bg-[#10131a] border-white/[0.07] text-[#9aa3b2] hover:text-white'
                    }`}
                  >
                    Keep Original
                  </button>

                  {customPortraits.map((custom) => {
                    const isPicked = selectedId === custom.id;
                    return (
                      <button
                        key={custom.id}
                        type="button"
                        onClick={() =>
                          setDraftMap((prev) => ({ ...prev, [face.slotIndex]: custom.id }))
                        }
                        className={`flex items-center gap-1.5 pl-1 pr-2 py-1 rounded text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                          isPicked
                            ? 'bg-blue-600/25 border-blue-400 text-white'
                            : 'bg-[#10131a] border-white/[0.07] text-[#d1d6e0] hover:border-white/25'
                        }`}
                      >
                        <img
                          src={custom.url}
                          alt={custom.name}
                          referrerPolicy="no-referrer"
                          className="w-5 h-5 rounded-sm object-cover object-top shrink-0"
                        />
                        <span className="max-w-[76px] truncate">{custom.name}</span>
                        {isPicked && <Check className="w-3 h-3 text-blue-300 shrink-0" />}
                      </button>
                    );
                  })}

                  {PRESET_FACES.map((preset) => {
                    const isPicked = selectedId === preset.id;
                    const firstName = preset.name.split(' ')[0];
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          setDraftMap((prev) => ({ ...prev, [face.slotIndex]: preset.id }))
                        }
                        className={`flex items-center gap-1.5 pl-1 pr-2 py-1 rounded text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                          isPicked
                            ? 'bg-blue-600/25 border-blue-400 text-white'
                            : 'bg-[#10131a] border-white/[0.07] text-[#d1d6e0] hover:border-white/25'
                        }`}
                      >
                        {!failedImgs[`preset-${preset.id}`] ? (
                          <img
                            src={preset.imageUrl}
                            alt={firstName}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedImgs((p) => ({ ...p, [`preset-${preset.id}`]: true }))
                            }
                            className="w-5 h-5 rounded-sm object-cover object-top shrink-0"
                          />
                        ) : (
                          <User className="w-4 h-4 text-[#7e8796]" />
                        )}
                        <span>{firstName}</span>
                        {isPicked && <Check className="w-3 h-3 text-blue-300 shrink-0" />}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    disabled={isUploadingThis}
                    onClick={() => {
                      uploadTargetSlotRef.current = face.slotIndex;
                      fileInputRef.current?.click();
                    }}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[11px] font-medium bg-[#1d222e] hover:bg-[#272d3d] border border-white/[0.14] text-white transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-blue-300 shrink-0" />
                    <span>{isUploadingThis ? 'Loading...' : 'Upload Photo'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-white/[0.08] bg-[#0b0d12] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              const cleared: Record<number, string | null> = {};
              for (const f of extractedFaces) cleared[f.slotIndex] = null;
              setDraftMap(cleared);
            }}
            className="px-3 py-1.5 rounded text-xs text-[#9aa3b2] hover:text-white border border-white/[0.08] hover:border-white/[0.18] transition-colors cursor-pointer whitespace-nowrap"
          >
            Keep All Original
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded text-xs font-medium text-[#b5bcc9] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onApply(draftMap)}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded text-xs font-semibold bg-[#f2f4f8] hover:bg-white text-[#0b0d11] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {assignedCount > 0
                  ? `Apply & Swap (${assignedCount})`
                  : 'Continue Original'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
