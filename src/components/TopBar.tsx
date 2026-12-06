import React from 'react';
import { Sparkles } from 'lucide-react';

export type StudioTab = 'dashboard' | 'photo' | '3d' | 'video' | 'library' | 'history' | 'settings';
export type ModalTopic = 'spec' | 'privacy' | null;

interface TopBarProps {
  activeTab: StudioTab;
  onChangeTab: (tab: StudioTab) => void;
  hasSeekableVideo: boolean;
  isExporting: boolean;
  onPrimaryAction: () => void;
  onOpenModal: (topic: Exclude<ModalTopic, null>) => void;
  onRunAutopilot: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onChangeTab,
  hasSeekableVideo,
  isExporting,
  onPrimaryAction,
  onOpenModal,
  onRunAutopilot,
}) => {
  return (
    <header className="h-12 border-b border-white/[0.07] bg-[#0c0e12] px-3.5 sm:px-5 flex items-center justify-between gap-3 sm:gap-6 shrink-0 select-none">
      {/* Zone 1: Proportional Geometric Emblem + swappy.fappy Wordmark */}
      <button
        type="button"
        onClick={() => onChangeTab('dashboard')}
        className="font-display text-sm sm:text-[15px] font-semibold tracking-tight text-[#f4f6fa] whitespace-nowrap shrink-0 hover:text-white transition-colors cursor-pointer flex items-center gap-2.5"
      >
        <svg
          width="24"
          height="24"
          viewBox="0 0 32 32"
          fill="none"
          aria-hidden="true"
          className="shrink-0"
        >
          <rect x="2" y="2" width="28" height="28" rx="7" fill="#151924" stroke="rgba(255,255,255,0.16)" strokeWidth="1.5" />
          <path d="M16 7L24 11.6V20.4L16 25L8 20.4V11.6L16 7Z" stroke="#E2E8F0" strokeWidth="1.75" strokeLinejoin="round" />
          <path d="M16 7V16M16 16L24 11.6M16 16L8 11.6M16 16V25" stroke="#60A5FA" strokeWidth="1.5" strokeLinejoin="round" />
          <circle cx="16" cy="16" r="2.2" fill="#F8FAFC" />
        </svg>
        <span>swappy.fappy</span>
      </button>

      {/* Zone 2: Navigation Links */}
      <nav aria-label="Primary" className="hidden lg:flex items-center gap-5 text-xs font-medium text-[#8b93a2]">
        <button
          type="button"
          onClick={() => onChangeTab('dashboard')}
          className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'dashboard' ? 'text-white underline underline-offset-4' : ''
          }`}
        >
          Dashboard
        </button>
        <button
          type="button"
          onClick={() => onChangeTab('photo')}
          className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'photo' ? 'text-white underline underline-offset-4' : ''
          }`}
        >
          Photo Studio
        </button>
        <button
          type="button"
          onClick={() => onChangeTab('3d')}
          className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === '3d' ? 'text-white underline underline-offset-4' : ''
          }`}
        >
          3D Studio
        </button>
        <button
          type="button"
          onClick={() => onChangeTab('video')}
          className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'video' ? 'text-white underline underline-offset-4' : ''
          }`}
        >
          Video Studio
        </button>
        <button
          type="button"
          onClick={() => onChangeTab('library')}
          className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'library' ? 'text-white underline underline-offset-4' : ''
          }`}
        >
          Face Library
        </button>
        <button
          type="button"
          onClick={() => onChangeTab('history')}
          className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'history' ? 'text-white underline underline-offset-4' : ''
          }`}
        >
          History
        </button>
        <button
          type="button"
          onClick={() => onChangeTab('settings')}
          className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'settings' ? 'text-white underline underline-offset-4' : ''
          }`}
        >
          Settings
        </button>
      </nav>

      {/* Zone 3: Primary Action & Autopilot */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onRunAutopilot}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
          title="Autopilot AI: Automatically detect faces and process them with zero manual settings"
        >
          <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
          <span>Autopilot AI</span>
        </button>

        <button
          type="button"
          onClick={onPrimaryAction}
          disabled={isExporting}
          className="px-3.5 py-1.5 text-xs font-semibold text-[#0b0d11] bg-[#f2f4f8] hover:bg-white disabled:bg-white/25 disabled:text-white/50 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isExporting ? 'Rendering...' : hasSeekableVideo ? 'Export Video' : 'Launch Studio'}
        </button>
      </div>
    </header>
  );
};
