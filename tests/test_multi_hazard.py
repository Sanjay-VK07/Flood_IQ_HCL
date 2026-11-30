"""Tests for the multi-hazard command and no-tower relay gateway."""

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
    db_file = str(tmp_path / "test_multihazard.db")
    monkeypatch.setattr(database, "DATABASE_PATH", db_file)
    database.init_db(db_file)
    api._report_rate_buckets.clear()
    api._sos_rate_buckets.clear()
    with TestClient(api.app) as c:
        yield c


def _auth(client, email="authority@floodiq.demo", password="Authority@123"):
    token = client.post("/api/auth/login", json={"email": email, "password": password}).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_hazard_guidance_multilingual(client):
    hi = client.get("/api/hazards/guidance?hazard=heatwave&language=hi").json()
    assert hi["headline"] == "लू (हीटवेव)"
    te = client.get("/api/hazards/guidance?hazard=earthquake&language=te").json()
    assert "భూకంపం" in te["headline"]
    fallback = client.get("/api/hazards/guidance?hazard=unknown&language=xx").json()
    assert fallback["hazard"] == "flood" and fallback["language"] == "en"


def test_relay_build_ingest_dedupe_and_zone_inference(client):
    headers = _auth(client)
    built = client.post(
        "/api/relay/build",
        json={
            "hazard": "earthquake",
            "zone_id": "begumpet",
            "category": "Infrastructure Damage",
            "message": "Building cracked near the metro station, 4 trapped",
            "people": 4,
            "urgency": "Critical",
            "language": "te",
            "latitude": 17.44,
            "longitude": 78.4983,
            "hops": 2,
        },
    )
    assert built.status_code == 200
    packet = built.json()["packet"]
    assert packet.startswith("FIQ2|earthquake|begumpet|")
    assert built.json()["length"] <= 480

    ing = client.post("/api/relay/ingest", json={"packet": packet, "transport": "mesh"})
    assert ing.status_code == 201
    body = ing.json()
    assert body["incident"]["status"] == "Triaged"
    assert body["packet"]["people_affected"] == 4
    assert body["packet"]["hops"] == 2
    assert body["incident"]["reported_urgency"] == "Critical"

    again = client.post("/api/relay/ingest", json={"packet": packet, "transport": "mesh"})
    assert again.status_code == 201
    assert again.json()["packet"]["duplicate"] is True

    # Plain SMS with no header: zone inferred from the message text.
    bare = client.post(
        "/api/relay/ingest",
        json={"packet": "Water rising fast near Begumpet, 3 people on the roof", "transport": "sms"},
    )
    assert bare.status_code == 201
    assert bare.json()["packet"]["zone_id"] == "begumpet"

    listed = client.get("/api/relay/packets", headers=headers).json()
    assert listed["count"] == 2


def test_relay_and_voice_intake_are_authority_only(client):
    citizen = _auth(client, "citizen@floodiq.demo", "Citizen@123")
    assert client.get("/api/relay/packets", headers=citizen).status_code == 403
    assert client.get("/api/voice/intake", headers=citizen).status_code == 403

    authority = _auth(client)
    assert client.get("/api/relay/packets", headers=authority).status_code == 200
    voice = client.get("/api/voice/intake", headers=authority).json()
    assert voice["count"] == 0


def test_all_hazard_overview_merges_three_hazards(client):
    headers = _auth(client)
    res = client.get("/api/hazards?use_simulation=true&rainfall_mm=100&demo=true", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["demo_scenario"] is True
    assert len(body["zones"]) == 5
    for zone in body["zones"]:
        assert set(zone["hazards"].keys()) == {"flood", "heatwave", "earthquake"}
        assert zone["overall"]["hazard"] in {"flood", "heatwave", "earthquake"}
    assert body["hazards"]["heatwave"]["available"] is True
    assert body["hazards"]["earthquake"]["available"] is True
    assert body["hazards"]["flood"]["available"] is True
    assert body["summary"]["zones"] == 5
    assert body["flood_context"]["mode"] == "demo_what_if"
