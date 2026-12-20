"""Phase 1 unit and integration tests for WalkWise routing, community hazards, and IRC:103 audit."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from walkwise.community.store import compute_hazard_confidence
from walkwise.routing.router import WalkGraph


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_walkwise.sqlite3"
    monkeypatch.setenv("WALKWISE_DB_PATH", str(db_file))
    # Import inside fixture after env override or reinitialize STORE on app
    import walkwise.app as app_mod
    from walkwise.community.store import HazardAuditStore

    app_mod.STORE = HazardAuditStore(db_file, seed_path=app_mod.SEED_PATH)
    return TestClient(app_mod.app)


def test_corridors_loaded_and_rural_zero_confidence(client: TestClient) -> None:
    res = client.get("/api/corridors")
    assert res.status_code == 200
    names = {c["name"]: c for c in res.json()}
    assert {"bandra_hillrd", "dadar_parel", "andheri_weh", "rural_panvel_nh48"} <= set(names)
    assert names["rural_panvel_nh48"]["stats"]["avg_edge_conf"] == 0.0
    assert names["bandra_hillrd"]["stats"]["avg_edge_conf"] > names["andheri_weh"]["stats"]["avg_edge_conf"]


def test_route_comparison_and_anti_false_confidence(client: TestClient) -> None:
    # Bandra corridor OD pair (diagonal across bounding box)
    res = client.post(
        "/api/route",
        json={
            "corridor": "bandra_hillrd",
            "origin_lat": 19.052,
            "origin_lon": 72.825,
            "dest_lat": 19.066,
            "dest_lon": 72.842,
            "night_mode": True,
            "late_night": True,
        },
    )
    assert res.status_code == 200
    routes = res.json()["routes"]
    assert routes["safest"]["risk_score"] <= routes["fastest"]["risk_score"]
    assert routes["safest"]["compute_ms"] < 150.0
    assert len(routes["safest"]["coords"]) >= 2

    # Rural zero-tag corridor must NEVER claim a safe night route
    rural = client.post(
        "/api/route",
        json={
            "corridor": "rural_panvel_nh48",
            "origin_lat": 18.926,
            "origin_lon": 73.128,
            "dest_lat": 18.944,
            "dest_lon": 73.150,
            "night_mode": True,
            "late_night": True,
        },
    )
    assert rural.status_code == 200
    r_safe = rural.json()["routes"]["safest"]
    assert r_safe["confidence_pct"] == 0.0
    assert "Insufficient Night Data" in r_safe["night_advisory"]


def test_hazard_proximity_and_clear_decay(client: TestClient) -> None:
    # Reject >100m away
    bad = client.post(
        "/api/hazards",
        json={
            "corridor": "dadar_parel",
            "lat": 19.006395,
            "lon": 72.845519,
            "type": "open_drain",
            "reporter_lat": 19.020,
            "reporter_lon": 72.845519,
        },
    )
    assert bad.status_code == 422

    # Accept within 100m
    ok = client.post(
        "/api/hazards",
        json={
            "corridor": "dadar_parel",
            "lat": 19.006395,
            "lon": 72.845519,
            "type": "blocked_footpath",
            "note": "Cart blocking footpath",
            "reporter_lat": 19.00645,
            "reporter_lon": 72.84552,
        },
    )
    assert ok.status_code == 201
    hid = ok.json()["id"]

    # Repeated clear votes drop confidence below active threshold (0.15)
    for _ in range(3):
        v = client.post(f"/api/hazards/{hid}/vote", json={"action": "clear"})
        assert v.status_code == 200
    assert v.json()["active"] is False


def test_ttl_time_decay_math() -> None:
    now = 1_700_000_000.0
    fresh = compute_hazard_confidence("blocked_footpath", now, now, 1, 0, now_ts=now)
    after_48h = compute_hazard_confidence("blocked_footpath", now, now, 1, 0, now_ts=now + 48 * 3600)
    assert fresh == 0.45
    assert after_48h == pytest.approx(0.225, abs=0.002)


def test_irc103_audit_export_geojson_and_csv(client: TestClient) -> None:
    g_res = client.get("/api/audit/export?corridor=dadar_parel&format=geojson")
    assert g_res.status_code == 200
    payload = g_res.json()
    assert payload["type"] == "FeatureCollection"
    cats = {f["properties"]["category"] for f in payload["features"]}
    assert "MISSING_FOOTPATH" in cats
    assert "OBSTRUCTED_FOOTPATH" in cats

    c_res = client.get("/api/audit/export?corridor=dadar_parel&format=csv")
    assert c_res.status_code == 200
    assert "recommended_irc103_action" in c_res.text


def test_anonymous_lighting_samples_and_validation(client: TestClient) -> None:
    # Reject invalid negative lux
    bad = client.post("/api/lighting/report", json={"lat": 19.059, "lon": 72.835, "lux": -5})
    assert bad.status_code == 422

    # Two samples inside same ~55m rounded cell aggregate cleanly
    r1 = client.post("/api/lighting/report", json={"lat": 19.05911, "lon": 72.83512, "lux": 2.0})
    r2 = client.post("/api/lighting/report", json={"lat": 19.05914, "lon": 72.83518, "lux": 4.0})
    assert r1.status_code == 201 and r2.status_code == 201
    cell = r2.json()
    assert cell["sample_count"] == 2
    assert cell["avg_lux"] == 3.0
    assert cell["bucket"] == "unlit"
    assert cell["unlit_ratio"] == 1.0

    summary = client.get("/api/lighting/summary")
    assert summary.status_code == 200
    assert len(summary.json()["cells"]) == 1
    assert "zero PII" in summary.json()["privacy"]

    import walkwise.app as app_mod
    overrides = app_mod.STORE.get_lighting_overrides(min_samples=2)
    assert len(overrides) == 1
    assert next(iter(overrides.values())) == "unlit"
