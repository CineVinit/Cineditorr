import React from 'react';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Link2,
  RotateCcw,
  Unlink2,
} from 'lucide-react';
import {
  BorderPosition,
  BorderStyle,
  ClipBorder,
  ClipTransform,
  KeyframeProperty,
  TimelineClip,
  defaultBorder,
} from '../types/editor';
import { PropertyKeyframeBinding, PropertyRow, PropertySliderRow } from './PropertyRow';

interface CornersBorderSectionProps {
  clip: TimelineClip;
  open: boolean;
  onToggleOpen: () => void;
  valOf: (prop: KeyframeProperty) => number;
  bindKf: (prop: KeyframeProperty, linkedProp?: KeyframeProperty) => PropertyKeyframeBinding;
  setAnimatedProp: (
    prop: KeyframeProperty,
    value: number,
    baseUpdater: (c: TimelineClip) => TimelineClip
  ) => void;
  updateTransform: (patch: Partial<ClipTransform>) => void;
  onUpdateClip: (
    clipId: string,
    updater: (clip: TimelineClip) => TimelineClip,
    recordHistory?: boolean
  ) => void;
}

const RADIUS_PRESETS = [
  { label: '0%', value: 0, title: 'Sharp rectangular corners' },
  { label: '8%', value: 8, title: 'Subtle soft corners' },
  { label: '18%', value: 18, title: 'Rounded card' },
  { label: '50%', value: 50, title: 'Full pill / circle' },
];

