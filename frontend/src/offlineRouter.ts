import type {
  AuditExportResponse,
  CorridorMeta,
  HazardPin,
  HazardType,
  RouteCompareResponse,
  RouteCrossing,
  RouteProfile,
  RouteResult,
  RouteWeights,
} from './types';

interface RawNode {
  lat: number;
  lon: number;
  crossing: boolean;
  signal: boolean;
}

interface RawEdge {
  id: string;
  u: number;
  v: number;
  name: string;
  highway: string;
  length_m: number;
  E: number;
  C: number;
  N: number;
  conf: number;
  poi_day: number;
  poi_24x7: number;
  flags: {
    footway: boolean;
    sidewalk_tagged: boolean;
    has_sidewalk: boolean;
    lit_tagged: boolean;
    lit_yes: boolean;
    arterial: boolean;
  };
  coords: [number, number][];
}

interface CompiledCorridor {
  meta: CorridorMeta;
  nodes: Record<string, RawNode>;
  edges: RawEdge[];
}

const CORRIDOR_FILES = ['bandra_hillrd', 'dadar_parel', 'andheri_weh', 'rural_panvel_nh48'];
const WALK_SPEED_MPS = 1.25;
const PROFILE_WEIGHTS: Record<RouteProfile, [number, number, number, number]> = {
  fastest: [0, 0, 0, 0],
  balanced: [0.8, 1.0, 0.5, 1.8],
  safest: [1.6, 2.0, 1.2, 3.0],
};
const GENERIC_NAMES = new Set([
  'residential', 'service', 'footway', 'steps', 'path', 'primary', 'secondary',
  'tertiary', 'trunk', 'unclassified', 'living street', 'track', 'pedestrian', 'road',
]);
const HAZARDS_KEY = 'ww_offline_hazards_v1';

const graphCache = new Map<string, CompiledCorridor>();
let metasCache: CorridorMeta[] | null = null;

function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

async function loadCorridor(name: string): Promise<CompiledCorridor> {
  const cached = graphCache.get(name);
  if (cached) return cached;
  const res = await fetch(`/corridors/${name}.json`);
  if (!res.ok) throw new Error(`Offline corridor ${name} missing`);
  const data = (await res.json()) as CompiledCorridor;
  graphCache.set(name, data);
  return data;
}

export async function loadOfflineCorridors(): Promise<CorridorMeta[]> {
  if (metasCache) return metasCache;
  const all = await Promise.all(CORRIDOR_FILES.map((n) => loadCorridor(n)));
  metasCache = all.map((c) => c.meta);
  return metasCache;
}

export async function loadOfflineHazards(corridor?: string): Promise<HazardPin[]> {
  let all: HazardPin[] = [];
  const raw = localStorage.getItem(HAZARDS_KEY);
  if (raw) {
    all = JSON.parse(raw) as HazardPin[];
  } else {
    const res = await fetch('/hazards/seeded_mumbai.json');
    if (res.ok) {
      const seeds = (await res.json()) as Array<Omit<HazardPin, 'confidence' | 'created_at'>>;
      const nowIso = new Date().toISOString();
      all = seeds.map((s) => ({ ...s, confidence: 0.72, created_at: nowIso }));
      localStorage.setItem(HAZARDS_KEY, JSON.stringify(all));
    }
  }
  const active = all.filter((h) => h.confidence >= 0.15);
  return corridor ? active.filter((h) => h.corridor === corridor) : active;
}

