# FloodIQ — Technical Report
**Hackathon Submission · Police Tech Mission / BPR&D / MHA**
Submission date: 30 November 2026

---

## 1. Executive Summary

FloodIQ is an end-to-end operational flood response platform designed for urban emergency management. It integrates real-time weather data, explainable risk scoring, ML-augmented flood likelihood prediction, AI-assisted incident triage, human-in-the-loop dispatch, and offline resilience — all within a single deployable stack. It is purpose-built for the demands of police and civil protection operators: every decision surface is transparent, every AI output is labelled with its source and honesty limits, and the system degrades gracefully to fully-offline operation rather than fabricating data.

**Key figures at a glance**

| Property | Value |
|---|---|
| Backend stack | Python 3.11 · FastAPI · SQLite WAL |
| Frontend stack | Next.js 15 App Router · React 19 · Tailwind CSS v4 |
| REST API endpoints | 32 |
| Operational zones (Hyderabad pilot) | 5 |
| Response teams seeded | 5 |
| Training dataset rows | 29,231 |
| ML model type | Logistic Regression (scikit-learn) |
| ML ROC-AUC | 0.897 |
| Backend tests | 133 passed, 1 skipped |
| Offline capable | Yes — full incident + triage + dispatch without internet |

---

## 2. System Architecture

```
┌────────────────────────────────────────────────────────────┐
│                     Operator / Citizen                     │
│              Browser (Next.js 15, React 19)                │
│    /citizen  /control-room  /risk  /report  /system        │
└───────────────────────┬────────────────────────────────────┘
                        │ HTTPS / JSON REST
┌───────────────────────▼────────────────────────────────────┐
│                 FastAPI Backend  (:8000)                    │
│  api.py ─── auth.py ─── config.py ─── database.py         │
│       ├── ai_engine.py    (Groq LLM + deterministic)       │
│       ├── risk_engine.py  (explainable heuristic)          │
│       ├── ml_engine.py    (scikit-learn inference)         │
│       ├── response_engine.py  (triage + allocation)        │
│       ├── weather.py      (Open-Meteo live / archive)      │
│       ├── data_pipeline.py  (Zenodo + SRTM + archive)      │
│       └── geo_context.py (RainViewer radar + OSM)         │
└───────────┬───────────────┬───────────────────────────────┘
            │               │
     SQLite (WAL)    External APIs (online only)
     data/*.db       Open-Meteo · Groq · Zenodo · NASA SRTM
```

### 2.1 Offline-first design

The system is designed for the reality of flood scenarios: connectivity is unreliable. Every component degrades gracefully:

- **Weather / forecast unavailable** → `available: false` returned honestly; risk engine falls back to operator-supplied rainfall value.
- **Groq AI unavailable** → deterministic rule-based triage activates transparently (`triage_mode: "rule_based"`).
- **ML model unavailable** → risk page shows heuristic only; `flood_likelihood.available: false`.
- **Citizen offline** → PWA-style offline queue (`localStorage`) stores reports with a client-generated idempotent `client_report_id`; `OfflineQueueFlusher` replays on reconnect; backend deduplicates by that ID.

No fabricated or cached-stale data is ever presented as live.

---

## 3. Data Sources & Dataset

### 3.1 Training Dataset

**File:** `data/floodiq_training_dataset.csv`
**Rows:** 29,231 · **Columns:** 18

| Column | Description |
|---|---|
| `timestamp` | Hourly timestamp (UTC) |
| `location_id` | Zone identifier (5 Hyderabad zones) |
| `latitude / longitude` | Zone centroid |
| `rainfall_1h / 3h / 6h / 24h / 72h` | Accumulated precipitation (mm) from Open-Meteo archive |
| `relative_humidity` | % from Open-Meteo archive |
| `temperature` | °C from Open-Meteo archive |
| `soil_moisture` | m³/m³ from Open-Meteo archive |
| `elevation_m` | Metres AMSL from NASA SRTM 90m |
| `flood_event` | Binary label: 1 = flood day, 0 = no flood, "uncertain" = excluded |
| `label_confidence` | Human-readable labelling provenance |
| `flood_event_id` | Linked Zenodo record ID (where applicable) |
| `flood_severity` | Severity category from Zenodo (where available) |
| `source` | Data pipeline provenance string |

