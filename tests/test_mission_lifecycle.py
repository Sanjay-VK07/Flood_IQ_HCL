"""Tests for the 5-stage Field Responder Mission Lifecycle (backend & RBAC)."""

import sqlite3
import pytest
from fastapi.testclient import TestClient

import api
import database


@pytest.fixture()
def client(tmp_path, monkeypatch):
    db_file = str(tmp_path / "test_mission_lifecycle.db")
    monkeypatch.setattr(database, "DATABASE_PATH", db_file)
    database.init_db(db_file)
    with TestClient(api.app) as c:
        yield c, db_file


def _login(client: TestClient, email: str, password: str) -> dict[str, str]:
    resp = client.post("/api/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


def _create_and_dispatch(
    client: TestClient,
    citizen_hdr: dict[str, str],
    auth_hdr: dict[str, str],
    *,
    request_type: str = "emergency",
    category: str = "Water Rescue",
    team_id: str = "wrt_01",
    description: str = "Rising water on street, 4 residents stranded on first floor.",
) -> str:
    rep = client.post(
        "/api/incidents",
        json={
            "zone_id": "musi_riverfront",
            "description": description,
            "location_text": "Chaderghat Bridge Approach",
            "reported_category": category,
            "request_type": request_type,
            "people_affected": 4,
            "reported_urgency": "High",
        },
        headers=citizen_hdr,
    )
    assert rep.status_code == 201, rep.text
    inc_id = rep.json()["incident"]["incident_id"]

    # Authority must approve dispatch before any response team can execute the mission.
    disp = client.post(
        f"/api/incidents/{inc_id}/approve-dispatch",
        json={"team_id": team_id, "note": "Control room authorized dispatch."},
        headers=auth_hdr,
    )
    assert disp.status_code == 200, disp.text
    assert disp.json()["incident"]["status"] == "Team Assigned"
    return inc_id


def test_full_five_stage_emergency_lifecycle_and_authority_visibility(client):
    c, _ = client
    citizen = _login(c, "citizen@floodiq.demo", "Citizen@123")
    auth = _login(c, "authority@floodiq.demo", "Authority@123")
    alpha = _login(c, "alpha@floodiq.demo", "Team@123")
    bravo = _login(c, "bravo@floodiq.demo", "Team@123")

    inc_id = _create_and_dispatch(c, citizen, auth, request_type="emergency", team_id="wrt_01")

    # Stage 1: Acknowledge Mission
    r1 = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "acknowledge", "note": "Unit Alpha briefed and mobilizing."},
        headers=alpha,
    )
    assert r1.status_code == 200, r1.text
    inc1 = r1.json()["incident"]
    assert inc1["status"] == "Acknowledged"
    assert inc1["acknowledged_at"] is not None
    assert inc1["en_route_at"] is None

    # Another team cannot act on wrt_01's mission
    unauth = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "en_route"},
        headers=bravo,
    )
    assert unauth.status_code == 403

    # Authority cannot invoke team-only mission endpoint directly
    auth_block = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "en_route"},
        headers=auth,
    )
    assert auth_block.status_code == 403

    # Stage 2: Mark En Route
    r2 = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "en_route", "note": "Departed Malakpet depot via NH65."},
        headers=alpha,
    )
    assert r2.status_code == 200, r2.text
    inc2 = r2.json()["incident"]
    assert inc2["status"] == "En Route"
    assert inc2["en_route_at"] is not None
    assert inc2["on_scene_at"] is None

    # Field update allowed while En Route
    note_enroute = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "progress_note", "note": "Detour at Moosarambagh due to knee-deep water."},
        headers=alpha,
    )
    assert note_enroute.status_code == 200, note_enroute.text
    assert note_enroute.json()["incident"]["status"] == "En Route"

    # Stage 3: Mark On Scene
    r3 = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "on_scene", "note": "Arrived on scene at Chaderghat."} ,
        headers=alpha,
    )
    assert r3.status_code == 200, r3.text
    inc3 = r3.json()["incident"]
    assert inc3["status"] == "In Progress"
    assert inc3["on_scene_at"] is not None

    # Stage 4: Field Progress Updates
    r4 = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={
            "action": "progress_note",
            "note": "Deployed 2 rescue boats and 1 portable dewatering pump.",
        },
        headers=alpha,
    )
    assert r4.status_code == 200, r4.text
    assert r4.json()["incident"]["status"] == "In Progress"

    # Authority Control Room sees live En Route / On Scene timestamps and field progress notes
    auth_detail = c.get(f"/api/incidents/{inc_id}", headers=auth)
    assert auth_detail.status_code == 200
    assert auth_detail.json()["incident"]["status"] == "In Progress"
    assert auth_detail.json()["incident"]["acknowledged_at"] == inc1["acknowledged_at"]
    assert auth_detail.json()["incident"]["en_route_at"] == inc2["en_route_at"]
    assert auth_detail.json()["incident"]["on_scene_at"] == inc3["on_scene_at"]

    auth_tl = c.get(f"/api/incidents/{inc_id}/timeline", headers=auth)
    assert auth_tl.status_code == 200
    field_notes = [u for u in auth_tl.json() if u.get("update_type") == "field_note"]
    assert len(field_notes) == 2
    assert "Deployed 2 rescue boats" in field_notes[1]["note"]

    # Stage 5: Resolve requires confirm_resolution + note
    missing_confirm = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "resolve", "note": "All clear.", "confirm_resolution": False},
        headers=alpha,
    )
    assert missing_confirm.status_code == 409

    missing_note = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "resolve", "note": " ", "confirm_resolution": True},
        headers=alpha,
    )
    assert missing_note.status_code == 409

    r5 = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={
            "action": "resolve",
            "note": "All 4 stranded residents evacuated safely; street cleared.",
            "confirm_resolution": True,
        },
        headers=alpha,
    )
    assert r5.status_code == 200, r5.text
    inc5 = r5.json()["incident"]
    assert inc5["status"] == "Resolved"
    assert inc5["resolved_at"] is not None
    assert inc5["resolution_note"] == "All 4 stranded residents evacuated safely; street cleared."

    # Team wrt_01 is released back to Available
    teams = c.get("/api/teams", headers=auth).json()
    wrt01 = next(t for t in teams if t["team_id"] == "wrt_01")
    assert wrt01["status"] == "Available"
    assert wrt01["current_incident_id"] is None

    # Timeline timestamps are monotonically ordered
    tl = r5.json()["timeline"]
    timestamps = [u["updated_at"] for u in tl]
    assert timestamps == sorted(timestamps)


