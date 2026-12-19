"""Compile raw OpenStreetMap Overpass JSON into compact WalkWise pedestrian safety graphs."""

from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict, deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from walkwise.geo import haversine_m, polyline_length_m

EXCLUDED_HIGHWAYS = {
    "motorway",
    "motorway_link",
    "proposed",
    "construction",
    "abandoned",
    "raceway",
    "busway",
    "bridleway",
}

EXPOSURE_PRIOR: dict[str, float] = {
    "footway": 0.08,
    "pedestrian": 0.06,
    "steps": 0.12,
    "path": 0.16,
    "living_street": 0.15,
    "cycleway": 0.18,
    "residential": 0.28,
    "service": 0.30,
    "unclassified": 0.36,
    "track": 0.32,
    "road": 0.45,
    "tertiary": 0.56,
    "tertiary_link": 0.56,
    "secondary": 0.72,
    "secondary_link": 0.72,
    "primary": 0.88,
    "primary_link": 0.85,
    "trunk": 1.00,
    "trunk_link": 0.92,
}

ARTERIAL_HIGHWAYS = {
    "secondary",
    "secondary_link",
    "primary",
    "primary_link",
    "trunk",
    "trunk_link",
}

ANCHOR_24X7_AMENITIES = {
    "hospital",
    "clinic",
    "doctors",
    "pharmacy",
    "police",
    "fire_station",
    "fuel",
    "bus_station",
}

CORRIDOR_TITLES: dict[str, str] = {
    "bandra_hillrd": "Bandra Station – Hill Road – Pali Hill",
    "dadar_parel": "Dadar TT – Parel – Lalbaug",
    "andheri_weh": "Andheri SV Road – WEH Corridor",
    "rural_panvel_nh48": "Panvel NH-48 Peri-Urban / Rural Stress Corridor",
}


def _grid_key(lat: float, lon: float) -> tuple[int, int]:
    return (int(lat * 1000), int(lon * 1000))


def _count_nearby_pois(
    lat: float,
    lon: float,
    poi_grid: dict[tuple[int, int], list[tuple[float, float, bool]]],
    radius_m: float = 45.0,
) -> tuple[int, int]:
    gx, gy = _grid_key(lat, lon)
    day_count = 0
    anchor_count = 0
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for plat, plon, is_24x7 in poi_grid.get((gx + dx, gy + dy), ()):
                if haversine_m(lat, lon, plat, plon) <= radius_m:
                    day_count += 1
                    if is_24x7:
                        anchor_count += 1
    return day_count, anchor_count


def _largest_connected_component(
    adj: dict[int, set[int]],
) -> set[int]:
    visited: set[int] = set()
    best: set[int] = set()
    for start in adj:
        if start in visited:
            continue
        comp: set[int] = set()
        queue = deque([start])
        visited.add(start)
        while queue:
            cur = queue.popleft()
            comp.add(cur)
            for nxt in adj[cur]:
                if nxt not in visited:
                    visited.add(nxt)
                    queue.append(nxt)
        if len(comp) > len(best):
            best = comp
    return best


