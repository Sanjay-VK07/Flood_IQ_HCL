"""
FloodIQ — Multi-Hazard Intelligence Engine (Flood + Earthquake + Heatwave)

This module adds two additional hazards beside the existing flood engine:

1. Heatwave: live Open-Meteo temperature/humidity -> Rothfusz heat index,
   peak over the next 48 hours, per zone.
2. Earthquake: live USGS M2.5+ feed (last 7 days) -> distance-attenuated
   Modified Mercalli intensity per zone, with a local soil-amplification
   proxy from the zone's low-lying score.

Honesty rules (same as the rest of FloodIQ):
- Nothing is fabricated when a provider is unreachable; the payload says
  `available: false` with a reason.
- `demo_scenario=true` returns clearly-labelled synthetic values for offline
  demonstrations; it is never mixed into the live path.
- All outputs are relative exposure indices, not validated physical forecasts.
"""

from __future__ import annotations

import math
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import requests

import config

HYDERABAD_CENTER = (17.385, 78.4867)
USGS_FEED_URL = (
    "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson"
)
OPEN_METEO_URL = config.OPEN_METEO_BASE_URL
# Free, keyless fallback: Open-Meteo rate-limits shared cloud egress IPs (HTTP 429),
# so deployment hosts fall back to MET Norway's live Locationforecast.
MET_NORWAY_URL = "https://api.met.no/weatherapi/locationforecast/2.0/compact"
MET_NORWAY_USER_AGENT = (
    "FloodIQ/1.0 (Hyderabad flood-resilience demo; contact: demo@floodiq.local)"
)

_CACHE_TTL_SEC = 600
_heat_cache: dict[str, Any] = {"at": 0.0, "data": None}
_quake_cache: dict[str, Any] = {"at": 0.0, "data": None}

HAZARD_KEYS = ("flood", "heatwave", "earthquake")

HAZARD_LABELS = {
    "flood": "Urban Flood",
    "heatwave": "Heatwave",
    "earthquake": "Earthquake",
}


# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------

def risk_level_from_score(score: float) -> str:
    score = max(0.0, min(100.0, float(score)))
    for level, (lo, hi) in config.RISK_THRESHOLDS.items():
        if lo <= score <= hi:
            return level
    return "Critical" if score > 100 else "Low"


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _cache_get(cache: dict[str, Any]) -> Optional[Any]:
    if cache["data"] is not None and (time.monotonic() - cache["at"]) < _CACHE_TTL_SEC:
        return cache["data"]
    return None


# ---------------------------------------------------------------------------
# Heatwave
# ---------------------------------------------------------------------------

def _heat_index_c(temp_c: float, rh: float) -> float:
    """Rothfusz regression (NWS) computed in Fahrenheit, returned in °C."""
    t = temp_c * 9.0 / 5.0 + 32.0
    r = max(0.0, min(100.0, rh))
    if t < 80.0:
        hi_f = 0.5 * (t + 61.0 + ((t - 68.0) * 1.2) + (r * 0.094))
    else:
        hi_f = (
            -42.379
            + 2.04901523 * t
            + 10.14333127 * r
            - 0.22475541 * t * r
            - 0.00683783 * t * t
            - 0.05481717 * r * r
            + 0.00122874 * t * t * r
            + 0.00085282 * t * r * r
            - 0.00000199 * t * t * r * r
        )
        if r < 13.0 and 80.0 <= t <= 112.0:
            hi_f -= ((13.0 - r) / 4.0) * math.sqrt((17.0 - abs(t - 95.0)) / 17.0)
        elif r > 85.0 and 80.0 <= t <= 87.0:
            hi_f += ((r - 85.0) / 10.0) * ((87.0 - t) / 5.0)
    return (hi_f - 32.0) * 5.0 / 9.0


def _heat_score(hi_c: float) -> float:
    """27 °C heat index = 0, 54 °C (extreme danger) = 100."""
    return max(0.0, min(100.0, (hi_c - 27.0) / 27.0 * 100.0))


