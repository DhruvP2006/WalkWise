import type {
  AuditExportResponse,
  CorridorMeta,
  HazardPin,
  HazardType,
  RouteCompareResponse,
} from './types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // keep status text
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function fetchCorridors(): Promise<CorridorMeta[]> {
  try {
    const data = await requestJson<CorridorMeta[]>('/api/corridors');
    localStorage.setItem('ww_corridors_cache', JSON.stringify(data));
    return data;
  } catch (err) {
    const cached = localStorage.getItem('ww_corridors_cache');
    if (cached) return JSON.parse(cached) as CorridorMeta[];
    throw err;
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
}): Promise<RouteCompareResponse> {
  return requestJson<RouteCompareResponse>('/api/route', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchHazards(corridor: string): Promise<HazardPin[]> {
  return requestJson<HazardPin[]>(`/api/hazards?corridor=${encodeURIComponent(corridor)}`);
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
  return requestJson('/api/hazards', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function voteHazard(
  hazardId: string,
  action: 'confirm' | 'clear',
): Promise<{ id: string; confidence: number; active: boolean; confirmations: number; clear_votes: number }> {
  return requestJson(`/api/hazards/${encodeURIComponent(hazardId)}/vote`, {
    method: 'POST',
    body: JSON.stringify({ action }),
  });
}

export async function fetchAuditGeoJson(corridor: string): Promise<AuditExportResponse> {
  return requestJson<AuditExportResponse>(
    `/api/audit/export?corridor=${encodeURIComponent(corridor)}&format=geojson`,
  );
}

export function getAuditCsvUrl(corridor: string): string {
  return `/api/audit/export?corridor=${encodeURIComponent(corridor)}&format=csv`;
}

export const HAZARD_LABELS: Record<HazardType, string> = {
  open_drain: 'Open drain',
  pothole: 'Pothole',
  blocked_footpath: 'Blocked footpath',
  missing_footpath: 'No footpath',
  dark_stretch: 'Poor lighting',
};
