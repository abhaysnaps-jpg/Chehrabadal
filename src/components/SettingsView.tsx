import React from 'react';
import { RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import type { CacheStats, SwapSettings } from '../types/studio';

interface SettingsViewProps {
  settings: SwapSettings;
  onChangeSettings: (next: SwapSettings) => void;
  cacheStats: CacheStats;
  onClearCaches: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onChangeSettings,
  cacheStats,
  onClearCaches,
}) => {
  return (
    <div className="flex-1 overflow-y-auto studio-scroll p-4 sm:p-8 space-y-8 bg-[#090a0d] max-w-4xl">
      <div>
        <h1 className="font-display text-xl font-bold text-white tracking-tight">Platform Settings</h1>
        <p className="text-xs text-[#8b93a2] mt-0.5">
          Configure rendering architecture, hardware delegates, caching, and privacy controls.
        </p>
      </div>

      <div className="space-y-6">
        {/* Architecture & Performance */}
        <div className="p-5 rounded-lg border border-white/[0.08] bg-[#0e1015] space-y-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#7e8796]">
            Rendering Architecture & Workers
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#e5e8ee]">Parallel Workers</label>
              <div className="grid grid-cols-4 gap-1 p-1 bg-[#151820] rounded border border-white/[0.06]">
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
                    className={`py-1.5 text-xs font-mono rounded-sm transition-colors cursor-pointer tabular-nums ${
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

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#e5e8ee]">Lookahead Batch Size</label>
              <div className="grid grid-cols-4 gap-1 p-1 bg-[#151820] rounded border border-white/[0.06]">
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
                    className={`py-1.5 text-xs font-mono rounded-sm transition-colors cursor-pointer tabular-nums ${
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
          </div>
        </div>

        {/* Caching & Storage */}
        <div className="p-5 rounded-lg border border-white/[0.08] bg-[#0e1015] space-y-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#7e8796]">
            Caching & Local Storage
          </h3>

          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between p-3 rounded bg-[#13161e] border border-white/[0.06]">
              <div>
                <div className="font-medium text-white">Model Weights Cache (IndexedDB)</div>
                <div className="text-[11px] text-[#7e8796] mt-0.5">
                  {cacheStats.modelCachedInDb
                    ? `${(cacheStats.modelSizeBytes / (1024 * 1024)).toFixed(1)} MB stored locally`
                    : 'Loaded in memory'}
                </div>
              </div>
              <button
                type="button"
                onClick={onClearCaches}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-200 text-xs font-medium transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Cache</span>
              </button>
            </div>
          </div>
        </div>

        {/* Privacy & Ethics */}
        <div className="p-5 rounded-lg border border-white/[0.08] bg-[#0e1015] space-y-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#7e8796]">
            Privacy, Consent & Safety
          </h3>

          <div className="space-y-3 text-xs text-[#c4cad6] leading-relaxed">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-white">Client-Side Secure Execution</div>
                <div className="text-xs text-[#8b93a2] mt-0.5">
                  Reference faces and target videos are processed locally in your browser via WebGL2 and MediaPipe. Uploaded personal assets are never transmitted to external servers or used for model training.
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