def _fetch_heat_zone_open_meteo(z: dict[str, Any]) -> dict[str, Any]:
    params = {
        "latitude": z["latitude"],
        "longitude": z["longitude"],
        "current": "temperature_2m,relative_humidity_2m,apparent_temperature",
        "hourly": "temperature_2m,relative_humidity_2m",
        "forecast_days": 3,
        "timezone": "Asia/Kolkata",
    }
    resp = requests.get(OPEN_METEO_URL, params=params, timeout=config.WEATHER_API_TIMEOUT)
    resp.raise_for_status()
    data = resp.json()
    if isinstance(data, list):
        data = data[0]
    cur = data.get("current") or {}
    hourly = data.get("hourly") or {}
    temps = hourly.get("temperature_2m") or []
    rhs = hourly.get("relative_humidity_2m") or []
    peak_hi = None
    peak_at = None
    for i, t in enumerate(temps):
        if i >= len(rhs) or t is None or rhs[i] is None:
            continue
        hi = _heat_index_c(float(t), float(rhs[i]))
        if peak_hi is None or hi > peak_hi:
            peak_hi = hi
            peak_at = (hourly.get("time") or [None])[i] if i < len(hourly.get("time") or []) else None

    temp_c = cur.get("temperature_2m")
    rh = cur.get("relative_humidity_2m")
    cur_hi = _heat_index_c(float(temp_c), float(rh)) if temp_c is not None and rh is not None else None
    score = _heat_score(peak_hi if peak_hi is not None else (cur_hi or 0.0))
    return {
        "available": True,
        "temperature_c": temp_c,
        "relative_humidity": rh,
        "apparent_c": cur.get("apparent_temperature"),
        "heat_index_c": round(cur_hi, 1) if cur_hi is not None else None,
        "peak_heat_index_c": round(peak_hi, 1) if peak_hi is not None else None,
        "peak_at": peak_at,
        "risk_score": round(score, 1),
        "risk_level": risk_level_from_score(score),
        "reasons": _heat_reasons(temp_c, cur_hi, peak_hi),
    }


def _fetch_heat_zone_metno(z: dict[str, Any]) -> dict[str, Any]:
    """Live heat readings from MET Norway when Open-Meteo is rate-limited."""
    resp = requests.get(
        MET_NORWAY_URL,
        params={"lat": round(z["latitude"], 4), "lon": round(z["longitude"], 4)},
        headers={"User-Agent": MET_NORWAY_USER_AGENT},
        timeout=config.WEATHER_API_TIMEOUT,
    )
    resp.raise_for_status()
    payload = resp.json()
    series = (
        ((payload.get("properties") or {}).get("timeseries") or [])
        if isinstance(payload, dict)
        else []
    )
    if not series:
        raise ValueError("MET Norway returned no forecast series")

    now = datetime.now(timezone.utc)
    current_temp: Optional[float] = None
    current_rh: Optional[float] = None
    peak_hi: Optional[float] = None
    peak_at: Optional[str] = None
    for item in series:
        if not isinstance(item, dict):
            continue
        data = item.get("data") or {}
        details = (data.get("instant") or {}).get("details") or {}
        temp = details.get("air_temperature")
        rh = details.get("relative_humidity")
        try:
            stamp = datetime.fromisoformat(str(item.get("time")).replace("Z", "+00:00"))
        except (TypeError, ValueError):
            continue
        if current_temp is None and stamp >= now - timedelta(hours=1):
            current_temp = float(temp) if temp is not None else None
            current_rh = float(rh) if rh is not None else None
        if stamp > now + timedelta(hours=48):
            break
        if temp is None or rh is None:
            continue
        hi = _heat_index_c(float(temp), float(rh))
        if peak_hi is None or hi > peak_hi:
            peak_hi = hi
            peak_at = stamp.isoformat()

    cur_hi = (
        _heat_index_c(current_temp, current_rh)
        if current_temp is not None and current_rh is not None
        else None
    )
    score = _heat_score(peak_hi if peak_hi is not None else (cur_hi or 0.0))
    return {
        "available": True,
        "source": "met_norway",
        "temperature_c": round(current_temp, 1) if current_temp is not None else None,
        "relative_humidity": round(current_rh, 1) if current_rh is not None else None,
        "apparent_c": round(cur_hi, 1) if cur_hi is not None else None,
        "heat_index_c": round(cur_hi, 1) if cur_hi is not None else None,
        "peak_heat_index_c": round(peak_hi, 1) if peak_hi is not None else None,
        "peak_at": peak_at,
        "risk_score": round(score, 1),
        "risk_level": risk_level_from_score(score),
        "reasons": _heat_reasons(current_temp, cur_hi, peak_hi),
    }


