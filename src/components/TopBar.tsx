import React, { useState, useRef, useEffect } from 'react';
import {
  Undo2,
  Redo2,
  Save,
  FolderOpen,
  FilePlus2,
  Settings,
  Download,
  Code2,
  Pencil,
  Cpu,
  Zap,
  Camera,
  LayoutTemplate,
} from 'lucide-react';
import { PerformanceMode } from '../types/editor';
import { performanceManager, PerformanceSnapshot } from '../engine/performanceManager';

interface TopBarProps {
  projectName: string;
  onRenameProject: (name: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onNewProject: () => void;
  onOpenProject: () => void;
  onSaveProject: () => void;
  onOpenExport: () => void;
  onOpenSettings: () => void;
  onOpenDesktopKit: () => void;
  onOpenProxyManager: () => void;
  onOpenFrameExtractor?: () => void;
  onOpenThumbnailMaker?: () => void;
  proxyGeneratingPct?: number | null;
  performanceMode: PerformanceMode;
  onChangePerformanceMode: (mode: PerformanceMode) => void;
  unsaved: boolean;
}

const PERF_MODES: Array<{ id: PerformanceMode; label: string; desc: string }> = [
  { id: 'auto', label: 'Auto', desc: 'Hardware-detected budget + adaptive res' },
  { id: 'ultra_low', label: 'Ultra Low', desc: '2 GB RAM / Celeron · 240p · max 2 decoders' },
  { id: 'low', label: 'Low', desc: '4 GB RAM · 360p · max 4 decoders' },
  { id: 'balanced', label: 'Balanced', desc: '8 GB+ RAM · 480p · max 8 decoders' },
];

const TopBarInner: React.FC<TopBarProps> = ({
  projectName,
  onRenameProject,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onNewProject,
  onOpenProject,
  onSaveProject,
  onOpenExport,
  onOpenSettings,
  onOpenDesktopKit,
  onOpenProxyManager,
  onOpenFrameExtractor,
  onOpenThumbnailMaker,
  proxyGeneratingPct = null,
  performanceMode,
  onChangePerformanceMode,
  unsaved,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(projectName);
  const [perfOpen, setPerfOpen] = useState(false);
  const [perfSnap, setPerfSnap] = useState<PerformanceSnapshot | null>(null);
  const perfRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!perfOpen) return;
    const unsub = performanceManager.subscribe(setPerfSnap);
    const onDocClick = (e: MouseEvent) => {
      if (perfRef.current && !perfRef.current.contains(e.target as Node)) {
        setPerfOpen(false);
      }
    };
    window.addEventListener('mousedown', onDocClick);
    return () => {
      unsub();
      window.removeEventListener('mousedown', onDocClick);
    };
  }, [perfOpen]);

  useEffect(() => {
    setDraft(projectName);
  }, [projectName]);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const commitName = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed && trimmed !== projectName) {
      onRenameProject(trimmed);
    } else {
      setDraft(projectName);
    }
  };

  return (
    <header className="h-[52px] shrink-0 bg-[#12111d] border-b border-[#252238] px-4 flex items-center justify-between gap-4 select-none">
      {/* Left: Brand & Inline Editable Project Title */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2.5 shrink-0">
          <svg
            width="28"
            height="28"
            viewBox="0 0 28 28"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <defs>
              <linearGradient id="ceLogoGrad" x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse">
                <stop stopColor="#c084fc" />
                <stop offset="0.5" stopColor="#8b5cf6" />
                <stop offset="1" stopColor="#6d28d9" />
              </linearGradient>
            </defs>
            <path
              d="M4.5 5.2C4.5 3.1 6.8 1.8 8.6 2.9L23.5 11.7C25.2 12.7 25.2 15.3 23.5 16.3L8.6 25.1C6.8 26.2 4.5 24.9 4.5 22.8V5.2Z"
              fill="url(#ceLogoGrad)"
            />
            <path d="M11 9.5L18.5 14L11 18.5V9.5Z" fill="#ffffff" />
          </svg>
          <span className="text-[16px] font-bold tracking-tight text-[#f7f6fc] whitespace-nowrap">
            CineEditor
          </span>
        </div>

        <span className="text-[#2f2b47] shrink-0" aria-hidden="true">
          |
        </span>

        {editing ? (
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitName();
              if (e.key === 'Escape') {
                setDraft(projectName);
                setEditing(false);
              }
            }}
            className="bg-[#1c1a2c] border border-[#8b5cf6] rounded-md px-2 py-1 text-[13px] font-medium text-white outline-none w-48"
            aria-label="Project name"
          />
        ) : (
          <button
            onClick={() => setEditing(true)}
            title="Click to rename project"
            className="group flex items-center gap-1.5 text-[13px] font-medium text-[#d5d0eb] hover:text-white truncate max-w-[200px] px-2 py-1 rounded hover:bg-[#1e1b2f] transition-colors whitespace-nowrap"
          >
            <span className="truncate">{projectName}</span>
            {unsaved ? <span className="text-[#a78bfa]">*</span> : null}
            <Pencil className="w-3 h-3 text-[#777099] group-hover:text-[#a78bfa] shrink-0" />
          </button>
        )}
      </div>

      {/* Center: Clean Undo / Redo matching showcase */}
      <div className="flex items-center gap-1">
        <button
          onClick={onUndo}
          disabled={!canUndo}
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
          className="p-1.5 rounded-md text-[#b8b3d4] hover:text-white hover:bg-[#1e1b2f] disabled:opacity-30 disabled:pointer-events-none transition-colors shrink-0"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          onClick={onRedo}
          disabled={!canRedo}
          title="Redo (Ctrl+Y)"
          aria-label="Redo"
          className="p-1.5 rounded-md text-[#b8b3d4] hover:text-white hover:bg-[#1e1b2f] disabled:opacity-30 disabled:pointer-events-none transition-colors shrink-0"
        >
          <Redo2 className="w-4 h-4" />
        </button>
      </div>

      {/* Right: Compact utility icons + Save + vibrant Export + Settings */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="hidden sm:flex items-center gap-0.5 mr-1">
          <button
            onClick={onNewProject}
            title="New project"
            aria-label="New project"
            className="p-1.5 rounded-md text-[#8e87b0] hover:text-white hover:bg-[#1e1b2f] transition-colors"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onOpenProject}
            title="Open project (.cineproj)"
            aria-label="Open project"
            className="p-1.5 rounded-md text-[#8e87b0] hover:text-white hover:bg-[#1e1b2f] transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>
          {onOpenFrameExtractor && (
            <button
              onClick={onOpenFrameExtractor}
              title="Frame Extractor"
              aria-label="Frame Extractor"
              className="p-1.5 rounded-md text-[#8e87b0] hover:text-[#ddd6fe] hover:bg-[#251f40] transition-colors"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>
          )}
          {onOpenThumbnailMaker && (
            <button
              onClick={onOpenThumbnailMaker}
              title="Thumbnail Maker"
              aria-label="Thumbnail Maker"
              className="p-1.5 rounded-md text-[#8e87b0] hover:text-[#ddd6fe] hover:bg-[#251f40] transition-colors"
            >
              <LayoutTemplate className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            onClick={onOpenProxyManager}
            title="Proxy Media Manager"
            aria-label="Proxy Media Manager"
            className={`flex items-center gap-1 p-1.5 rounded-md transition-colors whitespace-nowrap ${
              proxyGeneratingPct !== null
                ? 'px-2 text-[11px] font-medium bg-[#251f40] text-[#ddd6fe]'
                : 'text-[#8e87b0] hover:text-white hover:bg-[#1e1b2f]'
            }`}
          >
            <Cpu className={`w-3.5 h-3.5 ${proxyGeneratingPct !== null ? 'text-[#c084fc]' : ''}`} />
            {proxyGeneratingPct !== null && (
              <span className="font-mono tabular-nums">{Math.round(proxyGeneratingPct)}%</span>
            )}
          </button>
          <div ref={perfRef} className="relative">
            <button
              onClick={() => setPerfOpen((o) => !o)}
              title="Performance Mode"
              aria-label="Performance Mode"
              className={`flex items-center gap-1 p-1.5 rounded-md transition-colors whitespace-nowrap ${
                perfOpen || performanceMode === 'ultra_low'
                  ? 'bg-[#251f40] text-[#ddd6fe]'
                  : 'text-[#8e87b0] hover:text-white hover:bg-[#1e1b2f]'
              }`}
            >
              <Zap className={`w-3.5 h-3.5 ${performanceMode === 'ultra_low' ? 'text-[#fbbf24]' : 'text-[#a78bfa]'}`} />
            </button>
            {perfOpen && (
              <div className="absolute right-0 top-full mt-2 w-64 rounded-lg bg-[#141320] border border-[#2d2945] shadow-2xl p-2.5 z-50 text-[11px] space-y-2.5">
                <div className="flex items-center justify-between border-b border-[#252238] pb-1.5">
                  <span className="font-semibold text-[#f3f1fc]">Performance Mode</span>
                  <span className="font-mono text-[10px] text-[#9e96c2]">
                    {perfSnap ? perfSnap.budget.label : performanceMode}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {PERF_MODES.map((m) => {
                    const active = performanceMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        title={m.desc}
                        onClick={() => onChangePerformanceMode(m.id)}
                        className={`px-2 py-1.5 rounded-md font-medium transition-colors text-left ${
                          active
                            ? 'bg-[#7c3aed] text-white'
                            : 'bg-[#1c1a2c] text-[#cfc9e8] hover:bg-[#27233d] hover:text-white'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
                {perfSnap && (
                  <div className="pt-2 border-t border-[#252238] space-y-1 font-mono tabular-nums text-[10px] text-[#bcb5dc]">
                    <div className="flex justify-between">
                      <span className="text-[#8e87b0]">Preview</span>
                      <span className={perfSnap.adaptiveDownshifted ? 'text-[#fbbf24]' : 'text-[#e4e0f5]'}>
                        {perfSnap.effectivePreviewRes}p
                        {perfSnap.adaptiveDownshifted ? ` (auto from ${perfSnap.basePreviewRes}p)` : ''}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8e87b0]">Playback FPS</span>
                      <span>{perfSnap.fps > 0 ? `${perfSnap.fps} fps (${perfSnap.avgFrameMs}ms)` : 'Idle'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8e87b0]">Decoders</span>
                      <span>
                        {perfSnap.videoDecoders}/{perfSnap.budget.maxVideos}v · {perfSnap.audioDecoders}/{perfSnap.budget.maxAudios}a
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8e87b0]">Dropped</span>
                      <span>{perfSnap.droppedFrames} frames</span>
                    </div>
                    {perfSnap.heapUsedMB !== null && (
                      <div className="flex justify-between">
                        <span className="text-[#8e87b0]">JS Heap</span>
                        <span>{perfSnap.heapUsedMB} MB</span>
                      </div>
                    )}
                    {perfSnap.deviceMemoryGB !== null && (
                      <div className="flex justify-between">
                        <span className="text-[#8e87b0]">Detected RAM</span>
                        <span>{perfSnap.deviceMemoryGB} GB</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          <button
            onClick={onOpenDesktopKit}
            title="Download C++17 / Qt 6 / FFmpeg v0.1 Desktop Source Kit"
            aria-label="Desktop Kit"
            className="p-1.5 rounded-md text-[#8e87b0] hover:text-white hover:bg-[#1e1b2f] transition-colors"
          >
            <Code2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          onClick={onSaveProject}
          title="Save project JSON (Ctrl+S)"
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-medium bg-[#1d1b2e] hover:bg-[#28243d] border border-[#302c49] text-[#f0eef9] transition-colors whitespace-nowrap shrink-0"
        >
          <Save className="w-3.5 h-3.5 hidden sm:inline" />
          <span>Save</span>
        </button>
        <button
          onClick={onOpenExport}
          className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-[12px] font-semibold bg-gradient-to-r from-[#7c3aed] to-[#9333ea] hover:from-[#8b5cf6] hover:to-[#a855f7] text-white shadow-[0_0_16px_rgba(124,58,237,0.35)] transition-all whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5 hidden sm:inline" />
          <span>Export</span>
        </button>
        <button
          onClick={onOpenSettings}
          title="Settings"
          aria-label="Settings"
          className="p-1.5 rounded-md text-[#b8b3d4] hover:text-white hover:bg-[#1e1b2f] transition-colors shrink-0"
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};

export const TopBar = React.memo(TopBarInner);
