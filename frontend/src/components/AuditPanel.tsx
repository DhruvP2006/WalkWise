import { Download, RefreshCw } from 'lucide-react';
import type { AuditExportResponse } from '../types';

interface AuditPanelProps {
  corridor: string;
  audit: AuditExportResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export function AuditPanel({ corridor, audit, loading, error, onRetry }: AuditPanelProps) {
  const counts = { MISSING_FOOTPATH: 0, OBSTRUCTED_FOOTPATH: 0, LOW_VISIBILITY: 0 };
  if (audit) {
    for (const f of audit.features) {
      const cat = f.properties.category as keyof typeof counts;
      if (cat in counts) counts[cat] += 1;
    }
  }

  const downloadCsv = () => {
    if (!audit) return;
    const cols = [
      'corridor',
      'segment_id',
      'street_name',
      'lat',
      'lon',
      'category',
      'hazard_type',
      'signal_count',
      'confidence',
      'recommended_irc103_action',
    ] as const;
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      cols.join(','),
      ...audit.features.map((f) => cols.map((c) => esc(f.properties[c])).join(',')),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `walkwise_${corridor}_irc103.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadGeoJson = () => {
    if (!audit) return;
    const blob = new Blob([JSON.stringify(audit, null, 2)], { type: 'application/geo+json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `walkwise_${corridor}_irc103.geojson`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold">Civic Audit (IRC:103)</h2>
        <p className="mt-1 text-sm" style={{ color: 'var(--ink-secondary)' }}>
          Anonymous blackspot summary for BMC and Mumbai Traffic Police — separates missing footpaths from blocked ones.
        </p>
      </div>

      {loading && (
        <div className="grid grid-cols-3 gap-2" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-xl" style={{ background: 'var(--surface-muted)' }} />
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

      {!loading && !error && audit && (
        <>
          <div className="grid grid-cols-3 gap-2 tabular-nums">
            <div className="rounded-xl p-3" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              <p className="text-2xl font-bold">{counts.MISSING_FOOTPATH}</p>
              <p className="mt-0.5 text-[11px] font-medium" style={{ color: 'var(--ink-muted)' }}>
                No Footpath
              </p>
            </div>
            <div className="rounded-xl p-3" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              <p className="text-2xl font-bold">{counts.OBSTRUCTED_FOOTPATH}</p>
              <p className="mt-0.5 text-[11px] font-medium" style={{ color: 'var(--ink-muted)' }}>
                Blocked / Drain
              </p>
            </div>
            <div className="rounded-xl p-3" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              <p className="text-2xl font-bold">{counts.LOW_VISIBILITY}</p>
              <p className="mt-0.5 text-[11px] font-medium" style={{ color: 'var(--ink-muted)' }}>
                Low Lighting
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={downloadCsv}
              className="ww-transition ww-press flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold"
              style={{ background: 'var(--ink)', color: 'var(--bg)' }}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={downloadGeoJson}
              className="ww-transition ww-press flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold"
              style={{ background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--border-strong)' }}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              GeoJSON
            </button>
          </div>

          {audit.features.length === 0 ? (
            <div
              className="rounded-xl p-5 text-center text-sm"
              style={{ background: 'var(--surface)', border: '1px dashed var(--border-strong)', color: 'var(--ink-muted)' }}
            >
              No audit findings recorded for this corridor yet.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl" style={{ border: '1px solid var(--border)' }} role="region" aria-label="IRC 103 audit findings" tabIndex={0}>
              <table className="w-full text-left text-xs">
                <caption className="sr-only">IRC:103 corridor findings</caption>
                <thead style={{ background: 'var(--surface-muted)', color: 'var(--ink-secondary)' }}>
                  <tr>
                    <th scope="col" className="px-3 py-2 font-semibold">Street</th>
                    <th scope="col" className="px-3 py-2 font-semibold">Action</th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">Signals</th>
                  </tr>
                </thead>
                <tbody style={{ background: 'var(--surface)' }}>
                  {audit.features.map((f, idx) => (
                    <tr key={`${f.properties.segment_id}-${idx}`} style={{ borderTop: '1px solid var(--border)' }}>
                      <td className="px-3 py-2.5 font-medium">{f.properties.street_name}</td>
                      <td className="px-3 py-2.5" style={{ color: 'var(--ink-secondary)' }}>
                        {f.properties.recommended_irc103_action.split(':')[0]}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                        {f.properties.signal_count}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
            {audit.metadata.privacy}
          </p>
        </>
      )}
    </div>
  );
}
