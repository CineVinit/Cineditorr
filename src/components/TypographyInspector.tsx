import React, { useEffect, useMemo, useState } from 'react';
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  Italic,
  Sparkles,
  Diamond,
  Grid3X3,
  AlertTriangle,
  Wand2,
} from 'lucide-react';
import {
  EasingType,
  GuideSettings,
  KeyframeProperty,
  KineticEffect,
  KineticOrder,
  KineticUnitMode,
  TextAnimation,
  TextMaskDirection,
  TextStyle,
  TimelineClip,
  defaultGuides,
} from '../types/editor';
import { POSITION_ANCHORS } from '../data/typographyPresets';
import { getAllFonts, isFontAvailable, subscribeFontLibrary } from '../engine/fontManager';
import { EASING_LABELS } from '../engine/interpolation';
import { generateAutoWordTimings } from '../engine/subtitleEngine';
import { convertTextAnimationToKeyframes } from '../engine/textRenderer';
import { PropertyKeyframeBinding, PropertyRow, PropertySliderRow } from './PropertyRow';

interface TypographyInspectorProps {
  clip: TimelineClip;
  guides?: GuideSettings;
  valOf: (prop: KeyframeProperty) => number;
  bindKf: (prop: KeyframeProperty, linkedProp?: KeyframeProperty) => PropertyKeyframeBinding;
  setAnimatedProp: (
    prop: KeyframeProperty,
    value: number,
    baseUpdater: (c: TimelineClip) => TimelineClip
  ) => void;
  updateText: (patch: Partial<TextStyle>) => void;
  onUpdateClip: (
    clipId: string,
    updater: (clip: TimelineClip) => TimelineClip,
    recordHistory?: boolean
  ) => void;
  onUpdateGuides?: (patch: Partial<GuideSettings>) => void;
  onToast?: (msg: string) => void;
}

type StudioSection = 'type' | 'style' | 'position' | 'motion' | 'subs';

const ANIMATION_OPTIONS: Array<{ value: TextAnimation; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'fade', label: 'Fade In / Out' },
  { value: 'slideUp', label: 'Slide Up' },
  { value: 'slideDown', label: 'Slide Down' },
  { value: 'slideLeft', label: 'Slide Left' },
  { value: 'slideRight', label: 'Slide Right' },
  { value: 'zoomIn', label: 'Zoom In' },
  { value: 'zoomOut', label: 'Zoom Out' },
  { value: 'pop', label: 'Pop Scale' },
  { value: 'typewriter', label: 'Typewriter' },
  { value: 'wordReveal', label: 'Word-by-Word' },
  { value: 'charReveal', label: 'Char-by-Char' },
  { value: 'trackingExpand', label: 'Tracking Expand' },
  { value: 'maskReveal', label: 'Mask Reveal' },
];