export async function addOfflineHazard(payload: {
  corridor: string;
  lat: number;
  lon: number;
  type: HazardType;
  note: string;
}): Promise<HazardPin> {
  const graph = await loadCorridor(payload.corridor);
  let best = graph.edges[0];
  let bestD = Infinity;
  for (const e of graph.edges) {
    const mid = e.coords[Math.floor(e.coords.length / 2)];
    const d = haversineM(payload.lat, payload.lon, mid[0], mid[1]);
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  const mid = best.coords[Math.floor(best.coords.length / 2)];
  const pin: HazardPin = {
    id: `local_${Date.now()}`,
    corridor: payload.corridor,
    segment_id: best.id,
    street_name: best.name,
    lat: mid[0],
    lon: mid[1],
    type: payload.type,
    note: payload.note,
    source: 'offline_1tap',
    confirmations: 1,
    clear_votes: 0,
    confidence: 0.45,
    created_at: new Date().toISOString(),
  };
  const all = await loadOfflineHazards();
  all.unshift(pin);
  localStorage.setItem(HAZARDS_KEY, JSON.stringify(all));
  return pin;
}

export async function voteOfflineHazard(id: string, action: 'confirm' | 'clear') {
  const all = await loadOfflineHazards();
  const target = all.find((h) => h.id === id);
  if (!target) throw new Error('Hazard not found');
  if (action === 'confirm') {
    target.confirmations += 1;
    target.confidence = Math.min(1, Number((target.confidence + 0.15).toFixed(3)));
  } else {
    target.clear_votes += 1;
    target.confidence = Number((target.confidence * 0.55).toFixed(3));
  }
  localStorage.setItem(HAZARDS_KEY, JSON.stringify(all));
  return {
    id,
    confidence: target.confidence,
    active: target.confidence >= 0.15,
    confirmations: target.confirmations,
    clear_votes: target.clear_votes,
  };
}

export async function searchOfflinePlaces(corridor: string, query: string) {
  const graph = await loadCorridor(corridor);
  const q = query.trim().toLowerCase();
  const grouped = new Map<string, { name: string; subtitle: string; lat: number; lon: number; poi: number }>();
  for (const e of graph.edges) {
    const low = e.name.trim().toLowerCase();
    if (!low || GENERIC_NAMES.has(low)) continue;
    if (q && !low.includes(q)) continue;
    const mid = e.coords[Math.floor(e.coords.length / 2)];
    const prev = grouped.get(e.name);
    if (!prev) {
      grouped.set(e.name, {
        name: e.name,
        subtitle: e.highway.replace(/_/g, ' '),
        lat: mid[0],
        lon: mid[1],
        poi: e.poi_day,
      });
    } else {
      prev.poi += e.poi_day;
    }
  }
  return Array.from(grouped.values())
    .sort((a, b) => b.poi - a.poi)
    .slice(0, 8)
    .map(({ name, subtitle, lat, lon }) => ({
      name,
      subtitle,
      lat,
      lon,
      source: 'offline' as const,
      corridor,
    }));
}

function buildRoute(
  graph: CompiledCorridor,
  origin: [number, number],
  dest: [number, number],
  profile: RouteProfile,
  nightMode: boolean,
  lateNight: boolean,
  penalties: Map<string, number>,
  customWeights?: RouteWeights,
): RouteResult {
  const t0 = performance.now();
  const adj = new Map<string, Array<{ to: string; edge: RawEdge; rev: boolean }>>();
  for (const e of graph.edges) {
    const u = String(e.u);
    const v = String(e.v);
    if (!adj.has(u)) adj.set(u, []);
    if (!adj.has(v)) adj.set(v, []);
    adj.get(u)!.push({ to: v, edge: e, rev: false });
    adj.get(v)!.push({ to: u, edge: e, rev: true });
  }

  let startId = '';
  let startD = Infinity;
  let goalId = '';
  let goalD = Infinity;
  for (const [id, nd] of Object.entries(graph.nodes)) {
    const ds = haversineM(origin[0], origin[1], nd.lat, nd.lon);
    if (ds < startD) { startD = ds; startId = id; }
    const dg = haversineM(dest[0], dest[1], nd.lat, nd.lon);
    if (dg < goalD) { goalD = dg; goalId = id; }
  }

  const [wE, wC, wN0, wH] = customWeights
    ? [customWeights.exposure, customWeights.crossings, customWeights.lighting, customWeights.hazards]
    : PROFILE_WEIGHTS[profile];
  const wN = nightMode
    ? !customWeights
      ? Math.max(wN0, profile === 'safest' ? 2.0 : 1.2)
      : wN0 >= PROFILE_WEIGHTS.safest[2]
        ? Math.max(wN0, 2.0)
        : wN0
    : wN0;
  const gScore = new Map<string, number>([[startId, 0]]);
  const cameFrom = new Map<string, { prev: string; edge: RawEdge; rev: boolean }>();
  const closed = new Set<string>();
  const open: Array<{ id: string; f: number }> = [{ id: startId, f: 0 }];

  const effNight = (e: RawEdge) => {
    if (!nightMode && !lateNight) return e.N;
    if (e.flags.lit_yes) return e.N;
    if (lateNight && !e.flags.lit_tagged) {
      return Math.max(0.25, (e.flags.arterial ? 0.55 : 0.8) - Math.min(0.35, 0.14 * e.poi_24x7));
    }
    return e.N;
  };

  while (open.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bestIdx].f) bestIdx = i;
    const cur = open.splice(bestIdx, 1)[0].id;
    if (cur === goalId) break;
    if (closed.has(cur)) continue;
    closed.add(cur);

    for (const ref of adj.get(cur) ?? []) {
      if (closed.has(ref.to)) continue;
      const e = ref.edge;
      const nR = effNight(e);
      const hP = Math.min(1, penalties.get(e.id) ?? 0);
      const tg = (gScore.get(cur) ?? Infinity) + e.length_m * (1 + wE * e.E + wC * e.C + wN * nR + wH * hP);
      if (tg < (gScore.get(ref.to) ?? Infinity)) {
        gScore.set(ref.to, tg);
        cameFrom.set(ref.to, { prev: cur, edge: e, rev: ref.rev });
        const nd = graph.nodes[ref.to];
        const gn = graph.nodes[goalId];
        open.push({ id: ref.to, f: tg + haversineM(nd.lat, nd.lon, gn.lat, gn.lon) });
      }
    }
  }

  const chain: Array<{ edge: RawEdge; rev: boolean; to: string }> = [];
  let cId = goalId;
  while (cId !== startId && cameFrom.has(cId)) {
    const step = cameFrom.get(cId)!;
    chain.push({ edge: step.edge, rev: step.rev, to: cId });
    cId = step.prev;
  }
  chain.reverse();

  const coords: [number, number][] = [];
  const crossings: RouteCrossing[] = [];
  const seen = new Set<string>();
  let totalM = 0;
  let riskSum = 0;
  let confSum = 0;
  let artM = 0;
  let unlitM = 0;
  let unctrl = 0;
  let hHits = 0;
  const streets: string[] = [];

  for (const s of chain) {
    const e = s.edge;
    const pts = s.rev ? [...e.coords].reverse() : e.coords;
    if (coords.length === 0) coords.push(...pts);
    else coords.push(...pts.slice(1));
    totalM += e.length_m;
    const nR = effNight(e);
    const hP = Math.min(1, penalties.get(e.id) ?? 0);
    riskSum += (0.35 * e.E + 0.3 * e.C + 0.25 * nR + 0.1 * hP) * e.length_m;
    confSum += e.conf * e.length_m;
    if (e.flags.arterial && !e.flags.has_sidewalk) artM += e.length_m;
    if (!e.flags.lit_yes) unlitM += e.length_m;
    if (e.C >= 0.45) unctrl += 1;
    if (hP >= 0.3) hHits += 1;
    if (e.name && streets[streets.length - 1] !== e.name) streets.push(e.name);
    const nd = graph.nodes[s.to];
    if (nd && (nd.crossing || nd.signal || e.C >= 0.45) && !seen.has(s.to)) {
      seen.add(s.to);
      crossings.push({
        node_id: s.to,
        lat: nd.lat,
        lon: nd.lon,
        signal: nd.signal,
        marked_crossing: nd.crossing,
        lit_yes: e.flags.lit_yes,
        risk: Number(e.C.toFixed(2)),
      });
    }
  }
  if (coords.length === 0) {
    const nd = graph.nodes[startId];
    coords.push([nd.lat, nd.lon]);
  }
  const denom = Math.max(1, totalM);
  const confPct = Number(((100 * confSum) / denom).toFixed(1));
  const confLabel = confPct >= 60 ? 'High' : confPct >= 25 ? 'Moderate' : 'Low (Sparse OSM Data)';
  const avgPoi = chain.reduce((acc, s) => acc + s.edge.poi_day, 0) / Math.max(1, chain.length);
  const nightAdvisory = nightMode
    ? confPct < 25 && avgPoi < 1.5
      ? 'Insufficient Night Data — Prefer Main Arterials'
      : unlitM / denom > 0.65 && avgPoi < 2.0
        ? 'Mixed Lighting / Moderate Frontage — Stay Alert'
        : 'Higher Active Frontage & Lighting Observed'
    : null;

  return {
    profile,
    corridor: graph.meta.name,
    distance_m: Number(totalM.toFixed(1)),
    eta_min: Number((totalM / (WALK_SPEED_MPS * 60)).toFixed(1)),
    risk_score: Number(Math.min(100, (100 * riskSum) / denom).toFixed(1)),
    arterial_exposure_m: Number(artM.toFixed(1)),
    uncontrolled_crossings: unctrl,
    unlit_or_untagged_m: Number(unlitM.toFixed(1)),
    hazard_hits: hHits,
    confidence_pct: confPct,
    confidence_label: confLabel,
    night_advisory: nightAdvisory,
    snap_m: { origin: Number(startD.toFixed(1)), dest: Number(goalD.toFixed(1)) },
    compute_ms: Number((performance.now() - t0).toFixed(1)),
    key_streets: streets.slice(0, 6),
    crossings,
    coords,
    tradeoff_summary: '',
  };
}

