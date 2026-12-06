import React from 'react';

export type ModalTopic = 'spec' | 'privacy' | null;

interface TopBarProps {
  hasSeekableVideo: boolean;
  isExporting: boolean;
  onPrimaryAction: () => void;
  onFocusFaceLibrary: () => void;
  onOpenModal: (topic: Exclude<ModalTopic, null>) => void;
  onResetWorkspaceFocus: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  hasSeekableVideo,
  isExporting,
  onPrimaryAction,
  onFocusFaceLibrary,
  onOpenModal,
  onResetWorkspaceFocus,
}) => {
  return (
    <header className="h-12 border-b border-white/[0.07] bg-[#0c0e12] px-3.5 sm:px-5 flex items-center justify-between gap-3 sm:gap-8 shrink-0">
      {/* Zone 1: Single text element wordmark */}
      <a
        href="#studio"
        onClick={(e) => {
          e.preventDefault();
          onResetWorkspaceFocus();
        }}
        className="font-display text-sm sm:text-[15px] font-semibold tracking-tight text-[#f4f6fa] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-sm"
      >
        चरित्र बदलो चेहरा नहीं
      </a>

      {/* Zone 2: Clean single-line text navigation links */}
      <nav aria-label="Primary" className="hidden md:flex items-center gap-7 text-xs font-medium text-[#8b93a2]">
        <button
          type="button"
          onClick={onResetWorkspaceFocus}
          className="hover:text-[#f4f6fa] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Studio
        </button>
        <button
          type="button"
          onClick={onFocusFaceLibrary}
          className="hover:text-[#f4f6fa] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Portraits
        </button>
        <button
          type="button"
          onClick={() => onOpenModal('spec')}
          className="hover:text-[#f4f6fa] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Export Spec
        </button>
        <button
          type="button"
          onClick={() => onOpenModal('privacy')}
          className="hover:text-[#f4f6fa] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Privacy
        </button>
      </nav>

      {/* Zone 3: Single restrained primary CTA */}
      <div className="shrink-0">
        <button
          type="button"
          onClick={onPrimaryAction}
          disabled={isExporting}
          className="px-3.5 py-1.5 text-xs font-semibold text-[#0b0d11] bg-[#f2f4f8] hover:bg-white disabled:bg-white/25 disabled:text-white/50 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isExporting ? 'Rendering...' : hasSeekableVideo ? 'Export Video' : 'Open Video'}
        </button>
      </div>
    </header>
  );
};
