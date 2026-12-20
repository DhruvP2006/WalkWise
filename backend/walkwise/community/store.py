"""Persistent SQLite WAL store for 100m-snapped hazard pins, TTL decay, and IRC:103 audit exports."""

from __future__ import annotations

import contextlib
import csv
import io
import json
import math
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from walkwise.geo import haversine_m
from walkwise.routing.router import WalkGraph

HazardType = Literal[
    "open_drain",
    "pothole",
    "blocked_footpath",
    "missing_footpath",
    "dark_stretch",
]

AuditActionType = Literal[
    "MISSING_FOOTPATH",
    "OBSTRUCTED_FOOTPATH",
    "HIGH_DISTRACTION_CROSSING",
]

# Half-life in hours for exponential TTL decay
HALF_LIFE_HOURS: dict[str, float] = {
    "blocked_footpath": 48.0,
    "open_drain": 96.0,
    "pothole": 168.0,
    "dark_stretch": 168.0,
    "missing_footpath": 336.0,
}

PROXIMITY_LIMIT_M = 100.0


def _now_ts() -> float:
    return datetime.now(timezone.utc).timestamp()


def compute_hazard_confidence(
    hazard_type: str,
    created_ts: float,
    last_confirmed_ts: float,
    confirmations: int,
    clear_votes: int,
    now_ts: float | None = None,
) -> float:
    """Compute live confidence [0..1] with exponential decay and clear-vote acceleration."""
    now = now_ts if now_ts is not None else _now_ts()
    ref_ts = max(created_ts, last_confirmed_ts)
    age_hours = max(0.0, (now - ref_ts) / 3600.0)
    half_life = HALF_LIFE_HOURS.get(hazard_type, 96.0)
    decay = math.pow(0.5, age_hours / half_life)
    base = min(1.0, 0.45 + 0.18 * max(0, confirmations - 1))
    clear_penalty = math.pow(0.55, max(0, clear_votes))
    return round(base * decay * clear_penalty, 3)


