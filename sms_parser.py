"""
FloodIQ — Structured SMS Report Parser

Parses compact emergency SMS payloads such as:
    FIQ|FLOOD|17.3742,78.4819|PEOPLE:3|URGENT
    FIQ|RESCUE|17.4400,78.4670|PEOPLE:2|CRITICAL|Near Begumpet flyover

NOTE: This module provides the parser and validation only. A live SMS telecom
gateway (Twilio/MSG91) is PLANNED and not connected unless configured.
"""

from __future__ import annotations

import math
from typing import Any, Optional

_CATEGORY_MAP = {
    "FLOOD": "Flooded Building",
    "RESCUE": "Water Rescue",
    "ROAD": "Road Blockage",
    "MEDICAL": "Medical Emergency",
    "POWER": "Infrastructure Damage",
    "INFRA": "Infrastructure Damage",
    "OTHER": "Other",
}

_URGENCY_MAP = {
    "CRITICAL": "Critical",
    "URGENT": "High",
    "HIGH": "High",
    "MEDIUM": "Medium",
    "LOW": "Low",
}


def _nearest_zone_id(lat: float, lon: float, zones: list[dict[str, Any]]) -> str:
    if not zones:
        return "musi_riverfront"
    best_id = zones[0]["zone_id"]
    best_dist = float("inf")
    for z in zones:
        d = math.hypot(lat - float(z["latitude"]), lon - float(z["longitude"]))
        if d < best_dist:
            best_dist = d
            best_id = z["zone_id"]
    return best_id


def parse_structured_sms(
    raw_text: str,
    zones: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    """
    Validate and parse a pipe-delimited FIQ SMS into an incident payload dict.
    Raises ValueError with a clear message on invalid format or coordinates.
    """
    cleaned = (raw_text or "").strip()
    if not cleaned:
        raise ValueError("SMS body cannot be empty.")

    parts = [p.strip() for p in cleaned.split("|")]
    if len(parts) < 5 or parts[0].upper() != "FIQ":
        raise ValueError(
            "Invalid SMS format. Expected: FIQ|<TYPE>|<lat,lng>|PEOPLE:<n>|<URGENCY>[|<note>]"
        )

    raw_cat = parts[1].upper()
    if raw_cat not in _CATEGORY_MAP:
        raise ValueError(f"Unsupported SMS category '{parts[1]}'. Allowed: {', '.join(_CATEGORY_MAP)}")
    category = _CATEGORY_MAP[raw_cat]

    coord_parts = [c.strip() for c in parts[2].split(",")]
    if len(coord_parts) != 2:
        raise ValueError("Invalid coordinates in SMS; expected 'lat,lng'.")
    try:
        lat = float(coord_parts[0])
        lon = float(coord_parts[1])
    except ValueError as exc:
        raise ValueError("Coordinates in SMS must be valid numbers.") from exc
    if not (math.isfinite(lat) and math.isfinite(lon) and -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        raise ValueError("Coordinates in SMS are out of valid latitude/longitude range.")

    ppl_part = parts[3].upper()
    if not ppl_part.startswith("PEOPLE:"):
        raise ValueError("Fourth SMS field must be 'PEOPLE:<count>'.")
    try:
        people = int(ppl_part.split(":", 1)[1].strip())
    except ValueError as exc:
        raise ValueError("PEOPLE count in SMS must be an integer.") from exc
    if people < 0 or people > 1000:
        raise ValueError("PEOPLE count must be between 0 and 1000.")

    raw_urg = parts[4].upper()
    if raw_urg not in _URGENCY_MAP:
        raise ValueError(f"Unsupported SMS urgency '{parts[4]}'. Allowed: CRITICAL, URGENT, HIGH, MEDIUM, LOW")
    urgency = _URGENCY_MAP[raw_urg]

    note = parts[5].strip() if len(parts) > 5 and parts[5].strip() else f"Structured SMS report ({raw_cat}, {urgency})"
    zone_id = _nearest_zone_id(lat, lon, zones or [])

    return {
        "zone_id": zone_id,
        "reported_category": category,
        "reported_urgency": urgency,
        "latitude": round(lat, 6),
        "longitude": round(lon, 6),
        "people_affected": people,
        "location_text": f"SMS GPS ({lat:.4f}, {lon:.4f})",
        "description": note,
        "report_language": "en",
    }
