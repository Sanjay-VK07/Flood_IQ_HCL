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
    with TestClient(api.app) as c:
        yield c


def test_structured_sms_parser_valid_and_invalid():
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


def test_public_report_rate_limit(client, monkeypatch):
    monkeypatch.setenv("FLOODIQ_STRICT_RATE_LIMIT", "true")
    monkeypatch.setattr(api, "_REPORT_RATE_MAX_PER_IP", 2)
    payload = {
        "zone_id": "begumpet",
        "reported_category": "Road Blockage",
        "location_text": "Begumpet",
        "description": "Water on road",
    }
    assert client.post("/api/incidents", json=payload).status_code == 201
    assert client.post("/api/incidents", json=payload).status_code == 201
    r3 = client.post("/api/incidents", json=payload)
    assert r3.status_code == 429
    assert r3.headers.get("retry-after") == "60"