class HazardAuditStore:
    """SQLite WAL store for dynamic hazard pins and anonymized IRC:103 municipal telemetry."""

    def __init__(self, db_path: Path, seed_path: Path | None = None) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()
        if seed_path and seed_path.exists():
            self._seed_if_empty(seed_path)

    @contextlib.contextmanager
    def _connect(self):
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS hazard_pins (
                    id TEXT PRIMARY KEY,
                    corridor TEXT NOT NULL,
                    segment_id TEXT NOT NULL,
                    street_name TEXT NOT NULL,
                    lat REAL NOT NULL,
                    lon REAL NOT NULL,
                    type TEXT NOT NULL,
                    note TEXT NOT NULL DEFAULT '',
                    source TEXT NOT NULL DEFAULT 'user_1tap',
                    created_ts REAL NOT NULL,
                    last_confirmed_ts REAL NOT NULL,
                    confirmations INTEGER NOT NULL DEFAULT 1,
                    clear_votes INTEGER NOT NULL DEFAULT 0
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS audit_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    corridor TEXT NOT NULL,
                    segment_id TEXT NOT NULL,
                    street_name TEXT NOT NULL,
                    lat REAL NOT NULL,
                    lon REAL NOT NULL,
                    action_type TEXT NOT NULL,
                    hour_bucket INTEGER NOT NULL,
                    count INTEGER NOT NULL DEFAULT 1,
                    UNIQUE(corridor, segment_id, action_type, hour_bucket)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS lighting_cells (
                    grid_lat REAL NOT NULL,
                    grid_lon REAL NOT NULL,
                    lux_sum REAL NOT NULL DEFAULT 0.0,
                    sample_count INTEGER NOT NULL DEFAULT 0,
                    unlit_count INTEGER NOT NULL DEFAULT 0,
                    last_ts REAL NOT NULL,
                    PRIMARY KEY(grid_lat, grid_lon)
                )
                """
            )

    def _seed_if_empty(self, seed_path: Path) -> None:
        with self._connect() as conn:
            cnt = conn.execute("SELECT COUNT(*) FROM hazard_pins").fetchone()[0]
            if cnt > 0:
                return
            now = _now_ts()
            seeds = json.loads(seed_path.read_text(encoding="utf-8"))
            for item in seeds:
                conn.execute(
                    """
                    INSERT INTO hazard_pins
                    (id, corridor, segment_id, street_name, lat, lon, type, note, source,
                     created_ts, last_confirmed_ts, confirmations, clear_votes)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        item["id"],
                        item["corridor"],
                        item["segment_id"],
                        item.get("street_name", ""),
                        float(item["lat"]),
                        float(item["lon"]),
                        item["type"],
                        item.get("note", ""),
                        item.get("source", "seeded"),
                        now,
                        now,
                        int(item.get("confirmations", 2)),
                        int(item.get("clear_votes", 0)),
                    ),
                )

    def list_active_hazards(
        self, corridor: str | None = None, min_confidence: float = 0.15
    ) -> list[dict[str, Any]]:
        now = _now_ts()
        with self._connect() as conn:
            if corridor:
                rows = conn.execute(
                    "SELECT * FROM hazard_pins WHERE corridor = ? ORDER BY last_confirmed_ts DESC",
                    (corridor,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM hazard_pins ORDER BY last_confirmed_ts DESC"
                ).fetchall()

        active: list[dict[str, Any]] = []
        for r in rows:
            conf = compute_hazard_confidence(
                r["type"],
                r["created_ts"],
                r["last_confirmed_ts"],
                r["confirmations"],
                r["clear_votes"],
                now_ts=now,
            )
            if conf < min_confidence:
                continue
            active.append(
                {
                    "id": r["id"],
                    "corridor": r["corridor"],
                    "segment_id": r["segment_id"],
                    "street_name": r["street_name"],
                    "lat": r["lat"],
                    "lon": r["lon"],
                    "type": r["type"],
                    "note": r["note"],
                    "source": r["source"],
                    "confirmations": r["confirmations"],
                    "clear_votes": r["clear_votes"],
                    "confidence": conf,
                    "created_at": datetime.fromtimestamp(r["created_ts"], tz=timezone.utc).isoformat(),
                }
            )
        return active

    def edge_penalties(self, corridor: str) -> dict[str, float]:
        """Aggregate active hazard confidence per segment_id for routing."""
        penalties: dict[str, float] = {}
        for h in self.list_active_hazards(corridor=corridor):
            sid = h["segment_id"]
            penalties[sid] = min(1.0, penalties.get(sid, 0.0) + h["confidence"])
        return penalties

    def create_hazard(
        self,
        graph: WalkGraph,
        lat: float,
        lon: float,
        hazard_type: HazardType,
        note: str = "",
        source: str = "user_1tap",
        reporter_lat: float | None = None,
        reporter_lon: float | None = None,
    ) -> dict[str, Any]:
        """Create a 100m-proximity-validated, segment-snapped hazard pin."""
        if reporter_lat is not None and reporter_lon is not None:
            dist = haversine_m(lat, lon, reporter_lat, reporter_lon)
            if dist > PROXIMITY_LIMIT_M:
                raise ValueError(
                    f"Proximity check failed: reporter is {dist:.1f}m away (limit {PROXIMITY_LIMIT_M:.0f}m)."
                )

        edge, snap_dist_m = graph.nearest_edge(lat, lon)
        mid = edge["coords"][len(edge["coords"]) // 2]
        now = _now_ts()
        hid = f"pin_{uuid.uuid4().hex[:10]}"

        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO hazard_pins
                (id, corridor, segment_id, street_name, lat, lon, type, note, source,
                 created_ts, last_confirmed_ts, confirmations, clear_votes)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)
                """,
                (
                    hid,
                    graph.name,
                    edge["id"],
                    edge["name"],
                    mid[0],
                    mid[1],
                    hazard_type,
                    note.strip()[:240],
                    source,
                    now,
                    now,
                ),
            )

        return {
            "id": hid,
            "corridor": graph.name,
            "segment_id": edge["id"],
            "street_name": edge["name"],
            "snapped_distance_m": round(snap_dist_m, 1),
            "lat": mid[0],
            "lon": mid[1],
            "type": hazard_type,
            "confidence": compute_hazard_confidence(hazard_type, now, now, 1, 0, now_ts=now),
        }

    def vote_hazard(self, hazard_id: str, action: Literal["confirm", "clear"]) -> dict[str, Any]:
        """Record 'Still there?' or 'Cleared' vote on a dynamic hazard."""
        now = _now_ts()
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM hazard_pins WHERE id = ?", (hazard_id,)).fetchone()
            if not row:
                raise KeyError(f"Hazard {hazard_id} not found")
            if action == "confirm":
                confirmations = row["confirmations"] + 1
                clear_votes = row["clear_votes"]
                last_conf = now
            else:
                confirmations = row["confirmations"]
                clear_votes = row["clear_votes"] + 1
                last_conf = row["last_confirmed_ts"]
            conn.execute(
                """
                UPDATE hazard_pins
                SET confirmations = ?, clear_votes = ?, last_confirmed_ts = ?
                WHERE id = ?
                """,
                (confirmations, clear_votes, last_conf, hazard_id),
            )
        conf = compute_hazard_confidence(
            row["type"],
            row["created_ts"],
            last_conf,
            confirmations,
            clear_votes,
            now_ts=now,
        )
        return {
            "id": hazard_id,
            "action": action,
            "confirmations": confirmations,
            "clear_votes": clear_votes,
            "confidence": conf,
            "active": conf >= 0.15,
        }

    def log_audit_event(
        self,
        graph: WalkGraph,
        segment_id: str,
        action_type: AuditActionType,
        hour_bucket: int | None = None,
    ) -> None:
        """Upsert an anonymized municipal audit counter (no PII or user IDs)."""
        edge = graph.edge_by_id.get(segment_id)
        if edge is None:
            raise KeyError(f"Unknown segment_id: {segment_id}")
        mid = edge["coords"][len(edge["coords"]) // 2]
        hr = (
            hour_bucket
            if hour_bucket is not None
            else datetime.now(timezone.utc).hour
        )
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO audit_events
                (corridor, segment_id, street_name, lat, lon, action_type, hour_bucket, count)
                VALUES (?, ?, ?, ?, ?, ?, ?, 1)
                ON CONFLICT(corridor, segment_id, action_type, hour_bucket)
                DO UPDATE SET count = count + 1
                """,
                (graph.name, edge["id"], edge["name"], mid[0], mid[1], action_type, hr),
            )

    def export_irc103_audit(
        self, graph: WalkGraph, fmt: Literal["geojson", "csv"] = "geojson"
    ) -> dict[str, Any] | str:
        """Generate IRC:103-aligned BMC / Traffic Police Blackspot Audit Report."""
        hazards = self.list_active_hazards(corridor=graph.name)
        with self._connect() as conn:
            event_rows = conn.execute(
                """
                SELECT segment_id, street_name, lat, lon, action_type, SUM(count) as total_count
                FROM audit_events
                WHERE corridor = ?
                GROUP BY segment_id, action_type
                ORDER BY total_count DESC
                """,
                (graph.name,),
            ).fetchall()

        records: list[dict[str, Any]] = []
        # Include static infrastructure gaps from OSM + live dynamic pins & counters
        for h in hazards:
            if h["type"] == "missing_footpath":
                irc_action = "ENGINEERING: Build Pedestrian Footpath (IRC:103)"
                bucket = "MISSING_FOOTPATH"
            elif h["type"] in ("blocked_footpath", "open_drain", "pothole"):
                irc_action = "ENFORCEMENT/MAINT: Clear Encroachment / Repair Drain-Surface"
                bucket = "OBSTRUCTED_FOOTPATH"
            else:
                irc_action = "LIGHTING: Install/Repair Street Illumination (IRC:103)"
                bucket = "LOW_VISIBILITY"
            records.append(
                {
                    "corridor": graph.name,
                    "segment_id": h["segment_id"],
                    "street_name": h["street_name"],
                    "lat": h["lat"],
                    "lon": h["lon"],
                    "category": bucket,
                    "hazard_type": h["type"],
                    "signal_count": h["confirmations"],
                    "confidence": h["confidence"],
                    "recommended_irc103_action": irc_action,
                }
            )

        for er in event_rows:
            action_map = {
                "MISSING_FOOTPATH": "ENGINEERING: Build Pedestrian Footpath (IRC:103)",
                "OBSTRUCTED_FOOTPATH": "ENFORCEMENT/MAINT: Clear Encroachment / Repair Surface",
                "HIGH_DISTRACTION_CROSSING": "CROSSING: Add Refuge Island / Signal / Zebra Markings (IRC:103)",
            }
            records.append(
                {
                    "corridor": graph.name,
                    "segment_id": er["segment_id"],
                    "street_name": er["street_name"],
                    "lat": er["lat"],
                    "lon": er["lon"],
                    "category": er["action_type"],
                    "hazard_type": "anonymized_telemetry",
                    "signal_count": er["total_count"],
                    "confidence": 1.0,
                    "recommended_irc103_action": action_map.get(er["action_type"], er["action_type"]),
                }
            )

        if fmt == "csv":
            buf = io.StringIO()
            fieldnames = [
                "corridor",
                "segment_id",
                "street_name",
                "lat",
                "lon",
                "category",
                "hazard_type",
                "signal_count",
                "confidence",
                "recommended_irc103_action",
            ]
            writer = csv.DictWriter(buf, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(records)
            return buf.getvalue()

        return {
            "type": "FeatureCollection",
            "metadata": {
                "standard": "IRC:103 Pedestrian Facilities Blackspot Audit",
                "corridor": graph.name,
                "display_name": graph.meta.get("display_name", graph.name),
                "total_findings": len(records),
                "privacy": "Zero PII — segment-level anonymized telemetry & proximity pins only",
            },
            "features": [
                {
                    "type": "Feature",
                    "geometry": {"type": "Point", "coordinates": [rec["lon"], rec["lat"]]},
                    "properties": rec,
                }
                for rec in records
            ],
        }

    def record_lighting_sample(self, lat: float, lon: float, lux: float) -> dict[str, Any]:
        """Store anonymous rounded (~55m cell) ambient light reading to fill OSM lit=* gaps."""
        grid_lat = round(round(lat / 0.0005) * 0.0005, 4)
        grid_lon = round(round(lon / 0.0005) * 0.0005, 4)
        lux_clamped = max(0.0, min(100000.0, float(lux)))
        is_unlit = 1 if lux_clamped < 5.0 else 0
        now = _now_ts()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO lighting_cells (grid_lat, grid_lon, lux_sum, sample_count, unlit_count, last_ts)
                VALUES (?, ?, ?, 1, ?, ?)
                ON CONFLICT(grid_lat, grid_lon) DO UPDATE SET
                    lux_sum = lux_sum + excluded.lux_sum,
                    sample_count = sample_count + 1,
                    unlit_count = unlit_count + excluded.unlit_count,
                    last_ts = excluded.last_ts
                """,
                (grid_lat, grid_lon, lux_clamped, is_unlit, now),
            )
            row = conn.execute(
                "SELECT grid_lat, grid_lon, lux_sum, sample_count, unlit_count FROM lighting_cells WHERE grid_lat=? AND grid_lon=?",
                (grid_lat, grid_lon),
            ).fetchone()
        avg_lux = round(row["lux_sum"] / max(1, row["sample_count"]), 1)
        bucket = "unlit" if avg_lux < 5.0 else ("dim" if avg_lux < 20.0 else "lit")
        return {
            "grid_lat": row["grid_lat"],
            "grid_lon": row["grid_lon"],
            "avg_lux": avg_lux,
            "sample_count": row["sample_count"],
            "unlit_ratio": round(row["unlit_count"] / max(1, row["sample_count"]), 2),
            "bucket": bucket,
        }

    def get_lighting_summary(self) -> list[dict[str, Any]]:
        """Return all anonymous aggregated street-lighting grid cells."""
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT grid_lat, grid_lon, lux_sum, sample_count, unlit_count FROM lighting_cells ORDER BY sample_count DESC LIMIT 500"
            ).fetchall()
        out = []
        for r in rows:
            avg_lux = round(r["lux_sum"] / max(1, r["sample_count"]), 1)
            bucket = "unlit" if avg_lux < 5.0 else ("dim" if avg_lux < 20.0 else "lit")
            out.append({
                "grid_lat": r["grid_lat"],
                "grid_lon": r["grid_lon"],
                "avg_lux": avg_lux,
                "sample_count": r["sample_count"],
                "unlit_ratio": round(r["unlit_count"] / max(1, r["sample_count"]), 2),
                "bucket": bucket,
            })
        return out

    def get_lighting_overrides(self, min_samples: int = 2) -> dict[tuple[float, float], str]:
        """Return verified (~55m cell) lighting buckets for router night-risk overrides."""
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT grid_lat, grid_lon, lux_sum, sample_count FROM lighting_cells WHERE sample_count >= ?",
                (min_samples,),
            ).fetchall()
        overrides: dict[tuple[float, float], str] = {}
        for r in rows:
            avg_lux = r["lux_sum"] / max(1, r["sample_count"])
            bucket = "unlit" if avg_lux < 5.0 else ("dim" if avg_lux < 20.0 else "lit")
            overrides[(float(r["grid_lat"]), float(r["grid_lon"]))] = bucket
        return overrides