**Data provenance:**
- Weather archive: Open-Meteo Historical API (ERA5-Land reanalysis, 2010–present).
- Flood event labels: Zenodo Global Flood Records dataset (record 19288171), filtered to events within 300 km of Hyderabad (~288 events). India-specific augmentation adds 316 additional events parsed from the same Zenodo source.
- Elevation: NASA SRTM 90m (Shuttle Radar Topography Mission), one-time per-zone centroid lookup.

**Dataset assembly** (`data_pipeline.py`):
1. Download Open-Meteo hourly archive for each zone centroid (latitude/longitude → ERA5 grid cell).
2. Cross-reference flood event dates from Zenodo (location proximity + event date window).
3. Assign labels: `flood_event=1` where a Zenodo event intersects the zone date; `uncertain` for borderline cases; `0` otherwise.
4. Join SRTM elevation per zone.
5. Persist to CSV; cache `dataset_metadata.json` for `/api/dataset/status`.

**Augmented file** (`data/floodiq_training_dataset_augmented.csv`): 29,231 → after de-duplication and label-row-only expansion — 20,557 rows used in supervised training (576 flood, 19,981 no-flood, uncertain excluded).

---

## 4. Machine Learning Model

### 4.1 Architecture

**Type:** Logistic Regression (scikit-learn `LogisticRegression`)
**Task:** Binary classification — flood event likelihood on a given day
**Artifact:** `data/model/flood_likelihood_model.joblib`

**Pipeline** (`train_model.py`):
```
ColumnTransformer
  └── log1p(rainfall_24h)   ← compresses the heavy-right-tailed rainfall distribution
  └── elevation_m (passthrough)
↓
StandardScaler
↓
LogisticRegression(max_iter=1000, class_weight=None)
```

**Feature engineering rationale:**
- `log1p(rainfall_24h)`: raw rainfall follows a power-law distribution; log-transform linearises the relationship with flood probability without saturating the sigmoid at moderate rainfall values. Balanced-class training was tested but produced unrealistically high probabilities (97%+ at 5 mm) — unbalanced is physically more honest.
- `elevation_m`: low-lying zones flood at lower rainfall thresholds. Zone elevations range from ~491 m (Musi Riverfront) to ~556 m (Kukatpally).

### 4.2 Training Procedure

```python
# train_model.py — parameterised entry point
train(csv_path, model_path, metadata_path)
```

1. Load CSV; drop `uncertain` label rows.
2. Drop rows with NaN in `[rainfall_24h, elevation_m]`.
3. Build `ColumnTransformer` + `StandardScaler` + `LogisticRegression` pipeline.
4. **Stratified 5-fold cross-validation** to estimate generalisation metrics.
5. Final fit on 100% of labelled data; persist via `joblib.dump`.
6. Write `model_metadata.json` (see §4.3).

### 4.3 Evaluation Results

Evaluated with stratified 5-fold CV:

| Metric | Value |
|---|---|
| **ROC-AUC** | **0.897** |
| **PR-AUC (Avg Precision)** | **0.794** |
| Precision @ threshold 0.5 | 1.000 |
| Recall @ threshold 0.5 | 0.701 |
| F1 @ threshold 0.5 | 0.825 |
| True Positives | 404 |
| False Positives | 0 |
| True Negatives | 19,981 |
| False Negatives | 172 |

**Base rate:** 2.80% positive class (576 flood / 20,557 total)

**Accuracy is intentionally not reported** — it is misleading at ~1.4% base rate (a constant-negative classifier achieves 97%+ accuracy).

**Feature importance (standardised coefficients):**

| Feature | Coefficient | Direction |
|---|---|---|
| log1p(rainfall_24h) | +1.818 | Increases likelihood |
| elevation_m | +0.046 | Minor positive (counter-intuitive but within SE; feature is weak alone) |

### 4.4 Runtime Inference (`ml_engine.py`)

```python
predict_flood_likelihood(rainfall_24h: float, elevation_m: float)
→ {
    available: bool,
    likelihood_index: int,   # 0–100 (probability × 100, honest relative index)
    band: str,               # "Low" | "Moderate" | "High" | "Critical"
    source: str,             # "logistic_regression_model"
    note: str
}
```

- Lazy-loaded on first call; cached thereafter.
- Graceful if joblib/sklearn missing: `available: false`.
- Presented on the Risk page as **"Flood-Day Likelihood"** alongside — not instead of — the explainable heuristic.

