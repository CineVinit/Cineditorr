import React, { useMemo, useRef, useState } from 'react';
import {
  X,
  Diamond,
  Trash2,
  Copy,
  ClipboardPaste,
  Plus,
  RotateCcw,
  ArrowLeftRight,
  Sparkles,
  Spline,
  ChevronRight,
  ChevronDown,
  Check,
  SkipBack,
  SkipForward,
  Play,
  Pause,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  EasingType,
  Keyframe,
  KeyframeProperty,
  TimelineClip,
} from '../types/editor';
import {
  formatPropertyValue,
  getPropertiesForClip,
  PROPERTY_MAP,
} from '../engine/animationRegistry';
import {
  ANIMATION_PRESETS,
  evaluateProperty,
  getAnimatedPropertiesOnClip,
  isPropertyAnimationEnabled,
} from '../engine/keyframes';
import { EASING_LABELS } from '../engine/interpolation';
import { clamp, formatTimecode, uid } from '../utils/format';
import { CurveEditor } from './CurveEditor';

interface KeyframeDrawerProps {
  clip: TimelineClip;
  currentTime: number;
  thumbnailUrl?: string;
  isPlaying?: boolean;
  onTogglePlay?: () => void;
  onStepFrame?: (dir: -1 | 1) => void;
  onSeek: (timelineTime: number) => void;
  onUpdateClip: (clipId: string, updater: (c: TimelineClip) => TimelineClip, recordHistory?: boolean) => void;
  onBeginHistoryBatch: () => void;
  onApplyPreset: (presetId: string) => void;
  onClose: () => void;
}

