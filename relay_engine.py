"""
FloodIQ — No-Tower Relay Ingest (SMS / LoRa mesh / satellite store-and-forward)

The relay gateway lets a citizen with no mobile data — or no tower at all —
get an emergency report into FloodIQ. A field gateway that does have
connectivity (a police van, a relief camp laptop, a LoRa-to-internet bridge)
forwards the compact packet to `POST /api/relay/ingest`.

Packet format (pipe separated, human-typeable over SMS):

    FIQ2|HAZARD|ZONE|CATEGORY|LAT,LNG|P:people|U:urgency|LANG|H:n|PKT:id|MESSAGE

Only the message is required for a readable packet; missing fields fall back
to safe defaults and are flagged in `warnings`. Packets are idempotent by
`PKT:id`, so retries over a flaky uplink never duplicate an incident.
"""

from __future__ import annotations

import hashlib
import re
from datetime import datetime, timezone
from typing import Any, Optional

from database import _get_connection

RELAY_HAZARDS = {"flood": "flood", "flooding": "flood", "heat": "heatwave",
                 "heatwave": "heatwave", "earthquake": "earthquake", "quake": "earthquake",
                 "seismic": "earthquake"}
MAX_PACKET_CHARS = 480


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _clean(value: str, limit: int = 160) -> str:
    return re.sub(r"[|\r\n]+", " ", (value or "").strip())[:limit]


def _slug(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]+", "-", value or "").strip("-")[:40]


def parse_packet(text: str, zones: list[dict[str, Any]]) -> dict[str, Any]:
    raw = (text or "").strip()
    if not raw:
        raise ValueError("Relay packet is empty.")
    if len(raw) > MAX_PACKET_CHARS:
        raise ValueError(f"Relay packet exceeds {MAX_PACKET_CHARS} characters.")

    warnings: list[str] = []
    parts = [p.strip() for p in raw.split("|")]
    tag = parts[0].upper()

    if tag in ("FIQ2", "FIQ1"):
        parts = parts[1:]
    else:
        # Bare SMS fallback: treat the whole text as the message.
        warnings.append("No FIQ2 header — parsed as a plain message.")
        parts = ["flood", "", "Other", "", "", "", "en", "0", "", raw]

    def at(i: int, default: str = "") -> str:
        return parts[i] if i < len(parts) else default

    hazard_raw = at(0, "flood").lower()
    hazard = RELAY_HAZARDS.get(hazard_raw, "flood")
    if hazard_raw not in RELAY_HAZARDS:
        warnings.append(f"Unknown hazard '{hazard_raw}' — recorded as flood.")

    zone_token = at(1).lower().replace(" ", "-")
    zone = None
    for z in zones:
        if zone_token in (
            z["zone_id"].lower(),
            z["zone_name"].lower().replace(" ", "-"),
            z["zone_name"].lower(),
        ):
            zone = z
            break
    if zone is None:
        warnings.append("Zone not matched; officer must confirm the location.")

    lat = lng = None
    coords = at(3)
    if "," in coords:
        try:
            lat_s, lng_s = coords.split(",", 1)
            lat, lng = float(lat_s), float(lng_s)
            if not (-90 <= lat <= 90 and -180 <= lng <= 180):
                raise ValueError
        except ValueError:
            lat = lng = None
            warnings.append("Coordinates unreadable; dropped.")

    people = 0
    people_tok = at(4)
    if people_tok.upper().startswith("P:"):
        try:
            people = max(0, min(1000, int(float(people_tok[2:]))))
        except ValueError:
            warnings.append("People count unreadable; recorded as 0.")

    urgency = None
    urg_tok = at(5)
    if urg_tok.upper().startswith("U:"):
        candidate = urg_tok[2:].strip().title()
        if candidate in ("Critical", "High", "Medium", "Low"):
            urgency = candidate
        elif candidate:
            warnings.append(f"Unknown urgency '{candidate}'.")

    language = (at(6) or "en").lower()
    if language not in ("en", "hi", "te"):
        language = "en"

    hops = 0
    hops_tok = at(7)
    if hops_tok.upper().startswith("H:"):
        try:
            hops = max(0, int(hops_tok[2:]))
        except ValueError:
            hops = 0

    packet_id = ""
    id_tok = at(8)
    if id_tok.upper().startswith("PKT:"):
        packet_id = _slug(id_tok[4:])
    message = "|".join(parts[9:]).strip() if len(parts) > 9 else ""
    if not packet_id:
        digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:10].upper()
        packet_id = f"PKT-{digest}"
        warnings.append("No packet id — derived one from the message hash.")
    if not message:
        raise ValueError("Relay packet has no message body after the header fields.")

    # Last resort for plain SMS: find a known zone name inside the message text.
    if zone is None and message:
        lowered = message.lower()
        for z in zones:
            if z["zone_name"].lower() in lowered or z["zone_id"].lower() in lowered:
                zone = z
                warnings.append(f"Zone inferred from message text: {z['zone_name']}.")
                break

    category = at(2) or "Other"
    allowed = {
        "Water Rescue", "Medical Emergency", "Road Blockage",
        "Infrastructure Damage", "Flooded Building", "Other",
    }
    if category not in allowed:
        warnings.append(f"Category '{category}' not in FloodIQ taxonomy — recorded as Other.")
        category = "Other"

    return {
        "packet_id": packet_id,
        "hazard": hazard,
        "zone_id": zone["zone_id"] if zone else None,
        "zone_name": zone["zone_name"] if zone else None,
        "reported_category": category,
        "urgency": urgency,
        "latitude": lat,
        "longitude": lng,
        "people_affected": people,
        "message": message[:400],
        "hops": hops,
        "report_language": language,
        "raw_packet": raw,
        "warnings": warnings,
    }