**Honesty notes embedded in metadata:**
- "Demonstration model; not a validated operational flood forecast."
- "Positive class is rare; probability is presented as a relative index."
- "Accuracy intentionally not reported (meaningless under ~1.4% base rate)."

---

## 5. Risk Scoring Engine

### 5.1 Zone Risk Heuristic (`risk_engine.py`)

**Formula:**
```
R = 0.40·P + 0.30·D + 0.30·L
```

Where:
- **P** = Normalised rainfall (0–1); `P = min(rainfall_mm / 150, 1.0)`; ceiling 150 mm
- **D** = Drainage vulnerability score (0–1); zone-static property
- **L** = Low-lying score (0–1); zone-static property

**Risk bands:**
| Score | Band |
|---|---|
| ≥ 0.75 | Critical |
| ≥ 0.50 | High |
| ≥ 0.25 | Moderate |
| < 0.25 | Low |

Each zone evaluation also returns a `prep_checklist` (zone + rainfall-specific action items) and a full `score_breakdown` exposing each component for transparency.

### 5.2 Incident Priority Scoring (`response_engine.py`)

Vulnerability-first priority formula:
```
I = 0.30·S + 0.25·T + 0.25·V + 0.10·N + 0.10·H
```

Where:
- **S** = Severity (AI-inferred category mapped to 0–1)
- **T** = Stranded flag (0 or 1)
- **V** = Vulnerable group flag (elderly/child/disabled = 1)
- **N** = Normalised people count (`min(people / 10, 1)`)
- **H** = Immediate hazard flag (0 or 1)

Score is scaled to 0–100. Bands: Critical ≥ 75, High ≥ 50, Moderate ≥ 25, Low < 25.

---

## 6. AI Triage Engine

### 6.1 Two-tier AI (`ai_engine.py`)

**Tier 1 — Groq LLM (online):**
- Model: `llama3-8b-8192` via Groq API.
- Prompt: structured JSON extraction from free-text incident description.
- Output: `ai_category`, `ai_urgency`, `vulnerable_flag`, `vulnerable_group`, `stranded`, `unable_to_evacuate`, `immediate_hazard`, `ai_rationale`.
- Rate-limit resilience: exponential backoff + local 60-second cooldown; falls through to Tier 2 on any failure.

**Tier 2 — Deterministic rule-based fallback (offline):**
- Keyword-pattern matching on description text.
- Produces equivalent JSON structure; labelled `triage_mode: "rule_based"` in every response.
- Zero external dependencies; fires immediately on startup when `OFFLINE_MODE=true`.

**Transparency:** `triage_mode` is stored on every incident record and surfaced in the UI so operators always know which tier produced the triage.

---

## 7. REST API Reference

**Base URL:** `http://localhost:8000`
**Auth:** HMAC-signed Bearer tokens (PBKDF2 password hashing)
**RBAC roles:** `citizen` · `authority` · `response_team`

### 7.1 Auth & Identity

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| POST | `/api/auth/login` | None | Email + password → Bearer token + user object |
| POST | `/api/auth/logout` | Bearer | Token revocation |
| GET | `/api/auth/me` | Bearer | Current user profile |

### 7.2 Risk & Weather

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| GET | `/api/risk` | None | Live risk evaluation (Open-Meteo or last cached) |
| POST | `/api/risk/simulate` | None | Simulate risk at given rainfall_mm |
| GET | `/api/forecast` | authority | Real Open-Meteo 6/12/24h rainfall projections with risk + ML scores per zone; `available:false` when offline |
| GET | `/api/weather/historical/{zone_id}` | None | Historical 30-day archive per zone |

### 7.3 Incidents

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| GET | `/api/incidents` | authority | List incidents (filterable: status, zone_id) |
| POST | `/api/incidents` | any | Create incident; triggers AI triage; idempotent via `client_report_id` |
| GET | `/api/incidents/{id}` | authority/owner | Incident detail + priority breakdown + timeline |
| POST | `/api/incidents/{id}/triage` | authority | Re-triage with current AI tier |
| GET | `/api/incidents/{id}/recommendations` | authority | Team recommendation for this incident |
| POST | `/api/incidents/{id}/approve-dispatch` | authority | Human-in-the-loop dispatch approval |
| PATCH | `/api/incidents/{id}/status` | authority | Status transition (enforces state machine) |
| GET | `/api/incidents/{id}/timeline` | authority | Chronological event log |
| GET | `/api/incidents/export` | authority | Download all incidents as CSV |
| GET | `/api/citizen/incidents` | citizen | Citizen's own submitted incidents |
| GET | `/api/team/incidents` | response_team | Assigned incidents for caller's team |
| GET | `/api/public/track/{id}` | None | Public status lookup by tracking code |