export async function compareOfflineRoutes(payload: {
  corridor: string;
  origin_lat: number;
  origin_lon: number;
  dest_lat: number;
  dest_lon: number;
  night_mode: boolean;
  late_night: boolean;
  weights?: RouteWeights;
}): Promise<RouteCompareResponse> {
  const graph = await loadCorridor(payload.corridor);
  const [s, w, n, e] = graph.meta.bbox;
  const inBox = (lat: number, lon: number) =>
    lat >= s - 0.005 && lat <= n + 0.005 && lon >= w - 0.005 && lon <= e + 0.005;
  if (!inBox(payload.origin_lat, payload.origin_lon) || !inBox(payload.dest_lat, payload.dest_lon)) {
    throw new Error('Selected points are outside the offline pilot pack. Connect to internet for live Mumbai routing.');
  }
  const hazards = await loadOfflineHazards(payload.corridor);
  const penalties = new Map<string, number>();
  for (const h of hazards) {
    penalties.set(h.segment_id, Math.min(1, (penalties.get(h.segment_id) ?? 0) + h.confidence));
  }
  const o: [number, number] = [payload.origin_lat, payload.origin_lon];
  const d: [number, number] = [payload.dest_lat, payload.dest_lon];
  const routes = {
    fastest: buildRoute(graph, o, d, 'fastest', payload.night_mode, payload.late_night, penalties),
    balanced: buildRoute(graph, o, d, 'balanced', payload.night_mode, payload.late_night, penalties),
    safest: buildRoute(graph, o, d, 'safest', payload.night_mode, payload.late_night, penalties, payload.weights),
  };
  const base = routes.fastest;
  for (const p of ['fastest', 'balanced', 'safest'] as RouteProfile[]) {
    const r = routes[p];
    if (p === 'fastest') {
      r.tradeoff_summary = `Offline shortest (${Math.round(r.distance_m)}m); ${r.uncontrolled_crossings} high-conflict crossings.`;
    } else {
      const dm = (r.eta_min - base.eta_min).toFixed(1);
      const dd = Math.round(r.distance_m - base.distance_m);
      const ac = Math.max(0, base.uncontrolled_crossings - r.uncontrolled_crossings);
      r.tradeoff_summary = `${dd > 0 ? `+${dm} min (+${dd}m)` : 'Same distance'}${ac > 0 ? `; avoids ${ac} high-risk crossing(s)` : ''}; ${Math.round(100 - r.confidence_pct)}% untagged OSM (${r.confidence_label}).`;
    }
  }
  return {
    corridor: graph.meta.name,
    display_name: `${graph.meta.display_name} (Offline)`,
    night_mode: payload.night_mode,
    late_night: payload.late_night,
    routes,
  };
}

