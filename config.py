"""
FloodIQ — Configuration Module

Centralizes all configuration, environment variable loading, and application constants.
All settings are loaded once at import time and exposed as module-level constants.
"""

from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

# ---------------------------------------------------------------------------
# Environment
# ---------------------------------------------------------------------------
load_dotenv()

# Project root directory
PROJECT_ROOT = Path(__file__).parent.resolve()

# ---------------------------------------------------------------------------
# API Keys & Hosted LLM (Groq Only)
# ---------------------------------------------------------------------------
GROQ_API_KEY: str = os.getenv("GROQ_API_KEY", "")
GROQ_MODEL: str = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")
GROQ_COOLDOWN_SECONDS: int = int(os.getenv("GROQ_COOLDOWN_SECONDS", "60"))
GROQ_MAX_RETRIES: int = int(os.getenv("GROQ_MAX_RETRIES", "2"))

# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------
DATABASE_PATH: str = os.getenv("DATABASE_PATH", str(PROJECT_ROOT / "floodiq.db"))

# ---------------------------------------------------------------------------
# Weather API
# ---------------------------------------------------------------------------
OPEN_METEO_BASE_URL: str = os.getenv("OPEN_METEO_BASE_URL", "https://api.open-meteo.com/v1/forecast")
WEATHER_API_KEY: str = os.getenv("WEATHER_API_KEY", "")
WEATHER_API_TIMEOUT: int = int(os.getenv("WEATHER_API_TIMEOUT", "10"))
FORECAST_STALE_MAX_AGE_SECONDS: int = int(os.getenv("FORECAST_STALE_MAX_AGE_SECONDS", "21600"))
RESPONDER_CHECKIN_INTERVAL_MINUTES: int = max(1, int(os.getenv("RESPONDER_CHECKIN_INTERVAL_MINUTES", "15")))

# ---------------------------------------------------------------------------
# Offline / Demo Mode
# ---------------------------------------------------------------------------
OFFLINE_MODE: bool = os.getenv("OFFLINE_MODE", "false").lower() in ("true", "1", "yes")

# ---------------------------------------------------------------------------
# Risk Engine Constants
# ---------------------------------------------------------------------------
# Weights for the flood risk formula: R = wP*P + wD*D + wL*L
RISK_WEIGHT_RAINFALL: float = 0.40
RISK_WEIGHT_DRAINAGE: float = 0.30
RISK_WEIGHT_LOWLYING: float = 0.30

# Rainfall normalization ceiling (mm). Rainfall >= this value maps to score 100.
RAINFALL_NORM_CEILING: float = 150.0

# Risk level thresholds (inclusive lower bound)
RISK_THRESHOLDS: dict = {
    "Low":      (0, 29),
    "Moderate": (30, 49),
    "High":     (50, 74),
    "Critical": (75, 100),
}

# ---------------------------------------------------------------------------
# Priority Engine Constants
# ---------------------------------------------------------------------------
# Weights for incident priority: I = wS*S + wT*T + wV*V + wN*N + wH*H
PRIORITY_WEIGHT_SEVERITY: float = 0.30
PRIORITY_WEIGHT_STRANDED: float = 0.25
PRIORITY_WEIGHT_VULNERABILITY: float = 0.25
PRIORITY_WEIGHT_PEOPLE: float = 0.10
PRIORITY_WEIGHT_HAZARD: float = 0.10

# People affected normalization ceiling
PEOPLE_NORM_CEILING: int = 20

# Priority level thresholds
PRIORITY_THRESHOLDS: dict = {
    "Low":      (0, 29),
    "Moderate": (30, 49),
    "High":     (50, 74),
    "Critical": (75, 100),
}

# ---------------------------------------------------------------------------
# Incident Categories & Statuses
# ---------------------------------------------------------------------------
INCIDENT_CATEGORIES: list[str] = [
    "Water Rescue",
    "Medical Emergency",
    "Road Blockage",
    "Infrastructure Damage",
    "Flooded Building",
    "Other",
]

