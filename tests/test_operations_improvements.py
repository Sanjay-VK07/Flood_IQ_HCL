"""
Tests for the four operational improvements:
1. Persisted response-time metrics (operational vs demo separation, no timestamp fabrication, small-n handling)
2. Report credibility cues (neutral labels, low-forecast non-suppression, immediate life-safety escalation, RBAC)
3. Reported waterlogging hotspots (coordinate rounding, min-report suppression, no PII/incident IDs)
4. Responder safety check-in (manual check-in timeline logging, overdue alerts, late check-ins, officer clear)
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

import ai_engine
import api
import config
import database


@pytest.fixture()
def isolated_env(tmp_path, monkeypatch):
    db_file = str(tmp_path / "test_ops.db")
    monkeypatch.setattr(config, "DATABASE_PATH", db_file)
    monkeypatch.setattr(database, "DATABASE_PATH", db_file)
    monkeypatch.setattr(config, "OFFLINE_MODE", True)
    database.init_db(db_file)
    ai_engine.reset_ai_state()
    return db_file


def _auth_headers(client: TestClient, email: str, password: str) -> dict[str, str]:
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


# ---------------------------------------------------------------------------
# 1. Response-time metrics
# ---------------------------------------------------------------------------

def test_response_time_metrics_separation_and_small_n(isolated_env):
    db_path = isolated_env
    # Create 2 operational incidents (n < 3) and advance only 1 through Team Assigned
    inc1 = database.create_incident(
        {
            "zone_id": "kukatpally",
            "description": "Operational waterlogging near main road",
            "location_text": "KPHB Main Rd",
            "reported_category": "Drainage Overflow",
            "people_affected": 4,
            "reporter_type": "authenticated",
            "created_by_user_id": "usr_cit_01",
            "status": "Triaged",
        },
        db_path=db_path,
    )
    database.create_incident(
        {
            "zone_id": "begumpet",
            "description": "Second operational report without dispatch",
            "location_text": "LB Nagar",
            "reported_category": "Drainage Overflow",
            "people_affected": 2,
            "reporter_type": "guest",
            "status": "Triaged",
        },
        db_path=db_path,
    )
    database.update_incident_workflow(
        inc1,
        "Team Assigned",
        assigned_team_id="wrt_01",
        allow_auto_review=True,
        db_path=db_path,
    )

    metrics = database.compute_response_time_metrics(db_path=db_path)
    op = metrics["operational"]
    demo = metrics["demo"]

    # Operational and demo cohorts remain strictly separated
    assert op["total_incidents"] == 2
    assert demo["total_incidents"] >= 1
    assert "rehearsed demo runs" in demo["note"].lower()

    op_stages = {s["key"]: s for s in op["stages"]}
    # Only inc1 has Team Assigned -> sample_count == 1 (never backfilled for inc2)
    assert op_stages["received_to_approved"]["sample_count"] == 1
    assert op_stages["received_to_approved"]["status"] == "insufficient_sample"
    # Headline average/median withheld when n < 3
    assert op_stages["received_to_approved"]["mean_minutes"] is None
    assert op_stages["received_to_approved"]["median_minutes"] is None
    assert len(op_stages["received_to_approved"]["samples_minutes"]) == 1

    # No incident reached Resolved -> n == 0, not fabricated
    assert op_stages["received_to_resolved"]["sample_count"] == 0
    assert op_stages["received_to_resolved"]["status"] == "empty"


def test_response_time_metrics_summary_when_n_at_least_3(isolated_env):
    db_path = isolated_env
    for idx in range(3):
        inc_id = database.create_incident(
            {
                "zone_id": "kukatpally",
                "description": f"Operational incident {idx}",
                "location_text": f"Lane {idx}",
                "reported_category": "Drainage Overflow",
                "people_affected": 1,
                "reporter_type": "guest",
                "status": "Triaged",
            },
            db_path=db_path,
        )
        assert inc_id
    metrics = database.compute_response_time_metrics(db_path=db_path)
    op_stages = {s["key"]: s for s in metrics["operational"]["stages"]}
    triaged = op_stages["received_to_triaged"]
    assert triaged["sample_count"] == 3
    assert triaged["status"] == "ok"
    assert triaged["median_minutes"] is not None
    assert triaged["mean_minutes"] is not None


def test_response_time_metrics_rbac(isolated_env):
    client = TestClient(api.app)
    assert client.get("/api/metrics/response-times").status_code == 401
    cit_headers = _auth_headers(client, "citizen@floodiq.demo", "Citizen@123")
    assert client.get("/api/metrics/response-times", headers=cit_headers).status_code == 403
    auth_headers = _auth_headers(client, "authority@floodiq.demo", "Authority@123")
    r = client.get("/api/metrics/response-times", headers=auth_headers)
    assert r.status_code == 200
    body = r.json()
    assert "operational" in body and "demo" in body


# ---------------------------------------------------------------------------
# 2. Report credibility cues
# ---------------------------------------------------------------------------

def test_credibility_cues_never_suppress_low_forecast_and_escalate_life_safety():
    inc_danger = {
        "incident_id": "INC-LIFE1",
        "zone_id": "kukatpally",
        "description": "Burst pipe flooding ground floor, elderly resident stranded",
        "location_text": "Road No 4",
        "immediate_hazard": 1,
        "stranded": 1,
        "unable_to_evacuate": 0,
        "vulnerable_flag": 1,
        "ai_urgency": "Critical",
        "reported_urgency": "Critical",
        "status": "Triaged",
    }
    cues = ai_engine.compute_report_credibility_cues(
        inc_danger,
        [inc_danger],
        zone_risk={"zone_id": "kukatpally", "risk_level": "Low", "risk_score": 12.0},
    )
    assert cues["immediate_life_safety"] is True
    assert cues["priority_unaffected_by_forecast"] is True
    assert cues["forecast_agreement"] == "low_forecast_context"
    assert "escalation" in cues["review_label"].lower()
    assert "true" not in cues["review_label"].lower()
    assert "false" not in cues["review_label"].lower()
    assert "officers retain sole authority" in cues["authority_note"].lower()


def test_credibility_cues_only_exposed_to_authority(isolated_env):
    client = TestClient(api.app)
    cit_headers = _auth_headers(client, "citizen@floodiq.demo", "Citizen@123")
    auth_headers = _auth_headers(client, "authority@floodiq.demo", "Authority@123")

    create_r = client.post(
        "/api/incidents",
        headers=cit_headers,
        json={
            "zone_id": "kukatpally",
            "description": "Waterlogging on lane 2",
            "location_text": "KPHB Phase 2",
            "reported_category": "Drainage Overflow",
            "people_affected": 2,
        },
    )
    assert create_r.status_code == 201
    inc_id = create_r.json()["incident"]["incident_id"]

    # Citizen can view own incident, but must NOT receive cross-report credibility_cues
    cit_det = client.get(f"/api/incidents/{inc_id}", headers=cit_headers)
    assert cit_det.status_code == 200
    assert "credibility_cues" not in cit_det.json()

    # Authority receives credibility_cues
    auth_det = client.get(f"/api/incidents/{inc_id}", headers=auth_headers)
    assert auth_det.status_code == 200
    assert "credibility_cues" in auth_det.json()
    assert auth_det.json()["credibility_cues"]["priority_unaffected_by_forecast"] is True


# ---------------------------------------------------------------------------
# 3. Reported waterlogging hotspots
# ---------------------------------------------------------------------------

def test_hotspots_suppress_small_clusters_and_strip_pii(isolated_env):
    db_path = isolated_env
    # Cluster A: only 2 reports -> MUST be suppressed when min_reports=3
    for i in range(2):
        database.create_incident(
            {
                "zone_id": "begumpet",
                "description": f"Small cluster report {i}",
                "location_text": "Secret House #42",
                "reported_category": "Drainage Overflow",
                "people_affected": 1,
                "latitude": 17.34567,
                "longitude": 78.55123,
                "created_by_user_id": "usr_cit_01",
                "reporter_type": "authenticated",
            },
            db_path=db_path,
        )

    # Cluster B: 3 reports in same ~1.1km rounded grid -> SHOULD appear rounded, without PII
    for i in range(3):
        database.create_incident(
            {
                "zone_id": "kukatpally",
                "description": f"Repeated waterlogging {i}",
                "location_text": f"Private Apt {i}",
                "reported_category": "Drainage Overflow",
                "people_affected": 2,
                "latitude": 17.49123 + i * 0.0005,
                "longitude": 78.39123 + i * 0.0005,
                "created_by_user_id": "usr_cit_02",
                "reporter_type": "authenticated",
            },
            db_path=db_path,
        )

    client = TestClient(api.app)
    r = client.get("/api/hotspots?min_reports=3")
    assert r.status_code == 200
    hotspots = r.json()
    assert len(hotspots) == 1
    hs = hotspots[0]
    assert hs["zone_id"] == "kukatpally"
    assert hs["report_count"] == 3
    assert hs["approx_latitude"] == 17.49
    assert hs["approx_longitude"] == 78.39
    assert "unconfirmed" in hs["label"].lower()
    # Ensure no PII / incident_ids / exact location_text leaked
    serialized = str(hs)
    assert "Private Apt" not in serialized
    assert "usr_cit_02" not in serialized
    assert "incident_id" not in hs


# ---------------------------------------------------------------------------
# 4. Responder safety check-in
# ---------------------------------------------------------------------------

def test_responder_safety_checkin_and_overdue_alert_flow(isolated_env):
    db_path = isolated_env
    client = TestClient(api.app)
    auth_headers = _auth_headers(client, "authority@floodiq.demo", "Authority@123")
    alpha_headers = _auth_headers(client, "alpha@floodiq.demo", "Team@123")
    bravo_headers = _auth_headers(client, "bravo@floodiq.demo", "Team@123")

    inc_id = database.create_incident(
        {
            "zone_id": "kukatpally",
            "description": "Dispatched rescue incident",
            "location_text": "KPHB Circle",
            "reported_category": "Stranded / Rescue Needed",
            "people_affected": 3,
            "status": "Triaged",
        },
        db_path=db_path,
    )
    # Assign wrt_01 (Alpha)
    disp = client.post(
        f"/api/incidents/{inc_id}/approve-dispatch",
        headers=auth_headers,
        json={"team_id": "wrt_01", "note": "Dispatch Alpha"},
    )
    assert disp.status_code == 200

    # Unassigned team (Bravo) cannot check in
    bad = client.post(
        f"/api/team/incidents/{inc_id}/checkin",
        headers=bravo_headers,
        json={"status": "OK"},
    )
    assert bad.status_code == 403

    # Assigned team (Alpha) checks in -> logged to timeline
    chk = client.post(
        f"/api/team/incidents/{inc_id}/checkin",
        headers=alpha_headers,
        json={"status": "OK", "note": "Arrived at sector perimeter"},
    )
    assert chk.status_code == 200
    body = chk.json()
    assert body["status"] == "OK"
    assert body["state"]["tracking_mode"] == "manual_checkin_only"
    assert any("[Safety Check-In: OK]" in u["note"] for u in body["timeline"])

    # Simulate check-in window expiration in the future
    future_now = datetime.now(timezone.utc) + timedelta(minutes=30)
    alerts = database.get_overdue_checkin_alerts(interval_minutes=15, now_utc=future_now, db_path=db_path)
    assert any(a["incident_id"] == inc_id for a in alerts)

    # Officer acknowledges/clears the alert
    ack = client.post(
        f"/api/incidents/{inc_id}/checkin-alert/acknowledge",
        headers=auth_headers,
        json={"note": "Radio contact confirmed"},
    )
    assert ack.status_code == 200
    assert any("[Check-In Alert Cleared" in u["note"] for u in ack.json()["timeline"])

    # Once acknowledged for the current window, alert_active becomes False
    state_after_ack = database.get_checkin_state_for_incident(
        database.get_incident(inc_id, db_path=db_path),
        interval_minutes=15,
        now_utc=future_now,
        db_path=db_path,
    )
    assert state_after_ack["alert_acknowledged"] is True
    assert state_after_ack["alert_active"] is False

    # Team can still check in late (e.g., if window expired)
    conn = database._get_connection(db_path)
    old_ts = (datetime.now(timezone.utc) - timedelta(minutes=25)).isoformat()
    conn.execute("UPDATE team_checkins SET checked_in_at = ? WHERE incident_id = ?", (old_ts, inc_id))
    conn.commit()
    conn.close()

    late_chk = client.post(
        f"/api/team/incidents/{inc_id}/checkin",
        headers=alpha_headers,
        json={"status": "Delayed", "note": "Detour around waterlogged underpass"},
    )
    assert late_chk.status_code == 200
    assert late_chk.json()["is_late"] is True
    assert any("(Late)" in u["note"] for u in late_chk.json()["timeline"])
