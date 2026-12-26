import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { PropertyKeyframeVisualState } from '../engine/keyframes';

export interface DiamondKeyframeButtonProps {
  label: string;
  state: PropertyKeyframeVisualState;
  count: number;
  localTime?: number;
  hasPrev?: boolean;
  hasNext?: boolean;
  onToggle: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  showNav?: boolean;
}

export const DiamondKeyframeButton: React.FC<DiamondKeyframeButtonProps> = React.memo(
  ({
    label,
    state,
    count,
    localTime,
    hasPrev = false,
    hasNext = false,
    onToggle,
    onPrev,
    onNext,
    showNav = true,
  }) => {
    const timeLabel = localTime !== undefined ? ` at ${localTime.toFixed(2)}s` : '';

    const tooltip =
      state === 'disabled'
        ? `Animation disabled for ${label}`
        : state === 'active'
          ? `Remove ${label} keyframe${timeLabel} (${count} total)`
          : state === 'animated'
            ? `Animated property — add ${label} keyframe${timeLabel} (${count} total)`
            : `Add keyframe for ${label}${timeLabel}`;

    const diamondClasses =
      state === 'disabled'
        ? 'border-[#3a3452] bg-transparent opacity-40'
        : state === 'active'
          ? 'border-[#e9d5ff] bg-[#a855f7] shadow-[0_0_6px_rgba(168,85,247,0.7)] scale-105'
          : state === 'animated'
            ? 'border-[#a855f7] bg-[#7c3aed]/20 group-hover/kf:bg-[#7c3aed]/40 group-hover/kf:border-[#d8b4fe]'
            : 'border-[#635b87] bg-transparent group-hover/kf:border-[#c084fc] group-hover/kf:bg-[#7c3aed]/15';

    const showChevrons = showNav && count > 0 && state !== 'disabled' && (onPrev || onNext);

    return (
      <div className="inline-flex items-center shrink-0 gap-px">
        {showChevrons && (
          <button
            type="button"
            disabled={!hasPrev}
            onClick={(e) => {
              e.stopPropagation();
              onPrev?.();
            }}
            title={hasPrev ? `Previous ${label} keyframe` : `No earlier ${label} keyframe`}
            aria-label={`Previous ${label} keyframe`}
            className="w-3 h-4 inline-flex items-center justify-center rounded-sm text-[#8e87b0] hover:text-[#f3e8ff] hover:bg-[#2a2442] disabled:opacity-25 disabled:pointer-events-none transition-colors"
          >
            <ChevronLeft className="w-2.5 h-2.5" />
          </button>
        )}

        <button
          type="button"
          disabled={state === 'disabled'}
          onClick={(e) => {
            e.stopPropagation();
            onToggle();
          }}
          title={tooltip}
          aria-label={tooltip}
          aria-pressed={state === 'active'}
          className={`group/kf w-[18px] h-[18px] inline-flex items-center justify-center rounded transition-colors ${
            state === 'disabled'
              ? 'cursor-not-allowed'
              : 'cursor-pointer hover:bg-[#7c3aed]/15'
          }`}
        >
          <span
            className={`relative w-[9px] h-[9px] rotate-45 border-[1.5px] rounded-[1px] transition-all duration-150 flex items-center justify-center ${diamondClasses}`}
          >
            {state === 'animated' && (
              <span className="w-[3px] h-[3px] rounded-full bg-[#c084fc]" />
            )}
          </span>
        </button>

        {showChevrons && (
          <button
            type="button"
            disabled={!hasNext}
            onClick={(e) => {
              e.stopPropagation();
              onNext?.();
            }}
            title={hasNext ? `Next ${label} keyframe` : `No later ${label} keyframe`}
            aria-label={`Next ${label} keyframe`}
            className="w-3 h-4 inline-flex items-center justify-center rounded-sm text-[#8e87b0] hover:text-[#f3e8ff] hover:bg-[#2a2442] disabled:opacity-25 disabled:pointer-events-none transition-colors"
          >
            <ChevronRight className="w-2.5 h-2.5" />
          </button>
        )}
      </div>
    );
  }
);

DiamondKeyframeButton.displayName = 'DiamondKeyframeButton';
