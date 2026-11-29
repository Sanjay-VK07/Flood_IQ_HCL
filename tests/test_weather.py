"""
Tests for FloodIQ weather module — simulation mode, offline fallback, and API error handling.
"""

from unittest.mock import patch, MagicMock
import requests

import weather


SAMPLE_ZONES = [
    {"zone_id": "begumpet", "latitude": 17.44, "longitude": 78.4983},
    {"zone_id": "musi_riverfront", "latitude": 17.37, "longitude": 78.48},
]


def test_simulation_mode_returns_simulated_rainfall():
    result = weather.get_rainfall_for_zones(SAMPLE_ZONES, simulated_rainfall_mm=100.0)
    assert result["begumpet"]["rainfall_mm"] == 100.0
    assert result["begumpet"]["source"] == "simulated"
    assert result["musi_riverfront"]["rainfall_mm"] == 100.0
    assert result["musi_riverfront"]["source"] == "simulated"


def test_offline_mode_returns_default_fallback(monkeypatch):
    monkeypatch.setattr(weather, "OFFLINE_MODE", True)
    result = weather.get_rainfall_for_zones(SAMPLE_ZONES, simulated_rainfall_mm=None)
    assert result["begumpet"]["source"] == "default_fallback"
    assert result["musi_riverfront"]["source"] == "default_fallback"
    assert result["begumpet"]["rainfall_mm"] >= 0.0


def test_timeout_falls_back_gracefully(monkeypatch):
    monkeypatch.setattr(weather, "OFFLINE_MODE", False)
    weather._weather_cache.clear()
    with patch("weather.requests.get", side_effect=requests.exceptions.Timeout("timed out")):
        result = weather.get_rainfall_for_zones(SAMPLE_ZONES, simulated_rainfall_mm=None)
    assert result["begumpet"]["source"] == "default_fallback"
    assert result["musi_riverfront"]["source"] == "default_fallback"


def test_malformed_json_falls_back_gracefully(monkeypatch):
    monkeypatch.setattr(weather, "OFFLINE_MODE", False)
    weather._weather_cache.clear()
    mock_resp = MagicMock()
    mock_resp.raise_for_status.return_value = None
    mock_resp.json.return_value = {"unexpected": "payload"}
    with patch("weather.requests.get", return_value=mock_resp):
        result = weather.get_rainfall_for_zones(SAMPLE_ZONES, simulated_rainfall_mm=None)
    assert result["begumpet"]["source"] == "default_fallback"


def test_live_api_success_and_cache(monkeypatch):
    monkeypatch.setattr(weather, "OFFLINE_MODE", False)
    weather._weather_cache.clear()
    mock_resp = MagicMock()
    mock_resp.raise_for_status.return_value = None
    mock_resp.json.return_value = {
        "current": {
            "rain": 12.5,
            "precipitation": 12.5,
            "temperature_2m": 26.0,
            "relative_humidity_2m": 85,
            "wind_speed_10m": 14.0,
            "weather_code": 63,
            "time": "2026-11-19T18:00",
        }
    }
    with patch("weather.requests.get", return_value=mock_resp) as mock_get:
        first = weather.get_rainfall_for_zones(SAMPLE_ZONES[:1], simulated_rainfall_mm=None)
        second = weather.get_rainfall_for_zones(SAMPLE_ZONES[:1], simulated_rainfall_mm=None)
    assert first["begumpet"]["source"] == "live_open_meteo"
    assert first["begumpet"]["rainfall_mm"] == 12.5
    assert second["begumpet"]["source"] == "cached"
    assert mock_get.call_count == 1


def _make_hourly_payload(cur_dt_ist, n_hours: int, precip_per_hour: float = 2.0):
    from datetime import timedelta

    cur_str = cur_dt_ist.strftime("%Y-%m-%dT%H:00")
    times = [(cur_dt_ist + timedelta(hours=i + 1)).strftime("%Y-%m-%dT%H:00") for i in range(n_hours)]
    precip = [precip_per_hour for _ in range(n_hours)]
    return {
        "current": {"time": cur_str, "precipitation": precip_per_hour},
        "hourly": {"time": times, "precipitation": precip},
    }


def test_forecast_horizons_6_12_24_48_72(monkeypatch):
    from datetime import datetime, timedelta, timezone
    from unittest.mock import MagicMock, patch

    weather.reset_forecast_state()
    monkeypatch.setattr(weather, "OFFLINE_MODE", False)
    now_ist = (datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)).replace(tzinfo=None, minute=0, second=0, microsecond=0)
    payload = _make_hourly_payload(now_ist, n_hours=75, precip_per_hour=1.5)

    mock_resp = MagicMock(status_code=200)
    mock_resp.json.return_value = payload
    mock_resp.raise_for_status = MagicMock()

    with patch("weather.requests.get", return_value=mock_resp):
        res = weather.get_forecast_for_zones([SAMPLE_ZONES[0]])

    assert res["available"] is True
    assert res["fetched_at"] is not None
    assert res["last_successful_update_at"] == res["fetched_at"]
    z = res["zones"][SAMPLE_ZONES[0]["zone_id"]]
    assert z["rainfall_6h"] == 9.0
    assert z["rainfall_12h"] == 18.0
    assert z["rainfall_24h"] == 36.0
    assert z["rainfall_48h"] == 72.0
    assert z["rainfall_72h"] == 108.0


