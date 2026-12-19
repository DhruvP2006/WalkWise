"""WalkWise FastAPI service for offline-first routing, dynamic hazards, and IRC:103 audit export."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from walkwise.community.store import AuditActionType, HazardAuditStore, HazardType
from walkwise.routing.router import WalkGraph

ROOT_DIR = Path(__file__).resolve().parents[2]
CORRIDORS_DIR = Path(os.environ.get("WALKWISE_CORRIDORS_DIR", ROOT_DIR / "data" / "corridors"))
DB_PATH = Path(os.environ.get("WALKWISE_DB_PATH", ROOT_DIR / "data" / "walkwise.sqlite3"))
SEED_PATH = Path(os.environ.get("WALKWISE_SEED_PATH", ROOT_DIR / "data" / "hazards" / "seeded_mumbai.json"))

app = FastAPI(
    title="WalkWise API",
    version="0.1.0",
    description="Attention-aware pedestrian safety routing, dynamic hazard sync, and IRC:103 audit export.",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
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


def _get_graph(corridor: str) -> WalkGraph:
    if corridor not in GRAPHS:
        raise HTTPException(status_code=404, detail=f"Unknown corridor '{corridor}'")
    return GRAPHS[corridor]


class RouteRequest(BaseModel):
    corridor: str = "bandra_hillrd"
    origin_lat: float
    origin_lon: float
    dest_lat: float
    dest_lon: float
    night_mode: bool = False
    late_night: bool = False


class HazardCreateRequest(BaseModel):
    corridor: str
    lat: float
    lon: float
    type: HazardType
    note: str = Field(default="", max_length=240)
    source: str = "user_1tap"
    reporter_lat: float | None = None
    reporter_lon: float | None = None


class HazardVoteRequest(BaseModel):
    action: Literal["confirm", "clear"]


class AuditEventRequest(BaseModel):
    corridor: str
    segment_id: str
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


@app.post("/api/route")
def compute_routes(req: RouteRequest) -> dict[str, object]:
    g = _get_graph(req.corridor)
    penalties = STORE.edge_penalties(req.corridor)
    try:
        return g.compare_routes(
            req.origin_lat,
            req.origin_lon,
            req.dest_lat,
            req.dest_lon,
            night_mode=req.night_mode,
            late_night=req.late_night,
            hazard_penalties=penalties,
        )
    except ValueError as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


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
    STORE.log_audit_event(g, req.segment_id, req.action_type, hour_bucket=req.hour_bucket)
    return {"status": "recorded"}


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
