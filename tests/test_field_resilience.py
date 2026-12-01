"""
Tests for Phase C & Phase D field-resilience, SMS parsing, follow-up questions,
dispatch ranking factors, silence alerts, voice transcription fallback, and rate limiting.
"""

from __future__ import annotations

import os
import sys

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import api
import database
from ai_engine import get_adaptive_followup_questions, transcribe_voice_note
from response_engine import recommend_team
from sms_parser import parse_structured_sms


@pytest.fixture
def client(tmp_path, monkeypatch):
    db_file = str(tmp_path / "test_resilience.db")
    monkeypatch.setattr(database, "DATABASE_PATH", db_file)
    monkeypatch.setattr(api, "VOICE_STORAGE_DIR", tmp_path / "voice_reports")
    database.init_db(db_file)
    api._report_rate_buckets.clear()
    api._sos_rate_buckets.clear()
    with TestClient(api.app) as c:
        yield c


def test_structured_sms_parser_valid_and_invalid(client):
    # The parser test needs the canonical zone list, so initialize its own
    # temporary database through the shared fixture instead of depending on
    # another test having created the zones table first.
    zones = database.get_zones()
    parsed = parse_structured_sms("FIQ|FLOOD|17.3742,78.4819|PEOPLE:3|URGENT", zones=zones)
    assert parsed["reported_category"] == "Flooded Building"
    assert parsed["reported_urgency"] == "High"
    assert parsed["people_affected"] == 3
    assert parsed["latitude"] == pytest.approx(17.3742, abs=1e-4)
    assert parsed["zone_id"] == "musi_riverfront"

    with pytest.raises(ValueError):
        parse_structured_sms("INVALID|FLOOD|17.3,78.4|PEOPLE:1|HIGH", zones=zones)
    with pytest.raises(ValueError):
        parse_structured_sms("FIQ|FLOOD|999,78.4|PEOPLE:1|HIGH", zones=zones)
    with pytest.raises(ValueError):
        parse_structured_sms("FIQ|FLOOD|17.3,78.4|PEOPLE:abc|HIGH", zones=zones)


def test_sms_endpoint_creates_incident(client):
    res = client.post(
        "/api/incidents/sms",
        json={"sms_text": "FIQ|RESCUE|17.3742,78.4819|PEOPLE:4|CRITICAL|Stranded on roof"},
    )
    assert res.status_code == 201
    inc = res.json()["incident"]
    assert inc["reported_category"] == "Water Rescue"
    assert inc["people_affected"] == 4
    assert inc["latitude"] == pytest.approx(17.3742, abs=1e-4)


def test_msg91_inbound_webhook_requires_configuration_and_token(client, monkeypatch):
    token = "test-only-msg91-webhook-token-0000000000000000"
    url = f"/api/webhooks/msg91/inbound/{token}"
    payload = {"number": "+919999999999", "keyword": "FLOODIQ", "message": "FIQ2|flood|musi_riverfront|Water Rescue|17.3742,78.4819|P:1|U:Critical|en|H:0|PKT:msg91-test|Need rescue"}
    assert client.post(url, data=payload).status_code == 503

    monkeypatch.setenv("MSG91_INBOUND_WEBHOOK_TOKEN", token)
    monkeypatch.setenv("MSG91_INBOUND_KEYWORD", "FLOODIQ")
    monkeypatch.setenv("MSG91_INBOUND_NUMBER", "+919999999999")
    assert client.post("/api/webhooks/msg91/inbound/wrong-token", data=payload).status_code == 404
    bad_keyword = {**payload, "keyword": "OTHER"}
    assert client.post(url, data=bad_keyword).status_code == 400


def test_msg91_inbound_webhook_creates_deduplicated_relay_incident(client, monkeypatch):
    token = "test-only-msg91-webhook-token-0000000000000000"
    monkeypatch.setenv("MSG91_INBOUND_WEBHOOK_TOKEN", token)
    monkeypatch.setenv("MSG91_INBOUND_KEYWORD", "FLOODIQ")
    monkeypatch.setenv("MSG91_INBOUND_NUMBER", "+919999999999")
    payload = {
        "number": "+919999999999",
        "keyword": "FLOODIQ",
        "message": "FLOODIQ FIQ2|flood|musi_riverfront|Water Rescue|17.3742,78.4819|P:1|U:Critical|en|H:0|PKT:msg91-dedupe|Need rescue",
    }
    url = f"/api/webhooks/msg91/inbound/{token}"
    first = client.post(url, data=payload)
    assert first.status_code == 201, first.text
    assert first.json()["incident"]["reported_category"] == "Water Rescue"
    assert first.json()["packet"]["transport"] == "sms"
    assert first.json()["incident"]["people_affected"] == 1

    duplicate = client.post(url, data=payload)
    assert duplicate.status_code == 201, duplicate.text
    assert duplicate.json()["packet"]["duplicate"] is True


