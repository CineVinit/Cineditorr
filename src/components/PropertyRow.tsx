import React from 'react';
import { RotateCcw } from 'lucide-react';
import { clamp } from '../utils/format';
import { PropertyKeyframeInfo } from '../engine/keyframes';
import { DiamondKeyframeButton } from './DiamondKeyframeButton';

export interface PropertyKeyframeBinding {
  info: PropertyKeyframeInfo;
  localTime: number;
  onToggle: () => void;
  onPrev: () => void;
  onNext: () => void;
  showNav?: boolean;
}

interface PropertyRowProps {
  label: string;
  keyframe?: PropertyKeyframeBinding;
  labelWidthClass?: string;
  children: React.ReactNode;
}

/**
 * Consistent aligned property row enforcing:
 * [Property Name] [Diamond Button (+ optional < >)] [Slider / Input / Dropdown]
 */
export const PropertyRow: React.FC<PropertyRowProps> = ({
  label,
  keyframe,
  labelWidthClass = 'w-[106px]',
  children,
}) => {
  const isAnimated = keyframe && (keyframe.info.state === 'active' || keyframe.info.state === 'animated');

  return (
    <div className="flex items-center gap-1.5 min-h-[24px]">
      <div className={`${labelWidthClass} shrink-0 flex items-center justify-between gap-1 min-w-0`}>
        <span
          title={label}
          className={`text-[11px] truncate transition-colors ${
            isAnimated ? 'text-[#e9ddff] font-medium' : 'text-[#b8b3d4]'
          }`}
        >
          {label}
        </span>
        {keyframe ? (
          <DiamondKeyframeButton
            label={label}
            state={keyframe.info.state}
            count={keyframe.info.count}
            localTime={keyframe.localTime}
            hasPrev={keyframe.info.prevTime !== null}
            hasNext={keyframe.info.nextTime !== null}
            onToggle={keyframe.onToggle}
            onPrev={keyframe.onPrev}
            onNext={keyframe.onNext}
            showNav={keyframe.showNav}
          />
        ) : (
          <span className="w-[18px] shrink-0" aria-hidden="true" />
        )}
      </div>
      <div className="flex-1 min-w-0 flex items-center gap-1.5">{children}</div>
    </div>
  );
};

interface PropertySliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (val: number) => void;
  onReset?: () => void;
  keyframe?: PropertyKeyframeBinding;
  labelWidthClass?: string;
  editableNumber?: boolean;
}

export const PropertySliderRow: React.FC<PropertySliderRowProps> = ({
  label,
  value,
  min,
  max,
  step,
  suffix = '',
  onChange,
  onReset,
  keyframe,
  labelWidthClass,
  editableNumber = false,
}) => {
  const fillPct = clamp(((value - min) / Math.max(0.0001, max - min)) * 100, 0, 100);
  const formatted = Number.isInteger(step)
    ? Math.round(value).toString()
    : value.toFixed(step < 0.05 ? 2 : 1);

  return (
    <PropertyRow label={label} keyframe={keyframe} labelWidthClass={labelWidthClass}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--fill': `${fillPct}%` } as React.CSSProperties}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="flex-1 min-w-0 studio-slider studio-slider-filled"
      />
      <div className="w-[56px] shrink-0 flex items-center justify-end gap-0.5 bg-[#1b192b] border border-[#2d2945] rounded-md px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-[#f0eef9] focus-within:border-[#8b5cf6]">
        {editableNumber ? (
          <input
            type="number"
            min={min}
            max={max}
            step={step}
            value={formatted}
            onChange={(e) => {
              const parsed = parseFloat(e.target.value);
              if (!Number.isNaN(parsed)) {
                onChange(clamp(parsed, min, max));
              }
            }}
            aria-label={`${label} value`}
            className="w-full min-w-0 bg-transparent text-right text-[11px] font-mono text-[#f0eef9] outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
          />
        ) : (
          <span>{formatted}</span>
        )}
        {suffix && <span className="text-[#9e96c2] text-[10px]">{suffix}</span>}
      </div>
      {onReset && (
        <button
          type="button"
          onClick={onReset}
          title={`Reset ${label}`}
          className="text-[#69618f] hover:text-white transition-colors shrink-0"
        >
          <RotateCcw className="w-2.5 h-2.5" />
        </button>
      )}
    </PropertyRow>
  );
};