def test_civic_restoration_uses_same_five_stage_lifecycle(client):
    c, _ = client
    citizen = _login(c, "citizen@floodiq.demo", "Citizen@123")
    auth = _login(c, "authority@floodiq.demo", "Authority@123")
    tree_crew = _login(c, "trees@floodiq.demo", "Team@123")

    inc_id = _create_and_dispatch(
        c,
        citizen,
        auth,
        request_type="civic",
        category="Fallen Tree",
        team_id="mnt_tree_01",
        description="Large tree uprooted blocking lane near Jubilee Hills checkpost.",
    )

    assert c.post(f"/api/incidents/{inc_id}/mission", json={"action": "acknowledge"}, headers=tree_crew).status_code == 200
    assert c.post(f"/api/incidents/{inc_id}/mission", json={"action": "en_route"}, headers=tree_crew).status_code == 200
    assert c.post(f"/api/incidents/{inc_id}/mission", json={"action": "on_scene"}, headers=tree_crew).status_code == 200
    assert c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "progress_note", "note": "2 chainsaws active cutting main trunk."},
        headers=tree_crew,
    ).status_code == 200
    res = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={
            "action": "resolve",
            "note": "Trunk sectioned and removed; full traffic lane reopened.",
            "confirm_resolution": True,
        },
        headers=tree_crew,
    )
    assert res.status_code == 200
    assert res.json()["incident"]["request_type"] == "civic"
    assert res.json()["incident"]["status"] == "Resolved"


