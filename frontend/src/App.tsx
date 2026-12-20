import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  ExternalLink,
  FileBarChart2,
  LocateFixed,
  Moon,
  Navigation,
  PhoneCall,
  Play,
  RefreshCw,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';
import type {
  AppTab,
  AuditExportResponse,
  CorridorMeta,
  HazardPin,
  HazardType,
  RouteCompareResponse,
  RouteProfile,
  RouteWeights,
} from './types';
import {
  compareRoutes,
  createHazard,
  fetchAuditGeoJson,
  fetchCorridors,
  fetchHazards,
  voteHazard,
  type PlaceResult,
} from './api';
import { CorridorMap } from './components/CorridorMap';
import { PlaceSearchInput } from './components/PlaceSearchInput';
import { GuardPanel } from './components/GuardPanel';
import { HazardsPanel } from './components/HazardsPanel';
import { AuditPanel } from './components/AuditPanel';
import { GuidedTour, TOUR_STEPS } from './components/GuidedTour';
import { WalkWiseLogo } from './components/WalkWiseLogo';
import {
  consumePendingSharedPin,
  setNativeTorch,
  syncNativeWatchlist,
} from './native/safetyBridge';

function presetOdForCorridor(c: CorridorMeta): { origin: [number, number]; dest: [number, number] } {
  const [s, w, n, e] = c.bbox;
  const latSpan = n - s;
  const lonSpan = e - w;
  return {
    origin: [Number((s + 0.18 * latSpan).toFixed(6)), Number((w + 0.18 * lonSpan).toFixed(6))],
    dest: [Number((s + 0.82 * latSpan).toFixed(6)), Number((w + 0.82 * lonSpan).toFixed(6))],
  };
}

const DEFAULT_WEIGHTS: RouteWeights = {
  exposure: 1.6,
  crossings: 2.0,
  lighting: 1.2,
  hazards: 3.0,
};

const ROUTE_ORDER: RouteProfile[] = ['safest', 'balanced', 'fastest'];

const ROUTE_META: Record<RouteProfile, { label: string; color: string; strokeDesc: string }> = {
  safest: { label: 'Safest', color: 'var(--safest)', strokeDesc: 'Solid thick line' },
  balanced: { label: 'Balanced', color: 'var(--balanced)', strokeDesc: 'Solid line' },
  fastest: { label: 'Fastest', color: 'var(--fastest)', strokeDesc: 'Dashed line' },
};

