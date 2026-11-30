"""
Tests for FloodIQ FastAPI backend endpoints.
"""

import pytest
from fastapi.testclient import TestClient

import api
import database


@pytest.fixture()
def client(tmp_path, monkeypatch):
    db_file = str(tmp_path / "test_api.db")
    monkeypatch.setattr(database, "DATABASE_PATH", db_file)
    database.init_db(db_file)
    with TestClient(api.app) as c:
        yield c


def _login_headers(client, email: str, password: str) -> dict[str, str]:
    resp = client.post("/api/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_health_and_dashboard_and_zones(client):
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    headers = _login_headers(client, "authority@floodiq.demo", "Authority@123")
    resp = client.get("/api/dashboard?rainfall_mm=100&use_simulation=true", headers=headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["weather"]["mode"] == "demo_what_if"
    assert data["weather"]["rainfall_mm"] == 100.0
    assert len(data["zones"]) == 5
    assert len(data["incidents"]) == 2
    assert len(data["teams"]) == 9

    zones_resp = client.get("/api/zones")
    assert zones_resp.status_code == 200
    assert len(zones_resp.json()) == 5


def test_risk_simulation_endpoint(client):
    resp = client.post("/api/risk/simulate", json={"rainfall_mm": 100, "use_simulation": True})
    assert resp.status_code == 200
    data = resp.json()
    assert data["summary"]["High"] + data["summary"]["Critical"] == 5


def test_incident_lifecycle_and_timeline(client):
    auth = _login_headers(client, "authority@floodiq.demo", "Authority@123")

    # 1. Create incident
    create_resp = client.post(
        "/api/incidents",
        json={
            "zone_id": "musi_riverfront",
            "description": "Three people including an elderly resident are stranded on the first floor as water rises.",
            "location_text": "Chaderghat Bridge",
            "reported_category": "Water Rescue",
            "people_affected": 3,
        },
        headers=auth,
    )
    assert create_resp.status_code == 201
    created = create_resp.json()
    inc_id = created["incident"]["incident_id"]
    assert created["incident"]["status"] == "Triaged"
    assert created["incident"]["priority_score"] >= 75

    # 2. Recommendations
    rec_resp = client.get(f"/api/incidents/{inc_id}/recommendations", headers=auth)
    assert rec_resp.status_code == 200
    rec_team_id = rec_resp.json()["recommended_team"]["team_id"]

    # 3. Approve dispatch
    disp_resp = client.post(
        f"/api/incidents/{inc_id}/approve-dispatch",
        json={"team_id": rec_team_id, "note": "Approved by test operator"},
        headers=auth,
    )
    assert disp_resp.status_code == 200
    assert disp_resp.json()["incident"]["status"] == "Team Assigned"

    # 4. Status transitions -> In Progress -> Resolved
    prog_resp = client.patch(
        f"/api/incidents/{inc_id}/status",
        json={"status": "In Progress", "note": "Team on site"},
        headers=auth,
    )
    assert prog_resp.status_code == 200
    assert prog_resp.json()["incident"]["status"] == "In Progress"

    res_resp = client.patch(
        f"/api/incidents/{inc_id}/status",
        json={"status": "Resolved", "note": "All evacuated"},
        headers=auth,
    )
    assert res_resp.status_code == 200
    assert res_resp.json()["incident"]["status"] == "Resolved"

    # 5. Timeline has all chronological events
    tl_resp = client.get(f"/api/incidents/{inc_id}/timeline", headers=auth)
    assert tl_resp.status_code == 200
    statuses = [e["new_status"] for e in tl_resp.json()]
    assert statuses == ["Triaged", "In Review", "Team Assigned", "In Progress", "Resolved"]


def test_system_status_hides_api_key(client):
    # Requires authority role (telemetry is operator-facing).
    assert client.get("/api/system/status").status_code == 401
    auth = _login_headers(client, "authority@floodiq.demo", "Authority@123")
    resp = client.get("/api/system/status", headers=auth)
    assert resp.status_code == 200
    data = resp.json()
    assert "GROQ_API_KEY" not in str(data)
    assert "GEMINI_API_KEY" not in str(data)
    assert data["ai"]["mode"] in ("groq", "rule_based")
    assert "groq_configured" in data["ai"]
    assert "latest_provider_status" in data["ai"]
    assert len(data["limitations"]) >= 3


def test_patch_status_cannot_bypass_dispatch_approval(client):
    auth = _login_headers(client, "authority@floodiq.demo", "Authority@123")
    incs = client.get("/api/incidents", headers=auth).json()
    inc_id = incs[0]["incident_id"]
    resp = client.patch(f"/api/incidents/{inc_id}/status", json={"status": "Team Assigned"}, headers=auth)
    assert resp.status_code == 409
    assert "approve-dispatch" in resp.json()["detail"]


def test_repeated_submissions_and_duplicate_assignment_blocked(client):
    auth = _login_headers(client, "authority@floodiq.demo", "Authority@123")
    r1 = client.post(
        "/api/incidents",
        json={"zone_id": "begumpet", "description": "Two people stranded on roof", "people_affected": 2},
    )
    r2 = client.post(
        "/api/incidents",
        json={"zone_id": "begumpet", "description": "Two people stranded on roof", "people_affected": 2},
    )
    assert r1.status_code == 201 and r2.status_code == 201
    id1 = r1.json()["incident"]["incident_id"]
    id2 = r2.json()["incident"]["incident_id"]
    assert id1 != id2

    d1 = client.post(f"/api/incidents/{id1}/approve-dispatch", json={"team_id": "wrt_01"}, headers=auth)
    d2 = client.post(f"/api/incidents/{id2}/approve-dispatch", json={"team_id": "wrt_01"}, headers=auth)
    assert d1.status_code == 200
    assert d2.status_code == 409


def test_public_advisory_lifecycle(client):
    auth = _login_headers(client, "authority@floodiq.demo", "Authority@123")
    # Public list starts empty
    assert client.get("/api/advisories").json() == []
    # Citizen cannot publish
    cit = _login_headers(client, "citizen@floodiq.demo", "Citizen@123")
    assert client.post("/api/advisories", json={"title": "x", "message": "y"}, headers=cit).status_code == 403
    # Authority publishes a zone advisory
    r = client.post("/api/advisories", json={
        "title": "Evacuate Musi lanes", "message": "Move to higher ground.",
        "zone_id": "musi_riverfront", "severity": "Emergency",
    }, headers=auth)
    assert r.status_code == 201
    adv_id = r.json()["advisory_id"]
    # Public can read it (no auth)
    pub = client.get("/api/advisories").json()
    assert len(pub) == 1 and pub[0]["severity"] == "Emergency"
    # Zone filter includes it for musi, excludes other zone
    assert len(client.get("/api/advisories", params={"zone_id": "musi_riverfront"}).json()) == 1
    assert len(client.get("/api/advisories", params={"zone_id": "begumpet"}).json()) == 0
    # Unknown zone rejected
    assert client.post("/api/advisories", json={"title": "Valid title", "message": "Valid message", "zone_id": "nope"}, headers=auth).status_code == 400
    # Deactivate
    assert client.post(f"/api/advisories/{adv_id}/deactivate", headers=auth).status_code == 200
    assert client.get("/api/advisories").json() == []


def test_allocation_plan_endpoint(client):
    auth = _login_headers(client, "authority@floodiq.demo", "Authority@123")
    alloc = client.get("/api/allocation", headers=auth).json()
    assert "plan" in alloc and "unassigned" in alloc
    assert alloc["open_incident_count"] >= 2  # seeded incidents are unassigned
    # Highest-priority seeded incident (Critical water rescue) should be first in the plan
    assert alloc["plan"][0]["priority_score"] >= alloc["plan"][-1]["priority_score"]
    # Citizen blocked
    cit = _login_headers(client, "citizen@floodiq.demo", "Citizen@123")
    assert client.get("/api/allocation", headers=cit).status_code == 403


def test_forecast_endpoint_rbac_and_offline(client):
    auth = _login_headers(client, "authority@floodiq.demo", "Authority@123")
    r = client.get("/api/forecast", headers=auth)
    assert r.status_code == 200
    body = r.json()
    # Deterministic under OFFLINE_MODE (.env): honest "unavailable", never fabricated.
    assert "available" in body
    if not body["available"]:
        assert "reason" in body and body["zones"] == []
    # Citizen cannot access the operator forecast
    cit = _login_headers(client, "citizen@floodiq.demo", "Citizen@123")
    assert client.get("/api/forecast", headers=cit).status_code == 403


def test_atomic_dispatch_rollback_when_team_busy(client):
    from concurrent.futures import ThreadPoolExecutor

    auth = _login_headers(client, "authority@floodiq.demo", "Authority@123")

    # Create two Triaged incidents
    r1 = client.post(
        "/api/incidents",
        json={
            "zone_id": "musi_riverfront",
            "description": "Two people stranded on flooded ground floor near Musi bridge.",
            "location_text": "Musi Bridge",
            "reported_category": "Water Rescue",
            "people_affected": 2,
        },
        headers=auth,
    )
    r2 = client.post(
        "/api/incidents",
        json={
            "zone_id": "kukatpally",
            "description": "Water entering residential lane, elderly resident needs evacuation.",
            "location_text": "Kukatpally Phase 2",
            "reported_category": "Water Rescue",
            "people_affected": 1,
        },
        headers=auth,
    )
    assert r1.status_code == 201 and r2.status_code == 201
    inc1_id = r1.json()["incident"]["incident_id"]
    inc2_id = r2.json()["incident"]["incident_id"]

    # Pick an available team and dispatch inc1
    teams = client.get("/api/teams", headers=auth).json()
    avail_team = next(t["team_id"] for t in teams if t["status"] == "Available")
    d1 = client.post(
        f"/api/incidents/{inc1_id}/approve-dispatch",
        json={"team_id": avail_team, "note": "Dispatching first incident"},
        headers=auth,
    )
    assert d1.status_code == 200
    assert d1.json()["incident"]["status"] == "Team Assigned"

    # Attempt to dispatch inc2 (currently Triaged) to the SAME now-busy team -> must 409 AND roll back
    d2 = client.post(
        f"/api/incidents/{inc2_id}/approve-dispatch",
        json={"team_id": avail_team, "note": "Should fail atomically"},
        headers=auth,
    )
    assert d2.status_code == 409
    inc2_after = client.get(f"/api/incidents/{inc2_id}", headers=auth).json()["incident"]
    assert inc2_after["status"] == "Triaged"
    assert inc2_after["assigned_team_id"] is None

    # Concurrent dispatch of two new incidents to a single other available team -> exactly one succeeds
    avail_team_2 = next(
        t["team_id"]
        for t in client.get("/api/teams", headers=auth).json()
        if t["status"] == "Available"
    )
    r3 = client.post(
        "/api/incidents",
        json={"zone_id": "ameerpet", "description": "Flooded road near metro", "people_affected": 1},
        headers=auth,
    )
    assert r3.status_code == 201
    inc3_id = r3.json()["incident"]["incident_id"]

    def _try_dispatch(inc_id: str) -> int:
        resp = client.post(
            f"/api/incidents/{inc_id}/approve-dispatch",
            json={"team_id": avail_team_2, "note": "Concurrent test"},
            headers=auth,
        )
        return resp.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = sorted(list(pool.map(_try_dispatch, [inc2_id, inc3_id])))

    assert codes == [200, 409]


def test_forecast_endpoint_returns_horizons_reasons_and_prep(client, monkeypatch):
    auth = _login_headers(client, "authority@floodiq.demo", "Authority@123")
    monkeypatch.setattr(
        api,
        "get_forecast_for_zones",
        lambda zones: {
            "available": True,
            "source": "Open-Meteo Forecast API (no key required)",
            "fetched_at": "2026-11-29T15:00:00+00:00",
            "last_successful_update_at": "2026-11-29T15:00:00+00:00",
            "zones": {
                z["zone_id"]: {
                    "rainfall_6h": 15.0,
                    "rainfall_12h": 35.0,
                    "rainfall_24h": 70.0,
                    "rainfall_48h": 110.0,
                    "rainfall_72h": None,
                    "issued_at": "2026-11-29T20:30",
                }
                for z in zones
            },
        },
    )
    r = client.get("/api/forecast", headers=auth)
    assert r.status_code == 200
    body = r.json()
    assert body["available"] is True
    assert body["fetched_at"] == "2026-11-29T15:00:00+00:00"
    assert len(body["zones"]) == 5
    z0 = body["zones"][0]
    horizons = [p["horizon"] for p in z0["projections"]]
    assert horizons == ["6h", "12h", "24h", "48h"]
    assert all("reasons" in p and len(p["reasons"]) > 0 for p in z0["projections"])
    assert len(z0["prep_actions"]) > 0
    assert isinstance(z0["prep_actions"][0], dict)
    assert "action" in z0["prep_actions"][0] and len(z0["prep_actions"][0]["action"]) > 0


def test_risk_triggered_preparedness_checklist_and_completion(client, monkeypatch):
    auth = _login_headers(client, "authority@floodiq.demo", "Authority@123")
    cit = _login_headers(client, "citizen@floodiq.demo", "Citizen@123")

    # Start with low forecast rainfall (0mm), then rise to heavy forecast rainfall (100mm) -> triggers High/Critical checklists
    def _mock_fc(rain_mm: float):
        return lambda zones: {
            "available": True,
            "source": "Open-Meteo Forecast API (no key required)",
            "fetched_at": "2026-11-29T16:00:00+00:00",
            "last_successful_update_at": "2026-11-29T16:00:00+00:00",
            "zones": {
                z["zone_id"]: {
                    "rainfall_6h": rain_mm * 0.25,
                    "rainfall_12h": rain_mm * 0.5,
                    "rainfall_24h": rain_mm,
                    "rainfall_48h": rain_mm * 1.2,
                    "rainfall_72h": None,
                    "coverage_start": "2026-11-29T22:00",
                    "coverage_end": "2026-12-01T22:00",
                    "coverage_hours": 48,
                }
                for z in zones
            },
        }

    monkeypatch.setattr(api, "get_forecast_for_zones", _mock_fc(0.0))
    assert client.get("/api/dashboard", headers=auth).status_code == 200

    monkeypatch.setattr(api, "get_forecast_for_zones", _mock_fc(100.0))
    assert client.get("/api/dashboard", headers=auth).status_code == 200

    lists_1 = client.get("/api/preparedness/checklists", headers=auth).json()
    assert len(lists_1) > 0
    chk_id = lists_1[0]["checklist_id"]
    first_action_id = lists_1[0]["actions"][0]["action_id"]
    assert lists_1[0]["progress_label"].startswith("0 of ")

    # Repeated live forecast refresh at 100mm must NOT create duplicate checklists
    assert client.get("/api/dashboard", headers=auth).status_code == 200
    lists_2 = client.get("/api/preparedness/checklists", headers=auth).json()
    assert lists_2[0]["checklist_id"] == chk_id

    # Citizen cannot toggle action
    assert (
        client.patch(
            f"/api/preparedness/actions/{first_action_id}",
            json={"completed": True},
            headers=cit,
        ).status_code
        == 403
    )

    # Authority marks action complete -> persisted as "1 of Y done"
    toggled = client.patch(
        f"/api/preparedness/actions/{first_action_id}",
        json={"completed": True},
        headers=auth,
    )
    assert toggled.status_code == 200
    assert toggled.json()["completed"] is True

    lists_3 = client.get("/api/preparedness/checklists", headers=auth).json()
    assert lists_3[0]["completed_count"] == 1
    assert lists_3[0]["progress_label"].startswith("1 of ")


def test_recommend_team_reason_respects_coords():
    from response_engine import recommend_team

    teams = [
        {"team_id": "t1", "team_name": "Bravo", "specialty": "Water Rescue", "base_zone": "musi_riverfront", "latitude": 17.37, "longitude": 78.48, "status": "Available"},
        {"team_id": "t2", "team_name": "Alpha", "specialty": "General Emergency", "base_zone": "kukatpally", "latitude": 17.49, "longitude": 78.39, "status": "Available"},
    ]
    with_coords = recommend_team({"ai_category": "Water Rescue", "zone_id": "musi_riverfront", "latitude": 17.37, "longitude": 78.48}, teams)
    assert "closest" in with_coords["match_reason"].lower()

    no_coords = recommend_team({"ai_category": "Water Rescue", "zone_id": "musi_riverfront"}, teams)
    assert "closest" not in no_coords["match_reason"].lower()
    assert "unverified" in no_coords["match_reason"].lower()


def test_dashboard_defaults_to_live_forecast_and_no_silent_fallback(client, monkeypatch):
    auth = _login_headers(client, "authority@floodiq.demo", "Authority@123")
    monkeypatch.setattr(
        api,
        "get_forecast_for_zones",
        lambda zones: {
            "available": False,
            "reason": "Simulated provider outage.",
            "last_successful_update_at": "2026-11-29T15:00:00+00:00",
            "zones": {},
        },
    )
    res = client.get("/api/dashboard", headers=auth)
    assert res.status_code == 200
    w = res.json()["weather"]
    assert w["use_simulation"] is False
    assert w["forecast_available"] is False
    assert w["mode"] == "live_forecast_unavailable"
    assert "Simulated provider outage" in w["forecast_error"]
    assert res.json()["zones"] == []


def test_incident_coordinates_persist_and_rbac_protected(client):
    cit = _login_headers(client, "citizen@floodiq.demo", "Citizen@123")
    auth = _login_headers(client, "authority@floodiq.demo", "Authority@123")
    team_hdr = _login_headers(client, "alpha@floodiq.demo", "Team@123")

    # 1. Report WITH exact pin coordinates
    pinned = client.post(
        "/api/incidents",
        json={
            "zone_id": "musi_riverfront",
            "reported_category": "Water Rescue",
            "reported_urgency": "High",
            "location_text": "Chaderghat Bridge Pillar 4",
            "latitude": 17.3742,
            "longitude": 78.4819,
            "people_affected": 3,
            "description": "Pinned water rescue request.",
        },
        headers=cit,
    )
    assert pinned.status_code == 201
    inc_pinned = pinned.json()["incident"]
    assert inc_pinned["latitude"] == pytest.approx(17.3742, abs=1e-4)
    assert inc_pinned["longitude"] == pytest.approx(78.4819, abs=1e-4)

    # Dispatch to wrt_01 (Water Rescue Alpha)
    disp1 = client.post(
        f"/api/incidents/{inc_pinned['incident_id']}/approve-dispatch",
        json={"team_id": "wrt_01", "note": "Dispatching pinned test"},
        headers=auth,
    )
    assert disp1.status_code == 200

    # 2. Report WITHOUT coordinates -> stays None (approximate)
    approx = client.post(
        "/api/incidents",
        json={
            "zone_id": "begumpet",
            "reported_category": "Drainage Overflow",
            "reported_urgency": "Medium",
            "location_text": "Near Begumpet Flyover",
            "people_affected": 1,
            "description": "No GPS pin provided.",
        },
        headers=cit,
    )
    assert approx.status_code == 201
    inc_approx = approx.json()["incident"]
    assert inc_approx["latitude"] is None
    assert inc_approx["longitude"] is None

    # Public tracking endpoint must NOT expose precise latitude/longitude
    pub = client.get(
        f"/api/public/track/{inc_pinned['incident_id']}?tracking_code={inc_pinned['tracking_code']}"
    )
    assert pub.status_code == 200
    pub_inc = pub.json()["incident"]
    assert "latitude" not in pub_inc
    assert "longitude" not in pub_inc

    # Response team sees exact coordinates on pinned incident + zone metadata
    team_view = client.get("/api/team/incidents", headers=team_hdr)
    assert team_view.status_code == 200
    by_id = {i["incident_id"]: i for i in team_view.json()["incidents"]}
    assert inc_pinned["incident_id"] in by_id
    assert by_id[inc_pinned["incident_id"]]["latitude"] == pytest.approx(17.3742, abs=1e-4)
    assert by_id[inc_pinned["incident_id"]]["longitude"] == pytest.approx(78.4819, abs=1e-4)
    assert by_id[inc_pinned["incident_id"]]["zone_latitude"] is not None
    assert by_id[inc_pinned["incident_id"]]["zone_longitude"] is not None


def test_language_selection_and_voice_report_lifecycle(client):
    cit = _login_headers(client, "citizen@floodiq.demo", "Citizen@123")
    cit2 = _login_headers(client, "citizen2@floodiq.demo", "Citizen@123")
    auth = _login_headers(client, "authority@floodiq.demo", "Authority@123")
    alpha_hdr = _login_headers(client, "alpha@floodiq.demo", "Team@123")
    bravo_hdr = _login_headers(client, "bravo@floodiq.demo", "Team@123")

    # 1. Written report in Hindi preserves original text & language code
    hi_text = "चादरघाट पुल के पास पानी भर गया है।"
    hi_res = client.post(
        "/api/incidents",
        json={
            "zone_id": "musi_riverfront",
            "reported_category": "Water Rescue",
            "location_text": "Chaderghat Bridge",
            "description": hi_text,
            "report_language": "hi",
        },
        headers=cit,
    )
    assert hi_res.status_code == 201
    hi_inc = hi_res.json()["incident"]
    assert hi_inc["report_language"] == "hi"
    assert hi_inc["description"] == hi_text

    # 2. Voice validation: unsupported MIME rejected (400)
    bad_mime = client.post(
        "/api/incidents/voice",
        data={"zone_id": "musi_riverfront", "location_text": "Musi", "reported_category": "Water Rescue"},
        files={"audio": ("bad.txt", b"not-audio", "text/plain")},
        headers=cit,
    )
    assert bad_mime.status_code == 400

    # 3. Voice validation: oversized file (> 5 MB) rejected (413)
    oversized = client.post(
        "/api/incidents/voice",
        data={"zone_id": "musi_riverfront", "location_text": "Musi", "reported_category": "Water Rescue"},
        files={"audio": ("big.webm", b"x" * (5 * 1024 * 1024 + 10), "audio/webm")},
        headers=cit,
    )
    assert oversized.status_code == 413

    # 4. Voice validation: duration > 65s rejected (400)
    too_long = client.post(
        "/api/incidents/voice",
        data={
            "zone_id": "musi_riverfront",
            "location_text": "Musi",
            "reported_category": "Water Rescue",
            "voice_duration_sec": "95",
        },
        files={"audio": ("long.webm", b"WEBM_AUDIO_BYTES", "audio/webm")},
        headers=cit,
    )
    assert too_long.status_code == 400

    # 5. Valid voice-only report in Telugu (empty typed description)
    fake_audio = b"OggS_TEST_VOICE_PAYLOAD_123456"
    voice_res = client.post(
        "/api/incidents/voice",
        data={
            "zone_id": "begumpet",
            "location_text": "Begumpet Underpass",
            "reported_category": "Water Rescue",
            "reported_urgency": "High",
            "people_affected": "2",
            "description": "",
            "report_language": "te",
            "voice_duration_sec": "12",
        },
        files={"audio": ("voice.ogg", fake_audio, "audio/ogg;codecs=opus")},
        headers=cit,
    )
    assert voice_res.status_code == 201
    v_inc = voice_res.json()["incident"]
    assert v_inc["report_language"] == "te"
    assert v_inc["description"] == ""
    assert v_inc["voice_audio_path"] is not None
    assert v_inc["voice_audio_mime"] == "audio/ogg"
    assert v_inc["voice_size_bytes"] == len(fake_audio)

    v_id = v_inc["incident_id"]

    # 6. Public tracking endpoint must NOT expose voice fields
    pub = client.get(f"/api/public/track/{v_id}?tracking_code={v_inc['tracking_code']}")
    assert pub.status_code == 200
    pub_inc = pub.json()["incident"]
    assert "voice_audio_path" not in pub_inc
    assert "voice_audio_mime" not in pub_inc

    # 7. Playback RBAC: unauthenticated 401, other citizen 403, unassigned team 403
    assert client.get(f"/api/incidents/{v_id}/voice").status_code == 401
    assert client.get(f"/api/incidents/{v_id}/voice", headers=cit2).status_code == 403
    assert client.get(f"/api/incidents/{v_id}/voice", headers=bravo_hdr).status_code == 403

    # Authority can play back
    auth_play = client.get(f"/api/incidents/{v_id}/voice", headers=auth)
    assert auth_play.status_code == 200
    assert auth_play.content == fake_audio
    assert auth_play.headers.get("cache-control") == "no-store"

    # Dispatch to wrt_01 (Alpha) -> Alpha can play back, Bravo still 403
    disp = client.post(
        f"/api/incidents/{v_id}/approve-dispatch",
        json={"team_id": "wrt_01", "note": "Voice incident dispatch"},
        headers=auth,
    )
    assert disp.status_code == 200

    alpha_play = client.get(f"/api/incidents/{v_id}/voice", headers=alpha_hdr)
    assert alpha_play.status_code == 200
    assert alpha_play.content == fake_audio
    assert client.get(f"/api/incidents/{v_id}/voice", headers=bravo_hdr).status_code == 403


def test_root_and_bundled_frontend_serving(client, tmp_path, monkeypatch):
    # Without frontend_out/, GET / returns 200 JSON status instead of 404
    monkeypatch.setattr(api, "FRONTEND_OUT_DIR", tmp_path / "missing_out")
    root_json = client.get("/")
    assert root_json.status_code == 200
    assert root_json.json()["service"] == "floodiq-api"

    # With frontend_out/, GET / and /login serve exported HTML while unknown /api/* stays 404
    out_dir = tmp_path / "frontend_out"
    out_dir.mkdir()
    (out_dir / "index.html").write_text("<html><body>FloodIQ Home</body></html>", encoding="utf-8")
    (out_dir / "login.html").write_text("<html><body>FloodIQ Login</body></html>", encoding="utf-8")
    monkeypatch.setattr(api, "FRONTEND_OUT_DIR", out_dir)

    assert client.get("/").status_code == 200
    assert "FloodIQ Home" in client.get("/").text
    assert client.get("/login").status_code == 200
    assert "FloodIQ Login" in client.get("/login").text
    assert client.get("/api/does-not-exist").status_code == 404
