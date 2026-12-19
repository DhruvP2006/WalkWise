import { useEffect, useId, useRef, useState } from 'react';
import { MapPin, Search, X } from 'lucide-react';
import { searchPlaces, type PlaceResult } from '../api';

interface PlaceSearchInputProps {
  corridor: string;
  badge: 'A' | 'B';
  badgeColor: string;
  label: string;
  placeholder: string;
  value: string;
  onValueChange: (val: string) => void;
  onSelect: (place: PlaceResult) => void;
  onFocusField?: () => void;
}

export function PlaceSearchInput({
  corridor,
  badge,
  badgeColor,
  label,
  placeholder,
  value,
  onValueChange,
  onSelect,
  onFocusField,
}: PlaceSearchInputProps) {
  const inputId = useId();
  const listId = useId();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !corridor) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const list = await searchPlaces(corridor, value);
        if (active) setResults(list);
      } catch {
        if (active) setResults([]);
      } finally {
        if (active) setLoading(false);
      }
    }, 120);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [corridor, value, open]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  return (
    <div ref={wrapRef} className="relative">
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      <div
        className="flex items-center gap-2 rounded-xl px-2.5 focus-within:outline-2 focus-within:outline-offset-1"
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--border-strong)',
          outlineColor: 'var(--focus)',
        }}
      >
        <span
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
          style={{ background: badgeColor, color: badge === 'A' ? 'var(--bg)' : '#ffffff' }}
          aria-hidden="true"
        >
          {badge}
        </span>
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          onFocus={() => {
            setOpen(true);
            onFocusField?.();
          }}
          onChange={(e) => {
            onValueChange(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
          }}
          className="w-full bg-transparent py-2.5 text-sm font-medium !outline-none"
          style={{ color: 'var(--ink)' }}
        />
        {value ? (
          <button
            type="button"
            aria-label={`Clear ${label}`}
            onClick={() => {
              onValueChange('');
              setOpen(true);
            }}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
            style={{ color: 'var(--ink-muted)', minBlockSize: '32px', minInlineSize: '32px' }}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : (
          <Search className="mr-1 h-4 w-4 shrink-0" style={{ color: 'var(--ink-muted)' }} aria-hidden="true" />
        )}
      </div>

      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={`${label} suggestions`}
          className="absolute right-0 left-0 z-[700] mt-1 max-h-56 overflow-y-auto rounded-xl p-1"
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border-strong)',
            boxShadow: '0 10px 28px rgba(0,0,0,0.14)',
          }}
        >
          {loading && (
            <li className="px-3 py-2 text-xs" style={{ color: 'var(--ink-muted)' }}>
              Searching streets...
            </li>
          )}
          {!loading && results.length === 0 && (
            <li className="px-3 py-2 text-xs" style={{ color: 'var(--ink-muted)' }}>
              No matching Mumbai places found. Try a landmark, station, or tap the map.
            </li>
          )}
          {!loading &&
            results.map((p) => (
              <li key={`${p.name}-${p.lat}-${p.lon}`} role="option" aria-selected={false}>
                <button
                  type="button"
                  onClick={() => {
                    onSelect(p);
                    setOpen(false);
                  }}
                  className="ww-transition flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:opacity-90"
                  style={{ color: 'var(--ink)', background: 'transparent' }}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <MapPin className="h-4 w-4 shrink-0" style={{ color: p.source === 'live' ? 'var(--balanced)' : 'var(--ink-muted)' }} aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{p.name}</p>
                      <p className="truncate text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                        {p.subtitle}
                      </p>
                    </div>
                  </div>
                  <span
                    className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                    style={{
                      background: p.source === 'live' ? 'var(--balanced-bg)' : 'var(--surface-muted)',
                      color: p.source === 'live' ? 'var(--balanced)' : 'var(--ink-muted)',
                    }}
                  >
                    {p.source === 'live' ? 'Live' : 'Local'}
                  </span>
                </button>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
