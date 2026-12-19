import { useEffect, useRef, useState } from 'react';
import { Check, MapPinPlus, RefreshCw, X } from 'lucide-react';
import type { HazardPin, HazardType } from '../types';
import { HAZARD_LABELS } from '../api';

interface HazardsPanelProps {
  corridorName: string;
  hazards: HazardPin[];
  loading: boolean;
  error: string | null;
  pendingLocation: [number, number] | null;
  onStartPickLocation: () => void;
  onRetry: () => void;
  onVote: (id: string, action: 'confirm' | 'clear') => Promise<void>;
  onCreate: (payload: { type: HazardType; note: string; lat: number; lon: number }) => Promise<void>;
}

const HAZARD_TYPES: HazardType[] = [
  'open_drain',
  'pothole',
  'blocked_footpath',
  'missing_footpath',
  'dark_stretch',
];

export function HazardsPanel({
  corridorName,
  hazards,
  loading,
  error,
  pendingLocation,
  onStartPickLocation,
  onRetry,
  onVote,
  onCreate,
}: HazardsPanelProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [type, setType] = useState<HazardType>('open_drain');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const onBackdropClick = (e: MouseEvent) => {
      if (e.target === dlg) dlg.close();
    };
    dlg.addEventListener('click', onBackdropClick);
    return () => dlg.removeEventListener('click', onBackdropClick);
  }, []);

  const openReport = () => {
    setSubmitErr(null);
    dialogRef.current?.showModal();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingLocation) {
      setSubmitErr('Tap the map first to place the pin.');
      return;
    }
    setSubmitting(true);
    setSubmitErr(null);
    try {
      await onCreate({ type, note, lat: pendingLocation[0], lon: pendingLocation[1] });
      setNote('');
      dialogRef.current?.close();
    } catch (err) {
      setSubmitErr(err instanceof Error ? err.message : 'Could not save hazard.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Street Hazards</h2>
          <p className="mt-1 text-sm" style={{ color: 'var(--ink-secondary)' }}>
            Open drains, potholes, and dark stretches. Fixed issues fade out as people mark them cleared.
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => {
          onStartPickLocation();
          openReport();
        }}
        className="ww-transition ww-press flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold"
        style={{ background: 'var(--ink)', color: 'var(--bg)' }}
      >
        <MapPinPlus className="h-4 w-4" aria-hidden="true" />
        Report a Hazard
      </button>

      {loading && (
        <div className="space-y-2.5" aria-busy="true" aria-label="Loading hazards">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-24 animate-pulse rounded-xl"
              style={{ background: 'var(--surface-muted)' }}
            />
          ))}
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl p-4" style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}>
          <p className="text-sm font-medium">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold"
            style={{ background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--border)' }}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {!loading && !error && hazards.length === 0 && (
        <div
          className="rounded-xl p-6 text-center"
          style={{ background: 'var(--surface)', border: '1px dashed var(--border-strong)' }}
        >
          <p className="text-sm font-medium">No active hazards in this corridor</p>
          <p className="mt-1 text-xs" style={{ color: 'var(--ink-muted)' }}>
            Nothing reported for {corridorName}. Tap above if you spot a hazard.
          </p>
        </div>
      )}

      {!loading && !error && hazards.length > 0 && (
        <ul className="space-y-2.5" role="list">
          {hazards.map((h) => (
            <li
              key={h.id}
              className="rounded-xl p-3.5"
              style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span
                    className="inline-block rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider"
                    style={{
                      background: h.type === 'dark_stretch' ? 'var(--warn-bg)' : 'var(--danger-bg)',
                      color: h.type === 'dark_stretch' ? 'var(--warn)' : 'var(--danger)',
                    }}
                  >
                    {HAZARD_LABELS[h.type]}
                  </span>
                  <h3 className="mt-1.5 text-sm font-semibold">{h.street_name}</h3>
                </div>
                <span className="text-xs font-semibold tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                  {Math.round(h.confidence * 100)}%
                </span>
              </div>
              {h.note && (
                <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                  {h.note}
                </p>
              )}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void onVote(h.id, 'confirm')}
                  className="ww-transition ww-press flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold tabular-nums"
                  style={{ background: 'var(--surface-muted)', color: 'var(--ink)' }}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Still there ({h.confirmations})
                </button>
                <button
                  type="button"
                  onClick={() => void onVote(h.id, 'clear')}
                  className="ww-transition ww-press flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold tabular-nums"
                  style={{ background: 'var(--surface)', color: 'var(--safest)', border: '1px solid var(--border)' }}
                >
                  Cleared ({h.clear_votes})
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <dialog
        ref={dialogRef}
        aria-labelledby="report-hazard-title"
        className="w-[min(92vw,420px)] rounded-2xl p-5"
        style={{ background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--border-strong)' }}
      >
        <div className="flex items-center justify-between">
          <h2 id="report-hazard-title" className="text-lg font-semibold">
            Report a hazard
          </h2>
          <button
            type="button"
            aria-label="Close report dialog"
            onClick={() => dialogRef.current?.close()}
            className="flex h-10 w-10 items-center justify-center rounded-full"
            style={{ background: 'var(--surface-muted)', color: 'var(--ink)' }}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label htmlFor="hazard-type-select" className="block text-sm font-medium">
              What is the issue?
            </label>
            <select
              id="hazard-type-select"
              value={type}
              onChange={(e) => setType(e.target.value as HazardType)}
              className="mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm"
              style={{ background: 'var(--bg)', color: 'var(--ink)', border: '1px solid var(--border-strong)' }}
            >
              {HAZARD_TYPES.map((ht) => (
                <option key={ht} value={ht}>
                  {HAZARD_LABELS[ht]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="hazard-note-input" className="block text-sm font-medium">
              Short description (optional)
            </label>
            <textarea
              id="hazard-note-input"
              rows={2}
              maxLength={240}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g., Missing slab near bus stop"
              className="mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm"
              style={{ background: 'var(--bg)', color: 'var(--ink)', border: '1px solid var(--border-strong)' }}
            />
          </div>
          <p className="text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
            {pendingLocation
              ? `Pin: ${pendingLocation[0].toFixed(5)}, ${pendingLocation[1].toFixed(5)} (snaps to nearest street)`
              : 'Tap anywhere on the map to set the pin location.'}
          </p>
          {submitErr && (
            <p className="text-xs font-medium" style={{ color: 'var(--danger)' }}>
              {submitErr}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold"
              style={{ background: 'var(--surface-muted)', color: 'var(--ink)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold"
              style={{ background: 'var(--ink)', color: 'var(--bg)', opacity: submitting ? 0.65 : 1 }}
            >
              {submitting ? 'Saving...' : 'Submit pin'}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
