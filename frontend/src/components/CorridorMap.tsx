import { useEffect, useRef } from 'react';
import L from 'leaflet';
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
  onMapPick: (lat: number, lon: number) => void;
}

const TILE_DAY = 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
const TILE_NIGHT = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';

export function CorridorMap({
  corridor,
  comparison,
  selectedProfile,
  origin,
  dest,
  hazards,
  nightMode,
  pickTarget,
  onMapPick,
}: CorridorMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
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
    const tile = L.tileLayer(nightMode ? TILE_NIGHT : TILE_DAY, {
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      maxZoom: 19,
    }).addTo(map);
    const group = L.layerGroup().addTo(map);

    map.on('click', (ev: L.LeafletMouseEvent) => {
      pickCbRef.current(Number(ev.latlng.lat.toFixed(6)), Number(ev.latlng.lng.toFixed(6)));
    });

    mapRef.current = map;
    tileRef.current = tile;
    overlayRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Swap basemap cleanly between Day paper and Night high-contrast
  useEffect(() => {
    if (!tileRef.current) return;
    tileRef.current.setUrl(nightMode ? TILE_NIGHT : TILE_DAY);
  }, [nightMode]);

  // Fit bounds when corridor changes
  useEffect(() => {
    if (!mapRef.current || !corridor) return;
    const [s, w, n, e] = corridor.bbox;
    mapRef.current.fitBounds(
      [
        [s, w],
        [n, e],
      ],
      { padding: [24, 24], maxZoom: 16 },
    );
  }, [corridor?.name]);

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

    // Active hazard pins
    for (const h of hazards) {
      L.circleMarker([h.lat, h.lon], {
        radius: 7,
        color: '#ffffff',
        weight: 2,
        fillColor: h.type === 'dark_stretch' ? '#b45309' : '#b91c1c',
        fillOpacity: 0.95,
      })
        .bindPopup(
          `<strong>${HAZARD_LABELS[h.type]}</strong><br/>${h.street_name}<br/><span style="opacity:.8">Confidence: ${Math.round(
            h.confidence * 100,
          )}%</span>`,
        )
        .addTo(group);
    }

    // Origin / Destination pins
    if (origin) {
      L.marker(origin, {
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

    if (dest) {
      L.marker(dest, {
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
    </div>
  );
}
