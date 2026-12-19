import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { Crosshair } from 'lucide-react';
import type { CorridorMeta, HazardPin, RouteCompareResponse, RouteProfile } from '../types';
import { HAZARD_LABELS } from '../api';

interface CorridorMapProps {
  corridor: CorridorMeta | null;
  comparison: RouteCompareResponse | null;
  selectedProfile: RouteProfile;
  origin: [number, number] | null;
  dest: [number, number] | null;
  hazards: HazardPin[];
  nightMode: boolean;
  pickTarget: 'origin' | 'dest' | 'hazard';
  focusPoint?: [number, number] | null;
  onMapPick: (lat: number, lon: number) => void;
}

const TILE_OSM = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

export function CorridorMap({
  corridor,
  comparison,
  selectedProfile,
  origin,
  dest,
  hazards,
  nightMode,
  pickTarget,
  focusPoint,
  onMapPick,
}: CorridorMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayRef = useRef<L.LayerGroup | null>(null);
  const pickCbRef = useRef(onMapPick);

  pickCbRef.current = onMapPick;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [19.059, 72.833],
      zoom: 15,
      zoomControl: false,
    });
    L.control.zoom({ position: 'topright' }).addTo(map);
    L.tileLayer(TILE_OSM, {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);
    const group = L.layerGroup().addTo(map);

    map.on('click', (ev: L.LeafletMouseEvent) => {
      pickCbRef.current(Number(ev.latlng.lat.toFixed(6)), Number(ev.latlng.lng.toFixed(6)));
    });

    mapRef.current = map;
    overlayRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Fit bounds when corridor changes
  useEffect(() => {
    if (!mapRef.current || !corridor) return;
    const [s, w, n, e] = corridor.bbox;
    mapRef.current.flyToBounds(
      [
        [s, w],
        [n, e],
      ],
      { padding: [28, 28], maxZoom: 16, duration: 0.6 },
    );
  }, [corridor?.name]);

  // Smoothly pan to any searched landmark outside the current corridor
  useEffect(() => {
    if (!mapRef.current || !focusPoint) return;
    mapRef.current.flyTo(focusPoint, 16, { duration: 0.7 });
  }, [focusPoint]);

  const handleFitRoute = () => {
    if (!mapRef.current) return;
    const active = comparison?.routes[selectedProfile];
    if (active && active.coords.length >= 2) {
      mapRef.current.flyToBounds(L.latLngBounds(active.coords), { padding: [44, 44], maxZoom: 17, duration: 0.5 });
      return;
    }
    if (corridor) {
      const [s, w, n, e] = corridor.bbox;
      mapRef.current.flyToBounds(
        [
          [s, w],
          [n, e],
        ],
        { padding: [28, 28], duration: 0.5 },
      );
    }
  };

  // Draw routes, crossings, hazards, and A/B markers
  useEffect(() => {
    const group = overlayRef.current;
    if (!group) return;
    group.clearLayers();

    if (comparison) {
      const styles: Record<RouteProfile, { color: string; weight: number; dash?: string }> = {
        fastest: { color: nightMode ? '#cbd5e1' : '#3f444c', weight: 3, dash: '7 7' },
        balanced: { color: nightMode ? '#60a5fa' : '#1d4ed8', weight: 4 },
        safest: { color: nightMode ? '#34d399' : '#146c43', weight: 5 },
      };

      const order: RouteProfile[] = ['fastest', 'balanced', 'safest'].filter(
        (p) => p !== selectedProfile,
      ) as RouteProfile[];
      order.push(selectedProfile);

      for (const prof of order) {
        const r = comparison.routes[prof];
        if (!r || r.coords.length < 2) continue;
        const isActive = prof === selectedProfile;
        const st = styles[prof];
        L.polyline(r.coords, {
          color: st.color,
          weight: isActive ? st.weight + 2 : st.weight,
          opacity: isActive ? 0.96 : 0.42,
          dashArray: st.dash,
          lineJoin: 'round',
          lineCap: 'round',
        })
          .bindTooltip(`${prof.toUpperCase()} — ${r.eta_min} min · Risk ${r.risk_score}/100`, {
            sticky: true,
          })
          .addTo(group);
      }

      // Draw crossing dots on selected route
      const activeRoute = comparison.routes[selectedProfile];
      for (const c of activeRoute.crossings.slice(0, 40)) {
        L.circleMarker([c.lat, c.lon], {
          radius: c.signal ? 4.5 : 4,
          color: nightMode ? '#0f1114' : '#ffffff',
          weight: 1.5,
          fillColor: c.signal ? (nightMode ? '#34d399' : '#146c43') : nightMode ? '#fbbf24' : '#b45309',
          fillOpacity: 0.95,
        })
          .bindTooltip(
            c.signal ? 'Signalized crossing' : c.marked_crossing ? 'Marked crossing (no signal)' : 'Uncontrolled junction',
          )
          .addTo(group);
      }
    }

    // Active hazard pins (safe DOM popup to prevent XSS)
    for (const h of hazards) {
      const popupEl = document.createElement('div');
      const titleEl = document.createElement('strong');
      titleEl.textContent = HAZARD_LABELS[h.type];
      const streetEl = document.createElement('div');
      streetEl.textContent = h.street_name;
      const confEl = document.createElement('div');
      confEl.style.opacity = '0.8';
      confEl.textContent = `Confidence: ${Math.round(h.confidence * 100)}%`;
      popupEl.append(titleEl, streetEl, confEl);

      L.circleMarker([h.lat, h.lon], {
        radius: 7,
        color: '#ffffff',
        weight: 2,
        fillColor: h.type === 'dark_stretch' ? '#b45309' : '#b91c1c',
        fillOpacity: 0.95,
      })
        .bindPopup(popupEl)
        .addTo(group);
    }

    // Snap visual A/B pins to the routed street path so pins never float in water
    const routed = comparison?.routes[selectedProfile];
    const startPin: [number, number] | null =
      routed && routed.coords.length >= 2 ? routed.coords[0] : origin;
    const endPin: [number, number] | null =
      routed && routed.coords.length >= 2 ? routed.coords[routed.coords.length - 1] : dest;

    // Origin / Destination pins
    if (startPin) {
      L.marker(startPin, {
        icon: L.divIcon({
          className: '',
          html: `<div style="width:28px;height:28px;border-radius:999px;background:#141517;color:#fff;font-weight:700;font-size:13px;display:flex;align-items:center;justify-content:center;border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.28);">A</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        }),
      })
        .bindTooltip('Start (A)')
        .addTo(group);
    }

    if (endPin) {
      L.marker(endPin, {
        icon: L.divIcon({
          className: '',
          html: `<div style="width:28px;height:28px;border-radius:999px;background:${
            nightMode ? '#34d399' : '#146c43'
          };color:${nightMode ? '#0f1114' : '#fff'};font-weight:700;font-size:13px;display:flex;align-items:center;justify-content:center;border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.28);">B</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        }),
      })
        .bindTooltip('Destination (B)')
        .addTo(group);
    }
  }, [comparison, selectedProfile, origin, dest, hazards, nightMode]);

  const hintText =
    pickTarget === 'origin'
      ? 'Tap map to set Start (A)'
      : pickTarget === 'dest'
        ? 'Tap map to set Destination (B)'
        : 'Tap map to place hazard pin';

  return (
    <div className="relative h-full w-full" role="region" aria-label="Interactive walking safety map">
      <div ref={containerRef} className="h-full w-full" />
      <div
        className="pointer-events-none absolute top-3 left-3 z-[400] rounded-full px-3.5 py-1.5 text-xs font-medium tracking-wide"
        style={{
          background: 'var(--surface)',
          color: 'var(--ink)',
          border: '1px solid var(--border)',
          boxShadow: '0 2px 10px rgba(0,0,0,0.08)',
        }}
      >
        {hintText}
      </div>

      {/* Fit route / recenter button */}
      <button
        type="button"
        onClick={handleFitRoute}
        aria-label="Center map on route"
        className="ww-transition ww-press absolute right-3 bottom-12 z-[400] flex h-10 w-10 items-center justify-center rounded-full"
        style={{
          background: 'var(--surface)',
          color: 'var(--ink)',
          border: '1px solid var(--border-strong)',
          boxShadow: '0 2px 10px rgba(0,0,0,0.12)',
          minBlockSize: '40px',
          minInlineSize: '40px',
        }}
      >
        <Crosshair className="h-4 w-4" aria-hidden="true" />
      </button>

      {/* Compact Swiss map legend */}
      <div
        className="pointer-events-none absolute bottom-3 left-3 z-[400] hidden items-center gap-3 rounded-full px-3.5 py-1.5 text-[11px] font-medium sm:flex"
        style={{
          background: 'var(--surface)',
          color: 'var(--ink-secondary)',
          border: '1px solid var(--border)',
          boxShadow: '0 2px 10px rgba(0,0,0,0.08)',
        }}
      >
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1 w-4 rounded-full" style={{ background: 'var(--safest)' }} />
          Safest
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1 w-4 rounded-full" style={{ background: 'var(--balanced)' }} />
          Balanced
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0 w-4 border-t-2 border-dashed" style={{ borderColor: 'var(--fastest)' }} />
          Fastest
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: '#b91c1c' }} />
          Hazard
        </span>
      </div>
    </div>
  );
}
