import React from 'react';
import { GuideSettings } from '../types/editor';

interface TextGuidesOverlayProps {
  guides: GuideSettings;
}

export const TextGuidesOverlay: React.FC<TextGuidesOverlayProps> = ({ guides }) => {
  return (
    <div className="absolute inset-0 pointer-events-none select-none overflow-hidden z-10">
      {/* Grid overlay (rule of thirds + subtle 6-column grid) */}
      {guides.showGrid && (
        <svg className="absolute inset-0 w-full h-full" preserveAspectRatio="none">
          {[16.666, 33.333, 50, 66.666, 83.333].map((p) => (
            <line
              key={`gx-${p}`}
              x1={`${p}%`}
              y1="0%"
              x2={`${p}%`}
              y2="100%"
              stroke={Math.abs(p - 33.333) < 1 || Math.abs(p - 66.666) < 1 ? 'rgba(167,139,250,0.42)' : 'rgba(255,255,255,0.12)'}
              strokeWidth={1}
            />
          ))}
          {[16.666, 33.333, 50, 66.666, 83.333].map((p) => (
            <line
              key={`gy-${p}`}
              x1="0%"
              y1={`${p}%`}
              x2="100%"
              y2={`${p}%`}
              stroke={Math.abs(p - 33.333) < 1 || Math.abs(p - 66.666) < 1 ? 'rgba(167,139,250,0.42)' : 'rgba(255,255,255,0.12)'}
              strokeWidth={1}
            />
          ))}
        </svg>
      )}

      {/* Action & Title Safe Area guides */}
      {guides.showSafeArea && (
        <>
          <div
            className="absolute border border-dashed border-amber-300/45"
            style={{ inset: '5%' }}
          >
            <span className="absolute top-1 left-1.5 text-[9px] font-mono text-amber-200/70">
              Action Safe (90%)
            </span>
          </div>
          <div
            className="absolute border border-dashed border-sky-300/55"
            style={{ inset: '10%' }}
          >
            <span className="absolute top-1 left-1.5 text-[9px] font-mono text-sky-200/80">
              Title Safe (80%)
            </span>
          </div>
        </>
      )}

      {/* Static Center Guides */}
      {guides.showCenterGuides && (
        <>
          <div className="absolute top-0 bottom-0 left-1/2 -translate-x-px w-px bg-violet-400/50" />
          <div className="absolute left-0 right-0 top-1/2 -translate-y-px h-px bg-violet-400/50" />
        </>
      )}
    </div>
  );
};
