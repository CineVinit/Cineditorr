import React, { useRef } from 'react';
import { X, Upload, CheckCircle2, AlertCircle } from 'lucide-react';
import { MediaAsset } from '../types/editor';

interface RelinkModalProps {
  media: MediaAsset[];
  onRelinkFiles: (files: FileList) => void;
  onClose: () => void;
}

export const RelinkModal: React.FC<RelinkModalProps> = ({ media, onRelinkFiles, onClose }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const missing = media.filter((m) => m.missing);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-md max-h-[88vh] flex flex-col rounded-lg bg-[#141820] border border-[#272e3c] shadow-2xl overflow-hidden">
        <div className="shrink-0 px-5 py-3.5 border-b border-[#232936] flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-white">Relink Local Media</h2>
          <button
            onClick={onClose}
            className="text-[#8892a4] hover:text-white"
            aria-label="Close relink dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-4">
          <p className="text-[12px] text-[#9aa4b5] leading-relaxed">
            Your timeline, edits, effects, and keyframes were restored. Select the original local files so CineEditor can reconnect them (files matched by name).
          </p>

          <div className="max-h-56 overflow-y-auto overscroll-contain pr-1 space-y-1.5">
            {media
              .filter((m) => m.kind !== 'color')
              .map((asset) => (
                <div
                  key={asset.id}
                  className="px-3 py-2 rounded-md bg-[#0f1218] border border-[#222835] flex items-center justify-between gap-2 text-[12px]"
                >
                  <span className="truncate text-[#e6eaf2]">{asset.name}</span>
                  {asset.missing ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#fca5a5] shrink-0">
                      <AlertCircle className="w-3 h-3" /> Missing
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#4ade80] shrink-0">
                      <CheckCircle2 className="w-3 h-3" /> Linked
                    </span>
                  )}
                </div>
              ))}
          </div>

          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onRelinkFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />
          <button
            onClick={() => inputRef.current?.click()}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-md bg-[#0ea5e9] hover:bg-[#38bdf8] text-[#071018] text-[12px] font-semibold"
          >
            <Upload className="w-4 h-4" />
            Select Original Media Files ({missing.length} remaining)
          </button>
        </div>

        <div className="shrink-0 px-5 py-3 border-t border-[#232936] flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-md bg-[#1c212b] hover:bg-[#252c39] text-[#cbd2df] text-[12px] font-medium"
          >
            {missing.length === 0 ? 'Continue Editing' : 'Skip for Now'}
          </button>
        </div>
      </div>
    </div>
  );
};
