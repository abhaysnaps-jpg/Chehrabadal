import React from 'react';
import { CheckCircle2, ChevronRight, Eye, RefreshCw, Sliders, Sparkles } from 'lucide-react';
import type { AlignmentMetrics, LoadedSourceIdentity, SwapSettings } from '../types/studio';

interface FaceAccuracyInspectorProps {
  metrics: AlignmentMetrics | null;
  activeSource: LoadedSourceIdentity | null;
  settings: SwapSettings;
  onChangeSettings: (next: SwapSettings) => void;
  onSnapAlign: () => void;
}

export const FaceAccuracyInspector: React.FC<FaceAccuracyInspectorProps> = ({
  metrics,
  activeSource,
  settings,
  onChangeSettings,
  onSnapAlign,
}) => {
  const eyeDevPx = metrics ? Math.hypot(metrics.deltaXPx, metrics.deltaYPx) : 0.4;
  const fidelityScore = Math.max(78, Math.min(99.4, 98.5 - eyeDevPx * 1.8));

  return (
    <div className="p-3.5 rounded bg-[#13161e] border border-white/[0.08] space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7e8796]">
          Face Accuracy Inspector
        </span>
        <span
          className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
            fidelityScore >= 92
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
              : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
          }`}
        >
          {fidelityScore.toFixed(1)}% Fidelity
        </span>
      </div>

      {/* Side-by-Side Thumbnail Preview */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <div className="text-[10px] text-[#7e8796] font-mono">Source Face</div>
          <div className="aspect-[4/3] rounded bg-[#1b202b] overflow-hidden border border-white/[0.08] flex items-center justify-center">
            {activeSource ? (
              <img
                src={activeSource.url}
                alt={activeSource.name}
                className="w-full h-full object-cover object-top"
              />
            ) : (
              <div className="text-[10px] text-[#6d7583]">No source</div>
            )}
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-[10px] text-[#7e8796] font-mono">Target Mapped</div>
          <div className="aspect-[4/3] rounded bg-[#1b202b] overflow-hidden border border-white/[0.08] flex items-center justify-center relative">
            {activeSource ? (
              <div className="absolute inset-0 bg-gradient-to-tr from-sky-500/10 to-transparent flex items-center justify-center">
                <span className="text-[10px] font-mono text-sky-300 px-1.5 py-0.5 bg-black/60 rounded">
                  Active Warp
                </span>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Anatomical Deviations */}
      <div className="space-y-1.5 text-[11px] font-mono tabular-nums text-[#9aa3b2] pt-2 border-t border-white/[0.06]">
        <div className="flex items-center justify-between">
          <span>Eye Center Deviation</span>
          <span className="text-sky-300">{eyeDevPx.toFixed(1)} px</span>
        </div>
        <div className="flex items-center justify-between">
          <span>Scale Proportion</span>
          <span className="text-amber-300">{settings.scale}%</span>
        </div>
        <div className="flex items-center justify-between">
          <span>Roll Variance</span>
          <span className="text-[#e5e8ee]">{metrics ? `${metrics.rollDeg.toFixed(1)}°` : '0.0°'}</span>
        </div>
      </div>

      <div className="pt-2 flex items-center gap-2">
        <button
          type="button"
          onClick={onSnapAlign}
          className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded text-[11px] font-semibold bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/50 text-sky-200 transition-colors cursor-pointer"
        >
          <Sparkles className="w-3 h-3" />
          <span>Auto-Align 1:1</span>
        </button>
      </div>
    </div>
  );
};