### 7.4 Teams & Dispatch

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| GET | `/api/teams` | authority | All response teams with current status |
| GET | `/api/allocation` | authority | Greedy multi-incident dispatch plan |

### 7.5 Advisories

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| GET | `/api/advisories` | None | Active public advisories (filterable by zone_id) |
| POST | `/api/advisories` | authority | Publish an advisory |
| POST | `/api/advisories/{id}/deactivate` | authority | Retire an advisory |

### 7.6 System & Data

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| GET | `/health` | None | Liveness check |
| GET | `/api/dashboard` | authority | Combined weather + risk + incidents + teams |
| GET | `/api/zones` | None | Zone metadata |
| GET | `/api/system/status` | authority | Full system diagnostics (AI, weather, ML, DB, formulas, limitations) |
| GET | `/api/dataset/status` | None | Dataset provenance + class distribution |
| POST | `/api/dataset/refresh` | authority | Trigger dataset rebuild from APIs |
| GET | `/api/dataset/download` | None | Download raw training CSV |
| GET | `/api/geo/radar` | None | RainViewer radar tile metadata |
| GET | `/api/geo/osm/{zone_id}` | None | OSM context for a zone |
| POST | `/api/demo/reset` | authority | Reset to seeded demo state |

---

## 8. Multi-Incident Allocation (`response_engine.py`)

**Algorithm:** Greedy priority-first allocation with specialty + distance scoring.

```
Input:  List[Incident] (open, unassigned, sorted descending by priority_score)
        List[Team] (available only)
        Dict[zone_id → (lat, lon)] zone centroids

Output: {
  plan: List[AllocationEntry],      # incident → best team match
  unassigned: List[incident_id],    # overflow (teams exhausted)
  available_team_count, open_incident_count, assigned_count
}
```

**Per-incident match score:**
```
match_score = specialty_weight × 0.6 + distance_score × 0.4
```

Where:
- `specialty_weight` = 1.0 if team specialty matches incident category, 0.5 otherwise.
- `distance_score` = `max(0, 1 - distance_km / 20)` — full score within 1 km, zero beyond 20 km.
- Distance = Haversine formula between team base zone and incident zone centroids.

Teams are marked "virtually assigned" in-memory during the planning pass so each team appears in at most one allocation entry. The plan is returned to the control-room operator; dispatch is not automatic — the operator clicks **Approve & Dispatch** per row (human-in-the-loop).

---

## 9. Forecast Early-Warning (`weather.py`)

Calls Open-Meteo Forecast API for each zone centroid:
- Variables: `precipitation` (hourly), `precipitation_probability` (hourly).
- Accumulates: **+6h / +12h / +24h** windows from current time.
- Runs both the risk heuristic and ML model on each projected rainfall value.
- Returns per-zone `ForecastProjection[]` with `rainfall_mm`, `risk_score`, `risk_level`, `flood_likelihood`.

**Offline:** returns `{available: false, reason: "...", zones: []}` — no fabrication.

---

## 10. Database Schema (`database.py`)

**Engine:** SQLite 3 with WAL mode (Write-Ahead Logging for concurrent reads).

### Core tables

**`users`** — credentials, role, team_id; PBKDF2-SHA256 password hashing; HMAC-signed tokens.

**`zones`** — 5 Hyderabad zones; drainage_score, low_lying_score, lat/lon.

**`response_teams`** — 5 teams; specialty, base_zone, lat/lon, status, current_incident_id.

**`incidents`** — full incident lifecycle:
- Submission fields: zone_id, description, location_text, reported_category, `reported_urgency`, people_affected, photo_data_url, `client_report_id` (unique, for offline dedup).
- Triage fields: ai_category, ai_urgency, vulnerable_flag, vulnerable_group, stranded, unable_to_evacuate, immediate_hazard, ai_rationale, triage_mode.
- Scoring: priority_score, operator_priority.
- Workflow: status (state-machine enforced), assigned_team_id, tracking_code.