export const TypographyInspector: React.FC<TypographyInspectorProps> = ({
  clip,
  guides: rawGuides,
  valOf,
  bindKf,
  setAnimatedProp,
  updateText,
  onUpdateClip,
  onUpdateGuides,
  onToast,
}) => {
  const [section, setSection] = useState<StudioSection>('type');
  const [fontTick, setFontTick] = useState(0);
  const style = clip.textStyle;

  useEffect(() => subscribeFontLibrary(() => setFontTick((t) => t + 1)), []);
  const fonts = useMemo(() => getAllFonts(), [fontTick]);
  const guides = useMemo(() => ({ ...defaultGuides(), ...(rawGuides || {}) }), [rawGuides]);

  if (!style) return null;

  const fontMissing = !isFontAvailable(style.fontFamily);
  const wordTimings = style.wordTimings || [];

  const handleConvertToKeyframes = () => {
    const generated = convertTextAnimationToKeyframes(clip);
    const propCount = Object.keys(generated).length;
    if (propCount === 0) return;
    onUpdateClip(
      clip.id,
      (c) => ({
        ...c,
        keyframes: { ...c.keyframes, ...generated },
        textStyle: c.textStyle ? { ...c.textStyle, animation: 'none' } : undefined,
      }),
      true
    );
    onToast?.(`Converted animation to ${propCount} keyframed propert${propCount > 1 ? 'ies' : 'y'}`);
  };

  return (
    <div className="py-2.5 space-y-2.5">
      {/* Compact section pills */}
      <div className="grid grid-cols-5 gap-0.5 p-0.5 bg-[#181626] rounded-md border border-[#292540] text-[10px]">
        {(
          [
            { id: 'type', label: 'Type' },
            { id: 'style', label: 'Style' },
            { id: 'position', label: 'Pos' },
            { id: 'motion', label: 'Motion' },
            { id: 'subs', label: 'Words' },
          ] as const
        ).map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setSection(s.id)}
            className={`py-1 rounded font-medium transition-colors ${
              section === s.id
                ? 'bg-[#7c3aed] text-white'
                : 'text-[#8e87b0] hover:text-white'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* TYPE SECTION */}
      {section === 'type' && (
        <div className="space-y-2.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-[11px] text-[#9e96c2]">Text Content</label>
              <div className="flex items-center gap-0.5">
                {(
                  [
                    { val: 'none', label: 'Aa' },
                    { val: 'uppercase', label: 'AA' },
                    { val: 'lowercase', label: 'aa' },
                    { val: 'capitalize', label: 'Ab' },
                  ] as const
                ).map((tr) => (
                  <button
                    key={tr.val}
                    type="button"
                    onClick={() => updateText({ textTransform: tr.val })}
                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono ${
                      (style.textTransform ?? 'none') === tr.val
                        ? 'bg-[#7c3aed] text-white'
                        : 'bg-[#1b192b] text-[#9e96c2] hover:text-white'
                    }`}
                  >
                    {tr.label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              rows={3}
              value={style.text}
              onChange={(e) => updateText({ text: e.target.value })}
              className="w-full bg-[#1b192b] border border-[#2d2945] focus:border-[#8b5cf6] rounded-md p-2 text-[12px] text-white outline-none resize-none"
            />
          </div>

          {fontMissing && (
            <div className="p-2 rounded bg-amber-500/10 border border-amber-500/40 text-[10px] text-amber-200 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Missing "{style.fontFamily}" — pick fallback below.</span>
            </div>
          )}

          <div className="space-y-1">
            <label className="text-[11px] text-[#9e96c2]">Font Family</label>
            <select
              value={style.fontFamily}
              onChange={(e) => updateText({ fontFamily: e.target.value })}
              className="w-full bg-[#1b192b] border border-[#2d2945] focus:border-[#8b5cf6] rounded px-2 py-1.5 text-[11px] text-white outline-none"
            >
              {fontMissing && <option value={style.fontFamily}>{style.fontFamily} (Missing)</option>}
              {fonts.map((f) => (
                <option key={f.family} value={f.family}>
                  {f.family} ({f.category})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <select
              value={style.fontWeight}
              onChange={(e) =>
                updateText({ fontWeight: Number(e.target.value) as 400 | 500 | 600 | 700 })
              }
              className="col-span-2 bg-[#1b192b] border border-[#2d2945] focus:border-[#8b5cf6] rounded px-2 py-1 text-[11px] text-white outline-none"
            >
              <option value={400}>Regular (400)</option>
              <option value={500}>Medium (500)</option>
              <option value={600}>SemiBold (600)</option>
              <option value={700}>Bold (700)</option>
            </select>
            <button
              type="button"
              onClick={() =>
                updateText({ fontStyle: style.fontStyle === 'italic' ? 'normal' : 'italic' })
              }
              className={`flex items-center justify-center gap-1 rounded border text-[11px] transition-colors ${
                style.fontStyle === 'italic'
                  ? 'bg-[#7c3aed]/35 border-[#8b5cf6] text-white'
                  : 'bg-[#1b192b] border-[#2d2945] text-[#9e96c2] hover:text-white'
              }`}
              title="Toggle italic"
            >
              <Italic className="w-3 h-3" />
              Italic
            </button>
          </div>

          <PropertyRow label="Alignment">
            <div className="flex-1 flex items-center justify-end gap-1">
              {(
                [
                  { id: 'left', icon: AlignLeft },
                  { id: 'center', icon: AlignCenter },
                  { id: 'right', icon: AlignRight },
                ] as const
              ).map(({ id, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => updateText({ align: id })}
                  className={`p-1.5 rounded border transition-colors ${
                    style.align === id
                      ? 'bg-[#7c3aed]/35 border-[#8b5cf6] text-white'
                      : 'bg-[#1b192b] border-[#2d2945] text-[#9e96c2] hover:text-white'
                  }`}
                  title={`Align ${id}`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              ))}
              <label className="ml-1 flex items-center gap-1 text-[10px] text-[#9e96c2] cursor-pointer">
                <input
                  type="checkbox"
                  checked={style.kerning ?? true}
                  onChange={(e) => updateText({ kerning: e.target.checked })}
                  className="accent-[#7c3aed]"
                />
                Kern
              </label>
            </div>
          </PropertyRow>

          <PropertySliderRow
            label="Font Size"
            value={valOf('fontSize')}
            min={16}
            max={220}
            step={1}
            suffix="px"
            keyframe={bindKf('fontSize')}
            onChange={(v) =>
              setAnimatedProp('fontSize', v, (c) => ({
                ...c,
                textStyle: c.textStyle ? { ...c.textStyle, fontSize: v } : undefined,
              }))
            }
            onReset={() => updateText({ fontSize: 56 })}
          />
          <PropertySliderRow
            label="Letter Gap"
            value={valOf('letterSpacing')}
            min={-6}
            max={40}
            step={0.5}
            suffix="px"
            keyframe={bindKf('letterSpacing')}
            onChange={(v) =>
              setAnimatedProp('letterSpacing', v, (c) => ({
                ...c,
                textStyle: c.textStyle ? { ...c.textStyle, letterSpacing: v } : undefined,
              }))
            }
            onReset={() => updateText({ letterSpacing: 0 })}
          />
          <PropertySliderRow
            label="Word Gap"
            value={valOf('wordSpacing')}
            min={-8}
            max={48}
            step={0.5}
            suffix="px"
            keyframe={bindKf('wordSpacing')}
            onChange={(v) =>
              setAnimatedProp('wordSpacing', v, (c) => ({
                ...c,
                textStyle: c.textStyle ? { ...c.textStyle, wordSpacing: v } : undefined,
              }))
            }
            onReset={() => updateText({ wordSpacing: 0 })}
          />
          <PropertySliderRow
            label="Line Height"
            value={valOf('lineHeight')}
            min={0.75}
            max={3}
            step={0.05}
            suffix="×"
            keyframe={bindKf('lineHeight')}
            onChange={(v) =>
              setAnimatedProp('lineHeight', v, (c) => ({
                ...c,
                textStyle: c.textStyle ? { ...c.textStyle, lineHeight: v } : undefined,
              }))
            }
            onReset={() => updateText({ lineHeight: 1.24 })}
          />
          <PropertySliderRow
            label="Para Space"
            value={valOf('paragraphSpacing')}
            min={0}
            max={80}
            step={1}
            suffix="px"
            keyframe={bindKf('paragraphSpacing')}
            onChange={(v) =>
              setAnimatedProp('paragraphSpacing', v, (c) => ({
                ...c,
                textStyle: c.textStyle ? { ...c.textStyle, paragraphSpacing: v } : undefined,
              }))
            }
            onReset={() => updateText({ paragraphSpacing: 8 })}
          />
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
            onReset={() =>
              onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, opacity: 1 } }))
            }
          />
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
            onReset={() =>
              onUpdateClip(clip.id, (c) => ({ ...c, transform: { ...c.transform, rotation: 0 } }))
            }
          />
        </div>
      )}

      {/* STYLE SECTION */}
      {section === 'style' && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#181626] rounded border border-[#292540] text-[10px]">
            {(['solid', 'gradient'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => updateText({ fillMode: mode })}
                className={`py-1 rounded capitalize ${
                  (style.fillMode ?? 'solid') === mode
                    ? 'bg-[#312957] text-white'
                    : 'text-[#8e87b0] hover:text-white'
                }`}
              >
                {mode} Fill
              </button>
            ))}
          </div>

          {(style.fillMode ?? 'solid') === 'solid' ? (
            <>
              <PropertyRow label="Text Color">
                <div className="flex-1 flex items-center justify-end gap-1.5">
                  <input
                    type="color"
                    value={style.color}
                    onChange={(e) => updateText({ color: e.target.value })}
                    className="w-8 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                  />
                  <span className="text-[10px] font-mono text-[#9e96c2]">→</span>
                  <input
                    type="color"
                    value={style.colorAnimTarget || '#a855f7'}
                    title="Target color for animated Color Shift keyframe"
                    onChange={(e) => updateText({ colorAnimTarget: e.target.value })}
                    className="w-8 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                  />
                </div>
              </PropertyRow>
              <PropertySliderRow
                label="Color Shift"
                value={valOf('colorMix')}
                min={0}
                max={100}
                step={1}
                suffix="%"
                keyframe={bindKf('colorMix')}
                onChange={(v) =>
                  setAnimatedProp('colorMix', v, (c) => ({
                    ...c,
                    textStyle: c.textStyle ? { ...c.textStyle, colorMix: v } : undefined,
                  }))
                }
                onReset={() => updateText({ colorMix: 0 })}
              />
            </>
          ) : (
            <>
              <PropertyRow label="Gradient">
                <div className="flex-1 flex items-center justify-end gap-1.5">
                  <input
                    type="color"
                    value={style.gradientStart || style.color}
                    onChange={(e) => updateText({ gradientStart: e.target.value })}
                    className="w-8 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                  />
                  <input
                    type="color"
                    value={style.gradientEnd || '#a855f7'}
                    onChange={(e) => updateText({ gradientEnd: e.target.value })}
                    className="w-8 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                  />
                </div>
              </PropertyRow>
              <PropertySliderRow
                label="Angle"
                value={style.gradientAngle ?? 90}
                min={0}
                max={360}
                step={5}
                suffix="°"
                onChange={(v) => updateText({ gradientAngle: v })}
              />
            </>
          )}

          <PropertyRow label="Blend Mode">
            <select
              value={style.blendMode ?? 'source-over'}
              onChange={(e) => updateText({ blendMode: e.target.value as TextStyle['blendMode'] })}
              className="w-full bg-[#1b192b] border border-[#2d2945] rounded px-1.5 py-1 text-[10px] text-white outline-none"
            >
              <option value="source-over">Normal</option>
              <option value="screen">Screen</option>
              <option value="multiply">Multiply</option>
              <option value="overlay">Overlay</option>
              <option value="lighten">Lighten</option>
              <option value="darken">Darken</option>
              <option value="difference">Difference</option>
            </select>
          </PropertyRow>

          {/* Outline */}
          <div className="pt-2 border-t border-[#252238] space-y-2">
            <PropertyRow label="Outline Color">
              <div className="flex-1 flex justify-end">
                <input
                  type="color"
                  value={style.strokeColor}
                  onChange={(e) => updateText({ strokeColor: e.target.value })}
                  className="w-8 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                />
              </div>
            </PropertyRow>
            <PropertySliderRow
              label="Outline"
              value={valOf('strokeWidth')}
              min={0}
              max={16}
              step={0.5}
              suffix="px"
              keyframe={bindKf('strokeWidth')}
              onChange={(v) =>
                setAnimatedProp('strokeWidth', v, (c) => ({
                  ...c,
                  textStyle: c.textStyle ? { ...c.textStyle, strokeWidth: v } : undefined,
                }))
              }
              onReset={() => updateText({ strokeWidth: 0 })}
            />
          </div>

          {/* Shadow */}
          <div className="pt-2 border-t border-[#252238] space-y-2">
            <label className="flex items-center justify-between text-[11px] text-[#b8b3d4] cursor-pointer">
              <span>Drop Shadow</span>
              <input
                type="checkbox"
                checked={style.shadow}
                onChange={(e) => updateText({ shadow: e.target.checked })}
                className="accent-[#7c3aed]"
              />
            </label>
            {style.shadow && (
              <>
                <PropertyRow label="Shadow Color">
                  <div className="flex-1 flex justify-end">
                    <input
                      type="color"
                      value={style.shadowColor || '#000000'}
                      onChange={(e) => updateText({ shadowColor: e.target.value })}
                      className="w-8 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                    />
                  </div>
                </PropertyRow>
                <PropertySliderRow
                  label="Shadow Op"
                  value={Math.round(valOf('shadowOpacity') * 100)}
                  min={0}
                  max={100}
                  step={5}
                  suffix="%"
                  keyframe={bindKf('shadowOpacity')}
                  onChange={(v) =>
                    setAnimatedProp('shadowOpacity', v / 100, (c) => ({
                      ...c,
                      textStyle: c.textStyle ? { ...c.textStyle, shadowOpacity: v / 100 } : undefined,
                    }))
                  }
                />
                <PropertySliderRow
                  label="Shadow Blur"
                  value={style.shadowBlur ?? 10}
                  min={0}
                  max={40}
                  step={1}
                  suffix="px"
                  onChange={(v) => updateText({ shadowBlur: v })}
                />
              </>
            )}
          </div>

          {/* Glow & Blur */}
          <div className="pt-2 border-t border-[#252238] space-y-2">
            <label className="flex items-center justify-between text-[11px] text-[#b8b3d4] cursor-pointer">
              <span>Glow (disabled in low-perf play)</span>
              <input
                type="checkbox"
                checked={style.glowEnabled ?? false}
                onChange={(e) => updateText({ glowEnabled: e.target.checked })}
                className="accent-[#7c3aed]"
              />
            </label>
            {style.glowEnabled && (
              <>
                <PropertyRow label="Glow Color">
                  <div className="flex-1 flex justify-end">
                    <input
                      type="color"
                      value={style.glowColor || '#a855f7'}
                      onChange={(e) => updateText({ glowColor: e.target.value })}
                      className="w-8 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                    />
                  </div>
                </PropertyRow>
                <PropertySliderRow
                  label="Glow Op"
                  value={Math.round(valOf('glowOpacity') * 100)}
                  min={0}
                  max={100}
                  step={5}
                  suffix="%"
                  keyframe={bindKf('glowOpacity')}
                  onChange={(v) =>
                    setAnimatedProp('glowOpacity', v / 100, (c) => ({
                      ...c,
                      textStyle: c.textStyle ? { ...c.textStyle, glowOpacity: v / 100 } : undefined,
                    }))
                  }
                />
                <PropertySliderRow
                  label="Glow Radius"
                  value={style.glowBlur ?? 18}
                  min={2}
                  max={48}
                  step={1}
                  suffix="px"
                  onChange={(v) => updateText({ glowBlur: v })}
                />
              </>
            )}
            <PropertySliderRow
              label="Text Blur"
              value={valOf('textBlur')}
              min={0}
              max={20}
              step={0.5}
              suffix="px"
              keyframe={bindKf('textBlur')}
              onChange={(v) =>
                setAnimatedProp('textBlur', v, (c) => ({
                  ...c,
                  textStyle: c.textStyle ? { ...c.textStyle, textBlur: v } : undefined,
                }))
              }
              onReset={() => updateText({ textBlur: 0 })}
            />
          </div>

          {/* Background Box / Poster Card */}
          <div className="pt-2 border-t border-[#252238] space-y-2">
            <label className="flex items-center justify-between text-[11px] text-[#b8b3d4] cursor-pointer">
              <span>Background / Poster Card</span>
              <input
                type="checkbox"
                checked={style.backgroundEnabled}
                onChange={(e) => updateText({ backgroundEnabled: e.target.checked })}
                className="accent-[#7c3aed]"
              />
            </label>
            {style.backgroundEnabled && (
              <>
                <PropertyRow label="Style">
                  <div className="flex-1 grid grid-cols-4 gap-0.5 bg-[#181626] p-0.5 rounded border border-[#2d2945] text-[10px]">
                    {(['box', 'banner', 'pill', 'poster'] as const).map((mode) => {
                      const active = (style.backgroundMode || 'box') === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => updateText({ backgroundMode: mode })}
                          className={`py-0.5 rounded capitalize transition-colors ${
                            active
                              ? 'bg-[#7c3aed] text-white font-medium'
                              : 'text-[#9e96c2] hover:text-white'
                          }`}
                        >
                          {mode}
                        </button>
                      );
                    })}
                  </div>
                </PropertyRow>

                <PropertyRow label="Fill">
                  <div className="flex-1 grid grid-cols-2 gap-0.5 bg-[#181626] p-0.5 rounded border border-[#2d2945] text-[10px]">
                    {(['solid', 'gradient'] as const).map((fm) => {
                      const active = (style.backgroundFillMode || 'solid') === fm;
                      return (
                        <button
                          key={fm}
                          type="button"
                          onClick={() => updateText({ backgroundFillMode: fm })}
                          className={`py-0.5 rounded capitalize transition-colors ${
                            active
                              ? 'bg-[#7c3aed] text-white font-medium'
                              : 'text-[#9e96c2] hover:text-white'
                          }`}
                        >
                          {fm}
                        </button>
                      );
                    })}
                  </div>
                </PropertyRow>

                {(style.backgroundFillMode || 'solid') === 'solid' ? (
                  <PropertyRow label="Box Color">
                    <div className="flex-1 flex justify-end">
                      <input
                        type="color"
                        value={style.backgroundColor}
                        onChange={(e) => updateText({ backgroundColor: e.target.value })}
                        className="w-8 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                      />
                    </div>
                  </PropertyRow>
                ) : (
                  <>
                    <PropertyRow label="Grad Colors">
                      <div className="flex-1 flex justify-end gap-1.5">
                        <input
                          type="color"
                          value={style.backgroundGradientStart || '#1e1b4b'}
                          onChange={(e) => updateText({ backgroundGradientStart: e.target.value })}
                          className="w-8 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                          title="Gradient start color"
                        />
                        <input
                          type="color"
                          value={style.backgroundGradientEnd || '#7c3aed'}
                          onChange={(e) => updateText({ backgroundGradientEnd: e.target.value })}
                          className="w-8 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                          title="Gradient end color"
                        />
                      </div>
                    </PropertyRow>
                    <PropertySliderRow
                      label="Grad Angle"
                      value={style.backgroundGradientAngle ?? 135}
                      min={0}
                      max={360}
                      step={5}
                      suffix="°"
                      onChange={(v) => updateText({ backgroundGradientAngle: v })}
                    />
                  </>
                )}

                {(style.backgroundMode || 'box') === 'poster' && (
                  <>
                    <PropertyRow label="Accent Bar">
                      <div className="flex-1 flex justify-end">
                        <input
                          type="color"
                          value={style.backgroundAccentColor || '#ec4899'}
                          onChange={(e) => updateText({ backgroundAccentColor: e.target.value })}
                          className="w-8 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                        />
                      </div>
                    </PropertyRow>
                    <PropertySliderRow
                      label="Min Width"
                      value={style.backgroundMinWidthPct ?? 60}
                      min={10}
                      max={100}
                      step={2}
                      suffix="%"
                      onChange={(v) => updateText({ backgroundMinWidthPct: v })}
                    />
                  </>
                )}

                <label className="flex items-center justify-between text-[11px] text-[#b8b3d4] cursor-pointer">
                  <span>Poster Shadow</span>
                  <input
                    type="checkbox"
                    checked={Boolean(style.backgroundShadow)}
                    onChange={(e) => updateText({ backgroundShadow: e.target.checked })}
                    className="accent-[#7c3aed]"
                  />
                </label>

                <PropertyRow label="Border">
                  <div className="flex-1 flex items-center justify-end gap-1.5">
                    <input
                      type="color"
                      value={style.backgroundBorderColor || '#a78bfa'}
                      onChange={(e) => updateText({ backgroundBorderColor: e.target.value })}
                      className="w-7 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
                    />
                    <input
                      type="number"
                      min={0}
                      max={20}
                      value={style.backgroundBorderWidth ?? 0}
                      onChange={(e) =>
                        updateText({
                          backgroundBorderWidth: Math.max(0, Math.min(20, Number(e.target.value) || 0)),
                        })
                      }
                      className="w-14 bg-[#1a1829] border border-[#322d4c] rounded px-1.5 py-0.5 text-[10px] font-mono text-white text-right outline-none"
                    />
                    <span className="text-[10px] text-[#8e87b0]">px</span>
                  </div>
                </PropertyRow>

                <PropertySliderRow
                  label="BG Opacity"
                  value={Math.round(valOf('backgroundOpacity') * 100)}
                  min={0}
                  max={100}
                  step={5}
                  suffix="%"
                  keyframe={bindKf('backgroundOpacity')}
                  onChange={(v) =>
                    setAnimatedProp('backgroundOpacity', v / 100, (c) => ({
                      ...c,
                      textStyle: c.textStyle ? { ...c.textStyle, backgroundOpacity: v / 100 } : undefined,
                    }))
                  }
                />
                <PropertySliderRow
                  label="Padding X"
                  value={Math.round((style.backgroundPaddingX ?? 0.45) * 100)}
                  min={0}
                  max={150}
                  step={5}
                  suffix="%"
                  onChange={(v) => updateText({ backgroundPaddingX: v / 100 })}
                />
                <PropertySliderRow
                  label="Padding Y"
                  value={Math.round((style.backgroundPaddingY ?? 0.25) * 100)}
                  min={0}
                  max={100}
                  step={5}
                  suffix="%"
                  onChange={(v) => updateText({ backgroundPaddingY: v / 100 })}
                />
                <PropertySliderRow
                  label="Corner Rad"
                  value={style.backgroundRadius ?? 10}
                  min={0}
                  max={40}
                  step={1}
                  suffix="px"
                  onChange={(v) => updateText({ backgroundRadius: v })}
                />
                <PropertySliderRow
                  label="BG Softness"
                  value={style.backgroundBlur ?? 0}
                  min={0}
                  max={24}
                  step={1}
                  suffix="px"
                  onChange={(v) => updateText({ backgroundBlur: v })}
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* POSITION & GUIDES SECTION */}
      {section === 'position' && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-[#c4b5fd] block">Quick 9-Point Placement</span>
            <div className="grid grid-cols-3 gap-1.5">
              {POSITION_ANCHORS.map((anchor) => {
                const active =
                  Math.abs(clip.transform.positionX - anchor.positionX) < 1 &&
                  Math.abs(clip.transform.positionY - anchor.positionY) < 1;
                return (
                  <button
                    key={anchor.id}
                    type="button"
                    onClick={() =>
                      onUpdateClip(
                        clip.id,
                        (c) => ({
                          ...c,
                          transform: {
                            ...c.transform,
                            positionX: anchor.positionX,
                            positionY: anchor.positionY,
                          },
                          textStyle: c.textStyle ? { ...c.textStyle, align: anchor.align } : undefined,
                        }),
                        true
                      )
                    }
                    className={`py-2 px-1 rounded border text-[9px] font-medium transition-colors ${
                      active
                        ? 'bg-[#7c3aed] border-[#a78bfa] text-white'
                        : 'bg-[#1a1829] border-[#2d2945] text-[#cfc9e8] hover:border-[#8b5cf6]/60'
                    }`}
                  >
                    {anchor.label}
                  </button>
                );
              })}
            </div>
          </div>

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
          />
          <PropertySliderRow
            label="Margin X"
            value={style.marginX ?? 5}
            min={0}
            max={25}
            step={1}
            suffix="%"
            onChange={(v) => updateText({ marginX: v })}
          />
          <PropertySliderRow
            label="Margin Y"
            value={style.marginY ?? 5}
            min={0}
            max={25}
            step={1}
            suffix="%"
            onChange={(v) => updateText({ marginY: v })}
          />

          {onUpdateGuides && (
            <div className="pt-2 border-t border-[#252238] space-y-1.5 text-[11px]">
              <div className="flex items-center gap-1.5 text-[#c4b5fd] font-medium mb-1">
                <Grid3X3 className="w-3.5 h-3.5" />
                <span>Preview Guides & Snapping</span>
              </div>
              {(
                [
                  { key: 'showSafeArea', label: 'Safe-Area Guides (90/80%)' },
                  { key: 'showCenterGuides', label: 'Center Crosshair' },
                  { key: 'showGrid', label: 'Grid & Rule of Thirds' },
                  { key: 'snapToCenter', label: 'Snap to Center' },
                  { key: 'snapToGuides', label: 'Snap to Guides & Margins' },
                ] as const
              ).map((g) => (
                <label
                  key={g.key}
                  className="flex items-center justify-between text-[#cfc9e8] cursor-pointer"
                >
                  <span>{g.label}</span>
                  <input
                    type="checkbox"
                    checked={guides[g.key]}
                    onChange={(e) => onUpdateGuides({ [g.key]: e.target.checked })}
                    className="accent-[#7c3aed]"
                  />
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MOTION & KINETIC SECTION */}
      {section === 'motion' && (
        <div className="space-y-2.5">
          <div className="space-y-1">
            <label className="text-[11px] text-[#9e96c2]">Animation Preset</label>
            <select
              value={style.animation}
              onChange={(e) => updateText({ animation: e.target.value as TextAnimation })}
              className="w-full bg-[#1b192b] border border-[#2d2945] focus:border-[#8b5cf6] rounded px-2 py-1.5 text-[11px] text-white outline-none"
            >
              {ANIMATION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <div className="space-y-1">
              <label className="text-[10px] text-[#8e87b0]">Direction</label>
              <select
                value={style.animationDirection ?? 'both'}
                onChange={(e) =>
                  updateText({ animationDirection: e.target.value as 'in' | 'out' | 'both' })
                }
                className="w-full bg-[#1b192b] border border-[#2d2945] rounded px-1.5 py-1 text-[10px] text-white outline-none"
              >
                <option value="in">Enter Only</option>
                <option value="out">Exit Only</option>
                <option value="both">Enter + Exit</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] text-[#8e87b0]">Easing</label>
              <select
                value={style.animationEasing ?? 'easeOut'}
                onChange={(e) => updateText({ animationEasing: e.target.value as EasingType })}
                className="w-full bg-[#1b192b] border border-[#2d2945] rounded px-1.5 py-1 text-[10px] text-white outline-none"
              >
                {(Object.keys(EASING_LABELS) as EasingType[]).map((key) => (
                  <option key={key} value={key}>
                    {EASING_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <PropertySliderRow
            label="Duration"
            value={style.animationDuration ?? 0.5}
            min={0.1}
            max={Math.max(1, clip.duration)}
            step={0.05}
            suffix="s"
            onChange={(v) => updateText({ animationDuration: v })}
          />
          <PropertySliderRow
            label="Delay"
            value={style.animationDelay ?? 0}
            min={0}
            max={Math.max(0.5, clip.duration - 0.1)}
            step={0.05}
            suffix="s"
            onChange={(v) => updateText({ animationDelay: v })}
          />

          <div className="pt-2 border-t border-[#252238] space-y-2">
            <PropertySliderRow
              label="Reveal Mask"
              value={valOf('maskProgress')}
              min={0}
              max={100}
              step={1}
              suffix="%"
              keyframe={bindKf('maskProgress')}
              onChange={(v) =>
                setAnimatedProp('maskProgress', v, (c) => ({
                  ...c,
                  textStyle: c.textStyle ? { ...c.textStyle, maskProgress: v } : undefined,
                }))
              }
            />
            <PropertyRow label="Mask Edge">
              <select
                value={style.maskDirection ?? 'left'}
                onChange={(e) => updateText({ maskDirection: e.target.value as TextMaskDirection })}
                className="w-full bg-[#1b192b] border border-[#2d2945] rounded px-1.5 py-1 text-[10px] text-white outline-none"
              >
                <option value="left">Left → Right</option>
                <option value="right">Right → Left</option>
                <option value="top">Top → Bottom</option>
                <option value="bottom">Bottom → Top</option>
                <option value="center">Center Out</option>
              </select>
            </PropertyRow>
          </div>

          {/* Kinetic Unit Engine */}
          <div className="pt-2 border-t border-[#252238] space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#c4b5fd]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Kinetic Unit Mode</span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'block', label: 'Whole' },
                  { id: 'word', label: 'Word' },
                  { id: 'char', label: 'Char' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => updateText({ kineticMode: m.id as KineticUnitMode })}
                  className={`py-1 rounded border text-[10px] font-medium ${
                    (style.kineticMode ?? 'block') === m.id
                      ? 'bg-[#7c3aed] border-[#a78bfa] text-white'
                      : 'bg-[#1a1829] border-[#2d2945] text-[#9e96c2] hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {((style.kineticMode && style.kineticMode !== 'block') ||
              style.animation === 'wordReveal' ||
              style.animation === 'charReveal') && (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  <div className="space-y-1">
                    <label className="text-[10px] text-[#8e87b0]">Order</label>
                    <select
                      value={style.kineticOrder ?? 'forward'}
                      onChange={(e) => updateText({ kineticOrder: e.target.value as KineticOrder })}
                      className="w-full bg-[#1b192b] border border-[#2d2945] rounded px-1.5 py-1 text-[10px] text-white outline-none"
                    >
                      <option value="forward">Forward</option>
                      <option value="reverse">Reverse</option>
                      <option value="center">Center Out</option>
                      <option value="random">Random (Seeded)</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] text-[#8e87b0]">Unit Effect</label>
                    <select
                      value={style.kineticEffect ?? 'slideUp'}
                      onChange={(e) => updateText({ kineticEffect: e.target.value as KineticEffect })}
                      className="w-full bg-[#1b192b] border border-[#2d2945] rounded px-1.5 py-1 text-[10px] text-white outline-none"
                    >
                      <option value="fade">Fade</option>
                      <option value="slideUp">Slide Up</option>
                      <option value="slideDown">Slide Down</option>
                      <option value="pop">Pop</option>
                      <option value="zoom">Zoom</option>
                      <option value="tracking">Spread</option>
                    </select>
                  </div>
                </div>
                <PropertySliderRow
                  label="Stagger"
                  value={style.kineticStagger ?? 0.04}
                  min={0.01}
                  max={0.3}
                  step={0.01}
                  suffix="s"
                  onChange={(v) => updateText({ kineticStagger: v })}
                />
              </>
            )}

            <button
              type="button"
              onClick={handleConvertToKeyframes}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md bg-[#231f3a] hover:bg-[#2f294d] border border-[#42396e] text-[10px] font-medium text-[#e9ddff] transition-colors"
            >
              <Diamond className="w-3 h-3 text-[#c084fc]" />
              Convert Preset to Universal Keyframes
            </button>
          </div>
        </div>
      )}

      {/* SUBTITLE WORD-LEVEL TIMING SECTION */}
      {section === 'subs' && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-[11px] text-[#cfc9e8] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(style.isSubtitle)}
                onChange={(e) =>
                  updateText({
                    isSubtitle: e.target.checked,
                    role: e.target.checked ? 'subtitle' : style.role,
                  })
                }
                className="accent-[#7c3aed]"
              />
              Mark as Subtitle Clip
            </label>
          </div>

          <PropertyRow label="Active Word">
            <div className="flex-1 flex justify-end">
              <input
                type="color"
                value={style.activeWordColor || '#facc15'}
                onChange={(e) => updateText({ activeWordColor: e.target.value })}
                className="w-8 h-6 rounded border border-[#322d4c] bg-transparent cursor-pointer"
              />
            </div>
          </PropertyRow>

          <button
            type="button"
            onClick={() => {
              const generated = generateAutoWordTimings(style.text, clip.duration);
              updateText({ wordTimings: generated, isSubtitle: true });
              onToast?.(`Generated ${generated.length} offline word timings`);
            }}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-[#7c3aed] hover:bg-[#8b5cf6] text-[11px] font-medium text-white transition-colors"
          >
            <Wand2 className="w-3.5 h-3.5" />
            Auto-Split Word Timing (Offline)
          </button>

          {wordTimings.length > 0 && (
            <>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => updateText({ wordTimings: undefined })}
                  className="text-[10px] text-[#8e87b0] hover:text-[#f87171]"
                >
                  Clear Word Timings
                </button>
              </div>
              <div className="space-y-1 max-h-[240px] overflow-y-auto pr-1">
                {wordTimings.map((wt, idx) => (
                  <div
                    key={`${wt.word}-${idx}`}
                    className="grid grid-cols-[1fr_50px_50px] gap-1 items-center text-[10px]"
                  >
                    <span className="truncate text-[#e4e0f5]">{wt.word}</span>
                    <input
                      type="number"
                      step={0.05}
                      min={0}
                      max={clip.duration}
                      value={wt.start}
                      onChange={(e) => {
                        const next = [...wordTimings];
                        next[idx] = { ...next[idx], start: Number(e.target.value) || 0 };
                        updateText({ wordTimings: next });
                      }}
                      className="bg-[#1b192b] border border-[#2d2945] rounded px-1 py-0.5 text-white font-mono text-right outline-none"
                    />
                    <input
                      type="number"
                      step={0.05}
                      min={0}
                      max={clip.duration}
                      value={wt.end}
                      onChange={(e) => {
                        const next = [...wordTimings];
                        next[idx] = { ...next[idx], end: Number(e.target.value) || 0 };
                        updateText({ wordTimings: next });
                      }}
                      className="bg-[#1b192b] border border-[#2d2945] rounded px-1 py-0.5 text-white font-mono text-right outline-none"
                    />
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