def _fetch_heat_zone(z: dict[str, Any]) -> dict[str, Any]:
    """Open-Meteo heat fetch with a live MET Norway fallback."""
    try:
        return _fetch_heat_zone_open_meteo(z)
    except Exception as exc:  # provider/network failure — try the fallback live feed
        primary_error = f"Open-Meteo {type(exc).__name__}"
    row = _fetch_heat_zone_metno(z)
    row["fallback_reason"] = primary_error
    return row


def _heat_reasons(temp_c: Any, cur_hi: Optional[float], peak_hi: Optional[float]) -> list[str]:
    out: list[str] = []
    if cur_hi is not None:
        out.append(f"Current heat index {cur_hi:.1f} °C")
    if peak_hi is not None and (cur_hi is None or peak_hi > cur_hi + 0.5):
        out.append(f"Forecast peak heat index {peak_hi:.1f} °C in the next 48h")
    if temp_c is not None and float(temp_c) >= 40.0:
        out.append("Air temperature at/above 40 °C")
    if not out:
        out.append("No heat stress signal from current forecast")
    return out


def _heat_demo(zones: list[dict[str, Any]]) -> dict[str, Any]:
    """Clearly-labelled synthetic heat scenario for offline demonstrations."""
    per_zone = []
    for i, z in enumerate(zones):
        hi = 42.0 + (z.get("low_lying_score", 0) or 0) / 100.0 * 4.0 + i * 0.4
        score = _heat_score(hi)
        per_zone.append(
            {
                "zone_id": z["zone_id"],
                "zone_name": z["zone_name"],
                "latitude": z["latitude"],
                "longitude": z["longitude"],
                "available": True,
                "temperature_c": round(hi - 6.0, 1),
                "relative_humidity": 55.0,
                "apparent_c": round(hi, 1),
                "heat_index_c": round(hi, 1),
                "peak_heat_index_c": round(hi + 1.5, 1),
                "peak_at": None,
                "risk_score": round(score, 1),
                "risk_level": risk_level_from_score(score),
                "reasons": [f"Demo scenario heat index {hi:.1f} °C (not live data)"],
            }
        )
    return {
        "available": True,
        "data_source": "demo_scenario",
        "source_label": "Demo scenario — synthetic heat values",
        "fetched_at": _now_iso(),
        "zones": per_zone,
        "note": "Synthetic values for demonstration. Not live weather.",
    }


def get_heat_assessment(
    zones: list[dict[str, Any]], demo: bool = False
) -> dict[str, Any]:
    if demo:
        return _heat_demo(zones)
    if config.OFFLINE_MODE:
        return {
            "available": False,
            "data_source": "offline_mode",
            "source_label": "Offline mode — heat feed disabled",
            "reason": "OFFLINE_MODE is enabled; no live temperature/humidity feed is requested.",
            "fetched_at": None,
            "zones": [],
        }

    cached = _cache_get(_heat_cache)
    if cached is not None:
        return cached

    per_zone: list[dict[str, Any]] = []
    errors: list[str] = []
    if zones:
        workers = min(5, len(zones))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {pool.submit(_fetch_heat_zone, z): z for z in zones}
            for future in as_completed(futures):
                z = futures[future]
                try:
                    row = future.result()
                except Exception as exc:  # both live providers failed for this zone
                    errors.append(f"{z['zone_id']}: {type(exc).__name__}")
                    continue
                per_zone.append(
                    {
                        "zone_id": z["zone_id"],
                        "zone_name": z["zone_name"],
                        "latitude": z["latitude"],
                        "longitude": z["longitude"],
                        **row,
                    }
                )

    if not per_zone:
        reason = "Live heat feed unavailable."
        if errors:
            reason = f"Live heat feed unavailable ({'; '.join(errors[:3])})."
        return {
            "available": False,
            "data_source": "open_meteo",
            "source_label": "Open-Meteo / MET Norway (temperature/humidity)",
            "reason": reason,
            "errors": errors,
            "fetched_at": None,
            "zones": [],
        }

    used_metno = any(row.get("source") == "met_norway" for row in per_zone)
    result = {
        "available": True,
        "data_source": "met_norway" if used_metno else "open_meteo",
        "source_label": (
            "MET Norway current + 48h hourly (live fallback)"
            if used_metno
            else "Open-Meteo current + 48h hourly (temperature/humidity)"
        ),
        "fetched_at": _now_iso(),
        "peak_horizon_hours": 48,
        "zones": sorted(per_zone, key=lambda r: r["risk_score"], reverse=True),
        "note": (
            "Heat index is a calculated comfort/stress index from live temperature and "
            "humidity. It is not a medical or mortality forecast."
        ),
    }
    if errors:
        result["partial_errors"] = errors
    _heat_cache["at"] = time.monotonic()
    _heat_cache["data"] = result
    return result


