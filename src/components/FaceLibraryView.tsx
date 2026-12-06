import React, { useEffect, useState, useRef } from 'react';
import { AlertCircle, CheckCircle2, ImagePlus, Sparkles, Trash2, User } from 'lucide-react';
import { AiServerClient, type PortraitAuditResponse } from '../engine/aiServerClient';
import { analyzePortraitQuality, type PortraitQualityReport } from '../engine/faceQualityAnalyzer';

interface FaceLibraryViewProps {
  portraits: Array<{ id: string; name: string; url: string; createdAt?: number }>;
  onAddPortrait: (file: File) => void;
  onDeletePortrait: (id: string) => void;
}

export const FaceLibraryView: React.FC<FaceLibraryViewProps> = ({
  portraits,
  onAddPortrait,
  onDeletePortrait,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [reports, setReports] = useState<Record<string, PortraitQualityReport>>({});
  const [analyzingIds, setAnalyzingIds] = useState<Record<string, boolean>>({});
  const [aiAudits, setAiAudits] = useState<Record<string, PortraitAuditResponse>>({});
  const [aiAuditingIds, setAiAuditingIds] = useState<Record<string, boolean>>({});
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    for (const p of portraits) {
      if (!reports[p.id] && !analyzingIds[p.id]) {
        setAnalyzingIds((prev) => ({ ...prev, [p.id]: true }));
        analyzePortraitQuality(p.url)
          .then((rep) => {
            setReports((prev) => ({ ...prev, [p.id]: rep }));
          })
          .finally(() => {
            setAnalyzingIds((prev) => ({ ...prev, [p.id]: false }));
          });
      }
    }
  }, [portraits, reports, analyzingIds]);

  const handleRunAiAudit = async (portrait: { id: string; url: string }) => {
    setAiError(null);
    setAiAuditingIds((prev) => ({ ...prev, [portrait.id]: true }));
    try {
      const result = await AiServerClient.auditPortrait(portrait.url);
      setAiAudits((prev) => ({ ...prev, [portrait.id]: result }));
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Server AI portrait audit failed');
    } finally {
      setAiAuditingIds((prev) => ({ ...prev, [portrait.id]: false }));
    }
  };

  return (
    <div className="flex-1 overflow-y-auto studio-scroll p-4 sm:p-8 space-y-6 bg-[#090a0d]">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-bold text-white tracking-tight">Face Library</h1>
          <p className="text-xs text-[#8b93a2] mt-0.5">
            Manage your secure reference face portraits with live landmark confidence checks and server-side AI vision auditing.
          </p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onAddPortrait(file);
            e.target.value = '';
          }}
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="flex items-center gap-2 px-3.5 py-2 rounded text-xs font-semibold bg-[#f2f4f8] hover:bg-white text-[#0b0d11] transition-colors cursor-pointer"
        >
          <ImagePlus className="w-4 h-4" />
          <span>Upload Reference Face</span>
        </button>
      </div>

      {aiError && (
        <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/30 text-xs text-red-200 flex items-center justify-between gap-3">
          <span>{aiError}</span>
          <button
            type="button"
            onClick={() => setAiError(null)}
            className="text-red-300 hover:text-white underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {portraits.length === 0 ? (
        <div className="p-12 text-center border border-white/[0.08] rounded-lg bg-[#0e1015] space-y-3">
          <User className="w-8 h-8 text-[#6d7583] mx-auto" />
          <div className="text-xs font-medium text-white">No reference faces saved yet</div>
          <p className="text-xs text-[#7e8796] max-w-sm mx-auto">
            Upload clear front-facing portrait photos to build your secure local face library.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {portraits.map((p) => {
            const rep = reports[p.id];
            const isAnalyzing = analyzingIds[p.id];
            const aiAudit = aiAudits[p.id];
            const isAiAuditing = Boolean(aiAuditingIds[p.id]);

            return (
              <div
                key={p.id}
                className="group rounded-lg border border-white/[0.08] bg-[#0e1015] overflow-hidden flex flex-col justify-between"
              >
                <div className="aspect-[4/3] w-full bg-[#141822] overflow-hidden relative flex items-center justify-center">
                  <img src={p.url} alt={p.name} className="w-full h-full object-cover object-top" />

                  {/* Quality Check Overlay Badge */}
                  <div className="absolute top-2 left-2">
                    {isAnalyzing ? (
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-black/70 backdrop-blur-sm text-blue-300 border border-blue-500/30">
                        Auditing...
                      </span>
                    ) : rep ? (
                      <span
                        className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono backdrop-blur-sm border tabular-nums ${
                          rep.status === 'optimal'
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                            : rep.status === 'warning'
                              ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                              : 'bg-red-500/20 text-red-300 border-red-500/40'
                        }`}
                      >
                        {rep.status === 'optimal' ? (
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <AlertCircle className="w-3 h-3 text-amber-400" />
                        )}
                        <span>{rep.score}% Quality</span>
                      </span>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    onClick={() => onDeletePortrait(p.id)}
                    aria-label="Delete portrait"
                    className="absolute top-2 right-2 p-1.5 rounded bg-black/60 hover:bg-red-500/85 text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="p-3 space-y-2.5 flex-1 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-1">
                      <div className="text-xs font-medium text-white truncate">{p.name}</div>
                      <div className="text-[10px] font-mono text-[#7e8796] tabular-nums shrink-0">
                        {new Date(p.createdAt || Date.now()).toLocaleDateString()}
                      </div>
                    </div>

                    {rep && (
                      <div className="pt-2 border-t border-white/[0.06] text-[10px] text-[#8b93a2] leading-snug">
                        <div className="flex items-center justify-between">
                          <span>Lighting: {rep.lighting}</span>
                          <span>Confidence: {rep.confidence}</span>
                        </div>
                        <p className="mt-1 text-[#6d7583] truncate" title={rep.message}>
                          {rep.message}
                        </p>
                      </div>
                    )}

                    {aiAudit && (
                      <div className="p-2 rounded bg-[#141923] border border-sky-500/25 text-[10px] space-y-1">
                        <div className="flex items-center justify-between font-mono text-sky-300 tabular-nums">
                          <span>AI Vision Score</span>
                          <span>{aiAudit.suitabilityScore}%</span>
                        </div>
                        <div className="text-[#a3abb8]">
                          {aiAudit.lightingQuality} · {aiAudit.poseAssessment}
                        </div>
                        <p className="text-[#8b93a2] leading-snug">{aiAudit.recommendation}</p>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isAiAuditing}
                    onClick={() => void handleRunAiAudit(p)}
                    className="w-full py-1.5 px-2.5 rounded bg-[#151820] hover:bg-[#1e2330] border border-white/[0.08] text-[11px] font-medium text-sky-300 transition-colors cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Sparkles className={`w-3 h-3 ${isAiAuditing ? 'animate-pulse' : ''}`} />
                    <span>{isAiAuditing ? 'Running AI Vision...' : 'AI Deep Audit'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
