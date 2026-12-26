import React, { useState } from 'react';
import { X, RotateCcw } from 'lucide-react';
import {
  EditorSettings,
  PreviewResolution,
  ProxyCodec,
  ProxyPlaybackMode,
  ProxySettings,
} from '../types/editor';
import { PROXY_PRESETS } from '../engine/proxyEngine';

interface SettingsModalProps {
  settings: EditorSettings;
  onUpdate: (patch: Partial<EditorSettings>) => void;
  onClearAutosave: () => void;
  onClose: () => void;
  initialTab?: 'general' | 'proxy';
}

const SHORTCUTS = [
  ['Space', 'Play / Pause'],
  ['Left / Right', 'Step 1 frame backward / forward'],
  ['Home / End', 'Jump to start / end'],
  ['S', 'Split selected clip at playhead'],
  ['C', 'Toggle live crop mode'],
  ['K', 'Toggle keyframe timeline'],
  ['Delete / Backspace', 'Delete selected clip'],
  ['Ctrl + Z', 'Undo'],
  ['Ctrl + Y / Shift+Ctrl+Z', 'Redo'],
  ['Ctrl + D', 'Duplicate selected clip'],
  ['Ctrl + S', 'Save project JSON'],
  ['M', 'Add timeline marker'],
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onUpdate,
  onClearAutosave,
  onClose,
  initialTab = 'general',
}) => {
  const [tab, setTab] = useState<'general' | 'proxy'>(initialTab);
  const px = settings.proxy;
  const isCustomRes = !PROXY_PRESETS.some((p) => p.height === px.resolution);
  const [customResOpen, setCustomResOpen] = useState(isCustomRes);

  const updateProxy = (patch: Partial<ProxySettings>) => {
    onUpdate({ proxy: { ...settings.proxy, ...patch } });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[3px] flex items-center justify-center p-4">
      <div className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-xl bg-[#13121e] border border-[#2b2742] shadow-2xl overflow-hidden">
        <div className="shrink-0 px-5 py-3.5 border-b border-[#252238] bg-[#100f1a] flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-[#f7f6fc]">Editor & Performance Settings</h2>
          <button
            onClick={onClose}
            className="text-[#8e87b0] hover:text-white"
            aria-label="Close settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="shrink-0 flex border-b border-[#252238] bg-[#151423] px-5 gap-4">
          <button
            onClick={() => setTab('general')}
            className={`py-2.5 text-[12px] font-medium border-b-2 transition-colors ${
              tab === 'general'
                ? 'border-[#8b5cf6] text-white'
                : 'border-transparent text-[#8e87b0] hover:text-white'
            }`}
          >
            General & Shortcuts
          </button>
          <button
            onClick={() => setTab('proxy')}
            className={`py-2.5 text-[12px] font-medium border-b-2 transition-colors ${
              tab === 'proxy'
                ? 'border-[#8b5cf6] text-white'
                : 'border-transparent text-[#8e87b0] hover:text-white'
            }`}
          >
            Proxy Media
          </button>
        </div>

        <div className="flex-1 min-h-0 p-5 pr-4 space-y-5 overflow-y-auto overscroll-contain">
          {tab === 'general' ? (
            <>
              <div className="grid grid-cols-2 gap-4 text-[12px]">
                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Default Preview Resolution</label>
                  <select
                    value={settings.previewResolution}
                    onChange={(e) =>
                      onUpdate({ previewResolution: Number(e.target.value) as PreviewResolution })
                    }
                    className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                  >
                    <option value={144}>144p (Minimum RAM / Celeron)</option>
                    <option value={240}>240p (Ultra-light)</option>
                    <option value={360}>360p (Low-RAM Default)</option>
                    <option value={480}>480p (Balanced)</option>
                    <option value={720}>720p (High Quality)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Project Frame Rate</label>
                  <select
                    value={settings.fps}
                    onChange={(e) => onUpdate({ fps: Number(e.target.value) as 24 | 25 | 30 })}
                    className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                  >
                    <option value={24}>24 FPS</option>
                    <option value={25}>25 FPS</option>
                    <option value={30}>30 FPS</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Autosave Interval</label>
                  <select
                    value={settings.autosaveSeconds}
                    onChange={(e) => onUpdate({ autosaveSeconds: Number(e.target.value) })}
                    className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                  >
                    <option value={10}>Every 10 seconds</option>
                    <option value={15}>Every 15 seconds</option>
                    <option value={30}>Every 30 seconds</option>
                    <option value={60}>Every 60 seconds</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Canvas Background</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={settings.backgroundColor}
                      onChange={(e) => onUpdate({ backgroundColor: e.target.value })}
                      className="w-10 h-9 rounded border border-[#302c49] bg-transparent cursor-pointer"
                    />
                    <span className="font-mono text-[11px] text-[#d4cff0]">
                      {settings.backgroundColor.toUpperCase()}
                    </span>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">
                    Waveform Resolution ({settings.waveformSamples})
                  </label>
                  <input
                    type="range"
                    min={60}
                    max={320}
                    step={20}
                    value={settings.waveformSamples}
                    onChange={(e) => onUpdate({ waveformSamples: Number(e.target.value) })}
                    className="w-full studio-slider mt-2"
                  />
                </div>

                <div className="flex items-end pb-1">
                  <button
                    onClick={onClearAutosave}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#1d1b2d] hover:bg-[#2a2640] border border-[#302c49] text-[11px] font-medium text-[#e4e0f5]"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Clear Saved Recovery Data
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-[#252238]">
                <h3 className="text-[12px] font-semibold text-[#f3f1fc] mb-2.5">Keyboard Shortcuts</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-[11px]">
                  {SHORTCUTS.map(([keys, desc]) => (
                    <div key={keys} className="flex items-center justify-between gap-2 py-0.5">
                      <span className="text-[#9e96c2]">{desc}</span>
                      <span className="font-mono text-[#ece9f8] bg-[#1c1a2c] border border-[#2f2b48] px-1.5 py-0.5 rounded whitespace-nowrap">
                        {keys}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-4 text-[12px]">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Proxy Resolution</label>
                  <select
                    value={customResOpen ? 'custom' : String(px.resolution)}
                    onChange={(e) => {
                      if (e.target.value === 'custom') {
                        setCustomResOpen(true);
                      } else {
                        setCustomResOpen(false);
                        updateProxy({ resolution: Number(e.target.value) });
                      }
                    }}
                    className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                  >
                    {PROXY_PRESETS.map((p) => (
                      <option key={p.height} value={String(p.height)}>
                        {p.label} — {p.desc.split('(')[0].trim()}
                      </option>
                    ))}
                    <option value="custom">Custom height...</option>
                  </select>
                </div>

                {customResOpen && (
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#9e96c2]">Custom Height (px)</label>
                    <input
                      type="number"
                      min={144}
                      max={720}
                      step={2}
                      value={px.resolution}
                      onChange={(e) =>
                        updateProxy({
                          resolution: Math.max(144, Math.min(720, Number(e.target.value) || 360)),
                        })
                      }
                      className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 font-mono text-white outline-none"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Proxy Codec</label>
                  <select
                    value={px.codec}
                    onChange={(e) => updateProxy({ codec: e.target.value as ProxyCodec })}
                    className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                  >
                    <option value="vp8">VP8 (Fastest / Low RAM)</option>
                    <option value="vp9">VP9 (Smaller Cache Files)</option>
                    <option value="h264">H.264 / MP4 (If supported)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Playback Preference</label>
                  <select
                    value={px.playbackMode}
                    onChange={(e) => updateProxy({ playbackMode: e.target.value as ProxyPlaybackMode })}
                    className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                  >
                    <option value="auto">Automatic Mode</option>
                    <option value="proxy">Prefer Proxy Media</option>
                    <option value="original">Always Original Media</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Max Cache Size (MB)</label>
                  <input
                    type="number"
                    min={64}
                    max={4096}
                    step={64}
                    value={px.maxCacheMB}
                    onChange={(e) =>
                      updateProxy({ maxCacheMB: Math.max(64, Number(e.target.value) || 512) })
                    }
                    className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 font-mono text-white outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#9e96c2]">Max Background Jobs</label>
                  <select
                    value={px.maxConcurrentJobs}
                    onChange={(e) => updateProxy({ maxConcurrentJobs: Number(e.target.value) })}
                    className="w-full bg-[#1c1a2c] border border-[#302c49] rounded-md px-2.5 py-2 text-white outline-none"
                  >
                    <option value={1}>1 job at a time (Low-RAM safe)</option>
                    <option value={2}>2 jobs (8 GB+ RAM)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-[#9e96c2]">Proxy Storage Location</label>
                <input
                  readOnly
                  value={px.storageLocation}
                  className="w-full bg-[#100f1a] border border-[#2a2640] rounded-md px-2.5 py-2 font-mono text-[11px] text-[#bcb5dc] outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[#252238]">
                {(
                  [
                    { key: 'autoGenerate', label: 'Generate proxies automatically' },
                    { key: 'promptOnHighRes', label: 'Prompt on 720p / 1080p / 4K import' },
                    { key: 'pauseDuringPlayback', label: 'Pause generation during playback' },
                    { key: 'pauseDuringExport', label: 'Pause generation during export' },
                    { key: 'autoCleanup', label: 'Automatic cache cleanup' },
                    { key: 'useOriginalOnExport', label: 'Always use original media on export' },
                  ] as const
                ).map(({ key, label }) => (
                  <label key={key} className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(px[key])}
                      onChange={(e) => updateProxy({ [key]: e.target.checked })}
                      className="w-3.5 h-3.5 accent-[#7c3aed] rounded"
                    />
                    <span className="text-[11px] text-[#d4cff0]">{label}</span>
                  </label>
                ))}
              </div>
              <p className="text-[11px] text-[#847da6] leading-relaxed">
                Recommended defaults: 2 GB RAM → 240p · 4 GB RAM → 360p · 8 GB+ RAM → 480p or 720p. Proxies never alter or delete original source media.
              </p>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-[#252238] bg-[#100f1a] flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-md bg-[#7c3aed] hover:bg-[#8b5cf6] text-white text-[12px] font-semibold"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