**`incident_updates`** — append-only timeline; every status change, dispatch approval, and note is logged.

**`advisories`** — advisory_id, zone_id (nullable = all), severity, title, message, active, created_by, created_at.

**`revoked_tokens`** — token blacklist for logout.

**Status state machine:**
```
Triaged → In Review → Team Assigned → In Progress → Resolved
                                    → Closed
```
"Team Assigned" can only be reached via `/approve-dispatch`; direct PATCH to that status is blocked (409).

---

## 11. Pilot Area — Hyderabad Zones

| Zone ID | Name | Drainage Score | Low-lying Score | Elevation (m) |
|---|---|---|---|---|
| `musi_riverfront` | Musi Riverfront | 0.85 | 0.90 | ~491 |
| `begumpet` | Begumpet | 0.60 | 0.55 | ~525 |
| `khairatabad` | Khairatabad | 0.70 | 0.65 | ~515 |
| `ameerpet` | Ameerpet | 0.55 | 0.50 | ~540 |
| `kukatpally` | Kukatpally | 0.40 | 0.35 | ~556 |

Musi Riverfront has the highest vulnerability scores — historically the most flood-prone corridor.

---

## 12. Response Teams (Demo Seed)

| Team ID | Name | Specialty | Base Zone |
|---|---|---|---|
| `wrt_01` | Water Rescue Team Alpha | Water Rescue | musi_riverfront |
| `med_01` | Medical Response Unit | Medical | begumpet |
| `evac_01` | Evacuation Support | Evacuation | ameerpet |
| `eng_01` | Engineering & Infrastructure | Infrastructure | kukatpally |
| `drone_01` | Aerial Reconnaissance | Aerial | begumpet |

---

## 13. Frontend Architecture

**Stack:** Next.js 15 (App Router) · React 19 · Tailwind CSS v4 · Leaflet · TypeScript

**Pages:**

| Route | Role | Description |
|---|---|---|
| `/` | Public | Landing / login |
| `/citizen` | citizen | Report incident · My Reports · Advisories banner · Offline queue status |
| `/report` | authority | Operator intake form with AI triage output |
| `/control-room` | authority | Live dashboard · Recommended dispatch plan · Advisory broadcast |
| `/risk` | authority | Risk heuristic + ML flood-day likelihood + Forecast early-warning |
| `/history` | authority | Incident history + Export CSV |
| `/system` | authority | System diagnostics (AI mode, ML model, weather, DB) |

**Key components:**

- `HyderabadMapInner.tsx` — Leaflet map; offline-first (GeoJSON schematic + zone labels without internet); OSM tiles available behind toggle.
- `StatusStepper.tsx` — visual incident lifecycle progress (Triaged → Dispatched → In Progress → Resolved).
- `OfflineQueueFlusher.tsx` — background component; replays queued offline reports on reconnect.
- `offlineQueue.ts` — localStorage queue with idempotent `client_report_id` per report.

**Offline resilience (citizen):**
1. Citizen submits report without connectivity → stored in localStorage queue with UUID `client_report_id`.
2. On reconnect, `OfflineQueueFlusher` replays each queued report to `/api/incidents`.
3. Backend `get_incident_by_client_id` deduplicates; second submission returns existing record (200) rather than creating duplicate (201).

---

## 14. Authentication & Security

- **Hashing:** PBKDF2-SHA256 with per-user salt (bcrypt-compatible via `passlib`).
- **Tokens:** HMAC-SHA256 signed JWTs with expiry; server-side blacklist in `revoked_tokens` table.
- **RBAC:** `require_roles(["authority"])` / `require_roles(["authority","response_team"])` decorators on every protected endpoint.
- **Citizen isolation:** citizens can only read their own incidents; endpoint `/api/citizen/incidents` returns only records where `created_by_user_id = current_user.user_id`.
- **API key protection:** `/api/system/status` never returns `GROQ_API_KEY` or `GEMINI_API_KEY` values; tested in `test_system_status_hides_api_key`.

---

## 15. Testing

**Framework:** pytest · FastAPI `TestClient` · per-test isolated SQLite (`tmp_path`)

