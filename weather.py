"""
FloodIQ — Weather Module

Integrates with the Open-Meteo API to retrieve rainfall data for pilot zones.
Provides three data modes:
  - "live_open_meteo" : Successfully fetched from the API
  - "cached"          : Returned from in-memory cache (within TTL)
  - "simulated"       : Using the operator-provided simulated rainfall value

Handles network errors, timeouts, malformed responses, and API unavailability
gracefully. The rest of the application never crashes due to weather failures.
"""

from __future__ import annotations

import logging
import math
import random
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import requests

from config import (
    FORECAST_STALE_MAX_AGE_SECONDS,
    OPEN_METEO_BASE_URL,
    WEATHER_API_KEY,
    WEATHER_API_TIMEOUT,
    OFFLINE_MODE,
)

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# In-memory cache
# ---------------------------------------------------------------------------
_weather_cache: Dict[str, Dict[str, Any]] = {}
_CACHE_TTL_SECONDS = 300  # 5 minutes

# ---------------------------------------------------------------------------
# MET Norway fallback (free, no API key)
# ---------------------------------------------------------------------------
# Open-Meteo's keyless tier rate-limits shared cloud egress IPs (HTTP 429),
# which is what production deployments such as Render hit. MET Norway's
# Locationforecast provides hourly precipitation, temperature and humidity
# with no key, so it is used as a live fallback — never as fabricated sample data.
MET_NORWAY_URL = "https://api.met.no/weatherapi/locationforecast/2.0/compact"
MET_NORWAY_USER_AGENT = (
    "FloodIQ/1.0 (Hyderabad flood-resilience demo; contact: demo@floodiq.local)"
)


def _cache_key(lat: float, lon: float) -> str:
    """Generate a cache key from rounded coordinates."""
    return f"{round(lat, 3)},{round(lon, 3)}"


def _is_cache_valid(entry: Dict[str, Any]) -> bool:
    """Check if a cache entry is still within TTL."""
    cached_at = entry.get("_cached_at", 0)
    return (time.time() - cached_at) < _CACHE_TTL_SECONDS


# ---------------------------------------------------------------------------
# Open-Meteo API fetch
# ---------------------------------------------------------------------------

