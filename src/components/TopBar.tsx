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
    <header className="h-14 border-b border-white/[0.08] bg-[#0e1117] px-6 flex items-center justify-between gap-8 shrink-0">
      {/* Zone 1: Single text element wordmark */}
      <a
        href="#studio"
        onClick={(e) => {
          e.preventDefault();
          onResetWorkspaceFocus();
        }}
        className="font-display text-lg font-semibold tracking-tight text-[#f4f6fa] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-sm"
      >
        चरित्र बदलो चेहरा नहीं
      </a>

      {/* Zone 2: Clean single-line text navigation links */}
      <nav aria-label="Primary" className="hidden md:flex items-center gap-7 text-sm font-medium text-[#9aa3b2]">
        <button
          type="button"
          onClick={onResetWorkspaceFocus}
          className="hover:text-[#f4f6fa] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-sm"
        >
          Studio
        </button>
        <button
          type="button"
          onClick={onFocusFaceLibrary}
          className="hover:text-[#f4f6fa] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-sm"
        >
          Face Library
        </button>
        <button
          type="button"
          onClick={() => onOpenModal('spec')}
          className="hover:text-[#f4f6fa] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-sm"
        >
          Export Spec
        </button>
        <button
          type="button"
          onClick={() => onOpenModal('privacy')}
          className="hover:text-[#f4f6fa] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-sm"
        >
          Privacy
        </button>
      </nav>

      {/* Zone 3: Single primary action */}
      <div className="shrink-0">
        <button
          type="button"
          onClick={onPrimaryAction}
          disabled={isExporting}
          className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:bg-blue-600/40 disabled:text-white/60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          {isExporting ? 'Rendering...' : hasSeekableVideo ? 'Export Video' : 'Upload Video'}
        </button>
      </div>
    </header>
  );
};
