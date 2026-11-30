"""Civic restoration tests: reuse of the incident pipeline, specialty eligibility,
and the guarantee that civic work never outranks a life-safety emergency."""

from __future__ import annotations

import os
import sys

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import api
import database


@pytest.fixture
def client(tmp_path, monkeypatch):
    db_file = str(tmp_path / "test_civic.db")
    monkeypatch.setattr(database, "DATABASE_PATH", db_file)
    database.init_db(db_file)
    api._report_rate_buckets.clear()
    api._sos_rate_buckets.clear()
    with TestClient(api.app) as c:
        yield c


def _auth(client, email="authority@floodiq.demo", password="Authority@123"):
    token = client.post("/api/auth/login", json={"email": email, "password": password}).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def _create(client, **overrides):
    payload = {
        "zone_id": "kukatpally",
        "description": "Large tree fell across the road after the storm",
        "location_text": "Kukatpally main road",
        "reported_category": "Fallen Tree",
        "request_type": "civic",
        "people_affected": 0,
    }
    payload.update(overrides)
    return client.post("/api/incidents", json=payload)


def test_civic_request_uses_same_pipeline_and_is_capped(client):
    res = _create(client, reported_urgency="Critical", people_affected=50)
    assert res.status_code == 201
    inc = res.json()["incident"]
    assert inc["request_type"] == "civic"
    assert inc["ai_category"] == "Fallen Tree"
    assert inc["status"] == "Triaged"
    assert inc["tracking_code"]
    # Even with the most extreme citizen inputs, a fallen tree stays below High.
    assert inc["priority_score"] <= 49.0
    assert res.json()["priority_breakdown"]["priority_band"] != "Critical"


def test_emergency_always_outranks_civic(client):
    civic = _create(client).json()["incident"]
    emergency = client.post(
        "/api/incidents",
        json={
            "zone_id": "musi_riverfront",
            "description": "Family stranded on the roof, water rising, elderly person present",
            "location_text": "Chaderghat bridge",
            "reported_category": "Water Rescue",
            "request_type": "emergency",
            "people_affected": 3,
        },
    ).json()["incident"]

    assert emergency["priority_score"] > civic["priority_score"]
    assert emergency["priority_score"] >= 50
    assert civic["priority_score"] < 50

    headers = _auth(client)
    listed = client.get("/api/incidents?request_type=civic", headers=headers).json()
    assert [i["incident_id"] for i in listed] == [civic["incident_id"]]


def test_civic_recommendation_uses_only_eligible_specialty(client):
    inc = _create(client).json()["incident"]
    headers = _auth(client)
    rec = client.get(f"/api/incidents/{inc['incident_id']}/recommendations", headers=headers).json()
    assert rec["recommended_team"]["specialty"] == "Tree Clearing"
    assert all(a["team"]["specialty"] == "Tree Clearing" for a in rec["alternatives"])


def test_unavailable_eligible_crew_is_not_recommended(client):
    headers = _auth(client)
    inc = _create(client).json()["incident"]
    # Take the only tree crew out of service.
    conn = database._get_connection()
    try:
        conn.execute("UPDATE response_teams SET status = 'Unavailable' WHERE specialty = 'Tree Clearing'")
        conn.commit()
    finally:
        conn.close()

    rec = client.get(f"/api/incidents/{inc['incident_id']}/recommendations", headers=headers).json()
    assert rec["recommended_team"] is None
    assert rec["eligible_team_count"] == 0
    assert "Tree Clearing" in rec["match_reason"]


def test_dispatch_rejects_ineligible_team_for_civic(client):
    headers = _auth(client)
    inc = _create(client).json()["incident"]
    bad = client.post(
        f"/api/incidents/{inc['incident_id']}/approve-dispatch",
        json={"team_id": "wrt_01", "note": "wrong crew"},
        headers=headers,
    )
    assert bad.status_code == 409
    assert "not eligible" in bad.json()["detail"]

    good = client.post(
        f"/api/incidents/{inc['incident_id']}/approve-dispatch",
        json={"team_id": "mnt_tree_01"},
        headers=headers,
    )
    assert good.status_code == 200
    assert good.json()["incident"]["assigned_team_id"] == "mnt_tree_01"