def build_packet(
    *,
    hazard: str,
    zone_id: str,
    category: str,
    message: str,
    people: int = 0,
    urgency: str = "",
    language: str = "en",
    latitude: Optional[float] = None,
    longitude: Optional[float] = None,
    hops: int = 0,
    packet_id: Optional[str] = None,
) -> str:
    pid = packet_id or f"PKT-{hashlib.sha256(f'{zone_id}{message}{_now_iso()}'.encode()).hexdigest()[:10].upper()}"
    coords = f"{latitude:.5f},{longitude:.5f}" if latitude is not None and longitude is not None else ""
    fields = [
        "FIQ2",
        (hazard or "flood").lower(),
        _slug(zone_id),
        _clean(category or "Other", 32),
        coords,
        f"P:{max(0, int(people or 0))}",
        f"U:{urgency}" if urgency else "U:",
        (language or "en")[:2],
        f"H:{max(0, int(hops or 0))}",
        f"PKT:{pid}",
        _clean(message, 220),
    ]
    return "|".join(fields)


def get_packet(packet_id: str) -> Optional[dict[str, Any]]:
    conn = _get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM relay_packets WHERE packet_id = ?", (packet_id,)
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def insert_packet(
    parsed: dict[str, Any], transport: str, incident_id: Optional[str], status: str = "forwarded"
) -> dict[str, Any]:
    conn = _get_connection()
    try:
        existing = conn.execute(
            "SELECT * FROM relay_packets WHERE packet_id = ?", (parsed["packet_id"],)
        ).fetchone()
        if existing:
            return {**dict(existing), "duplicate": True}
        conn.execute(
            """
            INSERT INTO relay_packets (
                packet_id, hazard, transport, zone_id, reported_category, urgency,
                latitude, longitude, people_affected, message, hops, raw_packet,
                incident_id, status, received_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                parsed["packet_id"],
                parsed["hazard"],
                transport,
                parsed.get("zone_id"),
                parsed.get("reported_category"),
                parsed.get("urgency"),
                parsed.get("latitude"),
                parsed.get("longitude"),
                parsed.get("people_affected", 0),
                parsed.get("message", ""),
                parsed.get("hops", 0),
                parsed.get("raw_packet", ""),
                incident_id,
                status,
                _now_iso(),
            ),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM relay_packets WHERE packet_id = ?", (parsed["packet_id"],)
        ).fetchone()
        return {**dict(row), "duplicate": False}
    finally:
        conn.close()


def list_packets(limit: int = 50) -> list[dict[str, Any]]:
    conn = _get_connection()
    try:
        rows = conn.execute(
            "SELECT * FROM relay_packets ORDER BY received_at DESC LIMIT ?", (limit,)
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def relay_config() -> dict[str, Any]:
    import os

    sms_number = os.getenv("MSG91_INBOUND_NUMBER", "").strip()
    sms_keyword = os.getenv("MSG91_INBOUND_KEYWORD", "").strip()
    sms_ready = bool(
        sms_number
        and sms_keyword
        and len(os.getenv("MSG91_INBOUND_WEBHOOK_TOKEN", "").strip()) >= 32
    )
    return {
        "sms_gateway_number": sms_number,
        "sms_shortcode": "",
        "sms_keyword": sms_keyword,
        "sms_inbound_ready": sms_ready,
        "msg91_callback_path": "/api/webhooks/msg91/inbound/{MSG91_INBOUND_WEBHOOK_TOKEN}",
        "mesh_channel": os.getenv("FLOODIQ_RELAY_MESH_CHANNEL", "FIQ-HYD-01 (LoRa 865.0625 MHz)"),
        "packet_format": (
            "FIQ2|hazard|zone|category|lat,lng|P:people|U:urgency|lang|H:hops|PKT:id|message"
        ),
        "transports": [
            {
                "id": "sms",
                "label": "SMS (2G / no data)",
                "detail": (
                    f"Send {sms_keyword} followed by the FIQ2 packet to the configured MSG91 number."
                    if sms_ready
                    else "MSG91 inbound SMS is not configured. A receiving number, keyword, and webhook token are required."
                ),
                "live": sms_ready,
            },
            {
                "id": "mesh",
                "label": "LoRa mesh relay",
                "detail": "Field radios store-and-forward short packets hop-by-hop to a gateway with connectivity.",
                "live": False,
            },
            {
                "id": "satellite",
                "label": "Satellite / radio room",
                "detail": "District radio room types the packet into the ingest endpoint during total blackout.",
                "live": False,
            },
            {
                "id": "gateway",
                "label": "Gateway HTTP bridge",
                "detail": "POST the packet to /api/relay/ingest — this endpoint is implemented and tested.",
                "live": True,
            },
        ],
        "note": (
            "MSG91 inbound SMS is live only when its receiving number, keyword, and webhook token are set. "
            "LoRa and satellite still need a physical bridge."
        ),
    }
