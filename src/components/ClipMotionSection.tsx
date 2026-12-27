import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Copy, ClipboardPaste, RotateCcw, Sparkles } from 'lucide-react';
import {
  ClipAnimComboType,
  ClipAnimInType,
  ClipAnimOutType,
  ClipAnimationSpec,
  ClipBlendMode,
  ClipMaskType,
  EasingType,
  TimelineClip,
  TransitionType,
} from '../types/editor';
import {
  BLEND_MODE_OPTIONS,
  CLIP_ANIM_COMBO_PRESETS,
  CLIP_ANIM_IN_PRESETS,
  CLIP_ANIM_OUT_PRESETS,
  CLIP_MASK_PRESETS,
  TRANSITION_PRESETS,
  TransitionCategory,
} from '../engine/clipAnimations';
import { EASING_LABELS } from '../engine/interpolation';

interface ClipMotionSectionProps {
  clip: TimelineClip;
  isText: boolean;
  onUpdateClip: (clipId: string, updater: (clip: TimelineClip) => TimelineClip) => void;
}

type MotionTab = 'in' | 'out' | 'combo' | 'transitions' | 'mask';

interface CopiedMotionAttributes {
  animIn?: ClipAnimationSpec<ClipAnimInType>;
  animOut?: ClipAnimationSpec<ClipAnimOutType>;
  animCombo?: ClipAnimationSpec<ClipAnimComboType>;
  transitionIn?: TimelineClip['transitionIn'];
  transitionOut?: TimelineClip['transitionOut'];
  maskType?: ClipMaskType;
  blendMode?: ClipBlendMode;
}

let copiedMotionBuffer: CopiedMotionAttributes | null = null;

const EASING_LIST: EasingType[] = [
  'linear',
  'easeIn',
  'easeOut',
  'easeInOut',
  'smooth',
  'bounce',
  'elastic',
  'back',
  'spring',
];

