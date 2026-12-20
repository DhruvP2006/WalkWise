import type {
  AuditExportResponse,
  CorridorMeta,
  HazardPin,
  HazardType,
  RouteCompareResponse,
  RouteWeights,
} from './types';
import {
  addOfflineHazard,
  buildOfflineAudit,
  compareOfflineRoutes,
  loadOfflineCorridors,
  loadOfflineHazards,
  searchOfflinePlaces,
  voteOfflineHazard,
} from './offlineRouter';

const API_BASE_KEY = 'ww_api_base';

export function getApiBase(): string {
  try {
    const saved = localStorage.getItem(API_BASE_KEY);
    if (saved) return saved.trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
  return '';
}

export function setApiBase(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, '');
  if (!cleaned) {
    localStorage.removeItem(API_BASE_KEY);
  } else {
    localStorage.setItem(API_BASE_KEY, cleaned);
  }
}

function apiUrl(path: string): string {
  const base = getApiBase();
  return base ? `${base}${path}` : path;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(url), {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
    }
    throw new Error(detail);
  }
  const ct = res.headers.get('content-type') ?? '';
  if (!ct.includes('application/json')) {
    throw new Error('Non-JSON response (offline or standalone APK)');
  }
  return (await res.json()) as T;
}

export async function fetchCorridors(): Promise<CorridorMeta[]> {
  try {
    return await requestJson<CorridorMeta[]>('/api/corridors');
  } catch {
    return loadOfflineCorridors();
  }
}

export async function compareRoutes(payload: {
  corridor: string;
  origin_lat: number;
  origin_lon: number;
  dest_lat: number;
  dest_lon: number;
  night_mode: boolean;
  late_night: boolean;
  weights?: RouteWeights;
}): Promise<RouteCompareResponse> {
  try {
    return await requestJson<RouteCompareResponse>('/api/route', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch {
    return compareOfflineRoutes(payload);
  }
}

export async function fetchHazards(corridor: string): Promise<HazardPin[]> {
  try {
    return await requestJson<HazardPin[]>(`/api/hazards?corridor=${encodeURIComponent(corridor)}`);
  } catch {
    return loadOfflineHazards(corridor);
  }
}

export async function createHazard(payload: {
  corridor: string;
  lat: number;
  lon: number;
  type: HazardType;
  note: string;
  reporter_lat?: number;
  reporter_lon?: number;
}): Promise<unknown> {
  try {
    return await requestJson('/api/hazards', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch {
    return addOfflineHazard(payload);
  }
}

export async function voteHazard(
  hazardId: string,
  action: 'confirm' | 'clear',
): Promise<{ id: string; confidence: number; active: boolean; confirmations: number; clear_votes: number }> {
  try {
    return await requestJson(`/api/hazards/${encodeURIComponent(hazardId)}/vote`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  } catch {
    return voteOfflineHazard(hazardId, action);
  }
}

export async function fetchAuditGeoJson(corridor: string): Promise<AuditExportResponse> {
  try {
    return await requestJson<AuditExportResponse>(
      `/api/audit/export?corridor=${encodeURIComponent(corridor)}&format=geojson`,
    );
  } catch {
    return buildOfflineAudit(corridor);
  }
}

export interface PlaceResult {
  name: string;
  subtitle: string;
  lat: number;
  lon: number;
  source?: 'live' | 'offline';
  corridor?: string | null;
}

export async function searchPlaces(corridor: string, query: string): Promise<PlaceResult[]> {
  try {
    return await requestJson<PlaceResult[]>(
      `/api/search?corridor=${encodeURIComponent(corridor)}&q=${encodeURIComponent(query)}`,
    );
  } catch {
    return searchOfflinePlaces(corridor, query);
  }
}

export interface VisionDetection {
  label: string;
  confidence: number;
  bbox: [number, number, number, number];
  in_path_corridor: boolean;
  area_ratio: number;
}

export interface VisionAnalysisResponse {
  model: string;
  image_size: { width: number; height: number };
  quality: {
    mean_luma: number;
    glare_ratio: number;
    blur_variance: number;
    degraded: boolean;
    reason: string | null;
  };
  degraded: boolean;
  degrade_reason: string | null;
  threat_level: 'clear' | 'caution' | 'danger' | 'degraded';
  advisory: string;
  detections: VisionDetection[];
  latency_ms: number;
}

export async function analyzeVisionFrame(file: File): Promise<VisionAnalysisResponse> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(apiUrl('/api/vision/analyze'), { method: 'POST', body: form });
  if (!res.ok) {
    let detail = `Vision analysis failed (${res.status})`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
    }
    throw new Error(detail);
  }
  const ct = res.headers.get('content-type') ?? '';
  if (!ct.includes('application/json')) {
    throw new Error(
      'Vision server not connected. Enter your backend URL below (e.g. http://192.168.1.20:8010) on the same Wi-Fi.',
    );
  }
  return (await res.json()) as VisionAnalysisResponse;
}

export function getAuditCsvUrl(corridor: string): string {
  return apiUrl(`/api/audit/export?corridor=${encodeURIComponent(corridor)}&format=csv`);
}

export const HAZARD_LABELS: Record<HazardType, string> = {
  open_drain: 'Open drain',
  pothole: 'Pothole',
  blocked_footpath: 'Blocked footpath',
  missing_footpath: 'No footpath',
  dark_stretch: 'Poor lighting',
};