def test_electrical_hazard_capped_below_critical_and_routed_to_electricians(client):
    res = _create(
        client,
        reported_category="Electrical Hazard",
        description="Live wire hanging over the footpath after a pole fell",
        reported_urgency="Critical",
        people_affected=100,
    )
    inc = res.json()["incident"]
    assert inc["ai_category"] == "Electrical Hazard"
    assert inc["priority_score"] <= 74
    assert inc["priority_score"] < 75
    headers = _auth(client)
    rec = client.get(f"/api/incidents/{inc['incident_id']}/recommendations", headers=headers).json()
    assert rec["recommended_team"]["specialty"] == "Electrical Maintenance"


def test_existing_emergency_reporting_unchanged_and_civic_validation(client):
    # Ordinary emergency path still accepts its own categories and stays uncapped.
    res = client.post(
        "/api/incidents",
        json={
            "zone_id": "begumpet",
            "description": "Person collapsed near the bus stop",
            "location_text": "Begumpet bus stop",
            "reported_category": "Medical Emergency",
            "people_affected": 1,
        },
    )
    assert res.status_code == 201
    inc = res.json()["incident"]
    assert inc["request_type"] == "emergency"
    assert inc["ai_category"] in {
        "Water Rescue", "Medical Emergency", "Road Blockage",
        "Infrastructure Damage", "Flooded Building", "Other",
    }
    assert inc["status"] == "Triaged"

    # A civic category submitted as an emergency is not silently accepted as civic.
    mismatch = client.post(
        "/api/incidents",
        json={
            "zone_id": "begumpet",
            "description": "Tree down",
            "reported_category": "Fallen Tree",
            "request_type": "emergency",
        },
    )
    assert mismatch.status_code == 201
    assert mismatch.json()["incident"]["ai_category"] != "Fallen Tree"


def test_schema_migration_adds_request_type_to_old_db(tmp_path):
    import sqlite3

    db_file = str(tmp_path / "old.db")
    conn = sqlite3.connect(db_file)
    conn.executescript(
        """
        CREATE TABLE zones (
            zone_id TEXT PRIMARY KEY, zone_name TEXT NOT NULL, latitude REAL NOT NULL,
            longitude REAL NOT NULL, drainage_score INTEGER NOT NULL, low_lying_score INTEGER NOT NULL,
            description TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE response_teams (
            team_id TEXT PRIMARY KEY, team_name TEXT NOT NULL, specialty TEXT NOT NULL,
            base_zone TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL,
            status TEXT NOT NULL DEFAULT 'Available', current_incident_id TEXT DEFAULT NULL
        );
        CREATE TABLE incidents (
            incident_id TEXT PRIMARY KEY, zone_id TEXT NOT NULL, description TEXT NOT NULL,
            location_text TEXT NOT NULL DEFAULT '', reported_category TEXT NOT NULL DEFAULT 'Other',
            reported_urgency TEXT DEFAULT NULL, people_affected INTEGER NOT NULL DEFAULT 0,
            ai_category TEXT DEFAULT NULL, ai_urgency TEXT DEFAULT NULL,
            vulnerable_flag INTEGER DEFAULT 0, vulnerable_group TEXT DEFAULT 'None reported',
            stranded INTEGER DEFAULT 0, unable_to_evacuate INTEGER DEFAULT 0,
            immediate_hazard INTEGER DEFAULT 0, ai_rationale TEXT DEFAULT '',
            triage_mode TEXT DEFAULT NULL, priority_score REAL DEFAULT 0,
            operator_priority REAL DEFAULT NULL, status TEXT NOT NULL DEFAULT 'New',
            assigned_team_id TEXT DEFAULT NULL, created_by_user_id TEXT DEFAULT NULL,
            reporter_type TEXT NOT NULL DEFAULT 'guest', tracking_code TEXT DEFAULT NULL,
            photo_data_url TEXT DEFAULT NULL, client_report_id TEXT DEFAULT NULL,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        """
    )
    conn.commit()
    conn.close()

    database.init_db(db_file)

    conn = sqlite3.connect(db_file)
    cols = {r[1] for r in conn.execute("PRAGMA table_info(incidents)").fetchall()}
    total = conn.execute("SELECT COUNT(*) FROM incidents").fetchone()[0]
    legacy = conn.execute(
        "SELECT COUNT(*) FROM incidents WHERE request_type = 'emergency'"
    ).fetchone()[0]
    conn.close()

    assert "request_type" in cols
    assert total > 0 and legacy == total