# ---------------------------------------------------------------------------
# Earthquake
# ---------------------------------------------------------------------------

def _parse_usgs(payload: dict[str, Any]) -> list[dict[str, Any]]:
    events = []
    for feat in payload.get("features") or []:
        props = feat.get("properties") or {}
        geom = feat.get("geometry") or {}
        coords = geom.get("coordinates") or []
        if len(coords) < 2:
            continue
        lon, lat = float(coords[0]), float(coords[1])
        mag = props.get("mag")
        if mag is None:
            continue
        dist = haversine_km(HYDERABAD_CENTER[0], HYDERABAD_CENTER[1], lat, lon)
        events.append(
            {
                "event_id": feat.get("id"),
                "magnitude": float(mag),
                "place": props.get("place"),
                "time_ms": props.get("time"),
                "depth_km": coords[2] if len(coords) > 2 else None,
                "latitude": lat,
                "longitude": lon,
                "distance_km": round(dist, 1),
            }
        )
    return events


def _mmi_estimate(magnitude: float, distance_km: float, low_lying: float) -> float:
    """Distance-attenuated intensity estimate + local soil amplification proxy.

    Simplified attenuation (not a site-specific GMPE): MMI ~ 1.5M - 2.5log10(R) + 2,
    with a bounded amplification from the zone's low-lying score.
    """
    r = max(5.0, float(distance_km))
    mmi = 1.5 * float(magnitude) - 2.5 * math.log10(r) + 2.0
    mmi += max(0.0, min(100.0, float(low_lying or 0))) / 100.0 * 0.9
    return max(1.0, min(10.0, mmi))


def get_earthquake_assessment(
    zones: list[dict[str, Any]], demo: bool = False
) -> dict[str, Any]:
    if demo:
        per_zone = []
        for z in zones:
            mag = 5.4
            dist = 60.0 + (100 - (z.get("low_lying_score") or 0))
            mmi = _mmi_estimate(mag, dist, z.get("low_lying_score") or 0)
            score = max(0.0, min(100.0, (mmi - 2.0) / 8.0 * 100.0))
            per_zone.append(
                {
                    "zone_id": z["zone_id"],
                    "zone_name": z["zone_name"],
                    "latitude": z["latitude"],
                    "longitude": z["longitude"],
                    "available": True,
                    "mmi": round(mmi, 1),
                    "nearest_event_km": round(dist, 1),
                    "nearest_magnitude": mag,
                    "risk_score": round(score, 1),
                    "risk_level": risk_level_from_score(score),
                }
            )
        return {
            "available": True,
            "data_source": "demo_scenario",
            "source_label": "Demo scenario — synthetic M5.4 event",
            "fetched_at": _now_iso(),
            "event_count": 1,
            "nearest_event_km": 100.0,
            "max_magnitude": 5.4,
            "events": [],
            "aftershock": {"likelihood": 0.55, "basis": "demo scenario (synthetic)"},
            "zones": per_zone,
            "note": "Synthetic seismic scenario for demonstration. Not a live feed.",
        }

    if config.OFFLINE_MODE:
        return {
            "available": False,
            "data_source": "offline_mode",
            "source_label": "Offline mode — seismic feed disabled",
            "reason": "OFFLINE_MODE is enabled; the USGS feed is not requested.",
            "fetched_at": None,
            "events": [],
            "zones": [],
        }

    cached = _cache_get(_quake_cache)
    if cached is not None:
        return cached

    try:
        resp = requests.get(USGS_FEED_URL, timeout=config.WEATHER_API_TIMEOUT)
        resp.raise_for_status()
        events = _parse_usgs(resp.json())
    except Exception as exc:
        return {
            "available": False,
            "data_source": "usgs",
            "source_label": "USGS M2.5+ feed (last 7 days)",
            "reason": f"Live seismic feed unavailable ({type(exc).__name__}).",
            "fetched_at": None,
            "events": [],
            "zones": [],
        }

    nearby = sorted(
        [e for e in events if e["distance_km"] <= 500.0],
        key=lambda e: (e["distance_km"]),
    )
    per_zone = []
    for z in zones:
        zone_events = sorted(
            nearby,
            key=lambda e: haversine_km(
                z["latitude"], z["longitude"], e["latitude"], e["longitude"]
            ),
        )
        nearest = zone_events[0] if zone_events else None
        if nearest:
            dist = haversine_km(
                z["latitude"], z["longitude"], nearest["latitude"], nearest["longitude"]
            )
            mmi = _mmi_estimate(
                nearest["magnitude"], dist, z.get("low_lying_score") or 0
            )
        else:
            dist = None
            mmi = 1.0
        score = max(0.0, min(100.0, (mmi - 2.0) / 8.0 * 100.0))
        per_zone.append(
            {
                "zone_id": z["zone_id"],
                "zone_name": z["zone_name"],
                "latitude": z["latitude"],
                "longitude": z["longitude"],
                "available": True,
                "mmi": round(mmi, 1),
                "nearest_event_km": round(dist, 1) if dist is not None else None,
                "nearest_magnitude": nearest["magnitude"] if nearest else None,
                "risk_score": round(score, 1),
                "risk_level": risk_level_from_score(score),
            }
        )

    max_mag = max([e["magnitude"] for e in nearby], default=0.0)
    aftershock = None
    if max_mag >= 4.5:
        likelihood = max(0.0, min(0.85, 0.25 + 0.1 * (max_mag - 4.5)))
        aftershock = {
            "likelihood": round(likelihood, 2),
            "basis": (
                f"Heuristic: mainshock M{max_mag:.1f} within 500 km in the last 7 days. "
                "Not a seismological aftershock forecast."
            ),
        }

    result = {
        "available": True,
        "data_source": "usgs",
        "source_label": "USGS M2.5+ feed (last 7 days, 500 km radius)",
        "fetched_at": _now_iso(),
        "event_count": len(nearby),
        "max_magnitude": max_mag or None,
        "nearest_event_km": nearby[0]["distance_km"] if nearby else None,
        "events": nearby[:8],
        "aftershock": aftershock,
        "zones": sorted(per_zone, key=lambda r: r["risk_score"], reverse=True),
        "note": (
            "Intensity is a simplified distance-attenuation estimate with a soil proxy. "
            "It is not a ShakeMap or an engineering assessment."
        ),
    }
    _quake_cache["at"] = time.monotonic()
    _quake_cache["data"] = result
    return result