def test_relay_report_flows_from_ingest_to_municipal_map_and_team_dispatch(client):
    """A low-network packet becomes the same dispatchable incident in both portals."""
    c = client
    authority = c.post(
        "/api/auth/login",
        json={"email": "authority@floodiq.demo", "password": "Authority@123"},
    ).json()["access_token"]
    alpha = c.post(
        "/api/auth/login",
        json={"email": "alpha@floodiq.demo", "password": "Team@123"},
    ).json()["access_token"]
    authority_headers = {"Authorization": f"Bearer {authority}"}
    team_headers = {"Authorization": f"Bearer {alpha}"}

    built = c.post(
        "/api/relay/build",
        json={
            "hazard": "flood",
            "zone_id": "musi_riverfront",
            "category": "Water Rescue",
            "message": "Two residents stranded near Chaderghat bridge",
            "people": 2,
            "urgency": "Critical",
            "language": "en",
            "latitude": 17.3742,
            "longitude": 78.4819,
            "hops": 0,
        },
    )
    assert built.status_code == 200, built.text
    ingested = c.post(
        "/api/relay/ingest",
        json={"packet": built.json()["packet"], "transport": "gateway"},
    )
    assert ingested.status_code == 201, ingested.text
    incident = ingested.json()["incident"]
    incident_id = incident["incident_id"]
    assert incident["latitude"] == pytest.approx(17.3742)
    assert incident["longitude"] == pytest.approx(78.4819)
    assert incident["people_affected"] == 2

    # The municipal incident feed is the data source used by the command map/queue.
    municipal_incidents = c.get("/api/incidents", headers=authority_headers)
    assert municipal_incidents.status_code == 200
    municipal_report = next(i for i in municipal_incidents.json() if i["incident_id"] == incident_id)
    assert municipal_report["latitude"] == pytest.approx(17.3742)
    assert "Chaderghat" in municipal_report["description"]

    dispatch = c.post(
        f"/api/incidents/{incident_id}/approve-dispatch",
        json={"team_id": "wrt_01", "note": "Approved from municipal control room."},
        headers=authority_headers,
    )
    assert dispatch.status_code == 200, dispatch.text
    assert dispatch.json()["incident"]["status"] == "Team Assigned"

    team_queue = c.get("/api/team/incidents", headers=team_headers)
    assert team_queue.status_code == 200, team_queue.text
    team_report = next(i for i in team_queue.json()["incidents"] if i["incident_id"] == incident_id)
    assert team_report["status"] == "Team Assigned"
    assert team_report["latitude"] == pytest.approx(17.3742)
    assert team_report["longitude"] == pytest.approx(78.4819)
    assert "Chaderghat" in team_report["description"]