export const CornersBorderSection: React.FC<CornersBorderSectionProps> = ({
  clip,
  open,
  onToggleOpen,
  valOf,
  bindKf,
  setAnimatedProp,
  updateTransform,
  onUpdateClip,
}) => {
  const isText = clip.kind === 'text';
  const textBgDisabled = isText && !clip.textStyle?.backgroundEnabled;
  const linked = clip.transform.cornersLinked ?? true;
  const bypass = Boolean(clip.transform.cornerBypass);
  const border: ClipBorder = clip.transform.border ?? defaultBorder();

  const updateBorder = (patch: Partial<ClipBorder>) => {
    onUpdateClip(clip.id, (c) => ({
      ...c,
      transform: {
        ...c.transform,
        border: { ...(c.transform.border ?? defaultBorder()), ...patch },
      },
    }));
  };

  const handleToggleLink = () => {
    if (linked) {
      const current = valOf('cornerRadius');
      updateTransform({
        cornersLinked: false,
        cornerRadiusTL: current,
        cornerRadiusTR: current,
        cornerRadiusBR: current,
        cornerRadiusBL: current,
      });
    } else {
      const avg = Number(
        (
          (valOf('cornerRadiusTL') +
            valOf('cornerRadiusTR') +
            valOf('cornerRadiusBR') +
            valOf('cornerRadiusBL')) /
          4
        ).toFixed(1)
      );
      updateTransform({
        cornersLinked: true,
        cornerRadius: avg,
        cornerRadiusTL: avg,
        cornerRadiusTR: avg,
        cornerRadiusBR: avg,
        cornerRadiusBL: avg,
      });
    }
  };

  const applyRadiusValue = (val: number) => {
    setAnimatedProp('cornerRadius', val, (c) => ({
      ...c,
      transform: {
        ...c.transform,
        cornerRadius: val,
        cornerRadiusTL: val,
        cornerRadiusTR: val,
        cornerRadiusBR: val,
        cornerRadiusBL: val,
      },
    }));
  };

  const handleResetAll = (e: React.MouseEvent) => {
    e.stopPropagation();
    onUpdateClip(
      clip.id,
      (c) => ({
        ...c,
        transform: {
          ...c.transform,
          cornerRadius: 0,
          cornerRadiusTL: 0,
          cornerRadiusTR: 0,
          cornerRadiusBR: 0,
          cornerRadiusBL: 0,
          cornersLinked: true,
          cornerBypass: false,
          border: defaultBorder(),
        },
      }),
      true
    );
  };

  const hasEffect =
    (clip.transform.cornerRadius ?? 0) > 0 ||
    (clip.transform.cornerRadiusTL ?? 0) > 0 ||
    (clip.transform.cornerRadiusTR ?? 0) > 0 ||
    (clip.transform.cornerRadiusBR ?? 0) > 0 ||
    (clip.transform.cornerRadiusBL ?? 0) > 0 ||
    border.enabled;

  return (
    <div className="py-2.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onToggleOpen}
          className="flex-1 flex items-center justify-between text-[12px] font-semibold text-[#e9e5f8] hover:text-white transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <span>Corners &amp; Border</span>
            {hasEffect && !bypass && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#a855f7]" aria-hidden="true" />
            )}
          </span>
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#a78bfa]" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#8e87b0]" />
          )}
        </button>

        {/* Before / After Compare Toggle */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            updateTransform({ cornerBypass: !bypass });
          }}
          title={
            bypass
              ? 'Showing original sharp corners (click to restore rounded/border)'
              : 'Compare before/after (temporarily hide rounding & border)'
          }
          className={`p-1 rounded transition-colors ${
            bypass
              ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
              : 'text-[#8e87b0] hover:text-white hover:bg-[#231f3a]'
          }`}
        >
          {bypass ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
        </button>

        <button
          type="button"
          onClick={handleResetAll}
          title="Reset all corner rounding and border settings"
          className="p-1 rounded text-[#8e87b0] hover:text-white hover:bg-[#231f3a] transition-colors"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      </div>

      {open && (
        <div className="space-y-2.5 pt-0.5">
          {textBgDisabled && (
            <div className="p-2 rounded-md bg-[#1b182c] border border-[#322c52] flex items-center justify-between gap-2">
              <span className="text-[10px] text-[#b8b3d4] leading-snug">
                Enable Background Box to round &amp; border this text.
              </span>
              <button
                type="button"
                onClick={() =>
                  onUpdateClip(clip.id, (c) => ({
                    ...c,
                    textStyle: c.textStyle
                      ? { ...c.textStyle, backgroundEnabled: true }
                      : undefined,
                  }))
                }
                className="shrink-0 px-2 py-1 rounded bg-[#7c3aed] hover:bg-[#8b5cf6] text-[10px] font-medium text-white transition-colors"
              >
                Enable
              </button>
            </div>
          )}

          {bypass && (
            <div className="px-2 py-1 rounded bg-amber-500/10 border border-amber-400/30 text-[10px] text-amber-200 flex items-center justify-between">
              <span>Comparing original (sharp)</span>
              <button
                type="button"
                onClick={() => updateTransform({ cornerBypass: false })}
                className="underline hover:text-white"
              >
                Show rounded
              </button>
            </div>
          )}

          {/* Quick Presets + Link / Unlink Toggle */}
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1">
              {RADIUS_PRESETS.map((p) => {
                const active = linked && Math.abs(valOf('cornerRadius') - p.value) < 0.25;
                return (
                  <button
                    key={p.label}
                    type="button"
                    title={p.title}
                    onClick={() => {
                      updateTransform({ cornersLinked: true });
                      applyRadiusValue(p.value);
                    }}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono border transition-colors ${
                      active
                        ? 'bg-[#7c3aed]/30 border-[#a855f7] text-[#ede9fe]'
                        : 'bg-[#1a1829] border-[#2d2945] text-[#9e96c2] hover:text-white'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={handleToggleLink}
              title={
                linked
                  ? 'Linked: all 4 corners change together (click to unlink)'
                  : 'Unlinked: adjust each corner independently (click to link)'
              }
              className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                linked
                  ? 'bg-[#7c3aed]/20 border-[#8b5cf6]/60 text-[#ddd6fe]'
                  : 'bg-[#1a1829] border-[#2d2945] text-[#9e96c2] hover:text-white'
              }`}
            >
              {linked ? <Link2 className="w-3 h-3" /> : <Unlink2 className="w-3 h-3" />}
              <span>{linked ? 'Linked' : 'Split'}</span>
            </button>
          </div>

          {/* Linked Overall Corner Radius OR 4 Individual Corner Sliders */}
          {linked ? (
            <PropertySliderRow
              label="Corner Radius"
              value={valOf('cornerRadius')}
              min={0}
              max={50}
              step={0.5}
              suffix="%"
              editableNumber
              keyframe={bindKf('cornerRadius')}
              onChange={applyRadiusValue}
              onReset={() => applyRadiusValue(0)}
            />
          ) : (
            <div className="space-y-1.5 pl-1 border-l border-[#302b4f]">
              {(
                [
                  { key: 'cornerRadiusTL' as const, label: 'Top-Left' },
                  { key: 'cornerRadiusTR' as const, label: 'Top-Right' },
                  { key: 'cornerRadiusBL' as const, label: 'Bottom-Left' },
                  { key: 'cornerRadiusBR' as const, label: 'Bottom-Right' },
                ] as const
              ).map((corner) => (
                <PropertySliderRow
                  key={corner.key}
                  label={corner.label}
                  value={valOf(corner.key)}
                  min={0}
                  max={50}
                  step={0.5}
                  suffix="%"
                  editableNumber
                  keyframe={bindKf(corner.key)}
                  onChange={(v) =>
                    setAnimatedProp(corner.key, v, (c) => ({
                      ...c,
                      transform: { ...c.transform, [corner.key]: v },
                    }))
                  }
                  onReset={() =>
                    setAnimatedProp(corner.key, 0, (c) => ({
                      ...c,
                      transform: { ...c.transform, [corner.key]: 0 },
                    }))
                  }
                />
              ))}
            </div>
          )}

          {/* Curved Border Customization */}
          <div className="pt-2 border-t border-[#252238] space-y-2">
            <label className="flex items-center justify-between text-[11px] font-medium text-[#d4cff0] cursor-pointer">
              <span>Curved Border</span>
              <input
                type="checkbox"
                checked={border.enabled}
                onChange={(e) => updateBorder({ enabled: e.target.checked })}
                className="accent-[#7c3aed]"
              />
            </label>

            {border.enabled && (
              <>
                <PropertyRow label="Border Color">
                  <div className="flex-1 flex items-center justify-end gap-2">
                    <label className="flex items-center gap-1 text-[10px] text-[#9e96c2]">
                      <input
                        type="color"
                        value={border.color}
                        onChange={(e) => updateBorder({ color: e.target.value })}
                        aria-label="Border color"
                        className="w-7 h-5 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                      />
                      <span className="font-mono uppercase text-[10px]">{border.color}</span>
                    </label>
                  </div>
                </PropertyRow>

                <PropertyRow label="Anim Target">
                  <div className="flex-1 flex items-center justify-end gap-2">
                    <input
                      type="color"
                      value={border.colorAnimTarget || '#ec4899'}
                      onChange={(e) => updateBorder({ colorAnimTarget: e.target.value })}
                      title="Target border color for keyframed Color Shift animation"
                      aria-label="Border target color"
                      className="w-7 h-5 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                    />
                  </div>
                </PropertyRow>

                <PropertySliderRow
                  label="Color Shift"
                  value={valOf('borderColorMix')}
                  min={0}
                  max={100}
                  step={1}
                  suffix="%"
                  editableNumber
                  keyframe={bindKf('borderColorMix')}
                  onChange={(v) =>
                    setAnimatedProp('borderColorMix', v, (c) => ({
                      ...c,
                      transform: {
                        ...c.transform,
                        border: { ...(c.transform.border ?? defaultBorder()), colorMix: v },
                      },
                    }))
                  }
                  onReset={() => updateBorder({ colorMix: 0 })}
                />

                <PropertySliderRow
                  label="Thickness"
                  value={valOf('borderWidth')}
                  min={0}
                  max={40}
                  step={0.5}
                  suffix="px"
                  editableNumber
                  keyframe={bindKf('borderWidth')}
                  onChange={(v) =>
                    setAnimatedProp('borderWidth', v, (c) => ({
                      ...c,
                      transform: {
                        ...c.transform,
                        border: { ...(c.transform.border ?? defaultBorder()), width: v },
                      },
                    }))
                  }
                  onReset={() => updateBorder({ width: 4 })}
                />

                <PropertySliderRow
                  label="Border Opacity"
                  value={Math.round(valOf('borderOpacity') * 100)}
                  min={0}
                  max={100}
                  step={1}
                  suffix="%"
                  editableNumber
                  keyframe={bindKf('borderOpacity')}
                  onChange={(v) =>
                    setAnimatedProp('borderOpacity', v / 100, (c) => ({
                      ...c,
                      transform: {
                        ...c.transform,
                        border: { ...(c.transform.border ?? defaultBorder()), opacity: v / 100 },
                      },
                    }))
                  }
                  onReset={() => updateBorder({ opacity: 1 })}
                />

                <PropertyRow label="Style">
                  <div className="flex-1 grid grid-cols-3 gap-1">
                    {(['solid', 'dashed', 'dotted'] as BorderStyle[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => updateBorder({ style: st })}
                        className={`py-0.5 rounded text-[10px] capitalize border transition-colors ${
                          border.style === st
                            ? 'bg-[#7c3aed]/30 border-[#a855f7] text-[#ede9fe]'
                            : 'bg-[#1a1829] border-[#2d2945] text-[#9e96c2] hover:text-white'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </PropertyRow>

                <PropertyRow label="Position">
                  <div className="flex-1 grid grid-cols-3 gap-1">
                    {(['inside', 'center', 'outside'] as BorderPosition[]).map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => updateBorder({ position: pos })}
                        className={`py-0.5 rounded text-[10px] capitalize border transition-colors ${
                          border.position === pos
                            ? 'bg-[#7c3aed]/30 border-[#a855f7] text-[#ede9fe]'
                            : 'bg-[#1a1829] border-[#2d2945] text-[#9e96c2] hover:text-white'
                        }`}
                      >
                        {pos}
                      </button>
                    ))}
                  </div>
                </PropertyRow>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
