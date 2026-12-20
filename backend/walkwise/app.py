"""WalkWise FastAPI service for offline-first routing, dynamic hazards, and IRC:103 audit export."""

from __future__ import annotations

import json
import os
import urllib.parse
from pathlib import Path
from typing import Literal

import httpx
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from walkwise.community.store import AuditActionType, HazardAuditStore, HazardType
from walkwise.geo import haversine_m
from walkwise.routing.router import WALKING_SPEED_MPS, WalkGraph
from walkwise.vision.detector import ForwardVisionDetector

ROOT_DIR = Path(__file__).resolve().parents[2]
CORRIDORS_DIR = Path(os.environ.get("WALKWISE_CORRIDORS_DIR", ROOT_DIR / "data" / "corridors"))
DB_PATH = Path(os.environ.get("WALKWISE_DB_PATH", ROOT_DIR / "data" / "walkwise.sqlite3"))
SEED_PATH = Path(os.environ.get("WALKWISE_SEED_PATH", ROOT_DIR / "data" / "hazards" / "seeded_mumbai.json"))
MODEL_PATH = Path(os.environ.get("WALKWISE_VISION_MODEL", ROOT_DIR / "data" / "models" / "yolox_nano.onnx"))
HAZARD_MODEL_PATH = Path(
    os.environ.get("WALKWISE_HAZARD_MODEL", ROOT_DIR / "data" / "models" / "municipal_hazards.onnx")
)

app = FastAPI(
    title="WalkWise API",
    version="0.1.0",
    description="Attention-aware pedestrian safety routing, dynamic hazard sync, and IRC:103 audit export.",
)
_DEFAULT_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173,https://localhost,capacitor://localhost"
_CORS_ORIGINS = [
    o.strip()
    for o in os.environ.get("WALKWISE_CORS_ORIGINS", _DEFAULT_ORIGINS).split(",")
    if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS_ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


def _load_graphs(corridors_dir: Path) -> dict[str, WalkGraph]:
    graphs: dict[str, WalkGraph] = {}
    if corridors_dir.exists():
        for path in sorted(corridors_dir.glob("*.json")):
            g = WalkGraph.from_file(path)
            graphs[g.name] = g
    return graphs


GRAPHS: dict[str, WalkGraph] = _load_graphs(CORRIDORS_DIR)
STORE = HazardAuditStore(DB_PATH, seed_path=SEED_PATH)
VISION = ForwardVisionDetector(MODEL_PATH, hazard_model_path=HAZARD_MODEL_PATH)


def _get_graph(corridor: str) -> WalkGraph:
    if corridor not in GRAPHS:
        raise HTTPException(status_code=404, detail=f"Unknown corridor '{corridor}'")
    return GRAPHS[corridor]


class RouteWeights(BaseModel):
    exposure: float = Field(default=1.6, ge=0.0, le=4.0)
    crossings: float = Field(default=2.0, ge=0.0, le=4.0)
    lighting: float = Field(default=1.2, ge=0.0, le=4.0)
    hazards: float = Field(default=3.0, ge=0.0, le=4.0)


class RouteRequest(BaseModel):
    corridor: str = "bandra_hillrd"
    origin_lat: float = Field(..., ge=-90, le=90)
    origin_lon: float = Field(..., ge=-180, le=180)
    dest_lat: float = Field(..., ge=-90, le=90)
    dest_lon: float = Field(..., ge=-180, le=180)
    night_mode: bool = False
    late_night: bool = False
    weights: RouteWeights | None = None


class HazardCreateRequest(BaseModel):
    corridor: str
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)
    type: HazardType
    note: str = Field(default="", max_length=240)
    source: str = Field(default="user_1tap", max_length=32)
    reporter_lat: float | None = Field(default=None, ge=-90, le=90)
    reporter_lon: float | None = Field(default=None, ge=-180, le=180)


class HazardVoteRequest(BaseModel):
    action: Literal["confirm", "clear"]


class AuditEventRequest(BaseModel):
    corridor: str
    segment_id: str = Field(..., min_length=1, max_length=64)
    action_type: AuditActionType
    hour_bucket: int | None = Field(default=None, ge=0, le=23)


@app.get("/health")
def health() -> dict[str, object]:
    return {
        "status": "ok",
        "corridors_loaded": sorted(GRAPHS.keys()),
        "active_hazards": len(STORE.list_active_hazards()),
    }


@app.get("/api/corridors")
def list_corridors() -> list[dict[str, object]]:
    return [g.meta for g in GRAPHS.values()]


@app.get("/api/corridors/{corridor}/graph")
def get_corridor_graph(corridor: str) -> dict[str, object]:
    g = _get_graph(corridor)
    return {"meta": g.meta, "nodes": g.nodes, "edges": g.edges}


