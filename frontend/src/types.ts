export interface CorridorStats {
  ways: number;
  nodes: number;
  edges: number;
  lcc_ratio: number;
  footway_pct: number;
  sidewalk_tag_pct: number;
  lit_tag_pct: number;
  crossings: number;
  signals: number;
  avg_edge_conf: number;
}

export interface CorridorMeta {
  name: string;
  display_name: string;
  bbox: [number, number, number, number];
  generated_at: string;
  stats: CorridorStats;
}

export type RouteProfile = 'fastest' | 'balanced' | 'safest';

export interface RouteWeights {
  exposure: number;
  crossings: number;
  lighting: number;
  hazards: number;
}

export interface RouteCrossing {
  node_id: string;
  lat: number;
  lon: number;
  signal: boolean;
  marked_crossing: boolean;
  lit_yes: boolean;
  risk: number;
}

export interface RouteResult {
  profile: RouteProfile;
  corridor: string;
  distance_m: number;
  eta_min: number;
  risk_score: number;
  arterial_exposure_m: number;
  uncontrolled_crossings: number;
  unlit_or_untagged_m: number;
  hazard_hits: number;
  confidence_pct: number;
  confidence_label: string;
  night_advisory: string | null;
  snap_m: { origin: number; dest: number };
  compute_ms: number;
  key_streets: string[];
  crossings: RouteCrossing[];
  coords: [number, number][];
  tradeoff_summary: string;
}

export interface RouteCompareResponse {
  corridor: string;
  display_name: string;
  night_mode: boolean;
  late_night: boolean;
  routes: Record<RouteProfile, RouteResult>;
}

export type HazardType =
  | 'open_drain'
  | 'pothole'
  | 'blocked_footpath'
  | 'missing_footpath'
  | 'dark_stretch';

export interface HazardPin {
  id: string;
  corridor: string;
  segment_id: string;
  street_name: string;
  lat: number;
  lon: number;
  type: HazardType;
  note: string;
  source: string;
  confirmations: number;
  clear_votes: number;
  confidence: number;
  created_at: string;
}

export interface AuditFeature {
  type: 'Feature';
  geometry: { type: 'Point'; coordinates: [number, number] };
  properties: {
    corridor: string;
    segment_id: string;
    street_name: string;
    lat: number;
    lon: number;
    category: string;
    hazard_type: string;
    signal_count: number;
    confidence: number;
    recommended_irc103_action: string;
  };
}

export interface AuditExportResponse {
  type: 'FeatureCollection';
  metadata: {
    standard: string;
    corridor: string;
    display_name: string;
    total_findings: number;
    privacy: string;
  };
  features: AuditFeature[];
}

export type AppTab = 'routes' | 'guard' | 'hazards' | 'audit';
