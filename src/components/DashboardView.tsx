import React from 'react';
import { Box, Film, Image as ImageIcon, Sparkles, User, Video } from 'lucide-react';
import type { StoredRenderHistoryItem } from '../engine/faceLibraryStorage';

interface DashboardViewProps {
  onNavigateTab: (tab: 'dashboard' | 'photo' | '3d' | 'video' | 'library' | 'history' | 'settings') => void;
  renderHistory: StoredRenderHistoryItem[];
  portraitCount: number;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onNavigateTab,
  renderHistory,
  portraitCount,
}) => {
  const recentItems = renderHistory.slice(0, 4);

  return (
    <div className="flex-1 overflow-y-auto studio-scroll p-4 sm:p-8 space-y-8 bg-[#090a0d]">
      {/* Hero Banner */}
      <div className="relative rounded-lg overflow-hidden border border-white/[0.08] bg-gradient-to-r from-[#141822] via-[#0f121a] to-[#090a0d] p-6 sm:p-10 flex flex-col justify-between">
        <div className="max-w-2xl space-y-3">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-blue-500/10 border border-blue-500/25 text-blue-300 text-[11px] font-mono">
            <Sparkles className="w-3 h-3" />
            <span>swappy.fappy Studio</span>
          </div>
          <h1 className="font-display text-2xl sm:text-4xl font-bold text-white tracking-tight">
            AI Face Swap & Image-to-3D Reconstruction
          </h1>
          <p className="text-xs sm:text-sm text-[#9aa3b2] leading-relaxed">
            Photorealistic WebGL2 face replacement, universal any-format Image-to-3D conversion with GLB/OBJ export, and multi-face video tracking powered by Gemini 4 Hydrogen.
          </p>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigateTab('photo')}
            className="flex items-center gap-2 px-4 py-2.5 rounded text-xs font-semibold text-[#0b0d11] bg-[#f2f4f8] hover:bg-white transition-colors cursor-pointer"
          >
            <ImageIcon className="w-4 h-4" />
            <span>Open Photo Studio</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('3d')}
            className="flex items-center gap-2 px-4 py-2.5 rounded text-xs font-medium text-white bg-[#181d28] hover:bg-[#222836] border border-white/[0.12] transition-colors cursor-pointer"
          >
            <Box className="w-4 h-4" />
            <span>Image-to-3D Studio</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('video')}
            className="flex items-center gap-2 px-4 py-2.5 rounded text-xs font-medium text-white bg-[#181d28] hover:bg-[#222836] border border-white/[0.12] transition-colors cursor-pointer"
          >
            <Video className="w-4 h-4" />
            <span>Video Studio</span>
          </button>
        </div>
      </div>

      {/* Studio Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div
          onClick={() => onNavigateTab('photo')}
          className="group p-5 rounded-lg border border-white/[0.08] bg-[#0e1015] hover:border-white/[0.2] transition-all cursor-pointer flex flex-col justify-between space-y-4"
        >
          <div>
            <div className="w-10 h-10 rounded bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-300 mb-3 group-hover:scale-105 transition-transform">
              <ImageIcon className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-semibold text-white">Photo Face Studio</h3>
            <p className="text-xs text-[#8b93a2] mt-1 leading-relaxed">
              Image-to-image face replacement with advanced skin texture integration, 3D lighting match, and brush masking.
            </p>
          </div>
          <div className="flex items-center gap-1 text-xs font-medium text-blue-300">
            <span>Launch Studio</span>
            <span>→</span>
          </div>
        </div>

        <div
          onClick={() => onNavigateTab('3d')}
          className="group p-5 rounded-lg border border-white/[0.08] bg-[#0e1015] hover:border-white/[0.2] transition-all cursor-pointer flex flex-col justify-between space-y-4"
        >
          <div>
            <div className="w-10 h-10 rounded bg-purple-500/15 border border-purple-500/30 flex items-center justify-center text-purple-300 mb-3 group-hover:scale-105 transition-transform">
              <Box className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-semibold text-white">Image-to-3D Studio</h3>
            <p className="text-xs text-[#8b93a2] mt-1 leading-relaxed">
              Convert any image format into a 3D model using AI depth relief or 468-point facial sculpting, with .GLB and .OBJ export.
            </p>
          </div>
          <div className="flex items-center gap-1 text-xs font-medium text-purple-300">
            <span>Launch Studio</span>
            <span>→</span>
          </div>
        </div>

        <div
          onClick={() => onNavigateTab('video')}
          className="group p-5 rounded-lg border border-white/[0.08] bg-[#0e1015] hover:border-white/[0.2] transition-all cursor-pointer flex flex-col justify-between space-y-4"
        >
          <div>
            <div className="w-10 h-10 rounded bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-300 mb-3 group-hover:scale-105 transition-transform">
              <Video className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-semibold text-white">Video Face Studio</h3>
            <p className="text-xs text-[#8b93a2] mt-1 leading-relaxed">
              Unlimited duration video face swapping with temporal anti-flicker smoothing, multi-face slot tracking, and audio sync.
            </p>
          </div>
          <div className="flex items-center gap-1 text-xs font-medium text-emerald-300">
            <span>Launch Studio</span>
            <span>→</span>
          </div>
        </div>
      </div>

      {/* Quick Stats & Recent Renders */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 p-5 rounded-lg border border-white/[0.08] bg-[#0e1015] space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#7e8796]">
              Recent Render History
            </h3>
            <button
              type="button"
              onClick={() => onNavigateTab('history')}
              className="text-xs font-medium text-blue-300 hover:text-blue-200 transition-colors cursor-pointer"
            >
              View All
            </button>
          </div>

          {recentItems.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6d7583]">
              No renders completed yet. Launch a studio to create your first face swap.
            </div>
          ) : (
            <div className="space-y-2">
              {recentItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between p-2.5 rounded bg-[#13161e] border border-white/[0.06]"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded overflow-hidden bg-[#1b202b] shrink-0 flex items-center justify-center">
                      {item.thumbnailUrl ? (
                        <img src={item.thumbnailUrl} alt={item.title} className="w-full h-full object-cover" />
                      ) : (
                        <Film className="w-4 h-4 text-[#7e8796]" />
                      )}
                    </div>
                    <div>
                      <div className="text-xs font-medium text-white">{item.title}</div>
                      <div className="text-[10px] font-mono text-[#7e8796] tabular-nums mt-0.5">
                        {item.mode.toUpperCase()} · {new Date(item.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-emerald-400">Completed</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-5 rounded-lg border border-white/[0.08] bg-[#0e1015] space-y-4 flex flex-col justify-between">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#7e8796] mb-3">
              Platform Status
            </h3>
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#8b93a2]">Face Intelligence</span>
                <span className="font-mono text-emerald-400">Active</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#8b93a2]">WebGL2 Pipeline</span>
                <span className="font-mono text-emerald-400">Accelerated</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#8b93a2]">Three.js 3D Viewport</span>
                <span className="font-mono text-emerald-400">Ready</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#8b93a2]">Stored Portraits</span>
                <span className="font-mono text-white tabular-nums">{portraitCount}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab('library')}
            className="w-full py-2 rounded bg-[#151820] hover:bg-[#1e222d] border border-white/[0.08] text-xs font-medium text-white transition-colors cursor-pointer flex items-center justify-center gap-1.5"
          >
            <User className="w-3.5 h-3.5" />
            <span>Manage Face Library</span>
          </button>
        </div>
      </div>
    </div>
  );
};