GENERIC_NAMES = {
    "residential",
    "service",
    "footway",
    "steps",
    "path",
    "primary",
    "secondary",
    "tertiary",
    "trunk",
    "unclassified",
    "living street",
    "track",
    "pedestrian",
    "road",
    "primary link",
    "secondary link",
    "tertiary link",
    "trunk link",
}


@app.get("/api/corridors/{corridor}/places")
def search_places(corridor: str, q: str = Query(default="", max_length=80)) -> list[dict[str, object]]:
    """Offline street search over named walkable segments in the selected corridor."""
    g = _get_graph(corridor)
    query = q.strip().lower()
    grouped: dict[str, dict[str, object]] = {}

    for e in g.edges:
        raw_name = str(e.get("name") or "").strip()
        low = raw_name.lower()
        if not raw_name or low in GENERIC_NAMES:
            continue
        if query and query not in low:
            continue
        mid = e["coords"][len(e["coords"]) // 2]
        if raw_name not in grouped:
            grouped[raw_name] = {
                "name": raw_name,
                "highway": e["highway"],
                "lat": mid[0],
                "lon": mid[1],
                "poi_day": int(e.get("poi_day", 0)),
                "length_m": float(e.get("length_m", 0.0)),
            }
        else:
            grouped[raw_name]["poi_day"] = int(grouped[raw_name]["poi_day"]) + int(e.get("poi_day", 0))
            grouped[raw_name]["length_m"] = float(grouped[raw_name]["length_m"]) + float(e.get("length_m", 0.0))

    items = list(grouped.values())
    if query:
        items.sort(
            key=lambda x: (
                0 if str(x["name"]).lower().startswith(query) else 1,
                -int(x["poi_day"]),
                str(x["name"]),
            )
        )
    else:
        items.sort(key=lambda x: (-int(x["poi_day"]), -float(x["length_m"])))

    return [
        {
            "name": x["name"],
            "subtitle": str(x["highway"]).replace("_", " ").title(),
            "lat": x["lat"],
            "lon": x["lon"],
        }
        for x in items[:8]
    ]


_NOMINATIM_CACHE: dict[str, list[dict[str, object]]] = {}
MUMBAI_VIEWBOX = "72.75,19.30,73.20,18.85"


def _match_corridor(lat: float, lon: float) -> str | None:
    for name, g in GRAPHS.items():
        s, w, n, e = g.meta["bbox"]
        if (s - 0.004) <= lat <= (n + 0.004) and (w - 0.004) <= lon <= (e + 0.004):
            return name
    return None


def _nominatim_search(query: str, limit: int = 6) -> list[dict[str, object]]:
    key = query.strip().lower()
    if len(key) < 3:
        return []
    if key in _NOMINATIM_CACHE:
        return _NOMINATIM_CACHE[key]

    url = (
        "https://nominatim.openstreetmap.org/search?"
        + urllib.parse.urlencode(
            {
                "format": "json",
                "limit": str(limit),
                "countrycodes": "in",
                "viewbox": MUMBAI_VIEWBOX,
                "bounded": "1",
                "q": query,
            }
        )
    )
    try:
        resp = httpx.get(url, timeout=5.0, headers={"User-Agent": "WalkWise-Pilot/1.0"})
        if resp.status_code != 200:
            return []
        raw_items = resp.json()
        if not isinstance(raw_items, list):
            return []
    except Exception:
        return []

    parsed: list[dict[str, object]] = []
    for item in raw_items:
        try:
            lat = round(float(item["lat"]), 6)
            lon = round(float(item["lon"]), 6)
        except (KeyError, ValueError):
            continue
        display = str(item.get("display_name") or "")
        parts = [p.strip() for p in display.split(",") if p.strip()]
        name = str(item.get("name") or (parts[0] if parts else query))
        area = ", ".join(parts[1:3]) if len(parts) > 1 else "Mumbai"
        kind = str(item.get("type") or item.get("class") or "place").replace("_", " ").title()
        parsed.append(
            {
                "name": name,
                "subtitle": f"{kind} · {area}",
                "lat": lat,
                "lon": lon,
                "source": "live",
                "corridor": _match_corridor(lat, lon),
            }
        )
    _NOMINATIM_CACHE[key] = parsed
    return parsed


@app.get("/api/search")
def hybrid_search(
    q: str = Query(default="", max_length=100),
    corridor: str = Query(default="bandra_hillrd"),
) -> list[dict[str, object]]:
    """Hybrid search: instant offline street index + live Mumbai Nominatim geocoding."""
    results: list[dict[str, object]] = []
    seen: set[str] = set()

    # 1. Live Mumbai landmark/station/address search (when query has >=3 chars)
    if len(q.strip()) >= 3:
        for item in _nominatim_search(q.strip(), limit=6):
            sig = f"{str(item['name']).lower()}:{round(float(item['lat']), 3)}:{round(float(item['lon']), 3)}"
            if sig not in seen:
                seen.add(sig)
                results.append(item)

    # 2. Instant offline walkable street hits from the active corridor
    if corridor in GRAPHS:
        for item in search_places(corridor=corridor, q=q):
            sig = f"{str(item['name']).lower()}:{round(float(item['lat']), 3)}:{round(float(item['lon']), 3)}"
            if sig not in seen:
                seen.add(sig)
                results.append(
                    {
                        **item,
                        "source": "offline",
                        "corridor": corridor,
                    }
                )

    return results[:10]


def _osrm_foot_fallback(
    origin_lat: float,
    origin_lon: float,
    dest_lat: float,
    dest_lon: float,
    night_mode: bool,
    late_night: bool,
) -> dict[str, object] | None:
    """Query keyless OSRM public foot router for any area outside compiled pilot corridors."""
    url = (
        f"https://routing.openstreetmap.de/routed-foot/route/v1/foot/"
        f"{origin_lon:.6f},{origin_lat:.6f};{dest_lon:.6f},{dest_lat:.6f}"
        "?overview=full&geometries=geojson&alternatives=true"
    )
    try:
        resp = httpx.get(url, timeout=8.0, headers={"User-Agent": "WalkWise-Pilot/1.0"})
        if resp.status_code != 200:
            return None
        data = resp.json()
        if data.get("code") != "Ok" or not data.get("routes"):
            return None
    except Exception:
        return None

    osrm_routes = data["routes"]
    fastest_r = osrm_routes[0]
    alt_r = osrm_routes[1] if len(osrm_routes) > 1 else fastest_r

    def _to_ww(raw_r: dict[str, object], profile: str, base_dist: float, base_eta: float) -> dict[str, object]:
        coords_lonlat = raw_r["geometry"]["coordinates"]  # type: ignore[index]
        coords = [[round(float(c[1]), 6), round(float(c[0]), 6)] for c in coords_lonlat]
        dist_m = round(float(raw_r.get("distance", 0.0)), 1)
        eta_min = round(dist_m / (WALKING_SPEED_MPS * 60.0), 1)
        wp_names = [
            str(w.get("name") or "").strip()
            for w in data.get("waypoints", [])
            if str(w.get("name") or "").strip()
        ]
        delta_d = round(dist_m - base_dist, 0)
        delta_m = round(eta_min - base_eta, 1)
        if profile == "fastest":
            summary = f"Live OSM walking path ({dist_m:.0f}m) outside offline pilot packs; lighting/sidewalk tags not yet audited."
        elif delta_d > 0:
            summary = f"+{delta_m:.1f} min (+{delta_d:.0f}m) alternate OSM walking path; full safety tags not cached here yet."
        else:
            summary = f"Live OSM walking path ({dist_m:.0f}m); full safety/lighting scoring available in Bandra, Dadar & Andheri."

        return {
            "profile": profile,
            "corridor": "live_osm",
            "distance_m": dist_m,
            "eta_min": eta_min,
            "risk_score": 50.0,
            "arterial_exposure_m": 0.0,
            "uncontrolled_crossings": 0,
            "unlit_or_untagged_m": dist_m,
            "hazard_hits": 0,
            "confidence_pct": 0.0,
            "confidence_label": "Live OSM (No Local Audit)",
            "night_advisory": (
                "Insufficient Night Data — Prefer Main Arterials"
                if (night_mode or late_night)
                else None
            ),
            "snap_m": {"origin": 0.0, "dest": 0.0},
            "compute_ms": 0.0,
            "key_streets": wp_names[:4],
            "crossings": [],
            "coords": coords,
            "tradeoff_summary": summary,
        }

    base_dist = float(fastest_r.get("distance", 0.0))
    base_eta = round(base_dist / (WALKING_SPEED_MPS * 60.0), 1)
    return {
        "corridor": "live_osm",
        "display_name": "Live OSM Walking Route (Outside Pilot Pack)",
        "night_mode": night_mode,
        "late_night": late_night,
        "routes": {
            "fastest": _to_ww(fastest_r, "fastest", base_dist, base_eta),
            "balanced": _to_ww(alt_r, "balanced", base_dist, base_eta),
            "safest": _to_ww(alt_r, "safest", base_dist, base_eta),
        },
    }


@app.post("/api/route")
def compute_routes(req: RouteRequest) -> dict[str, object]:
    o_corr = _match_corridor(req.origin_lat, req.origin_lon)
    d_corr = _match_corridor(req.dest_lat, req.dest_lon)

    # 1. Both points inside the same compiled offline pilot corridor -> full safety A*
    if o_corr and o_corr == d_corr:
        g = GRAPHS[o_corr]
        penalties = STORE.edge_penalties(o_corr)
        custom_weights = (
            (req.weights.exposure, req.weights.crossings, req.weights.lighting, req.weights.hazards)
            if req.weights is not None
            else None
        )
        try:
            return g.compare_routes(
                req.origin_lat,
                req.origin_lon,
                req.dest_lat,
                req.dest_lon,
                night_mode=req.night_mode,
                late_night=req.late_night,
                hazard_penalties=penalties,
                custom_weights=custom_weights,
                lighting_overrides=STORE.get_lighting_overrides() if (req.night_mode or req.late_night) else None,
            )
        except ValueError as ex:
            raise HTTPException(status_code=400, detail=str(ex)) from ex

    dist_apart = haversine_m(req.origin_lat, req.origin_lon, req.dest_lat, req.dest_lon)
    if dist_apart < 10.0:
        raise HTTPException(status_code=400, detail="Start and destination are identical. Pick two different points.")

    live = _osrm_foot_fallback(
        req.origin_lat,
        req.origin_lon,
        req.dest_lat,
        req.dest_lon,
        night_mode=req.night_mode,
        late_night=req.late_night,
    )
    if live is not None:
        return live

    raise HTTPException(
        status_code=503,
        detail="Outside offline pilot corridors and live OSM routing is currently unreachable.",
    )


@app.get("/api/hazards")
def get_hazards(corridor: str | None = None) -> list[dict[str, object]]:
    if corridor is not None:
        _get_graph(corridor)
    return STORE.list_active_hazards(corridor=corridor)


@app.post("/api/hazards", status_code=201)
def add_hazard(req: HazardCreateRequest) -> dict[str, object]:
    g = _get_graph(req.corridor)
    try:
        return STORE.create_hazard(
            graph=g,
            lat=req.lat,
            lon=req.lon,
            hazard_type=req.type,
            note=req.note,
            source=req.source,
            reporter_lat=req.reporter_lat,
            reporter_lon=req.reporter_lon,
        )
    except ValueError as ex:
        raise HTTPException(status_code=422, detail=str(ex)) from ex


@app.post("/api/hazards/{hazard_id}/vote")
def vote_hazard(hazard_id: str, req: HazardVoteRequest) -> dict[str, object]:
    try:
        return STORE.vote_hazard(hazard_id, req.action)
    except KeyError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex


@app.post("/api/audit/events", status_code=201)
def record_audit_event(req: AuditEventRequest) -> dict[str, str]:
    g = _get_graph(req.corridor)
    try:
        STORE.log_audit_event(g, req.segment_id, req.action_type, hour_bucket=req.hour_bucket)
    except KeyError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex
    return {"status": "recorded"}


@app.post("/api/vision/analyze")
async def analyze_vision_frame(
    file: UploadFile = File(...),
    conf: float = Query(default=0.30, ge=0.1, le=0.9),
) -> dict[str, object]:
    """Run Frame Quality Gate + dual ONNX hazard detection on an uploaded street photo."""
    max_bytes = 10 * 1024 * 1024
    raw = await file.read(max_bytes + 1)
    if not raw or len(raw) > max_bytes:
        raise HTTPException(status_code=400, detail="Provide an image file under 10 MB.")
    try:
        return VISION.analyze_bytes(raw, conf_thr=conf)
    except FileNotFoundError as ex:
        raise HTTPException(status_code=503, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=422, detail=f"Could not analyze image: {ex}") from ex


class LightingSampleRequest(BaseModel):
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)
    lux: float = Field(..., ge=0, le=100000)


@app.post("/api/lighting/report", status_code=201)
def report_lighting_sample(req: LightingSampleRequest) -> dict[str, object]:
    """Record an anonymous ~55m rounded ambient light reading."""
    return STORE.record_lighting_sample(req.lat, req.lon, req.lux)


@app.get("/api/lighting/summary")
def lighting_summary() -> dict[str, object]:
    """Return aggregated street-lighting cells."""
    cells = STORE.get_lighting_summary()
    return {"privacy": "Anonymous ~55m rounded cells only — zero PII", "cells": cells}


@app.get("/api/audit/export")
def export_audit(
    corridor: str,
    format: Literal["geojson", "csv"] = Query(default="geojson"),
):
    g = _get_graph(corridor)
    result = STORE.export_irc103_audit(g, fmt=format)
    if format == "csv":
        return PlainTextResponse(
            content=str(result),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="walkwise_{corridor}_irc103.csv"'},
        )
    return result
