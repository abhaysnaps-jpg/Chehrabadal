import React from 'react';
import { CheckCircle2, ShieldAlert, Sparkles, X } from 'lucide-react';

interface ConsentModalProps {
  open: boolean;
  onConsentGiven: () => void;
  onCancel: () => void;
}

export const ConsentModal: React.FC<ConsentModalProps> = ({
  open,
  onConsentGiven,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 select-none"
      onClick={onCancel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[#0e1015] border border-white/[0.12] rounded-md shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-5 h-5 text-amber-400" />
            <h3 className="font-display text-sm font-semibold text-white tracking-tight">
              Consent & Safety Verification
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close consent modal"
            className="p-1 rounded text-[#8b93a2] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs text-[#c4cad6] leading-relaxed">
          <p>
            To ensure responsible and safe AI generation, the Universal AI Face Engine enforces strict ethical standards:
          </p>

          <div className="space-y-2.5">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>You confirm you have explicit consent or rights to use the uploaded reference face and target media.</span>
            </div>
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>Non-consensual intimate imagery and deceptive impersonation are strictly prohibited and blocked.</span>
            </div>
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>All reference assets are processed locally in your browser session or secure memory.</span>
            </div>
          </div>

          <div className="pt-2 text-[11px] text-[#7e8796]">
            By proceeding, you agree to comply with our AI safety policies and terms of service.
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#0b0d12] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 rounded text-xs font-medium text-[#9aa3b2] hover:text-white transition-colors cursor-pointer"
          >
            Decline
          </button>
          <button
            type="button"
            onClick={onConsentGiven}
            className="flex items-center gap-1.5 px-4 py-2 rounded text-xs font-semibold bg-[#f2f4f8] hover:bg-white text-[#0b0d11] transition-colors cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Confirm & Proceed</span>
          </button>
        </div>
      </div>
    </div>
  );
};