# ---------------------------------------------------------------------------
# Composite (single pane of glass)
# ---------------------------------------------------------------------------

def build_overview(
    zones: list[dict[str, Any]],
    flood_zones: list[dict[str, Any]],
    *,
    demo: bool = False,
    flood_meta: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    heat = get_heat_assessment(zones, demo=demo)
    quake = get_earthquake_assessment(zones, demo=demo)

    flood_by_id = {z["zone_id"]: z for z in flood_zones}
    heat_by_id = {z["zone_id"]: z for z in heat.get("zones", [])}
    quake_by_id = {z["zone_id"]: z for z in quake.get("zones", [])}

    merged = []
    level_counts = {"Low": 0, "Moderate": 0, "High": 0, "Critical": 0}
    dominant_counts: dict[str, int] = {}
    for z in zones:
        zid = z["zone_id"]
        flood = flood_by_id.get(zid)
        flood_score = float(flood["risk_score"]) if flood else 0.0
        heat_row = heat_by_id.get(zid) or {}
        quake_row = quake_by_id.get(zid) or {}
        heat_score = float(heat_row.get("risk_score") or 0.0)
        quake_score = float(quake_row.get("risk_score") or 0.0)

        candidates = [
            ("flood", flood_score),
            ("heatwave", heat_score),
            ("earthquake", quake_score),
        ]
        dominant_key, dominant_score = max(candidates, key=lambda c: c[1])
        merged.append(
            {
                "zone_id": zid,
                "zone_name": z["zone_name"],
                "latitude": z["latitude"],
                "longitude": z["longitude"],
                "hazards": {
                    "flood": {
                        "score": round(flood_score, 1),
                        "level": risk_level_from_score(flood_score),
                        "available": bool(flood),
                        "detail": (flood.get("reasons") or [])[:2] if flood else [],
                    },
                    "heatwave": {
                        "score": round(heat_score, 1),
                        "level": risk_level_from_score(heat_score),
                        "available": bool(heat_row.get("available")),
                        "detail": (heat_row.get("reasons") or [])[:2],
                        "metrics": {
                            key: heat_row.get(key)
                            for key in (
                                "temperature_c",
                                "relative_humidity",
                                "heat_index_c",
                                "peak_heat_index_c",
                                "peak_at",
                                "apparent_c",
                            )
                        },
                    },
                    "earthquake": {
                        "score": round(quake_score, 1),
                        "level": risk_level_from_score(quake_score),
                        "available": bool(quake_row.get("available")),
                        "detail": (
                            [
                                f"Est. intensity MMI {quake_row.get('mmi')}",
                                f"Nearest M{quake_row.get('nearest_magnitude')} at "
                                f"{quake_row.get('nearest_event_km')} km",
                            ]
                            if quake_row.get("nearest_magnitude") is not None
                            else ["No M2.5+ event within 500 km in the last 7 days"]
                        ),
                    },
                },
                "overall": {
                    "hazard": dominant_key,
                    "hazard_label": HAZARD_LABELS[dominant_key],
                    "score": round(dominant_score, 1),
                    "level": risk_level_from_score(dominant_score),
                },
            }
        )
        level_counts[risk_level_from_score(dominant_score)] += 1
        dominant_counts[dominant_key] = dominant_counts.get(dominant_key, 0) + 1

    merged.sort(key=lambda r: r["overall"]["score"], reverse=True)
    dominant_hazard = (
        max(dominant_counts.items(), key=lambda kv: kv[1])[0] if dominant_counts else "flood"
    )

    def _summary(block: dict[str, Any], key: str) -> dict[str, Any]:
        rows = block.get("zones") or []
        top = rows[0] if rows else None
        return {
            "available": bool(block.get("available")),
            "data_source": block.get("data_source"),
            "source_label": block.get("source_label"),
            "reason": block.get("reason"),
            "fetched_at": block.get("fetched_at"),
            "peak_score": top.get(key) if top else None,
            "peak_level": top.get("risk_level") if top else None,
            "note": block.get("note"),
        }

    heat_summary = _summary(heat, "risk_score")
    heat_summary["peak_heat_index_c"] = (
        heat.get("zones", [{}])[0].get("peak_heat_index_c") if heat.get("zones") else None
    )
    quake_summary = _summary(quake, "risk_score")
    quake_summary.update(
        {
            "event_count": quake.get("event_count"),
            "max_magnitude": quake.get("max_magnitude"),
            "nearest_event_km": quake.get("nearest_event_km"),
            "aftershock": quake.get("aftershock"),
            "events": quake.get("events", [])[:5],
        }
    )

    flood_summary = {
        "available": True,
        "data_source": (flood_meta or {}).get("mode", "live_open_meteo_forecast"),
        "source_label": (flood_meta or {}).get("source_label"),
        "fetched_at": (flood_meta or {}).get("fetched_at"),
        "peak_score": max([float(z["risk_score"]) for z in flood_zones], default=0.0),
        "peak_level": risk_level_from_score(
            max([float(z["risk_score"]) for z in flood_zones], default=0.0)
        ),
        "note": "Flood exposure: R = 0.40·P + 0.30·D + 0.30·L (rainfall, drainage, terrain).",
    }

    return {
        "generated_at": _now_iso(),
        "demo_scenario": bool(demo),
        "hazards": {
            "flood": flood_summary,
            "heatwave": heat_summary,
            "earthquake": quake_summary,
        },
        "summary": {
            "dominant_hazard": dominant_hazard,
            "dominant_hazard_label": HAZARD_LABELS.get(dominant_hazard, dominant_hazard),
            "counts": level_counts,
            "zones": len(merged),
        },
        "zones": merged,
    }


# ---------------------------------------------------------------------------
# Citizen / officer safety guidance
# ---------------------------------------------------------------------------

_GUIDANCE: dict[str, dict[str, dict[str, Any]]] = {
    "flood": {
        "en": {
            "headline": "Urban Flood",
            "do": [
                "Move to higher floors; never walk or drive through moving water.",
                "Switch off electricity at the mains if water is entering.",
                "Call 108 for medical emergencies, 100 for police, 101 for fire.",
            ],
            "avoid": [
                "Do not enter underpasses, cellars, or nala edges.",
                "Do not drink tap water until the advisory is lifted.",
            ],
            "officer": [
                "Open preparedness checklist for High/Critical zones.",
                "Stage rescue units near low-lying junctions before peak rainfall.",
            ],
        },
        "hi": {
            "headline": "शहरी बाढ़",
            "do": [
                "ऊपरी मंज़िल पर जाएँ; बहते पानी में कभी न चलें या गाड़ी न चलाएँ।",
                "पानी घर में घुस रहा हो तो मुख्य स्विच से बिजली बंद करें।",
                "मेडिकल आपातकाल के लिए 108, पुलिस के लिए 100, दमकल के लिए 101 पर कॉल करें।",
            ],
            "avoid": [
                "अंडरपास, तहखाने और नाले के किनारे न जाएँ।",
                "चेतावनी हटने तक नल का पानी न पिएँ।",
            ],
            "officer": [
                "उच्च/गंभीर क्षेत्रों की तैयारी सूची खोलें।",
                "बारिश के चरम से पहले राहत टीमों को निचले इलाकों के पास तैनात करें।",
            ],
        },
        "te": {
            "headline": "పట్టణ వరద",
            "do": [
                "పై అంతస్తులకు వెళ్లండి; ప్రవహించే నీటిలో ఎప్పుడూ నడవకండి, వాహనం నడపకండి.",
                "ఇంట్లోకి నీరు చేరుతుంటే మెయిన్ స్విచ్ ద్వారా విద్యుత్ ఆపండి.",
                "వైద్య అత్యవసరానికి 108, పోలీసులకు 100, అగ్నిమాపకానికి 101కి కాల్ చేయండి.",
            ],
            "avoid": [
                "అండర్‌పాస్, నేలమాళిగలు, వాగు ఒడ్డులకు వెళ్లకండి.",
                "హెచ్చరిక ఉపసంహరించే వరకు కుళాయి నీరు తాగకండి.",
            ],
            "officer": [
                "అధిక/క్లిష్ట ప్రాంతాల తయారీ జాబితాను తెరవండి.",
                "వర్షం గరిష్ఠానికి ముందు రక్షణ బృందాలను నీచ ప్రాంతాల దగ్గర మోహరించండి.",
            ],
        },
    },
    "heatwave": {
        "en": {
            "headline": "Heatwave",
            "do": [
                "Drink water every 20–30 minutes; avoid alcohol and very sugary drinks.",
                "Move to a shaded or air-cooled space between 12:00 and 16:00.",
                "Check on elderly neighbours, outdoor workers, and infants.",
                "Call 108 immediately for confusion, hot dry skin, or fainting.",
            ],
            "avoid": [
                "Do not leave children or pets in parked vehicles.",
                "Avoid heavy outdoor work during peak afternoon heat.",
            ],
            "officer": [
                "Open cooling centres and drinking-water points in high-risk wards.",
                "Pre-position ORS and ambulance cover for outdoor-worker clusters.",
            ],
        },
        "hi": {
            "headline": "लू (हीटवेव)",
            "do": [
                "हर 20–30 मिनट में पानी पिएँ; शराब और बहुत मीठे पेय से बचें।",
                "12:00 से 16:00 के बीच छाया या ठंडी जगह पर रहें।",
                "बुज़ुर्ग पड़ोसियों, बाहर काम करने वालों और शिशुओं का ध्यान रखें।",
                "भ्रम, गर्म सूखी त्वचा या बेहोशी पर तुरंत 108 पर कॉल करें।",
            ],
            "avoid": [
                "बच्चों या पालतू जानवरों को खड़ी गाड़ी में न छोड़ें।",
                "दोपहर की तेज़ गर्मी में भारी बाहरी काम न करें।",
            ],
            "officer": [
                "उच्च जोखिम वाले वार्डों में कूलिंग सेंटर और पेयजल केंद्र खोलें।",
                "बाहर काम करने वालों के लिए ORS और एम्बुलेंस कवर पहले से तैयार रखें।",
            ],
        },
        "te": {
            "headline": "వేడి గాలుల (హీట్‌వేవ్)",
            "do": [
                "ప్రతి 20–30 నిమిషాలకు నీరు తాగండి; మద్యం, ఎక్కువ చక్కెర పానీయాలు మానండి.",
                "12:00–16:00 మధ్య నీడ లేదా చల్లని ప్రదేశంలో ఉండండి.",
                "వృద్ధులు, బయట పనిచేసేవారు, చిన్నపిల్లలను గమనించండి.",
                "గందరగోళం, వేడి పొడి చర్మం, మూర్ఛ వస్తే వెంటనే 108కి కాల్ చేయండి.",
            ],
            "avoid": [
                "పిల్లలు, పెంపుడు జంతువులను ఆపివున్న వాహనంలో వదిలి వెళ్లకండి.",
                "మధ్యాహ్నం ఎండలో భారీ పనులు చేయకండి.",
            ],
            "officer": [
                "అధిక ప్రమాద వార్డుల్లో కూలింగ్ సెంటర్లు, తాగునీటి కేంద్రాలు తెరవండి.",
                "బయట పనిచేసేవారికి ORS, అంబులెన్స్ కవర్ ముందుగా సిద్ధం చేయండి.",
            ],
        },
    },
    "earthquake": {
        "en": {
            "headline": "Earthquake",
            "do": [
                "DROP, COVER under a sturdy table, and HOLD ON until shaking stops.",
                "If outdoors, move to an open area away from buildings, walls, and power lines.",
                "After shaking, check for gas leaks and structural cracks before re-entry.",
                "Call 108 for injuries, 100 for police, 101 for fire and rescue.",
            ],
            "avoid": [
                "Do not use lifts during or immediately after shaking.",
                "Do not shelter beside windows, mirrors, or heavy cupboards.",
            ],
            "officer": [
                "Activate structural assessment teams for the nearest-intensity zones.",
                "Check hospital surge capacity and open designated relief camps.",
            ],
        },
        "hi": {
            "headline": "भूकंप",
            "do": [
                "झटके रुकने तक झुकें, मज़बूत मेज़ के नीचे छिपें और पकड़े रहें।",
                "बाहर हों तो इमारतों, दीवारों और बिजली की लाइनों से दूर खुले स्थान पर जाएँ।",
                "झटकों के बाद गैस रिसाव और दरारें जाँचें, फिर घर में लौटें।",
                "चोट के लिए 108, पुलिस के लिए 100, दमकल/बचाव के लिए 101 पर कॉल करें।",
            ],
            "avoid": [
                "झटकों के दौरान और तुरंत बाद लिफ्ट का उपयोग न करें।",
                "खिड़कियों, शीशों या भारी अलमारियों के पास न छिपें।",
            ],
            "officer": [
                "निकटतम तीव्रता वाले क्षेत्रों के लिए भवन जाँच टीमें सक्रिय करें।",
                "अस्पतालों की क्षमता जाँचें और राहत शिविर खोलें।",
            ],
        },
        "te": {
            "headline": "భూకంపం",
            "do": [
                "కంపనం ఆగే వరకు వంగి, గట్టి బల్ల కింద దాక్కుని పట్టుకోండి.",
                "బయట ఉంటే భవనాలు, గోడలు, విద్యుత్ లైన్లకు దూరంగా ఖాళీ ప్రదేశానికి వెళ్లండి.",
                "కంపనం తర్వాత గ్యాస్ లీక్, పగుళ్లు పరిశీలించి తర్వాత లోపలికి వెళ్లండి.",
                "గాయాలకు 108, పోలీసులకు 100, అగ్ని/రక్షణకు 101కి కాల్ చేయండి.",
            ],
            "avoid": [
                "కంపనం సమయంలో, వెంటనే తర్వాత లిఫ్ట్ ఉపయోగించకండి.",
                "కిటికీలు, అద్దాలు, బరువైన బీరువాల పక్కన దాక్కోకండి.",
            ],
            "officer": [
                "అత్యధిక తీవ్రత ఉన్న ప్రాంతాలకు భవన పరిశీలన బృందాలను పంపండి.",
                "ఆసుపత్రుల సామర్థ్యం చూసి, ఉపశమన శిబిరాలు తెరవండి.",
            ],
        },
    },
}


def get_hazard_guidance(hazard: str, language: str = "en") -> dict[str, Any]:
    h = (hazard or "flood").strip().lower()
    if h not in _GUIDANCE:
        h = "flood"
    lang = (language or "en").strip().lower()
    if lang not in _GUIDANCE[h]:
        lang = "en"
    data = _GUIDANCE[h][lang]
    return {
        "hazard": h,
        "label": HAZARD_LABELS[h],
        "language": lang,
        "emergency_numbers": {"ambulance": "108", "police": "100", "fire": "101"},
        "headline": data["headline"],
        "do": data["do"],
        "avoid": data["avoid"],
        "officer_actions": data["officer"],
    }