# Municipal civic-restoration categories. These reuse the same incidents table and
# pipeline as emergencies; the `request_type` column separates the two queues.
CIVIC_CATEGORIES: list[str] = [
    "Fallen Tree",
    "Waterlogging",
    "Blocked Drainage",
    "Road Obstruction",
    "Road Damage",
    "Electrical Hazard",
]

ALL_INCIDENT_CATEGORIES: list[str] = INCIDENT_CATEGORIES + CIVIC_CATEGORIES

REQUEST_TYPES: list[str] = ["emergency", "civic"]

# A civic request can never outrank a life-safety emergency.
CIVIC_PRIORITY_CEILING: float = 49.0
# Live-electrical work is dangerous but still below rescue/medical dispatch priority.
CIVIC_ELECTRICAL_CEILING: float = 74.0

# Civic category -> the only team specialty allowed to be recommended/assigned.
CIVIC_TEAM_ELIGIBILITY: dict[str, set[str]] = {
    "Fallen Tree": {"Tree Clearing"},
    "Waterlogging": {"Drainage"},
    "Blocked Drainage": {"Drainage"},
    "Road Obstruction": {"Road Maintenance"},
    "Road Damage": {"Road Maintenance"},
    "Electrical Hazard": {"Electrical Maintenance"},
}

CIVIC_TEAM_SPECIALTIES: list[str] = [
    "Tree Clearing",
    "Drainage",
    "Road Maintenance",
    "Electrical Maintenance",
]

URGENCY_LEVELS: list[str] = ["Critical", "High", "Medium", "Low"]

INCIDENT_STATUSES: list[str] = [
    "New",
    "Triaged",
    "In Review",
    "Team Assigned",
    "Acknowledged",
    "En Route",
    "In Progress",
    "Resolved",
]

# Valid status transitions: current_status -> list of allowed next statuses
STATUS_TRANSITIONS: dict[str, list[str]] = {
    "New":           ["Triaged"],
    "Triaged":       ["In Review"],
    "In Review":     ["Team Assigned", "Resolved"],
    "Team Assigned": ["Acknowledged", "In Progress", "In Review"],
    "Acknowledged":  ["En Route", "In Progress", "In Review"],
    "En Route":      ["In Progress", "In Review"],
    "In Progress":   ["Resolved", "In Review"],
    "Resolved":      [],
}

# ---------------------------------------------------------------------------
# Vulnerable Groups
# ---------------------------------------------------------------------------
VULNERABLE_GROUPS: list[str] = [
    "Elderly people",
    "Children",
    "People with disabilities",
    "Pregnant women",
    "None reported",
]

# ---------------------------------------------------------------------------
# Seed Data Paths
# ---------------------------------------------------------------------------
ZONES_DATA_PATH: str = str(PROJECT_ROOT / "data" / "hyderabad_zones.json")
SEED_DATA_PATH: str = str(PROJECT_ROOT / "data" / "seed_data.json")
PREP_PLAYBOOKS_PATH: str = str(PROJECT_ROOT / "data" / "prep_playbooks.json")

# ---------------------------------------------------------------------------
# UI Constants
# ---------------------------------------------------------------------------
APP_TITLE: str = "FloodIQ"
APP_SUBTITLE: str = "AI-Powered Urban Flood Intelligence & Emergency Response"
APP_ICON: str = "🌊"

# Map defaults (centered on Hyderabad)
MAP_CENTER_LAT: float = 17.385
MAP_CENTER_LNG: float = 78.4867
MAP_DEFAULT_ZOOM: int = 12

# Color palette for risk/priority levels
LEVEL_COLORS: dict[str, str] = {
    "Low":      "#22c55e",   # Green
    "Moderate": "#eab308",   # Yellow
    "High":     "#f97316",   # Orange
    "Critical": "#ef4444",   # Red
}