export async function buildOfflineAudit(corridor: string): Promise<AuditExportResponse> {
  const hazards = await loadOfflineHazards(corridor);
  const graph = await loadCorridor(corridor);
  return {
    type: 'FeatureCollection',
    metadata: {
      standard: 'IRC:103 Pedestrian Facilities Blackspot Audit (Offline Cache)',
      corridor,
      display_name: graph.meta.display_name,
      total_findings: hazards.length,
      privacy: 'Zero PII — local offline segment pins only',
    },
    features: hazards.map((h) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [h.lon, h.lat] },
      properties: {
        corridor: h.corridor,
        segment_id: h.segment_id,
        street_name: h.street_name,
        lat: h.lat,
        lon: h.lon,
        category:
          h.type === 'missing_footpath'
            ? 'MISSING_FOOTPATH'
            : h.type === 'dark_stretch'
              ? 'LOW_VISIBILITY'
              : 'OBSTRUCTED_FOOTPATH',
        hazard_type: h.type,
        signal_count: h.confirmations,
        confidence: h.confidence,
        recommended_irc103_action:
          h.type === 'missing_footpath'
            ? 'ENGINEERING: Build Pedestrian Footpath (IRC:103)'
            : h.type === 'dark_stretch'
              ? 'LIGHTING: Install/Repair Street Illumination (IRC:103)'
              : 'ENFORCEMENT/MAINT: Clear Encroachment / Repair Drain-Surface',
      },
    })),
  };
}
