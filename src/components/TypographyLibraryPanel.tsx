import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Search,
  Star,
  Upload,
  Subtitles,
  Download,
  RefreshCw,
  AlertTriangle,
  Sparkles,
  Trash2,
  Type,
  Layers,
} from 'lucide-react';
import {
  ClipTransform,
  FontCategory,
  ProjectData,
  TextStyle,
  TimelineClip,
} from '../types/editor';
import {
  GRADIENT_BACKGROUNDS,
  TEXT_PRESETS,
  TITLE_CARD_TEMPLATES,
  TitleCardTemplate,
} from '../data/typographyPresets';
import {
  detectMissingFonts,
  getAllFonts,
  importFontFile,
  loadFavoriteFonts,
  scanSystemFonts,
  subscribeFontLibrary,
  toggleFavoriteFont,
} from '../engine/fontManager';
import {
  downloadTextFile,
  exportSubtitlesToSrt,
  exportSubtitlesToTxt,
  exportSubtitlesToVtt,
  generateAutoWordTimings,
  getSubtitleClips,
} from '../engine/subtitleEngine';
import { formatTimecode } from '../utils/format';

interface TypographyLibraryPanelProps {
  project: ProjectData;
  currentTime: number;
  selectedTextClip: TimelineClip | null;
  onAddTextClip: (
    presetName: string,
    style: Partial<TextStyle>,
    options?: { transform?: Partial<ClipTransform>; duration?: number; startTime?: number }
  ) => void;
  onAddTitleCard: (template: TitleCardTemplate) => void;
  onAddGradientMatte: (name: string, start: string, end: string, angle: number) => void;
  onImportSubtitleFile: (file: File) => void;
  onApplyFontToSelected: (family: string) => void;
  onReplaceMissingFont: (fromFamily: string, toFamily: string) => void;
  onSelectAndSeekClip: (clipId: string, time: number) => void;
  onUpdateClipText: (clipId: string, text: string) => void;
  onDeleteClip: (clipId: string) => void;
  onShiftAllSubtitles: (deltaSec: number) => void;
  onApplyStyleToAllSubtitles: (stylePatch: Partial<TextStyle>) => void;
  onTriggerBackgroundImageImport: () => void;
  onToast: (msg: string) => void;
}

type TextSubTab = 'presets' | 'cards' | 'fonts' | 'subtitles';

const FONT_CATEGORIES: Array<{ id: FontCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'sans-serif', label: 'Sans' },
  { id: 'serif', label: 'Serif' },
  { id: 'display', label: 'Display' },
  { id: 'monospace', label: 'Mono' },
  { id: 'script', label: 'Script' },
  { id: 'system', label: 'System' },
  { id: 'custom', label: 'Imported' },
];

