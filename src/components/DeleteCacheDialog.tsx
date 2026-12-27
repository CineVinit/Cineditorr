import React, { useEffect, useState } from 'react';
import { Trash2, ShieldCheck, AlertTriangle, X, RefreshCw, CheckCircle2 } from 'lucide-react';
import { DeleteCacheAction } from '../desktop/tauriBridge';
import {
  CleanupExecutionSummary,
  CleanupPreviewSummary,
  MediaCachePreferences,
  MediaCacheRuntimeContext,
  executeMediaCacheCleanup,
  formatBytes,
  previewMediaCacheCleanup,
} from '../engine/mediaCacheManager';

interface DeleteCacheDialogProps {
  prefs: MediaCachePreferences;
  runtimeContext: MediaCacheRuntimeContext;
  onCleanupComplete: (result: CleanupExecutionSummary) => void;
  onClose: () => void;
}

const CLEANUP_OPTIONS: Array<{
  id: DeleteCacheAction;
  label: string;
  desc: string;
}> = [
  {
    id: 'unused',
    label: 'Delete unused cache files',
    desc: 'Removes positively identified cache files not currently referenced by active clips.',
  },
  {
    id: 'expired',
    label: 'Delete expired cache files',
    desc: 'Removes cache entries older than your configured expiration age and stale temp files.',
  },
  {
    id: 'thumbnails',
    label: 'Clear thumbnail cache',
    desc: 'Removes cached video/image thumbnail strips. Originals remain untouched.',
  },
  {
    id: 'waveforms',
    label: 'Clear waveform cache',
    desc: 'Removes cached audio waveform peak files. They regenerate automatically on reopen.',
  },
  {
    id: 'preview',
    label: 'Clear preview render cache',
    desc: 'Removes timeline preview, decoded frame, and background render caches.',
  },
  {
    id: 'all',
    label: 'Clear all safely removable cache files',
    desc: 'Removes every non-active CineEditor cache file across all 7 categories.',
  },
];

export const DeleteCacheDialog: React.FC<DeleteCacheDialogProps> = ({
  prefs,
  runtimeContext,
  onCleanupComplete,
  onClose,
}) => {
  const [selectedAction, setSelectedAction] = useState<DeleteCacheAction>('unused');
  const [preview, setPreview] = useState<CleanupPreviewSummary | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CleanupExecutionSummary | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingPreview(true);
    setResult(null);
    previewMediaCacheCleanup(selectedAction, prefs, runtimeContext)
      .then((res) => {
        if (active) setPreview(res);
      })
      .finally(() => {
        if (active) setLoadingPreview(false);
      });
    return () => {
      active = false;
    };
  }, [selectedAction, prefs, runtimeContext]);

  const handleConfirmDelete = async () => {
    setRunning(true);
    try {
      const res = await executeMediaCacheCleanup(selectedAction, prefs, runtimeContext);
      setResult(res);
      onCleanupComplete(res);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-xl bg-[#13121e] border border-[#2f2a4a] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-3.5 border-b border-[#252238] bg-[#100f1a] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-[#a78bfa]" />
            <h3 className="text-[14px] font-semibold text-[#f7f6fc]">Delete Media Cache Files</h3>
          </div>
          <button
            onClick={onClose}
            className="text-[#8e87b0] hover:text-white"
            aria-label="Close delete cache dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-[12px]">
          {/* Operation Picker */}
          <div className="space-y-1.5">
            {CLEANUP_OPTIONS.map((opt) => {
              const active = selectedAction === opt.id;
              return (
                <label
                  key={opt.id}
                  className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#7c3aed]/18 border-[#8b5cf6] text-white'
                      : 'bg-[#171525] border-[#26223c] text-[#cbc4ea] hover:border-[#423a68]'
                  }`}
                >
                  <input
                    type="radio"
                    name="delete-cache-action"
                    checked={active}
                    onChange={() => setSelectedAction(opt.id)}
                    className="mt-0.5 accent-[#7c3aed]"
                  />
                  <div>
                    <div className="text-[11.5px] font-semibold">{opt.label}</div>
                    <div className="text-[10px] text-[#9b93bf] mt-0.5">
                      {opt.id === 'expired'
                        ? `Removes cache entries older than ${prefs.maxAgeDays} days and orphaned temp files.`
                        : opt.desc}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>

          {/* Live Dry-Run Recovery Preview */}
          <div className="rounded-lg bg-[#100f1a] border border-[#27233d] p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#f3f1fc]">Estimated Recovery</span>
              {loadingPreview && <RefreshCw className="w-3.5 h-3.5 text-[#a78bfa] animate-spin" />}
            </div>
            {preview ? (
              <div className="grid grid-cols-3 gap-2 text-[10px]">
                <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                  <div className="text-[#8e87b0]">Recoverable</div>
                  <div className="font-mono text-[#ddd6fe] text-[12px]">
                    {formatBytes(preview.recoverableBytes)}
                  </div>
                </div>
                <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                  <div className="text-[#8e87b0]">Items</div>
                  <div className="font-mono text-white text-[12px]">{preview.fileCount}</div>
                </div>
                <div className="rounded bg-[#171525] border border-[#26223c] px-2.5 py-1.5">
                  <div className="text-[#8e87b0]">Protected</div>
                  <div className="font-mono text-emerald-300 text-[12px]">
                    {preview.skippedInUseCount} in use
                  </div>
                </div>
              </div>
            ) : null}
            {preview && preview.skippedUnknownCount > 0 && (
              <div className="flex items-center gap-1.5 text-[10px] text-amber-200">
                <AlertTriangle className="w-3 h-3 shrink-0" />
                <span>
                  {preview.skippedUnknownCount} unrecognized file(s) inside the folder will be left untouched.
                </span>
              </div>
            )}
          </div>

          {/* Safety Guarantee */}
          <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-3 flex items-start gap-2 text-[10.5px] text-emerald-100 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Original video, audio, and image files, `.cineproj` project files, unsaved edits, and active timeline files are strictly protected and will never be deleted. Files locked or in use are skipped safely.
            </span>
          </div>

          {result && (
            <div className="rounded-lg bg-[#19172a] border border-[#3a335c] p-3 space-y-1 text-[11px]">
              <div className="flex items-center gap-1.5 text-emerald-300 font-semibold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>
                  Removed {result.deletedCount} item(s) ({formatBytes(result.deletedBytes)} freed)
                </span>
              </div>
              {result.skippedInUseCount > 0 && (
                <div className="text-[10px] text-[#b4add6]">
                  Skipped {result.skippedInUseCount} file(s) currently in use or protected.
                </div>
              )}
              {result.errors.length > 0 && (
                <div className="text-[10px] text-amber-300">
                  {result.errors.length} item(s) could not be deleted and were logged safely.
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-[#252238] bg-[#100f1a] flex items-center justify-end gap-2">
          <button
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[12px] text-[#ece9f8]"
          >
            {result ? 'Close' : 'Cancel'}
          </button>
          {!result && (
            <button
              onClick={() => void handleConfirmDelete()}
              disabled={running || loadingPreview}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[12px] font-semibold disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {running ? 'Deleting...' : 'Confirm Delete'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