export function App() {
  const [tab, setTab] = useState<AppTab>('routes');
  const [nightMode, setNightMode] = useState(false);
  const [lateNight, setLateNight] = useState(false);
  const [beaconOpen, setBeaconOpen] = useState(false);

  const [corridors, setCorridors] = useState<CorridorMeta[]>([]);
  const [corridorName, setCorridorName] = useState('bandra_hillrd');
  const [corridorsErr, setCorridorsErr] = useState<string | null>(null);
  const [corridorsLoading, setCorridorsLoading] = useState(true);

  const [origin, setOrigin] = useState<[number, number] | null>(null);
  const [dest, setDest] = useState<[number, number] | null>(null);
  const [originQuery, setOriginQuery] = useState('');
  const [destQuery, setDestQuery] = useState('');
  const [focusPoint, setFocusPoint] = useState<[number, number] | null>(null);
  const [searchNotice, setSearchNotice] = useState<string | null>(null);
  const [pickTarget, setPickTarget] = useState<'origin' | 'dest' | 'hazard'>('dest');

  const [comparison, setComparison] = useState<RouteCompareResponse | null>(null);
  const [selectedProfile, setSelectedProfile] = useState<RouteProfile>('safest');
  const [customWeights, setCustomWeights] = useState<RouteWeights>(DEFAULT_WEIGHTS);
  const [showCustomWeights, setShowCustomWeights] = useState(false);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeErr, setRouteErr] = useState<string | null>(null);

  const [hazards, setHazards] = useState<HazardPin[]>([]);
  const [hazardsLoading, setHazardsLoading] = useState(false);
  const [hazardsErr, setHazardsErr] = useState<string | null>(null);
  const [pendingHazardLoc, setPendingHazardLoc] = useState<[number, number] | null>(null);

  const [audit, setAudit] = useState<AuditExportResponse | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditErr, setAuditErr] = useState<string | null>(null);

  const [sosNotice, setSosNotice] = useState<string | null>(null);
  const [bgGuardRunning, setBgGuardRunning] = useState(false);
  const [tourStep, setTourStep] = useState<number | null>(() =>
    localStorage.getItem('ww_tour_seen') === '1' ? null : 0,
  );

  const goToTourStep = useCallback((idx: number) => {
    const step = TOUR_STEPS[idx];
    if (!step) return;
    setTourStep(idx);
    setTab(step.tab);
    if (typeof step.nightMode === 'boolean') {
      setNightMode(step.nightMode);
      if (!step.nightMode) setLateNight(false);
    }
  }, []);

  const closeTour = useCallback(() => {
    localStorage.setItem('ww_tour_seen', '1');
    setTourStep(null);
  }, []);
  const routeReqIdRef = useRef(0);
  const searchNoticeTimerRef = useRef<number | null>(null);
  const sosNoticeTimerRef = useRef<number | null>(null);

  const showSearchNotice = useCallback((msg: string, ms = 3600) => {
    if (searchNoticeTimerRef.current !== null) window.clearTimeout(searchNoticeTimerRef.current);
    setSearchNotice(msg);
    searchNoticeTimerRef.current = window.setTimeout(() => setSearchNotice(null), ms);
  }, []);

  const showSosNotice = useCallback((msg: string, ms = 2600) => {
    if (sosNoticeTimerRef.current !== null) window.clearTimeout(sosNoticeTimerRef.current);
    setSosNotice(msg);
    sosNoticeTimerRef.current = window.setTimeout(() => setSosNotice(null), ms);
  }, []);

  useEffect(() => {
    return () => {
      if (searchNoticeTimerRef.current !== null) window.clearTimeout(searchNoticeTimerRef.current);
      if (sosNoticeTimerRef.current !== null) window.clearTimeout(sosNoticeTimerRef.current);
    };
  }, []);

  const activeCorridor = corridors.find((c) => c.name === corridorName) ?? null;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', nightMode ? 'night' : 'light');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', nightMode ? '#0f1114' : '#f7f6f2');
  }, [nightMode]);

  // Allow Esc to close full-screen visibility beacon + toggle hardware torch on Android
  useEffect(() => {
    void setNativeTorch(beaconOpen);
    if (!beaconOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBeaconOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [beaconOpen]);

  // Listen for pins shared directly from Google Maps on Android
  useEffect(() => {
    const applyShared = (pin: { lat: number; lon: number; label: string }) => {
      setTab('routes');
      setDest([pin.lat, pin.lon]);
      setDestQuery(pin.label);
      setFocusPoint([pin.lat, pin.lon]);
      showSearchNotice(`Loaded "${pin.label}" from Google Maps.`, 4000);
    };
    void consumePendingSharedPin().then((pin) => {
      if (pin) applyShared(pin);
    });
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ lat?: number; lon?: number; label?: string }>).detail;
      if (detail && typeof detail.lat === 'number' && typeof detail.lon === 'number') {
        applyShared({ lat: detail.lat, lon: detail.lon, label: detail.label ?? 'Shared pin' });
      }
    };
    window.addEventListener('walkwise:sharedPin', handler);
    return () => window.removeEventListener('walkwise:sharedPin', handler);
  }, []);

  const loadCorridors = useCallback(async () => {
    setCorridorsLoading(true);
    setCorridorsErr(null);
    try {
      const list = await fetchCorridors();
      setCorridors(list);
      const initial = list.find((c) => c.name === corridorName) ?? list[0];
      if (initial) {
        setCorridorName(initial.name);
        const od = presetOdForCorridor(initial);
        setOrigin(od.origin);
        setDest(od.dest);
        setPendingHazardLoc(od.origin);
      }
    } catch (err) {
      setCorridorsErr(err instanceof Error ? err.message : 'Unable to reach WalkWise API.');
    } finally {
      setCorridorsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCorridors();
  }, [loadCorridors]);

  const loadHazards = useCallback(async (cName: string) => {
    setHazardsLoading(true);
    setHazardsErr(null);
    try {
      setHazards(await fetchHazards(cName));
    } catch (err) {
      setHazardsErr(err instanceof Error ? err.message : 'Could not load hazards.');
    } finally {
      setHazardsLoading(false);
    }
  }, []);

  const loadAudit = useCallback(async (cName: string) => {
    setAuditLoading(true);
    setAuditErr(null);
    try {
      setAudit(await fetchAuditGeoJson(cName));
    } catch (err) {
      setAuditErr(err instanceof Error ? err.message : 'Could not load audit report.');
    } finally {
      setAuditLoading(false);
    }
  }, []);

  const runRoute = useCallback(
    async (
      cName: string,
      o: [number, number],
      d: [number, number],
      isNight: boolean,
      isLate: boolean,
      weights: RouteWeights,
    ) => {
      const reqId = ++routeReqIdRef.current;
      const isCustom =
        weights.exposure !== DEFAULT_WEIGHTS.exposure ||
        weights.crossings !== DEFAULT_WEIGHTS.crossings ||
        weights.lighting !== DEFAULT_WEIGHTS.lighting ||
        weights.hazards !== DEFAULT_WEIGHTS.hazards;
      setRouteLoading(true);
      setRouteErr(null);
      try {
        const res = await compareRoutes({
          corridor: cName,
          origin_lat: o[0],
          origin_lon: o[1],
          dest_lat: d[0],
          dest_lon: d[1],
          night_mode: isNight,
          late_night: isLate,
          weights: isCustom ? weights : undefined,
        });
        if (reqId === routeReqIdRef.current) setComparison(res);
      } catch (err) {
        if (reqId === routeReqIdRef.current) {
          setRouteErr(err instanceof Error ? err.message : 'Could not calculate routes.');
        }
      } finally {
        if (reqId === routeReqIdRef.current) setRouteLoading(false);
      }
    },
    [],
  );

  // Fetch corridor hazards & audit whenever corridor changes
  useEffect(() => {
    if (!corridorName) return;
    void loadHazards(corridorName);
    void loadAudit(corridorName);
  }, [corridorName, loadHazards, loadAudit]);

  // Recalculate routes whenever corridor, A/B, Night toggles, or custom weights change
  useEffect(() => {
    if (!origin || !dest || !corridorName) return;
    void runRoute(corridorName, origin, dest, nightMode, lateNight, customWeights);
  }, [corridorName, origin, dest, nightMode, lateNight, customWeights, runRoute]);

  const handleCorridorChange = (nextName: string) => {
    setCorridorName(nextName);
    setOriginQuery('');
    setDestQuery('');
    const meta = corridors.find((c) => c.name === nextName);
    if (meta) {
      const od = presetOdForCorridor(meta);
      setOrigin(od.origin);
      setDest(od.dest);
      setPendingHazardLoc(od.origin);
    }
  };

  const handleSelectOrigin = (place: PlaceResult) => {
    setOriginQuery(place.name);
    setFocusPoint([place.lat, place.lon]);
    if (place.corridor && place.corridor !== corridorName) {
      setCorridorName(place.corridor);
      showSearchNotice(`Switched area to match ${place.name}.`, 3200);
    } else if (place.corridor === null) {
      showSearchNotice(`${place.name} is outside the 4 pilot corridors — showing map preview.`, 4500);
    }
    setOrigin([place.lat, place.lon]);
  };

  const handleSelectDest = (place: PlaceResult) => {
    setDestQuery(place.name);
    setFocusPoint([place.lat, place.lon]);
    if (place.corridor && place.corridor !== corridorName) {
      setCorridorName(place.corridor);
      showSearchNotice(`Switched area to match ${place.name}.`, 3200);
    } else if (place.corridor === null) {
      showSearchNotice(`${place.name} is outside the 4 pilot corridors — showing map preview.`, 4500);
    }
    setDest([place.lat, place.lon]);
  };

  const handleSwapEndpoints = () => {
    setOrigin(dest);
    setDest(origin);
    setOriginQuery(destQuery);
    setDestQuery(originQuery);
  };

  const handleUseMyLocation = () => {
    if (!('geolocation' in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setOrigin([Number(pos.coords.latitude.toFixed(6)), Number(pos.coords.longitude.toFixed(6))]);
        setOriginQuery('My location');
      },
      () => {
        // leave current start untouched if denied
      },
      { enableHighAccuracy: true, timeout: 6000 },
    );
  };

  const handleMapPick = (lat: number, lon: number) => {
    if (pickTarget === 'origin') {
      setOrigin([lat, lon]);
      setOriginQuery(`${lat.toFixed(4)}, ${lon.toFixed(4)}`);
      setPickTarget('dest');
    } else if (pickTarget === 'dest') {
      setDest([lat, lon]);
      setDestQuery(`${lat.toFixed(4)}, ${lon.toFixed(4)}`);
    } else {
      setPendingHazardLoc([lat, lon]);
    }
  };

  const handleVote = async (id: string, action: 'confirm' | 'clear') => {
    await voteHazard(id, action);
    await Promise.all([loadHazards(corridorName), loadAudit(corridorName)]);
    if (origin && dest) void runRoute(corridorName, origin, dest, nightMode, lateNight, customWeights);
  };

  const handleCreateHazard = async (payload: { type: HazardType; note: string; lat: number; lon: number }) => {
    // Only attach reporter GPS when actually available (never spoof pin coordinates)
    let reporterLat: number | undefined;
    let reporterLon: number | undefined;
    if ('geolocation' in navigator) {
      try {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 2500 }),
        );
        reporterLat = pos.coords.latitude;
        reporterLon = pos.coords.longitude;
      } catch {
        // Leave undefined when GPS unavailable on desktop
      }
    }
    await createHazard({
      corridor: corridorName,
      lat: payload.lat,
      lon: payload.lon,
      type: payload.type,
      note: payload.note,
      reporter_lat: reporterLat,
      reporter_lon: reporterLon,
    });
    await Promise.all([loadHazards(corridorName), loadAudit(corridorName)]);
    if (origin && dest) void runRoute(corridorName, origin, dest, nightMode, lateNight, customWeights);
  };

  const handleShareLocation = async () => {
    const loc = origin ? `${origin[0].toFixed(5)}, ${origin[1].toFixed(5)}` : 'Mumbai';
    const text = `WalkWise Live Check-in: Walking near ${activeCorridor?.display_name ?? loc} (${loc}).`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'WalkWise Location', text });
      } else {
        await navigator.clipboard.writeText(text);
      }
      showSosNotice('Location note ready to share.');
    } catch {
      // user canceled share
    }
  };

  const activeRoute = comparison?.routes[selectedProfile] ?? null;

  const googleMapsNavUrl = (route: typeof activeRoute) => {
    if (!route || route.coords.length < 2) return '#';
    const start = route.coords[0];
    const end = route.coords[route.coords.length - 1];
    // Sample up to 4 intermediate waypoints so Google Maps follows WalkWise's safer corridor
    const midCount = Math.min(4, Math.max(0, route.coords.length - 2));
    const wps: string[] = [];
    for (let i = 1; i <= midCount; i++) {
      const idx = Math.floor((i * (route.coords.length - 1)) / (midCount + 1));
      const pt = route.coords[idx];
      wps.push(`${pt[0].toFixed(5)},${pt[1].toFixed(5)}`);
    }
    const params = new URLSearchParams({
      api: '1',
      origin: `${start[0].toFixed(5)},${start[1].toFixed(5)}`,
      destination: `${end[0].toFixed(5)},${end[1].toFixed(5)}`,
      travelmode: 'walking',
    });
    if (wps.length > 0) params.set('waypoints', wps.join('|'));
    return `https://www.google.com/maps/dir/?${params.toString()}`;
  };

  useEffect(() => {
    if (!activeRoute || !bgGuardRunning) return;
    const riderMode = localStorage.getItem('ww_rider') === '1';
    const rawLang = localStorage.getItem('ww_lang');
    const lang = rawLang === 'hi' || rawLang === 'mr' ? rawLang : 'en';
    void syncNativeWatchlist(activeRoute.crossings, hazards, nightMode, riderMode, lang);
  }, [activeRoute, hazards, nightMode, bgGuardRunning]);

  const navItems: { id: AppTab; label: string; Icon: typeof Navigation }[] = [
    { id: 'routes', label: 'Routes', Icon: Navigation },
    { id: 'guard', label: 'Guard', Icon: ShieldCheck },
    { id: 'hazards', label: 'Hazards', Icon: AlertTriangle },
    { id: 'audit', label: 'Audit', Icon: FileBarChart2 },
  ];

  return (
    <div className="flex h-dvh flex-col overflow-hidden" style={{ background: 'var(--bg)', color: 'var(--ink)' }}>
      <header
        className="flex shrink-0 items-center justify-between px-4 py-2.5"
        style={{
          background: 'var(--surface)',
          borderBottom: '1px solid var(--border)',
          paddingTop: 'max(0.625rem, env(safe-area-inset-top, 0px))',
        }}
      >
        <div className="flex items-center gap-2.5">
          <WalkWiseLogo size={28} nightMode={nightMode} />
          <h1 className="text-lg font-bold tracking-tight">WalkWise</h1>
          <span
            className="hidden rounded-full px-2 py-0.5 text-[11px] font-semibold sm:inline-block"
            style={{ background: 'var(--surface-muted)', color: 'var(--ink-secondary)' }}
          >
            Mumbai Pilot
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => goToTourStep(0)}
            className="ww-transition ww-press inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold"
            style={{ background: 'var(--surface-muted)', color: 'var(--ink)' }}
          >
            <Play className="h-3 w-3" aria-hidden="true" />
            Demo
          </button>
          <button
            type="button"
            aria-pressed={nightMode}
            onClick={() => {
              const next = !nightMode;
              setNightMode(next);
              if (!next) setLateNight(false);
            }}
            className="ww-transition ww-press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold"
            style={{
              background: nightMode ? '#f59e0b' : 'var(--surface-muted)',
              color: nightMode ? '#141517' : 'var(--ink)',
            }}
          >
            {nightMode ? <Sun className="h-3.5 w-3.5" aria-hidden="true" /> : <Moon className="h-3.5 w-3.5" aria-hidden="true" />}
            {nightMode ? 'Day Mode' : 'Night Mode'}
          </button>
        </div>
      </header>

      {/* Main Split Workspace: Sidebar / Bottom Panel + Interactive Map */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Map area (top on mobile, full-right on desktop) */}
        <div
          className={`relative order-1 shrink-0 lg:order-2 lg:h-full lg:flex-1 ${
            tab === 'routes' ? 'h-[36vh]' : 'h-[26vh]'
          }`}
          style={{ borderBottom: '1px solid var(--border)' }}
        >
          <CorridorMap
            corridor={activeCorridor}
            comparison={comparison}
            selectedProfile={selectedProfile}
            origin={origin}
            dest={dest}
            hazards={hazards}
            nightMode={nightMode}
            pickTarget={tab === 'hazards' ? 'hazard' : pickTarget}
            focusPoint={focusPoint}
            onMapPick={handleMapPick}
          />
        </div>

        {/* Left / Bottom control rail */}
        <main className="order-2 flex min-h-0 flex-1 flex-col lg:order-1 lg:w-[410px] lg:flex-none lg:border-r" style={{ borderColor: 'var(--border)' }}>
          {/* Desktop segmented tabs */}
          <nav
            aria-label="Primary sections"
            className="hidden shrink-0 grid-cols-4 gap-1 p-2 lg:grid"
            style={{ background: 'var(--surface)', borderBottom: '1px solid var(--border)' }}
          >
            {navItems.map(({ id, label, Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => {
                    setTab(id);
                    if (id === 'hazards') setPickTarget('hazard');
                    else if (pickTarget === 'hazard') setPickTarget('dest');
                  }}
                  className="ww-transition flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-xs font-semibold"
                  style={{
                    background: active ? 'var(--ink)' : 'transparent',
                    color: active ? 'var(--bg)' : 'var(--ink-secondary)',
                  }}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Scrollable content region */}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 pb-24 lg:pb-6">
            {tab === 'routes' && (
              <div className="space-y-4">
                {corridorsLoading && (
                  <div className="space-y-3" aria-busy="true" aria-label="Loading Mumbai corridors">
                    <div className="h-12 animate-pulse rounded-xl" style={{ background: 'var(--surface-muted)' }} />
                    <div className="h-28 animate-pulse rounded-xl" style={{ background: 'var(--surface-muted)' }} />
                  </div>
                )}

                {!corridorsLoading && corridorsErr && (
                  <div className="rounded-xl p-4" style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}>
                    <p className="text-sm font-semibold">Cannot reach WalkWise backend</p>
                    <p className="mt-1 text-xs">{corridorsErr}</p>
                    <button
                      type="button"
                      onClick={() => void loadCorridors()}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold"
                      style={{ background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--border)' }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      Retry connection
                    </button>
                  </div>
                )}

                {!corridorsLoading && !corridorsErr && (
                  <>
                    {/* Corridor Picker */}
                    <div>
                      <label htmlFor="corridor-select" className="block text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-muted)' }}>
                        Area
                      </label>
                      <select
                        id="corridor-select"
                        value={corridorName}
                        onChange={(e) => handleCorridorChange(e.target.value)}
                        className="mt-1.5 w-full rounded-xl px-3.5 py-3 text-sm font-semibold"
                        style={{ background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--border-strong)' }}
                      >
                        {corridors.map((c) => (
                          <option key={c.name} value={c.name}>
                            {c.display_name}
                          </option>
                        ))}
                      </select>
                      {activeCorridor && (
                        <p className="mt-1.5 text-xs tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                          OSM coverage: {activeCorridor.stats.lit_tag_pct}% lighting · {activeCorridor.stats.sidewalk_tag_pct}% sidewalk tag · {activeCorridor.stats.footway_pct}% footways
                        </p>
                      )}
                    </div>

                    {/* Google-Maps-style Street Search (100% offline corridor index) */}
                    <div className="space-y-2">
                      <PlaceSearchInput
                        corridor={corridorName}
                        badge="A"
                        badgeColor="var(--ink)"
                        label="Start street"
                        placeholder="Start street (e.g. Hill Road)"
                        value={originQuery}
                        onValueChange={setOriginQuery}
                        onSelect={handleSelectOrigin}
                        onFocusField={() => setPickTarget('origin')}
                      />
                      <PlaceSearchInput
                        corridor={corridorName}
                        badge="B"
                        badgeColor="var(--safest)"
                        label="Destination street"
                        placeholder="Search landmark, station, or street"
                        value={destQuery}
                        onValueChange={setDestQuery}
                        onSelect={handleSelectDest}
                        onFocusField={() => setPickTarget('dest')}
                      />
                      {searchNotice && (
                        <p className="rounded-lg px-2.5 py-1.5 text-xs font-medium" style={{ background: 'var(--balanced-bg)', color: 'var(--balanced)' }}>
                          {searchNotice}
                        </p>
                      )}
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={handleUseMyLocation}
                          className="ww-transition flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold"
                          style={{ background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--border)' }}
                        >
                          <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
                          My location
                        </button>
                        <button
                          type="button"
                          onClick={handleSwapEndpoints}
                          className="ww-transition flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold"
                          style={{ background: 'var(--surface)', color: 'var(--ink)', border: '1px solid var(--border)' }}
                        >
                          <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                          Swap A / B
                        </button>
                      </div>

                      {/* Collapsible Custom Route Priorities */}
                      <button
                        type="button"
                        aria-expanded={showCustomWeights}
                        onClick={() => setShowCustomWeights((v) => !v)}
                        className="ww-transition flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold"
                        style={{
                          background: showCustomWeights ? 'var(--surface-muted)' : 'transparent',
                          color: 'var(--ink-secondary)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                          Customize road preferences
                        </span>
                        <span>{showCustomWeights ? 'Hide' : 'Edit'}</span>
                      </button>

                      {showCustomWeights && (
                        <section
                          aria-label="Custom route priority sliders"
                          className="space-y-3 rounded-xl p-3.5"
                          style={{ background: 'var(--surface)', border: '1px solid var(--border-strong)' }}
                        >
                          {(
                            [
                              ['exposure', 'Avoid busy / arterial roads'],
                              ['crossings', 'Avoid uncontrolled crossings'],
                              ['lighting', 'Prefer lit & active streets'],
                              ['hazards', 'Avoid reported hazards'],
                            ] as const
                          ).map(([key, label]) => (
                            <div key={key}>
                              <div className="flex items-center justify-between text-xs font-medium">
                                <label htmlFor={`weight-${key}`}>{label}</label>
                                <span className="tabular-nums" style={{ color: 'var(--ink-muted)' }}>
                                  {customWeights[key].toFixed(1)}
                                </span>
                              </div>
                              <input
                                id={`weight-${key}`}
                                type="range"
                                min={0}
                                max={4}
                                step={0.2}
                                value={customWeights[key]}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  setCustomWeights((prev) => ({ ...prev, [key]: val }));
                                }}
                                className="mt-1 h-6 w-full cursor-pointer accent-emerald-700"
                              />
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={() => setCustomWeights(DEFAULT_WEIGHTS)}
                            className="w-full rounded-lg px-3 py-1.5 text-xs font-semibold"
                            style={{ background: 'var(--surface-muted)', color: 'var(--ink)' }}
                          >
                            Reset defaults
                          </button>
                        </section>
                      )}
                    </div>

                    {/* Night / Women's-safety controls + 112 SOS */}
                    {nightMode && (
                      <section
                        className="space-y-2.5 rounded-xl p-3.5"
                        style={{ background: 'var(--surface)', border: '1px solid var(--border-strong)' }}
                      >
                        <label className="flex cursor-pointer items-center justify-between gap-2 text-sm font-medium">
                          <span>Late-night mode (22:30–05:30)</span>
                          <input
                            type="checkbox"
                            checked={lateNight}
                            onChange={(e) => setLateNight(e.target.checked)}
                            className="h-5 w-5 accent-amber-500"
                          />
                        </label>
                        {activeRoute?.night_advisory && (
                          <p className="rounded-lg px-3 py-2 text-xs font-semibold" style={{ background: 'var(--warn-bg)', color: 'var(--warn)' }}>
                            {activeRoute.night_advisory}
                          </p>
                        )}
                        <div className="grid grid-cols-2 gap-2">
                          <a
                            href="tel:112"
                            className="ww-transition ww-press flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-bold"
                            style={{ background: '#b91c1c', color: '#ffffff' }}
                          >
                            <PhoneCall className="h-4 w-4" aria-hidden="true" />
                            SOS 112
                          </a>
                          <button
                            type="button"
                            onClick={() => void handleShareLocation()}
                            className="ww-transition ww-press flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-semibold"
                            style={{ background: 'var(--surface-muted)', color: 'var(--ink)' }}
                          >
                            <Share2 className="h-4 w-4" aria-hidden="true" />
                            Share Location
                          </button>
                        </div>
                        {sosNotice && <p className="text-xs" style={{ color: 'var(--safest)' }}>{sosNotice}</p>}
                      </section>
                    )}

                    {/* Route loading / error */}
                    {routeLoading && (
                      <div className="space-y-2.5" aria-busy="true">
                        {[0, 1, 2].map((i) => (
                          <div key={i} className="h-24 animate-pulse rounded-xl" style={{ background: 'var(--surface-muted)' }} />
                        ))}
                      </div>
                    )}

                    {!routeLoading && routeErr && (
                      <div className="rounded-xl p-3.5 text-sm" style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}>
                        {routeErr}
                      </div>
                    )}

                    {/* 3 Route Cards — Swiss Editorial Hierarchy */}
                    {!routeLoading && comparison && (
                      <div className="space-y-2.5" role="radiogroup" aria-label="Choose walking route">
                        {ROUTE_ORDER.map((prof) => {
                          const r = comparison.routes[prof];
                          const meta = ROUTE_META[prof];
                          const active = selectedProfile === prof;
                          return (
                            <button
                              key={prof}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              onClick={() => setSelectedProfile(prof)}
                              className="ww-transition ww-press block w-full rounded-2xl p-4 text-left"
                              style={{
                                background: active ? 'var(--surface)' : 'var(--bg)',
                                border: `2px solid ${active ? meta.color : 'var(--border)'}`,
                              }}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span
                                      className="inline-block h-1.5 w-6 rounded-full"
                                      style={{
                                        background: prof === 'fastest' ? 'transparent' : meta.color,
                                        borderTop: prof === 'fastest' ? `3px dashed ${meta.color}` : undefined,
                                      }}
                                      aria-hidden="true"
                                    />
                                    <span className="text-sm font-bold uppercase tracking-wider" style={{ color: meta.color }}>
                                      {meta.label}
                                    </span>
                                  </div>
                                  <p className="mt-1 text-2xl font-bold leading-none tabular-nums">
                                    {r.eta_min} <span className="text-sm font-medium" style={{ color: 'var(--ink-secondary)' }}>min</span>
                                  </p>
                                </div>

                                <div className="text-right tabular-nums">
                                  <p className="text-xs font-medium" style={{ color: 'var(--ink-muted)' }}>
                                    Risk
                                  </p>
                                  <p className="text-lg font-bold leading-tight">
                                    {r.risk_score}
                                    <span className="text-xs font-normal" style={{ color: 'var(--ink-muted)' }}>/100</span>
                                  </p>
                                  <p className="mt-0.5 text-[11px] font-medium" style={{ color: 'var(--ink-secondary)' }}>
                                    {r.confidence_label}
                                  </p>
                                </div>
                              </div>

                              <p className="mt-2.5 text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                                {r.tradeoff_summary}
                              </p>
                            </button>
                          );
                        })}
                        {activeRoute && activeRoute.coords.length >= 2 && (
                          <a
                            href={googleMapsNavUrl(activeRoute)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ww-transition ww-press flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold"
                            style={{ background: 'var(--ink)', color: 'var(--bg)' }}
                          >
                            <ExternalLink className="h-4 w-4" aria-hidden="true" />
                            Navigate {ROUTE_META[selectedProfile].label} Route in Google Maps
                          </a>
                        )}
                        <p className="pt-1 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                          Routes explain tradeoffs and data limits — WalkWise never promises a route is completely safe.
                        </p>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {tab === 'guard' && (
              <GuardPanel
                nightMode={nightMode}
                crossings={activeRoute?.crossings ?? []}
                hazards={hazards}
                bgGuardRunning={bgGuardRunning}
                onBgGuardChange={setBgGuardRunning}
                onStartBeacon={() => setBeaconOpen(true)}
              />
            )}

            {tab === 'hazards' && (
              <HazardsPanel
                corridorName={activeCorridor?.display_name ?? corridorName}
                hazards={hazards}
                loading={hazardsLoading}
                error={hazardsErr}
                pendingLocation={pendingHazardLoc}
                onStartPickLocation={() => setPickTarget('hazard')}
                onRetry={() => void loadHazards(corridorName)}
                onVote={handleVote}
                onCreate={handleCreateHazard}
              />
            )}

            {tab === 'audit' && (
              <AuditPanel
                corridor={corridorName}
                audit={audit}
                loading={auditLoading}
                error={auditErr}
                onRetry={() => void loadAudit(corridorName)}
              />
            )}
          </div>
        </main>
      </div>

      {/* Mobile bottom navigation bar (>=48px targets + safe-area) */}
      <nav
        aria-label="Mobile sections"
        className="fixed right-0 bottom-0 left-0 z-[500] grid grid-cols-4 lg:hidden"
        style={{
          background: 'var(--surface)',
          borderTop: '1px solid var(--border)',
          paddingBottom: 'max(0.4rem, env(safe-area-inset-bottom, 0px))',
        }}
      >
        {navItems.map(({ id, label, Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                setTab(id);
                if (id === 'hazards') setPickTarget('hazard');
                else if (pickTarget === 'hazard') setPickTarget('dest');
              }}
              className="flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-semibold"
              style={{ color: active ? 'var(--ink)' : 'var(--ink-muted)' }}
            >
              <Icon className="h-5 w-5" strokeWidth={active ? 2.4 : 1.8} aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Full-screen Crosswalk Visibility Beacon (Theme 02 "Being Seen") */}
      {beaconOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Crosswalk visibility beacon"
          className="ww-beacon-active fixed inset-0 z-[1000] flex flex-col items-center justify-center gap-6 p-6 text-center"
        >
          <p className="text-3xl font-extrabold tracking-tight">CROSSING BEACON</p>
          <p className="max-w-xs text-base font-semibold">
            Hold phone outward toward oncoming traffic so drivers can see you.
          </p>
          <button
            type="button"
            onClick={() => setBeaconOpen(false)}
            className="inline-flex items-center gap-2 rounded-full bg-neutral-950 px-8 py-4 text-base font-bold text-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
            Stop Beacon
          </button>
        </div>
      )}

      {tourStep !== null && (
        <GuidedTour stepIndex={tourStep} onStepChange={goToTourStep} onClose={closeTour} />
      )}
    </div>
  );
}