export const TypographyLibraryPanel: React.FC<TypographyLibraryPanelProps> = ({
  project,
  currentTime,
  selectedTextClip,
  onAddTextClip,
  onAddTitleCard,
  onAddGradientMatte,
  onImportSubtitleFile,
  onApplyFontToSelected,
  onReplaceMissingFont,
  onSelectAndSeekClip,
  onUpdateClipText,
  onDeleteClip,
  onShiftAllSubtitles,
  onApplyStyleToAllSubtitles,
  onTriggerBackgroundImageImport,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<TextSubTab>('presets');
  const [fontQuery, setFontQuery] = useState('');
  const [fontCategory, setFontCategory] = useState<FontCategory>('all');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [fontPreviewText, setFontPreviewText] = useState('Aa Bb Typography');
  const [fontTick, setFontTick] = useState(0);
  const [scanningFonts, setScanningFonts] = useState(false);
  const [newSubText, setNewSubText] = useState('');
  const [newSubDuration, setNewSubDuration] = useState(3);
  const [newSubWordTiming, setNewSubWordTiming] = useState(false);

  const fontInputRef = useRef<HTMLInputElement>(null);
  const subInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => subscribeFontLibrary(() => setFontTick((t) => t + 1)), []);

  const allFonts = useMemo(() => getAllFonts(), [fontTick]);
  const favorites = useMemo(() => loadFavoriteFonts(), [fontTick]);
  const missingFonts = useMemo(() => detectMissingFonts(project), [project, fontTick]);

  const filteredFonts = useMemo(() => {
    const q = fontQuery.trim().toLowerCase();
    return allFonts.filter((f) => {
      if (onlyFavorites && !favorites.includes(f.family)) return false;
      if (fontCategory !== 'all' && f.category !== fontCategory) return false;
      if (q && !f.family.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allFonts, fontQuery, fontCategory, onlyFavorites, favorites]);

  const subtitleClips = useMemo(() => getSubtitleClips(project.clips), [project.clips]);

  const handleImportFont = async (file: File) => {
    try {
      const entry = await importFontFile(file);
      onToast(`Loaded font "${entry.family}"`);
      if (selectedTextClip) onApplyFontToSelected(entry.family);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to import font');
    }
  };

  const handleScanFonts = async () => {
    setScanningFonts(true);
    try {
      const res = await scanSystemFonts();
      onToast(
        res.added > 0
          ? `Found ${res.added} system font${res.added > 1 ? 's' : ''}`
          : `Font library refreshed (${res.total} available)`
      );
    } finally {
      setScanningFonts(false);
    }
  };

  const handleAddManualSubtitle = () => {
    const txt = newSubText.trim() || 'New caption line';
    const dur = Math.max(0.5, Math.min(30, newSubDuration));
    onAddTextClip(
      'Subtitle',
      {
        text: txt,
        fontFamily: 'Inter',
        fontSize: 32,
        fontWeight: 600,
        color: '#ffffff',
        backgroundEnabled: true,
        backgroundColor: '#000000',
        backgroundOpacity: 0.72,
        shadow: false,
        animation: 'fade',
        animationDuration: 0.2,
        isSubtitle: true,
        role: 'subtitle',
        wordTimings: newSubWordTiming ? generateAutoWordTimings(txt, dur) : undefined,
      },
      {
        transform: { positionY: 36 },
        duration: dur,
        startTime: currentTime,
      }
    );
    setNewSubText('');
  };

  return (
    <div className="space-y-3">
      <input
        ref={fontInputRef}
        type="file"
        accept=".ttf,.otf,.woff,.woff2"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            handleImportFont(file);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={subInputRef}
        type="file"
        accept=".srt,.vtt,text/plain"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            onImportSubtitleFile(file);
            e.target.value = '';
          }
        }}
      />

      {/* Compact sub-tabs */}
      <div className="grid grid-cols-4 gap-0.5 p-0.5 bg-[#181626] rounded-md border border-[#292540] text-[10px]">
        {(
          [
            { id: 'presets', label: 'Presets' },
            { id: 'cards', label: 'Cards' },
            { id: 'fonts', label: 'Fonts' },
            { id: 'subtitles', label: 'Subs' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
            className={`py-1 rounded font-medium transition-colors ${
              subTab === t.id
                ? 'bg-[#7c3aed] text-white'
                : 'text-[#8e87b0] hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Missing Font Warning Banner */}
      {missingFonts.length > 0 && (
        <div className="p-2 rounded-md bg-amber-500/10 border border-amber-500/40 space-y-1.5 text-[10px]">
          <div className="flex items-center gap-1.5 text-amber-200 font-medium">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Missing font{missingFonts.length > 1 ? 's' : ''} detected</span>
          </div>
          {missingFonts.map((fam) => (
            <div key={fam} className="flex items-center justify-between gap-1">
              <span className="text-amber-100/90 truncate">{fam}</span>
              <select
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) {
                    onReplaceMissingFont(fam, e.target.value);
                    e.target.value = '';
                  }
                }}
                className="bg-[#1b192b] border border-amber-500/40 rounded px-1 py-0.5 text-[10px] text-white outline-none max-w-[110px]"
              >
                <option value="">Replace...</option>
                {allFonts.slice(0, 20).map((opt) => (
                  <option key={opt.family} value={opt.family}>
                    {opt.family}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      )}

      {/* PRESETS */}
      {subTab === 'presets' && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() =>
                onAddTextClip(
                  'New Text',
                  {
                    text: 'New Text',
                    fontSize: 56,
                    fontWeight: 700,
                    color: '#ffffff',
                    shadow: true,
                    backgroundEnabled: false,
                  },
                  { duration: 4 }
                )
              }
              className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-md bg-[#7c3aed] hover:bg-[#8b5cf6] border border-[#9333ea] text-[11px] font-semibold text-white transition-colors"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>New Text</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onAddTextClip(
                  'Poster Card',
                  {
                    text: 'POSTER HEADLINE',
                    fontSize: 52,
                    fontWeight: 700,
                    color: '#ffffff',
                    backgroundEnabled: true,
                    backgroundMode: 'poster',
                    backgroundFillMode: 'gradient',
                    backgroundGradientStart: '#1e1b4b',
                    backgroundGradientEnd: '#7c3aed',
                    backgroundGradientAngle: 135,
                    backgroundOpacity: 0.92,
                    backgroundAccentColor: '#ec4899',
                    backgroundShadow: true,
                    backgroundRadius: 18,
                    backgroundPaddingX: 0.8,
                    backgroundPaddingY: 0.45,
                    backgroundMinWidthPct: 68,
                  },
                  { duration: 4 }
                )
              }
              className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-md bg-[#231a3d] hover:bg-[#312456] border border-[#7c3aed]/60 text-[11px] font-semibold text-[#ede9fe] transition-colors"
            >
              <Type className="w-3.5 h-3.5 text-[#f472b6] shrink-0" />
              <span>Poster Card</span>
            </button>
          </div>

          <button
            onClick={() => subInputRef.current?.click()}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md bg-[#1e1b30] hover:bg-[#2a2642] border border-[#343050] text-[11px] font-medium text-[#e9e5f8] transition-colors"
          >
            <Subtitles className="w-3.5 h-3.5 text-[#a78bfa]" />
            <span>Import SRT / VTT Subtitles</span>
          </button>

          <div className="space-y-1.5">
            {TEXT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                onClick={() =>
                  onAddTextClip(preset.name, preset.style, {
                    transform: preset.transform,
                    duration: preset.duration,
                  })
                }
                className="w-full p-2.5 rounded-md bg-[#1a1829] hover:bg-[#242138] border border-[#2b2742] hover:border-[#8b5cf6]/60 flex items-center justify-between gap-2 text-left transition-colors"
              >
                <div className="min-w-0">
                  <div
                    className="text-[14px] leading-tight truncate"
                    style={{
                      fontFamily: `"${preset.style.fontFamily || 'Plus Jakarta Sans'}", sans-serif`,
                      fontWeight: preset.style.fontWeight || 700,
                      color: preset.style.color || '#ffffff',
                      letterSpacing: preset.style.letterSpacing ? `${Math.min(2, preset.style.letterSpacing * 0.25)}px` : undefined,
                      WebkitTextStroke:
                        preset.style.strokeWidth && preset.style.strokeWidth > 0
                          ? '0.5px #000'
                          : undefined,
                    }}
                  >
                    {preset.preview}
                  </div>
                  <div className="text-[10px] text-[#8e87b0] mt-0.5 truncate">
                    {preset.name} · {preset.description}
                  </div>
                </div>
                <Plus className="w-3.5 h-3.5 text-[#a78bfa] shrink-0" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* TITLE CARDS */}
      {subTab === 'cards' && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[#9e96c2]">
              <Layers className="w-3 h-3 text-[#a78bfa]" />
              <span>Multi-Layer Title Cards</span>
            </div>
            {TITLE_CARD_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                onClick={() => onAddTitleCard(tpl)}
                className="w-full p-2.5 rounded-md bg-[#1a1829] hover:bg-[#242138] border border-[#2b2742] hover:border-[#8b5cf6]/60 text-left transition-colors space-y-1"
              >
                <div
                  className="h-12 rounded border border-white/10 flex flex-col items-center justify-center px-2 overflow-hidden"
                  style={{
                    background: tpl.background?.gradient
                      ? `linear-gradient(${tpl.background.gradient.angle}deg, ${tpl.background.gradient.start}, ${tpl.background.gradient.end})`
                      : tpl.background?.color || '#11101b',
                  }}
                >
                  <span
                    className="text-[12px] font-bold text-white truncate max-w-full"
                    style={{
                      fontFamily: `"${tpl.layers[tpl.layers.length > 1 && tpl.layers[0].style.role === 'watermark' ? 1 : 0].style.fontFamily || 'Plus Jakarta Sans'}", sans-serif`,
                    }}
                  >
                    {tpl.name}
                  </span>
                  <span className="text-[9px] text-[#c4b5fd] truncate">
                    {tpl.layers.length} editable layers · {tpl.duration}s
                  </span>
                </div>
                <div className="text-[10px] text-[#8e87b0]">{tpl.description}</div>
              </button>
            ))}
          </div>

          <div className="space-y-1.5 pt-2 border-t border-[#252238]">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-[#9e96c2]">
                Gradient Backgrounds
              </span>
              <button
                onClick={onTriggerBackgroundImageImport}
                className="text-[10px] text-[#a78bfa] hover:text-white flex items-center gap-1"
              >
                <Upload className="w-2.5 h-2.5" />
                Image
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {GRADIENT_BACKGROUNDS.map((g) => (
                <button
                  key={g.id}
                  onClick={() => onAddGradientMatte(g.name, g.start, g.end, g.angle)}
                  className="p-1.5 rounded-md bg-[#1a1829] hover:bg-[#242138] border border-[#2b2742] hover:border-[#8b5cf6]/60 text-left transition-colors space-y-1"
                >
                  <div
                    className="h-7 rounded border border-white/10"
                    style={{ background: `linear-gradient(${g.angle}deg, ${g.start}, ${g.end})` }}
                  />
                  <div className="text-[10px] text-[#e4e0f5] truncate">{g.name}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* FONT LIBRARY */}
      {subTab === 'fonts' && (
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3 h-3 text-[#7c759e] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={fontQuery}
                onChange={(e) => setFontQuery(e.target.value)}
                placeholder="Search fonts..."
                className="w-full bg-[#1b192b] border border-[#2b2742] focus:border-[#8b5cf6] rounded pl-6 pr-2 py-1 text-[11px] text-white placeholder-[#746d96] outline-none"
              />
            </div>
            <button
              onClick={() => setOnlyFavorites((v) => !v)}
              title="Show favorites only"
              className={`p-1.5 rounded border transition-colors ${
                onlyFavorites
                  ? 'bg-amber-500/20 border-amber-400/60 text-amber-300'
                  : 'bg-[#1b192b] border-[#2b2742] text-[#8e87b0] hover:text-white'
              }`}
            >
              <Star className={`w-3 h-3 ${onlyFavorites ? 'fill-current' : ''}`} />
            </button>
          </div>

          <input
            value={fontPreviewText}
            onChange={(e) => setFontPreviewText(e.target.value)}
            placeholder="Live preview text..."
            className="w-full bg-[#161425] border border-[#28243d] focus:border-[#8b5cf6] rounded px-2 py-1 text-[10px] text-[#ddd6fe] outline-none"
          />

          <div className="flex flex-wrap gap-1">
            {FONT_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setFontCategory(cat.id)}
                className={`px-1.5 py-0.5 rounded text-[9px] font-medium transition-colors ${
                  fontCategory === cat.id
                    ? 'bg-[#7c3aed] text-white'
                    : 'bg-[#1a1829] text-[#8e87b0] hover:text-white'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => fontInputRef.current?.click()}
              className="flex items-center justify-center gap-1 py-1 px-2 rounded bg-[#232037] hover:bg-[#2f2b49] border border-[#353054] text-[10px] font-medium text-[#e9e5f8]"
            >
              <Upload className="w-3 h-3 text-[#a78bfa]" />
              Import Font
            </button>
            <button
              onClick={handleScanFonts}
              disabled={scanningFonts}
              className="flex items-center justify-center gap-1 py-1 px-2 rounded bg-[#1d1b2d] hover:bg-[#29263f] border border-[#302c49] text-[10px] font-medium text-[#cfc9e8] disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${scanningFonts ? 'animate-spin' : ''}`} />
              System Scan
            </button>
          </div>

          <div className="space-y-1">
            {filteredFonts.map((entry) => {
              const isFav = favorites.includes(entry.family);
              const isActive = selectedTextClip?.textStyle?.fontFamily === entry.family;
              return (
                <div
                  key={entry.family}
                  className={`p-2 rounded-md border flex items-center justify-between gap-2 transition-colors ${
                    isActive
                      ? 'bg-[#2a1f4a] border-[#8b5cf6]'
                      : 'bg-[#1a1829] border-[#2b2742] hover:border-[#8b5cf6]/50'
                  }`}
                >
                  <button
                    onClick={() => {
                      if (selectedTextClip) {
                        onApplyFontToSelected(entry.family);
                      } else {
                        onAddTextClip(entry.family, {
                          text: fontPreviewText || 'Sample Text',
                          fontFamily: entry.family,
                        });
                      }
                    }}
                    className="flex-1 min-w-0 text-left"
                    title={selectedTextClip ? `Apply ${entry.family} to selected text` : `Add text clip with ${entry.family}`}
                  >
                    <div
                      className="text-[14px] text-white truncate leading-snug"
                      style={{ fontFamily: `"${entry.family}", sans-serif` }}
                    >
                      {fontPreviewText || entry.family}
                    </div>
                    <div className="text-[9px] text-[#8e87b0] flex items-center gap-1.5">
                      <span className="truncate">{entry.family}</span>
                      <span className="uppercase text-[8px] text-[#6d6594]">{entry.category}</span>
                    </div>
                  </button>
                  <button
                    onClick={() => toggleFavoriteFont(entry.family)}
                    aria-label={`Favorite ${entry.family}`}
                    className={`p-1 rounded shrink-0 ${
                      isFav ? 'text-amber-300' : 'text-[#5b547d] hover:text-[#cfc9e8]'
                    }`}
                  >
                    <Star className={`w-3 h-3 ${isFav ? 'fill-current' : ''}`} />
                  </button>
                </div>
              );
            })}
            {filteredFonts.length === 0 && (
              <div className="py-6 text-center text-[11px] text-[#847da6]">
                No fonts match your filter.
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTITLES & CAPTIONS */}
      {subTab === 'subtitles' && (
        <div className="space-y-2.5">
          <div className="p-2.5 rounded-md bg-[#1a1829] border border-[#2b2742] space-y-2">
            <div className="flex items-center gap-1 text-[10px] font-semibold text-[#c4b5fd]">
              <Type className="w-3 h-3" />
              <span>Add Subtitle at {formatTimecode(currentTime)}</span>
            </div>
            <textarea
              rows={2}
              value={newSubText}
              onChange={(e) => setNewSubText(e.target.value)}
              placeholder="Type caption text (offline)..."
              className="w-full bg-[#12111d] border border-[#2d2945] focus:border-[#8b5cf6] rounded px-2 py-1 text-[11px] text-white outline-none resize-none"
            />
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <label className="flex items-center gap-1 text-[#9e96c2]">
                Dur
                <input
                  type="number"
                  min={0.5}
                  max={30}
                  step={0.5}
                  value={newSubDuration}
                  onChange={(e) => setNewSubDuration(Number(e.target.value) || 3)}
                  className="w-12 bg-[#12111d] border border-[#2d2945] rounded px-1 py-0.5 text-white font-mono text-right outline-none"
                />
                s
              </label>
              <label className="flex items-center gap-1 text-[#cfc9e8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={newSubWordTiming}
                  onChange={(e) => setNewSubWordTiming(e.target.checked)}
                  className="accent-[#7c3aed]"
                />
                Word timing
              </label>
            </div>
            <button
              onClick={handleAddManualSubtitle}
              className="w-full py-1.5 rounded bg-[#7c3aed] hover:bg-[#8b5cf6] text-[11px] font-semibold text-white transition-colors"
            >
              + Add Caption Clip
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => subInputRef.current?.click()}
              className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-[#232037] hover:bg-[#2f2b49] border border-[#353054] text-[10px] font-medium text-[#e9e5f8]"
            >
              <Upload className="w-3 h-3 text-[#a78bfa]" />
              Import SRT/VTT
            </button>
            <button
              onClick={() => {
                const srt = exportSubtitlesToSrt(project.clips);
                downloadTextFile(srt, `${project.name || 'captions'}.srt`);
                onToast('Exported SRT subtitles');
              }}
              className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-[#1d1b2d] hover:bg-[#29263f] border border-[#302c49] text-[10px] font-medium text-[#cfc9e8]"
            >
              <Download className="w-3 h-3" />
              Export SRT
            </button>
            <button
              onClick={() => {
                const vtt = exportSubtitlesToVtt(project.clips);
                downloadTextFile(vtt, `${project.name || 'captions'}.vtt`, 'text/vtt;charset=utf-8');
                onToast('Exported WebVTT subtitles');
              }}
              className="py-1 rounded bg-[#1d1b2d] hover:bg-[#29263f] border border-[#302c49] text-[10px] text-[#cfc9e8]"
            >
              Export VTT
            </button>
            <button
              onClick={() => {
                const txt = exportSubtitlesToTxt(project.clips);
                downloadTextFile(txt, `${project.name || 'transcript'}.txt`);
                onToast('Exported TXT transcript');
              }}
              className="py-1 rounded bg-[#1d1b2d] hover:bg-[#29263f] border border-[#302c49] text-[10px] text-[#cfc9e8]"
            >
              Export TXT
            </button>
          </div>

          {subtitleClips.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-[#252238]">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-semibold text-[#9e96c2]">
                  Captions ({subtitleClips.length})
                </span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => onShiftAllSubtitles(-0.25)}
                    className="px-1.5 py-0.5 rounded bg-[#1d1b2d] hover:bg-[#29263f] text-[#cfc9e8]"
                    title="Shift all captions earlier by 0.25s"
                  >
                    -0.25s
                  </button>
                  <button
                    onClick={() => onShiftAllSubtitles(0.25)}
                    className="px-1.5 py-0.5 rounded bg-[#1d1b2d] hover:bg-[#29263f] text-[#cfc9e8]"
                    title="Shift all captions later by 0.25s"
                  >
                    +0.25s
                  </button>
                </div>
              </div>

              {selectedTextClip?.textStyle && (
                <button
                  onClick={() => {
                    const s = selectedTextClip.textStyle!;
                    onApplyStyleToAllSubtitles({
                      fontFamily: s.fontFamily,
                      fontSize: s.fontSize,
                      fontWeight: s.fontWeight,
                      color: s.color,
                      align: s.align,
                      strokeColor: s.strokeColor,
                      strokeWidth: s.strokeWidth,
                      backgroundEnabled: s.backgroundEnabled,
                      backgroundColor: s.backgroundColor,
                      backgroundOpacity: s.backgroundOpacity,
                    });
                    onToast('Synced style to all subtitle clips');
                  }}
                  className="w-full flex items-center justify-center gap-1 py-1 rounded bg-[#231f3a] hover:bg-[#2f294d] border border-[#42396e] text-[10px] text-[#e9ddff]"
                >
                  <Sparkles className="w-2.5 h-2.5 text-[#c084fc]" />
                  Apply Selected Style to All
                </button>
              )}

              <div className="space-y-1.5">
                {subtitleClips.map((clip) => (
                  <div
                    key={clip.id}
                    className={`p-2 rounded border space-y-1 ${
                      selectedTextClip?.id === clip.id
                        ? 'bg-[#251f40] border-[#8b5cf6]'
                        : 'bg-[#1a1829] border-[#2b2742]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[9px] font-mono text-[#a78bfa]">
                      <button
                        onClick={() => onSelectAndSeekClip(clip.id, clip.startTime)}
                        className="hover:underline"
                      >
                        {formatTimecode(clip.startTime)} → {formatTimecode(clip.startTime + clip.duration)}
                      </button>
                      <button
                        onClick={() => onDeleteClip(clip.id)}
                        className="text-[#8e87b0] hover:text-[#f87171]"
                        title="Delete subtitle"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                    <input
                      value={clip.textStyle?.text || ''}
                      onChange={(e) => onUpdateClipText(clip.id, e.target.value)}
                      className="w-full bg-[#12111d] border border-[#292540] focus:border-[#8b5cf6] rounded px-1.5 py-0.5 text-[11px] text-white outline-none"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
