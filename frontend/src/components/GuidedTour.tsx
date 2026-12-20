import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { AppTab } from '../types';

export interface TourStep {
  title: string;
  body: string;
  badge: string;
  tab: AppTab;
  nightMode?: boolean;
}

export const TOUR_STEPS: TourStep[] = [
  {
    badge: '1 · Offline Routing',
    title: 'Risk-transparent walking routes',
    body: 'Compare Safest, Balanced & Fastest paths offline with Risk /100, honest Data Confidence, custom road sliders, and 1-tap Google Maps handoff.',
    tab: 'routes',
    nightMode: false,
  },
  {
    badge: '2 · Night & Women’s Safety',
    title: 'Re-weights lighting after dark',
    body: 'Night Mode prioritizes lit streets and 24×7 anchors, flags sparse OSM data honestly, and surfaces 1-tap SOS 112 and Share Location.',
    tab: 'routes',
    nightMode: true,
  },
  {
    badge: '3 · Ambient Guard & Rider Mode',
    title: 'Works in the background — no route needed',
    body: 'Android ForegroundService watches 1,205 crossings & hazards over any app via the Quick Settings tile, Rider Mode (10–80 km/h), EN/HI/MR voice cues, and 15s Fall SOS.',
    tab: 'guard',
    nightMode: false,
  },
  {
    badge: '4 · On-Device Dual ONNX Vision',
    title: 'Spotted offline before you step',
    body: 'Live Camera runs YOLOX-Nano + Municipal Hazards directly on Android behind the Frame Quality Gate to catch open drains, potholes, waste, dogs & vehicles.',
    tab: 'guard',
    nightMode: false,
  },
  {
    badge: '5 · Dynamic Hazards',
    title: 'Fresh, proximity-checked reports',
    body: 'Report open drains, potholes, or blocked footpaths within 100 m. Community Still There / Cleared votes and time decay remove stale pins automatically.',
    tab: 'hazards',
    nightMode: false,
  },
  {
    badge: '6 · IRC:103 Audit & Privacy',
    title: 'Zero-PII exports for city fixes',
    body: 'Separates MISSING_FOOTPATH (Engineering) from OBSTRUCTED_FOOTPATH (Enforcement) into offline CSV & GeoJSON reports — zero accounts, GPS trails, or video saved.',
    tab: 'audit',
    nightMode: false,
  },
];

interface GuidedTourProps {
  stepIndex: number;
  onStepChange: (index: number) => void;
  onClose: () => void;
}

export function GuidedTour({ stepIndex, onStepChange, onClose }: GuidedTourProps) {
  const step = TOUR_STEPS[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && !isLast) onStepChange(stepIndex + 1);
      else if (e.key === 'ArrowLeft' && !isFirst) onStepChange(stepIndex - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stepIndex, isFirst, isLast, onClose, onStepChange]);

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label="WalkWise interactive demo tour"
      className="fixed right-3 bottom-20 left-3 z-[900] mx-auto max-w-md rounded-2xl p-4 lg:bottom-5"
      style={{
        background: 'var(--surface)',
        color: 'var(--ink)',
        border: '1.5px solid var(--border-strong)',
        boxShadow: '0 18px 48px rgba(0, 0, 0, 0.34)',
      }}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span
          className="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
          style={{ background: 'var(--safest-bg)', color: 'var(--safest)' }}
        >
          {step.badge}
        </span>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold tabular-nums" style={{ color: 'var(--ink-muted)' }}>
            {stepIndex + 1} / {TOUR_STEPS.length}
          </span>
          <button
            type="button"
            aria-label="Close demo tour"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-full"
            style={{ background: 'var(--surface-muted)', color: 'var(--ink)' }}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <h2 className="text-base font-bold tracking-tight">{step.title}</h2>
      <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
        {step.body}
      </p>

      <div className="mt-3 h-1 w-full overflow-hidden rounded-full" style={{ background: 'var(--surface-muted)' }}>
        <div
          className="h-full rounded-full transition-all duration-300"
          style={{
            width: `${((stepIndex + 1) / TOUR_STEPS.length) * 100}%`,
            background: 'var(--safest)',
          }}
        />
      </div>

      <div className="mt-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-2.5 py-1.5 text-xs font-semibold"
          style={{ color: 'var(--ink-muted)' }}
        >
          Skip
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isFirst}
            onClick={() => onStepChange(stepIndex - 1)}
            className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
            style={{ background: 'var(--surface-muted)', color: 'var(--ink)' }}
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back
          </button>
          <button
            type="button"
            onClick={() => (isLast ? onClose() : onStepChange(stepIndex + 1))}
            className="inline-flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-xs font-bold"
            style={{ background: 'var(--ink)', color: 'var(--bg)' }}
          >
            {isLast ? 'Finish' : 'Next'}
            {!isLast && <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>
        </div>
      </div>
    </div>
  );
}
