import React, { useMemo, useRef, useState } from 'react';
import {
  FolderPlus,
  Film,
  Image as ImageIcon,
  Music,
  Plus,
  Search,
  Trash2,
  Type,
  Upload,
  SlidersHorizontal,
  Sparkles,
  Subtitles,
  AlertCircle,
  Palette,
  Info,
  Folder,
  Shapes,
  Cpu,
} from 'lucide-react';
import {
  ClipEffects,
  ClipTransform,
  MediaAsset,
  MediaFolder,
  ProjectData,
  TextStyle,
  TimelineClip,
  TransitionType,
} from '../types/editor';
import { TitleCardTemplate } from '../data/typographyPresets';
import { TypographyLibraryPanel } from './TypographyLibraryPanel';
import { formatFileSize, formatTimecode } from '../utils/format';

export type MediaTab = 'media' | 'audio' | 'text' | 'effects' | 'elements';

interface MediaPanelProps {
  media: MediaAsset[];
  folders: MediaFolder[];
  activeFolderId: string | null;
  onSelectFolder: (folderId: string | null) => void;
  onCreateFolder: (name: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onMoveMediaToFolder: (mediaId: string, folderId: string | null) => void;
  onImportFiles: (files: FileList | File[]) => void;
  onTriggerNativeImport?: () => void;
  onImportSrt: (file: File) => void;
  onDeleteMedia: (mediaId: string) => void;
  onAddMediaToTimeline: (asset: MediaAsset) => void;
  onGenerateProxy?: (mediaId: string) => void;
  onAddColorMatte: (color: string, name: string) => void;
  onAddTextClip: (
    presetName: string,
    style: Partial<TextStyle>,
    options?: { transform?: Partial<ClipTransform>; duration?: number; startTime?: number }
  ) => void;
  onAddTitleCard?: (template: TitleCardTemplate) => void;
  onAddGradientMatte?: (name: string, start: string, end: string, angle: number) => void;
  onApplyFontToSelected?: (family: string) => void;
  onReplaceMissingFont?: (fromFamily: string, toFamily: string) => void;
  onSelectAndSeekClip?: (clipId: string, time: number) => void;
  onUpdateClipText?: (clipId: string, text: string) => void;
  onDeleteClip?: (clipId: string) => void;
  onShiftAllSubtitles?: (deltaSec: number) => void;
  onApplyStyleToAllSubtitles?: (stylePatch: Partial<TextStyle>) => void;
  onToast?: (msg: string) => void;
  project?: ProjectData;
  currentTime?: number;
  selectedTextClip?: TimelineClip | null;
  onApplyTransition: (target: 'in' | 'out', type: TransitionType, duration: number) => void;
  onApplyEffectPreset: (preset: Partial<ClipEffects>) => void;
  hasSelectedClip: boolean;
  selectedClipIsVisual: boolean;
  importing: boolean;
  importError: string | null;
  onDismissError: () => void;
  width: number;
}

const TRANSITIONS: { type: TransitionType; label: string; desc: string }[] = [
  { type: 'none', label: 'None', desc: 'Hard cut' },
  { type: 'crossDissolve', label: 'Cross Dissolve', desc: 'Smooth opacity blend' },
  { type: 'fadeBlack', label: 'Fade Black', desc: 'Dip through black' },
  { type: 'fadeWhite', label: 'Fade White', desc: 'Dip through white' },
  { type: 'wipeLeft', label: 'Wipe', desc: 'Horizontal reveal' },
  { type: 'slideRight', label: 'Slide', desc: 'Motion push' },
  { type: 'zoomIn', label: 'Zoom', desc: 'Scale transition' },
  { type: 'blur', label: 'Blur', desc: 'Soft focus shift' },
];

const EFFECT_PRESETS: { name: string; desc: string; patch: Partial<ClipEffects> }[] = [
  {
    name: 'Reset Neutral',
    desc: 'Restore original image',
    patch: { brightness: 100, contrast: 100, saturation: 100, exposure: 0, grayscale: 0, blur: 0, sharpen: 0, vignette: 0 },
  },
  {
    name: 'Vivid Daylight',
    desc: 'Crisp saturation & punch',
    patch: { brightness: 104, contrast: 112, saturation: 128, exposure: 4, grayscale: 0, sharpen: 18, vignette: 0 },
  },
  {
    name: 'Cinema Contrast',
    desc: 'Deep shadows & soft edge',
    patch: { brightness: 96, contrast: 126, saturation: 92, exposure: -4, grayscale: 0, vignette: 35 },
  },
  {
    name: 'Monochrome',
    desc: 'Classic black & white',
    patch: { brightness: 102, contrast: 122, saturation: 0, grayscale: 100, vignette: 24 },
  },
  {
    name: 'Soft Focus',
    desc: 'Gentle atmospheric blur',
    patch: { brightness: 106, contrast: 96, saturation: 95, blur: 2.5, vignette: 18 },
  },
  {
    name: 'Sharp Detail',
    desc: 'Enhanced edge clarity',
    patch: { contrast: 115, sharpen: 65, saturation: 108 },
  },
];

const COLOR_MATTES = [
  { color: '#000000', name: 'Black Matte' },
  { color: '#ffffff', name: 'White Matte' },
  { color: '#141320', name: 'Obsidian Violet' },
  { color: '#7c3aed', name: 'Electric Violet' },
  { color: '#00b140', name: 'Chroma Green' },
  { color: '#7c2d12', name: 'Warm Clay' },
];

const TEXT_PRESETS: { name: string; preview: string; style: Partial<TextStyle> }[] = [
  {
    name: 'Title',
    preview: 'Dream Big',
    style: { text: 'Dream Big', fontSize: 64, fontWeight: 700, animation: 'fade', shadow: true },
  },
  {
    name: 'Subtitle',
    preview: 'Subtitle text',
    style: {
      text: 'Subtitle text goes here',
      fontSize: 34,
      fontWeight: 600,
      backgroundEnabled: true,
      backgroundColor: '#000000',
      backgroundOpacity: 0.72,
      shadow: false,
      animation: 'fade',
    },
  },
  {
    name: 'Lower Third',
    preview: 'Speaker Name',
    style: {
      text: 'Speaker Name\nRole or location',
      fontSize: 32,
      fontWeight: 600,
      align: 'left',
      backgroundEnabled: true,
      backgroundColor: '#1a1730',
      backgroundOpacity: 0.88,
      animation: 'slideUp',
    },
  },
  {
    name: 'Bold Outline',
    preview: 'BIG CAPTION',
    style: {
      text: 'CAPTION',
      fontSize: 70,
      fontWeight: 700,
      color: '#facc15',
      strokeColor: '#000000',
      strokeWidth: 4,
      shadow: true,
      animation: 'pop',
    },
  },
];

const MediaPanelInner: React.FC<MediaPanelProps> = ({
  media,
  folders,
  activeFolderId,
  onSelectFolder,
  onCreateFolder,
  onDeleteFolder,
  onMoveMediaToFolder,
  onImportFiles,
  onTriggerNativeImport,
  onImportSrt,
  onDeleteMedia,
  onAddMediaToTimeline,
  onGenerateProxy,
  onAddColorMatte,
  onAddTextClip,
  onAddTitleCard,
  onAddGradientMatte,
  onApplyFontToSelected,
  onReplaceMissingFont,
  onSelectAndSeekClip,
  onUpdateClipText,
  onDeleteClip,
  onShiftAllSubtitles,
  onApplyStyleToAllSubtitles,
  onToast,
  project,
  currentTime = 0,
  selectedTextClip = null,
  onApplyTransition,
  onApplyEffectPreset,
  hasSelectedClip,
  selectedClipIsVisual,
  importing,
  importError,
  onDismissError,
  width,
}) => {
  const [tab, setTab] = useState<MediaTab>('media');
  const [query, setQuery] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [infoAssetId, setInfoAssetId] = useState<string | null>(null);
  const [transitionTarget, setTransitionTarget] = useState<'in' | 'out'>('in');
  const [transitionDuration, setTransitionDuration] = useState(0.8);
  const [effectsSubTab, setEffectsSubTab] = useState<'color' | 'transitions'>('color');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const srtInputRef = useRef<HTMLInputElement>(null);

  const filteredMedia = useMemo(() => {
    const q = query.trim().toLowerCase();
    return media.filter((m) => {
      if (tab === 'audio' && m.kind !== 'audio') return false;
      if (activeFolderId !== null && m.folderId !== activeFolderId) return false;
      if (q && !m.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [media, tab, activeFolderId, query]);

  const infoAsset = useMemo(
    () => media.find((m) => m.id === infoAssetId) || null,
    [media, infoAssetId]
  );

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onImportFiles(e.dataTransfer.files);
    }
  };

  const renderAssetGrid = (emptyLabel: string, emptyHint: string, triggerUpload: () => void) => (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      className={`rounded-lg transition-colors ${
        dragOver ? 'bg-[#7c3aed]/15 ring-1 ring-[#8b5cf6]' : ''
      }`}
    >
      {filteredMedia.length === 0 ? (
        <button
          onClick={triggerUpload}
          className="w-full py-10 px-4 rounded-lg border border-dashed border-[#342f52] hover:border-[#8b5cf6]/80 bg-[#171526] hover:bg-[#1e1b31] flex flex-col items-center justify-center gap-2 text-center transition-colors"
        >
          <Upload className="w-5 h-5 text-[#9087b5]" />
          <p className="text-[12px] font-medium text-[#e4e0f5]">{emptyLabel}</p>
          <p className="text-[11px] text-[#7c759e]">{emptyHint}</p>
        </button>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {filteredMedia.map((asset) => (
            <div
              key={asset.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/cineeditor-media', asset.id);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              className="group relative rounded-lg bg-[#1a1829] border border-[#2b2742] hover:border-[#8b5cf6]/70 overflow-hidden transition-colors cursor-grab active:cursor-grabbing"
            >
              <div className="aspect-video w-full bg-[#100f1b] relative flex items-center justify-center overflow-hidden">
                {asset.kind === 'color' ? (
                  <div className="w-full h-full" style={{ backgroundColor: asset.color || '#1e1b2f' }} />
                ) : asset.thumbnailUrl ? (
                  <img
                    src={asset.thumbnailUrl}
                    alt={asset.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : asset.kind === 'audio' ? (
                  <div className="w-full h-full bg-gradient-to-br from-[#6d28d9] via-[#7c3aed] to-[#9333ea] flex items-center justify-center">
                    <Music className="w-7 h-7 text-white drop-shadow" />
                  </div>
                ) : asset.kind === 'image' ? (
                  <ImageIcon className="w-6 h-6 text-[#a78bfa]/80" />
                ) : (
                  <Film className="w-6 h-6 text-[#8b5cf6]/80" />
                )}

                {asset.missing && (
                  <div className="absolute inset-0 bg-[#1a1012]/85 flex items-center justify-center text-[10px] font-medium text-[#fca5a5] px-2 text-center">
                    Needs Relink
                  </div>
                )}

                <span className="absolute bottom-1 right-1 bg-black/75 text-[#f4f2fc] text-[10px] font-mono tabular-nums px-1 py-0.5 rounded">
                  {formatTimecode(asset.duration).replace(/\.\d+$/, '')}
                </span>

                <div className="absolute top-1 right-1 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  {asset.kind === 'video' && !asset.missing && onGenerateProxy && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onGenerateProxy(asset.id);
                      }}
                      title={asset.proxy?.status === 'ready' ? 'Regenerate proxy' : 'Generate low-res proxy'}
                      className="p-1 rounded bg-black/75 hover:bg-[#5b21b6] text-[#ddd6fe]"
                    >
                      <Cpu className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setInfoAssetId(infoAssetId === asset.id ? null : asset.id);
                    }}
                    title="Media info"
                    className="p-1 rounded bg-black/75 hover:bg-black text-[#e0dbf5]"
                  >
                    <Info className="w-3 h-3" />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteMedia(asset.id);
                    }}
                    title="Remove media"
                    className="p-1 rounded bg-black/75 hover:bg-[#7f1d1d] text-[#e0dbf5]"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>

                <button
                  onClick={() => onAddMediaToTimeline(asset)}
                  title="Add to timeline"
                  className="absolute bottom-1 left-1 p-1 rounded bg-[#7c3aed] hover:bg-[#8b5cf6] text-white opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>

              <div className="px-2 py-1.5 text-center">
                <p className="text-[11px] font-medium text-[#ece9f8] truncate" title={asset.name}>
                  {asset.name}
                </p>
                {asset.kind === 'video' &&
                  asset.proxy?.status &&
                  asset.proxy.status !== 'not_generated' && (
                    <div className="text-[9px] text-[#a78bfa] truncate mt-0.5">
                      {asset.proxy.status === 'ready'
                        ? `Proxy ${asset.proxy.height || ''}p`
                        : asset.proxy.status === 'generating'
                        ? `Proxy ${Math.round((asset.proxy.progress || 0) * 100)}%`
                        : asset.proxy.status === 'queued'
                        ? 'Proxy queued'
                        : asset.proxy.status === 'missing'
                        ? 'Proxy missing'
                        : 'Proxy failed'}
                    </div>
                  )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const railItems: { id: MediaTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'media', label: 'Media', icon: Film },
    { id: 'audio', label: 'Audio', icon: Music },
    { id: 'text', label: 'Text', icon: Type },
    { id: 'effects', label: 'Effects', icon: Sparkles },
    { id: 'elements', label: 'Elements', icon: Shapes },
  ];

  return (
    <aside
      style={{ width }}
      className="shrink-0 bg-[#141320] border-r border-[#252238] flex min-h-0 select-none overflow-hidden"
    >
      {/* Left Vertical Category Icon Rail (matches Showcase) */}
      <nav
        aria-label="Library categories"
        className="w-[58px] shrink-0 bg-[#100f1a] border-r border-[#232035] py-2 px-1.5 flex flex-col gap-1.5 min-h-0 overflow-y-auto no-scrollbar"
      >
        {railItems.map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`w-full py-2 px-1 rounded-lg flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#7c3aed] text-white shadow-sm'
                  : 'text-[#8e87b0] hover:text-white hover:bg-[#1d1a2e]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 overflow-y-auto overscroll-contain pl-3 pr-3.5 py-3 space-y-3 min-h-0">
        {/* Shared Hidden File Inputs */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="video/*,image/*,audio/*,.mp4,.webm,.mov,.mkv,.mp3,.wav,.ogg,.m4a,.png,.jpg,.jpeg,.webp"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onImportFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <input
          ref={audioInputRef}
          type="file"
          multiple
          accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onImportFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <input
          ref={srtInputRef}
          type="file"
          accept=".srt,text/plain"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              onImportSrt(file);
              e.target.value = '';
            }
          }}
        />

        {(tab === 'media' || tab === 'audio') && (
          <>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() =>
                  onTriggerNativeImport
                    ? onTriggerNativeImport()
                    : (tab === 'audio' ? audioInputRef : fileInputRef).current?.click()
                }
                disabled={importing}
                className="shrink-0 flex items-center gap-1 py-1.5 px-2.5 rounded-md bg-[#232037] hover:bg-[#2f2b49] border border-[#353054] disabled:opacity-50 text-[#f2f0fa] text-[11px] font-medium transition-colors whitespace-nowrap"
              >
                <Upload className="w-3 h-3 text-[#a78bfa]" />
                <span>{importing ? '...' : tab === 'audio' ? 'Import' : 'Import Media'}</span>
              </button>
              <div className="relative flex-1 min-w-0">
                <Search className="w-3 h-3 text-[#7c759e] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search..."
                  className="w-full bg-[#1b192b] border border-[#2b2742] focus:border-[#8b5cf6] rounded-md pl-6 pr-2 py-1.5 text-[11px] text-[#f0eef9] placeholder-[#746d96] outline-none transition-colors"
                />
              </div>
              {tab === 'media' && (
                <button
                  onClick={() => setNewFolderOpen((v) => !v)}
                  title="Create folder"
                  aria-label="Create folder"
                  className="p-1.5 rounded-md bg-[#1d1b2d] hover:bg-[#29263f] border border-[#302c49] text-[#b8b3d4] hover:text-white transition-colors shrink-0"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {newFolderOpen && tab === 'media' && (
              <form
                className="flex items-center gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = folderName.trim();
                  if (name) {
                    onCreateFolder(name);
                    setFolderName('');
                    setNewFolderOpen(false);
                  }
                }}
              >
                <input
                  value={folderName}
                  onChange={(e) => setFolderName(e.target.value)}
                  placeholder="Folder name..."
                  autoFocus
                  className="flex-1 bg-[#1b192b] border border-[#343050] focus:border-[#8b5cf6] rounded-md px-2.5 py-1.5 text-[12px] text-white outline-none"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1.5 rounded-md bg-[#7c3aed] hover:bg-[#8b5cf6] text-[12px] font-medium text-white"
                >
                  Add
                </button>
              </form>
            )}

            {importError && (
              <div className="p-2.5 rounded-md bg-[#2d1620] border border-[#61273b] text-[#f9b4c8] text-[11px] flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#f43f5e]" />
                <span className="flex-1 leading-relaxed">{importError}</span>
                <button
                  onClick={onDismissError}
                  className="text-[#f9b4c8] hover:text-white font-semibold"
                  aria-label="Dismiss error"
                >
                  ×
                </button>
              </div>
            )}

            {tab === 'media' && folders.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap">
                <button
                  onClick={() => onSelectFolder(null)}
                  className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                    activeFolderId === null
                      ? 'bg-[#312957] text-[#e9ddff]'
                      : 'text-[#8e87b0] hover:text-white hover:bg-[#1e1b30]'
                  }`}
                >
                  All
                </button>
                {folders.map((folder) => (
                  <div key={folder.id} className="inline-flex items-center group">
                    <button
                      onClick={() => onSelectFolder(folder.id)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                        activeFolderId === folder.id
                          ? 'bg-[#312957] text-[#e9ddff]'
                          : 'text-[#8e87b0] hover:text-white hover:bg-[#1e1b30]'
                      }`}
                    >
                      <Folder className="w-3 h-3" />
                      <span className="max-w-[90px] truncate">{folder.name}</span>
                    </button>
                    <button
                      onClick={() => onDeleteFolder(folder.id)}
                      title="Delete folder"
                      className="text-[#726b94] hover:text-[#f43f5e] px-0.5 text-[11px] opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}

            {renderAssetGrid(
              query
                ? 'No matching files'
                : tab === 'audio'
                ? 'Drop music or sound effects'
                : 'Drop videos, images, or audio',
              tab === 'audio'
                ? 'MP3 · WAV · OGG · M4A'
                : 'MP4 · WebM · MOV · PNG · JPG · MP3',
              () =>
                onTriggerNativeImport
                  ? onTriggerNativeImport()
                  : (tab === 'audio' ? audioInputRef : fileInputRef).current?.click()
            )}

            {infoAsset && (
              <div className="p-2.5 rounded-md bg-[#1a1829] border border-[#302c49] space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#f3f1fc] truncate">{infoAsset.name}</span>
                  <button
                    onClick={() => setInfoAssetId(null)}
                    className="text-[#8e87b0] hover:text-white"
                  >
                    ×
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-y-1 text-[#9991bf]">
                  <span>Type</span>
                  <span className="text-right text-[#e4e0f5] capitalize">{infoAsset.kind}</span>
                  <span>Duration</span>
                  <span className="text-right font-mono tabular-nums text-[#e4e0f5]">
                    {formatTimecode(infoAsset.duration)}
                  </span>
                  {infoAsset.width > 0 && (
                    <>
                      <span>Dimensions</span>
                      <span className="text-right font-mono tabular-nums text-[#e4e0f5]">
                        {infoAsset.width} × {infoAsset.height}
                      </span>
                    </>
                  )}
                  {infoAsset.fileSize > 0 && (
                    <>
                      <span>File size</span>
                      <span className="text-right font-mono tabular-nums text-[#e4e0f5]">
                        {formatFileSize(infoAsset.fileSize)}
                      </span>
                    </>
                  )}
                </div>
                {folders.length > 0 && (
                  <div className="pt-1 border-t border-[#292540] flex items-center justify-between gap-2">
                    <span className="text-[#9991bf]">Folder</span>
                    <select
                      value={infoAsset.folderId || ''}
                      onChange={(e) => onMoveMediaToFolder(infoAsset.id, e.target.value || null)}
                      className="bg-[#12111d] border border-[#302c49] rounded px-1.5 py-0.5 text-[11px] text-[#f0eef9] outline-none"
                    >
                      <option value="">None</option>
                      {folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {tab === 'text' && project && (
          <TypographyLibraryPanel
            project={project}
            currentTime={currentTime}
            selectedTextClip={selectedTextClip}
            onAddTextClip={onAddTextClip}
            onAddTitleCard={(tpl) => onAddTitleCard?.(tpl)}
            onAddGradientMatte={(name, s, e, a) => onAddGradientMatte?.(name, s, e, a)}
            onImportSubtitleFile={onImportSrt}
            onApplyFontToSelected={(fam) => onApplyFontToSelected?.(fam)}
            onReplaceMissingFont={(from, to) => onReplaceMissingFont?.(from, to)}
            onSelectAndSeekClip={(id, t) => onSelectAndSeekClip?.(id, t)}
            onUpdateClipText={(id, text) => onUpdateClipText?.(id, text)}
            onDeleteClip={(id) => onDeleteClip?.(id)}
            onShiftAllSubtitles={(delta) => onShiftAllSubtitles?.(delta)}
            onApplyStyleToAllSubtitles={(patch) => onApplyStyleToAllSubtitles?.(patch)}
            onTriggerBackgroundImageImport={() =>
              onTriggerNativeImport ? onTriggerNativeImport() : fileInputRef.current?.click()
            }
            onToast={(msg) => onToast?.(msg)}
          />
        )}

        {tab === 'effects' && (
          <div className="space-y-3">
            <div className="flex items-center gap-1 p-1 bg-[#181626] rounded-md border border-[#292540]">
              <button
                onClick={() => setEffectsSubTab('color')}
                className={`flex-1 py-1 text-[11px] font-medium rounded flex items-center justify-center gap-1 transition-colors ${
                  effectsSubTab === 'color'
                    ? 'bg-[#7c3aed] text-white'
                    : 'text-[#8e87b0] hover:text-white'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                Looks
              </button>
              <button
                onClick={() => setEffectsSubTab('transitions')}
                className={`flex-1 py-1 text-[11px] font-medium rounded flex items-center justify-center gap-1 transition-colors ${
                  effectsSubTab === 'transitions'
                    ? 'bg-[#7c3aed] text-white'
                    : 'text-[#8e87b0] hover:text-white'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                Transitions
              </button>
            </div>

            {effectsSubTab === 'color' ? (
              <div className="space-y-2">
                {!selectedClipIsVisual && (
                  <p className="text-[11px] text-[#9790b8] leading-relaxed">
                    Select a video, image, or color clip to apply a color look.
                  </p>
                )}
                {EFFECT_PRESETS.map((preset) => (
                  <button
                    key={preset.name}
                    disabled={!selectedClipIsVisual}
                    onClick={() => onApplyEffectPreset(preset.patch)}
                    className="w-full p-2.5 rounded-md bg-[#1a1829] hover:bg-[#242138] disabled:opacity-40 disabled:pointer-events-none border border-[#2b2742] hover:border-[#8b5cf6]/60 flex items-center justify-between text-left transition-colors"
                  >
                    <div>
                      <div className="text-[12px] font-medium text-[#f1effa]">{preset.name}</div>
                      <div className="text-[10px] text-[#847da6]">{preset.desc}</div>
                    </div>
                    <Plus className="w-3.5 h-3.5 text-[#a78bfa]" />
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-3">
                {!hasSelectedClip && (
                  <p className="text-[11px] text-[#9790b8] leading-relaxed">
                    Select a clip on the timeline to apply an opening or closing transition.
                  </p>
                )}
                <div className="flex items-center gap-1 p-1 bg-[#181626] rounded-md border border-[#292540]">
                  <button
                    onClick={() => setTransitionTarget('in')}
                    className={`flex-1 py-1 text-[11px] font-medium rounded transition-colors ${
                      transitionTarget === 'in'
                        ? 'bg-[#312957] text-white'
                        : 'text-[#8e87b0] hover:text-white'
                    }`}
                  >
                    Open
                  </button>
                  <button
                    onClick={() => setTransitionTarget('out')}
                    className={`flex-1 py-1 text-[11px] font-medium rounded transition-colors ${
                      transitionTarget === 'out'
                        ? 'bg-[#312957] text-white'
                        : 'text-[#8e87b0] hover:text-white'
                    }`}
                  >
                    Close
                  </button>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#9e96c2]">
                    <span>Duration</span>
                    <span className="font-mono tabular-nums text-[#f0eef9]">
                      {transitionDuration.toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={2.5}
                    step={0.1}
                    value={transitionDuration}
                    onChange={(e) => setTransitionDuration(parseFloat(e.target.value))}
                    className="w-full studio-slider"
                  />
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {TRANSITIONS.map((tr) => (
                    <button
                      key={tr.type}
                      disabled={!hasSelectedClip}
                      onClick={() => onApplyTransition(transitionTarget, tr.type, transitionDuration)}
                      className="p-2 rounded-md bg-[#1a1829] hover:bg-[#242138] disabled:opacity-40 disabled:pointer-events-none border border-[#2b2742] hover:border-[#8b5cf6]/60 text-left transition-colors"
                    >
                      <div className="text-[11px] font-medium text-[#f1effa] truncate">{tr.label}</div>
                      <div className="text-[10px] text-[#847da6] truncate">{tr.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'elements' && (
          <div className="space-y-3">
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#c5bfe0]">
                <Palette className="w-3.5 h-3.5 text-[#a78bfa]" />
                <span>Solid Color Backgrounds</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {COLOR_MATTES.map((matte) => (
                  <button
                    key={matte.color}
                    onClick={() => onAddColorMatte(matte.color, matte.name)}
                    title={`Add ${matte.name} (5s)`}
                    className="p-1.5 rounded-md bg-[#1a1829] hover:bg-[#242138] border border-[#2b2742] hover:border-[#8b5cf6]/60 flex items-center gap-2 text-left transition-colors"
                  >
                    <span
                      className="w-6 h-6 rounded border border-white/15 shrink-0"
                      style={{ backgroundColor: matte.color }}
                    />
                    <span className="text-[11px] text-[#e4e0f5] truncate">{matte.name}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};

export const MediaPanel = React.memo(MediaPanelInner);
