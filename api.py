"""
FloodIQ — FastAPI Backend

Exposes existing Python business logic (SQLite persistence, Open-Meteo weather,
explainable risk engine, Groq AI triage + deterministic fallback, and
vulnerability-first response recommendation) over a typed REST API.
"""

from __future__ import annotations

import hmac
import os
from datetime import datetime, timezone
import time
import uuid
from collections import defaultdict
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel, Field

from ai_engine import (
    compute_report_credibility_cues,
    detect_likely_duplicate,
    get_adaptive_followup_questions,
    get_ai_status,
    transcribe_voice_note,
    triage_incident,
)
from sms_parser import parse_structured_sms
from auth import (
    create_access_token,
    get_current_user,
    get_optional_user,
    require_roles,
    revoke_token,
    verify_password,
)
from config import (
    ALL_INCIDENT_CATEGORIES,
    CIVIC_CATEGORIES,
    INCIDENT_CATEGORIES,
    REQUEST_TYPES,
    OFFLINE_MODE,
    PRIORITY_WEIGHT_HAZARD,
    PRIORITY_WEIGHT_PEOPLE,
    PRIORITY_WEIGHT_SEVERITY,
    PRIORITY_WEIGHT_STRANDED,
    PRIORITY_WEIGHT_VULNERABILITY,
    RAINFALL_NORM_CEILING,
    RESPONDER_CHECKIN_INTERVAL_MINUTES,
    RISK_WEIGHT_DRAINAGE,
    RISK_WEIGHT_LOWLYING,
    RISK_WEIGHT_RAINFALL,
    STATUS_TRANSITIONS,
)
from database import (
    acknowledge_checkin_alert,
    compute_response_time_metrics,
    create_incident,
    create_advisory,
    deactivate_advisory,
    execute_mission_action,
    get_checkin_state_for_incident,
    get_incident,
    get_incident_by_client_id,
    get_incident_by_tracking,
    get_incident_updates,
    get_overdue_checkin_alerts,
    get_reported_waterlogging_hotspots,
    get_response_teams,
    get_user_by_email,
    get_zones,
    init_db,
    list_active_advisories,
    list_incidents,
    list_incidents_for_citizen,
    list_incidents_for_team,
    list_preparedness_checklists,
    record_team_checkin,
    reset_demo_data,
    sync_zone_preparedness,
    toggle_preparedness_action,
    update_incident_workflow,
    record_prediction,
    get_prediction_history,
)
from response_engine import (
    allocate_teams,
    apply_priority_cap,
    calculate_priority,
    haversine_distance,
    is_team_eligible,
    recommend_team,
)
from risk_engine import calculate_risk_score, evaluate_zones, get_prep_checklist, get_risk_summary, normalize_rainfall
from data_pipeline import (
    TRAINING_CSV_PATH,
    build_training_dataset,
    get_dataset_status,
)
from geo_context import get_zone_osm_context
from weather import get_forecast_for_zones, get_rainfall_for_zones, get_weather_status
from ml_engine import get_model_status, predict_flood_likelihood
from multi_hazard_engine import HAZARD_LABELS, build_overview, get_hazard_guidance
from relay_engine import (
    build_packet,
    get_packet,
    insert_packet,
    list_packets,
    parse_packet,
    relay_config,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="FloodIQ Operations API",
    description="Backend API for FloodIQ — Urban Flood Intelligence & Emergency Response",
    version="1.0.0",
    lifespan=lifespan,
)

_CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS_ORIGINS,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


# ---------------------------------------------------------------------------
# Pydantic Schemas
# ---------------------------------------------------------------------------

class LoginRequest(BaseModel):
    email: str = Field(..., min_length=3)
    password: str = Field(..., min_length=1)


class SimulateRiskRequest(BaseModel):
    rainfall_mm: float = Field(default=20.0, ge=0.0, le=300.0)
    use_simulation: bool = False


class PredictionSimulateRequest(BaseModel):
    zone_id: Optional[str] = None
    rainfall_24h: float = Field(default=20.0, ge=0.0, le=1000.0)
    rainfall_1h: Optional[float] = Field(default=None, ge=0.0, le=500.0)
    rainfall_3h: Optional[float] = Field(default=None, ge=0.0, le=500.0)
    rainfall_6h: Optional[float] = Field(default=None, ge=0.0, le=500.0)
    rainfall_72h: Optional[float] = Field(default=None, ge=0.0, le=2000.0)
    soil_moisture: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    elevation_m: Optional[float] = Field(default=None, ge=0.0, le=9000.0)
    model_name: Optional[str] = "selected"
    forecast_horizon: Optional[str] = "nowcast"
    projected_rainfall_mm: Optional[float] = Field(default=None, ge=0.0, le=500.0)


class CreateIncidentRequest(BaseModel):
    zone_id: str = Field(..., min_length=1)
    description: str = Field(..., min_length=3)
    location_text: str = ""
    reported_category: str = "Other"
    request_type: str = Field(default="emergency", max_length=16)
    reported_urgency: Optional[str] = None
    people_affected: int = Field(default=0, ge=0, le=1000)
    photo_data_url: Optional[str] = Field(default=None, max_length=700000)
    client_report_id: Optional[str] = Field(default=None, max_length=64)
    latitude: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    longitude: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    report_language: str = Field(default="en", max_length=8)


VOICE_STORAGE_DIR = Path(
    os.getenv("VOICE_STORAGE_DIR", str(Path(__file__).resolve().parent / "data" / "voice_reports"))
)
ALLOWED_VOICE_MIMES: dict[str, str] = {
    "audio/webm": ".webm",
    "audio/ogg": ".ogg",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/mpeg": ".mp3",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
}
MAX_VOICE_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_VOICE_DURATION_SEC = 65.0
SUPPORTED_REPORT_LANGUAGES = {"en", "hi", "te"}


class ApproveDispatchRequest(BaseModel):
    team_id: str = Field(..., min_length=1)
    note: Optional[str] = None


class UpdateStatusRequest(BaseModel):
    status: str = Field(..., min_length=1)
    note: Optional[str] = None
    client_update_id: Optional[str] = None


class MissionActionRequest(BaseModel):
    action: str = Field(..., min_length=1)
    note: Optional[str] = None
    confirm_resolution: bool = False
    client_update_id: Optional[str] = None


class CreateAdvisoryRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=120)
    message: str = Field(..., min_length=3, max_length=1000)
    zone_id: str = "all"
    severity: str = "Advisory"


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _evaluate_risk_context(rainfall_mm: Optional[float], use_simulation: bool) -> dict[str, Any]:
    zones = get_zones()
    ds_status = get_dataset_status()
    elev_by_zone: dict[str, Any] = {}
    if ds_status.get("available"):
        for src in ds_status.get("sources", []):
            if "elevations_by_zone" in src:
                elev_by_zone = src["elevations_by_zone"]
                break

    if use_simulation:
        sim_val = float(rainfall_mm) if rainfall_mm is not None else 20.0
        rainfall_map = get_rainfall_for_zones(zones, simulated_rainfall_mm=sim_val)
        evaluated = evaluate_zones(zones, rainfall_map)
        for z in evaluated:
            z["elevation_m"] = elev_by_zone.get(z["zone_id"])
            z["flood_likelihood"] = predict_flood_likelihood(
                rainfall_24h=z.get("rainfall_mm", 0.0),
                elevation_m=z.get("elevation_m"),
                forecast_horizon="scenario",
            )
            if z.get("zone_id"):
                record_prediction(
                    zone_id=z["zone_id"],
                    model_name=z["flood_likelihood"].get("model_name", "Ensemble"),
                    forecast_horizon="scenario",
                    flood_probability=z["flood_likelihood"].get("flood_probability") or 0.0,
                    risk_category=z["flood_likelihood"].get("risk_category") or "Low",
                    rainfall_24h=z.get("rainfall_mm", 0.0),
                    elevation_m=z.get("elevation_m"),
                    contributing_factors=z["flood_likelihood"].get("contributing_factors", []),
                )
        summary = get_risk_summary(evaluated)
        return {
            "mode": "demo_what_if",
            "forecast_available": False,
            "forecast_error": None,
            "fetched_at": None,
            "last_successful_update_at": None,
            "coverage_start": None,
            "coverage_end": None,
            "coverage_hours": None,
            "source_label": f"Demo / What-if Scenario ({sim_val:.0f} mm)",
            "use_simulation": True,
            "rainfall_mm": sim_val,
            "model_mode": "explainable_heuristic_demo_what_if",
            "ml_signal": "parallel_calibrated_ensemble_flood_prediction",
            "dataset_available": bool(ds_status.get("available")),
            "zones": evaluated,
            "summary": summary,
        }

    # Normal live operating mode: driven by real Open-Meteo forecasts (never silent fallback)
    fc = get_forecast_for_zones(zones)
    if not fc.get("available"):
        return {
            "mode": "live_forecast_unavailable",
            "forecast_available": False,
            "forecast_error": fc.get("reason", "Live forecast unavailable."),
            "fetched_at": None,
            "last_successful_update_at": fc.get("last_successful_update_at"),
            "coverage_start": None,
            "coverage_end": None,
            "coverage_hours": None,
            "source_label": "Live forecast unavailable",
            "use_simulation": False,
            "rainfall_mm": None,
            "model_mode": "live_open_meteo_forecast_unavailable",
            "ml_signal": "parallel_calibrated_ensemble_flood_prediction",
            "dataset_available": bool(ds_status.get("available")),
            "zones": [],
            "summary": {"Low": 0, "Moderate": 0, "High": 0, "Critical": 0, "total_zones": len(zones)},
        }

    forecast_rainfall_map: dict[str, dict[str, Any]] = {}
    first_cov: dict[str, Any] = {}
    for z in zones:
        zid = z["zone_id"]
        zf = fc["zones"].get(zid) or {}
        if not first_cov and zf.get("coverage_start"):
            first_cov = zf
        r24 = zf.get("rainfall_24h")
        r6 = zf.get("rainfall_6h")
        forecast_rainfall_map[zid] = {
            "rainfall_mm": float(r24) if r24 is not None else 0.0,
            "source": zf.get("source") or "live_open_meteo_forecast",
            "forecast_precipitation_6h_mm": r6,
            "forecast_window_start": zf.get("coverage_start"),
            "forecast_window_end": zf.get("coverage_end"),
            "forecast_source": fc.get("source"),
        }

    evaluated = evaluate_zones(zones, forecast_rainfall_map)
    for z in evaluated:
        z["elevation_m"] = elev_by_zone.get(z["zone_id"])
        z["flood_likelihood"] = predict_flood_likelihood(
            rainfall_24h=z.get("rainfall_mm", 0.0),
            elevation_m=z.get("elevation_m"),
            rainfall_6h=forecast_rainfall_map.get(z["zone_id"], {}).get("forecast_precipitation_6h_mm"),
            forecast_horizon="6h",
        )
        if z.get("zone_id"):
            record_prediction(
                zone_id=z["zone_id"],
                model_name=z["flood_likelihood"].get("model_name", "Ensemble"),
                forecast_horizon="6h",
                flood_probability=z["flood_likelihood"].get("flood_probability") or 0.0,
                risk_category=z["flood_likelihood"].get("risk_category") or "Low",
                rainfall_24h=z.get("rainfall_mm", 0.0),
                rainfall_6h=forecast_rainfall_map.get(z["zone_id"], {}).get("forecast_precipitation_6h_mm"),
                elevation_m=z.get("elevation_m"),
                contributing_factors=z["flood_likelihood"].get("contributing_factors", []),
            )

    sync_zone_preparedness(
        [
            {
                "zone_id": z["zone_id"],
                "risk_level": z["risk_level"],
                "rainfall_mm": z["rainfall_mm"],
            }
            for z in evaluated
        ],
        trigger_source="live_forecast",
    )
    summary = get_risk_summary(evaluated)
    avg_rain = round(sum(z["rainfall_mm"] for z in evaluated) / max(len(evaluated), 1), 1)

    return {
        "mode": "cached_open_meteo_forecast" if fc.get("cached") else "live_open_meteo_forecast",
        "forecast_available": True,
        "forecast_cached": bool(fc.get("cached")),
        "cache_reason": fc.get("cache_reason"),
        "forecast_error": None,
        "fetched_at": fc.get("fetched_at"),
        "last_successful_update_at": fc.get("last_successful_update_at"),
        "coverage_start": first_cov.get("coverage_start"),
        "coverage_end": first_cov.get("coverage_end"),
        "coverage_hours": first_cov.get("coverage_hours"),
        "source_label": fc.get("source", "Open-Meteo Forecast API"),
        "use_simulation": False,
        "rainfall_mm": avg_rain,
        "model_mode": "explainable_heuristic_with_live_forecast",
        "ml_signal": "parallel_calibrated_ensemble_flood_prediction",
        "dataset_available": bool(ds_status.get("available")),
        "zones": evaluated,
        "summary": summary,
    }


def _priority_breakdown_for_incident(inc: dict[str, Any]) -> dict[str, Any]:
    category = inc.get("ai_category") or inc.get("reported_category") or "Other"
    result = calculate_priority({
        "ai_category": category,
        "ai_urgency": inc.get("ai_urgency") or "Medium",
        "people_affected": inc.get("people_affected", 0),
        "vulnerable_flag": bool(inc.get("vulnerable_flag")),
        "stranded": bool(inc.get("stranded")),
        "unable_to_evacuate": bool(inc.get("unable_to_evacuate")),
        "immediate_hazard": bool(inc.get("immediate_hazard")),
    })
    return apply_priority_cap(result, inc.get("request_type", "emergency"), category)


def _assigned_team_view(
    inc: dict[str, Any],
    teams_by_id: Optional[dict[str, Any]] = None,
    zones_by_id: Optional[dict[str, Any]] = None,
) -> Optional[dict[str, Any]]:
    """Honest assigned-team summary for citizen/public views: the real team name +
    specialty + distance from the team's CONFIGURED BASE to the incident zone
    (haversine). This is configured operational data, NOT live GPS telemetry."""
    tid = inc.get("assigned_team_id")
    if not tid:
        return None
    teams_by_id = teams_by_id if teams_by_id is not None else {t["team_id"]: t for t in get_response_teams()}
    t = teams_by_id.get(tid)
    if not t:
        return None
    zones_by_id = zones_by_id if zones_by_id is not None else {z["zone_id"]: z for z in get_zones()}
    z = zones_by_id.get(inc.get("zone_id"))
    distance_km = None
    if z is not None:
        distance_km = haversine_distance(t["latitude"], t["longitude"], z["latitude"], z["longitude"])
    return {
        "team_id": tid,
        "team_name": t["team_name"],
        "specialty": t["specialty"],
        "base_zone": t["base_zone"],
        "distance_km": distance_km,
    }


def _ensure_incident_access(inc: dict[str, Any], user: dict[str, Any]) -> None:
    role = user.get("role")
    if role == "authority":
        return
    if role == "citizen" and inc.get("created_by_user_id") == user.get("user_id"):
        return
    if role == "response_team" and user.get("team_id") and inc.get("assigned_team_id") == user.get("team_id"):
        return
    raise HTTPException(status_code=403, detail="Not authorized to access this incident.")


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

FRONTEND_OUT_DIR = Path(__file__).resolve().parent / "frontend_out"


def _resolve_frontend_file(rel_path: str) -> Optional[Path]:
    """Resolve a static-exported Next.js file safely inside FRONTEND_OUT_DIR."""
    if not FRONTEND_OUT_DIR.is_dir():
        return None
    base = FRONTEND_OUT_DIR.resolve()
    rel = rel_path.strip("/")
    if not rel:
        index = base / "index.html"
        return index if index.is_file() else None
    for candidate in (base / rel, base / f"{rel}.html", base / rel / "index.html"):
        resolved = candidate.resolve()
        if resolved.is_relative_to(base) and resolved.is_file():
            return resolved
    return None


@app.get("/", include_in_schema=False)
def root():
    index = _resolve_frontend_file("")
    if index is not None:
        return FileResponse(index)
    return JSONResponse({
        "status": "ok",
        "service": "floodiq-api",
        "health": "/health",
        "docs": "/docs",
    })


@app.get("/health")
def health_check() -> dict[str, Any]:
    zones_ok = len(get_zones()) > 0
    return {
        "status": "ok",
        "service": "floodiq-api",
        "database_ok": zones_ok,
        "offline_mode": OFFLINE_MODE,
    }


_REPORT_RATE_WINDOW_SEC = 300.0
_REPORT_RATE_MAX_PER_IP = 30
_SOS_RATE_MAX_PER_IP = 60
_report_rate_buckets: dict[str, list[float]] = defaultdict(list)
_sos_rate_buckets: dict[str, list[float]] = defaultdict(list)


def _is_sos_report(reported_urgency: Optional[str], reported_category: Optional[str]) -> bool:
    return (reported_urgency == "Critical") or (reported_category in ("Water Rescue", "Medical Emergency"))


def _enforce_report_rate_limit(request: Optional[Request], *, is_sos: bool = False) -> None:
    if request is None or request.client is None:
        return
    ip = request.client.host or "unknown"
    if ip in ("testclient", "127.0.0.1", "::1") and os.getenv("FLOODIQ_STRICT_RATE_LIMIT") != "true":
        return
    now = time.monotonic()
    buckets = _sos_rate_buckets if is_sos else _report_rate_buckets
    limit = _SOS_RATE_MAX_PER_IP if is_sos else _REPORT_RATE_MAX_PER_IP
    bucket = [ts for ts in buckets[ip] if (now - ts) < _REPORT_RATE_WINDOW_SEC]
    if len(bucket) >= limit:
        raise HTTPException(
            status_code=429,
            detail="Too many emergency reports from this network. Please wait a few minutes or call 108/100/101.",
            headers={"Retry-After": "60"},
        )
    bucket.append(now)
    buckets[ip] = bucket


@app.post("/api/auth/login")
def api_login(payload: LoginRequest) -> dict[str, Any]:
    user = get_user_by_email(payload.email)
    if not user or not verify_password(payload.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    public_user = {
        "user_id": user["user_id"],
        "email": user["email"],
        "full_name": user["full_name"],
        "role": user["role"],
        "team_id": user["team_id"],
    }
    token = create_access_token(public_user)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": public_user,
    }


@app.post("/api/auth/logout")
def api_logout(authorization: Optional[str] = Header(default=None)) -> dict[str, str]:
    if authorization and authorization.lower().startswith("bearer "):
        revoke_token(authorization[7:].strip())
    return {"status": "logged_out"}


@app.get("/api/auth/me")
def api_me(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"user": user}


