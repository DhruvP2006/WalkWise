"""Weighted A* pedestrian safety and uncertainty router over compiled OSM corridor graphs."""

from __future__ import annotations

import heapq
import json
import math
import time
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from walkwise.geo import haversine_m

RouteProfile = Literal["fastest", "balanced", "safest"]

WALKING_SPEED_MPS = 1.25  # ~4.5 km/h urban Indian pedestrian pace

PROFILE_WEIGHTS: dict[RouteProfile, tuple[float, float, float, float]] = {
    # (w_exposure, w_crossing, w_night, w_hazard)
    "fastest": (0.0, 0.0, 0.0, 0.0),
    "balanced": (0.8, 1.0, 0.5, 1.8),
    "safest": (1.6, 2.0, 1.2, 3.0),
}


@dataclass(frozen=True)
class EdgeRef:
    """Directed traversal view of a compiled graph edge."""

    to_node: str
    edge: dict[str, Any]
    reverse: bool


class WalkGraph:
    """In-memory walkable graph loaded from a compiled corridor JSON pack."""

    def __init__(self, data: dict[str, Any]) -> None:
        self.meta: dict[str, Any] = data["meta"]
        self.name: str = self.meta["name"]
        self.nodes: dict[str, dict[str, Any]] = data["nodes"]
        self.edges: list[dict[str, Any]] = data["edges"]
        self.edge_by_id: dict[str, dict[str, Any]] = {e["id"]: e for e in self.edges}
        self.adj: dict[str, list[EdgeRef]] = defaultdict(list)
        for e in self.edges:
            u = str(e["u"])
            v = str(e["v"])
            self.adj[u].append(EdgeRef(to_node=v, edge=e, reverse=False))
            self.adj[v].append(EdgeRef(to_node=u, edge=e, reverse=True))

    @classmethod
    def from_file(cls, path: Path) -> WalkGraph:
        return cls(json.loads(path.read_text(encoding="utf-8")))

    def nearest_node(self, lat: float, lon: float) -> tuple[str, float]:
        """Return (node_id, distance_m) for the closest graph node."""
        best_id = ""
        best_dist = float("inf")
        for nid, nd in self.nodes.items():
            d = haversine_m(lat, lon, nd["lat"], nd["lon"])
            if d < best_dist:
                best_dist = d
                best_id = nid
        return best_id, best_dist

    def nearest_edge(self, lat: float, lon: float) -> tuple[dict[str, Any], float]:
        """Return (edge_dict, approx_distance_m) snapped by edge midpoint."""
        best_edge = self.edges[0]
        best_dist = float("inf")
        for e in self.edges:
            mid = e["coords"][len(e["coords"]) // 2]
            d = haversine_m(lat, lon, mid[0], mid[1])
            if d < best_dist:
                best_dist = d
                best_edge = e
        return best_edge, best_dist

    def _effective_night_risk(
        self,
        edge: dict[str, Any],
        night_mode: bool,
        late_night: bool,
        lighting_overrides: dict[tuple[float, float], str] | None = None,
    ) -> float:
        base_n = float(edge["N"])
        if not night_mode and not late_night:
            return base_n
        if lighting_overrides:
            coords = edge.get("coords") or []
            if coords:
                mid = coords[len(coords) // 2]
                cell = (round(round(mid[0] / 0.0005) * 0.0005, 4), round(round(mid[1] / 0.0005) * 0.0005, 4))
                bucket = lighting_overrides.get(cell)
                if bucket == "unlit":
                    return max(base_n, 0.85)
                if bucket == "dim":
                    return max(base_n, 0.55)
                if bucket == "lit":
                    return min(base_n, 0.25)
        if edge["flags"]["lit_yes"]:
            return base_n
        if late_night and not edge["flags"]["lit_tagged"]:
            prior_dark = 0.55 if edge["flags"]["arterial"] else 0.80
            anchor_bonus = min(0.35, 0.14 * int(edge.get("poi_24x7", 0)))
            return max(0.25, prior_dark - anchor_bonus)
        return base_n

    def route(
        self,
        origin_lat: float,
        origin_lon: float,
        dest_lat: float,
        dest_lon: float,
        profile: RouteProfile = "safest",
        night_mode: bool = False,
        late_night: bool = False,
        hazard_penalties: dict[str, float] | None = None,
        custom_weights: tuple[float, float, float, float] | None = None,
        lighting_overrides: dict[tuple[float, float], str] | None = None,
    ) -> dict[str, Any]:
        """Compute a single weighted A* path with full safety, confidence, and crossing metadata."""
        t0 = time.perf_counter()
        start_id, start_snap_m = self.nearest_node(origin_lat, origin_lon)
        goal_id, goal_snap_m = self.nearest_node(dest_lat, dest_lon)
        goal_nd = self.nodes[goal_id]

        w_e, w_c, w_n, w_h = custom_weights if custom_weights is not None else PROFILE_WEIGHTS[profile]
        if night_mode:
            if custom_weights is None:
                w_n = max(w_n, 2.0 if profile == "safest" else 1.2)
            elif w_n >= PROFILE_WEIGHTS["safest"][2]:
                w_n = max(w_n, 2.0)

        penalties = hazard_penalties or {}

        g_score: dict[str, float] = {start_id: 0.0}
        came_from: dict[str, tuple[str, EdgeRef]] = {}
        pq: list[tuple[float, str]] = [
            (
                haversine_m(
                    self.nodes[start_id]["lat"],
                    self.nodes[start_id]["lon"],
                    goal_nd["lat"],
                    goal_nd["lon"],
                ),
                start_id,
            )
        ]
        closed: set[str] = set()

        while pq:
            _, cur = heapq.heappop(pq)
            if cur == goal_id:
                break
            if cur in closed:
                continue
            closed.add(cur)

            for ref in self.adj[cur]:
                nxt = ref.to_node
                if nxt in closed:
                    continue
                edge = ref.edge
                n_risk = self._effective_night_risk(edge, night_mode, late_night, lighting_overrides)
                h_pen = min(1.0, penalties.get(edge["id"], 0.0))
                mult = 1.0 + (
                    w_e * edge["E"]
                    + w_c * edge["C"]
                    + w_n * n_risk
                    + w_h * h_pen
                )
                tentative_g = g_score[cur] + edge["length_m"] * mult
                if tentative_g < g_score.get(nxt, float("inf")):
                    g_score[nxt] = tentative_g
                    came_from[nxt] = (cur, ref)
                    nd_nxt = self.nodes[nxt]
                    h_est = haversine_m(
                        nd_nxt["lat"], nd_nxt["lon"], goal_nd["lat"], goal_nd["lon"]
                    )
                    heapq.heappush(pq, (tentative_g + h_est, nxt))

        if goal_id not in came_from and start_id != goal_id:
            raise ValueError(f"No walkable path found in {self.name} between {start_id} and {goal_id}")

        # Reconstruct path
        chain: list[EdgeRef] = []
        cur = goal_id
        while cur != start_id:
            prev, ref = came_from[cur]
            chain.append(ref)
            cur = prev
        chain.reverse()

        coords: list[list[float]] = []
        total_m = 0.0
        weighted_risk_sum = 0.0
        weighted_conf_sum = 0.0
        arterial_m = 0.0
        unlit_or_untagged_night_m = 0.0
        uncontrolled_crossings = 0
        hazard_hits = 0
        crossings_along_route: list[dict[str, Any]] = []
        seen_crossing_nodes: set[str] = set()
        street_names: list[str] = []

        for ref in chain:
            e = ref.edge
            seg_coords = list(reversed(e["coords"])) if ref.reverse else e["coords"]
            if not coords:
                coords.extend(seg_coords)
            else:
                coords.extend(seg_coords[1:])

            length = float(e["length_m"])
            total_m += length
            n_risk = self._effective_night_risk(e, night_mode, late_night, lighting_overrides)
            h_pen = min(1.0, penalties.get(e["id"], 0.0))

            seg_risk = 0.35 * e["E"] + 0.30 * e["C"] + 0.25 * n_risk + 0.10 * h_pen
            weighted_risk_sum += seg_risk * length
            weighted_conf_sum += float(e["conf"]) * length

            if e["flags"]["arterial"] and not e["flags"]["has_sidewalk"]:
                arterial_m += length
            if not e["flags"]["lit_yes"]:
                is_override_lit = False
                if lighting_overrides:
                    ec = e.get("coords") or []
                    if ec:
                        mid = ec[len(ec) // 2]
                        cell = (round(round(mid[0] / 0.0005) * 0.0005, 4), round(round(mid[1] / 0.0005) * 0.0005, 4))
                        is_override_lit = lighting_overrides.get(cell) == "lit"
                if not is_override_lit:
                    unlit_or_untagged_night_m += length
            if e["C"] >= 0.45:
                uncontrolled_crossings += 1
            if h_pen >= 0.3:
                hazard_hits += 1

            nm = e["name"]
            if nm and (not street_names or street_names[-1] != nm):
                street_names.append(nm)

            # Record crossing/junction nodes for Attention Guard geofencing
            to_nd = self.nodes[ref.to_node]
            if (to_nd["crossing"] or to_nd["signal"] or e["C"] >= 0.45) and ref.to_node not in seen_crossing_nodes:
                seen_crossing_nodes.add(ref.to_node)
                crossings_along_route.append(
                    {
                        "node_id": ref.to_node,
                        "lat": to_nd["lat"],
                        "lon": to_nd["lon"],
                        "signal": to_nd["signal"],
                        "marked_crossing": to_nd["crossing"],
                        "lit_yes": e["flags"]["lit_yes"],
                        "risk": round(e["C"], 2),
                    }
                )

        if not coords:
            nd = self.nodes[start_id]
            coords = [[nd["lat"], nd["lon"]]]

        denom = max(1.0, total_m)
        risk_score = round(min(100.0, 100.0 * (weighted_risk_sum / denom)), 1)
        confidence_pct = round(100.0 * (weighted_conf_sum / denom), 1)
        if confidence_pct >= 60.0:
            conf_label = "High"
        elif confidence_pct >= 25.0:
            conf_label = "Moderate"
        else:
            conf_label = "Low (Sparse OSM Data)"

        # Strict anti-false-confidence night framing
        if night_mode:
            avg_poi = sum(r.edge["poi_day"] for r in chain) / max(1, len(chain))
            if confidence_pct < 25.0 and avg_poi < 1.5:
                night_advisory = "Insufficient Night Data — Prefer Main Arterials"
            elif unlit_or_untagged_night_m / denom > 0.65 and avg_poi < 2.0:
                night_advisory = "Mixed Lighting / Moderate Frontage — Stay Alert"
            else:
                night_advisory = "Higher Active Frontage & Lighting Observed"
        else:
            night_advisory = None

        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return {
            "profile": profile,
            "corridor": self.name,
            "distance_m": round(total_m, 1),
            "eta_min": round(total_m / (WALKING_SPEED_MPS * 60.0), 1),
            "risk_score": risk_score,
            "arterial_exposure_m": round(arterial_m, 1),
            "uncontrolled_crossings": uncontrolled_crossings,
            "unlit_or_untagged_m": round(unlit_or_untagged_night_m, 1),
            "hazard_hits": hazard_hits,
            "confidence_pct": confidence_pct,
            "confidence_label": conf_label,
            "night_advisory": night_advisory,
            "snap_m": {"origin": round(start_snap_m, 1), "dest": round(goal_snap_m, 1)},
            "compute_ms": elapsed_ms,
            "key_streets": street_names[:6],
            "crossings": crossings_along_route,
            "coords": coords,
        }

    def compare_routes(
        self,
        origin_lat: float,
        origin_lon: float,
        dest_lat: float,
        dest_lon: float,
        night_mode: bool = False,
        late_night: bool = False,
        hazard_penalties: dict[str, float] | None = None,
        custom_weights: tuple[float, float, float, float] | None = None,
        lighting_overrides: dict[tuple[float, float], str] | None = None,
    ) -> dict[str, Any]:
        """Compute Fastest, Balanced, and Safest routes with honest tradeoff explanations."""
        results: dict[str, dict[str, Any]] = {}
        for prof in ("fastest", "balanced", "safest"):
            results[prof] = self.route(
                origin_lat,
                origin_lon,
                dest_lat,
                dest_lon,
                profile=prof,  # type: ignore[arg-type]
                night_mode=night_mode,
                late_night=late_night,
                hazard_penalties=hazard_penalties,
                custom_weights=custom_weights if prof == "safest" else None,
                lighting_overrides=lighting_overrides,
            )

        base = results["fastest"]
        for prof, r in results.items():
            d_min = round(r["eta_min"] - base["eta_min"], 1)
            d_dist = round(r["distance_m"] - base["distance_m"], 0)
            avoided_crossings = max(0, base["uncontrolled_crossings"] - r["uncontrolled_crossings"])
            avoided_arterial = round(max(0.0, base["arterial_exposure_m"] - r["arterial_exposure_m"]), 0)
            avoided_hazards = max(0, base["hazard_hits"] - r["hazard_hits"])
            untagged_pct = round(100.0 - r["confidence_pct"], 0)

            if prof == "fastest":
                r["tradeoff_summary"] = (
                    f"Shortest distance ({r['distance_m']:.0f}m); "
                    f"{r['uncontrolled_crossings']} high-conflict crossings, "
                    f"{r['arterial_exposure_m']:.0f}m unseparated arterial exposure."
                )
            else:
                parts = [f"+{d_min:.1f} min (+{d_dist:.0f}m)" if d_dist > 0 else "Same distance"]
                gains: list[str] = []
                if avoided_crossings > 0:
                    gains.append(f"avoids {avoided_crossings} high-risk crossing(s)")
                if avoided_arterial >= 20:
                    gains.append(f"cuts {avoided_arterial:.0f}m arterial exposure")
                if avoided_hazards > 0:
                    gains.append(f"bypasses {avoided_hazards} active hazard pin(s)")
                if gains:
                    parts.append(", ".join(gains))
                else:
                    parts.append(f"risk score {r['risk_score']}/100")
                parts.append(f"{untagged_pct:.0f}% untagged OSM data ({r['confidence_label']})")
                r["tradeoff_summary"] = "; ".join(parts) + "."

        return {
            "corridor": self.name,
            "display_name": self.meta.get("display_name", self.name),
            "night_mode": night_mode,
            "late_night": late_night,
            "routes": results,
        }
