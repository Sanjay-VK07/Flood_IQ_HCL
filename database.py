"""
FloodIQ — Database Module

Handles all SQLite database operations: initialization, seeding, CRUD for zones,
incidents, response teams, and incident updates. Uses parameterized queries and
foreign-key constraints throughout. Thread-safe via check_same_thread=False.

All business logic consumers should use the functions exported here rather than
writing raw SQL.
"""

from __future__ import annotations

import hashlib
import json
import secrets
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from config import (
    DATABASE_PATH,
    INCIDENT_STATUSES,
    STATUS_TRANSITIONS,
    ZONES_DATA_PATH,
    SEED_DATA_PATH,
)


# ---------------------------------------------------------------------------
# Connection helper
# ---------------------------------------------------------------------------

def _get_connection(db_path: str | None = None) -> sqlite3.Connection:
    """Return a connection with foreign keys enabled and Row factory."""
    path = db_path or DATABASE_PATH
    if path != ":memory:":
        Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


# ---------------------------------------------------------------------------
# Schema creation
# ---------------------------------------------------------------------------

_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS zones (
    zone_id      TEXT PRIMARY KEY,
    zone_name    TEXT NOT NULL,
    latitude     REAL NOT NULL,
    longitude    REAL NOT NULL,
    drainage_score  INTEGER NOT NULL CHECK(drainage_score BETWEEN 0 AND 100),
    low_lying_score INTEGER NOT NULL CHECK(low_lying_score BETWEEN 0 AND 100),
    description  TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS response_teams (
    team_id     TEXT PRIMARY KEY,
    team_name   TEXT NOT NULL,
    specialty   TEXT NOT NULL,
    base_zone   TEXT NOT NULL,
    latitude    REAL NOT NULL,
    longitude   REAL NOT NULL,
    status      TEXT NOT NULL DEFAULT 'Available'
        CHECK(status IN ('Available', 'Assigned', 'Unavailable')),
    current_incident_id TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS incidents (
    incident_id         TEXT PRIMARY KEY,
    zone_id             TEXT NOT NULL REFERENCES zones(zone_id),
    description         TEXT NOT NULL,
    location_text       TEXT NOT NULL DEFAULT '',
    reported_category   TEXT NOT NULL DEFAULT 'Other',
    request_type        TEXT NOT NULL DEFAULT 'emergency'
        CHECK(request_type IN ('emergency', 'civic')),
    reported_urgency    TEXT DEFAULT NULL
        CHECK(reported_urgency IS NULL OR reported_urgency IN ('Critical', 'High', 'Medium', 'Low')),
    people_affected     INTEGER NOT NULL DEFAULT 0,

    -- AI triage fields
    ai_category         TEXT DEFAULT NULL,
    ai_urgency          TEXT DEFAULT NULL,
    vulnerable_flag     INTEGER DEFAULT 0,
    vulnerable_group    TEXT DEFAULT 'None reported',
    stranded            INTEGER DEFAULT 0,
    unable_to_evacuate  INTEGER DEFAULT 0,
    immediate_hazard    INTEGER DEFAULT 0,
    ai_rationale        TEXT DEFAULT '',
    triage_mode         TEXT DEFAULT NULL
        CHECK(triage_mode IS NULL OR triage_mode IN ('groq', 'rule_based', 'seeded')),

    -- Priority
    priority_score      REAL DEFAULT 0,
    operator_priority   REAL DEFAULT NULL,

    -- Workflow
    status              TEXT NOT NULL DEFAULT 'New'
        CHECK(status IN ('New', 'Triaged', 'In Review', 'Team Assigned', 'Acknowledged', 'En Route', 'In Progress', 'Resolved')),
    assigned_team_id    TEXT DEFAULT NULL REFERENCES response_teams(team_id),

    -- Multi-role ownership & guest tracking
    created_by_user_id  TEXT DEFAULT NULL,
    reporter_type       TEXT NOT NULL DEFAULT 'guest' CHECK(reporter_type IN ('authenticated', 'guest', 'seeded')),
    tracking_code       TEXT DEFAULT NULL,
    photo_data_url      TEXT DEFAULT NULL,
    client_report_id    TEXT DEFAULT NULL,

    -- Timestamps & mission lifecycle milestones
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL,
    acknowledged_at     TEXT DEFAULT NULL,
    en_route_at         TEXT DEFAULT NULL,
    on_scene_at         TEXT DEFAULT NULL,
    resolved_at         TEXT DEFAULT NULL,
    resolution_note     TEXT DEFAULT NULL,
    latitude            REAL DEFAULT NULL,
    longitude           REAL DEFAULT NULL,
    report_language     TEXT NOT NULL DEFAULT 'en' CHECK(report_language IN ('en', 'hi', 'te')),
    voice_audio_path    TEXT DEFAULT NULL,
    voice_audio_mime    TEXT DEFAULT NULL,
    voice_duration_sec  REAL DEFAULT NULL,
    voice_size_bytes    INTEGER DEFAULT NULL,
    voice_transcript    TEXT DEFAULT NULL,
    voice_transcript_status TEXT DEFAULT NULL,
    voice_transcript_confidence REAL DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS users (
    user_id         TEXT PRIMARY KEY,
    email           TEXT NOT NULL UNIQUE,
    full_name       TEXT NOT NULL,
    role            TEXT NOT NULL CHECK(role IN ('citizen', 'authority', 'response_team')),
    team_id         TEXT DEFAULT NULL REFERENCES response_teams(team_id),
    password_hash   TEXT NOT NULL,
    created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS incident_updates (
    update_id        TEXT PRIMARY KEY,
    incident_id      TEXT NOT NULL REFERENCES incidents(incident_id),
    old_status       TEXT,
    new_status       TEXT,
    assigned_team_id TEXT DEFAULT NULL,
    note             TEXT DEFAULT '',
    update_type      TEXT NOT NULL DEFAULT 'status_change',
    client_update_id TEXT DEFAULT NULL,
    updated_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS advisories (
    advisory_id   TEXT PRIMARY KEY,
    zone_id       TEXT NOT NULL DEFAULT 'all',
    severity      TEXT NOT NULL DEFAULT 'Advisory'
        CHECK(severity IN ('Emergency', 'Warning', 'Advisory')),
    title         TEXT NOT NULL,
    message       TEXT NOT NULL,
    active        INTEGER NOT NULL DEFAULT 1,
    created_by    TEXT DEFAULT NULL,
    created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS zone_risk_state (
    zone_id         TEXT PRIMARY KEY REFERENCES zones(zone_id),
    last_risk_level TEXT NOT NULL CHECK(last_risk_level IN ('Low', 'Moderate', 'High', 'Critical')),
    updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS preparedness_checklists (
    checklist_id    TEXT PRIMARY KEY,
    zone_id         TEXT NOT NULL REFERENCES zones(zone_id),
    triggered_from  TEXT NOT NULL,
    triggered_to    TEXT NOT NULL CHECK(triggered_to IN ('Low', 'Moderate', 'High', 'Critical')),
    trigger_source  TEXT NOT NULL,
    rainfall_mm     REAL NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS preparedness_actions (
    action_id       TEXT PRIMARY KEY,
    checklist_id    TEXT NOT NULL REFERENCES preparedness_checklists(checklist_id),
    zone_id         TEXT NOT NULL REFERENCES zones(zone_id),
    action_text     TEXT NOT NULL,
    reason          TEXT NOT NULL DEFAULT '',
    completed       INTEGER NOT NULL DEFAULT 0,
    completed_by    TEXT DEFAULT NULL,
    completed_at    TEXT DEFAULT NULL
);

-- No-tower relay packets (SMS / LoRa mesh / satellite store-and-forward).
CREATE TABLE IF NOT EXISTS relay_packets (
    packet_id          TEXT PRIMARY KEY,
    hazard             TEXT NOT NULL DEFAULT 'flood',
    transport          TEXT NOT NULL DEFAULT 'sms',
    zone_id            TEXT DEFAULT NULL,
    reported_category  TEXT DEFAULT NULL,
    urgency            TEXT DEFAULT NULL,
    latitude           REAL DEFAULT NULL,
    longitude          REAL DEFAULT NULL,
    people_affected    INTEGER DEFAULT 0,
    message            TEXT DEFAULT '',
    hops               INTEGER DEFAULT 0,
    raw_packet         TEXT NOT NULL,
    incident_id        TEXT DEFAULT NULL,
    status             TEXT NOT NULL DEFAULT 'received',
    received_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_relay_received_at ON relay_packets(received_at DESC);
CREATE TABLE IF NOT EXISTS prediction_history (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    zone_id              TEXT NOT NULL REFERENCES zones(zone_id),
    model_name           TEXT NOT NULL,
    forecast_horizon     TEXT NOT NULL,
    flood_probability    REAL NOT NULL,
    risk_category        TEXT NOT NULL CHECK(risk_category IN ('Low', 'Moderate', 'High', 'Critical')),
    rainfall_1h          REAL,
    rainfall_3h          REAL,
    rainfall_6h          REAL,
    rainfall_24h         REAL,
    rainfall_72h         REAL,
    soil_moisture        REAL,
    elevation_m          REAL,
    contributing_factors TEXT,
    created_at           TEXT NOT NULL
);
"""


def _hash_password_pbkdf2(password: str) -> str:
    salt_hex = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_hex.encode("utf-8"), 120_000)
    return f"pbkdf2_sha256${salt_hex}${dk.hex()}"


def _migrate_schema(conn: sqlite3.Connection) -> None:
    """Safely upgrade existing tables if missing multi-role, voice, or mission lifecycle columns/statuses."""
    # Ensure incident_updates has additive lifecycle columns even when incidents doesn't rebuild.
    updates_row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='incident_updates'"
    ).fetchone()
    if updates_row:
        update_cols = {r[1] for r in conn.execute("PRAGMA table_info(incident_updates)").fetchall()}
        if "update_type" not in update_cols:
            conn.execute(
                "ALTER TABLE incident_updates ADD COLUMN update_type TEXT NOT NULL DEFAULT 'status_change'"
            )
        if "client_update_id" not in update_cols:
            conn.execute(
                "ALTER TABLE incident_updates ADD COLUMN client_update_id TEXT DEFAULT NULL"
            )

    row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='incidents'"
    ).fetchone()
    if not row:
        return
    table_sql = row[0] or ""
    cols = {r[1] for r in conn.execute("PRAGMA table_info(incidents)").fetchall()}
    # Rebuild when multi-role columns or Acknowledged/En Route statuses are missing, or when
    # the stale no-op triage_mode CHECK (which listed 'ai'/'fallback' and NULL in the
    # IN list) is still present and needs tightening to the real written values.
    stale_triage_check = "'ai'" in table_sql or "'fallback'" in table_sql
    needs_rebuild = (
        ("created_by_user_id" not in cols)
        or ("'Acknowledged'" not in table_sql)
        or ("'En Route'" not in table_sql)
        or stale_triage_check
    )
    if not needs_rebuild:
        # Lightweight additive migrations for already-conforming DBs.
        if "request_type" not in cols:
            conn.execute(
                "ALTER TABLE incidents ADD COLUMN request_type TEXT NOT NULL DEFAULT 'emergency'"
            )
        if "reported_urgency" not in cols:
            conn.execute(
                "ALTER TABLE incidents ADD COLUMN reported_urgency TEXT DEFAULT NULL "
                "CHECK(reported_urgency IS NULL OR reported_urgency IN ('Critical', 'High', 'Medium', 'Low'))"
            )
        if "client_report_id" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN client_report_id TEXT DEFAULT NULL")
        if "acknowledged_at" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN acknowledged_at TEXT DEFAULT NULL")
        if "en_route_at" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN en_route_at TEXT DEFAULT NULL")
        if "on_scene_at" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN on_scene_at TEXT DEFAULT NULL")
        if "resolved_at" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN resolved_at TEXT DEFAULT NULL")
        if "resolution_note" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN resolution_note TEXT DEFAULT NULL")
        if "latitude" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN latitude REAL DEFAULT NULL")
        if "longitude" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN longitude REAL DEFAULT NULL")
        if "report_language" not in cols:
            conn.execute(
                "ALTER TABLE incidents ADD COLUMN report_language TEXT NOT NULL DEFAULT 'en'"
            )
        if "voice_audio_path" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN voice_audio_path TEXT DEFAULT NULL")
        if "voice_audio_mime" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN voice_audio_mime TEXT DEFAULT NULL")
        if "voice_duration_sec" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN voice_duration_sec REAL DEFAULT NULL")
        if "voice_size_bytes" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN voice_size_bytes INTEGER DEFAULT NULL")
        if "voice_transcript" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN voice_transcript TEXT DEFAULT NULL")
        if "voice_transcript_status" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN voice_transcript_status TEXT DEFAULT NULL")
        if "voice_transcript_confidence" not in cols:
            conn.execute("ALTER TABLE incidents ADD COLUMN voice_transcript_confidence REAL DEFAULT NULL")
        return

    conn.execute("PRAGMA foreign_keys = OFF")
    conn.execute(
        """CREATE TABLE incidents_new (
            incident_id         TEXT PRIMARY KEY,
            zone_id             TEXT NOT NULL REFERENCES zones(zone_id),
            description         TEXT NOT NULL,
            location_text       TEXT NOT NULL DEFAULT '',
            reported_category   TEXT NOT NULL DEFAULT 'Other',
            request_type        TEXT NOT NULL DEFAULT 'emergency'
                CHECK(request_type IN ('emergency', 'civic')),
            reported_urgency    TEXT DEFAULT NULL
                CHECK(reported_urgency IS NULL OR reported_urgency IN ('Critical', 'High', 'Medium', 'Low')),
            people_affected     INTEGER NOT NULL DEFAULT 0,
            ai_category         TEXT DEFAULT NULL,
            ai_urgency          TEXT DEFAULT NULL,
            vulnerable_flag     INTEGER DEFAULT 0,
            vulnerable_group    TEXT DEFAULT 'None reported',
            stranded            INTEGER DEFAULT 0,
            unable_to_evacuate  INTEGER DEFAULT 0,
            immediate_hazard    INTEGER DEFAULT 0,
            ai_rationale        TEXT DEFAULT '',
            triage_mode         TEXT DEFAULT NULL
                CHECK(triage_mode IS NULL OR triage_mode IN ('groq', 'rule_based', 'seeded')),
            priority_score      REAL DEFAULT 0,
            operator_priority   REAL DEFAULT NULL,
            status              TEXT NOT NULL DEFAULT 'New'
                CHECK(status IN ('New', 'Triaged', 'In Review', 'Team Assigned', 'Acknowledged', 'En Route', 'In Progress', 'Resolved')),
            assigned_team_id    TEXT DEFAULT NULL REFERENCES response_teams(team_id),
            created_by_user_id  TEXT DEFAULT NULL,
            reporter_type       TEXT NOT NULL DEFAULT 'guest' CHECK(reporter_type IN ('authenticated', 'guest', 'seeded')),
            tracking_code       TEXT DEFAULT NULL,
            photo_data_url      TEXT DEFAULT NULL,
            client_report_id    TEXT DEFAULT NULL,
            created_at          TEXT NOT NULL,
            updated_at          TEXT NOT NULL,
            acknowledged_at     TEXT DEFAULT NULL,
            en_route_at         TEXT DEFAULT NULL,
            on_scene_at         TEXT DEFAULT NULL,
            resolved_at         TEXT DEFAULT NULL,
            resolution_note     TEXT DEFAULT NULL,
            latitude            REAL DEFAULT NULL,
            longitude           REAL DEFAULT NULL,
            report_language     TEXT NOT NULL DEFAULT 'en' CHECK(report_language IN ('en', 'hi', 'te')),
            voice_audio_path    TEXT DEFAULT NULL,
            voice_audio_mime    TEXT DEFAULT NULL,
            voice_duration_sec  REAL DEFAULT NULL,
            voice_size_bytes    INTEGER DEFAULT NULL,
            voice_transcript    TEXT DEFAULT NULL,
            voice_transcript_status TEXT DEFAULT NULL,
            voice_transcript_confidence REAL DEFAULT NULL
        )"""
    )
    triage_expr = (
        "CASE "
        "WHEN triage_mode IN ('groq', 'rule_based', 'seeded') THEN triage_mode "
        "WHEN triage_mode = 'ai' THEN 'groq' "
        "WHEN triage_mode = 'fallback' THEN 'rule_based' "
        "ELSE NULL END"
    )
    copy_cols = [
        ("incident_id", "incident_id"),
        ("zone_id", "zone_id"),
        ("description", "description"),
        ("location_text", "location_text"),
        ("reported_category", "reported_category"),
        ("request_type", "request_type" if "request_type" in cols else "'emergency'"),
        ("reported_urgency", "reported_urgency" if "reported_urgency" in cols else "NULL"),
        ("people_affected", "people_affected"),
        ("ai_category", "ai_category"),
        ("ai_urgency", "ai_urgency"),
        ("vulnerable_flag", "vulnerable_flag"),
        ("vulnerable_group", "vulnerable_group"),
        ("stranded", "stranded"),
        ("unable_to_evacuate", "unable_to_evacuate"),
        ("immediate_hazard", "immediate_hazard"),
        ("ai_rationale", "ai_rationale"),
        ("triage_mode", triage_expr),
        ("priority_score", "priority_score"),
        ("operator_priority", "operator_priority"),
        ("status", "status"),
        ("assigned_team_id", "assigned_team_id"),
        ("created_by_user_id", "created_by_user_id" if "created_by_user_id" in cols else "NULL"),
        ("reporter_type", "reporter_type" if "reporter_type" in cols else "'seeded'"),
        ("tracking_code", "tracking_code" if "tracking_code" in cols else "NULL"),
        ("photo_data_url", "photo_data_url" if "photo_data_url" in cols else "NULL"),
        ("client_report_id", "client_report_id" if "client_report_id" in cols else "NULL"),
        ("created_at", "created_at"),
        ("updated_at", "updated_at"),
        ("acknowledged_at", "acknowledged_at" if "acknowledged_at" in cols else "NULL"),
        ("en_route_at", "en_route_at" if "en_route_at" in cols else "NULL"),
        ("on_scene_at", "on_scene_at" if "on_scene_at" in cols else "NULL"),
        ("resolved_at", "resolved_at" if "resolved_at" in cols else "NULL"),
        ("resolution_note", "resolution_note" if "resolution_note" in cols else "NULL"),
        ("latitude", "latitude" if "latitude" in cols else "NULL"),
        ("longitude", "longitude" if "longitude" in cols else "NULL"),
        ("report_language", "report_language" if "report_language" in cols else "'en'"),
        ("voice_audio_path", "voice_audio_path" if "voice_audio_path" in cols else "NULL"),
        ("voice_audio_mime", "voice_audio_mime" if "voice_audio_mime" in cols else "NULL"),
        ("voice_duration_sec", "voice_duration_sec" if "voice_duration_sec" in cols else "NULL"),
        ("voice_size_bytes", "voice_size_bytes" if "voice_size_bytes" in cols else "NULL"),
        ("voice_transcript", "voice_transcript" if "voice_transcript" in cols else "NULL"),
        ("voice_transcript_status", "voice_transcript_status" if "voice_transcript_status" in cols else "NULL"),
        ("voice_transcript_confidence", "voice_transcript_confidence" if "voice_transcript_confidence" in cols else "NULL"),
    ]
    dest_list = ", ".join(dest for dest, _ in copy_cols)
    src_list = ", ".join(src for _, src in copy_cols)
    conn.execute(f"INSERT INTO incidents_new ({dest_list}) SELECT {src_list} FROM incidents")
    conn.execute("DROP TABLE incidents")
    conn.execute("ALTER TABLE incidents_new RENAME TO incidents")
    conn.execute("PRAGMA foreign_keys = ON")


# ---------------------------------------------------------------------------
# Initialization & seeding
# ---------------------------------------------------------------------------

def init_db(db_path: str | None = None) -> None:
    """Create tables (idempotent), migrate existing schema safely, and seed data if empty."""
    conn = _get_connection(db_path)
    try:
        conn.executescript(_SCHEMA_SQL)
        _migrate_schema(conn)
        # Idempotency for offline-queued reports and mission updates.
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_incidents_client_report_id "
            "ON incidents(client_report_id) WHERE client_report_id IS NOT NULL"
        )
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_incident_updates_client_update_id "
            "ON incident_updates(client_update_id) WHERE client_update_id IS NOT NULL"
        )
        _seed_if_empty(conn)
        _ensure_civic_teams_and_users(conn)
        conn.commit()
    finally:
        conn.close()


def _seed_if_empty(conn: sqlite3.Connection) -> None:
    """Seed zones, teams, and demo incidents only if the tables are empty."""
    # Seed zones
    zone_count = conn.execute("SELECT COUNT(*) FROM zones").fetchone()[0]
    if zone_count == 0:
        zones = _load_json(ZONES_DATA_PATH)
        for z in zones:
            conn.execute(
                """INSERT INTO zones
                   (zone_id, zone_name, latitude, longitude, drainage_score, low_lying_score, description)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (z["zone_id"], z["zone_name"], z["latitude"], z["longitude"],
                 z["drainage_score"], z["low_lying_score"], z["description"]),
            )

    # Seed response teams
    team_count = conn.execute("SELECT COUNT(*) FROM response_teams").fetchone()[0]
    if team_count == 0:
        seed = _load_json(SEED_DATA_PATH)
        for t in seed["response_teams"]:
            conn.execute(
                """INSERT INTO response_teams
                   (team_id, team_name, specialty, base_zone, latitude, longitude, status)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (t["team_id"], t["team_name"], t["specialty"], t["base_zone"],
                 t["latitude"], t["longitude"], t["status"]),
            )

    # Seed demo users (idempotent)
    user_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    if user_count == 0:
        now_u = _now_iso()
        demo_users = [
            ("usr_cit_01", "citizen@floodiq.demo", "Asha Reddy", "citizen", None, "Citizen@123"),
            ("usr_cit_02", "citizen2@floodiq.demo", "Vikram Rao", "citizen", None, "Citizen@123"),
            ("usr_auth_01", "authority@floodiq.demo", "Duty Officer Verma", "authority", None, "Authority@123"),
            ("usr_team_wrt02", "bravo@floodiq.demo", "Water Rescue Bravo Lead", "response_team", "wrt_02", "Team@123"),
            ("usr_team_wrt01", "alpha@floodiq.demo", "Water Rescue Alpha Lead", "response_team", "wrt_01", "Team@123"),
        ]
        for uid, email, name, role, team_id, pwd in demo_users:
            conn.execute(
                """INSERT INTO users (user_id, email, full_name, role, team_id, password_hash, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (uid, email, name, role, team_id, _hash_password_pbkdf2(pwd), now_u),
            )

    # Seed demo incidents
    incident_count = conn.execute("SELECT COUNT(*) FROM incidents").fetchone()[0]
    if incident_count == 0:
        seed = _load_json(SEED_DATA_PATH)
        now = _now_iso()
        for idx, inc in enumerate(seed.get("demo_incidents", [])):
            inc_id = _generate_incident_id()
            owner_id = "usr_cit_01" if idx == 0 else "usr_cit_02"
            trk_code = _generate_tracking_code()
            conn.execute(
                """INSERT INTO incidents
                   (incident_id, zone_id, description, location_text, reported_category,
                    people_affected, ai_category, ai_urgency, vulnerable_flag,
                    vulnerable_group, stranded, unable_to_evacuate, immediate_hazard,
                    ai_rationale, triage_mode, priority_score,                     status,
                    request_type, created_by_user_id, reporter_type, tracking_code, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (inc_id, inc["zone_id"], inc["description"], inc["location_text"],
                 inc["reported_category"], inc["people_affected"],
                 inc["ai_category"], inc["ai_urgency"],
                 1 if inc.get("vulnerable_flag") else 0,
                 inc.get("vulnerable_group", "None reported"),
                 1 if inc.get("stranded") else 0,
                 1 if inc.get("unable_to_evacuate") else 0,
                 1 if inc.get("immediate_hazard") else 0,
                 inc.get("ai_rationale", ""),
                 inc.get("triage_mode", "seeded"),
                 inc.get("priority_score", 0),
                 inc.get("status", "Triaged"),
                 inc.get("request_type", "emergency"),
                 owner_id, "seeded", trk_code, now, now),
            )
            # Record initial triage update
            conn.execute(
                """INSERT INTO incident_updates
                   (update_id, incident_id, old_status, new_status, note, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (_generate_update_id(), inc_id, "New", inc.get("status", "Triaged"),
                 "Seeded demo incident — pre-triaged for demonstration", now),
            )


def _ensure_civic_teams_and_users(conn: sqlite3.Connection) -> None:
    """Idempotently add municipal maintenance crews and their demo logins.

    Runs on every startup so databases created before the civic extension pick
    up the new teams without a destructive reseed.
    """
    seed = _load_json(SEED_DATA_PATH)
    for t in seed.get("response_teams", []):
        conn.execute(
            """INSERT OR IGNORE INTO response_teams
               (team_id, team_name, specialty, base_zone, latitude, longitude, status)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (t["team_id"], t["team_name"], t["specialty"], t["base_zone"],
             t["latitude"], t["longitude"], t.get("status", "Available")),
        )

    municipal_users = [
        ("usr_team_tree01", "trees@floodiq.demo", "Tree Clearing Crew Lead", "mnt_tree_01"),
        ("usr_team_drain01", "drain@floodiq.demo", "Drainage Crew Lead", "mnt_drain_01"),
        ("usr_team_road01", "roads@floodiq.demo", "Road Maintenance Lead", "mnt_road_01"),
        ("usr_team_elec01", "electrical@floodiq.demo", "Electrical Crew Lead", "mnt_elec_01"),
    ]
    now_u = _now_iso()
    for uid, email, name, team_id in municipal_users:
        exists = conn.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone()
        if exists:
            continue
        conn.execute(
            """INSERT INTO users (user_id, email, full_name, role, team_id, password_hash, created_at)
               VALUES (?, ?, ?, 'response_team', ?, ?, ?)""",
            (uid, email, name, team_id, _hash_password_pbkdf2("Team@123"), now_u),
        )


# ---------------------------------------------------------------------------
# Zones
# ---------------------------------------------------------------------------

def get_zones(db_path: str | None = None) -> list[dict]:
    """Return all zones as a list of dicts."""
    conn = _get_connection(db_path)
    try:
        rows = conn.execute("SELECT * FROM zones ORDER BY zone_name").fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Incidents
# ---------------------------------------------------------------------------

def create_incident(payload: dict, db_path: str | None = None) -> str:
    """
    Insert a new incident. Returns the generated incident_id.

    Required payload keys: zone_id, description
    Optional: location_text, reported_category, people_affected, created_by_user_id,
              reporter_type, tracking_code, photo_data_url, and all AI triage fields.
    """
    conn = _get_connection(db_path)
    inc_id = _generate_incident_id()
    now = _now_iso()
    trk_code = payload.get("tracking_code") or _generate_tracking_code()
    reporter_type = payload.get("reporter_type") or (
        "authenticated" if payload.get("created_by_user_id") else "guest"
    )
    try:
        conn.execute(
            """INSERT INTO incidents
               (incident_id, zone_id, description, location_text, reported_category,
                request_type,
                reported_urgency, people_affected, ai_category, ai_urgency, vulnerable_flag,
                vulnerable_group, stranded, unable_to_evacuate, immediate_hazard,
                ai_rationale, triage_mode, priority_score, operator_priority,
                status, assigned_team_id, created_by_user_id, reporter_type,
                tracking_code, photo_data_url, client_report_id, created_at, updated_at,
                latitude, longitude, report_language, voice_audio_path, voice_audio_mime,
                voice_duration_sec, voice_size_bytes, voice_transcript,
                voice_transcript_status, voice_transcript_confidence)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                inc_id,
                payload["zone_id"],
                payload["description"],
                payload.get("location_text", ""),
                payload.get("reported_category", "Other"),
                payload.get("request_type", "emergency"),
                payload.get("reported_urgency"),
                payload.get("people_affected", 0),
                payload.get("ai_category"),
                payload.get("ai_urgency"),
                1 if payload.get("vulnerable_flag") else 0,
                payload.get("vulnerable_group", "None reported"),
                1 if payload.get("stranded") else 0,
                1 if payload.get("unable_to_evacuate") else 0,
                1 if payload.get("immediate_hazard") else 0,
                payload.get("ai_rationale", ""),
                payload.get("triage_mode"),
                payload.get("priority_score", 0),
                payload.get("operator_priority"),
                payload.get("status", "New"),
                payload.get("assigned_team_id"),
                payload.get("created_by_user_id"),
                reporter_type,
                trk_code,
                payload.get("photo_data_url"),
                payload.get("client_report_id"),
                now,
                now,
                payload.get("latitude"),
                payload.get("longitude"),
                payload.get("report_language", "en"),
                payload.get("voice_audio_path"),
                payload.get("voice_audio_mime"),
                payload.get("voice_duration_sec"),
                payload.get("voice_size_bytes"),
                payload.get("voice_transcript"),
                payload.get("voice_transcript_status"),
                payload.get("voice_transcript_confidence"),
            ),
        )
        # Record creation update
        conn.execute(
            """INSERT INTO incident_updates
               (update_id, incident_id, old_status, new_status, note, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (_generate_update_id(), inc_id, None, payload.get("status", "New"),
             "Incident created", now),
        )
        conn.commit()
        return inc_id
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def list_incidents(filters: dict | None = None, db_path: str | None = None) -> list[dict]:
    """
    List incidents, optionally filtered.

    Supported filters:
      - status (str): exact match
      - zone_id (str): exact match
      - min_priority (float): priority_score >= value

    Results are ordered by priority_score descending (critical first).
    """
    conn = _get_connection(db_path)
    try:
        query = "SELECT * FROM incidents WHERE 1=1"
        params: list[Any] = []

        if filters:
            if "status" in filters:
                query += " AND status = ?"
                params.append(filters["status"])
            if "zone_id" in filters:
                query += " AND zone_id = ?"
                params.append(filters["zone_id"])
            if "request_type" in filters:
                query += " AND request_type = ?"
                params.append(filters["request_type"])
            if "min_priority" in filters:
                query += " AND priority_score >= ?"
                params.append(filters["min_priority"])

        query += " ORDER BY priority_score DESC, created_at ASC"

        rows = conn.execute(query, params).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def get_incident(incident_id: str, db_path: str | None = None) -> Optional[dict]:
    """Return a single incident by ID, or None."""
    conn = _get_connection(db_path)
    try:
        row = conn.execute(
            "SELECT * FROM incidents WHERE incident_id = ?", (incident_id,)
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def update_incident_workflow(
    incident_id: str,
    new_status: str,
    assigned_team_id: str | None = None,
    note: str | None = None,
    operator_priority: float | None = None,
    db_path: str | None = None,
    allow_auto_review: bool = False,
    client_update_id: str | None = None,
) -> dict:
    """
    Advance an incident through the workflow. Returns the updated incident dict.

    Validates:
    - Incident exists.
    - Status transition is allowed.
    - If assigning a team: team must be Available and not assigned elsewhere.
    - Duplicate assignment is prevented via BEGIN IMMEDIATE transaction.

    On Team Assigned: marks the team as Assigned (and atomically records
    Triaged -> In Review first when allow_auto_review=True).
    On Resolved: releases the assigned team back to Available.
    """
    clean_client_id = client_update_id.strip() if client_update_id and client_update_id.strip() else None
    conn = _get_connection(db_path)
    try:
        conn.execute("BEGIN IMMEDIATE")
        # Fetch current incident
        row = conn.execute(
            "SELECT * FROM incidents WHERE incident_id = ?", (incident_id,)
        ).fetchone()
        if not row:
            raise ValueError(f"Incident {incident_id} not found")

        if clean_client_id:
            dup = conn.execute(
                "SELECT update_id FROM incident_updates WHERE incident_id = ? AND client_update_id = ?",
                (incident_id, clean_client_id),
            ).fetchone()
            if dup:
                conn.commit()
                return dict(row)

        current = dict(row)
        old_status = current["status"]
        now = _now_iso()

        # Atomic auto-review when approving dispatch directly from Triaged
        if new_status == "Team Assigned" and old_status == "Triaged" and allow_auto_review:
            conn.execute(
                "UPDATE incidents SET status = 'In Review', updated_at = ? WHERE incident_id = ?",
                (now, incident_id),
            )
            conn.execute(
                """INSERT INTO incident_updates
                   (update_id, incident_id, old_status, new_status,
                    assigned_team_id, note, update_type, client_update_id, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (_generate_update_id(), incident_id, "Triaged", "In Review",
                 None, "Operator reviewed incident for dispatch.", "status_change", None, now),
            )
            old_status = "In Review"

        # Validate transition
        allowed = STATUS_TRANSITIONS.get(old_status, [])
        if new_status not in allowed:
            raise ValueError(
                f"Cannot transition from '{old_status}' to '{new_status}'. "
                f"Allowed: {allowed}"
            )

        update_note = (note or "").strip() or f"Status changed: {old_status} → {new_status}"

        # Handle team assignment
        if new_status == "Team Assigned":
            if not assigned_team_id:
                raise ValueError("Team assignment requires assigned_team_id")
            if current.get("assigned_team_id"):
                raise ValueError(
                    f"Incident {incident_id} already has assigned team '{current['assigned_team_id']}'"
                )

            # Check team availability (within the same transaction)
            team = conn.execute(
                "SELECT * FROM response_teams WHERE team_id = ?",
                (assigned_team_id,),
            ).fetchone()

            if not team:
                raise ValueError(f"Team {assigned_team_id} not found")
            if team["status"] != "Available":
                raise ValueError(
                    f"Team '{team['team_name']}' is currently {team['status']} "
                    f"and cannot be assigned"
                )

            # Mark team as assigned
            conn.execute(
                """UPDATE response_teams
                   SET status = 'Assigned', current_incident_id = ?
                   WHERE team_id = ? AND status = 'Available'""",
                (incident_id, assigned_team_id),
            )
            # Verify the update actually happened (race condition guard)
            if conn.execute(
                "SELECT changes()"
            ).fetchone()[0] == 0:
                raise ValueError(
                    f"Team {assigned_team_id} was assigned by another operation"
                )

        # Release team on resolution
        if new_status == "Resolved" and current.get("assigned_team_id"):
            conn.execute(
                """UPDATE response_teams
                   SET status = 'Available', current_incident_id = NULL
                   WHERE team_id = ?""",
                (current["assigned_team_id"],),
            )

        # Release team when moving back to In Review from any assigned stage
        if (
            new_status == "In Review"
            and old_status in ("Team Assigned", "Acknowledged", "En Route", "In Progress")
            and current.get("assigned_team_id")
        ):
            conn.execute(
                """UPDATE response_teams
                   SET status = 'Available', current_incident_id = NULL
                   WHERE team_id = ?""",
                (current["assigned_team_id"],),
            )
            assigned_team_id = None  # Clear assignment on the incident too

        # Build update fields & milestone timestamps
        update_fields: dict[str, Any] = {
            "status": new_status,
            "updated_at": now,
        }
        if new_status == "Acknowledged":
            update_fields["acknowledged_at"] = now
        elif new_status == "En Route":
            update_fields["en_route_at"] = now
        elif new_status == "In Progress":
            update_fields["on_scene_at"] = now
        elif new_status == "Resolved":
            update_fields["resolved_at"] = now
            if note and note.strip():
                update_fields["resolution_note"] = note.strip()
        elif new_status == "In Review":
            update_fields["acknowledged_at"] = None
            update_fields["en_route_at"] = None
            update_fields["on_scene_at"] = None
            update_fields["resolved_at"] = None
            update_fields["resolution_note"] = None

        if assigned_team_id is not None or new_status == "In Review":
            update_fields["assigned_team_id"] = assigned_team_id
        if operator_priority is not None:
            update_fields["operator_priority"] = operator_priority

        set_clause = ", ".join(f"{k} = ?" for k in update_fields)
        values = list(update_fields.values()) + [incident_id]

        conn.execute(
            f"UPDATE incidents SET {set_clause} WHERE incident_id = ?",
            values,
        )

        # Record the update (preserving assigned team on the audit row when moving forward)
        audit_team_id = (
            None
            if new_status == "In Review"
            else (assigned_team_id if assigned_team_id is not None else current.get("assigned_team_id"))
        )
        conn.execute(
            """INSERT INTO incident_updates
               (update_id, incident_id, old_status, new_status,
                assigned_team_id, note, update_type, client_update_id, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (_generate_update_id(), incident_id, old_status, new_status,
             audit_team_id, update_note, "status_change", clean_client_id, now),
        )

        conn.commit()

        # Return refreshed incident
        return dict(
            conn.execute(
                "SELECT * FROM incidents WHERE incident_id = ?", (incident_id,)
            ).fetchone()
        )

    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


_MISSION_ACTION_LABELS = {
    "acknowledge": ("Acknowledged", "acknowledged_at", "mission_ack", "Mission acknowledged by response team."),
    "en_route": ("En Route", "en_route_at", "mission_en_route", "Response team marked en route to incident."),
    "on_scene": ("In Progress", "on_scene_at", "mission_on_scene", "Response team arrived on scene and began field operations."),
}


def execute_mission_action(
    incident_id: str,
    action: str,
    team_id: str | None = None,
    note: str | None = None,
    confirm_resolution: bool = False,
    client_update_id: str | None = None,
    db_path: str | None = None,
) -> dict:
    """
    Execute a strict sequential Field Responder mission lifecycle action:
    - acknowledge:   Team Assigned -> Acknowledged
    - en_route:      Acknowledged  -> En Route
    - on_scene:      En Route      -> In Progress (On Scene)
    - progress_note: Acknowledged | En Route | In Progress -> add field note without status change
    - resolve:       In Progress   -> Resolved (requires confirm_resolution=True and note >= 3 chars)
    """
    valid_actions = {"acknowledge", "en_route", "on_scene", "progress_note", "resolve"}
    if action not in valid_actions:
        raise ValueError(f"Unsupported mission action '{action}'. Must be one of {sorted(valid_actions)}.")

    clean_client_id = client_update_id.strip() if client_update_id and client_update_id.strip() else None
    clean_note = (note or "").strip()

    conn = _get_connection(db_path)
    try:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT * FROM incidents WHERE incident_id = ?", (incident_id,)
        ).fetchone()
        if not row:
            raise LookupError(f"Incident '{incident_id}' not found")

        current = dict(row)
        if team_id is not None and current.get("assigned_team_id") != team_id:
            raise PermissionError("Response teams can only act on incidents assigned to their team.")

        if clean_client_id:
            dup = conn.execute(
                "SELECT update_id FROM incident_updates WHERE incident_id = ? AND client_update_id = ?",
                (incident_id, clean_client_id),
            ).fetchone()
            if dup:
                conn.commit()
                return current

        old_status = current["status"]
        if old_status == "Resolved":
            raise ValueError("Mission is already Resolved and cannot be modified.")
        if not current.get("assigned_team_id"):
            raise ValueError("Incident has no assigned response team. Authority approval is required before field execution.")

        now = _now_iso()

        if action == "acknowledge":
            if old_status in ("Acknowledged", "En Route", "In Progress"):
                raise ValueError(f"Duplicate acknowledgement: mission is already '{old_status}'.")
            if old_status != "Team Assigned":
                raise ValueError(f"Cannot acknowledge mission from status '{old_status}'.")
            target_status, ts_col, update_type, default_note = _MISSION_ACTION_LABELS[action]
            final_note = clean_note or default_note
            conn.execute(
                f"UPDATE incidents SET status = ?, {ts_col} = ?, updated_at = ? WHERE incident_id = ?",
                (target_status, now, now, incident_id),
            )
            conn.execute(
                """INSERT INTO incident_updates
                   (update_id, incident_id, old_status, new_status,
                    assigned_team_id, note, update_type, client_update_id, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (_generate_update_id(), incident_id, old_status, target_status,
                 current["assigned_team_id"], final_note, update_type, clean_client_id, now),
            )

        elif action == "en_route":
            if old_status == "Team Assigned":
                raise ValueError("Acknowledge the mission before marking En Route.")
            if old_status in ("En Route", "In Progress"):
                raise ValueError(f"Mission is already '{old_status}'.")
            if old_status != "Acknowledged":
                raise ValueError(f"Cannot mark En Route from status '{old_status}'.")
            target_status, ts_col, update_type, default_note = _MISSION_ACTION_LABELS[action]
            final_note = clean_note or default_note
            conn.execute(
                f"UPDATE incidents SET status = ?, {ts_col} = ?, updated_at = ? WHERE incident_id = ?",
                (target_status, now, now, incident_id),
            )
            conn.execute(
                """INSERT INTO incident_updates
                   (update_id, incident_id, old_status, new_status,
                    assigned_team_id, note, update_type, client_update_id, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (_generate_update_id(), incident_id, old_status, target_status,
                 current["assigned_team_id"], final_note, update_type, clean_client_id, now),
            )

        elif action == "on_scene":
            if old_status in ("Team Assigned", "Acknowledged"):
                raise ValueError("Mark mission En Route before confirming arrival On Scene.")
            if old_status == "In Progress":
                raise ValueError("Mission is already On Scene / In Progress.")
            if old_status != "En Route":
                raise ValueError(f"Cannot mark On Scene from status '{old_status}'.")
            target_status, ts_col, update_type, default_note = _MISSION_ACTION_LABELS[action]
            final_note = clean_note or default_note
            conn.execute(
                f"UPDATE incidents SET status = ?, {ts_col} = ?, updated_at = ? WHERE incident_id = ?",
                (target_status, now, now, incident_id),
            )
            conn.execute(
                """INSERT INTO incident_updates
                   (update_id, incident_id, old_status, new_status,
                    assigned_team_id, note, update_type, client_update_id, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (_generate_update_id(), incident_id, old_status, target_status,
                 current["assigned_team_id"], final_note, update_type, clean_client_id, now),
            )

        elif action == "progress_note":
            if old_status not in ("Acknowledged", "En Route", "In Progress"):
                raise ValueError(
                    f"Acknowledge the mission before submitting field progress updates (current status: '{old_status}')."
                )
            if len(clean_note) < 3:
                raise ValueError("Field progress note must be at least 3 characters.")
            latest = conn.execute(
                """SELECT note, update_type FROM incident_updates
                   WHERE incident_id = ?
                   ORDER BY updated_at DESC, rowid DESC LIMIT 1""",
                (incident_id,),
            ).fetchone()
            if (
                latest
                and latest["update_type"] == "field_note"
                and (latest["note"] or "").strip() == clean_note
            ):
                raise ValueError("Duplicate field progress update detected.")
            conn.execute(
                "UPDATE incidents SET updated_at = ? WHERE incident_id = ?",
                (now, incident_id),
            )
            conn.execute(
                """INSERT INTO incident_updates
                   (update_id, incident_id, old_status, new_status,
                    assigned_team_id, note, update_type, client_update_id, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (_generate_update_id(), incident_id, old_status, old_status,
                 current["assigned_team_id"], clean_note, "field_note", clean_client_id, now),
            )

        elif action == "resolve":
            if old_status != "In Progress":
                raise ValueError(
                    f"Cannot resolve mission from '{old_status}'. Complete Acknowledge -> En Route -> On Scene first."
                )
            if not confirm_resolution:
                raise ValueError("Explicit resolution confirmation is required to complete the mission.")
            if len(clean_note) < 3:
                raise ValueError("Resolution note is required (minimum 3 characters).")
            conn.execute(
                """UPDATE incidents
                   SET status = 'Resolved',
                       resolved_at = ?,
                       resolution_note = ?,
                       updated_at = ?
                   WHERE incident_id = ?""",
                (now, clean_note, now, incident_id),
            )
            conn.execute(
                """UPDATE response_teams
                   SET status = 'Available', current_incident_id = NULL
                   WHERE team_id = ?""",
                (current["assigned_team_id"],),
            )
            conn.execute(
                """INSERT INTO incident_updates
                   (update_id, incident_id, old_status, new_status,
                    assigned_team_id, note, update_type, client_update_id, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (_generate_update_id(), incident_id, old_status, "Resolved",
                 current["assigned_team_id"], clean_note, "mission_resolved", clean_client_id, now),
            )

        conn.commit()
        return dict(
            conn.execute(
                "SELECT * FROM incidents WHERE incident_id = ?", (incident_id,)
            ).fetchone()
        )
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Response Teams
# ---------------------------------------------------------------------------

def get_response_teams(db_path: str | None = None) -> list[dict]:
    """Return all response teams as a list of dicts."""
    conn = _get_connection(db_path)
    try:
        rows = conn.execute(
            "SELECT * FROM response_teams ORDER BY team_name"
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Incident Updates / Timeline
# ---------------------------------------------------------------------------

def get_incident_updates(incident_id: str, db_path: str | None = None) -> list[dict]:
    """Return all updates for an incident, oldest first."""
    conn = _get_connection(db_path)
    try:
        rows = conn.execute(
            """SELECT * FROM incident_updates
               WHERE incident_id = ?
               ORDER BY updated_at ASC""",
            (incident_id,),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Demo Reset
# ---------------------------------------------------------------------------

def reset_demo_data(db_path: str | None = None) -> None:
    """
    Clear all incidents, updates, and reset teams to Available.
    Re-seed demo data. Used for demonstration resets.
    """
    conn = _get_connection(db_path)
    try:
        conn.execute("DELETE FROM incident_updates")
        conn.execute("DELETE FROM incidents")
        conn.execute(
            "UPDATE response_teams SET status = 'Available', current_incident_id = NULL"
        )
        # Re-seed demo incidents
        seed = _load_json(SEED_DATA_PATH)
        now = _now_iso()
        for idx, inc in enumerate(seed.get("demo_incidents", [])):
            inc_id = _generate_incident_id()
            owner_id = "usr_cit_01" if idx == 0 else "usr_cit_02"
            trk_code = _generate_tracking_code()
            conn.execute(
                """INSERT INTO incidents
                   (incident_id, zone_id, description, location_text, reported_category,
                    people_affected, ai_category, ai_urgency, vulnerable_flag,
                    vulnerable_group, stranded, unable_to_evacuate, immediate_hazard,
                    ai_rationale, triage_mode, priority_score,                     status,
                    request_type, created_by_user_id, reporter_type, tracking_code, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (inc_id, inc["zone_id"], inc["description"], inc["location_text"],
                 inc["reported_category"], inc["people_affected"],
                 inc["ai_category"], inc["ai_urgency"],
                 1 if inc.get("vulnerable_flag") else 0,
                 inc.get("vulnerable_group", "None reported"),
                 1 if inc.get("stranded") else 0,
                 1 if inc.get("unable_to_evacuate") else 0,
                 1 if inc.get("immediate_hazard") else 0,
                 inc.get("ai_rationale", ""),
                 inc.get("triage_mode", "seeded"),
                 inc.get("priority_score", 0),
                 inc.get("status", "Triaged"),
                 inc.get("request_type", "emergency"),
                 owner_id, "seeded", trk_code, now, now),
            )
            conn.execute(
                """INSERT INTO incident_updates
                   (update_id, incident_id, old_status, new_status, note, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (_generate_update_id(), inc_id, "New", inc.get("status", "Triaged"),
                 "Seeded demo incident — pre-triaged for demonstration", now),
            )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Users & Role-Scoped Queries
# ---------------------------------------------------------------------------

def get_user_by_email(email: str, db_path: str | None = None) -> Optional[dict]:
    conn = _get_connection(db_path)
    try:
        row = conn.execute(
            "SELECT * FROM users WHERE lower(email) = lower(?)", (email.strip(),)
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_user_by_id(user_id: str, db_path: str | None = None) -> Optional[dict]:
    conn = _get_connection(db_path)
    try:
        row = conn.execute("SELECT * FROM users WHERE user_id = ?", (user_id,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def list_incidents_for_citizen(user_id: str, db_path: str | None = None) -> list[dict]:
    conn = _get_connection(db_path)
    try:
        rows = conn.execute(
            "SELECT * FROM incidents WHERE created_by_user_id = ? ORDER BY created_at DESC",
            (user_id,),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def list_incidents_for_team(team_id: str, db_path: str | None = None) -> list[dict]:
    conn = _get_connection(db_path)
    try:
        rows = conn.execute(
            "SELECT * FROM incidents WHERE assigned_team_id = ? ORDER BY priority_score DESC, created_at ASC",
            (team_id,),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def get_incident_by_client_id(client_report_id: str, db_path: str | None = None) -> Optional[dict]:
    """Return an incident previously created with this client_report_id, or None.
    Makes offline-queued report submissions idempotent (no duplicates on re-send)."""
    conn = _get_connection(db_path)
    try:
        row = conn.execute(
            "SELECT * FROM incidents WHERE client_report_id = ?",
            (client_report_id,),
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Public Advisories (authority -> zone broadcast)
# ---------------------------------------------------------------------------

def create_advisory(payload: dict, db_path: str | None = None) -> str:
    """Insert a public advisory. Required: title, message. Optional: zone_id, severity, created_by."""
    conn = _get_connection(db_path)
    adv_id = f"ADV-{uuid.uuid4().hex[:8].upper()}"
    now = _now_iso()
    try:
        conn.execute(
            """INSERT INTO advisories (advisory_id, zone_id, severity, title, message, active, created_by, created_at)
               VALUES (?, ?, ?, ?, ?, 1, ?, ?)""",
            (
                adv_id,
                payload.get("zone_id") or "all",
                payload.get("severity") or "Advisory",
                payload["title"],
                payload["message"],
                payload.get("created_by"),
                now,
            ),
        )
        conn.commit()
        return adv_id
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def list_active_advisories(zone_id: str | None = None, db_path: str | None = None) -> list[dict]:
    """Return active advisories, newest first. If zone_id given, include that zone + 'all'."""
    conn = _get_connection(db_path)
    try:
        if zone_id:
            rows = conn.execute(
                "SELECT * FROM advisories WHERE active = 1 AND (zone_id = ? OR zone_id = 'all') ORDER BY created_at DESC",
                (zone_id,),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM advisories WHERE active = 1 ORDER BY created_at DESC"
            ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def deactivate_advisory(advisory_id: str, db_path: str | None = None) -> bool:
    conn = _get_connection(db_path)
    try:
        conn.execute("UPDATE advisories SET active = 0 WHERE advisory_id = ?", (advisory_id,))
        changed = conn.execute("SELECT changes()").fetchone()[0] > 0
        conn.commit()
        return changed
    finally:
        conn.close()


def get_incident_by_tracking(incident_id: str, tracking_code: str, db_path: str | None = None) -> Optional[dict]:
    conn = _get_connection(db_path)
    try:
        row = conn.execute(
            "SELECT * FROM incidents WHERE incident_id = ? AND tracking_code = ?",
            (incident_id.strip().upper(), tracking_code.strip().upper()),
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Risk-Triggered Preparedness Checklists
# ---------------------------------------------------------------------------

_RISK_RANK = {"Low": 0, "Moderate": 1, "High": 2, "Critical": 3}


def sync_zone_preparedness(
    zone_risks: list[dict],
    trigger_source: str,
    db_path: str | None = None,
) -> list[dict]:
    """
    Create a persisted preparedness checklist when a zone's risk rises into a
    higher risk level (or starts at Moderate/High/Critical with no prior checklist
    for that level). Avoids duplicate checklists on repeated refreshes.
    """
    from risk_engine import get_prep_checklist

    conn = _get_connection(db_path)
    created: list[dict] = []
    try:
        conn.execute("BEGIN IMMEDIATE")
        now = _now_iso()
        for zr in zone_risks:
            zone_id = zr.get("zone_id")
            new_level = zr.get("risk_level", "Low")
            rainfall_mm = float(zr.get("rainfall_mm", 0) or 0)
            if not zone_id or new_level not in _RISK_RANK:
                continue

            row = conn.execute(
                "SELECT last_risk_level FROM zone_risk_state WHERE zone_id = ?",
                (zone_id,),
            ).fetchone()
            old_level = row["last_risk_level"] if row else None
            old_rank = _RISK_RANK[old_level] if old_level in _RISK_RANK else -1
            new_rank = _RISK_RANK[new_level]

            should_trigger = (
                (old_level is not None and new_rank > old_rank)
                or (old_level is None and new_rank >= 1)
            )
            if should_trigger:
                # Prevent duplicate checklist if latest checklist for this zone already matches triggered_to
                latest = conn.execute(
                    """SELECT triggered_to FROM preparedness_checklists
                       WHERE zone_id = ? ORDER BY created_at DESC LIMIT 1""",
                    (zone_id,),
                ).fetchone()
                if not latest or latest["triggered_to"] != new_level:
                    actions = get_prep_checklist(new_level)[:4]
                    if actions:
                        chk_id = f"CHK-{uuid.uuid4().hex[:8].upper()}"
                        conn.execute(
                            """INSERT INTO preparedness_checklists
                               (checklist_id, zone_id, triggered_from, triggered_to, trigger_source, rainfall_mm, created_at)
                               VALUES (?, ?, ?, ?, ?, ?, ?)""",
                            (chk_id, zone_id, old_level or "Baseline", new_level, trigger_source, rainfall_mm, now),
                        )
                        for act in actions:
                            act_id = f"ACT-{uuid.uuid4().hex[:8].upper()}"
                            conn.execute(
                                """INSERT INTO preparedness_actions
                                   (action_id, checklist_id, zone_id, action_text, reason, completed)
                                   VALUES (?, ?, ?, ?, ?, 0)""",
                                (act_id, chk_id, zone_id, act.get("action", ""), act.get("reason", "")),
                            )
                        created.append({"checklist_id": chk_id, "zone_id": zone_id, "triggered_to": new_level})

            conn.execute(
                """INSERT INTO zone_risk_state (zone_id, last_risk_level, updated_at)
                   VALUES (?, ?, ?)
                   ON CONFLICT(zone_id) DO UPDATE SET last_risk_level = excluded.last_risk_level, updated_at = excluded.updated_at""",
                (zone_id, new_level, now),
            )
        conn.commit()
        return created
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def list_preparedness_checklists(zone_id: str | None = None, db_path: str | None = None) -> list[dict]:
    """Return latest risk-triggered checklist per zone with actions and 'X of Y done' progress."""
    conn = _get_connection(db_path)
    try:
        params: list[Any] = []
        where = ""
        if zone_id:
            where = "WHERE pc.zone_id = ?"
            params.append(zone_id)
        rows = conn.execute(
            f"""SELECT pc.*, z.zone_name
                FROM preparedness_checklists pc
                JOIN zones z ON z.zone_id = pc.zone_id
                {where}
                ORDER BY pc.created_at DESC""",
            params,
        ).fetchall()
        seen_zones: set[str] = set()
        result: list[dict] = []
        for r in rows:
            d = dict(r)
            if d["zone_id"] in seen_zones:
                continue
            seen_zones.add(d["zone_id"])
            acts = [
                dict(a)
                for a in conn.execute(
                    "SELECT * FROM preparedness_actions WHERE checklist_id = ? ORDER BY rowid ASC",
                    (d["checklist_id"],),
                ).fetchall()
            ]
            for a in acts:
                a["completed"] = bool(a["completed"])
            done = sum(1 for a in acts if a["completed"])
            total = len(acts)
            d["actions"] = acts
            d["completed_count"] = done
            d["total_count"] = total
            d["progress_label"] = f"{done} of {total} done"
            result.append(d)
        return result
    finally:
        conn.close()


def toggle_preparedness_action(
    action_id: str,
    completed: bool,
    completed_by: str,
    db_path: str | None = None,
) -> dict:
    """Persist completion state of a preparedness action."""
    conn = _get_connection(db_path)
    try:
        row = conn.execute(
            "SELECT * FROM preparedness_actions WHERE action_id = ?",
            (action_id,),
        ).fetchone()
        if not row:
            raise ValueError(f"Preparedness action '{action_id}' not found")
        now = _now_iso() if completed else None
        by = completed_by if completed else None
        conn.execute(
            """UPDATE preparedness_actions
               SET completed = ?, completed_by = ?, completed_at = ?
               WHERE action_id = ?""",
            (1 if completed else 0, by, now, action_id),
        )
        conn.commit()
        updated = dict(
            conn.execute(
                "SELECT * FROM preparedness_actions WHERE action_id = ?",
                (action_id,),
            ).fetchone()
        )
        updated["completed"] = bool(updated["completed"])
        return updated
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Utility helpers
# ---------------------------------------------------------------------------

def _load_json(path: str) -> Any:
    """Load and return parsed JSON from a file path."""
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def _now_iso() -> str:
    """Return current UTC time as an ISO 8601 string."""
    return datetime.now(timezone.utc).isoformat()


def _generate_incident_id() -> str:
    """Generate a short, human-friendly incident ID."""
    return f"FIQ-{uuid.uuid4().hex[:8].upper()}"


def _generate_tracking_code() -> str:
    """Generate a secure citizen tracking reference."""
    return f"TRK-{secrets.token_hex(4).upper()}"


def _generate_update_id() -> str:
    """Generate a unique update ID."""
    return f"UPD-{uuid.uuid4().hex[:10].upper()}"


# ---------------------------------------------------------------------------
# Flood Prediction History Persistence
# ---------------------------------------------------------------------------

def record_prediction(
    zone_id: str,
    model_name: str,
    forecast_horizon: str,
    flood_probability: float,
    risk_category: str,
    rainfall_1h: Optional[float] = None,
    rainfall_3h: Optional[float] = None,
    rainfall_6h: Optional[float] = None,
    rainfall_24h: Optional[float] = None,
    rainfall_72h: Optional[float] = None,
    soil_moisture: Optional[float] = None,
    elevation_m: Optional[float] = None,
    contributing_factors: Optional[List[str]] = None,
    db_path: Optional[str] = None,
) -> int:
    """Persist an ML flood prediction with SHAP factors for historical tracking and audit."""
    conn = _get_connection(db_path)
    try:
        factors_json = json.dumps(contributing_factors or [])
        cur = conn.execute(
            """
            INSERT INTO prediction_history (
                zone_id, model_name, forecast_horizon, flood_probability, risk_category,
                rainfall_1h, rainfall_3h, rainfall_6h, rainfall_24h, rainfall_72h,
                soil_moisture, elevation_m, contributing_factors, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                zone_id,
                model_name,
                forecast_horizon,
                round(float(flood_probability), 4),
                risk_category,
                rainfall_1h,
                rainfall_3h,
                rainfall_6h,
                rainfall_24h,
                rainfall_72h,
                soil_moisture,
                elevation_m,
                factors_json,
                _now_iso(),
            ),
        )
        conn.commit()
        return cur.lastrowid
    finally:
        conn.close()


def get_prediction_history(
    zone_id: Optional[str] = None,
    limit: int = 50,
    db_path: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Retrieve historical zone-level predictions."""
    conn = _get_connection(db_path)
    try:
        if zone_id:
            rows = conn.execute(
                """
                SELECT * FROM prediction_history
                WHERE zone_id = ?
                ORDER BY created_at DESC LIMIT ?
                """,
                (zone_id, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM prediction_history
                ORDER BY created_at DESC LIMIT ?
                """,
                (limit,),
            ).fetchall()

        results = []
        for r in rows:
            d = dict(r)
            if d.get("contributing_factors"):
                try:
                    d["contributing_factors"] = json.loads(d["contributing_factors"])
                except Exception:
                    pass
            results.append(d)
        return results
    finally:
        conn.close()
