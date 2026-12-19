"""Reproducible Phase 1 routing, OSM sparsity, and safety-exposure benchmark."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from walkwise.community.store import HazardAuditStore
from walkwise.routing.router import WalkGraph


def _pick_od_pairs(graph: WalkGraph, count: int = 4) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    """Generate deterministic well-separated OD pairs inside a corridor bounding box."""
    s, w, n, e = graph.meta["bbox"]
    lat_span = n - s
    lon_span = e - w
    presets = [
        ((s + 0.15 * lat_span, w + 0.15 * lon_span), (s + 0.85 * lat_span, w + 0.85 * lon_span)),
        ((s + 0.85 * lat_span, w + 0.18 * lon_span), (s + 0.18 * lat_span, w + 0.82 * lon_span)),
        ((s + 0.25 * lat_span, w + 0.50 * lon_span), (s + 0.80 * lat_span, w + 0.55 * lon_span)),
        ((s + 0.50 * lat_span, w + 0.15 * lon_span), (s + 0.52 * lat_span, w + 0.88 * lon_span)),
    ]
    return presets[:count]


def _run_mode(corridors_dir: Path, store: HazardAuditStore, night_mode: bool) -> list[dict[str, object]]:
    rows = []
    for c_path in sorted(corridors_dir.glob("*.json")):
        g = WalkGraph.from_file(c_path)
        st = g.meta["stats"]
        penalties = store.edge_penalties(g.name)
        ods = _pick_od_pairs(g, count=2 if "rural" in g.name else 4)

        latencies, dist_overhead, art_deltas, cross_deltas, risk_deltas, unlit_deltas, conf_vals = (
            [], [], [], [], [], [], []
        )

        for (olat, olon), (dlat, dlon) in ods:
            res = g.compare_routes(
                olat, olon, dlat, dlon,
                night_mode=night_mode,
                late_night=night_mode,
                hazard_penalties=penalties,
            )
            f = res["routes"]["fastest"]
            sf = res["routes"]["safest"]
            if f["distance_m"] < 150:
                continue
            latencies.append(sf["compute_ms"])
            dist_overhead.append(100.0 * (sf["distance_m"] - f["distance_m"]) / max(1.0, f["distance_m"]))
            if f["arterial_exposure_m"] > 50:
                art_deltas.append(
                    100.0 * (f["arterial_exposure_m"] - sf["arterial_exposure_m"]) / f["arterial_exposure_m"]
                )
            if f["uncontrolled_crossings"] > 0:
                cross_deltas.append(
                    100.0 * (f["uncontrolled_crossings"] - sf["uncontrolled_crossings"]) / f["uncontrolled_crossings"]
                )
            if f["risk_score"] > 0:
                risk_deltas.append(100.0 * (f["risk_score"] - sf["risk_score"]) / f["risk_score"])
            if f["unlit_or_untagged_m"] > 50:
                unlit_deltas.append(
                    100.0 * (f["unlit_or_untagged_m"] - sf["unlit_or_untagged_m"]) / f["unlit_or_untagged_m"]
                )
            conf_vals.append(sf["confidence_pct"])

        row = {
            "mode": "night" if night_mode else "day",
            "corridor": g.name,
            "size_kb": round(c_path.stat().st_size / 1024, 1),
            "edges": st["edges"],
            "sidewalk_pct": st["sidewalk_tag_pct"],
            "lit_pct": st["lit_tag_pct"],
            "od_pairs": len(latencies),
            "avg_ms": round(sum(latencies) / max(1, len(latencies)), 2),
            "avg_dist_overhead_pct": round(sum(dist_overhead) / max(1, len(dist_overhead)), 1),
            "avg_arterial_cut_pct": round(sum(art_deltas) / len(art_deltas), 1) if art_deltas else 0.0,
            "avg_crossing_cut_pct": round(sum(cross_deltas) / len(cross_deltas), 1) if cross_deltas else 0.0,
            "avg_unlit_cut_pct": round(sum(unlit_deltas) / len(unlit_deltas), 1) if unlit_deltas else 0.0,
            "avg_risk_cut_pct": round(sum(risk_deltas) / len(risk_deltas), 1) if risk_deltas else 0.0,
            "avg_route_conf_pct": round(sum(conf_vals) / max(1, len(conf_vals)), 1),
        }
        rows.append(row)
        print(
            f"[{row['mode'].upper()} | {row['corridor']}] {row['size_kb']}KB | "
            f"avg={row['avg_ms']}ms | dist=+{row['avg_dist_overhead_pct']}% | "
            f"arterial_cut={row['avg_arterial_cut_pct']}% | crossing_cut={row['avg_crossing_cut_pct']}% | "
            f"unlit_cut={row['avg_unlit_cut_pct']}% | risk_cut={row['avg_risk_cut_pct']}% | conf={row['avg_route_conf_pct']}%"
        )
    return rows


def main() -> None:
    corridors_dir = ROOT / "data" / "corridors"
    seed_path = ROOT / "data" / "hazards" / "seeded_mumbai.json"
    tmp_db = ROOT / ".gemini" / "tmp" / "eval_bench.sqlite3"
    if tmp_db.exists():
        tmp_db.unlink()
    store = HazardAuditStore(tmp_db, seed_path=seed_path)

    print("=== WALKWISE PHASE 1 BENCHMARK (MUMBAI + RURAL OSM) ===")
    day_rows = _run_mode(corridors_dir, store, night_mode=False)
    print()
    night_rows = _run_mode(corridors_dir, store, night_mode=True)

    out_json = ROOT / ".gemini" / "tmp" / "phase1_benchmark_results.json"
    out_json.write_text(json.dumps({"day": day_rows, "night": night_rows}, indent=2), encoding="utf-8")
    print(f"\nSaved results to {out_json}")


if __name__ == "__main__":
    main()