def test_mandatory_stages_cannot_be_skipped_and_resolved_is_immutable(client):
    c, _ = client
    citizen = _login(c, "citizen@floodiq.demo", "Citizen@123")
    auth = _login(c, "authority@floodiq.demo", "Authority@123")
    alpha = _login(c, "alpha@floodiq.demo", "Team@123")

    # Cannot execute field mission on unassigned incident (authority approval required)
    rep = c.post(
        "/api/incidents",
        json={
            "zone_id": "begumpet",
            "description": "Unassigned flood incident check.",
            "reported_category": "Waterlogging",
        },
        headers=citizen,
    )
    unassigned_id = rep.json()["incident"]["incident_id"]
    assert c.post(
        f"/api/incidents/{unassigned_id}/mission",
        json={"action": "acknowledge"},
        headers=alpha,
    ).status_code == 403

    # Dispatched incident at Team Assigned cannot skip Acknowledge
    inc_id = _create_and_dispatch(c, citizen, auth, team_id="wrt_01")
    assert c.post(f"/api/incidents/{inc_id}/mission", json={"action": "en_route"}, headers=alpha).status_code == 409
    assert c.post(f"/api/incidents/{inc_id}/mission", json={"action": "on_scene"}, headers=alpha).status_code == 409
    assert c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "progress_note", "note": "Too early note"},
        headers=alpha,
    ).status_code == 409
    assert c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "resolve", "note": "Premature", "confirm_resolution": True},
        headers=alpha,
    ).status_code == 409

    # PATCH /status from response_team also blocks skipping Acknowledged -> In Progress / Resolved
    assert c.patch(
        f"/api/incidents/{inc_id}/status",
        json={"status": "In Progress"},
        headers=alpha,
    ).status_code == 409

    # Acknowledge, then try skipping En Route directly to On Scene or Resolve via /mission
    assert c.post(f"/api/incidents/{inc_id}/mission", json={"action": "acknowledge"}, headers=alpha).status_code == 200
    assert c.post(f"/api/incidents/{inc_id}/mission", json={"action": "on_scene"}, headers=alpha).status_code == 409
    assert c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "resolve", "note": "Skipping stages", "confirm_resolution": True},
        headers=alpha,
    ).status_code == 409

    # Move En Route, cannot resolve without On Scene
    assert c.post(f"/api/incidents/{inc_id}/mission", json={"action": "en_route"}, headers=alpha).status_code == 200
    assert c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "resolve", "note": "Skipping on_scene", "confirm_resolution": True},
        headers=alpha,
    ).status_code == 409

    # Complete mission
    assert c.post(f"/api/incidents/{inc_id}/mission", json={"action": "on_scene"}, headers=alpha).status_code == 200
    assert c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "resolve", "note": "Incident closed.", "confirm_resolution": True},
        headers=alpha,
    ).status_code == 200

    # Resolved mission rejects all further mutations
    for action_payload in [
        {"action": "acknowledge"},
        {"action": "en_route"},
        {"action": "on_scene"},
        {"action": "progress_note", "note": "Late note after resolution"},
        {"action": "resolve", "note": "Double resolve", "confirm_resolution": True},
    ]:
        resp = c.post(f"/api/incidents/{inc_id}/mission", json=action_payload, headers=alpha)
        assert resp.status_code == 409


def test_duplicate_prevention_and_idempotent_retry_sync(client):
    c, _ = client
    citizen = _login(c, "citizen@floodiq.demo", "Citizen@123")
    auth = _login(c, "authority@floodiq.demo", "Authority@123")
    alpha = _login(c, "alpha@floodiq.demo", "Team@123")

    inc_id = _create_and_dispatch(c, citizen, auth, team_id="wrt_01")

    # Retry acknowledgement with SAME client_update_id -> idempotent 200 without duplicate timeline row
    ack_key = "upd_ack_retry_001"
    first_ack = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "acknowledge", "client_update_id": ack_key},
        headers=alpha,
    )
    assert first_ack.status_code == 200
    tl_len_after_first = len(first_ack.json()["timeline"])

    replay_ack = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "acknowledge", "client_update_id": ack_key},
        headers=alpha,
    )
    assert replay_ack.status_code == 200
    assert len(replay_ack.json()["timeline"]) == tl_len_after_first

    # Distinct duplicate acknowledge -> rejected with 409
    dup_ack = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "acknowledge", "client_update_id": "upd_ack_second_different"},
        headers=alpha,
    )
    assert dup_ack.status_code == 409

    # Field note idempotency vs duplicate consecutive rejection
    note_key = "upd_note_retry_001"
    r_note = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "progress_note", "note": "Waiting on barricades.", "client_update_id": note_key},
        headers=alpha,
    )
    assert r_note.status_code == 200
    tl_after_note = len(r_note.json()["timeline"])

    # Exact retry with same client_update_id -> idempotent 200
    r_note_retry = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "progress_note", "note": "Waiting on barricades.", "client_update_id": note_key},
        headers=alpha,
    )
    assert r_note_retry.status_code == 200
    assert len(r_note_retry.json()["timeline"]) == tl_after_note

    # Different submission with identical consecutive note -> rejected with 409
    r_note_dup = c.post(
        f"/api/incidents/{inc_id}/mission",
        json={"action": "progress_note", "note": "Waiting on barricades."},
        headers=alpha,
    )
    assert r_note_dup.status_code == 409