def test_relay_config_does_not_advertise_fake_sms_gateway(client, monkeypatch):
    for name in ("MSG91_INBOUND_NUMBER", "MSG91_INBOUND_KEYWORD", "MSG91_INBOUND_WEBHOOK_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    config = client.get("/api/relay/config").json()
    assert config["sms_gateway_number"] == ""
    sms = next(t for t in config["transports"] if t["id"] == "sms")
    assert sms["live"] is False


def test_adaptive_followup_questions_multilingual(client):
    for lang in ("en", "hi", "te"):
        res = client.get(f"/api/triage/follow-up?category=Water%20Rescue&language={lang}")
        assert res.status_code == 200
        body = res.json()
        assert body["language"] == lang
        assert len(body["questions"]) == 3
        assert body["emergency_numbers"]["ambulance"] == "108"
        assert body["emergency_numbers"]["police"] == "100"
        assert body["emergency_numbers"]["fire_rescue"] == "101"


def test_dispatch_ranking_includes_eta_and_factors():
    teams = [
        {"team_id": "t1", "team_name": "Alpha", "specialty": "Water Rescue", "base_zone": "musi_riverfront", "latitude": 17.37, "longitude": 78.48, "status": "Available"},
    ]
    rec = recommend_team({"ai_category": "Water Rescue", "zone_id": "musi_riverfront", "latitude": 17.38, "longitude": 78.49}, teams)
    assert rec["recommended_team"]["team_id"] == "t1"
    factors = rec["ranking_factors"]
    assert factors["routing_mode"] == "straight_line_fallback"
    assert factors["eta_minutes"] >= 2.0
    assert factors["availability"] == "Available"


def test_voice_transcription_fallback_keeps_audio(tmp_path):
    dummy = tmp_path / "clip.webm"
    dummy.write_bytes(b"WEBM_DATA")
    tr = transcribe_voice_note(str(dummy), "audio/webm")
    assert tr["status"] in ("unavailable", "failed")
    assert dummy.exists()


def test_high_risk_no_reports_and_health(client, monkeypatch):
    h = client.get("/health")
    assert h.status_code == 200 and h.json()["database_ok"] is True

    tok = client.post("/api/auth/login", json={"email": "authority@floodiq.demo", "password": "Authority@123"}).json()["access_token"]
    dash = client.get("/api/dashboard?rainfall_mm=120&use_simulation=true", headers={"Authorization": f"Bearer {tok}"})
    assert dash.status_code == 200
    assert "high_risk_no_reports" in dash.json()


def test_public_report_rate_limit_and_sos_exception(client, monkeypatch):
    monkeypatch.setenv("FLOODIQ_STRICT_RATE_LIMIT", "true")
    monkeypatch.setattr(api, "_REPORT_RATE_MAX_PER_IP", 2)
    monkeypatch.setattr(api, "_SOS_RATE_MAX_PER_IP", 4)
    normal_payload = {
        "zone_id": "begumpet",
        "reported_category": "Road Blockage",
        "reported_urgency": "Medium",
        "location_text": "Begumpet",
        "description": "Water on road",
    }
    assert client.post("/api/incidents", json=normal_payload).status_code == 201
    assert client.post("/api/incidents", json=normal_payload).status_code == 201
    r3 = client.post("/api/incidents", json=normal_payload)
    assert r3.status_code == 429
    assert r3.headers.get("retry-after") == "60"

    # SOS reports (Critical urgency or Water Rescue/Medical Emergency) use separate higher SOS bucket
    sos_payload = {
        "zone_id": "musi_riverfront",
        "reported_category": "Water Rescue",
        "reported_urgency": "Critical",
        "location_text": "Chaderghat",
        "description": "Family stranded on roof",
    }
    for _ in range(4):
        assert client.post("/api/incidents", json=sos_payload).status_code == 201
    # Still bounded against DoS at SOS limit
    assert client.post("/api/incidents", json=sos_payload).status_code == 429


def test_rbac_control_room_team_and_input_validation(client):
    cit_tok = client.post("/api/auth/login", json={"email": "citizen@floodiq.demo", "password": "Citizen@123"}).json()["access_token"]
    team_tok = client.post("/api/auth/login", json={"email": "alpha@floodiq.demo", "password": "Team@123"}).json()["access_token"]
    cit_h = {"Authorization": f"Bearer {cit_tok}"}
    team_h = {"Authorization": f"Bearer {team_tok}"}

    # Unauthenticated blocked from Control Room & Team APIs
    assert client.get("/api/dashboard").status_code == 401
    assert client.get("/api/incidents").status_code == 401
    assert client.get("/api/team/incidents").status_code == 401

    # Citizen & Response Team blocked from Authority Control Room routes
    assert client.get("/api/dashboard", headers=cit_h).status_code == 403
    assert client.get("/api/dashboard", headers=team_h).status_code == 403
    assert client.get("/api/incidents", headers=team_h).status_code == 403

    # Citizen blocked from Response Team route
    assert client.get("/api/team/incidents", headers=cit_h).status_code == 403

    # Invalid inputs rejected cleanly (422 / 400)
    assert client.post("/api/incidents", json={"zone_id": "begumpet", "description": "   "}).status_code in (400, 422)
    assert client.post("/api/incidents", json={"zone_id": "invalid_zone", "description": "Valid text"}).status_code == 400
    assert client.post("/api/incidents", json={"zone_id": "begumpet", "description": "Valid", "latitude": 120.0, "longitude": 78.0}).status_code == 422


def test_voice_transcript_persisted_on_incident(client, monkeypatch):
    monkeypatch.setattr(
        api,
        "transcribe_voice_note",
        lambda path, mime_type="audio/webm": {
            "status": "ok",
            "transcript": "Simulated mock transcript for persistence check",
            "confidence": 0.91,
        },
    )
    cit_tok = client.post("/api/auth/login", json={"email": "citizen@floodiq.demo", "password": "Citizen@123"}).json()["access_token"]
    res = client.post(
        "/api/incidents/voice",
        data={"zone_id": "begumpet", "location_text": "Begumpet", "reported_category": "Water Rescue", "report_language": "hi"},
        files={"audio": ("clip.webm", b"WEBM_AUDIO", "audio/webm")},
        headers={"Authorization": f"Bearer {cit_tok}"},
    )
    assert res.status_code == 201
    inc = res.json()["incident"]
    assert inc["voice_transcript"] == "Simulated mock transcript for persistence check"
    assert inc["voice_transcript_status"] == "ok"
    assert inc["voice_transcript_confidence"] == pytest.approx(0.91, abs=1e-3)