export const KeyframeDrawer: React.FC<KeyframeDrawerProps> = ({
  clip,
  currentTime,
  thumbnailUrl,
  isPlaying = false,
  onTogglePlay,
  onStepFrame,
  onSeek,
  onUpdateClip,
  onBeginHistoryBatch,
  onApplyPreset,
  onClose,
}) => {
  const [selectedKeys, setSelectedKeys] = useState<{ prop: KeyframeProperty; id: string }[]>([]);
  const [clipboard, setClipboard] = useState<{ prop: KeyframeProperty; offset: number; kf: Keyframe }[]>([]);
  const [showBezier, setShowBezier] = useState(false);
  const [addPropOpen, setAddPropOpen] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [focusedProp, setFocusedProp] = useState<KeyframeProperty | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    Transform: true,
    Crop: false,
    Effects: false,
    Audio: false,
    Text: false,
  });
  const laneRef = useRef<HTMLDivElement>(null);

  const localTime = clamp(currentTime - clip.startTime, 0, clip.duration);
  const animatedProps = useMemo(() => getAnimatedPropertiesOnClip(clip), [clip]);
  const availableProps = useMemo(() => getPropertiesForClip(clip), [clip]);

  const activeGraphProp = useMemo<KeyframeProperty | null>(() => {
    if (focusedProp && (clip.keyframes[focusedProp]?.length || 0) > 0) return focusedProp;
    if (selectedKeys.length > 0) return selectedKeys[selectedKeys.length - 1].prop;
    return animatedProps[0] || null;
  }, [focusedProp, clip.keyframes, selectedKeys, animatedProps]);

  const groupedProps = useMemo(() => {
    const groups: Record<string, typeof availableProps> = {};
    for (const def of availableProps) {
      const g = def.group === 'Color & FX' ? 'Effects' : def.group;
      if (!groups[g]) groups[g] = [];
      groups[g].push(def);
    }
    return groups;
  }, [availableProps]);

  const primarySelection = selectedKeys.length > 0 ? selectedKeys[selectedKeys.length - 1] : null;
  const primaryKeyframe = useMemo(() => {
    if (!primarySelection) return null;
    return (clip.keyframes[primarySelection.prop] || []).find((k) => k.id === primarySelection.id) || null;
  }, [clip.keyframes, primarySelection]);

  const isSelected = (prop: KeyframeProperty, id: string) =>
    selectedKeys.some((s) => s.prop === prop && s.id === id);

  const timeToPct = (t: number) => clamp((t / Math.max(0.05, clip.duration)) * 100, 0, 100);

  const handleTogglePropertyCheckbox = (prop: KeyframeProperty) => {
    const hasKfs = (clip.keyframes[prop]?.length || 0) > 0;
    if (!hasKfs) {
      handleAddPropertyTrack(prop);
      setFocusedProp(prop);
      return;
    }
    toggleTrackDisabled(prop);
    setFocusedProp(prop);
  };

  const handleAddPropertyTrack = (prop: KeyframeProperty) => {
    const val = evaluateProperty(clip, prop, localTime);
    onUpdateClip(
      clip.id,
      (c) => {
        const list = c.keyframes[prop] ? [...c.keyframes[prop]!] : [];
        if (!list.some((k) => Math.abs(k.time - localTime) < 0.04)) {
          list.push({
            id: uid('kf'),
            time: Number(localTime.toFixed(3)),
            value: val,
            easing: 'easeInOut',
            enabled: true,
          });
        }
        return {
          ...c,
          disabledAnimationProps: (c.disabledAnimationProps || []).filter((p) => p !== prop),
          keyframes: { ...c.keyframes, [prop]: list.sort((a, b) => a.time - b.time) },
        };
      },
      true
    );
    setFocusedProp(prop);
    setAddPropOpen(false);
  };

  const handleDeleteSelected = () => {
    if (selectedKeys.length === 0) return;
    onUpdateClip(
      clip.id,
      (c) => {
        const nextKfs = { ...c.keyframes };
        for (const { prop, id } of selectedKeys) {
          const filtered = (nextKfs[prop] || []).filter((k) => k.id !== id);
          if (filtered.length > 0) nextKfs[prop] = filtered;
          else delete nextKfs[prop];
        }
        return { ...c, keyframes: nextKfs };
      },
      true
    );
    setSelectedKeys([]);
  };

  const handleCopy = () => {
    if (selectedKeys.length === 0) return;
    const items: { prop: KeyframeProperty; offset: number; kf: Keyframe }[] = [];
    let minTime = Infinity;
    for (const s of selectedKeys) {
      const kf = (clip.keyframes[s.prop] || []).find((k) => k.id === s.id);
      if (kf && kf.time < minTime) minTime = kf.time;
    }
    for (const s of selectedKeys) {
      const kf = (clip.keyframes[s.prop] || []).find((k) => k.id === s.id);
      if (kf) items.push({ prop: s.prop, offset: kf.time - minTime, kf: { ...kf } });
    }
    setClipboard(items);
  };

  const handlePaste = () => {
    if (clipboard.length === 0) return;
    onUpdateClip(
      clip.id,
      (c) => {
        const nextKfs = { ...c.keyframes };
        for (const item of clipboard) {
          const t = Number(clamp(localTime + item.offset, 0, c.duration).toFixed(3));
          const list = nextKfs[item.prop] ? [...nextKfs[item.prop]!] : [];
          list.push({ ...item.kf, id: uid('kf'), time: t, enabled: true });
          nextKfs[item.prop] = list.sort((a, b) => a.time - b.time);
        }
        return { ...c, keyframes: nextKfs };
      },
      true
    );
  };

  const handleDuplicate = () => {
    if (selectedKeys.length === 0) return;
    onUpdateClip(
      clip.id,
      (c) => {
        const nextKfs = { ...c.keyframes };
        for (const s of selectedKeys) {
          const list = nextKfs[s.prop] ? [...nextKfs[s.prop]!] : [];
          const kf = list.find((k) => k.id === s.id);
          if (kf) {
            list.push({
              ...kf,
              id: uid('kf'),
              time: Number(clamp(kf.time + 0.35, 0, c.duration).toFixed(3)),
            });
            nextKfs[s.prop] = list.sort((a, b) => a.time - b.time);
          }
        }
        return { ...c, keyframes: nextKfs };
      },
      true
    );
  };

  const startKfDrag = (e: React.PointerEvent, prop: KeyframeProperty, kf: Keyframe) => {
    e.preventDefault();
    e.stopPropagation();
    setFocusedProp(prop);

    if (e.shiftKey) {
      setSelectedKeys((prev) =>
        prev.some((s) => s.prop === prop && s.id === kf.id)
          ? prev.filter((s) => !(s.prop === prop && s.id === kf.id))
          : [...prev, { prop, id: kf.id }]
      );
    } else if (!isSelected(prop, kf.id)) {
      setSelectedKeys([{ prop, id: kf.id }]);
    }

    const track = laneRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const startX = e.clientX;
    const origTime = kf.time;
    onBeginHistoryBatch();

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      let nextTime = clamp(origTime + (dx / Math.max(1, rect.width)) * clip.duration, 0, clip.duration);
      if (Math.abs(nextTime - localTime) < clip.duration * 0.025) {
        nextTime = localTime;
      }
      onUpdateClip(clip.id, (c) => ({
        ...c,
        keyframes: {
          ...c.keyframes,
          [prop]: (c.keyframes[prop] || [])
            .map((item) =>
              item.id === kf.id ? { ...item, time: Number(nextTime.toFixed(3)) } : item
            )
            .sort((a, b) => a.time - b.time),
        },
      }));
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const toggleTrackDisabled = (prop: KeyframeProperty) => {
    onUpdateClip(
      clip.id,
      (c) => {
        const disabled = c.disabledAnimationProps || [];
        const next = disabled.includes(prop)
          ? disabled.filter((p) => p !== prop)
          : [...disabled, prop];
        return { ...c, disabledAnimationProps: next };
      },
      true
    );
  };

  const resetProperty = (prop: KeyframeProperty) => {
    onUpdateClip(
      clip.id,
      (c) => {
        const nextKfs = { ...c.keyframes };
        delete nextKfs[prop];
        return { ...c, keyframes: nextKfs };
      },
      true
    );
    setSelectedKeys((prev) => prev.filter((s) => s.prop !== prop));
    if (focusedProp === prop) setFocusedProp(null);
  };

  const reverseProperty = (prop: KeyframeProperty) => {
    onUpdateClip(
      clip.id,
      (c) => ({
        ...c,
        keyframes: {
          ...c.keyframes,
          [prop]: (c.keyframes[prop] || [])
            .map((kf) => ({ ...kf, time: Number(clamp(c.duration - kf.time, 0, c.duration).toFixed(3)) }))
            .sort((a, b) => a.time - b.time),
        },
      }),
      true
    );
  };

  const updateSelectedEasing = (easing: EasingType) => {
    if (selectedKeys.length === 0) return;
    onUpdateClip(
      clip.id,
      (c) => {
        const nextKfs = { ...c.keyframes };
        for (const s of selectedKeys) {
          nextKfs[s.prop] = (nextKfs[s.prop] || []).map((k) =>
            k.id === s.id ? { ...k, easing } : k
          );
        }
        return { ...c, keyframes: nextKfs };
      },
      true
    );
  };

  const compatiblePresets = ANIMATION_PRESETS.filter((p) => {
    if (p.appliesTo === 'any') return true;
    if (p.appliesTo === 'text') return clip.kind === 'text';
    if (p.appliesTo === 'audio') return clip.kind === 'audio' || clip.kind === 'video';
    return clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'color';
  });

  // Compute real value graph curve data for the active focused property
  const graphData = useMemo(() => {
    if (!activeGraphProp) return null;
    const def = PROPERTY_MAP[activeGraphProp];
    const kfs = clip.keyframes[activeGraphProp] || [];
    if (!def || kfs.length === 0) return null;

    const vals = kfs.map((k) => k.value);
    const curVal = evaluateProperty(clip, activeGraphProp, localTime);
    const minVal = Math.min(def.min, ...vals, curVal);
    const maxVal = Math.max(def.max, ...vals, curVal);
    const span = Math.max(0.001, maxVal - minVal);
    const samples = 48;
    const pathPts: string[] = [];
    for (let i = 0; i <= samples; i++) {
      const frac = i / samples;
      const t = frac * clip.duration;
      const v = evaluateProperty(clip, activeGraphProp, t);
      const x = frac * 100;
      const y = 92 - ((v - minVal) / span) * 82;
      pathPts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`);
    }
    return {
      def,
      kfs,
      curVal,
      minVal,
      maxVal,
      midVal: (minVal + maxVal) / 2,
      span,
      pathD: pathPts.join(' '),
      curY: 92 - ((curVal - minVal) / span) * 82,
    };
  }, [activeGraphProp, clip, localTime]);

  return (
    <div className="flex-1 min-h-0 bg-[#0d0c16] flex select-none overflow-hidden">
      {/* Left Category Tree Sidebar (matches Showcase Bottom-Left) */}
      <aside className="w-[216px] shrink-0 bg-[#13121f] border-r border-[#252238] flex flex-col min-h-0">
        <div className="h-[46px] shrink-0 px-4 border-b border-[#252238] flex items-center justify-between">
          <span className="text-[14px] font-semibold text-[#f7f6fc]">Keyframes</span>
          <button
            onClick={onClose}
            title="Exit Keyframe Studio (K)"
            className="text-[#8e87b0] hover:text-white transition-colors"
            aria-label="Close Keyframe Studio"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2.5 space-y-1">
          {Object.entries(groupedProps).map(([groupName, props]) => {
            const expanded = expandedGroups[groupName] ?? false;
            const animatedCount = props.filter((p) => (clip.keyframes[p.key]?.length || 0) > 0).length;
            return (
              <div key={groupName}>
                <button
                  onClick={() =>
                    setExpandedGroups((prev) => ({ ...prev, [groupName]: !expanded }))
                  }
                  className={`w-full px-3 py-2 rounded-lg flex items-center justify-between text-[12px] font-medium transition-colors ${
                    expanded
                      ? 'bg-[#2a1f4d] text-white border border-[#5b3fa8]/60'
                      : 'text-[#cfc9e8] border border-transparent hover:bg-[#1c1a2c]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    {expanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-[#c084fc]" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-[#847da6]" />
                    )}
                    {groupName}
                  </span>
                  {animatedCount > 0 && (
                    <span className="font-mono text-[10px] text-[#c084fc]">{animatedCount}</span>
                  )}
                </button>
                {expanded && (
                  <div className="mt-1 pl-4 space-y-1 pb-1">
                    {props.map((def) => {
                      const hasKfs = (clip.keyframes[def.key]?.length || 0) > 0;
                      const enabled = hasKfs && isPropertyAnimationEnabled(clip, def.key);
                      const isFocused = activeGraphProp === def.key;
                      return (
                        <div
                          key={def.key}
                          onClick={() => {
                            if (hasKfs) setFocusedProp(def.key);
                          }}
                          className={`px-2 py-1.5 rounded-md flex items-center gap-2.5 text-[12px] cursor-pointer transition-colors ${
                            isFocused ? 'bg-[#2d2452]/80 text-white' : 'text-[#b8b3d4] hover:bg-[#1b192c]'
                          }`}
                        >
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleTogglePropertyCheckbox(def.key);
                            }}
                            title={
                              !hasKfs
                                ? `Add keyframe for ${def.label}`
                                : enabled
                                ? `Disable ${def.label} animation`
                                : `Re-enable ${def.label} animation`
                            }
                            className={`w-4 h-4 rounded-[4px] flex items-center justify-center border shrink-0 transition-colors ${
                              enabled
                                ? 'bg-[#7c3aed] border-[#a78bfa] text-white'
                                : hasKfs
                                ? 'bg-[#1c1a2c] border-[#5f5785]'
                                : 'bg-transparent border-[#3a3556] hover:border-[#8b5cf6]'
                            }`}
                          >
                            {enabled && <Check className="w-3 h-3 stroke-[3]" />}
                          </button>
                          <span className={`truncate flex-1 ${hasKfs && !enabled ? 'line-through opacity-50' : ''}`}>
                            {def.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </aside>

      {/* Right Main Area: Top Controls | Tall Glowing Curve Graph | Filmstrip + Diamond Lanes | Transport */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Top Toolbar (matching Ease In-Out + Curve Icon + Reset) */}
        <div className="h-[46px] shrink-0 px-4 bg-[#12111d] border-b border-[#252238] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[12px] font-medium text-[#bcb5dc] truncate max-w-[180px]">
              {clip.name}
            </span>

            <div className="relative">
              <button
                onClick={() => setAddPropOpen((v) => !v)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#261f42] hover:bg-[#332959] border border-[#3e346b] text-[11px] font-medium text-[#e9ddff] whitespace-nowrap"
              >
                <Plus className="w-3 h-3" />
                Property
              </button>
              {addPropOpen && (
                <div
                  onMouseLeave={() => setAddPropOpen(false)}
                  className="absolute top-full mt-1 left-0 w-48 max-h-64 overflow-y-auto overscroll-contain rounded-md bg-[#1a1829] border border-[#322d4c] shadow-2xl py-1 z-50"
                >
                  {availableProps.map((def) => (
                    <button
                      key={def.key}
                      onClick={() => handleAddPropertyTrack(def.key)}
                      className="w-full px-3 py-1.5 text-left text-[11px] text-[#ece9f8] hover:bg-[#2a2542] flex items-center justify-between gap-2"
                    >
                      <span>{def.label}</span>
                      <span className="text-[9px] text-[#847da6]">{def.group}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="relative">
              <button
                onClick={() => setPresetsOpen((v) => !v)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1d1b2d] hover:bg-[#28243d] border border-[#2f2b48] text-[11px] font-medium text-[#d4cff0] whitespace-nowrap"
              >
                <Sparkles className="w-3 h-3 text-[#c4b5fd]" />
                Presets
              </button>
              {presetsOpen && (
                <div
                  onMouseLeave={() => setPresetsOpen(false)}
                  className="absolute top-full mt-1 left-0 w-56 max-h-64 overflow-y-auto overscroll-contain rounded-md bg-[#1a1829] border border-[#322d4c] shadow-2xl py-1 z-50"
                >
                  {compatiblePresets.map((preset) => (
                    <button
                      key={preset.id}
                      onClick={() => {
                        onApplyPreset(preset.id);
                        setPresetsOpen(false);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-[#2a2542]"
                    >
                      <div className="text-[11px] font-medium text-[#f3f1fc]">{preset.name}</div>
                      <div className="text-[9px] text-[#8e87b0]">{preset.description}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="w-px h-4 bg-[#2d2945] mx-1" />

            <button
              onClick={handleCopy}
              disabled={selectedKeys.length === 0}
              title="Copy selected keyframes"
              className="p-1.5 rounded text-[#a49dc7] hover:text-white disabled:opacity-30"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={handlePaste}
              disabled={clipboard.length === 0}
              title="Paste keyframes at playhead"
              className="p-1.5 rounded text-[#a49dc7] hover:text-white disabled:opacity-30"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={handleDuplicate}
              disabled={selectedKeys.length === 0}
              title="Duplicate selected keyframes"
              className="px-1.5 py-1 rounded text-[#a49dc7] hover:text-white disabled:opacity-30 text-[11px] font-mono"
            >
              +1
            </button>
            <button
              onClick={handleDeleteSelected}
              disabled={selectedKeys.length === 0}
              title="Delete selected keyframes"
              className="p-1.5 rounded text-[#a49dc7] hover:text-[#fca5a5] disabled:opacity-30"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              value={primaryKeyframe?.easing || 'easeInOut'}
              disabled={!primaryKeyframe}
              onChange={(e) => updateSelectedEasing(e.target.value as EasingType)}
              className="bg-[#1c1a2c] border border-[#322d4c] rounded-md px-2.5 py-1 text-[11px] text-[#f0eef9] outline-none cursor-pointer disabled:opacity-50"
            >
              {(Object.keys(EASING_LABELS) as EasingType[]).map((key) => (
                <option key={key} value={key}>
                  {EASING_LABELS[key]}
                </option>
              ))}
            </select>
            <button
              onClick={() => setShowBezier((v) => !v)}
              title="Toggle Bézier handle editor"
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-medium ${
                showBezier
                  ? 'bg-[#7c3aed]/25 border-[#8b5cf6] text-[#e9ddff]'
                  : 'bg-[#1c1a2c] border-[#302c49] text-[#c5bfe0] hover:text-white'
              }`}
            >
              <Spline className="w-3.5 h-3.5" />
            </button>
            {activeGraphProp && (
              <button
                onClick={() => resetProperty(activeGraphProp)}
                title="Reset selected property keyframes"
                className="flex items-center gap-1 px-3 py-1 rounded-md bg-[#1d1b2d] hover:bg-[#2d2645] border border-[#302c49] text-[11px] font-medium text-[#d4cff0] hover:text-white"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Main Split: Tall Curve Graph + Filmstrip Timeline */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#0c0b15]">
        {/* (Removed duplicate inline tree — now rendered as full-height left sidebar above) */}
        <div className="hidden" />
          {/* Tall Glowing Value Curve Graph */}
          <div className="flex-1 min-h-[160px] border-b border-[#232035] px-5 py-4 flex items-stretch gap-3 relative overflow-hidden">
            {!graphData ? (
              <div className="flex-1 flex items-center justify-center text-center">
                <p className="text-[11px] text-[#847da6]">
                  Check any property on the left, click <strong>+ Property</strong>, or pick a <strong>Preset</strong> to plot its live animation curve.
                </p>
              </div>
            ) : (
              <>
                {/* Y-axis min/mid/max labels */}
                <div className="w-12 shrink-0 flex flex-col justify-between text-[9px] font-mono tabular-nums text-[#7c759e] py-1 text-right">
                  <span>{formatPropertyValue(graphData.def.key, graphData.maxVal)}</span>
                  <span>{formatPropertyValue(graphData.def.key, graphData.midVal)}</span>
                  <span>{formatPropertyValue(graphData.def.key, graphData.minVal)}</span>
                </div>

                {/* Live SVG Spline Graph */}
                <div className="flex-1 relative min-w-0">
                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="w-full h-full overflow-visible"
                  >
                    <defs>
                      <filter id="ksGraphGlow" x="-10%" y="-20%" width="120%" height="140%">
                        <feGaussianBlur stdDeviation="1.4" result="b" />
                        <feMerge>
                          <feMergeNode in="b" />
                          <feMergeNode in="SourceGraphic" />
                        </feMerge>
                      </filter>
                    </defs>
                    {/* Subtle horizontal grid */}
                    <line x1="0" y1="10" x2="100" y2="10" stroke="#232038" strokeWidth="0.6" />
                    <line x1="0" y1="51" x2="100" y2="51" stroke="#1e1b30" strokeWidth="0.6" strokeDasharray="2 2" />
                    <line x1="0" y1="92" x2="100" y2="92" stroke="#232038" strokeWidth="0.6" />

                    {/* Actual evaluated curve path */}
                    <path
                      d={graphData.pathD}
                      fill="none"
                      stroke="#a855f7"
                      strokeWidth="2.2"
                      vectorEffect="non-scaling-stroke"
                      filter="url(#ksGraphGlow)"
                    />
                  </svg>

                  {/* Playhead vertical marker + tooltip readout */}
                  <div
                    style={{ left: `${timeToPct(localTime)}%` }}
                    className="absolute top-0 bottom-0 w-px bg-[#e9ddff]/70 pointer-events-none"
                  >
                    <div className="absolute top-0 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[#231f3a] border border-[#4c3f80] text-[9px] font-mono tabular-nums text-[#f5f3ff] whitespace-nowrap shadow">
                      {graphData.def.label}: {formatPropertyValue(graphData.def.key, graphData.curVal)}
                    </div>
                  </div>

                  {/* Keyframe nodes on curve */}
                  {graphData.kfs.map((kf) => {
                    const sel = isSelected(graphData.def.key, kf.id);
                    const yPct = 92 - ((kf.value - graphData.minVal) / graphData.span) * 82;
                    return (
                      <button
                        key={kf.id}
                        onPointerDown={(e) => startKfDrag(e, graphData.def.key, kf)}
                        style={{ left: `${timeToPct(kf.time)}%`, top: `${yPct}%` }}
                        title={`${graphData.def.label}: ${formatPropertyValue(graphData.def.key, kf.value)} @ ${kf.time.toFixed(2)}s`}
                        className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 cursor-ew-resize transition-transform hover:scale-125 ${
                          sel
                            ? 'w-3 h-3 bg-white border-[#8b5cf6] shadow-[0_0_8px_rgba(139,92,246,0.9)] z-20'
                            : 'w-2.5 h-2.5 bg-[#a855f7] border-white z-10'
                        }`}
                      />
                    );
                  })}
                </div>
              </>
            )}

            {/* Optional inline Bézier handle editor */}
            {showBezier && primaryKeyframe && primarySelection && (
              <div className="w-[152px] shrink-0 pl-2 border-l border-[#252238] flex items-center justify-center">
                <CurveEditor
                  size={84}
                  easing={primaryKeyframe.easing}
                  bezier={primaryKeyframe.bezier}
                  onChangeBezier={(nextBezier) => {
                    onUpdateClip(
                      clip.id,
                      (c) => ({
                        ...c,
                        keyframes: {
                          ...c.keyframes,
                          [primarySelection.prop]: (c.keyframes[primarySelection.prop] || []).map((k) =>
                            k.id === primarySelection.id
                              ? { ...k, easing: 'bezier', bezier: nextBezier }
                              : k
                          ),
                        },
                      }),
                      false
                    );
                  }}
                />
              </div>
            )}
          </div>

          {/* Lower Filmstrip + Diamond Keyframe Timeline */}
          <div className="h-[164px] shrink-0 overflow-auto overscroll-contain bg-[#100f1a]">
            <div
              ref={laneRef}
              style={{ width: `${zoom * 100}%`, minWidth: '100%' }}
              className="relative"
            >
              {/* Ruler */}
              <div
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const t = clamp(((e.clientX - rect.left) / rect.width) * clip.duration, 0, clip.duration);
                  onSeek(clip.startTime + t);
                }}
                className="h-[24px] sticky top-0 z-20 border-b border-[#242136] bg-[#141320] relative cursor-ew-resize"
              >
                {[0, 0.25, 0.5, 0.75, 1].map((f) => (
                  <span
                    key={f}
                    style={{ left: `${f * 100}%` }}
                    className={`absolute top-1 text-[10px] font-mono tabular-nums text-[#8e87b0] ${
                      f === 1 ? '-translate-x-full pr-2' : f > 0 ? '-translate-x-1/2' : 'pl-2'
                    }`}
                  >
                    {formatTimecode(f * clip.duration).replace(/\.\d+$/, '')}
                  </span>
                ))}
              </div>

              {/* Filmstrip Preview Row with Diamond Markers (matches showcase Bottom-Left) */}
              {thumbnailUrl && (
                <div className="h-[54px] border-b border-[#242136] relative overflow-hidden bg-[#1a1829]">
                  <div
                    className="absolute inset-0 bg-repeat-x bg-left opacity-80 pointer-events-none"
                    style={{
                      backgroundImage: `url(${thumbnailUrl})`,
                      backgroundSize: 'auto 100%',
                    }}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0d0c16]/40 to-transparent pointer-events-none" />
                </div>
              )}

              {/* Property Lanes */}
              {animatedProps.map((prop) => {
                const kfs = clip.keyframes[prop] || [];
                const enabled = isPropertyAnimationEnabled(clip, prop);
                const def = PROPERTY_MAP[prop];
                const isFocused = activeGraphProp === prop;
                const firstPct = kfs.length > 0 ? timeToPct(kfs[0].time) : 0;
                const lastPct = kfs.length > 0 ? timeToPct(kfs[kfs.length - 1].time) : 0;
                return (
                  <div
                    key={prop}
                    onClick={() => setFocusedProp(prop)}
                    className={`h-[30px] border-b border-[#1d1a2e] relative transition-colors ${
                      isFocused ? 'bg-[#1a1530]' : 'hover:bg-[#161424]'
                    }`}
                  >
                    {/* Solid violet animation span bar matching showcase */}
                    {kfs.length >= 2 && (
                      <div
                        style={{ left: `${firstPct}%`, width: `${Math.max(4, lastPct - firstPct)}%` }}
                        className={`absolute top-1/2 -translate-y-1/2 h-[20px] rounded-md pointer-events-none ${
                          enabled
                            ? 'bg-gradient-to-r from-[#6d28d9] to-[#8b5cf6] border border-[#c084fc]/60'
                            : 'bg-[#2a273d]/45'
                        }`}
                      />
                    )}
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-white/95 flex items-center gap-1.5 pointer-events-none">
                      <Sparkles className="w-2.5 h-2.5 text-[#e9ddff]" />
                      {def?.label || prop} Animation
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        reverseProperty(prop);
                      }}
                      title="Reverse track keyframes"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-[#d4cff0]/70 hover:text-white z-20"
                    >
                      <ArrowLeftRight className="w-3 h-3" />
                    </button>

                    {/* Draggable diamond markers */}
                    {kfs.map((kf) => {
                      const sel = isSelected(prop, kf.id);
                      return (
                        <button
                          key={kf.id}
                          onPointerDown={(e) => startKfDrag(e, prop, kf)}
                          style={{ left: `${timeToPct(kf.time)}%` }}
                          title={`${def?.label || prop}: ${formatPropertyValue(prop, kf.value)} @ ${kf.time.toFixed(2)}s (${kf.easing})`}
                          className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rotate-45 border transition-transform hover:scale-125 cursor-ew-resize ${
                            sel
                              ? 'bg-white border-[#8b5cf6] scale-125 z-20 shadow-[0_0_8px_rgba(168,85,247,0.95)]'
                              : enabled
                              ? 'bg-[#e9ddff] border-[#7c3aed] z-10'
                              : 'bg-[#4b4663] border-[#1f1c2e] z-10'
                          }`}
                        />
                      );
                    })}
                  </div>
                );
              })}

              {/* Vertical playhead line */}
              <div
                style={{ left: `${timeToPct(localTime)}%` }}
                className="absolute top-0 bottom-0 w-[1.5px] bg-white pointer-events-none z-30 shadow-[0_0_8px_rgba(168,85,247,0.75)]"
              />
            </div>
          </div>

          {/* Bottom Transport & Zoom Bar (matches Showcase Bottom-Left) */}
          <div className="h-[44px] shrink-0 bg-[#12111d] border-t border-[#252238] px-4 flex items-center gap-4">
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => onSeek(clip.startTime)}
                title="Start of clip"
                className="p-1.5 text-[#cfc9e8] hover:text-white"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => onStepFrame?.(-1)}
                title="Previous frame"
                className="px-1 text-[#cfc9e8] hover:text-white text-[12px]"
              >
                ‹
              </button>
              <button
                onClick={onTogglePlay}
                title={isPlaying ? 'Pause' : 'Play'}
                className="w-7 h-7 rounded-full bg-[#1e1b2f] hover:bg-[#7c3aed] text-white flex items-center justify-center transition-colors"
              >
                {isPlaying ? <Pause className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current ml-0.5" />}
              </button>
              <button
                onClick={() => onStepFrame?.(1)}
                title="Next frame"
                className="px-1 text-[#cfc9e8] hover:text-white text-[12px]"
              >
                ›
              </button>
              <button
                onClick={() => onSeek(clip.startTime + clip.duration)}
                title="End of clip"
                className="p-1.5 text-[#cfc9e8] hover:text-white"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
            </div>

            <span className="font-mono tabular-nums text-[11px] text-[#e9e5f8] shrink-0">
              {formatTimecode(localTime)} <span className="text-[#5e5682]">/</span>{' '}
              <span className="text-[#8e87b0]">{formatTimecode(clip.duration)}</span>
            </span>

            <div className="flex-1 flex items-center">
              <input
                type="range"
                min={0}
                max={Math.max(0.1, clip.duration)}
                step={0.02}
                value={localTime}
                style={{ '--fill': `${timeToPct(localTime)}%` } as React.CSSProperties}
                onChange={(e) => onSeek(clip.startTime + parseFloat(e.target.value))}
                className="w-full studio-slider studio-slider-filled"
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => setZoom((z) => clamp(z - 0.25, 1, 3))}
                className="p-1 text-[#9e96c2] hover:text-white"
                aria-label="Zoom out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setZoom((z) => clamp(z + 0.25, 1, 3))}
                className="p-1 text-[#9e96c2] hover:text-white"
                aria-label="Zoom in"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
