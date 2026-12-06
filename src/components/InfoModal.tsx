import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type { ModalTopic } from './TopBar';

interface InfoModalProps {
  topic: ModalTopic;
  onClose: () => void;
}

export const InfoModal: React.FC<InfoModalProps> = ({ topic, onClose }) => {
  useEffect(() => {
    if (!topic) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [topic, onClose]);

  if (!topic) return null;

  const isSpec = topic === 'spec';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="info-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-[#131720] border border-white/[0.1] rounded-lg p-6 text-[#e6eaf2]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-white/[0.08]">
          <div>
            <h2 id="info-modal-title" className="font-display text-lg font-semibold text-white">
              {isSpec ? 'Unlimited Video Export Specifications' : 'On-Device Processing & Privacy'}
            </h2>
            <p className="text-xs text-[#9aa3b2] mt-1">
              {isSpec
                ? 'Local WebGL2 GPU rendering with zero server upload or duration restrictions'
                : 'Your videos and source portraits never leave this browser session'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-2 text-[#9aa3b2] hover:text-white rounded-md hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isSpec ? (
          <div className="mt-5 space-y-4 text-sm text-[#c7cdd9] leading-relaxed">
            <div className="grid grid-cols-2 gap-4 py-3 border-b border-white/[0.06]">
              <div>
                <div className="text-xs text-[#8b95a5]">Maximum Video Duration</div>
                <div className="font-mono text-sm text-white mt-0.5 tabular-nums">Unlimited</div>
              </div>
              <div>
                <div className="text-xs text-[#8b95a5]">File Size Limit</div>
                <div className="font-mono text-sm text-white mt-0.5 tabular-nums">Disk-streamed (No Upload)</div>
              </div>
              <div>
                <div className="text-xs text-[#8b95a5]">Face Mesh Tracking</div>
                <div className="font-mono text-sm text-white mt-0.5 tabular-nums">468 Landmarks · 4 Faces Max</div>
              </div>
              <div>
                <div className="text-xs text-[#8b95a5]">Output Containers</div>
                <div className="font-mono text-sm text-white mt-0.5 tabular-nums">WebM (VP9/VP8) · MP4 (H.264)</div>
              </div>
            </div>

            <p>
              Videos are streamed directly from local storage via browser object URLs and decoded
              frame-by-frame into a WebGL2 shader pipeline. Because nothing is uploaded to a remote
              queue, clips of 10 seconds, 45 minutes, or 3 hours render without artificial minute caps.
            </p>
            <p>
              Use <strong className="text-white font-medium">Audio-Synced (1×)</strong> when you
              want the original audio track muxed into the export, or{' '}
              <strong className="text-white font-medium">Frame-Accurate</strong> for silent
              step-by-step rendering without dropped frames on high-resolution footage.
            </p>
          </div>
        ) : (
          <div className="mt-5 space-y-4 text-sm text-[#c7cdd9] leading-relaxed">
            <p>
              चरित्र बदलो चेहरा नहीं executes facial landmark detection, Delaunay mesh warping, skin-tone color
              transfer, and video encoding locally inside your browser using WebAssembly and WebGL2.
            </p>
            <p>
              Neither your uploaded video files, live webcam feed, nor source face portraits are
              transmitted to external servers or stored in cloud databases. Closing or refreshing the
              tab immediately releases all temporary object URLs from memory.
            </p>
          </div>
        )}

        <div className="mt-6 pt-4 border-t border-white/[0.08] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
