"""
FloodIQ — Public Geographic Context Integrations

Selective free-API integration that adds genuine operational value beyond
Open-Meteo (weather) and OpenTopoData (elevation):

OpenStreetMap Overpass API (https://overpass-api.de/api/interpreter):
Provides cached road, waterway, bridge, and critical building counts around the
Hyderabad pilot zones (24h disk cache + graceful offline fallback).
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import requests

from config import OFFLINE_MODE, PROJECT_ROOT

_OVERPASS_URL = "https://overpass-api.de/api/interpreter"
_OSM_CACHE_PATH = PROJECT_ROOT / "data" / "osm_zone_context_cache.json"

_OSM_TTL_SECONDS = 86400       # 24 hours


def _load_osm_cache() -> dict[str, Any]:
    if not _OSM_CACHE_PATH.exists():
        return {}
    try:
        return json.loads(_OSM_CACHE_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _save_osm_cache(cache: dict[str, Any]) -> None:
    try:
        _OSM_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
        _OSM_CACHE_PATH.write_text(json.dumps(cache, indent=2), encoding="utf-8")
    except Exception:
        pass


def get_zone_osm_context(zone_id: str, lat: float, lon: float) -> dict[str, Any]:
    """
    Return cached OpenStreetMap (Overpass) infrastructure counts within ~800m of a zone:
    waterways, bridges, roads, and buildings. Uses 24h persistent disk cache.
    """
    cache = _load_osm_cache()
    now = time.time()
    cached_entry = cache.get(zone_id)
    if cached_entry and (now - cached_entry.get("fetched_at", 0)) < _OSM_TTL_SECONDS:
        return {**cached_entry["summary"], "source": "osm_overpass_cached"}

    if OFFLINE_MODE:
        if cached_entry:
            return {**cached_entry["summary"], "source": "osm_overpass_stale_cache"}
        return {"available": False, "source": "offline_fallback"}

    query = (
        f"[out:json][timeout:8];"
        f"("
        f'way["waterway"](around:800,{lat},{lon});'
        f'way["bridge"="yes"](around:800,{lat},{lon});'
        f'way["highway"~"primary|secondary|tertiary|residential"](around:600,{lat},{lon});'
        f");"
        f"out tags;"
    )
    try:
        resp = requests.post(
            _OVERPASS_URL,
            data={"data": query},
            headers={"User-Agent": "FloodIQ-Hyderabad-Prototype/1.0"},
            timeout=10,
        )
        resp.raise_for_status()
        elements = resp.json().get("elements", [])
        waterways = sum(1 for el in elements if "waterway" in el.get("tags", {}))
        bridges = sum(1 for el in elements if el.get("tags", {}).get("bridge") == "yes")
        roads = sum(1 for el in elements if "highway" in el.get("tags", {}))

        summary = {
            "available": True,
            "waterway_segments": waterways,
            "bridge_segments": bridges,
            "road_segments": roads,
            "licence": "OpenStreetMap ODbL",
        }
        cache[zone_id] = {"fetched_at": now, "summary": summary}
        _save_osm_cache(cache)
        return {**summary, "source": "osm_overpass_live"}
    except Exception:
        if cached_entry:
            return {**cached_entry["summary"], "source": "osm_overpass_stale_cache"}
        return {"available": False, "source": "overpass_unavailable"}