def test_schema_migration_preserves_existing_incidents_and_enables_en_route(tmp_path):
    """Simulate an older DB missing 'En Route' in CHECK constraint and milestone columns."""
    db_file = str(tmp_path / "legacy_upgrade.db")
    conn = sqlite3.connect(db_file)
    conn.executescript(
        """
        CREATE TABLE zones (
            zone_id TEXT PRIMARY KEY, zone_name TEXT NOT NULL, latitude REAL NOT NULL,
            longitude REAL NOT NULL, drainage_score REAL NOT NULL, low_lying_score REAL NOT NULL,
            description TEXT DEFAULT ''
        );
        CREATE TABLE response_teams (
            team_id TEXT PRIMARY KEY, team_name TEXT NOT NULL, specialty TEXT NOT NULL,
            base_zone TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL,
            status TEXT NOT NULL DEFAULT 'Available', current_incident_id TEXT DEFAULT NULL
        );
        CREATE TABLE incidents (
            incident_id TEXT PRIMARY KEY,
            zone_id TEXT NOT NULL,
            description TEXT NOT NULL,
            location_text TEXT NOT NULL DEFAULT '',
            reported_category TEXT NOT NULL DEFAULT 'Other',
            people_affected INTEGER NOT NULL DEFAULT 0,
            ai_category TEXT DEFAULT NULL,
            ai_urgency TEXT DEFAULT NULL,
            vulnerable_flag INTEGER DEFAULT 0,
            vulnerable_group TEXT DEFAULT 'None reported',
            stranded INTEGER DEFAULT 0,
            unable_to_evacuate INTEGER DEFAULT 0,
            immediate_hazard INTEGER DEFAULT 0,
            ai_rationale TEXT DEFAULT '',
            triage_mode TEXT DEFAULT NULL,
            priority_score REAL DEFAULT 0,
            operator_priority REAL DEFAULT NULL,
            status TEXT NOT NULL DEFAULT 'New'
                CHECK(status IN ('New', 'Triaged', 'In Review', 'Team Assigned', 'Acknowledged', 'In Progress', 'Resolved')),
            assigned_team_id TEXT DEFAULT NULL,
            created_by_user_id TEXT DEFAULT NULL,
            reporter_type TEXT NOT NULL DEFAULT 'guest',
            tracking_code TEXT DEFAULT NULL,
            photo_data_url TEXT DEFAULT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        INSERT INTO zones VALUES ('begumpet', 'Begumpet', 17.44, 78.46, 0.5, 0.5, 'test');
        INSERT INTO response_teams VALUES ('wrt_01', 'Alpha Rescue', 'Water Rescue', 'begumpet', 17.44, 78.46, 'Assigned', 'INC-OLD-01');
        INSERT INTO incidents (
            incident_id, zone_id, description, location_text, status, assigned_team_id,
            created_by_user_id, tracking_code, created_at, updated_at
        ) VALUES (
            'INC-OLD-01', 'begumpet', 'Legacy incident preserved across migration.',
            'Main Rd', 'Acknowledged', 'wrt_01', 'usr_cit_01', 'TRK-OLD1',
            '2026-11-01T10:00:00Z', '2026-11-01T10:05:00Z'
        );
        """
    )
    conn.commit()
    conn.close()

    database.init_db(db_file)
    inc = database.get_incident("INC-OLD-01", db_path=db_file)
    assert inc is not None
    assert inc["tracking_code"] == "TRK-OLD1"
    assert inc["created_by_user_id"] == "usr_cit_01"

    updated = database.execute_mission_action(
        "INC-OLD-01",
        "en_route",
        team_id="wrt_01",
        note="Upgraded schema allows En Route transition.",
        db_path=db_file,
    )
    assert updated["status"] == "En Route"
    assert updated["en_route_at"] is not None