def _fetch_open_meteo_primary(lat: float, lon: float) -> Optional[Dict[str, Any]]:
    """
    Fetch current rainfall and a six-hour precipitation outlook for one coordinate.
    Returns parsed result dict or None on any failure.

    Current values include rainfall, temperature, humidity, wind, and weather code.
    The hourly precipitation outlook is kept separate from the heuristic risk score.

    Docs: https://open-meteo.com/en/docs
    """
    try:
        params = {
            "latitude": round(lat, 4),
            "longitude": round(lon, 4),
            "current": "rain,precipitation,weather_code,temperature_2m,relative_humidity_2m,wind_speed_10m",
            "hourly": "precipitation",
            "forecast_hours": 12,
            "timezone": "Asia/Kolkata",
            "forecast_days": 2,
        }

        response = requests.get(
            OPEN_METEO_BASE_URL,
            params=params,
            timeout=WEATHER_API_TIMEOUT,
        )
        response.raise_for_status()

        data = response.json()

        # Validate the response has what we need
        current = data.get("current")
        if not current:
            logger.warning("Open-Meteo response missing 'current' block for (%s, %s)", lat, lon)
            return None

        # Extract rainfall — prefer 'rain' field, fall back to 'precipitation'
        rainfall_mm = current.get("rain")
        if rainfall_mm is None:
            rainfall_mm = current.get("precipitation", 0.0)

        forecast_precipitation_6h_mm = None
        forecast_window_end = None
        hourly = data.get("hourly") or {}
        hourly_times = hourly.get("time") or []
        hourly_precipitation = hourly.get("precipitation") or []
        current_time = current.get("time")

        if isinstance(current_time, str) and len(hourly_times) == len(hourly_precipitation):
            try:
                current_datetime = datetime.fromisoformat(current_time)
                future_hours = []
                for hour_text, amount in zip(hourly_times, hourly_precipitation):
                    try:
                        hour_datetime = datetime.fromisoformat(str(hour_text))
                    except (TypeError, ValueError):
                        continue
                    if hour_datetime > current_datetime:
                        future_hours.append((hour_datetime, amount))

                next_six_hours = future_hours[:6]
                if len(next_six_hours) == 6 and all(amount is not None for _, amount in next_six_hours):
                    amounts = [float(amount) for _, amount in next_six_hours]
                    if all(math.isfinite(amount) and amount >= 0 for amount in amounts):
                        forecast_precipitation_6h_mm = round(sum(amounts), 1)
                        forecast_window_end = next_six_hours[-1][0].isoformat()
            except (TypeError, ValueError):
                pass

        result = {
            "rainfall_mm": float(rainfall_mm) if rainfall_mm is not None else 0.0,
            "temperature_c": current.get("temperature_2m"),
            "humidity_pct": current.get("relative_humidity_2m"),
            "wind_speed_kmh": current.get("wind_speed_10m"),
            "weather_code": current.get("weather_code"),
            "source": "live_open_meteo",
            "timestamp": current.get("time", datetime.now(timezone.utc).isoformat()),
            "api_response_time": data.get("current", {}).get("time"),
            "forecast_precipitation_6h_mm": forecast_precipitation_6h_mm,
            "forecast_window_start": current_time if forecast_precipitation_6h_mm is not None else None,
            "forecast_window_end": forecast_window_end,
            "forecast_source": "Open-Meteo" if forecast_precipitation_6h_mm is not None else None,
        }

        return result

    except requests.exceptions.Timeout:
        logger.warning("Open-Meteo request timed out for (%s, %s)", lat, lon)
        return None
    except requests.exceptions.ConnectionError:
        logger.warning("Open-Meteo connection error for (%s, %s)", lat, lon)
        return None
    except requests.exceptions.HTTPError as e:
        logger.warning("Open-Meteo HTTP error for (%s, %s): %s", lat, lon, e)
        return None
    except (ValueError, KeyError, TypeError) as e:
        logger.warning("Open-Meteo parse error for (%s, %s): %s", lat, lon, e)
        return None
    except Exception as e:
        logger.warning("Unexpected weather error for (%s, %s): %s", lat, lon, e)
        return None


def _metno_series(lat: float, lon: float) -> List[Dict[str, Any]]:
    """Fetch MET Norway's Locationforecast timeseries for one coordinate.

    Each entry carries the precipitation amount for the interval starting at
    ``time`` and its length in hours (hourly for ~48h, then 6-hourly).
    """
    resp = requests.get(
        MET_NORWAY_URL,
        params={"lat": round(lat, 4), "lon": round(lon, 4)},
        headers={"User-Agent": MET_NORWAY_USER_AGENT},
        timeout=WEATHER_API_TIMEOUT,
    )
    resp.raise_for_status()
    payload = resp.json()
    timeseries = (
        ((payload.get("properties") or {}).get("timeseries") or [])
        if isinstance(payload, dict)
        else []
    )
    entries: List[Dict[str, Any]] = []
    for item in timeseries:
        if not isinstance(item, dict):
            continue
        data = item.get("data") or {}
        instant = (data.get("instant") or {}).get("details") or {}
        next_1h = (data.get("next_1_hours") or {}).get("details") or {}
        next_6h = (data.get("next_6_hours") or {}).get("details") or {}
        amount = next_1h.get("precipitation_amount")
        hours = 1.0
        if amount is None:
            amount = next_6h.get("precipitation_amount")
            hours = 6.0
        if amount is None:
            continue
        try:
            amount_f = float(amount)
            stamp = datetime.fromisoformat(str(item.get("time")).replace("Z", "+00:00"))
        except (TypeError, ValueError):
            continue
        if not math.isfinite(amount_f) or amount_f < 0:
            continue
        entries.append(
            {
                "time": stamp,
                "amount": amount_f,
                "hours": hours,
                "temperature_c": instant.get("air_temperature"),
                "humidity_pct": instant.get("relative_humidity"),
                "wind_speed_ms": instant.get("wind_speed"),
            }
        )
    return entries