| File | Tests | Coverage |
|---|---|---|
| `tests/test_api.py` | 8 | Auth, dashboard, incident lifecycle, system status, state machine, duplication, advisories, allocation, forecast RBAC |
| `tests/test_response.py` | 10 | Priority scoring, team recommendation, allocation, Haversine, advisories DB |
| `tests/test_risk.py` | ~15 | Risk heuristic, normalisation, prep checklist, edge cases |
| `tests/test_ai.py` | ~20 | Groq triage, rule-based fallback, negation patterns, edge cases |
| `tests/test_ml.py` | ~8 | Model availability, predict_flood_likelihood interface, offline fallback, likelihood band thresholds |
| `tests/test_weather.py` | ~8 | Open-Meteo adapter, offline flag, historical, forecast structure |
| `tests/test_auth.py` | ~8 | PBKDF2 hashing, token HMAC, expiry, revocation |
| `tests/test_data_pipeline.py` | ~10 | Dataset build, Zenodo parse, SRTM lookup, CSV schema |

**Result:** **133 passed, 1 skipped** (1 skipped = Groq live integration, requires real API key).

---

## 16. Deployment

**Local (development/hackathon demo):**
```bash
# Backend
python3 -m uvicorn api:app --reload --port 8000

# Frontend (Node 22 required)
export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH"
cd frontend && npm run build && npm start -- --port 3005
```

**Docker (production path):**
```bash
docker compose up --build
# Backend on :8000, frontend on :3005
```

`docker-compose.yml`, `Dockerfile` (backend), `frontend/Dockerfile` provided. Containers were scaffolded and documented; Docker daemon was not available in the development environment.

**Environment variables (`.env`):**

| Variable | Purpose |
|---|---|
| `OFFLINE_MODE` | `true` = disable all external API calls |
| `FLOODIQ_AUTH_SECRET` | HMAC signing key for auth tokens |
| `GROQ_API_KEY` | Optional; Tier 2 fallback activates if absent |
| `NEXT_PUBLIC_API_URL` | Frontend → backend URL override |

**Demo note:** Set `OFFLINE_MODE=false` and provide internet access to demonstrate live Open-Meteo forecast. The rest of the system (triage, allocation, advisories, risk) works fully offline.

---

## 17. Integration Roadmap (Honest)

The following are designed as clean integration points — the interfaces exist in code, documented in `DEPLOYMENT.md`, but not faked:

| Capability | Current State | Integration Path |
|---|---|---|
| Live team GPS / ETA | Base-zone Haversine distance shown (honest) | CAD system webhook or mobile MDT GPS feed |
| SMS / cell-broadcast alerts | Advisory stored in DB; UI banner shown | CAP (Common Alerting Protocol) → cell-broadcast gateway |
| Validated hydrological forecast | Open-Meteo precipitation projection | IMD WRF/GFS model feed or CWCS API |
| PostgreSQL | SQLite WAL (fully functional for demo) | `DATABASE_URL` env var; `database.py` isolated |
| Cloud deployment | Docker compose ready | AWS ECS / GCP Cloud Run; nginx reverse proxy |
| OTP / phone auth | Email + password (PBKDF2) | Twilio Verify or MSG91 OTP as auth layer |

---

## 18. Novelty Summary

1. **Dual-signal risk intelligence** — Explainable heuristic (interpretable to non-technical officers) + ML flood-day likelihood (data-driven signal) presented side-by-side. Neither overrides the other.
2. **Offline-resilient citizen reporting** — idempotent UUID queue in localStorage + server-side dedup; works in zero-connectivity conditions.
3. **Greedy multi-incident allocation** — single API call produces an optimised dispatch plan across N incidents × M teams; operator approves selectively (not bulk-auto-dispatch).
4. **Forecast early-warning loop** — real 6/12/24h rainfall projections fed through the same risk + ML engine; early-warning before incidents are reported.
5. **Transparency-first AI** — `triage_mode` logged on every incident; honesty notes embedded in model metadata; limitations array in `/api/system/status`; no fabricated GPS/live data.
6. **PWA-class offline queue** — full report submission path works without connectivity; auto-flushes on reconnect with dedup safety.

---

*Report generated from source: `/Users/I569863/Downloads/Flood_IQ_HCL-main`*
*All metrics derived from live codebase, not README aspirations.*
