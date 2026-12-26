import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  HardDrive,
  RefreshCw,
  Trash2,
  Play,
  Pause,
  FolderOpen,
  Settings,
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  Cpu,
} from 'lucide-react';
import {
  MediaAsset,
  ProxyPlaybackMode,
  ProxySettings,
  ProxyStatus,
} from '../types/editor';
import { formatFileSize } from '../utils/format';
import { getTotalCacheBytes } from '../engine/proxyCache';
import { estimateProxyBenefit, PROXY_PRESETS } from '../engine/proxyEngine';

interface ProxyManagerModalProps {
  media: MediaAsset[];
  settings: ProxySettings;
  queuePaused: boolean;
  onToggleQueuePaused: () => void;
  onChangePlaybackMode: (mode: ProxyPlaybackMode) => void;
  onGenerateProxy: (mediaId: string, heightOverride?: number) => void;
  onCancelProxy: (mediaId: string) => void;
  onDeleteProxy: (mediaId: string) => void;
  onGenerateAllMissing: () => void;
  onClearUnused: () => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

function statusMeta(status: ProxyStatus): {
  label: string;
  textClass: string;
  icon: React.ComponentType<{ className?: string }>;
} {
  switch (status) {
    case 'ready':
      return { label: 'Ready', textClass: 'text-[#34d399]', icon: CheckCircle2 };
    case 'generating':
      return { label: 'Generating', textClass: 'text-[#c4b5fd]', icon: Loader2 };
    case 'queued':
      return { label: 'Queued', textClass: 'text-[#fbbf24]', icon: Clock };
    case 'missing':
      return { label: 'Missing', textClass: 'text-[#fb923c]', icon: AlertCircle };
    case 'failed':
      return { label: 'Failed', textClass: 'text-[#f87171]', icon: AlertCircle };
    case 'not_generated':
    default:
      return { label: 'Not generated', textClass: 'text-[#8e87b0]', icon: HardDrive };
  }
}

export const ProxyManagerModal: React.FC<ProxyManagerModalProps> = ({
  media,
  settings,
  queuePaused,
  onToggleQueuePaused,
  onChangePlaybackMode,
  onGenerateProxy,
  onCancelProxy,
  onDeleteProxy,
  onGenerateAllMissing,
  onClearUnused,
  onOpenSettings,
  onClose,
}) => {
  const [cacheBytes, setCacheBytes] = useState(0);
  const [revealedId, setRevealedId] = useState<string | null>(null);

  const videoAssets = useMemo(() => media.filter((m) => m.kind === 'video'), [media]);
  const maxCacheBytes = Math.max(32, settings.maxCacheMB) * 1024 * 1024;
  const cachePct = Math.min(100, (cacheBytes / maxCacheBytes) * 100);

  const refreshCacheSize = () => {
    getTotalCacheBytes().then(setCacheBytes).catch(() => setCacheBytes(0));
  };

  useEffect(() => {
    refreshCacheSize();
  }, [videoAssets.map((a) => `${a.id}:${a.proxy?.status}:${a.proxy?.fileSize}`).join('|')]);

  const anyActiveJob = videoAssets.some(
    (a) => a.proxy?.status === 'generating' || a.proxy?.status === 'queued'
  );
  const readyCount = videoAssets.filter((a) => a.proxy?.status === 'ready').length;
  const missingCount = videoAssets.filter(
    (a) => !a.missing && (!a.proxy || a.proxy.status === 'not_generated' || a.proxy.status === 'missing' || a.proxy.status === 'failed')
  ).length;

  const detectedMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[3px] flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[88vh] rounded-xl bg-[#13121e] border border-[#2b2742] shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#252238] bg-[#100f1a] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-4 h-4 text-[#a78bfa]" />
            <h2 className="text-[15px] font-bold text-[#f7f6fc] tracking-tight">
              Proxy Manager
            </h2>
            <span className="text-[11px] text-[#8d86b0] hidden sm:inline">
              {readyCount}/{videoAssets.length} ready
              {detectedMem ? ` · ${detectedMem} GB detected RAM` : ''}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {/* Playback mode selector */}
            <div className="flex items-center p-0.5 rounded-md bg-[#1a1829] border border-[#2d2945] text-[11px]">
              {(
                [
                  { id: 'auto', label: 'Auto' },
                  { id: 'proxy', label: 'Proxy' },
                  { id: 'original', label: 'Original' },
                ] as { id: ProxyPlaybackMode; label: string }[]
              ).map((m) => (
                <button
                  key={m.id}
                  onClick={() => onChangePlaybackMode(m.id)}
                  className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                    settings.playbackMode === m.id
                      ? 'bg-[#7c3aed] text-white'
                      : 'text-[#9e96c2] hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <button
              onClick={onOpenSettings}
              title="Proxy settings"
              className="p-1.5 rounded-md bg-[#1c1a2c] hover:bg-[#2a2640] border border-[#302c49] text-[#c5bfe0] hover:text-white"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={onClose}
              aria-label="Close proxy manager"
              className="p-1 text-[#8e87b0] hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Workflow & Storage Bar */}
        <div className="px-5 py-2.5 border-b border-[#242136] bg-[#161425] flex items-center justify-between gap-4 flex-wrap text-[11px]">
          <div className="text-[#c9c3e2] whitespace-nowrap overflow-x-auto">
            Import Media <span className="text-[#7c759e] mx-1">→</span> Generate Proxy{' '}
            <span className="text-[#7c759e] mx-1">→</span> Edit Smoothly{' '}
            <span className="text-[#7c759e] mx-1">→</span>{' '}
            <span className="text-[#e9ddff] font-medium">Export Original Quality</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-2">
              <HardDrive className="w-3.5 h-3.5 text-[#a78bfa]" />
              <div className="w-24 h-1.5 rounded-full bg-[#2a2640] overflow-hidden">
                <div
                  className={`h-full transition-all ${cachePct > 85 ? 'bg-[#f43f5e]' : 'bg-[#8b5cf6]'}`}
                  style={{ width: `${cachePct}%` }}
                />
              </div>
              <span className="font-mono tabular-nums text-[#bcb5dc]">
                {formatFileSize(cacheBytes)} / {settings.maxCacheMB} MB
              </span>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pl-4 pr-3.5 py-4 space-y-2.5">
          {videoAssets.length === 0 ? (
            <div className="py-12 text-center space-y-1.5">
              <p className="text-[13px] font-medium text-[#e4e0f5]">
                No video clips in your media library yet
              </p>
              <p className="text-[11px] text-[#847da6]">
                Import 720p, 1080p, or 4K videos to generate lightweight low-resolution editing proxies.
              </p>
            </div>
          ) : (
            videoAssets.map((asset) => {
              const px = asset.proxy;
              const status: ProxyStatus = px?.status || 'not_generated';
              const meta = statusMeta(status);
              const StatusIcon = meta.icon;
              const rec = estimateProxyBenefit(asset);
              const isBusy = status === 'generating' || status === 'queued';

              return (
                <div
                  key={asset.id}
                  className="p-3 rounded-lg bg-[#191729] border border-[#2b2742] space-y-2"
                >
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[12px] font-semibold text-[#f5f3ff] truncate">
                          {asset.name}
                        </span>
                        {rec.recommended && status !== 'ready' && (
                          <span className="text-[10px] text-[#c4b5fd] shrink-0">
                            Recommended
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-2 flex-wrap text-[11px] text-[#9a92bd] font-mono tabular-nums">
                        <span>{asset.width}×{asset.height}</span>
                        <span className="text-[#4a4469]">·</span>
                        <span>{asset.mimeType.split('/')[1]?.toUpperCase() || 'VIDEO'}</span>
                        <span className="text-[#4a4469]">·</span>
                        <span>{formatFileSize(asset.fileSize)}</span>
                        {px?.width && px?.height && (
                          <>
                            <span className="text-[#4a4469]">→</span>
                            <span className="text-[#ddd6fe]">
                              Proxy {px.width}×{px.height} ({px.fileSize ? formatFileSize(px.fileSize) : '—'})
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${meta.textClass}`}>
                        <StatusIcon className={`w-3.5 h-3.5 ${status === 'generating' ? 'animate-spin' : ''}`} />
                        {meta.label}
                        {status === 'generating' && typeof px?.progress === 'number'
                          ? ` ${Math.round(px.progress * 100)}%`
                          : ''}
                      </span>

                      {isBusy ? (
                        <button
                          onClick={() => onCancelProxy(asset.id)}
                          className="px-2.5 py-1 rounded bg-[#2e1920] hover:bg-[#42232d] text-[#fda4af] text-[11px] font-medium"
                        >
                          Cancel
                        </button>
                      ) : (
                        <>
                          <button
                            disabled={Boolean(asset.missing)}
                            onClick={() => onGenerateProxy(asset.id, settings.resolution)}
                            className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#7c3aed] hover:bg-[#8b5cf6] disabled:opacity-40 text-white text-[11px] font-medium whitespace-nowrap"
                          >
                            <RefreshCw className="w-3 h-3" />
                            {status === 'ready' ? 'Regenerate' : 'Generate'}
                          </button>
                          {px?.cacheKey && (
                            <button
                              onClick={() => setRevealedId(revealedId === asset.id ? null : asset.id)}
                              title="Show cache storage details"
                              className="p-1.5 rounded bg-[#211e33] hover:bg-[#2d2945] text-[#c5bfe0] hover:text-white"
                            >
                              <FolderOpen className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {(status === 'ready' || status === 'missing' || status === 'failed') && (
                            <button
                              onClick={() => {
                                onDeleteProxy(asset.id);
                                window.setTimeout(refreshCacheSize, 150);
                              }}
                              title="Delete cached proxy (original file untouched)"
                              className="p-1.5 rounded bg-[#211e33] hover:bg-[#3a1f28] text-[#9e96c2] hover:text-[#fca5a5]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Real generation progress bar */}
                  {status === 'generating' && (
                    <div className="h-1.5 rounded-full bg-[#2a2640] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-[#7c3aed] to-[#a855f7] transition-all duration-150"
                        style={{ width: `${Math.round((px?.progress || 0) * 100)}%` }}
                      />
                    </div>
                  )}

                  {px?.error && (
                    <p className="text-[11px] text-[#fda4af]">{px.error}</p>
                  )}

                  {/* Storage details disclosure (Reveal proxy location) */}
                  {revealedId === asset.id && (
                    <div className="pt-2 border-t border-[#292540] text-[10px] font-mono text-[#9a92bd] space-y-0.5 break-all">
                      <div>Storage: {px?.storageLocation || settings.storageLocation}</div>
                      {px?.codec && <div>Codec: {px.codec}</div>}
                      {px?.sourceFingerprint && <div>Source ID: {px.sourceFingerprint}</div>}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer Controls */}
        <div className="px-5 py-3 border-t border-[#252238] bg-[#100f1a] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              disabled={missingCount === 0}
              onClick={onGenerateAllMissing}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#7c3aed] hover:bg-[#8b5cf6] disabled:opacity-40 text-white text-[12px] font-semibold"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Generate Missing ({missingCount})
            </button>
            <button
              onClick={() => {
                onClearUnused();
                window.setTimeout(refreshCacheSize, 200);
              }}
              className="px-3 py-1.5 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[#d4cff0] text-[12px] font-medium"
            >
              Clear Unused Cache
            </button>
            {anyActiveJob && (
              <button
                onClick={onToggleQueuePaused}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#261f42] hover:bg-[#322959] border border-[#453878] text-[#e9ddff] text-[12px] font-medium"
              >
                {queuePaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                {queuePaused ? 'Resume Queue' : 'Pause Queue'}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-[#8d86b0]">
            <span>Preset: {PROXY_PRESETS.find((p) => p.height === settings.resolution)?.label || `${settings.resolution}p`}</span>
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] text-[#f0eef9] text-[12px] font-medium"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