export const ClipMotionSection: React.FC<ClipMotionSectionProps> = ({
  clip,
  isText,
  onUpdateClip,
}) => {
  const [open, setOpen] = useState(false);
  const [subTab, setSubTab] = useState<MotionTab>('in');
  const [transCat, setTransCat] = useState<TransitionCategory>('Basic');
  const [hasCopied, setHasCopied] = useState(Boolean(copiedMotionBuffer));

  const tabs: { id: MotionTab; label: string }[] = isText
    ? [
        { id: 'in', label: 'In' },
        { id: 'out', label: 'Out' },
        { id: 'combo', label: 'Combo' },
        { id: 'transitions', label: 'Trans' },
      ]
    : [
        { id: 'in', label: 'In' },
        { id: 'out', label: 'Out' },
        { id: 'combo', label: 'Combo' },
        { id: 'transitions', label: 'Trans' },
        { id: 'mask', label: 'Blend' },
      ];

  const activeIn = clip.animIn?.type ?? 'none';
  const activeInDur = clip.animIn?.duration ?? 0.5;
  const activeInDelay = clip.animIn?.delay ?? 0;
  const activeInSpeed = clip.animIn?.speed ?? 1;
  const activeInIntensity = clip.animIn?.intensity ?? 1;
  const activeInEasing = clip.animIn?.easing ?? 'easeOut';

  const activeOut = clip.animOut?.type ?? 'none';
  const activeOutDur = clip.animOut?.duration ?? 0.5;
  const activeOutSpeed = clip.animOut?.speed ?? 1;
  const activeOutIntensity = clip.animOut?.intensity ?? 1;
  const activeOutEasing = clip.animOut?.easing ?? 'easeIn';

  const activeCombo = clip.animCombo?.type ?? 'none';
  const activeComboDur = clip.animCombo?.duration ?? 1.8;
  const activeComboSpeed = clip.animCombo?.speed ?? 1;
  const activeComboIntensity = clip.animCombo?.intensity ?? 1;

  const activeMask = clip.maskType ?? 'none';
  const activeBlend = clip.blendMode ?? 'source-over';

  const hasAnyActive =
    activeIn !== 'none' ||
    activeOut !== 'none' ||
    activeCombo !== 'none' ||
    clip.transitionIn.type !== 'none' ||
    clip.transitionOut.type !== 'none' ||
    activeMask !== 'none' ||
    activeBlend !== 'source-over';

  const handleCopyMotion = () => {
    copiedMotionBuffer = {
      animIn: clip.animIn ? { ...clip.animIn } : undefined,
      animOut: clip.animOut ? { ...clip.animOut } : undefined,
      animCombo: clip.animCombo ? { ...clip.animCombo } : undefined,
      transitionIn: { ...clip.transitionIn },
      transitionOut: { ...clip.transitionOut },
      maskType: clip.maskType,
      blendMode: clip.blendMode,
    };
    setHasCopied(true);
  };

  const handlePasteMotion = () => {
    if (!copiedMotionBuffer) return;
    const buf = copiedMotionBuffer;
    onUpdateClip(clip.id, (c) => ({
      ...c,
      animIn: buf.animIn ? { ...buf.animIn } : c.animIn,
      animOut: buf.animOut ? { ...buf.animOut } : c.animOut,
      animCombo: buf.animCombo ? { ...buf.animCombo } : c.animCombo,
      transitionIn: buf.transitionIn ? { ...buf.transitionIn } : c.transitionIn,
      transitionOut: buf.transitionOut ? { ...buf.transitionOut } : c.transitionOut,
      maskType: buf.maskType ?? c.maskType,
      blendMode: buf.blendMode ?? c.blendMode,
    }));
  };

  const handleResetAll = () => {
    onUpdateClip(clip.id, (c) => ({
      ...c,
      animIn: { type: 'none', duration: 0.5 },
      animOut: { type: 'none', duration: 0.5 },
      animCombo: { type: 'none', duration: 1.8 },
      transitionIn: { type: 'none', duration: 0.5 },
      transitionOut: { type: 'none', duration: 0.5 },
      maskType: 'none',
      blendMode: 'source-over',
    }));
  };

  const filteredTransitions = TRANSITION_PRESETS.filter(
    (tr) => tr.id === 'none' || tr.category === transCat
  );

  return (
    <div className="py-2.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex-1 flex items-center justify-between text-[12px] font-semibold text-[#e9e5f8] hover:text-white transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#a78bfa]" />
            Animation Studio
            {hasAnyActive && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#a855f7]" aria-hidden="true" />
            )}
          </span>
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#a78bfa]" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#8e87b0]" />
          )}
        </button>
      </div>

      {open && (
        <div className="space-y-2.5 pt-1">
          {/* Copy / Paste / Reset quick actions */}
          <div className="flex items-center gap-1 text-[10px]">
            <button
              type="button"
              onClick={handleCopyMotion}
              title="Copy animation & transition attributes"
              className="flex-1 flex items-center justify-center gap-1 py-1 rounded bg-[#1a1829] hover:bg-[#27233d] border border-[#2b2742] text-[#cfc9e8]"
            >
              <Copy className="w-2.5 h-2.5" />
              Copy
            </button>
            <button
              type="button"
              disabled={!hasCopied}
              onClick={handlePasteMotion}
              title="Paste copied animation attributes"
              className="flex-1 flex items-center justify-center gap-1 py-1 rounded bg-[#1a1829] hover:bg-[#27233d] border border-[#2b2742] text-[#cfc9e8] disabled:opacity-35"
            >
              <ClipboardPaste className="w-2.5 h-2.5" />
              Paste
            </button>
            <button
              type="button"
              onClick={handleResetAll}
              title="Reset all animations, transitions, mask, and blend mode"
              className="px-2 flex items-center justify-center gap-1 py-1 rounded bg-[#1a1829] hover:bg-[#2f1d28] border border-[#2b2742] text-[#fda4af]"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              Reset
            </button>
          </div>

          {/* Subtabs */}
          <div
            className={`grid gap-0.5 p-0.5 bg-[#161425] rounded border border-[#292540] text-[10px] ${
              isText ? 'grid-cols-4' : 'grid-cols-5'
            }`}
          >
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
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

          {/* IN ANIMATION */}
          {subTab === 'in' && (
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-1 max-h-48 overflow-y-auto pr-0.5">
                {CLIP_ANIM_IN_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        animIn: {
                          type: p.id as ClipAnimInType,
                          duration: activeIn === p.id ? activeInDur : p.defaultDuration,
                          delay: activeInDelay,
                          speed: activeInSpeed,
                          intensity: activeInIntensity,
                          easing: activeInEasing,
                        },
                      }))
                    }
                    className={`py-1.5 px-1 rounded border text-[10px] truncate transition-colors ${
                      activeIn === p.id
                        ? 'bg-[#2a1f4a] border-[#8b5cf6] text-white font-semibold'
                        : 'bg-[#1a1829] border-[#2b2742] text-[#b9b2d8] hover:text-white hover:border-[#4c3f7a]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {activeIn !== 'none' && (
                <div className="space-y-1.5 pt-1 border-t border-[#252238] text-[10px]">
                  <ControlSlider
                    label="Duration"
                    value={activeInDur}
                    min={0.1}
                    max={Math.max(0.5, Math.min(4, clip.duration))}
                    step={0.05}
                    format={(v) => `${v.toFixed(2)}s`}
                    onChange={(v) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        animIn: { ...(c.animIn ?? { type: activeIn, duration: 0.5 }), duration: v },
                      }))
                    }
                  />
                  <ControlSlider
                    label="Delay"
                    value={activeInDelay}
                    min={0}
                    max={Math.max(0.5, Math.min(3, clip.duration * 0.6))}
                    step={0.05}
                    format={(v) => `${v.toFixed(2)}s`}
                    onChange={(v) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        animIn: { ...(c.animIn ?? { type: activeIn, duration: activeInDur }), delay: v },
                      }))
                    }
                  />
                  <ControlSlider
                    label="Speed"
                    value={activeInSpeed}
                    min={0.25}
                    max={3}
                    step={0.05}
                    format={(v) => `${v.toFixed(2)}x`}
                    onChange={(v) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        animIn: { ...(c.animIn ?? { type: activeIn, duration: activeInDur }), speed: v },
                      }))
                    }
                  />
                  <ControlSlider
                    label="Intensity"
                    value={activeInIntensity}
                    min={0.2}
                    max={2}
                    step={0.05}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        animIn: { ...(c.animIn ?? { type: activeIn, duration: activeInDur }), intensity: v },
                      }))
                    }
                  />
                  <label className="flex items-center justify-between gap-2 text-[#b5aed6]">
                    <span>Easing</span>
                    <select
                      value={activeInEasing}
                      onChange={(e) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          animIn: {
                            ...(c.animIn ?? { type: activeIn, duration: activeInDur }),
                            easing: e.target.value as EasingType,
                          },
                        }))
                      }
                      className="bg-[#1c1a2c] border border-[#302c49] rounded px-1.5 py-0.5 text-[10px] text-white outline-none"
                    >
                      {EASING_LIST.map((ea) => (
                        <option key={ea} value={ea}>
                          {EASING_LABELS[ea]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </div>
          )}

          {/* OUT ANIMATION */}
          {subTab === 'out' && (
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-1 max-h-48 overflow-y-auto pr-0.5">
                {CLIP_ANIM_OUT_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        animOut: {
                          type: p.id as ClipAnimOutType,
                          duration: activeOut === p.id ? activeOutDur : p.defaultDuration,
                          speed: activeOutSpeed,
                          intensity: activeOutIntensity,
                          easing: activeOutEasing,
                        },
                      }))
                    }
                    className={`py-1.5 px-1 rounded border text-[10px] truncate transition-colors ${
                      activeOut === p.id
                        ? 'bg-[#2a1f4a] border-[#8b5cf6] text-white font-semibold'
                        : 'bg-[#1a1829] border-[#2b2742] text-[#b9b2d8] hover:text-white hover:border-[#4c3f7a]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {activeOut !== 'none' && (
                <div className="space-y-1.5 pt-1 border-t border-[#252238] text-[10px]">
                  <ControlSlider
                    label="Duration"
                    value={activeOutDur}
                    min={0.1}
                    max={Math.max(0.5, Math.min(4, clip.duration))}
                    step={0.05}
                    format={(v) => `${v.toFixed(2)}s`}
                    onChange={(v) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        animOut: { ...(c.animOut ?? { type: activeOut, duration: 0.5 }), duration: v },
                      }))
                    }
                  />
                  <ControlSlider
                    label="Speed"
                    value={activeOutSpeed}
                    min={0.25}
                    max={3}
                    step={0.05}
                    format={(v) => `${v.toFixed(2)}x`}
                    onChange={(v) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        animOut: { ...(c.animOut ?? { type: activeOut, duration: activeOutDur }), speed: v },
                      }))
                    }
                  />
                  <ControlSlider
                    label="Intensity"
                    value={activeOutIntensity}
                    min={0.2}
                    max={2}
                    step={0.05}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        animOut: { ...(c.animOut ?? { type: activeOut, duration: activeOutDur }), intensity: v },
                      }))
                    }
                  />
                  <label className="flex items-center justify-between gap-2 text-[#b5aed6]">
                    <span>Easing</span>
                    <select
                      value={activeOutEasing}
                      onChange={(e) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          animOut: {
                            ...(c.animOut ?? { type: activeOut, duration: activeOutDur }),
                            easing: e.target.value as EasingType,
                          },
                        }))
                      }
                      className="bg-[#1c1a2c] border border-[#302c49] rounded px-1.5 py-0.5 text-[10px] text-white outline-none"
                    >
                      {EASING_LIST.map((ea) => (
                        <option key={ea} value={ea}>
                          {EASING_LABELS[ea]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </div>
          )}

          {/* COMBO ANIMATION */}
          {subTab === 'combo' && (
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-1 max-h-48 overflow-y-auto pr-0.5">
                {CLIP_ANIM_COMBO_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        animCombo: {
                          type: p.id as ClipAnimComboType,
                          duration: activeCombo === p.id ? activeComboDur : p.defaultDuration,
                          speed: activeComboSpeed,
                          intensity: activeComboIntensity,
                        },
                      }))
                    }
                    className={`py-1.5 px-1 rounded border text-[10px] truncate transition-colors ${
                      activeCombo === p.id
                        ? 'bg-[#2a1f4a] border-[#8b5cf6] text-white font-semibold'
                        : 'bg-[#1a1829] border-[#2b2742] text-[#b9b2d8] hover:text-white hover:border-[#4c3f7a]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {activeCombo !== 'none' && (
                <div className="space-y-1.5 pt-1 border-t border-[#252238] text-[10px]">
                  {activeCombo !== 'kenBurns' && (
                    <ControlSlider
                      label="Cycle"
                      value={activeComboDur}
                      min={0.4}
                      max={5}
                      step={0.1}
                      format={(v) => `${v.toFixed(1)}s`}
                      onChange={(v) =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          animCombo: { ...(c.animCombo ?? { type: activeCombo, duration: 1.8 }), duration: v },
                        }))
                      }
                    />
                  )}
                  <ControlSlider
                    label="Speed"
                    value={activeComboSpeed}
                    min={0.25}
                    max={3}
                    step={0.05}
                    format={(v) => `${v.toFixed(2)}x`}
                    onChange={(v) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        animCombo: { ...(c.animCombo ?? { type: activeCombo, duration: activeComboDur }), speed: v },
                      }))
                    }
                  />
                  <ControlSlider
                    label="Intensity"
                    value={activeComboIntensity}
                    min={0.2}
                    max={2}
                    step={0.05}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        animCombo: { ...(c.animCombo ?? { type: activeCombo, duration: activeComboDur }), intensity: v },
                      }))
                    }
                  />
                </div>
              )}
            </div>
          )}

          {/* TRANSITIONS */}
          {subTab === 'transitions' && (
            <div className="space-y-2.5 text-[10px]">
              <div className="grid grid-cols-3 gap-0.5 p-0.5 bg-[#12101f] rounded border border-[#252238]">
                {(['Basic', 'Motion', 'Stylized'] as TransitionCategory[]).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setTransCat(cat)}
                    className={`py-0.5 rounded transition-colors ${
                      transCat === cat
                        ? 'bg-[#2a1f4a] text-[#ede9fe] font-semibold'
                        : 'text-[#8e87b0] hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[#b5aed6]">
                  <span>Transition In</span>
                  <span className="font-mono text-white">{clip.transitionIn.duration.toFixed(2)}s</span>
                </div>
                <select
                  value={clip.transitionIn.type}
                  onChange={(e) =>
                    onUpdateClip(clip.id, (c) => ({
                      ...c,
                      transitionIn: {
                        type: e.target.value as TransitionType,
                        duration: c.transitionIn.duration > 0 ? c.transitionIn.duration : 0.6,
                      },
                    }))
                  }
                  className="w-full bg-[#1c1a2c] border border-[#302c49] rounded px-2 py-1.5 text-[11px] text-white outline-none"
                >
                  {filteredTransitions.map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {tr.label}
                    </option>
                  ))}
                  {!filteredTransitions.some((t) => t.id === clip.transitionIn.type) && (
                    <option value={clip.transitionIn.type}>
                      {TRANSITION_PRESETS.find((t) => t.id === clip.transitionIn.type)?.label ?? clip.transitionIn.type}
                    </option>
                  )}
                </select>
                {clip.transitionIn.type !== 'none' && (
                  <input
                    type="range"
                    min={0.1}
                    max={Math.max(0.5, Math.min(3, clip.duration))}
                    step={0.05}
                    value={Math.min(clip.transitionIn.duration, Math.max(0.5, clip.duration))}
                    onChange={(e) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        transitionIn: { ...c.transitionIn, duration: Number(e.target.value) },
                      }))
                    }
                    className="w-full accent-[#7c3aed]"
                  />
                )}
              </div>

              <div className="space-y-1 pt-1 border-t border-[#252238]">
                <div className="flex items-center justify-between text-[#b5aed6]">
                  <span>Transition Out</span>
                  <span className="font-mono text-white">{clip.transitionOut.duration.toFixed(2)}s</span>
                </div>
                <select
                  value={clip.transitionOut.type}
                  onChange={(e) =>
                    onUpdateClip(clip.id, (c) => ({
                      ...c,
                      transitionOut: {
                        type: e.target.value as TransitionType,
                        duration: c.transitionOut.duration > 0 ? c.transitionOut.duration : 0.6,
                      },
                    }))
                  }
                  className="w-full bg-[#1c1a2c] border border-[#302c49] rounded px-2 py-1.5 text-[11px] text-white outline-none"
                >
                  {filteredTransitions.map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {tr.label}
                    </option>
                  ))}
                  {!filteredTransitions.some((t) => t.id === clip.transitionOut.type) && (
                    <option value={clip.transitionOut.type}>
                      {TRANSITION_PRESETS.find((t) => t.id === clip.transitionOut.type)?.label ?? clip.transitionOut.type}
                    </option>
                  )}
                </select>
                {clip.transitionOut.type !== 'none' && (
                  <input
                    type="range"
                    min={0.1}
                    max={Math.max(0.5, Math.min(3, clip.duration))}
                    step={0.05}
                    value={Math.min(clip.transitionOut.duration, Math.max(0.5, clip.duration))}
                    onChange={(e) =>
                      onUpdateClip(clip.id, (c) => ({
                        ...c,
                        transitionOut: { ...c.transitionOut, duration: Number(e.target.value) },
                      }))
                    }
                    className="w-full accent-[#7c3aed]"
                  />
                )}
              </div>
            </div>
          )}

          {/* BLEND MODE & MASK */}
          {subTab === 'mask' && !isText && (
            <div className="space-y-2.5 text-[10px]">
              <label className="flex items-center justify-between gap-2 text-[#b5aed6]">
                <span>Blend Mode</span>
                <select
                  value={activeBlend}
                  onChange={(e) =>
                    onUpdateClip(clip.id, (c) => ({
                      ...c,
                      blendMode: e.target.value as ClipBlendMode,
                    }))
                  }
                  className="bg-[#1c1a2c] border border-[#302c49] rounded px-2 py-1 text-[11px] text-white outline-none"
                >
                  {BLEND_MODE_OPTIONS.map((bm) => (
                    <option key={bm.id} value={bm.id}>
                      {bm.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="space-y-1 pt-1 border-t border-[#252238]">
                <span className="text-[#9e96c2] block">Shape Mask</span>
                <div className="grid grid-cols-3 gap-1">
                  {CLIP_MASK_PRESETS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        onUpdateClip(clip.id, (c) => ({
                          ...c,
                          maskType: m.id as ClipMaskType,
                        }))
                      }
                      className={`py-1.5 px-1 rounded border text-[10px] truncate transition-colors ${
                        activeMask === m.id
                          ? 'bg-[#2a1f4a] border-[#8b5cf6] text-white font-semibold'
                          : 'bg-[#1a1829] border-[#2b2742] text-[#b9b2d8] hover:text-white hover:border-[#4c3f7a]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const ControlSlider: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, step, format, onChange }) => (
  <label className="flex items-center justify-between gap-2 text-[#b5aed6]">
    <span>{label}</span>
    <div className="flex items-center gap-2">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, value))}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-24 accent-[#7c3aed]"
      />
      <span className="font-mono tabular-nums w-9 text-right text-white">{format(value)}</span>
    </div>
  </label>
);
