import React, { useEffect, useState } from 'react';
import {
  Diamond,
  Trash2,
  RotateCcw,
  Link2,
  Unlink2,
  Volume2,
  Scissors,
  Snowflake,
  ArrowLeftRight,
  Crop,
  FlipHorizontal2,
  FlipVertical2,
  RotateCw,
  PanelBottomOpen,
  X,
  Plus,
  ChevronRight,
  ChevronDown,
} from 'lucide-react';
import {
  ClipEffects,
  ClipTransform,
  CropAspectPreset,
  EasingType,
  GuideSettings,
  KeyframeProperty,
  ProjectData,
  TextStyle,
  TimelineClip,
} from '../types/editor';
import { defaultEffects, defaultTransform } from '../types/editor';
import { clamp, formatTimecode, uid } from '../utils/format';
import {
  evaluateProperty,
  getBasePropertyValue,
  getPropertyKeyframeInfo,
  toggleKeyframeAtPlayhead,
  upsertKeyframe,
} from '../engine/keyframes';
import { getPropertiesForClip, PROPERTY_MAP } from '../engine/animationRegistry';
import { EASING_LABELS } from '../engine/interpolation';
import { CurveEditor } from './CurveEditor';
import { PropertyKeyframeBinding, PropertyRow, PropertySliderRow } from './PropertyRow';
import { TypographyInspector } from './TypographyInspector';
import { CornersBorderSection } from './CornersBorderSection';
import { ClipMotionSection } from './ClipMotionSection';
import { gainToDbLabel, SPEED_CURVE_PRESETS } from '../engine/clipAnimations';

type InspectorTab = 'video' | 'audio' | 'speed' | 'text' | 'keyframes';

interface InspectorPanelProps {
  project: ProjectData;
  selectedClip: TimelineClip | null;
  currentTime: number;
  width: number;
  cropMode: boolean;
  onToggleCropMode: () => void;
  onApplyCrop?: () => void;
  onCancelCrop?: () => void;
  onResetCrop?: () => void;
  onChangeCropAspect: (preset: CropAspectPreset) => void;
  onStampCropKeyframe: () => void;
  onOpenKeyframeDrawer: () => void;
  onUpdateClip: (
    clipId: string,
    updater: (clip: TimelineClip) => TimelineClip,
    recordHistory?: boolean
  ) => void;
  onAddKeyframe: (clipId: string, prop: KeyframeProperty, value: number, easing: EasingType) => void;
  onDeleteKeyframe: (clipId: string, prop: KeyframeProperty, keyframeId: string) => void;
  onSeek: (time: number) => void;
  onDetachAudio: (clipId: string) => void;
  onToggleFreeze: (clipId: string) => void;
  onUpdateGuides?: (patch: Partial<GuideSettings>) => void;
  onToast?: (msg: string) => void;
  autoKfEnabled?: boolean;
  onToggleAutoKf?: () => void;
}