def test_forecast_48h_only_omits_72h(monkeypatch):
    from datetime import datetime, timedelta, timezone
    from unittest.mock import MagicMock, patch

    weather.reset_forecast_state()
    monkeypatch.setattr(weather, "OFFLINE_MODE", False)
    now_ist = (datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)).replace(tzinfo=None, minute=0, second=0, microsecond=0)
    payload = _make_hourly_payload(now_ist, n_hours=50, precip_per_hour=1.0)

    mock_resp = MagicMock(status_code=200)
    mock_resp.json.return_value = payload
    mock_resp.raise_for_status = MagicMock()

    with patch("weather.requests.get", return_value=mock_resp):
        res = weather.get_forecast_for_zones([SAMPLE_ZONES[0]])

    assert res["available"] is True
    z = res["zones"][SAMPLE_ZONES[0]["zone_id"]]
    assert z["rainfall_48h"] == 48.0
    assert z["rainfall_72h"] is None


def test_forecast_incomplete_and_stale_and_invalid_key(monkeypatch):
    from datetime import datetime, timedelta, timezone
    from unittest.mock import MagicMock, patch

    weather.reset_forecast_state()
    monkeypatch.setattr(weather, "OFFLINE_MODE", False)
    now_ist = (datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)).replace(tzinfo=None, minute=0, second=0, microsecond=0)

    # First, 1 successful fetch to record last_successful_update_at
    ok_resp = MagicMock(status_code=200)
    ok_resp.json.return_value = _make_hourly_payload(now_ist, n_hours=60, precip_per_hour=1.0)
    ok_resp.raise_for_status = MagicMock()
    with patch("weather.requests.get", return_value=ok_resp):
        ok_res = weather.get_forecast_for_zones([SAMPLE_ZONES[0]])
    assert ok_res["available"] is True
    last_ok = ok_res["last_successful_update_at"]

    # Incomplete (<48h)
    inc_resp = MagicMock(status_code=200)
    inc_resp.json.return_value = _make_hourly_payload(now_ist, n_hours=20, precip_per_hour=1.0)
    inc_resp.raise_for_status = MagicMock()
    with patch("weather.requests.get", return_value=inc_resp):
        inc_res = weather.get_forecast_for_zones([SAMPLE_ZONES[0]])
    assert inc_res["available"] is False
    assert "Insufficient future forecast coverage" in inc_res["reason"]
    assert inc_res["last_successful_update_at"] == last_ok

    # Past hourly timestamps (insufficient future coverage relative to FloodIQ fetch time)
    past_resp = MagicMock(status_code=200)
    past_resp.json.return_value = _make_hourly_payload(now_ist - timedelta(hours=60), n_hours=60, precip_per_hour=1.0)
    past_resp.raise_for_status = MagicMock()
    with patch("weather.requests.get", return_value=past_resp):
        past_res = weather.get_forecast_for_zones([SAMPLE_ZONES[0]])
    assert past_res["available"] is False
    assert "Insufficient future forecast coverage" in past_res["reason"]
    assert past_res["last_successful_update_at"] == last_ok

    # Freshness helper is based on FloodIQ's fetch timestamp, not provider hourly timestamps
    assert weather.is_forecast_fresh(last_ok) is True
    old_fetch = (datetime.now(timezone.utc) - timedelta(hours=10)).isoformat()
    assert weather.is_forecast_fresh(old_fetch) is False

    # Invalid API key (HTTP 401)
    bad_key_resp = MagicMock(status_code=401)
    with patch("weather.requests.get", return_value=bad_key_resp):
        key_res = weather.get_forecast_for_zones([SAMPLE_ZONES[0]])
    assert key_res["available"] is False
    assert "Invalid or unauthorized weather API key" in key_res["reason"]


def test_batched_forecast_429_uses_stale_cache_without_claiming_live(monkeypatch):
    from datetime import datetime, timedelta, timezone

    weather.reset_forecast_state()
    monkeypatch.setattr(weather, "OFFLINE_MODE", False)
    now_ist = (datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)).replace(tzinfo=None, minute=0, second=0, microsecond=0)

    # 1. If 429 happens with NO prior cached forecast -> available=False
    resp_429 = MagicMock(status_code=429, headers={"Retry-After": "30"})
    with patch("weather.requests.get", return_value=resp_429):
        cold = weather.get_forecast_for_zones(SAMPLE_ZONES)
    assert cold["available"] is False
    assert "429" in cold["reason"]

    # 2. Successful batched fetch populates cache & _last_good_forecast
    weather.reset_forecast_state()
    ok_batch = MagicMock(status_code=200)
    ok_batch.json.return_value = [
        _make_hourly_payload(now_ist, n_hours=60, precip_per_hour=1.0),
        _make_hourly_payload(now_ist, n_hours=60, precip_per_hour=2.0),
    ]
    ok_batch.raise_for_status = MagicMock()
    with patch("weather.requests.get", return_value=ok_batch) as mock_get:
        live = weather.get_forecast_for_zones(SAMPLE_ZONES)
    assert live["available"] is True
    assert live["cached"] is False
    assert mock_get.call_count == 1

    # 3. Expire short TTL cache, then simulate HTTP 429 -> serves last good assessment marked cached=True
    weather._forecast_cache = None
    with patch("weather.requests.get", return_value=resp_429):
        fallback = weather.get_forecast_for_zones(SAMPLE_ZONES)
    assert fallback["available"] is True
    assert fallback["cached"] is True
    assert "Cached Open-Meteo forecast" in fallback["source"]
    assert fallback["zones"]["begumpet"]["rainfall_24h"] == 24.0
    assert fallback["zones"]["musi_riverfront"]["rainfall_24h"] == 48.0