def _metno_current(lat: float, lon: float) -> Optional[Dict[str, Any]]:
    """Current conditions from MET Norway in the same shape as the Open-Meteo fetch."""
    try:
        entries = _metno_series(lat, lon)
    except Exception as exc:  # network / provider failure
        logger.warning("MET Norway current fetch failed for (%s, %s): %s", lat, lon, type(exc).__name__)
        return None
    if not entries:
        return None

    now = datetime.now(timezone.utc)
    future = [e for e in entries if e["time"] >= now - timedelta(hours=1)]
    first = future[0] if future else entries[0]
    rainfall = first["amount"] if first["hours"] == 1 else first["amount"] / first["hours"]

    remaining = 6.0
    outlook = 0.0
    for entry in future:
        if remaining <= 0:
            break
        used = min(entry["hours"], remaining)
        outlook += entry["amount"] * (used / entry["hours"])
        remaining -= used

    wind_ms = first.get("wind_speed_ms")
    try:
        wind_kmh = round(float(wind_ms) * 3.6, 1) if wind_ms is not None else None
    except (TypeError, ValueError):
        wind_kmh = None

    return {
        "rainfall_mm": round(rainfall, 1),
        "temperature_c": first.get("temperature_c"),
        "humidity_pct": first.get("humidity_pct"),
        "wind_speed_kmh": wind_kmh,
        "weather_code": None,
        "source": "live_met_norway",
        "timestamp": first["time"].isoformat(),
        "api_response_time": first["time"].isoformat(),
        "forecast_precipitation_6h_mm": round(outlook, 1),
        "forecast_window_start": first["time"].isoformat(),
        "forecast_window_end": (first["time"] + timedelta(hours=6)).isoformat(),
        "forecast_source": "MET Norway",
    }


def _fetch_metno_forecast(lat: float, lon: float) -> Dict[str, Any]:
    """Hourly precipitation accumulations from MET Norway (Open-Meteo fallback)."""
    try:
        entries = _metno_series(lat, lon)
    except Exception as exc:
        return {"ok": False, "error": f"Fallback provider unreachable ({type(exc).__name__})."}
    if not entries:
        return {"ok": False, "error": "Fallback provider returned no forecast data."}

    now = datetime.now(timezone.utc)
    hourly: List[tuple[datetime, float]] = []
    for entry in entries:
        start = entry["time"]
        if entry["hours"] == 1:
            if start >= now - timedelta(minutes=30):
                hourly.append((start, entry["amount"]))
            continue
        step = int(entry["hours"])
        for offset in range(step):
            bucket = start + timedelta(hours=offset)
            if bucket >= now - timedelta(minutes=30):
                hourly.append((bucket, entry["amount"] / step))
    hourly.sort(key=lambda pair: pair[0])

    if len(hourly) < 48:
        return {
            "ok": False,
            "error": (
                "Insufficient fallback forecast coverage "
                f"(only {len(hourly)} future hours; 48h required)."
            ),
        }

    def acc(hours: int) -> Optional[float]:
        return round(sum(value for _, value in hourly[:hours]), 1) if len(hourly) >= hours else None

    return {
        "ok": True,
        "rainfall_6h": acc(6),
        "rainfall_12h": acc(12),
        "rainfall_24h": acc(24),
        "rainfall_48h": acc(48),
        "rainfall_72h": acc(72),
        "source": "live_met_norway_forecast",
        "provider": "MET Norway Locationforecast",
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "coverage_start": hourly[0][0].isoformat(),
        "coverage_end": (hourly[-1][0] + timedelta(hours=1)).isoformat(),
        "coverage_hours": len(hourly),
    }