// Shared aligned property rows live in ./PropertyRow.tsx

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  project,
  selectedClip,
  currentTime,
  width,
  cropMode,
  onToggleCropMode,
  onApplyCrop,
  onCancelCrop,
  onResetCrop,
  onChangeCropAspect,
  onStampCropKeyframe,
  onOpenKeyframeDrawer,
  onUpdateClip,
  onAddKeyframe,
  onDeleteKeyframe,
  onSeek,
  onDetachAudio,
  onToggleFreeze,
  onUpdateGuides,
  onToast,
  autoKfEnabled: controlledAutoKf,
  onToggleAutoKf,
}) => {
  const [tab, setTab] = useState<InspectorTab>('video');
  const [kfProp, setKfProp] = useState<KeyframeProperty>('positionX');
  const [kfEasing, setKfEasing] = useState<EasingType>('easeInOut');
  const [localAutoKfEnabled, setLocalAutoKfEnabled] = useState(true);
  const autoKfEnabled = controlledAutoKf ?? localAutoKfEnabled;
  const toggleAutoKf = () => {
    if (onToggleAutoKf) onToggleAutoKf();
    else setLocalAutoKfEnabled((v) => !v);
  };
  const [transformOpen, setTransformOpen] = useState(true);
  const [cropOpen, setCropOpen] = useState(false);
  const [cornersOpen, setCornersOpen] = useState(false);
  const [effectsOpen, setEffectsOpen] = useState(false);
  const [colorOpen, setColorOpen] = useState(false);

  useEffect(() => {
    if (!selectedClip) return;
    if (selectedClip.kind === 'audio' && (tab === 'video' || tab === 'text')) {
      setTab('audio');
    } else if (selectedClip.kind === 'text' && tab !== 'text' && tab !== 'keyframes') {
      setTab('text');
    } else if (selectedClip.kind !== 'text' && selectedClip.kind !== 'audio' && tab === 'text') {
      setTab('video');
    }
    const avail = getPropertiesForClip(selectedClip);
    if (avail.length > 0 && !avail.some((p) => p.key === kfProp)) {
      setKfProp(avail[0].key);
    }
  }, [selectedClip?.id, selectedClip?.kind]);

  if (!selectedClip) {
    const totalDuration = project.clips.reduce(
      (max, c) => Math.max(max, c.startTime + c.duration),
      0
    );
    return (
      <aside
        style={{ width }}
        className="shrink-0 bg-[#141320] border-l border-[#252238] flex flex-col min-h-0 select-none"
      >
        <div className="h-[42px] shrink-0 px-3.5 border-b border-[#252238] flex items-center text-[12px] font-semibold text-[#f3f1fc]">
          Project Details
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-4 text-[12px]">
          <div className="space-y-2.5">
            <div className="flex justify-between">
              <span className="text-[#8e87b0]">Project</span>
              <span className="text-[#f3f1fc] font-medium truncate max-w-[160px]">{project.name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8e87b0]">Aspect Ratio</span>
              <span className="font-mono tabular-nums text-[#ddd6fe]">{project.settings.aspectRatio}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8e87b0]">Preview Res</span>
              <span className="font-mono tabular-nums text-[#ddd6fe]">{project.settings.previewResolution}p</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8e87b0]">Frame Rate</span>
              <span className="font-mono tabular-nums text-[#ddd6fe]">{project.settings.fps} fps</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8e87b0]">Duration</span>
              <span className="font-mono tabular-nums text-[#ddd6fe]">{formatTimecode(totalDuration)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8e87b0]">Tracks</span>
              <span className="font-mono tabular-nums text-[#ddd6fe]">{project.tracks.length}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8e87b0]">Clips</span>
              <span className="font-mono tabular-nums text-[#ddd6fe]">{project.clips.length}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8e87b0]">Media Assets</span>
              <span className="font-mono tabular-nums text-[#ddd6fe]">{project.media.length}</span>
            </div>
          </div>
          <p className="pt-3 border-t border-[#252238] text-[11px] text-[#847da6] leading-relaxed">
            Select any clip to edit transforms, crop, audio, color effects, green screen chroma key, text styling, or keyframe any property.
          </p>
        </div>
      </aside>
    );
  }

  const isVisual = selectedClip.kind !== 'audio';
  const isText = selectedClip.kind === 'text';
  const hasAudioCapable = selectedClip.kind === 'video' || selectedClip.kind === 'audio';
  const localTime = clamp(currentTime - selectedClip.startTime, 0, selectedClip.duration);
  const availProps = getPropertiesForClip(selectedClip);
  const kfMeta = PROPERTY_MAP[kfProp] || availProps[0];
  const activeKeyframes = selectedClip.keyframes[kfProp] || [];

  const valOf = (prop: KeyframeProperty) => evaluateProperty(selectedClip, prop, localTime);

  const toggleDiamond = (prop: KeyframeProperty, linkedProp?: KeyframeProperty) => {
    onUpdateClip(
      selectedClip.id,
      (c) => {
        const res = toggleKeyframeAtPlayhead(c, prop, localTime, kfEasing, autoKfEnabled);
        let next = res.clip;
        if (linkedProp) {
          if (res.action === 'removed') {
            next = toggleKeyframeAtPlayhead(next, linkedProp, localTime, kfEasing, autoKfEnabled).clip;
          } else if (res.action === 'added') {
            const linkedVal = evaluateProperty(c, linkedProp, localTime);
            const snapped = Number(localTime.toFixed(3));
            const nextArmed =
              autoKfEnabled && !(next.armedAnimationProps || []).includes(linkedProp)
                ? [...(next.armedAnimationProps || []), linkedProp]
                : next.armedAnimationProps;
            next = {
              ...next,
              armedAnimationProps: nextArmed,
              keyframes: {
                ...next.keyframes,
                [linkedProp]: upsertKeyframe(next.keyframes[linkedProp], {
                  id: uid('kf'),
                  time: snapped,
                  value: linkedVal,
                  easing: kfEasing,
                  enabled: true,
                }),
              },
            };
          }
        }
        return next;
      },
      true
    );
  };

  const bindKf = (prop: KeyframeProperty, linkedProp?: KeyframeProperty): PropertyKeyframeBinding => {
    const info = getPropertyKeyframeInfo(selectedClip, prop, localTime);
    return {
      info,
      localTime,
      onToggle: () => toggleDiamond(prop, linkedProp),
      onPrev: () => {
        if (info.prevTime !== null) onSeek(selectedClip.startTime + info.prevTime);
      },
      onNext: () => {
        if (info.nextTime !== null) onSeek(selectedClip.startTime + info.nextTime);
      },
      showNav: true,
    };
  };

  // Updates base property value AND auto-stamps a keyframe at current playhead when auto-keyframing is active.
  const setAnimatedProp = (
    prop: KeyframeProperty,
    value: number,
    baseUpdater: (c: TimelineClip) => TimelineClip
  ) => {
    onUpdateClip(selectedClip.id, (c) => {
      const updated = baseUpdater(c);
      const shouldAutoStamp =
        autoKfEnabled &&
        (c.armedAnimationProps?.includes(prop) || (c.keyframes[prop]?.length || 0) > 0);
      if (shouldAutoStamp) {
        return {
          ...updated,
          keyframes: {
            ...updated.keyframes,
            [prop]: upsertKeyframe(updated.keyframes[prop], {
              id: uid('kf'),
              time: Number(localTime.toFixed(3)),
              value,
              easing: kfEasing,
              enabled: true,
            }),
          },
        };
      }
      return updated;
    });
  };

  const updateTransform = (patch: Partial<ClipTransform>) => {
    onUpdateClip(selectedClip.id, (clip) => ({
      ...clip,
      transform: { ...clip.transform, ...patch },
    }));
  };

  const updateEffects = (patch: Partial<ClipEffects>) => {
    onUpdateClip(selectedClip.id, (clip) => ({
      ...clip,
      effects: { ...clip.effects, ...patch },
    }));
  };

  const updateText = (patch: Partial<TextStyle>) => {
    onUpdateClip(selectedClip.id, (clip) => ({
      ...clip,
      textStyle: clip.textStyle ? { ...clip.textStyle, ...patch } : undefined,
      name: patch.text ? patch.text.slice(0, 24) : clip.name,
    }));
  };

  const tabs: { id: InspectorTab; label: string }[] = isText
    ? [
        { id: 'text', label: 'Text' },
        { id: 'video', label: 'Video' },
        { id: 'speed', label: 'Speed' },
      ]
    : isVisual
      ? [
          { id: 'video', label: 'Video' },
          { id: 'audio', label: 'Audio' },
          { id: 'speed', label: 'Speed' },
        ]
      : [
          { id: 'audio', label: 'Audio' },
          { id: 'speed', label: 'Speed' },
          { id: 'keyframes', label: 'Animate' },
        ];

  // Dedicated Live Crop Panel (matches showcase top-right panel)
  if (cropMode && isVisual && selectedClip.kind !== 'text') {
    const asset = selectedClip.mediaId
      ? project.media.find((m) => m.id === selectedClip.mediaId)
      : undefined;
    const natW = Math.max(1, asset?.width || 1280);
    const natH = Math.max(1, asset?.height || 720);
    const cx = selectedClip.transform.cropX ?? 0;
    const cy = selectedClip.transform.cropY ?? 0;
    const cw = selectedClip.transform.cropWidth ?? 100;
    const ch = selectedClip.transform.cropHeight ?? 100;
    const pxX = Math.round((cx / 100) * natW);
    const pxY = Math.round((cy / 100) * natH);
    const pxW = Math.max(1, Math.round((cw / 100) * natW));
    const pxH = Math.max(1, Math.round((ch / 100) * natH));
    const cropKfActive = Boolean(
      (selectedClip.keyframes.cropX?.length || 0) > 0 ||
        (selectedClip.keyframes.cropY?.length || 0) > 0 ||
        (selectedClip.keyframes.cropWidth?.length || 0) > 0 ||
        (selectedClip.keyframes.cropHeight?.length || 0) > 0 ||
        selectedClip.armedAnimationProps?.includes('cropX')
    );

    const setCropPx = (field: 'x' | 'y' | 'w' | 'h', rawPx: number) => {
      if (!Number.isFinite(rawPx)) return;
      let x = cx;
      let y = cy;
      let w = cw;
      let h = ch;
      if (field === 'x') x = clamp((rawPx / natW) * 100, 0, 100 - w);
      if (field === 'y') y = clamp((rawPx / natH) * 100, 0, 100 - h);
      if (field === 'w') w = clamp((rawPx / natW) * 100, 5, 100 - x);
      if (field === 'h') h = clamp((rawPx / natH) * 100, 5, 100 - y);
      const nextX = Number(x.toFixed(2));
      const nextY = Number(y.toFixed(2));
      const nextW = Number(w.toFixed(2));
      const nextH = Number(h.toFixed(2));
      const propMap: Record<'x' | 'y' | 'w' | 'h', { prop: KeyframeProperty; val: number }> = {
        x: { prop: 'cropX', val: nextX },
        y: { prop: 'cropY', val: nextY },
        w: { prop: 'cropWidth', val: nextW },
        h: { prop: 'cropHeight', val: nextH },
      };
      const target = propMap[field];
      setAnimatedProp(target.prop, target.val, (c) => ({
        ...c,
        transform: {
          ...c.transform,
          cropX: nextX,
          cropY: nextY,
          cropWidth: nextW,
          cropHeight: nextH,
        },
      }));
    };

    const toggleCropKeyframeArm = () => {
      onUpdateClip(
        selectedClip.id,
        (c) => {
          const armed = c.armedAnimationProps || [];
          const cropProps: KeyframeProperty[] = ['cropX', 'cropY', 'cropWidth', 'cropHeight'];
          const anyArmed = cropProps.some((p) => armed.includes(p));
          if (anyArmed) {
            return { ...c, armedAnimationProps: armed.filter((p) => !cropProps.includes(p)) };
          }
          const nextKfs = { ...c.keyframes };
          cropProps.forEach((p) => {
            nextKfs[p] = upsertKeyframe(nextKfs[p], {
              id: uid('kf'),
              time: Number(localTime.toFixed(3)),
              value: evaluateProperty(c, p, localTime),
              easing: 'easeInOut',
              enabled: true,
            });
          });
          return {
            ...c,
            armedAnimationProps: [...armed, ...cropProps.filter((p) => !armed.includes(p))],
            keyframes: nextKfs,
          };
        },
        true
      );
    };

    return (
      <aside
        style={{ width }}
        className="shrink-0 bg-[#141320] border-l border-[#252238] flex flex-col min-h-0 select-none"
      >
        <div className="h-[44px] shrink-0 px-4 border-b border-[#252238] flex items-center justify-between">
          <span className="text-[13px] font-semibold text-[#f5f3ff]">Crop</span>
          <button
            onClick={onCancelCrop || onToggleCropMode}
            title="Cancel crop (Esc)"
            aria-label="Cancel crop"
            className="text-[#8e87b0] hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 pr-3.5 space-y-4">
          {/* Aspect Ratio */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-[#b5aed6]">Aspect Ratio</label>
            <select
              value={selectedClip.transform.cropAspect || 'original'}
              onChange={(e) => onChangeCropAspect(e.target.value as CropAspectPreset)}
              className="w-full bg-[#1c1a2c] border border-[#302c49] focus:border-[#8b5cf6] rounded-md px-2.5 py-2 text-[12px] text-[#f3f1fc] outline-none cursor-pointer"
            >
              <option value="original">Original</option>
              <option value="16:9">16:9</option>
              <option value="9:16">9:16</option>
              <option value="1:1">1:1</option>
              <option value="4:3">4:3</option>
              <option value="3:4">3:4</option>
              <option value="free">Freeform</option>
            </select>
          </div>

          {/* Flip & Rotate */}
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => updateTransform({ flipH: !selectedClip.transform.flipH })}
                className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap ${
                  selectedClip.transform.flipH
                    ? 'bg-[#7c3aed]/25 border-[#8b5cf6] text-[#e9ddff]'
                    : 'bg-[#1c1a2c] border-[#302c49] text-[#cfc9e8] hover:text-white hover:bg-[#252239]'
                }`}
              >
                <FlipHorizontal2 className="w-3.5 h-3.5 shrink-0" />
                <span>Flip Horizontal</span>
              </button>
              <button
                onClick={() => updateTransform({ flipV: !selectedClip.transform.flipV })}
                className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap ${
                  selectedClip.transform.flipV
                    ? 'bg-[#7c3aed]/25 border-[#8b5cf6] text-[#e9ddff]'
                    : 'bg-[#1c1a2c] border-[#302c49] text-[#cfc9e8] hover:text-white hover:bg-[#252239]'
                }`}
              >
                <FlipVertical2 className="w-3.5 h-3.5 shrink-0" />
                <span>Flip Vertical</span>
              </button>
            </div>
            <button
              onClick={() =>
                updateTransform({
                  rotation: ((selectedClip.transform.rotation + 90 + 180) % 360) - 180,
                })
              }
              className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-md bg-[#1c1a2c] border border-[#302c49] hover:bg-[#252239] text-[11px] font-medium text-[#cfc9e8] hover:text-white transition-colors"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Rotate 90°</span>
            </button>
          </div>

          {/* Precision px fields with individual diamond keyframe buttons */}
          <div className="space-y-2.5 pt-2 border-t border-[#252238]">
            {(
              [
                { key: 'x', prop: 'cropX', label: 'X Position', val: Math.round((valOf('cropX') / 100) * natW) },
                { key: 'y', prop: 'cropY', label: 'Y Position', val: Math.round((valOf('cropY') / 100) * natH) },
                { key: 'w', prop: 'cropWidth', label: 'Width', val: Math.max(1, Math.round((valOf('cropWidth') / 100) * natW)) },
                { key: 'h', prop: 'cropHeight', label: 'Height', val: Math.max(1, Math.round((valOf('cropHeight') / 100) * natH)) },
              ] as const
            ).map(({ key, prop, label, val }) => (
              <PropertyRow
                key={key}
                label={label}
                labelWidthClass="w-[122px]"
                keyframe={bindKf(prop)}
              >
                <div className="flex items-center bg-[#1c1a2c] border border-[#302c49] focus-within:border-[#8b5cf6] rounded-md px-2 py-1 w-full">
                  <input
                    type="number"
                    value={val}
                    onChange={(e) => setCropPx(key, Number(e.target.value))}
                    className="w-full bg-transparent text-[12px] font-mono tabular-nums text-white outline-none text-right"
                  />
                  <span className="text-[10px] text-[#847da6] ml-1 shrink-0">px</span>
                </div>
              </PropertyRow>
            ))}
          </div>

          {/* Keyframe Toggle + Add Keyframe */}
          <div className="pt-3 border-t border-[#252238] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-[#e4e0f5]">Keyframe</span>
              <button
                onClick={toggleCropKeyframeArm}
                aria-label="Toggle crop keyframing"
                className={`w-10 h-5 rounded-full relative transition-colors ${
                  cropKfActive ? 'bg-[#7c3aed]' : 'bg-[#2c2842]'
                }`}
              >
                <span
                  className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                    cropKfActive ? 'left-[22px]' : 'left-0.5'
                  }`}
                />
              </button>
            </div>
            <button
              onClick={onStampCropKeyframe}
              className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-md bg-[#231f3a] hover:bg-[#2f294d] border border-[#42396e] text-[12px] font-medium text-[#e9ddff] transition-colors"
            >
              <Plus className="w-3.5 h-3.5 text-[#c4b5fd]" />
              <span>Add Keyframe</span>
            </button>
          </div>
        </div>

        {/* Footer Reset / Cancel / Apply */}
        <div className="shrink-0 p-3 border-t border-[#252238] bg-[#11101b] grid grid-cols-3 gap-2">
          <button
            onClick={onResetCrop}
            className="py-2 rounded-md bg-[#1e1b2f] hover:bg-[#29253f] border border-[#302c49] text-[12px] font-medium text-[#d4cff0] transition-colors"
          >
            Reset
          </button>
          <button
            onClick={onCancelCrop || onToggleCropMode}
            className="py-2 rounded-md bg-[#1e1b2f] hover:bg-[#29253f] border border-[#302c49] text-[12px] font-medium text-[#d4cff0] transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={onApplyCrop || onToggleCropMode}
            className="py-2 rounded-md bg-[#7c3aed] hover:bg-[#8b5cf6] text-[12px] font-semibold text-white transition-colors"
          >
            Apply
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside
      style={{ width }}
      className="shrink-0 bg-[#141320] border-l border-[#252238] flex flex-col min-h-0 select-none"
    >
      {/* Header tabs (Video | Audio | Speed matching Showcase) */}
      <div className="flex border-b border-[#252238] bg-[#11101b] shrink-0">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex-1 py-2.5 text-[12px] font-medium border-b-2 transition-colors whitespace-nowrap ${
              tab === t.id
                ? 'border-[#8b5cf6] text-[#f5f3ff] bg-[#161425]'
                : 'border-transparent text-[#8e87b0] hover:text-[#dfd9f5]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Compact Auto-Keyframe & Studio Bar */}
      <div className="h-[28px] shrink-0 px-3 border-b border-[#221f35] bg-[#12111d] flex items-center justify-between text-[10px]">
        <button
          type="button"
          onClick={toggleAutoKf}
          title={
            autoKfEnabled
              ? 'Auto-keyframe ON: editing an animated property stamps a keyframe at the playhead'
              : 'Auto-keyframe OFF: click a diamond manually to add keyframes'
          }
          className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded transition-colors ${
            autoKfEnabled
              ? 'text-[#e9d5ff] bg-[#7c3aed]/20 border border-[#8b5cf6]/40'
              : 'text-[#8e87b0] hover:text-white border border-transparent'
          }`}
        >
          <span
            className={`w-[7px] h-[7px] rotate-45 border-[1.5px] rounded-[1px] inline-block ${
              autoKfEnabled ? 'bg-[#a855f7] border-[#e9d5ff]' : 'border-[#635b87]'
            }`}
          />
          <span>Auto-KF</span>
        </button>
        <button
          type="button"
          onClick={onOpenKeyframeDrawer}
          className="inline-flex items-center gap-1 text-[#b8a9ea] hover:text-white transition-colors"
        >
          <Diamond className="w-2.5 h-2.5 text-[#a855f7]" />
          <span>
            {Object.values(selectedClip.keyframes).filter((k) => (k?.length || 0) > 0).length} animated
          </span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain pl-3 pr-3.5 py-2 min-h-0 divide-y divide-[#252238]">
        {tab === 'video' && isVisual && (
          <>
            {/* Accordion: Transform */}
            <div className="py-2.5 space-y-2.5">
              <button
                onClick={() => setTransformOpen((v) => !v)}
                className="w-full flex items-center justify-between text-[12px] font-semibold text-[#f3f1fc]"
              >
                <span>Transform</span>
                {transformOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-[#a78bfa]" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-[#8e87b0]" />
                )}
              </button>

              {transformOpen && (
                <div className="space-y-2.5 pt-1">
                  {/* Position X & Y — independent diamonds */}
                  <PropertySliderRow
                    label="Position X"
                    value={valOf('positionX')}
                    min={-100}
                    max={100}
                    step={0.5}
                    suffix="%"
                    keyframe={bindKf('positionX')}
                    onChange={(v) =>
                      setAnimatedProp('positionX', v, (c) => ({
                        ...c,
                        transform: { ...c.transform, positionX: v },
                      }))
                    }
                    onReset={() => updateTransform({ positionX: 0 })}
                  />
                  <PropertySliderRow
                    label="Position Y"
                    value={valOf('positionY')}
                    min={-100}
                    max={100}
                    step={0.5}
                    suffix="%"
                    keyframe={bindKf('positionY')}
                    onChange={(v) =>
                      setAnimatedProp('positionY', v, (c) => ({
                        ...c,
                        transform: { ...c.transform, positionY: v },
                      }))
                    }
                    onReset={() => updateTransform({ positionY: 0 })}
                  />

                  {/* Scale / Scale X & Y — independent diamonds */}
                  <div className="space-y-2">
                    <PropertySliderRow
                      label={selectedClip.transform.lockScale ? 'Scale' : 'Scale X'}
                      value={Math.round(valOf('scaleX') * 100)}
                      min={10}
                      max={400}
                      step={1}
                      suffix="%"
                      keyframe={bindKf(
                        'scaleX',
                        selectedClip.transform.lockScale ? 'scaleY' : undefined
                      )}
                      onChange={(pct) => {
                        const v = pct / 100;
                        setAnimatedProp('scaleX', v, (c) => ({
                          ...c,
                          transform: selectedClip.transform.lockScale
                            ? { ...c.transform, scaleX: v, scaleY: v }
                            : { ...c.transform, scaleX: v },
                          keyframes:
                            selectedClip.transform.lockScale &&
                            autoKfEnabled &&
                            (c.armedAnimationProps?.includes('scaleX') ||
                              (c.keyframes.scaleX?.length || 0) > 0)
                              ? {
                                  ...c.keyframes,
                                  scaleY: upsertKeyframe(c.keyframes.scaleY, {
                                    id: uid('kf'),
                                    time: Number(localTime.toFixed(3)),
                                    value: v,
                                    easing: kfEasing,
                                    enabled: true,
                                  }),
                                }
                              : c.keyframes,
                        }));
                      }}
                      onReset={() =>
                        updateTransform(
                          selectedClip.transform.lockScale
                            ? { scaleX: 1, scaleY: 1 }
                            : { scaleX: 1 }
                        )
                      }
                    />
                    {!selectedClip.transform.lockScale && (
                      <PropertySliderRow
                        label="Scale Y"
                        value={Math.round(valOf('scaleY') * 100)}
                        min={10}
                        max={400}
                        step={1}
                        suffix="%"
                        keyframe={bindKf('scaleY')}
                        onChange={(pct) =>
                          setAnimatedProp('scaleY', pct / 100, (c) => ({
                            ...c,
                            transform: { ...c.transform, scaleY: pct / 100 },
                          }))
                        }
                        onReset={() => updateTransform({ scaleY: 1 })}
                      />
                    )}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => updateTransform({ lockScale: !selectedClip.transform.lockScale })}
                        className="text-[10px] text-[#8e87b0] hover:text-[#e9ddff] flex items-center gap-1"
                      >
                        {selectedClip.transform.lockScale ? (
                          <Link2 className="w-3 h-3 text-[#a78bfa]" />
                        ) : (
                          <Unlink2 className="w-3 h-3" />
                        )}
                        {selectedClip.transform.lockScale ? 'Uniform Scale' : 'Free Scale'}
                      </button>
                    </div>
                  </div>

                  {/* Rotation */}
                  <PropertySliderRow
                    label="Rotation"
                    value={valOf('rotation')}
                    min={-180}
                    max={180}
                    step={0.5}
                    suffix="°"
                    keyframe={bindKf('rotation')}
                    onChange={(v) =>
                      setAnimatedProp('rotation', v, (c) => ({
                        ...c,
                        transform: { ...c.transform, rotation: v },
                      }))
                    }
                    onReset={() => updateTransform({ rotation: 0 })}
                  />

                  {/* Opacity */}
                  <PropertySliderRow
                    label="Opacity"
                    value={Math.round(valOf('opacity') * 100)}
                    min={0}
                    max={100}
                    step={1}
                    suffix="%"
                    keyframe={bindKf('opacity')}
                    onChange={(v) =>
                      setAnimatedProp('opacity', v / 100, (c) => ({
                        ...c,
                        transform: { ...c.transform, opacity: v / 100 },
                      }))
                    }
                    onReset={() => updateTransform({ opacity: 1 })}
                  />

                  {/* Anchor X & Y */}
                  <PropertySliderRow
                    label="Anchor X"
                    value={valOf('anchorX')}
                    min={0}
                    max={100}
                    step={1}
                    suffix="%"
                    keyframe={bindKf('anchorX')}
                    onChange={(v) =>
                      setAnimatedProp('anchorX', v, (c) => ({
                        ...c,
                        transform: { ...c.transform, anchorX: v },
                      }))
                    }
                    onReset={() => updateTransform({ anchorX: 50 })}
                  />
                  <PropertySliderRow
                    label="Anchor Y"
                    value={valOf('anchorY')}
                    min={0}
                    max={100}
                    step={1}
                    suffix="%"
                    keyframe={bindKf('anchorY')}
                    onChange={(v) =>
                      setAnimatedProp('anchorY', v, (c) => ({
                        ...c,
                        transform: { ...c.transform, anchorY: v },
                      }))
                    }
                    onReset={() => updateTransform({ anchorY: 50 })}
                  />

                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => updateTransform(defaultTransform())}
                      className="text-[10px] text-[#8e87b0] hover:text-white flex items-center gap-1"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      Reset Transform
                    </button>
                    <button
                      type="button"
                      onClick={onOpenKeyframeDrawer}
                      className="text-[10px] text-[#c084fc] hover:text-[#e9ddff] flex items-center gap-1"
                    >
                      <Diamond className="w-2.5 h-2.5" />
                      Keyframes
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Accordion: Crop (with individual diamonds + button to launch Live Crop Studio) */}
            {!isText && (
              <div className="py-2.5 space-y-2.5">
                <button
                  onClick={() => setCropOpen((v) => !v)}
                  className="w-full flex items-center justify-between text-[12px] font-semibold text-[#e9e5f8] hover:text-white transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <Crop className="w-3.5 h-3.5 text-[#a78bfa]" />
                    Crop
                  </span>
                  {cropOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[#a78bfa]" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-[#8e87b0]" />
                  )}
                </button>
                {cropOpen && (
                  <div className="space-y-2.5 pt-1">
                    {(
                      [
                        { key: 'cropX', label: 'Crop X', min: 0, max: 95, step: 0.5, def: 0 },
                        { key: 'cropY', label: 'Crop Y', min: 0, max: 95, step: 0.5, def: 0 },
                        { key: 'cropWidth', label: 'Crop Width', min: 5, max: 100, step: 0.5, def: 100 },
                        { key: 'cropHeight', label: 'Crop Height', min: 5, max: 100, step: 0.5, def: 100 },
                      ] as const
                    ).map((cp) => (
                      <PropertySliderRow
                        key={cp.key}
                        label={cp.label}
                        value={valOf(cp.key)}
                        min={cp.min}
                        max={cp.max}
                        step={cp.step}
                        suffix="%"
                        keyframe={bindKf(cp.key)}
                        onChange={(v) =>
                          setAnimatedProp(cp.key, v, (c) => ({
                            ...c,
                            transform: { ...c.transform, [cp.key]: v },
                          }))
                        }
                        onReset={() => updateTransform({ [cp.key]: cp.def })}
                      />
                    ))}
                    <button
                      type="button"
                      onClick={onToggleCropMode}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md bg-[#231f3a] hover:bg-[#2f294d] border border-[#42396e] text-[11px] font-medium text-[#e9ddff] transition-colors"
                    >
                      <Crop className="w-3 h-3 text-[#c084fc]" />
                      Open Live Crop Studio
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Accordion: Corners & Curved Border (images, videos, mattes, and text backgrounds) */}
            <CornersBorderSection
              clip={selectedClip}
              open={cornersOpen}
              onToggleOpen={() => setCornersOpen((v) => !v)}
              valOf={valOf}
              bindKf={bindKf}
              setAnimatedProp={setAnimatedProp}
              updateTransform={updateTransform}
              onUpdateClip={onUpdateClip}
            />

            {/* Accordion: Effects */}
            {!isText && (
              <div className="py-2.5 space-y-2.5">
                <button
                  onClick={() => setEffectsOpen((v) => !v)}
                  className="w-full flex items-center justify-between text-[12px] font-semibold text-[#e9e5f8] hover:text-white transition-colors"
                >
                  <span>Effects</span>
                  {effectsOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[#a78bfa]" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-[#8e87b0]" />
                  )}
                </button>
                {effectsOpen && (
                  <div className="space-y-2.5 pt-1">
                    {(
                      [
                        { key: 'blur', label: 'Blur', min: 0, max: 20, step: 0.5, suffix: 'px', def: 0 },
                        { key: 'sharpen', label: 'Sharpen', min: 0, max: 100, step: 1, suffix: '%', def: 0 },
                        { key: 'vignette', label: 'Vignette', min: 0, max: 100, step: 1, suffix: '%', def: 0 },
                      ] as const
                    ).map((fx) => (
                      <PropertySliderRow
                        key={fx.key}
                        label={fx.label}
                        value={valOf(fx.key)}
                        min={fx.min}
                        max={fx.max}
                        step={fx.step}
                        suffix={fx.suffix}
                        keyframe={bindKf(fx.key)}
                        onChange={(v) =>
                          setAnimatedProp(fx.key, v, (c) => ({
                            ...c,
                            effects: { ...c.effects, [fx.key]: v },
                          }))
                        }
                        onReset={() => updateEffects({ [fx.key]: fx.def })}
                      />
                    ))}

                    <div className="pt-2 border-t border-[#252238] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-[#d4cff0]">Chroma Key</span>
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-[#9e96c2] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedClip.effects.chromaKeyEnabled}
                            onChange={(e) => updateEffects({ chromaKeyEnabled: e.target.checked })}
                            className="accent-[#7c3aed]"
                          />
                          Enable
                        </label>
                      </div>
                      {selectedClip.effects.chromaKeyEnabled && (
                        <div className="space-y-2.5">
                          <PropertyRow label="Key Color">
                            <div className="flex-1 flex justify-end">
                              <input
                                type="color"
                                value={selectedClip.effects.chromaKeyColor}
                                onChange={(e) => updateEffects({ chromaKeyColor: e.target.value })}
                                className="w-8 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                              />
                            </div>
                          </PropertyRow>
                          <PropertySliderRow
                            label="Tolerance"
                            value={valOf('chromaKeyTolerance')}
                            min={5}
                            max={95}
                            step={1}
                            suffix="%"
                            keyframe={bindKf('chromaKeyTolerance')}
                            onChange={(v) =>
                              setAnimatedProp('chromaKeyTolerance', v, (c) => ({
                                ...c,
                                effects: { ...c.effects, chromaKeyTolerance: v },
                              }))
                            }
                            onReset={() => updateEffects({ chromaKeyTolerance: 38 })}
                          />
                          <PropertySliderRow
                            label="Edge Soft"
                            value={valOf('chromaKeySoftness')}
                            min={0}
                            max={50}
                            step={1}
                            suffix="%"
                            keyframe={bindKf('chromaKeySoftness')}
                            onChange={(v) =>
                              setAnimatedProp('chromaKeySoftness', v, (c) => ({
                                ...c,
                                effects: { ...c.effects, chromaKeySoftness: v },
                              }))
                            }
                            onReset={() => updateEffects({ chromaKeySoftness: 12 })}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Accordion: Color Adjustment */}
            {!isText && (
              <div className="py-2.5 space-y-2.5">
                <button
                  onClick={() => setColorOpen((v) => !v)}
                  className="w-full flex items-center justify-between text-[12px] font-semibold text-[#e9e5f8] hover:text-white transition-colors"
                >
                  <span>Color Adjustment</span>
                  {colorOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[#a78bfa]" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-[#8e87b0]" />
                  )}
                </button>
                {colorOpen && (
                  <div className="space-y-2.5 pt-1">
                    {(
                      [
                        { key: 'brightness', label: 'Brightness', min: 20, max: 200, step: 1, suffix: '%', def: 100 },
                        { key: 'contrast', label: 'Contrast', min: 20, max: 200, step: 1, suffix: '%', def: 100 },
                        { key: 'saturation', label: 'Saturation', min: 0, max: 200, step: 1, suffix: '%', def: 100 },
                        { key: 'exposure', label: 'Exposure', min: -100, max: 100, step: 1, suffix: '', def: 0 },
                        { key: 'temperature', label: 'Temp', min: -100, max: 100, step: 1, suffix: '', def: 0 },
                        { key: 'tint', label: 'Tint', min: -100, max: 100, step: 1, suffix: '', def: 0 },
                        { key: 'grayscale', label: 'Grayscale', min: 0, max: 100, step: 1, suffix: '%', def: 0 },
                      ] as const
                    ).map((fx) => (
                      <PropertySliderRow
                        key={fx.key}
                        label={fx.label}
                        value={valOf(fx.key)}
                        min={fx.min}
                        max={fx.max}
                        step={fx.step}
                        suffix={fx.suffix}
                        keyframe={bindKf(fx.key)}
                        onChange={(v) =>
                          setAnimatedProp(fx.key, v, (c) => ({
                            ...c,
                            effects: { ...c.effects, [fx.key]: v },
                          }))
                        }
                        onReset={() => updateEffects({ [fx.key]: fx.def })}
                      />
                    ))}
                    <button
                      type="button"
                      onClick={() => updateEffects(defaultEffects())}
                      className="text-[10px] text-[#8e87b0] hover:text-white flex items-center gap-1 pt-1"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      Reset Color
                    </button>
                  </div>
                )}
              </div>
            )}
            {/* Accordion: Animations, Transitions & Shape Masks */}
            <ClipMotionSection
              clip={selectedClip}
              isText={isText}
              onUpdateClip={onUpdateClip}
            />
          </>
        )}

        {tab === 'audio' && (
          <div className="py-3 space-y-3">
            {!hasAudioCapable ? (
              <p className="text-[11px] text-[#8e87b0]">This clip has no audio track.</p>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[#f3f1fc] flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 text-[#a78bfa]" />
                    Audio Levels
                  </span>
                  <button
                    onClick={() =>
                      onUpdateClip(selectedClip.id, (c) => ({ ...c, muted: !c.muted }))
                    }
                    className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                      selectedClip.muted
                        ? 'bg-[#7f1d1d] text-[#fecaca]'
                        : 'bg-[#1d1b2f] text-[#cfc9e8] hover:text-white'
                    }`}
                  >
                    {selectedClip.muted ? 'Muted' : 'Mute'}
                  </button>
                </div>

                <div className="flex items-center justify-between text-[10px] font-mono text-[#a78bfa] px-0.5">
                  <span>Gain Readout</span>
                  <span className="tabular-nums text-white">
                    {gainToDbLabel(selectedClip.muted ? 0 : valOf('volume'))}
                  </span>
                </div>
                <PropertySliderRow
                  label="Volume"
                  value={Math.round(valOf('volume') * 100)}
                  min={0}
                  max={200}
                  step={5}
                  suffix="%"
                  keyframe={bindKf('volume')}
                  onChange={(v) =>
                    setAnimatedProp('volume', v / 100, (c) => ({ ...c, volume: v / 100 }))
                  }
                  onReset={() => onUpdateClip(selectedClip.id, (c) => ({ ...c, volume: 1 }))}
                />
                <PropertySliderRow
                  label="Balance"
                  value={valOf('pan')}
                  min={-1}
                  max={1}
                  step={0.05}
                  keyframe={bindKf('pan')}
                  onChange={(v) => setAnimatedProp('pan', v, (c) => ({ ...c, pan: v }))}
                  onReset={() => onUpdateClip(selectedClip.id, (c) => ({ ...c, pan: 0 }))}
                />
                <PropertySliderRow
                  label="Fade In"
                  value={selectedClip.fadeIn}
                  min={0}
                  max={Math.min(5, selectedClip.duration)}
                  step={0.1}
                  suffix="s"
                  onChange={(v) => onUpdateClip(selectedClip.id, (c) => ({ ...c, fadeIn: v }))}
                />
                <PropertySliderRow
                  label="Fade Out"
                  value={selectedClip.fadeOut}
                  min={0}
                  max={Math.min(5, selectedClip.duration)}
                  step={0.1}
                  suffix="s"
                  onChange={(v) => onUpdateClip(selectedClip.id, (c) => ({ ...c, fadeOut: v }))}
                />

                {selectedClip.kind === 'video' && (
                  <button
                    onClick={() => onDetachAudio(selectedClip.id)}
                    className="w-full flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-md bg-[#1d1b2f] hover:bg-[#2a2640] border border-[#302c49] text-[11px] font-medium text-[#e9e5f8] transition-colors"
                  >
                    <Scissors className="w-3.5 h-3.5 text-[#a78bfa]" />
                    Extract Audio Track
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {tab === 'speed' && (
          <div className="py-3 space-y-3">
            <span className="text-[12px] font-semibold text-[#f3f1fc] block">Speed & Playback</span>
            {(selectedClip.kind === 'video' || selectedClip.kind === 'audio') ? (
              <>
                <PropertySliderRow
                  label="Speed"
                  value={selectedClip.speed}
                  min={0.25}
                  max={4}
                  step={0.05}
                  suffix="×"
                  onChange={(speed) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      const sourceSpan = Math.max(0.2, c.duration * c.speed);
                      return { ...c, speed, duration: Math.max(0.2, sourceSpan / speed) };
                    })
                  }
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => onToggleFreeze(selectedClip.id)}
                    className={`flex items-center justify-center gap-1.5 py-2 rounded-md border text-[11px] font-medium transition-colors ${
                      selectedClip.freezeFrame
                        ? 'bg-[#7c3aed]/25 border-[#8b5cf6] text-[#e9ddff]'
                        : 'bg-[#1c1a2c] border-[#302c49] text-[#cfc9e8] hover:text-white'
                    }`}
                  >
                    <Snowflake className="w-3.5 h-3.5" />
                    Freeze
                  </button>
                  <button
                    onClick={() =>
                      onUpdateClip(selectedClip.id, (c) => ({ ...c, reversed: !c.reversed }))
                    }
                    className={`flex items-center justify-center gap-1.5 py-2 rounded-md border text-[11px] font-medium transition-colors ${
                      selectedClip.reversed
                        ? 'bg-[#7c3aed]/25 border-[#8b5cf6] text-[#e9ddff]'
                        : 'bg-[#1c1a2c] border-[#302c49] text-[#cfc9e8] hover:text-white'
                    }`}
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    Reverse
                  </button>
                </div>
                <div className="pt-2 space-y-1.5 border-t border-[#252238]">
                  <span className="text-[11px] font-medium text-[#cfc9e8] block">Speed Curve</span>
                  <div className="grid grid-cols-2 gap-1">
                    {SPEED_CURVE_PRESETS.map((sc) => {
                      const active = (selectedClip.speedCurve ?? 'normal') === sc.id;
                      return (
                        <button
                          key={sc.id}
                          type="button"
                          title={sc.desc}
                          onClick={() =>
                            onUpdateClip(selectedClip.id, (c) => ({ ...c, speedCurve: sc.id }))
                          }
                          className={`py-1.5 px-2 rounded border text-[10px] text-left truncate transition-colors ${
                            active
                              ? 'bg-[#2a1f4a] border-[#8b5cf6] text-white font-semibold'
                              : 'bg-[#1a1829] border-[#2b2742] text-[#b9b2d8] hover:text-white'
                          }`}
                        >
                          {sc.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <PropertySliderRow
                label="Duration"
                value={selectedClip.duration}
                min={0.25}
                max={30}
                step={0.25}
                suffix="s"
                onChange={(d) => onUpdateClip(selectedClip.id, (c) => ({ ...c, duration: d }))}
              />
            )}

            <div className="pt-3 border-t border-[#252238] space-y-2">
              <button
                onClick={onOpenKeyframeDrawer}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-md bg-[#231f3a] hover:bg-[#2f294d] border border-[#42396e] text-[11px] font-medium text-[#e9ddff] transition-colors"
              >
                <PanelBottomOpen className="w-3.5 h-3.5 text-[#c084fc]" />
                Open Keyframe Studio
              </button>
            </div>
          </div>
        )}

        {tab === 'text' && isText && selectedClip.textStyle && (
          <TypographyInspector
            clip={selectedClip}
            guides={project.settings.guides}
            valOf={valOf}
            bindKf={bindKf}
            setAnimatedProp={setAnimatedProp}
            updateText={updateText}
            onUpdateClip={onUpdateClip}
            onUpdateGuides={onUpdateGuides}
            onToast={onToast}
          />
        )}

        {tab === 'keyframes' && kfMeta && (
          <div className="py-3 space-y-3">
            <button
              onClick={onOpenKeyframeDrawer}
              className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-md bg-[#231f3a] hover:bg-[#2f294d] border border-[#42396e] text-[11px] font-medium text-[#e9ddff] transition-colors"
            >
              <PanelBottomOpen className="w-3.5 h-3.5 text-[#c084fc]" />
              Open Full Keyframe Studio
            </button>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-[10px] text-[#8e87b0]">Property</label>
                <select
                  value={kfProp}
                  onChange={(e) => setKfProp(e.target.value as KeyframeProperty)}
                  className="w-full bg-[#1c1a2c] border border-[#302c49] rounded px-2 py-1.5 text-[11px] text-white outline-none"
                >
                  {availProps.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] text-[#8e87b0]">Interpolation</label>
                <select
                  value={kfEasing}
                  onChange={(e) => setKfEasing(e.target.value as EasingType)}
                  className="w-full bg-[#1c1a2c] border border-[#302c49] rounded px-2 py-1.5 text-[11px] text-white outline-none"
                >
                  {(Object.keys(EASING_LABELS) as EasingType[]).map((key) => (
                    <option key={key} value={key}>
                      {EASING_LABELS[key]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              onClick={() =>
                onAddKeyframe(
                  selectedClip.id,
                  kfProp,
                  getBasePropertyValue(selectedClip, kfProp),
                  kfEasing
                )
              }
              className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-md bg-[#2a1f4a] hover:bg-[#362861] border border-[#7c3aed]/70 text-[12px] font-medium text-[#f3e8ff] transition-colors"
            >
              <Diamond className="w-3.5 h-3.5 text-[#c084fc]" />
              <span>Add Keyframe at {localTime.toFixed(2)}s</span>
            </button>

            <div className="flex justify-center pt-1">
              <CurveEditor
                easing={kfEasing}
                bezier={activeKeyframes[activeKeyframes.length - 1]?.bezier}
                onChangeBezier={(nextBezier) => {
                  setKfEasing('bezier');
                  if (activeKeyframes.length > 0) {
                    const lastId = activeKeyframes[activeKeyframes.length - 1].id;
                    onUpdateClip(selectedClip.id, (c) => ({
                      ...c,
                      keyframes: {
                        ...c.keyframes,
                        [kfProp]: (c.keyframes[kfProp] || []).map((k) =>
                          k.id === lastId ? { ...k, easing: 'bezier', bezier: nextBezier } : k
                        ),
                      },
                    }));
                  }
                }}
              />
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px] text-[#9e96c2]">
                <span>{kfMeta.label} Keyframes</span>
                <span className="font-mono tabular-nums">{activeKeyframes.length}</span>
              </div>

              {activeKeyframes.length === 0 ? (
                <div className="py-4 px-3 text-center rounded-md border border-dashed border-[#322d4c] text-[11px] text-[#847da6]">
                  No keyframes yet for {kfMeta.label.toLowerCase()}.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {activeKeyframes.map((kf) => (
                    <div
                      key={kf.id}
                      className="p-2 rounded-md bg-[#1a1829] border border-[#2d2945] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <button
                          onClick={() => onSeek(selectedClip.startTime + kf.time)}
                          className="font-mono tabular-nums text-[#c084fc] hover:underline flex items-center gap-1"
                        >
                          <Diamond className="w-2.5 h-2.5 fill-current" />
                          {kf.time.toFixed(2)}s
                        </button>
                        <select
                          value={kf.easing}
                          onChange={(e) => {
                            const nextEasing = e.target.value as EasingType;
                            onUpdateClip(selectedClip.id, (c) => ({
                              ...c,
                              keyframes: {
                                ...c.keyframes,
                                [kfProp]: (c.keyframes[kfProp] || []).map((item) =>
                                  item.id === kf.id ? { ...item, easing: nextEasing } : item
                                ),
                              },
                            }));
                          }}
                          className="bg-[#12111d] border border-[#302c49] rounded px-1 py-0.5 text-[10px] text-[#d4cff0] outline-none"
                        >
                          {(Object.keys(EASING_LABELS) as EasingType[]).map((key) => (
                            <option key={key} value={key}>
                              {EASING_LABELS[key]}
                            </option>
                          ))}
                        </select>
                        <button
                          onClick={() => onDeleteKeyframe(selectedClip.id, kfProp, kf.id)}
                          className="text-[#8e87b0] hover:text-[#f87171]"
                          title="Delete keyframe"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                      <input
                        type="range"
                        min={kfMeta.min}
                        max={kfMeta.max}
                        step={kfMeta.step}
                        value={kf.value}
                        onChange={(e) => {
                          const nextVal = parseFloat(e.target.value);
                          onUpdateClip(selectedClip.id, (c) => ({
                            ...c,
                            keyframes: {
                              ...c.keyframes,
                              [kfProp]: (c.keyframes[kfProp] || []).map((item) =>
                                item.id === kf.id ? { ...item, value: nextVal } : item
                              ),
                            },
                          }));
                        }}
                        className="w-full studio-slider"
                      />
                      <div className="flex justify-between text-[10px] font-mono tabular-nums text-[#d4cff0]">
                        <span>Value</span>
                        <span>
                          {kf.value.toFixed(kfMeta.step < 0.05 ? 2 : kfMeta.step < 1 ? 1 : 0)}
                          {kfMeta.unit}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