@app.get("/api/dashboard")
def get_dashboard(
    rainfall_mm: Optional[float] = Query(default=None, ge=0.0, le=300.0),
    use_simulation: bool = Query(default=False),
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    risk_ctx = _evaluate_risk_context(rainfall_mm, use_simulation)
    incidents = list_incidents()
    teams = get_response_teams()

    recent_events: list[dict[str, Any]] = []
    for inc in incidents:
        for u in get_incident_updates(inc["incident_id"]):
            recent_events.append({
                "update_id": u["update_id"],
                "incident_id": inc["incident_id"],
                "old_status": u["old_status"],
                "new_status": u["new_status"],
                "note": u["note"],
                "updated_at": u["updated_at"],
            })
    recent_events.sort(key=lambda e: e["updated_at"], reverse=True)

    return {
        "weather": {
            "mode": risk_ctx["mode"],
            "source_label": risk_ctx["source_label"],
            "use_simulation": risk_ctx["use_simulation"],
            "rainfall_mm": risk_ctx["rainfall_mm"],
            "forecast_available": risk_ctx.get("forecast_available"),
            "forecast_error": risk_ctx.get("forecast_error"),
            "fetched_at": risk_ctx.get("fetched_at"),
            "last_successful_update_at": risk_ctx.get("last_successful_update_at"),
            "coverage_start": risk_ctx.get("coverage_start"),
            "coverage_end": risk_ctx.get("coverage_end"),
            "coverage_hours": risk_ctx.get("coverage_hours"),
        },
        "risk_summary": risk_ctx["summary"],
        "zones": risk_ctx["zones"],
        "high_risk_no_reports": [
            {
                "zone_id": z["zone_id"],
                "zone_name": z["zone_name"],
                "risk_level": z["risk_level"],
                "risk_score": z["risk_score"],
                "rainfall_mm": z["rainfall_mm"],
                "reasons": z.get("reasons", []),
                "suggested_action": "Recommendation (officer approval required): initiate preparedness check or welfare check — 0 active citizen reports received.",
            }
            for z in risk_ctx["zones"]
            if z.get("risk_level") in ("High", "Critical")
            and not any(
                inc.get("zone_id") == z["zone_id"] and inc.get("status") != "Resolved"
                for inc in incidents
            )
        ],
        "incidents": incidents,
        "hotspots": get_reported_waterlogging_hotspots(),
        "teams": teams,
        "recent_activity": recent_events[:10],
    }


@app.get("/api/hotspots")
def api_get_hotspots(
    min_reports: int = Query(default=3, ge=2, le=20),
) -> list[dict[str, Any]]:
    """Return anonymized area-level reported waterlogging hotspots (clusters < min_reports suppressed)."""
    return get_reported_waterlogging_hotspots(min_reports=min_reports)


@app.get("/api/zones")
def api_get_zones() -> list[dict[str, Any]]:
    return get_zones()


@app.get("/api/risk")
def api_get_risk(
    rainfall_mm: Optional[float] = Query(default=None, ge=0.0, le=300.0),
    use_simulation: bool = Query(default=False),
) -> dict[str, Any]:
    return _evaluate_risk_context(rainfall_mm, use_simulation)


@app.post("/api/risk/simulate")
def api_simulate_risk(payload: SimulateRiskRequest) -> dict[str, Any]:
    return _evaluate_risk_context(payload.rainfall_mm, payload.use_simulation)


@app.get("/api/forecast")
def api_forecast(
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    """Predictive Flood Intelligence: run the risk heuristic + ML on REAL Open-Meteo
    FORECAST rainfall accumulations (6h/12h/24h/48h and 72h when available) per zone.
    Returns available=False offline or on provider failure rather than sample data."""
    zones = get_zones()
    fc = get_forecast_for_zones(zones)
    if not fc.get("available"):
        return {
            "available": False,
            "reason": fc.get("reason", "Live forecast unavailable."),
            "last_successful_update_at": fc.get("last_successful_update_at"),
            "zones": [],
        }

    # Per-zone elevation for the ML signal (from the historical archive cache).
    ds_status = get_dataset_status()
    elev_by_zone: dict[str, Any] = {}
    if ds_status.get("available"):
        for src in ds_status.get("sources", []):
            if "elevations_by_zone" in src:
                elev_by_zone = src["elevations_by_zone"]
                break

    horizons = [
        ("6h", "rainfall_6h"),
        ("12h", "rainfall_12h"),
        ("24h", "rainfall_24h"),
        ("48h", "rainfall_48h"),
        ("72h", "rainfall_72h"),
    ]
    out_zones = []
    for z in zones:
        zf = fc["zones"].get(z["zone_id"])
        if not zf:
            continue
        elev = elev_by_zone.get(z["zone_id"])
        projections = []
        peak_proj: Optional[dict[str, Any]] = None
        for label, key in horizons:
            rain = zf.get(key)
            if rain is None:
                continue
            risk = calculate_risk_score(
                rainfall_score=normalize_rainfall(rain),
                drainage_score=z.get("drainage_score", 0),
                low_lying_score=z.get("low_lying_score", 0),
            )
            likelihood = predict_flood_likelihood(rainfall_24h=rain, elevation_m=elev)
            proj = {
                "horizon": label,
                "rainfall_mm": rain,
                "risk_score": risk["risk_score"],
                "risk_level": risk["risk_level"],
                "reasons": risk["reasons"],
                "flood_likelihood": likelihood,
            }
            projections.append(proj)
            if peak_proj is None or risk["risk_score"] > peak_proj["risk_score"]:
                peak_proj = proj

        peak_level = peak_proj["risk_level"] if peak_proj else "Low"
        peak_horizon = peak_proj["horizon"] if peak_proj else None
        prep_actions = get_prep_checklist(peak_level)
        out_zones.append({
            "zone_id": z["zone_id"],
            "zone_name": z["zone_name"],
            "fetched_at": zf.get("fetched_at"),
            "coverage_start": zf.get("coverage_start"),
            "coverage_end": zf.get("coverage_end"),
            "coverage_hours": zf.get("coverage_hours"),
            "peak_risk_level": peak_level,
            "peak_horizon": peak_horizon,
            "prep_actions": prep_actions,
            "projections": projections,
        })

    sync_zone_preparedness(
        [
            {
                "zone_id": oz["zone_id"],
                "risk_level": oz["peak_risk_level"],
                "rainfall_mm": (oz["projections"][-1]["rainfall_mm"] if oz["projections"] else 0.0),
            }
            for oz in out_zones
        ],
        trigger_source="forecast",
    )

    return {
        "available": True,
        "source": fc.get("source", "Open-Meteo Forecast API"),
        "fetched_at": fc.get("fetched_at"),
        "last_successful_update_at": fc.get("last_successful_update_at"),
        "data_note": (
            "Estimates derived from live Open-Meteo rainfall forecasts combined with zone drainage/terrain "
            "heuristics and ML likelihood. Not exact flood depth, precise timing, or confirmed impact."
        ),
        "zones": out_zones,
    }


class TogglePrepActionRequest(BaseModel):
    completed: bool


@app.get("/api/preparedness/checklists")
def api_list_preparedness_checklists(
    zone_id: Optional[str] = Query(default=None),
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> list[dict[str, Any]]:
    return list_preparedness_checklists(zone_id=zone_id)


@app.patch("/api/preparedness/actions/{action_id}")
def api_toggle_preparedness_action(
    action_id: str,
    payload: TogglePrepActionRequest,
    user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    try:
        return toggle_preparedness_action(
            action_id=action_id,
            completed=payload.completed,
            completed_by=user.get("full_name") or user.get("email") or "Authority Officer",
        )
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.get("/api/incidents")
def api_list_incidents(
    status: Optional[str] = Query(default=None),
    zone_id: Optional[str] = Query(default=None),
    request_type: Optional[str] = Query(default=None),
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> list[dict[str, Any]]:
    filters: dict[str, Any] = {}
    if status and status != "All":
        filters["status"] = status
    if zone_id and zone_id != "All":
        filters["zone_id"] = zone_id
    if request_type and request_type != "All":
        filters["request_type"] = request_type
    return list_incidents(filters or None)


@app.get("/api/incidents/export")
def api_export_incidents(
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> Response:
    import csv
    import io

    incidents = list_incidents()
    zone_names = {z["zone_id"]: z["zone_name"] for z in get_zones()}
    team_names = {t["team_id"]: t["team_name"] for t in get_response_teams()}
    columns = [
        "incident_id", "created_at", "updated_at", "status", "zone", "location_text",
        "reported_category", "reported_urgency", "ai_category", "ai_urgency",
        "request_type", "priority_score", "people_affected", "vulnerable_group", "stranded",
        "immediate_hazard", "assigned_team", "reporter_type", "tracking_code", "triage_mode",
    ]
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(columns)
    for inc in incidents:
        writer.writerow([
            inc.get("incident_id", ""),
            inc.get("created_at", ""),
            inc.get("updated_at", ""),
            inc.get("status", ""),
            zone_names.get(inc.get("zone_id"), inc.get("zone_id", "")),
            inc.get("location_text", ""),
            inc.get("reported_category", ""),
            inc.get("reported_urgency") or "",
            inc.get("ai_category") or "",
            inc.get("ai_urgency") or "",
            inc.get("request_type", "emergency"),
            inc.get("priority_score", ""),
            inc.get("people_affected", ""),
            inc.get("vulnerable_group", ""),
            "yes" if inc.get("stranded") else "no",
            "yes" if inc.get("immediate_hazard") else "no",
            team_names.get(inc.get("assigned_team_id"), inc.get("assigned_team_id") or ""),
            inc.get("reporter_type", ""),
            inc.get("tracking_code") or "",
            inc.get("triage_mode") or "",
        ])
    return Response(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=floodiq_incidents.csv"},
    )


@app.get("/api/citizen/incidents")
def api_citizen_incidents(
    user: dict[str, Any] = Depends(require_roles("citizen", "authority")),
) -> list[dict[str, Any]]:
    incidents = list_incidents() if user["role"] == "authority" else list_incidents_for_citizen(user["user_id"])
    teams_by_id = {t["team_id"]: t for t in get_response_teams()}
    zones_by_id = {z["zone_id"]: z for z in get_zones()}
    for inc in incidents:
        inc["assigned_team"] = _assigned_team_view(inc, teams_by_id, zones_by_id)
    return incidents


@app.get("/api/team/incidents")
def api_team_incidents(
    user: dict[str, Any] = Depends(require_roles("response_team")),
) -> dict[str, Any]:
    team_id = user.get("team_id")
    if not team_id:
        raise HTTPException(status_code=403, detail="User is not linked to a response team.")
    teams = {t["team_id"]: t for t in get_response_teams()}
    zones_by_id = {z["zone_id"]: z for z in get_zones()}
    incs = list_incidents_for_team(team_id)
    for inc in incs:
        z = zones_by_id.get(inc.get("zone_id", ""))
        if z:
            inc["zone_name"] = z["zone_name"]
            inc["zone_latitude"] = z["latitude"]
            inc["zone_longitude"] = z["longitude"]
        inc["checkin_state"] = get_checkin_state_for_incident(inc)
    return {
        "team": teams.get(team_id),
        "incidents": incs,
        "checkin_interval_minutes": RESPONDER_CHECKIN_INTERVAL_MINUTES,
    }


class TeamCheckinRequest(BaseModel):
    status: str = Field(..., pattern="^(OK|Delayed|Need Assistance)$")
    note: Optional[str] = Field(default=None, max_length=500)


class CheckinAlertAckRequest(BaseModel):
    note: Optional[str] = Field(default=None, max_length=500)


@app.post("/api/team/incidents/{incident_id}/checkin")
def api_team_checkin(
    incident_id: str,
    payload: TeamCheckinRequest,
    user: dict[str, Any] = Depends(require_roles("response_team")),
) -> dict[str, Any]:
    team_id = user.get("team_id")
    if not team_id:
        raise HTTPException(status_code=403, detail="User is not linked to a response team.")
    inc = get_incident(incident_id)
    if not inc:
        raise HTTPException(status_code=404, detail=f"Incident '{incident_id}' not found")
    if inc.get("assigned_team_id") != team_id:
        raise HTTPException(status_code=403, detail="Response teams can only check in for incidents assigned to their team.")
    try:
        res = record_team_checkin(
            incident_id=incident_id,
            team_id=team_id,
            status=payload.status,
            note=payload.note,
        )
    except ValueError as e:
        raise HTTPException(status_code=409, detail=str(e))
    return {
        **res,
        "timeline": get_incident_updates(incident_id),
    }


@app.get("/api/checkins/alerts")
def api_get_checkin_alerts(
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    return {
        "interval_minutes": RESPONDER_CHECKIN_INTERVAL_MINUTES,
        "tracking_mode": "manual_checkin_only",
        "alerts": get_overdue_checkin_alerts(),
    }


@app.post("/api/incidents/{incident_id}/checkin-alert/acknowledge")
def api_acknowledge_checkin_alert(
    incident_id: str,
    payload: CheckinAlertAckRequest,
    user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    officer_label = user.get("full_name") or user.get("email") or user.get("user_id") or "Duty Officer"
    try:
        res = acknowledge_checkin_alert(
            incident_id=incident_id,
            officer_label=officer_label,
            note=payload.note,
        )
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    return {
        **res,
        "timeline": get_incident_updates(incident_id),
    }


@app.get("/api/public/track/{incident_id}")
def api_public_track_incident(
    incident_id: str,
    tracking_code: str = Query(..., min_length=4),
) -> dict[str, Any]:
    inc = get_incident_by_tracking(incident_id.strip(), tracking_code.strip())
    if not inc:
        raise HTTPException(status_code=404, detail="No incident matches that ID and tracking code.")
    return {
        "incident": {
            "incident_id": inc["incident_id"],
            "tracking_code": inc["tracking_code"],
            "zone_id": inc["zone_id"],
            "location_text": inc["location_text"],
            "reported_category": inc["reported_category"],
            "request_type": inc.get("request_type", "emergency"),
            "ai_category": inc["ai_category"],
            "ai_urgency": inc["ai_urgency"],
            "status": inc["status"],
            "assigned_team_id": inc["assigned_team_id"],
            "assigned_team": _assigned_team_view(inc),
            "reporter_type": inc["reporter_type"],
            "created_at": inc["created_at"],
            "updated_at": inc["updated_at"],
        },
        "timeline": get_incident_updates(inc["incident_id"]),
    }


def _normalize_report_language(lang: Optional[str]) -> str:
    cleaned = (lang or "en").strip().lower()
    return cleaned if cleaned in SUPPORTED_REPORT_LANGUAGES else "en"


def _validate_photo_data_url(photo_data_url: Optional[str]) -> None:
    if photo_data_url is None:
        return
    allowed_prefixes = (
        "data:image/png;base64,",
        "data:image/jpeg;base64,",
        "data:image/jpg;base64,",
        "data:image/webp;base64,",
        "data:image/gif;base64,",
    )
    if not photo_data_url.startswith(allowed_prefixes):
        raise HTTPException(
            status_code=400,
            detail="Uploaded photo must be a base64 PNG, JPEG, WEBP, or GIF image data URL.",
        )


def _create_triaged_incident(
    *,
    zone_id: str,
    description: str,
    location_text: str,
    reported_category: str,
    reported_urgency: Optional[str],
    people_affected: int,
    photo_data_url: Optional[str],
    client_report_id: Optional[str],
    latitude: Optional[float],
    longitude: Optional[float],
    report_language: str,
    request_type: str = "emergency",
    user: Optional[dict[str, Any]],
    voice_audio_path: Optional[str] = None,
    voice_audio_mime: Optional[str] = None,
    voice_duration_sec: Optional[float] = None,
    voice_size_bytes: Optional[int] = None,
    voice_transcript: Optional[str] = None,
    voice_transcript_status: Optional[str] = None,
    voice_transcript_confidence: Optional[float] = None,
) -> dict[str, Any]:
    zones = get_zones()
    zone_map = {z["zone_id"]: z for z in zones}
    if zone_id not in zone_map:
        raise HTTPException(status_code=400, detail=f"Unknown zone_id '{zone_id}'")

    _validate_photo_data_url(photo_data_url)

    request_type = request_type if request_type in REQUEST_TYPES else "emergency"
    allowed_categories = INCIDENT_CATEGORIES if request_type == "emergency" else CIVIC_CATEGORIES
    cat = reported_category if reported_category in allowed_categories else "Other"
    urgency_levels = {"Critical", "High", "Medium", "Low"}
    rep_urgency = reported_urgency if reported_urgency in urgency_levels else None
    zone_name = zone_map[zone_id]["zone_name"]
    clean_desc = description.strip()
    triage_input = (
        clean_desc
        if clean_desc
        else f"Voice message emergency report ({cat}) in {zone_name}. Audio attached for officer review."
    )
    triage_res = triage_incident(
        description=triage_input,
        zone_name=zone_name,
        location_text=location_text.strip(),
        people_affected=people_affected,
    )
    if request_type == "civic":
        # A civic request is classified by the reported municipal category, not by
        # rescue triage. Trapped/stranded flags are cleared: those belong to the
        # emergency queue, which the UI tells the citizen to use.
        triage_res = dict(triage_res)
        triage_res["ai_category"] = cat
        triage_res["stranded"] = False
        triage_res["unable_to_evacuate"] = False
        if triage_res["ai_urgency"] in ("Critical", "High"):
            triage_res["ai_urgency"] = "High"
        triage_res["ai_rationale"] = (
            f"Civic restoration request ({cat}). Routed to the municipal maintenance queue; "
            "priority is capped below life-safety emergencies. " + triage_res["ai_rationale"]
        )
    priority_res = apply_priority_cap(
        calculate_priority(triage_res), request_type, triage_res["ai_category"]
    )

    inc_payload = {
        "zone_id": zone_id,
        "description": clean_desc,
        "location_text": location_text.strip(),
        "reported_category": cat,
        "request_type": request_type,
        "reported_urgency": rep_urgency,
        "people_affected": triage_res["people_affected"],
        "ai_category": triage_res["ai_category"],
        "ai_urgency": triage_res["ai_urgency"],
        "vulnerable_flag": triage_res["vulnerable_flag"],
        "vulnerable_group": triage_res["vulnerable_group"],
        "stranded": triage_res["stranded"],
        "unable_to_evacuate": triage_res["unable_to_evacuate"],
        "immediate_hazard": triage_res["immediate_hazard"],
        "ai_rationale": triage_res["ai_rationale"],
        "triage_mode": triage_res["triage_mode"],
        "priority_score": priority_res["priority_score"],
        "status": "Triaged",
        "created_by_user_id": user["user_id"] if user else None,
        "reporter_type": "authenticated" if user else "guest",
        "photo_data_url": photo_data_url,
        "client_report_id": client_report_id,
        "latitude": latitude,
        "longitude": longitude,
        "report_language": _normalize_report_language(report_language),
        "voice_audio_path": voice_audio_path,
        "voice_audio_mime": voice_audio_mime,
        "voice_duration_sec": voice_duration_sec,
        "voice_size_bytes": voice_size_bytes,
        "voice_transcript": voice_transcript,
        "voice_transcript_status": voice_transcript_status,
        "voice_transcript_confidence": voice_transcript_confidence,
    }
    likely_dup = detect_likely_duplicate(
        zone_id=zone_id,
        description=clean_desc,
        location_text=location_text.strip(),
        existing_incidents=list_incidents(),
        latitude=latitude,
        longitude=longitude,
    )
    new_id = create_incident(inc_payload)
    inc = get_incident(new_id)
    return {
        "incident": inc,
        "priority_breakdown": _priority_breakdown_for_incident(inc),
        "timeline": get_incident_updates(new_id),
        "likely_duplicate": likely_dup,
    }


@app.post("/api/incidents", status_code=201)
def api_create_incident(
    payload: CreateIncidentRequest,
    request: Request,
    user: Optional[dict[str, Any]] = Depends(get_optional_user),
) -> dict[str, Any]:
    _enforce_report_rate_limit(
        request,
        is_sos=_is_sos_report(payload.reported_urgency, payload.reported_category),
    )
    # Idempotency for offline-queued reports: if this client_report_id was already
    # accepted (e.g. a queued report re-sent after reconnect), return the existing
    # incident instead of creating a duplicate.
    if payload.client_report_id:
        existing = get_incident_by_client_id(payload.client_report_id)
        if existing:
            return {
                "incident": existing,
                "priority_breakdown": _priority_breakdown_for_incident(existing),
                "timeline": get_incident_updates(existing["incident_id"]),
                "deduplicated": True,
            }

    if not payload.description.strip():
        raise HTTPException(status_code=400, detail="Incident description cannot be empty")

    return _create_triaged_incident(
        zone_id=payload.zone_id,
        description=payload.description,
        location_text=payload.location_text,
        reported_category=payload.reported_category,
        reported_urgency=payload.reported_urgency,
        people_affected=payload.people_affected,
        photo_data_url=payload.photo_data_url,
        client_report_id=payload.client_report_id,
        latitude=payload.latitude,
        longitude=payload.longitude,
        report_language=payload.report_language,
        request_type=payload.request_type,
        user=user,
    )


class SmsReportRequest(BaseModel):
    sms_text: str = Field(..., min_length=5, max_length=500)


@app.post("/api/incidents/sms", status_code=201)
def api_create_sms_incident(
    payload: SmsReportRequest,
    request: Request,
    user: Optional[dict[str, Any]] = Depends(get_optional_user),
) -> dict[str, Any]:
    try:
        parsed = parse_structured_sms(payload.sms_text, zones=get_zones())
    except ValueError as exc:
        _enforce_report_rate_limit(request, is_sos=False)
        raise HTTPException(status_code=400, detail=str(exc))
    _enforce_report_rate_limit(
        request,
        is_sos=_is_sos_report(parsed["reported_urgency"], parsed["reported_category"]),
    )
    return _create_triaged_incident(
        zone_id=parsed["zone_id"],
        description=parsed["description"],
        location_text=parsed["location_text"],
        reported_category=parsed["reported_category"],
        reported_urgency=parsed["reported_urgency"],
        people_affected=parsed["people_affected"],
        photo_data_url=None,
        client_report_id=None,
        latitude=parsed["latitude"],
        longitude=parsed["longitude"],
        report_language=parsed["report_language"],
        user=user,
    )


@app.get("/api/triage/follow-up")
def api_triage_followup(
    category: str = Query(default="Other"),
    language: str = Query(default="en"),
) -> dict[str, Any]:
    return get_adaptive_followup_questions(category=category, language=language)


@app.post("/api/incidents/voice", status_code=201)
async def api_create_voice_incident(
    request: Request,
    zone_id: str = Form(...),
    location_text: str = Form(""),
    reported_category: str = Form("Other"),
    reported_urgency: Optional[str] = Form(None),
    people_affected: int = Form(0),
    description: str = Form(""),
    report_language: str = Form("en"),
    request_type: str = Form("emergency"),
    latitude: Optional[float] = Form(None),
    longitude: Optional[float] = Form(None),
    voice_duration_sec: Optional[float] = Form(None),
    client_report_id: Optional[str] = Form(None),
    audio: UploadFile = File(...),
    user: Optional[dict[str, Any]] = Depends(get_optional_user),
) -> dict[str, Any]:
    _enforce_report_rate_limit(
        request,
        is_sos=_is_sos_report(reported_urgency, reported_category),
    )
    if client_report_id:
        existing = get_incident_by_client_id(client_report_id)
        if existing:
            return {
                "incident": existing,
                "priority_breakdown": _priority_breakdown_for_incident(existing),
                "timeline": get_incident_updates(existing["incident_id"]),
                "deduplicated": True,
            }

    raw_mime = (audio.content_type or "").split(";")[0].strip().lower()
    if raw_mime not in ALLOWED_VOICE_MIMES:
        raise HTTPException(
            status_code=400,
            detail="Unsupported audio format. Allowed formats: WebM, OGG, MP4/M4A, MP3, or WAV.",
        )

    if voice_duration_sec is not None and (voice_duration_sec < 0 or voice_duration_sec > MAX_VOICE_DURATION_SEC):
        raise HTTPException(
            status_code=400,
            detail="Voice recording exceeds the 60-second maximum duration limit.",
        )

    audio_bytes = await audio.read(MAX_VOICE_BYTES + 1)
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Voice recording file is empty.")
    if len(audio_bytes) > MAX_VOICE_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Voice recording exceeds the 5 MB maximum file size.",
        )

    ext = ALLOWED_VOICE_MIMES[raw_mime]
    VOICE_STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    stored_filename = f"{uuid.uuid4().hex}{ext}"
    stored_path = VOICE_STORAGE_DIR / stored_filename
    stored_path.write_bytes(audio_bytes)

    try:
        tr_res = transcribe_voice_note(str(stored_path), mime_type=raw_mime)
        out = _create_triaged_incident(
            zone_id=zone_id,
            description=description,
            location_text=location_text,
            reported_category=reported_category,
            reported_urgency=reported_urgency,
            people_affected=max(0, min(1000, people_affected)),
            photo_data_url=None,
            client_report_id=client_report_id,
            latitude=latitude,
            longitude=longitude,
            report_language=report_language,
            request_type=request_type,
            user=user,
            voice_audio_path=stored_filename,
            voice_audio_mime=raw_mime,
            voice_duration_sec=voice_duration_sec,
            voice_size_bytes=len(audio_bytes),
            voice_transcript=tr_res.get("transcript"),
            voice_transcript_status=tr_res.get("status"),
            voice_transcript_confidence=tr_res.get("confidence"),
        )
        out["voice_transcription"] = tr_res
        return out
    except Exception:
        stored_path.unlink(missing_ok=True)
        raise


@app.get("/api/incidents/{incident_id}/voice")
def api_get_incident_voice(
    incident_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> FileResponse:
    inc = get_incident(incident_id)
    if not inc or not inc.get("voice_audio_path"):
        raise HTTPException(status_code=404, detail="Voice recording not found for this incident.")

    role = user.get("role")
    allowed = False
    if role == "authority":
        allowed = True
    elif role == "response_team":
        allowed = bool(user.get("team_id") and inc.get("assigned_team_id") == user.get("team_id"))
    elif role == "citizen":
        allowed = bool(user.get("user_id") and inc.get("created_by_user_id") == user.get("user_id"))

    if not allowed:
        raise HTTPException(
            status_code=403,
            detail="You do not have permission to access this incident's voice recording.",
        )

    base_dir = VOICE_STORAGE_DIR.resolve()
    target = (base_dir / inc["voice_audio_path"]).resolve()
    if base_dir not in target.parents or not target.is_file():
        raise HTTPException(status_code=404, detail="Voice audio file is missing on server.")

    return FileResponse(
        path=str(target),
        media_type=inc.get("voice_audio_mime") or "audio/webm",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/incidents/{incident_id}")
def api_get_incident(
    incident_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    inc = get_incident(incident_id)
    if not inc:
        raise HTTPException(status_code=404, detail=f"Incident '{incident_id}' not found")
    _ensure_incident_access(inc, user)
    resp: dict[str, Any] = {
        "incident": inc,
        "priority_breakdown": _priority_breakdown_for_incident(inc),
        "timeline": get_incident_updates(incident_id),
    }
    if user.get("role") == "authority":
        zone_risk = None
        try:
            ctx = _evaluate_risk_context(None, False)
            zone_risk = next(
                (z for z in ctx.get("zones", []) if z.get("zone_id") == inc.get("zone_id")),
                None,
            )
        except Exception:
            zone_risk = None
        resp["credibility_cues"] = compute_report_credibility_cues(
            inc,
            list_incidents(),
            zone_risk=zone_risk,
        )
    return resp


@app.post("/api/incidents/{incident_id}/triage")
def api_retriage_incident(
    incident_id: str,
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    inc = get_incident(incident_id)
    if not inc:
        raise HTTPException(status_code=404, detail=f"Incident '{incident_id}' not found")
    zones = {z["zone_id"]: z["zone_name"] for z in get_zones()}
    triage_res = triage_incident(
        description=inc["description"],
        zone_name=zones.get(inc["zone_id"], inc["zone_id"]),
        location_text=inc.get("location_text", ""),
        people_affected=inc.get("people_affected", 0),
    )
    priority_res = apply_priority_cap(
        calculate_priority(triage_res),
        inc.get("request_type", "emergency"),
        inc.get("ai_category") or inc.get("reported_category") or "Other",
    )
    return {
        "incident_id": incident_id,
        "triage": triage_res,
        "priority_breakdown": priority_res,
    }


@app.get("/api/teams")
def api_get_teams(
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> list[dict[str, Any]]:
    return get_response_teams()


@app.get("/api/allocation")
def api_allocation_plan(
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    """Recommended dispatch plan across all open, not-yet-assigned incidents competing
    for the available team pool. Operator still approves each dispatch."""
    actionable = [
        inc for inc in list_incidents()
        if inc.get("status") in ("New", "Triaged", "In Review") and not inc.get("assigned_team_id")
    ]
    zones = get_zones()
    zone_coords = {z["zone_id"]: (z["latitude"], z["longitude"]) for z in zones}
    return allocate_teams(actionable, get_response_teams(), zone_coords=zone_coords)


@app.get("/api/incidents/{incident_id}/recommendations")
def api_get_recommendations(
    incident_id: str,
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    inc = get_incident(incident_id)
    if not inc:
        raise HTTPException(status_code=404, detail=f"Incident '{incident_id}' not found")
    zones = get_zones()
    zone_coords = {z["zone_id"]: (z["latitude"], z["longitude"]) for z in zones}
    teams = get_response_teams()
    return recommend_team(inc, teams, zone_coords=zone_coords)


@app.post("/api/incidents/{incident_id}/approve-dispatch")
def api_approve_dispatch(
    incident_id: str,
    payload: ApproveDispatchRequest,
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    inc = get_incident(incident_id)
    if not inc:
        raise HTTPException(status_code=404, detail=f"Incident '{incident_id}' not found")

    teams = {t["team_id"]: t for t in get_response_teams()}
    if payload.team_id not in teams:
        raise HTTPException(status_code=404, detail=f"Response team '{payload.team_id}' not found")

    team_name = teams[payload.team_id]["team_name"]
    if inc.get("request_type") == "civic":
        category = inc.get("ai_category") or inc.get("reported_category") or "Other"
        if not is_team_eligible(category, teams[payload.team_id].get("specialty", "")):
            raise HTTPException(
                status_code=409,
                detail=(
                    f"{team_name} ({teams[payload.team_id].get('specialty')}) is not eligible "
                    f"for '{category}'. Assign a crew with the required municipal specialty."
                ),
            )
    try:
        updated = update_incident_workflow(
            incident_id=incident_id,
            new_status="Team Assigned",
            assigned_team_id=payload.team_id,
            note=payload.note or f"Operator approved dispatch of {team_name} ({payload.team_id}).",
            allow_auto_review=True,
        )
    except ValueError as e:
        raise HTTPException(status_code=409, detail=str(e))

    return {
        "incident": updated,
        "timeline": get_incident_updates(incident_id),
    }


@app.patch("/api/incidents/{incident_id}/status")
def api_update_status(
    incident_id: str,
    payload: UpdateStatusRequest,
    user: dict[str, Any] = Depends(require_roles("authority", "response_team")),
) -> dict[str, Any]:
    if payload.status == "Team Assigned":
        raise HTTPException(
            status_code=409,
            detail="Use POST /api/incidents/{id}/approve-dispatch for operator-approved team assignment.",
        )
    inc = get_incident(incident_id)
    if not inc:
        raise HTTPException(status_code=404, detail=f"Incident '{incident_id}' not found")
    if user["role"] == "response_team":
        if not user.get("team_id") or inc.get("assigned_team_id") != user["team_id"]:
            raise HTTPException(status_code=403, detail="Response teams can only update incidents assigned to their team.")
        if payload.status not in {"Acknowledged", "En Route", "In Progress", "Resolved"}:
            raise HTTPException(
                status_code=403,
                detail="Response teams can only transition assigned incidents to Acknowledged, En Route, In Progress, or Resolved.",
            )
        if inc.get("status") == "Team Assigned" and payload.status != "Acknowledged":
            raise HTTPException(
                status_code=409,
                detail="Response teams must Acknowledge an assigned mission before moving to En Route, In Progress, or Resolved.",
            )
    try:
        updated = update_incident_workflow(
            incident_id=incident_id,
            new_status=payload.status,
            note=payload.note,
            client_update_id=payload.client_update_id,
        )
    except ValueError as e:
        raise HTTPException(status_code=409, detail=str(e))

    return {
        "incident": updated,
        "timeline": get_incident_updates(incident_id),
    }


@app.post("/api/incidents/{incident_id}/mission")
def api_mission_action(
    incident_id: str,
    payload: MissionActionRequest,
    user: dict[str, Any] = Depends(require_roles("response_team")),
) -> dict[str, Any]:
    team_id = user.get("team_id")
    if not team_id:
        raise HTTPException(status_code=403, detail="User is not linked to a response team.")
    try:
        updated = execute_mission_action(
            incident_id=incident_id,
            action=payload.action,
            team_id=team_id,
            note=payload.note,
            confirm_resolution=payload.confirm_resolution,
            client_update_id=payload.client_update_id,
        )
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=409, detail=str(e))

    return {
        "incident": updated,
        "timeline": get_incident_updates(incident_id),
    }


@app.get("/api/incidents/{incident_id}/timeline")
def api_get_timeline(
    incident_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    inc = get_incident(incident_id)
    if not inc:
        raise HTTPException(status_code=404, detail=f"Incident '{incident_id}' not found")
    _ensure_incident_access(inc, user)
    return get_incident_updates(incident_id)


@app.get("/api/metrics/response-times")
def api_response_time_metrics(
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    """Return stage-to-stage elapsed times separated between operational and demo records."""
    return compute_response_time_metrics()


@app.post("/api/demo/reset")
def api_reset_demo(
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    reset_demo_data()
    incidents = list_incidents()
    teams = get_response_teams()
    return {
        "status": "reset",
        "incident_count": len(incidents),
        "team_count": len(teams),
    }


@app.get("/api/advisories")
def api_list_advisories(zone_id: Optional[str] = Query(default=None)) -> list[dict[str, Any]]:
    """Public: active advisories (optionally scoped to a zone + 'all'). Read by citizens."""
    return list_active_advisories(zone_id)


@app.post("/api/advisories", status_code=201)
def api_create_advisory(
    payload: CreateAdvisoryRequest,
    user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    zones = {z["zone_id"] for z in get_zones()}
    if payload.zone_id != "all" and payload.zone_id not in zones:
        raise HTTPException(status_code=400, detail=f"Unknown zone_id '{payload.zone_id}'")
    if payload.severity not in ("Emergency", "Warning", "Advisory"):
        raise HTTPException(status_code=400, detail="severity must be Emergency, Warning, or Advisory")
    adv_id = create_advisory({
        "title": payload.title.strip(),
        "message": payload.message.strip(),
        "zone_id": payload.zone_id,
        "severity": payload.severity,
        "created_by": user.get("user_id"),
    })
    return {"advisory_id": adv_id, "status": "published"}


@app.post("/api/advisories/{advisory_id}/deactivate")
def api_deactivate_advisory(
    advisory_id: str,
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    if not deactivate_advisory(advisory_id):
        raise HTTPException(status_code=404, detail=f"Advisory '{advisory_id}' not found")
    return {"status": "deactivated", "advisory_id": advisory_id}



@app.get("/api/prediction/models")
def api_get_prediction_models() -> dict[str, Any]:
    """Return comprehensive comparative metrics and evaluation across XGBoost, Random Forest, Logistic Regression, and Ensemble."""
    return get_model_status()


@app.get("/api/prediction/zones")
def api_get_zone_predictions(
    model_name: str = Query(default="selected"),
    forecast_horizon: str = Query(default="nowcast"),
) -> dict[str, Any]:
    """Return calibrated zone-level flood predictions, probabilities, risk categories, and SHAP factors."""
    from ml_engine import DEFAULT_HYDERABAD_ELEVATION_M
    zones = get_zones()
    ds_status = get_dataset_status()
    elev_by_zone: dict[str, Any] = {}
    if ds_status.get("available"):
        for src in ds_status.get("sources", []):
            if "elevations_by_zone" in src:
                elev_by_zone = src["elevations_by_zone"]
                break

    rainfall_map = get_rainfall_for_zones(zones)
    results = []
    for z in zones:
        zid = z["zone_id"]
        w = rainfall_map.get(zid, {})
        r24 = float(w.get("rainfall_mm", 5.0))
        elev = elev_by_zone.get(zid, DEFAULT_HYDERABAD_ELEVATION_M)
        sm = w.get("soil_moisture_0_to_7cm")
        pred = predict_flood_likelihood(
            rainfall_24h=r24,
            elevation_m=elev,
            soil_moisture=sm,
            model_name=model_name,
            forecast_horizon=forecast_horizon,
        )
        record_prediction(
            zone_id=zid,
            model_name=pred.get("model_name", "Ensemble"),
            forecast_horizon=forecast_horizon,
            flood_probability=pred.get("flood_probability") or 0.0,
            risk_category=pred.get("risk_category") or "Low",
            rainfall_24h=r24,
            elevation_m=elev,
            soil_moisture=sm,
            contributing_factors=pred.get("contributing_factors", []),
        )
        results.append({
            "zone_id": zid,
            "zone_name": z["zone_name"],
            "latitude": z["latitude"],
            "longitude": z["longitude"],
            "rainfall_24h_mm": r24,
            "elevation_m": elev,
            "prediction": pred,
        })
    return {
        "model_used": model_name,
        "forecast_horizon": forecast_horizon,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "zones": results,
    }


@app.post("/api/prediction/simulate")
def api_simulate_prediction(payload: PredictionSimulateRequest) -> dict[str, Any]:
    """Run an interactive prediction scenario using environmental features, SHAP factors, and chosen model."""
    pred = predict_flood_likelihood(
        rainfall_24h=payload.rainfall_24h,
        elevation_m=payload.elevation_m,
        rainfall_1h=payload.rainfall_1h,
        rainfall_3h=payload.rainfall_3h,
        rainfall_6h=payload.rainfall_6h,
        rainfall_72h=payload.rainfall_72h,
        soil_moisture=payload.soil_moisture,
        model_name=payload.model_name or "selected",
        forecast_horizon=payload.forecast_horizon or "nowcast",
        projected_rainfall_mm=payload.projected_rainfall_mm,
    )
    if payload.zone_id:
        record_prediction(
            zone_id=payload.zone_id,
            model_name=pred.get("model_name", "Scenario"),
            forecast_horizon=payload.forecast_horizon or "nowcast",
            flood_probability=pred.get("flood_probability") or 0.0,
            risk_category=pred.get("risk_category") or "Low",
            rainfall_1h=payload.rainfall_1h,
            rainfall_3h=payload.rainfall_3h,
            rainfall_6h=payload.rainfall_6h,
            rainfall_24h=payload.rainfall_24h,
            rainfall_72h=payload.rainfall_72h,
            soil_moisture=payload.soil_moisture,
            elevation_m=payload.elevation_m,
            contributing_factors=pred.get("contributing_factors", []),
        )
    return {
        "status": "ok",
        "inputs": payload.model_dump(),
        "prediction": pred,
    }


@app.get("/api/prediction/history")
def api_get_prediction_history(
    zone_id: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
) -> list[dict[str, Any]]:
    """Query persisted prediction history for auditing and verification."""
    return get_prediction_history(zone_id=zone_id, limit=limit)


@app.get("/api/system/status")
def api_system_status(
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    w_status = get_weather_status()
    ai_status = get_ai_status()
    incidents = list_incidents()
    teams = get_response_teams()

    return {
        "weather": w_status,
        "ai": ai_status,
        "ml_model": get_model_status(),
        "database": {
            "engine": "SQLite (WAL Mode)",
            "incident_count": len(incidents),
            "team_count": len(teams),
            "zone_count": len(get_zones()),
        },
        "formulas": {
            "risk": {
                "expression": "R = 0.40 * P + 0.30 * D + 0.30 * L",
                "weights": {
                    "rainfall": RISK_WEIGHT_RAINFALL,
                    "drainage": RISK_WEIGHT_DRAINAGE,
                    "low_lying": RISK_WEIGHT_LOWLYING,
                },
                "rainfall_ceiling_mm": RAINFALL_NORM_CEILING,
            },
            "priority": {
                "expression": "I = 0.30 * S + 0.25 * T + 0.25 * V + 0.10 * N + 0.10 * H",
                "weights": {
                    "severity": PRIORITY_WEIGHT_SEVERITY,
                    "stranded": PRIORITY_WEIGHT_STRANDED,
                    "vulnerability": PRIORITY_WEIGHT_VULNERABILITY,
                    "people": PRIORITY_WEIGHT_PEOPLE,
                    "hazard": PRIORITY_WEIGHT_HAZARD,
                },
            },
        },
        "status_transitions": STATUS_TRANSITIONS,
        "limitations": [
            "Zone risk scores use an explainable heuristic, not a validated hydrological model.",
            "The ML flood-likelihood index is a demonstration model trained on the historical archive, shown as a parallel signal alongside — never replacing — the heuristic.",
            "Simulated rainfall values are operator scenario inputs, not live rain-gauge observations.",
            "Response team locations, specialties, and availability are illustrative demonstration data.",
            "AI/fallback triage assists intake; human operators retain sole dispatch authority.",
        ],
    }


@app.get("/api/geo/osm/{zone_id}")
def api_geo_osm(zone_id: str) -> dict[str, Any]:
    zones = {z["zone_id"]: z for z in get_zones()}
    if zone_id not in zones:
        raise HTTPException(status_code=404, detail=f"Unknown zone_id '{zone_id}'")
    z = zones[zone_id]
    return {
        "zone_id": zone_id,
        "zone_name": z["zone_name"],
        **get_zone_osm_context(zone_id, z["latitude"], z["longitude"]),
    }


@app.get("/api/dataset/status")
def api_dataset_status() -> dict[str, Any]:
    return get_dataset_status()


@app.post("/api/dataset/refresh")
def api_dataset_refresh(
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    try:
        meta = build_training_dataset(force_refresh=True)
        meta["available"] = True
        meta["cache_age_seconds"] = 0.0
        return meta
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Dataset refresh failed: {exc}")


@app.get("/api/dataset/download")
def api_dataset_download():
    if not TRAINING_CSV_PATH.exists():
        raise HTTPException(status_code=404, detail="Training dataset CSV not generated yet.")
    return FileResponse(
        path=str(TRAINING_CSV_PATH),
        media_type="text/csv",
        filename="floodiq_training_dataset.csv",
    )


@app.get("/api/weather/historical/{zone_id}")
def api_historical_weather(
    zone_id: str,
    days: int = Query(default=30, ge=1, le=365),
) -> dict[str, Any]:
    zones = {z["zone_id"]: z for z in get_zones()}
    if zone_id not in zones:
        raise HTTPException(status_code=404, detail=f"Unknown zone_id '{zone_id}'")
    if not TRAINING_CSV_PATH.exists():
        raise HTTPException(status_code=404, detail="Historical dataset CSV not available yet.")

    import pandas as pd

    df = pd.read_csv(TRAINING_CSV_PATH)
    z_df = df[df["location_id"] == zone_id].copy()
    if z_df.empty:
        return {"zone_id": zone_id, "zone_name": zones[zone_id]["zone_name"], "records": [], "summary": {}}

    z_df = z_df.sort_values("timestamp")
    recent = z_df.tail(days)
    r24 = pd.to_numeric(z_df["rainfall_24h"], errors="coerce").dropna()

    return {
        "zone_id": zone_id,
        "zone_name": zones[zone_id]["zone_name"],
        "elevation_m": float(recent["elevation_m"].dropna().iloc[-1]) if not recent["elevation_m"].dropna().empty else None,
        "summary": {
            "total_days": int(len(z_df)),
            "max_24h_mm": round(float(r24.max()), 1) if not r24.empty else None,
            "p95_24h_mm": round(float(r24.quantile(0.95)), 1) if not r24.empty else None,
            "mean_24h_mm": round(float(r24.mean()), 2) if not r24.empty else None,
        },
        "records": [
            {
                "date": str(r["timestamp"])[:10],
                "rainfall_24h": None if pd.isna(r["rainfall_24h"]) else round(float(r["rainfall_24h"]), 2),
                "relative_humidity": None if pd.isna(r["relative_humidity"]) else round(float(r["relative_humidity"]), 1),
                "temperature": None if pd.isna(r["temperature"]) else round(float(r["temperature"]), 1),
                "soil_moisture": None if pd.isna(r["soil_moisture"]) else round(float(r["soil_moisture"]), 3),
                "flood_event": str(r["flood_event"]),
            }
            for _, r in recent.iterrows()
        ],
    }


# ---------------------------------------------------------------------------
# Multi-Hazard Command (Flood + Earthquake + Heatwave)
# ---------------------------------------------------------------------------

@app.get("/api/hazards")
def api_hazards(
    rainfall_mm: Optional[float] = Query(default=None, ge=0.0, le=300.0),
    use_simulation: bool = Query(default=False),
    demo: bool = Query(default=False),
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    """Single-pane all-hazard assessment: real flood forecast plus live
    heat (Open-Meteo) and seismic (USGS) signals, merged per zone.
    `demo=true` swaps in clearly-labelled synthetic heat/seismic scenarios
    for offline demonstrations; the flood block always comes from the real path."""
    zones = get_zones()
    risk_ctx = _evaluate_risk_context(rainfall_mm, use_simulation)
    overview = build_overview(
        zones,
        risk_ctx.get("zones") or [],
        demo=demo,
        flood_meta=risk_ctx,
    )
    overview["flood_context"] = {
        "mode": risk_ctx.get("mode"),
        "source_label": risk_ctx.get("source_label"),
        "forecast_available": risk_ctx.get("forecast_available"),
        "forecast_error": risk_ctx.get("forecast_error"),
        "fetched_at": risk_ctx.get("fetched_at"),
        "coverage_start": risk_ctx.get("coverage_start"),
        "coverage_end": risk_ctx.get("coverage_end"),
    }
    overview["hazard_labels"] = HAZARD_LABELS
    return overview


@app.get("/api/hazards/guidance")
def api_hazard_guidance(
    hazard: str = Query(default="flood"),
    language: str = Query(default="en"),
) -> dict[str, Any]:
    """Public safety guidance (EN/HI/TE) for citizens and officers."""
    return get_hazard_guidance(hazard, language)


# ---------------------------------------------------------------------------
# No-Tower Relay Gateway (SMS / LoRa mesh / satellite store-and-forward)
# ---------------------------------------------------------------------------

class RelayIngestRequest(BaseModel):
    packet: str = Field(..., min_length=5, max_length=480)
    transport: str = Field(default="gateway", max_length=24)


class RelayBuildRequest(BaseModel):
    hazard: str = Field(default="flood", max_length=24)
    zone_id: str = Field(..., min_length=1, max_length=64)
    category: str = Field(default="Other", max_length=64)
    message: str = Field(..., min_length=3, max_length=400)
    people: int = Field(default=0, ge=0, le=1000)
    urgency: Optional[str] = Field(default=None, max_length=16)
    language: str = Field(default="en", max_length=8)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    hops: int = Field(default=0, ge=0, le=20)


@app.get("/api/relay/config")
def api_relay_config() -> dict[str, Any]:
    return relay_config()


@app.post("/api/webhooks/msg91/inbound/{webhook_token}", status_code=201)
async def api_msg91_inbound_sms(webhook_token: str, request: Request) -> dict[str, Any]:
    """Receive MSG91 virtual-number callbacks and pass FIQ2 reports to relay triage.

    MSG91 callbacks are unauthenticated at the provider layer, so the callback URL
    contains a high-entropy token kept only in the backend environment. The sender
    phone number is intentionally not persisted.
    """
    expected_token = os.getenv("MSG91_INBOUND_WEBHOOK_TOKEN", "").strip()
    expected_keyword = os.getenv("MSG91_INBOUND_KEYWORD", "").strip()
    if len(expected_token) < 32 or not expected_keyword:
        raise HTTPException(status_code=503, detail="MSG91 inbound SMS is not configured")
    if not hmac.compare_digest(webhook_token, expected_token):
        raise HTTPException(status_code=404, detail="Webhook not found")

    content_type = request.headers.get("content-type", "").lower()
    try:
        if "application/json" in content_type:
            payload = await request.json()
        else:
            payload = dict(await request.form())
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid MSG91 callback payload")
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Invalid MSG91 callback payload")

    keyword = str(payload.get("keyword", "")).strip()
    if not hmac.compare_digest(keyword.casefold(), expected_keyword.casefold()):
        raise HTTPException(status_code=400, detail="Unexpected SMS keyword")
    message = str(payload.get("message", "")).strip()
    # Some gateway configurations include the keyword at the beginning of the
    # message as well as in its separate callback field.
    if (
        message.casefold().startswith(expected_keyword.casefold())
        and len(message) > len(expected_keyword)
        and message[len(expected_keyword)] in " :|,-\t\r\n"
    ):
        message = message[len(expected_keyword):].lstrip(" :|,-\t\r\n")
    if not message.upper().startswith(("FIQ2|", "FIQ1|")):
        raise HTTPException(
            status_code=400,
            detail="SMS must contain a FloodIQ FIQ2 report packet; create one in the Offline Reports page.",
        )

    return _process_relay_ingest(
        RelayIngestRequest(packet=message, transport="sms"),
        request,
        user=None,
        trusted_gateway=True,
    )


@app.post("/api/relay/build")
def api_relay_build(payload: RelayBuildRequest) -> dict[str, Any]:
    """Build a compact, typeable relay packet (nothing is stored)."""
    zones = {z["zone_id"]: z for z in get_zones()}
    if payload.zone_id not in zones:
        raise HTTPException(status_code=400, detail=f"Unknown zone_id '{payload.zone_id}'")
    hazards = {"flood", "heatwave", "heat", "earthquake", "quake"}
    hazard = payload.hazard.lower()
    if hazard not in hazards:
        raise HTTPException(status_code=400, detail="hazard must be flood, heatwave, or earthquake")
    packet = build_packet(
        hazard="heatwave" if hazard == "heat" else ("earthquake" if hazard == "quake" else hazard),
        zone_id=payload.zone_id,
        category=payload.category,
        message=payload.message,
        people=payload.people,
        urgency=payload.urgency or "",
        language=payload.language,
        latitude=payload.latitude,
        longitude=payload.longitude,
        hops=payload.hops,
    )
    return {"packet": packet, "length": len(packet), "format": "FIQ2"}


@app.post("/api/relay/ingest", status_code=201)
def api_relay_ingest(
    payload: RelayIngestRequest,
    request: Request,
    user: Optional[dict[str, Any]] = Depends(get_optional_user),
) -> dict[str, Any]:
    return _process_relay_ingest(payload, request, user)


def _process_relay_ingest(
    payload: RelayIngestRequest,
    request: Request,
    user: Optional[dict[str, Any]],
    *,
    trusted_gateway: bool = False,
) -> dict[str, Any]:
    """Gateway endpoint: an SMS/LoRa/satellite bridge posts a field packet here.
    Idempotent by PKT id; creates a triaged incident for officer review."""
    try:
        parsed = parse_packet(payload.packet, zones=get_zones())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    transport = (payload.transport or "gateway").strip().lower()
    if transport not in {"sms", "mesh", "lora", "satellite", "radio", "gateway", "manual"}:
        transport = "gateway"

    existing = get_packet(parsed["packet_id"])
    if existing:
        inc = get_incident(existing["incident_id"]) if existing.get("incident_id") else None
        return {
            "packet": {**existing, "duplicate": True},
            "incident": inc,
            "warnings": ["Duplicate packet — the original incident is unchanged."],
        }

    if not parsed["zone_id"]:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Zone '{parsed.get('zone_id')}' could not be resolved. "
                f"Use a zone_id such as: {', '.join(z['zone_id'] for z in get_zones())}"
            ),
        )

    if not trusted_gateway:
        _enforce_report_rate_limit(
            request,
            is_sos=parsed.get("urgency") == "Critical" or parsed.get("reported_category") in ("Water Rescue", "Medical Emergency"),
        )

    hazard_label = HAZARD_LABELS.get(parsed["hazard"], parsed["hazard"]).upper()
    description = f"[{hazard_label} · via {transport.upper()} relay] {parsed['message']}"
    out = _create_triaged_incident(
        zone_id=parsed["zone_id"],
        description=description,
        location_text=f"{parsed.get('zone_name') or parsed['zone_id']} (relay packet)",
        reported_category=parsed["reported_category"],
        reported_urgency=parsed.get("urgency"),
        people_affected=parsed.get("people_affected", 0),
        photo_data_url=None,
        client_report_id=parsed["packet_id"],
        latitude=parsed.get("latitude"),
        longitude=parsed.get("longitude"),
        report_language=parsed.get("report_language", "en"),
        user=user,
    )
    record = insert_packet(
        parsed, transport, out["incident"]["incident_id"], status="forwarded"
    )
    return {
        "packet": record,
        "incident": out["incident"],
        "priority_breakdown": out["priority_breakdown"],
        "timeline": out["timeline"],
        "warnings": parsed["warnings"],
    }


@app.get("/api/relay/packets")
def api_relay_packets(
    limit: int = Query(default=50, ge=1, le=200),
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    packets = list_packets(limit)
    return {"count": len(packets), "packets": packets}


@app.get("/api/voice/intake")
def api_voice_intake(
    limit: int = Query(default=25, ge=1, le=100),
    _user: dict[str, Any] = Depends(require_roles("authority")),
) -> dict[str, Any]:
    """Voice reports with server-side transcripts — the officer's text-first inbox."""
    zone_names = {z["zone_id"]: z["zone_name"] for z in get_zones()}
    rows = [i for i in list_incidents() if i.get("voice_audio_path")]
    rows.sort(key=lambda r: r.get("created_at", ""), reverse=True)
    reports = [
        {
            "incident_id": r["incident_id"],
            "zone_id": r["zone_id"],
            "zone_name": zone_names.get(r["zone_id"], r["zone_id"]),
            "location_text": r.get("location_text"),
            "status": r.get("status"),
            "priority_score": r.get("priority_score"),
            "ai_category": r.get("ai_category"),
            "ai_urgency": r.get("ai_urgency"),
            "report_language": r.get("report_language"),
            "voice_duration_sec": r.get("voice_duration_sec"),
            "voice_transcript": r.get("voice_transcript"),
            "voice_transcript_status": r.get("voice_transcript_status"),
            "description": r.get("description"),
            "assigned_team_id": r.get("assigned_team_id"),
            "created_at": r.get("created_at"),
        }
        for r in rows[:limit]
    ]
    return {"count": len(rows), "reports": reports}


@app.get("/{full_path:path}", include_in_schema=False)
def serve_frontend_spa(full_path: str):
    """Serve static-exported Next.js frontend routes when frontend_out/ is bundled."""
    if full_path == "api" or full_path.startswith("api/") or not FRONTEND_OUT_DIR.is_dir():
        raise HTTPException(status_code=404, detail="Not Found")
    resolved = _resolve_frontend_file(full_path)
    if resolved is not None:
        return FileResponse(resolved)
    not_found = FRONTEND_OUT_DIR.resolve() / "404.html"
    if not_found.is_file():
        return FileResponse(not_found, status_code=404)
    index = FRONTEND_OUT_DIR.resolve() / "index.html"
    if index.is_file():
        return FileResponse(index)
    raise HTTPException(status_code=404, detail="Not Found")