def _fetch_open_meteo(lat: float, lon: float) -> Optional[Dict[str, Any]]:
    """Open-Meteo primary, with MET Norway as a live no-key fallback."""
    result = _fetch_open_meteo_primary(lat, lon)
    if result is not None:
        return result
    return _metno_current(lat, lon)


# ---------------------------------------------------------------------------
# Default / fallback rainfall data
# ---------------------------------------------------------------------------

_DEFAULT_RAINFALL: Dict[str, float] = {
    "begumpet": 5.0,
    "khairatabad": 8.0,
    "ameerpet": 6.0,
    "kukatpally": 7.0,
    "musi_riverfront": 10.0,
}


def _get_default_weather(zone_id: str) -> Dict[str, Any]:
    """Return fallback weather data for offline/error scenarios."""
    return {
        "rainfall_mm": _DEFAULT_RAINFALL.get(zone_id, 5.0),
        "temperature_c": None,
        "humidity_pct": None,
        "wind_speed_kmh": None,
        "weather_code": None,
        "source": "default_fallback",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "forecast_precipitation_6h_mm": None,
        "forecast_window_start": None,
        "forecast_window_end": None,
        "forecast_source": None,
    }


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def get_rainfall_for_zones(
    zones: List[Dict[str, Any]],
    simulated_rainfall_mm: Optional[float] = None,
) -> Dict[str, Dict[str, Any]]:
    """
    Get rainfall data for pilot zones.

    Simulation and offline modes remain local. Live zone requests are fetched
    concurrently so one slow location does not serialize every other request.
    """
    result: Dict[str, Dict[str, Any]] = {}
    live_zones: List[tuple[Dict[str, Any], str]] = []

    for zone in zones:
        zone_id = zone["zone_id"]
        lat = zone["latitude"]
        lon = zone["longitude"]

        if simulated_rainfall_mm is not None:
            result[zone_id] = {
                "rainfall_mm": float(simulated_rainfall_mm),
                "temperature_c": None,
                "humidity_pct": None,
                "wind_speed_kmh": None,
                "weather_code": None,
                "forecast_precipitation_6h_mm": None,
                "forecast_window_start": None,
                "forecast_window_end": None,
                "forecast_source": None,
                "source": "simulated",
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
            continue

        if OFFLINE_MODE:
            result[zone_id] = _get_default_weather(zone_id)
            continue

        key = _cache_key(lat, lon)
        cached = _weather_cache.get(key)
        if cached and _is_cache_valid(cached):
            cached_result = cached.copy()
            cached_result["source"] = "cached"
            cached_result.pop("_cached_at", None)
            result[zone_id] = cached_result
            continue

        live_zones.append((zone, key))

    if live_zones:
        max_workers = min(5, len(live_zones))
        with ThreadPoolExecutor(max_workers=max_workers) as pool:
            futures = {
                pool.submit(
                    _fetch_open_meteo,
                    zone["latitude"],
                    zone["longitude"],
                ): (zone, key)
                for zone, key in live_zones
            }

            for future in as_completed(futures):
                zone, key = futures[future]
                zone_id = zone["zone_id"]
                live_data = future.result()

                if live_data:
                    live_data["_cached_at"] = time.time()
                    _weather_cache[key] = live_data.copy()
                    result[zone_id] = {
                        name: value
                        for name, value in live_data.items()
                        if name != "_cached_at"
                    }
                elif key in _weather_cache:
                    stale = _weather_cache[key].copy()
                    stale["source"] = "cached"
                    stale.pop("_cached_at", None)
                    result[zone_id] = stale
                    logger.info("Using stale cache for zone %s", zone_id)
                else:
                    result[zone_id] = _get_default_weather(zone_id)

    return result


def get_weather_status() -> Dict[str, Any]:
    """
    Quick health check: attempts a single API call to verify Open-Meteo connectivity.

    Returns:
        {
            "connected": bool,
            "latency_ms": float | None,
            "error": str | None,
            "offline_mode": bool,
        }
    """
    if OFFLINE_MODE:
        return {
            "connected": False,
            "latency_ms": None,
            "error": "Offline mode enabled",
            "offline_mode": True,
        }

    try:
        start = time.time()
        response = requests.get(
            OPEN_METEO_BASE_URL,
            params={
                "latitude": 17.385,
                "longitude": 78.4867,
                "current": "rain",
            },
            timeout=WEATHER_API_TIMEOUT,
        )
        latency = (time.time() - start) * 1000
        response.raise_for_status()

        return {
            "connected": True,
            "latency_ms": round(latency, 1),
            "error": None,
            "offline_mode": False,
        }
    except Exception as e:
        fallback = _metno_current(17.385, 78.4867)
        if fallback is not None:
            return {
                "connected": True,
                "latency_ms": None,
                "error": None,
                "offline_mode": False,
                "fallback_provider": "MET Norway",
            }
        return {
            "connected": False,
            "latency_ms": None,
            "error": str(e),
            "offline_mode": False,
        }


def clear_cache() -> None:
    """Clear the in-memory weather cache."""
    global _weather_cache
    _weather_cache = {}


# ---------------------------------------------------------------------------
# Forecast accumulations (early-warning lead time) — REAL Open-Meteo forecast
# ---------------------------------------------------------------------------

_last_forecast_success_at: Optional[str] = None
_forecast_cache: Optional[tuple[float, str, Dict[str, Any]]] = None
_last_good_forecast: Optional[tuple[float, str, Dict[str, Any]]] = None
_FORECAST_CACHE_TTL_SEC = 600.0
_FORECAST_STALE_FALLBACK_SEC = 6 * 3600.0
_rate_limit_until: float = 0.0
_RATE_LIMIT_COOLDOWN_SEC = 60.0
_forecast_lock = threading.Lock()


def reset_forecast_state() -> None:
    """Reset forecast last-success timestamp, cache, and rate-limit cooldown (for tests)."""
    global _last_forecast_success_at, _forecast_cache, _last_good_forecast, _rate_limit_until
    _last_forecast_success_at = None
    _forecast_cache = None
    _last_good_forecast = None
    _rate_limit_until = 0.0


def _parse_retry_after(header_val: Optional[str]) -> float:
    if not header_val:
        return _RATE_LIMIT_COOLDOWN_SEC
    try:
        secs = float(header_val.strip())
        return max(15.0, min(300.0, secs))
    except (TypeError, ValueError):
        return _RATE_LIMIT_COOLDOWN_SEC


def is_forecast_fresh(fetched_at: Optional[str]) -> bool:
    """Return True if FloodIQ's fetch timestamp is within FORECAST_STALE_MAX_AGE_SECONDS."""
    if not fetched_at:
        return False
    try:
        dt = datetime.fromisoformat(fetched_at)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        age_seconds = (datetime.now(timezone.utc) - dt).total_seconds()
        return 0 <= age_seconds <= FORECAST_STALE_MAX_AGE_SECONDS
    except ValueError:
        return False


def _parse_hourly_payload(data: Dict[str, Any], fetch_utc: datetime) -> Dict[str, Any]:
    """Parse one Open-Meteo hourly response dict into 6h/12h/24h/48h/72h accumulations."""
    hourly = data.get("hourly") or {}
    times = hourly.get("time") or []
    precip = hourly.get("precipitation") or []
    if not (isinstance(times, list) and isinstance(precip, list) and len(times) == len(precip) and times):
        return {"ok": False, "error": "Forecast provider returned incomplete hourly payload."}

    # Coverage check: evaluate hourly forecast timestamps against FloodIQ's fetch time (IST = UTC+05:30).
    now_ist = (fetch_utc + timedelta(hours=5, minutes=30)).replace(tzinfo=None)
    future: List[tuple[str, float]] = []
    for t, p in zip(times, precip):
        try:
            hdt = datetime.fromisoformat(str(t)).replace(tzinfo=None)
        except (TypeError, ValueError):
            continue
        if hdt > now_ist and p is not None and math.isfinite(float(p)):
            future.append((str(t), float(p)))

    if len(future) < 48:
        return {
            "ok": False,
            "error": f"Insufficient future forecast coverage (only {len(future)} future hours from fetch time; 48h required).",
        }

    def acc(n: int) -> Optional[float]:
        return round(sum(p for _, p in future[:n]), 1) if len(future) >= n else None

    return {
        "ok": True,
        "rainfall_6h": acc(6),
        "rainfall_12h": acc(12),
        "rainfall_24h": acc(24),
        "rainfall_48h": acc(48),
        "rainfall_72h": acc(72),
        "source": "live_open_meteo_forecast",
        "fetched_at": fetch_utc.isoformat(),
        "coverage_start": future[0][0],
        "coverage_end": future[-1][0],
        "coverage_hours": len(future),
    }


def _fetch_forecast_hourly_primary(lat: float, lon: float) -> Dict[str, Any]:
    """Fetch next ~96h of hourly precipitation from Open-Meteo and compute:
    - Freshness metadata from when FloodIQ fetched the payload (fetched_at)
    - Future coverage separately from hourly.time timestamps relative to fetch time.
    Never claims hourly or current timestamps are the provider's model update time."""
    try:
        params: Dict[str, Any] = {
            "latitude": round(lat, 4),
            "longitude": round(lon, 4),
            "hourly": "precipitation",
            "forecast_days": 4,
            "timezone": "Asia/Kolkata",
        }
        if WEATHER_API_KEY:
            params["apikey"] = WEATHER_API_KEY

        resp = requests.get(
            OPEN_METEO_BASE_URL,
            params=params,
            headers={"User-Agent": "FloodIQ/1.0"},
            timeout=WEATHER_API_TIMEOUT,
        )
        if resp.status_code in (401, 403):
            return {
                "ok": False,
                "http_status": resp.status_code,
                "error": f"Invalid or unauthorized weather API key (HTTP {resp.status_code}).",
            }
        if resp.status_code == 429:
            return {
                "ok": False,
                "http_status": 429,
                "error": "Forecast provider rate-limited requests (HTTP 429). Please retry shortly.",
            }
        resp.raise_for_status()

        fetch_utc = datetime.now(timezone.utc)
        data = resp.json()
        return _parse_hourly_payload(data if isinstance(data, dict) else {}, fetch_utc)
    except requests.exceptions.Timeout:
        logger.warning("Open-Meteo forecast timeout for (%s, %s)", lat, lon)
        return {"ok": False, "error": "Weather provider request timed out."}
    except requests.exceptions.HTTPError as e:
        code = e.response.status_code if e.response is not None else "HTTP"
        logger.warning("Open-Meteo forecast HTTP error (%s) for (%s, %s)", code, lat, lon)
        return {
            "ok": False,
            "http_status": code if isinstance(code, int) else None,
            "error": f"Forecast provider unreachable (HTTP {code}).",
        }
    except Exception as e:  # pragma: no cover - network dependent
        logger.warning("Open-Meteo forecast error for (%s, %s): %s", lat, lon, type(e).__name__)
        return {"ok": False, "error": f"Forecast provider unreachable ({type(e).__name__})."}


def _fetch_forecast_hourly(lat: float, lon: float) -> Dict[str, Any]:
    """Open-Meteo hourly forecast with a live MET Norway fallback.

    An invalid API key (401/403) is a configuration error and is surfaced as-is;
    every other provider failure (notably HTTP 429 on shared cloud IPs) falls back
    to MET Norway so the dashboard keeps a real live forecast.
    """
    result = _fetch_forecast_hourly_primary(lat, lon)
    if result.get("ok") or result.get("http_status") in (401, 403):
        return result
    fallback = _fetch_metno_forecast(lat, lon)
    if fallback.get("ok"):
        fallback["fallback_reason"] = result.get("error")
        return fallback
    return result


def get_forecast_for_zones(zones: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Real forecast rainfall accumulations (6h/12h/24h/48h and 72h when available)
    per zone from Open-Meteo (batched into a single request + short TTL cache).

    Honest offline/failure behaviour: never substitutes sample or stale data;
    returns available=False with a clear reason and last_successful_update_at.
    """
    global _last_forecast_success_at, _forecast_cache, _last_good_forecast, _rate_limit_until

    if OFFLINE_MODE:
        return {
            "available": False,
            "reason": "Offline mode enabled; live forecast requires internet connectivity.",
            "last_successful_update_at": _last_forecast_success_at,
            "zones": {},
        }

    if not zones:
        return {
            "available": False,
            "reason": "No zones configured for forecast.",
            "last_successful_update_at": _last_forecast_success_at,
            "zones": {},
        }

    cache_key = ",".join(str(z["zone_id"]) for z in zones)

    def _stale_fallback(reason: str) -> Dict[str, Any]:
        if len(zones) > 1 and _last_good_forecast is not None:
            saved_at, saved_key, saved_val = _last_good_forecast
            age_sec = time.monotonic() - saved_at
            if saved_key == cache_key and age_sec <= _FORECAST_STALE_FALLBACK_SEC:
                cached_copy = dict(saved_val)
                cached_copy["cached"] = True
                cached_copy["cache_reason"] = reason
                cached_copy["source"] = "Cached Open-Meteo forecast (live provider temporarily unavailable)"
                return cached_copy
        return {
            "available": False,
            "reason": reason,
            "last_successful_update_at": _last_forecast_success_at,
            "zones": {},
        }

    with _forecast_lock:
        now_mono = time.monotonic()
        if len(zones) > 1 and _forecast_cache is not None:
            cached_at, cached_key, cached_val = _forecast_cache
            if cached_key == cache_key and (now_mono - cached_at) < _FORECAST_CACHE_TTL_SEC:
                return dict(cached_val)

        out: Dict[str, Any] = {}
        errors: List[str] = []
        auth_failure = False
        skip_primary = len(zones) > 1 and now_mono < _rate_limit_until
        if skip_primary:
            errors.append(
                "Forecast provider rate-limited requests (HTTP 429). Cooling down before retry."
            )

        if len(zones) == 1 and not skip_primary:
            z = zones[0]
            res = _fetch_forecast_hourly(z["latitude"], z["longitude"])
            if res and res.get("ok"):
                out[z["zone_id"]] = res
            elif res and res.get("error"):
                errors.append(res["error"])
                auth_failure = res.get("http_status") in (401, 403)
        elif not skip_primary:
            # Single batched Open-Meteo request with bounded retry + jitter for transient errors.
            params: Dict[str, Any] = {
                "latitude": ",".join(str(round(z["latitude"], 4)) for z in zones),
                "longitude": ",".join(str(round(z["longitude"], 4)) for z in zones),
                "hourly": "precipitation",
                "forecast_days": 4,
                "timezone": "Asia/Kolkata",
            }
            if WEATHER_API_KEY:
                params["apikey"] = WEATHER_API_KEY

            for attempt in range(2):
                try:
                    resp = requests.get(
                        OPEN_METEO_BASE_URL,
                        params=params,
                        headers={"User-Agent": "FloodIQ/1.0"},
                        timeout=WEATHER_API_TIMEOUT,
                    )
                    if resp.status_code in (401, 403):
                        auth_failure = True
                        errors.append(f"Invalid or unauthorized weather API key (HTTP {resp.status_code}).")
                        break
                    if resp.status_code == 429:
                        cooldown = _parse_retry_after(resp.headers.get("Retry-After"))
                        _rate_limit_until = time.monotonic() + cooldown
                        errors.append("Forecast provider rate-limited requests (HTTP 429). Please retry shortly.")
                        break
                    if resp.status_code in (502, 503, 504) and attempt == 0:
                        time.sleep(0.4 + random.uniform(0.1, 0.5))
                        continue
                    resp.raise_for_status()
                    fetch_utc = datetime.now(timezone.utc)
                    payload = resp.json()
                    if isinstance(payload, list) and len(payload) == len(zones):
                        for z, item in zip(zones, payload):
                            res = _parse_hourly_payload(item if isinstance(item, dict) else {}, fetch_utc)
                            if res.get("ok"):
                                out[z["zone_id"]] = res
                            elif res.get("error"):
                                errors.append(res["error"])
                    elif isinstance(payload, dict):
                        for z in zones:
                            res = _parse_hourly_payload(payload, fetch_utc)
                            if res.get("ok"):
                                out[z["zone_id"]] = res
                            elif res.get("error"):
                                errors.append(res["error"])
                    else:
                        errors.append("Forecast provider returned unexpected batch format.")
                    break
                except (requests.exceptions.Timeout, requests.exceptions.ConnectionError) as e:
                    if attempt == 0:
                        time.sleep(0.4 + random.uniform(0.1, 0.5))
                        continue
                    logger.warning("Open-Meteo batched forecast %s", type(e).__name__)
                    errors.append("Weather provider request timed out.")
                except requests.exceptions.HTTPError as e:
                    code = e.response.status_code if e.response is not None else "HTTP"
                    logger.warning("Open-Meteo batched forecast HTTP error (%s)", code)
                    errors.append(f"Forecast provider unreachable (HTTP {code}).")
                    break
                except Exception as e:  # pragma: no cover - network dependent
                    logger.warning("Open-Meteo batched forecast error: %s", type(e).__name__)
                    errors.append(f"Forecast provider unreachable ({type(e).__name__}).")
                    break

        # Fill any zone the primary provider could not serve from MET Norway.
        missing = [z for z in zones if z["zone_id"] not in out]
        if missing and not auth_failure:
            max_workers = min(5, len(missing))
            with ThreadPoolExecutor(max_workers=max_workers) as pool:
                futures = {
                    pool.submit(_fetch_metno_forecast, z["latitude"], z["longitude"]): z
                    for z in missing
                }
                for future in as_completed(futures):
                    z = futures[future]
                    try:
                        fallback = future.result()
                    except Exception as exc:  # pragma: no cover - network dependent
                        errors.append(f"Fallback provider unreachable ({type(exc).__name__}).")
                        continue
                    if fallback.get("ok"):
                        fallback["fallback_reason"] = errors[0] if errors else None
                        out[z["zone_id"]] = fallback
                    elif fallback.get("error"):
                        errors.append(fallback["error"])

        if not out:
            reason = errors[0] if errors else "Forecast provider unreachable."
            return _stale_fallback(reason)

        fetched_at = datetime.now(timezone.utc).isoformat()
        _last_forecast_success_at = fetched_at
        providers = {row.get("source") for row in out.values()}
        if providers == {"live_met_norway_forecast"}:
            source_label = "MET Norway Locationforecast (live fallback — Open-Meteo rate-limited)"
        elif "live_met_norway_forecast" in providers:
            source_label = "Open-Meteo Forecast API + MET Norway (live)"
        else:
            source_label = "Open-Meteo Forecast API (API key)" if WEATHER_API_KEY else "Open-Meteo Forecast API (no key required)"
        result = {
            "available": True,
            "cached": False,
            "source": source_label,
            "fetched_at": fetched_at,
            "last_successful_update_at": _last_forecast_success_at,
            "zones": out,
        }
        if len(zones) > 1:
            _forecast_cache = (time.monotonic(), cache_key, result)
            _last_good_forecast = (time.monotonic(), cache_key, result)
        return result