def compile_corridor(raw_path: Path, out_path: Path, name: str | None = None) -> dict[str, Any]:
    """Compile a raw Overpass JSON extract into a compact WalkWise corridor pack."""
    corridor_name = name or raw_path.stem.removeprefix("osm_")
    raw = json.loads(raw_path.read_text(encoding="utf-8"))
    elements = raw.get("elements", [])

    raw_nodes: dict[int, dict[str, Any]] = {}
    raw_ways: list[dict[str, Any]] = []
    poi_grid: dict[tuple[int, int], list[tuple[float, float, bool]]] = defaultdict(list)

    for el in elements:
        if el.get("type") == "node":
            raw_nodes[el["id"]] = el
            tags = el.get("tags") or {}
            amenity = tags.get("amenity", "")
            if (
                "shop" in tags
                or "amenity" in tags
                or tags.get("highway") == "bus_stop"
                or tags.get("railway") in ("station", "halt")
            ):
                is_24x7 = (
                    amenity in ANCHOR_24X7_AMENITIES
                    or tags.get("opening_hours") == "24/7"
                    or tags.get("railway") in ("station", "halt")
                )
                poi_grid[_grid_key(el["lat"], el["lon"])].append((el["lat"], el["lon"], is_24x7))
        elif el.get("type") == "way":
            tags = el.get("tags") or {}
            hw = tags.get("highway")
            if not hw or hw in EXCLUDED_HIGHWAYS:
                continue
            if tags.get("foot") == "no" or tags.get("access") == "private":
                continue
            if len(el.get("nodes", [])) >= 2:
                raw_ways.append(el)

    # Count node occurrences across walkable ways to split segments at every intersection
    node_way_degree: Counter[int] = Counter()
    for way in raw_ways:
        for nid in set(way["nodes"]):
            node_way_degree[nid] += 1

    # Track which nodes touch arterial roads to score crossing complexity accurately
    node_arterial_touch: set[int] = set()
    for way in raw_ways:
        if way["tags"].get("highway") in ARTERIAL_HIGHWAYS:
            for nid in way["nodes"]:
                node_arterial_touch.add(nid)

    candidate_edges: list[dict[str, Any]] = []
    adj: dict[int, set[int]] = defaultdict(set)

    sidewalk_tagged_ways = 0
    lit_tagged_ways = 0
    footway_ways = 0
    lats: list[float] = []
    lons: list[float] = []

    for way in raw_ways:
        tags = way["tags"]
        hw = tags["highway"]
        way_nodes = [nid for nid in way["nodes"] if nid in raw_nodes]
        if len(way_nodes) < 2:
            continue

        is_footway_geom = hw in ("footway", "pedestrian", "steps", "path", "living_street")
        sw_val = tags.get("sidewalk", "")
        has_sidewalk_tag = bool(sw_val)
        has_dedicated_sidewalk = is_footway_geom or sw_val in (
            "yes",
            "both",
            "left",
            "right",
            "separate",
        )
        lit_val = tags.get("lit", "")
        has_lit_tag = bool(lit_val)

        if is_footway_geom:
            footway_ways += 1
        if has_sidewalk_tag:
            sidewalk_tagged_ways += 1
        if has_lit_tag:
            lit_tagged_ways += 1

        # Split way into segments at intersections, crossings, signals, and endpoints
        split_indices = [0]
        for idx in range(1, len(way_nodes) - 1):
            nid = way_nodes[idx]
            ntags = raw_nodes[nid].get("tags") or {}
            if (
                node_way_degree[nid] > 1
                or ntags.get("highway") in ("crossing", "traffic_signals")
            ):
                split_indices.append(idx)
        split_indices.append(len(way_nodes) - 1)

        base_exp = EXPOSURE_PRIOR.get(hw, 0.45)
        if not is_footway_geom and has_dedicated_sidewalk:
            base_exp = max(0.15, base_exp - 0.22)

        for seg_idx in range(len(split_indices) - 1):
            i0 = split_indices[seg_idx]
            i1 = split_indices[seg_idx + 1]
            seg_nids = way_nodes[i0 : i1 + 1]
            u, v = seg_nids[0], seg_nids[-1]
            if u == v:
                continue

            coords = [
                [round(raw_nodes[nid]["lat"], 6), round(raw_nodes[nid]["lon"], 6)]
                for nid in seg_nids
            ]
            length_m = round(polyline_length_m(coords), 1)
            if length_m < 1.0:
                continue

            mid = coords[len(coords) // 2]
            poi_day, poi_24x7 = _count_nearby_pois(mid[0], mid[1], poi_grid)

            # Crossing risk at segment endpoints
            u_tags = raw_nodes[u].get("tags") or {}
            v_tags = raw_nodes[v].get("tags") or {}
            has_signal = (
                u_tags.get("highway") == "traffic_signals"
                or v_tags.get("highway") == "traffic_signals"
            )
            has_crossing = (
                u_tags.get("highway") == "crossing"
                or v_tags.get("highway") == "crossing"
            )
            touches_arterial = (u in node_arterial_touch) or (v in node_arterial_touch)

            if has_signal:
                crossing_risk = 0.15
            elif has_crossing:
                crossing_risk = 0.45
            elif touches_arterial and hw not in ARTERIAL_HIGHWAYS:
                crossing_risk = 0.80
            elif hw in ARTERIAL_HIGHWAYS:
                crossing_risk = 0.65
            else:
                crossing_risk = 0.10

            # Night risk & active frontage
            if lit_val == "yes":
                night_risk = 0.12
            elif lit_val == "no":
                night_risk = 0.95
            else:
                # Road hierarchy fallback moderated by nearby frontage POIs
                prior_dark = 0.48 if hw in ARTERIAL_HIGHWAYS else 0.72
                poi_bonus = min(0.38, 0.08 * poi_day)
                night_risk = max(0.18, prior_dark - poi_bonus)

            # Explicit data confidence (0.0 .. 1.0)
            conf = (0.5 if (is_footway_geom or has_sidewalk_tag) else 0.0) + (
                0.5 if has_lit_tag else 0.0
            )

            edge_id = f"{way['id']}_{seg_idx}"
            candidate_edges.append(
                {
                    "id": edge_id,
                    "u": u,
                    "v": v,
                    "name": tags.get("name") or hw.replace("_", " ").title(),
                    "highway": hw,
                    "length_m": length_m,
                    "E": round(base_exp, 3),
                    "C": round(crossing_risk, 3),
                    "N": round(night_risk, 3),
                    "conf": round(conf, 2),
                    "poi_day": poi_day,
                    "poi_24x7": poi_24x7,
                    "flags": {
                        "footway": is_footway_geom,
                        "sidewalk_tagged": has_sidewalk_tag,
                        "has_sidewalk": has_dedicated_sidewalk,
                        "lit_tagged": has_lit_tag,
                        "lit_yes": lit_val == "yes",
                        "arterial": hw in ARTERIAL_HIGHWAYS,
                    },
                    "coords": coords,
                }
            )
            adj[u].add(v)
            adj[v].add(u)

    lcc_nodes = _largest_connected_component(adj)
    edges = [e for e in candidate_edges if e["u"] in lcc_nodes and e["v"] in lcc_nodes]

    nodes_out: dict[str, dict[str, Any]] = {}
    crossing_count = 0
    signal_count = 0
    for nid in lcc_nodes:
        nd = raw_nodes[nid]
        ntags = nd.get("tags") or {}
        is_cr = ntags.get("highway") == "crossing"
        is_sg = ntags.get("highway") == "traffic_signals"
        if is_cr:
            crossing_count += 1
        if is_sg:
            signal_count += 1
        lat = round(nd["lat"], 6)
        lon = round(nd["lon"], 6)
        lats.append(lat)
        lons.append(lon)
        nodes_out[str(nid)] = {
            "lat": lat,
            "lon": lon,
            "crossing": is_cr,
            "signal": is_sg,
        }

    total_ways = max(1, len(raw_ways))
    total_nodes_raw = max(1, len(adj))
    compiled: dict[str, Any] = {
        "meta": {
            "name": corridor_name,
            "display_name": CORRIDOR_TITLES.get(corridor_name, corridor_name),
            "bbox": [min(lats), min(lons), max(lats), max(lons)] if lats else [0, 0, 0, 0],
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "stats": {
                "ways": len(raw_ways),
                "nodes": len(nodes_out),
                "edges": len(edges),
                "lcc_ratio": round(len(lcc_nodes) / total_nodes_raw, 3),
                "footway_pct": round(100.0 * footway_ways / total_ways, 1),
                "sidewalk_tag_pct": round(100.0 * sidewalk_tagged_ways / total_ways, 1),
                "lit_tag_pct": round(100.0 * lit_tagged_ways / total_ways, 1),
                "crossings": crossing_count,
                "signals": signal_count,
                "avg_edge_conf": round(
                    sum(e["conf"] for e in edges) / max(1, len(edges)), 3
                ),
            },
        },
        "nodes": nodes_out,
        "edges": edges,
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(compiled, separators=(",", ":")), encoding="utf-8")
    return compiled


def main() -> None:
    parser = argparse.ArgumentParser(description="Compile WalkWise OSM corridors.")
    parser.add_argument("--raw-dir", type=Path, default=Path(".gemini/tmp/datasets"))
    parser.add_argument("--out-dir", type=Path, default=Path("data/corridors"))
    args = parser.parse_args()

    for raw_file in sorted(args.raw_dir.glob("osm_*.json")):
        name = raw_file.stem.removeprefix("osm_")
        out_file = args.out_dir / f"{name}.json"
        compiled = compile_corridor(raw_file, out_file, name=name)
        st = compiled["meta"]["stats"]
        kb = out_file.stat().st_size / 1024
        print(
            f"{name}: {kb:.1f} KB | nodes={st['nodes']} (LCC {st['lcc_ratio']*100:.1f}%) | "
            f"edges={st['edges']} | footway={st['footway_pct']}% | "
            f"sidewalk={st['sidewalk_tag_pct']}% | lit={st['lit_tag_pct']}% | avg_conf={st['avg_edge_conf']}"
        )


if __name__ == "__main__":
    main()
