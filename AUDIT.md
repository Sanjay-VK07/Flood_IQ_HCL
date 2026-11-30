# FloodIQ — Repository Audit (`AUDIT.md`)

**Date:** 2026-11-30  
**Scope:** Full-stack audit of FloodIQ (Hyderabad urban flood intelligence & emergency response platform).

---

## 1. Tech Stack

- **Backend:** Python (`3.9` local venv / `3.11` Docker & Render), **FastAPI**, **Uvicorn**, **Pydantic**, **SQLite** (WAL mode, `database.py`), **scikit-learn / joblib** (`ml_engine.py`, `train_model.py`), **requests** (Open-Meteo HTTP client, `weather.py`), **Groq API** optional structured outputs (`ai_engine.py`).
- **Frontend:** **Next.js 15.5.29** (App Router), **React 19**, **TypeScript**, **Tailwind CSS**, **Leaflet / react-leaflet** (offline GeoJSON + optional OpenStreetMap tiles), **lucide-react**.
- **Deployment:** **Vercel** (frontend `frontend/`), **Render** (`render.yaml` Blueprint for `floodiq-api` and `floodiq-web`), **Docker Compose** (`Dockerfile`, `frontend/Dockerfile`, `docker-compose.yml`).

---

## 2. Folder Map

```text
FloodIQ/
├── api.py                      # FastAPI REST API (auth, forecast, risk, incidents, voice, dispatch)
├── auth.py                     # PBKDF2 password verification, HMAC-SHA256 bearer tokens, RBAC
├── config.py                   # Env config, risk weights/thresholds, categories, status transitions
├── database.py                 # SQLite schema, migrations, seed data, transactional dispatch
├── weather.py                  # Open-Meteo current/forecast/historical client + cache + 429 cooldown
├── risk_engine.py              # Explainable heuristic risk index + preparedness playbooks
├── ml_engine.py                # Logistic-regression flood-likelihood inference (supporting signal)
├── train_model.py              # Chronological event-grouped ML training script
├── ai_engine.py                # Groq structured-output triage + deterministic rule-based fallback
├── response_engine.py          # Priority scoring, team recommendation, allocation plan
├── geo_context.py              # Local GeoJSON & RainViewer radar helpers
├── data_pipeline.py            # Open-Meteo archive + SRTM + Zenodo flood dataset builder
├── data/
│   ├── hyderabad_zones.json    # 5 Hyderabad assessment zones
│   ├── prep_playbooks.json     # Preparedness actions per risk level
│   ├── seed_data.json          # Demo response teams & seeded incidents
│   ├── floodiq_training_dataset.csv
│   ├── model/                  # flood_likelihood_model.joblib + model_metadata.json
│   └── voice_reports/          # Runtime uploaded audio files (gitignored)
├── tests/                      # 9 pytest modules (146 tests)
├── render.yaml                 # Render Blueprint (floodiq-api + floodiq-web)
└── frontend/
    ├── src/app/                # App Router pages: /, /login, /citizen, /control-room,
    │                           # /risk, /preparedness, /report, /history, /team, /system
    ├── src/components/         # AppShell, Badge, HyderabadMap*, IncidentLocationMap*,
    │                           # OfflineQueueFlusher, StatusStepper, ThemeToggle, VoiceAudioPlayer
    ├── src/context/            # AuthContext, SimulationContext, ThemeContext
    ├── src/hooks/              # useAutoPoll
    └── src/lib/                # api.ts, types.ts, citizenI18n.ts, offlineQueue.ts
```

---

## 3. How Zone Risk Is Computed Today

1. **Rainfall Input (`weather.py`):**
   - Normal mode calls `get_forecast_for_zones(zones)` using Open-Meteo (`https://api.open-meteo.com/v1/forecast`, `hourly=precipitation`, `forecast_days=4`, `timezone=Asia/Kolkata`).
   - Uses 24h accumulated forecast rainfall (`rainfall_24h`, mm) per zone, plus 6h/12h/48h/72h horizons for `/api/forecast`.
2. **Explainable Heuristic (`risk_engine.py`):**
   - Rainfall normalization: `P = min((rainfall_mm / 150.0) * 100.0, 100.0)`
   - Weighted index: `R = 0.40 * P + 0.30 * D + 0.30 * L` (where `D` = drainage vulnerability, `L` = low-lying vulnerability from `hyderabad_zones.json`).
   - Risk categories: `Low` (`< 30`), `Moderate` (`30–49.99`), `High` (`50–74.99`), `Critical` (`75–100`).
   - Note: Outputs are rainfall-based risk estimates, not flood depth or inundation time.
3. **Parallel ML Signal (`ml_engine.py`):**
   - Logistic regression (`log1p(rainfall_24h)` + `elevation_m`) trained on `data/floodiq_training_dataset.csv` provides a supporting `flood_likelihood` signal alongside the heuristic (never replacing it).

---

## 4. API Routes (`api.py`)

| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| `GET` | `/health` | Public | Health check |
| `POST` | `/api/auth/login` | Public | Authenticate & issue bearer token |
| `POST` | `/api/auth/logout` | Authenticated | Revoke bearer token |
| `GET` | `/api/auth/me` | Authenticated | Current user profile |
| `GET` | `/api/dashboard` | `authority` | Combined overview (zones, weather, incidents, teams) |
| `GET` | `/api/zones` | Public | Configured Hyderabad zones |
| `GET` | `/api/risk` | Public | Default risk evaluation |
| `POST` | `/api/risk/simulate` | Public | Live forecast risk (or optional demo what-if) |
| `GET` | `/api/forecast` | `authority` | Multi-horizon (6/12/24/48/72h) forecast intelligence |
| `GET` | `/api/preparedness/checklists` | `authority` | Zone preparedness checklists |
| `PATCH` | `/api/preparedness/actions/{action_id}` | `authority` | Toggle checklist action completion |
| `GET` | `/api/incidents` | `authority` | List incidents (with filters) |
| `GET` | `/api/incidents/export` | `authority` | Export incidents CSV |
| `GET` | `/api/citizen/incidents` | `citizen`, `authority` | List reporter's incidents |
| `GET` | `/api/team/incidents` | `response_team` | List incidents assigned to caller's team |
| `GET` | `/api/public/track/{incident_id}` | Public (tracking code) | Guest status & timeline (no coords/voice) |
| `POST` | `/api/incidents` | Optional auth | Submit written incident report |
| `POST` | `/api/incidents/voice` | Optional auth | Submit voice-message report (`multipart/form-data`) |
| `GET` | `/api/incidents/{incident_id}/voice` | `authority`, assigned team, creator | Stream incident voice audio |
| `GET` | `/api/incidents/{incident_id}` | `authority`, assigned team, creator | Incident detail + breakdown |
| `POST` | `/api/incidents/{incident_id}/triage` | `authority` | Re-run triage |
| `GET` | `/api/teams` | `authority` | List response teams |
| `GET` | `/api/allocation` | `authority` | Priority-ranked allocation plan |
| `GET` | `/api/incidents/{incident_id}/recommendations` | `authority` | Ranked team recommendations |
| `POST` | `/api/incidents/{incident_id}/approve-dispatch` | `authority` | Atomic transactional team dispatch |
| `PATCH` | `/api/incidents/{incident_id}/status` | `authority`, assigned team | Advance incident status |
| `GET` | `/api/incidents/{incident_id}/timeline` | `authority`, assigned team, creator | Status timeline |
| `POST` | `/api/demo/reset` | `authority` | Reset demo database |
| `GET` | `/api/advisories` | Public | Active public advisories |
| `POST` | `/api/advisories` | `authority` | Publish advisory |
| `POST` | `/api/advisories/{advisory_id}/deactivate` | `authority` | Deactivate advisory |
| `GET` | `/api/system/status` | `authority` | AI, weather, dataset, model status |
| `GET` | `/api/geo/radar` | Public | RainViewer radar tile config |
| `GET` | `/api/geo/osm/{zone_id}` | Public | Local OSM context |
| `GET` | `/api/dataset/status` | `authority` | Training dataset metadata |
| `POST` | `/api/dataset/refresh` | `authority` | Rebuild dataset |
| `GET` | `/api/dataset/download` | `authority` | Download dataset CSV |
| `GET` | `/api/weather/historical/{zone_id}` | `authority` | Open-Meteo archive historical rainfall |

---

## 5. Environment Variables

- **Backend (`.env.example`):** `GROQ_API_KEY` (server-only), `GROQ_MODEL`, `GROQ_COOLDOWN_SECONDS`, `GROQ_MAX_RETRIES`, `DATABASE_PATH`, `VOICE_STORAGE_DIR`, `WEATHER_API_TIMEOUT`, `WEATHER_API_KEY` (server-only), `OFFLINE_MODE`, `FLOODIQ_AUTH_SECRET`, `FLOODIQ_TOKEN_TTL_SECONDS`, `CORS_ORIGINS`.
- **Frontend (`frontend/.env.example`):** `NEXT_PUBLIC_API_URL` (client-safe API base URL).

---

## 6. Data Flow

1. **Forecast → Risk → Preparedness:** Open-Meteo hourly forecast → `weather.get_forecast_for_zones` → `risk_engine.evaluate_zones` + `ml_engine.predict_flood_likelihood` → `database.sync_zone_preparedness` (creates persistent checklists when risk escalates).
2. **Citizen → Triage → Officer → Responder:** `/citizen` (EN/HI/TE, optional map pin, optional voice audio) → `POST /api/incidents` or `/api/incidents/voice` → `ai_engine.triage_incident` (Groq or deterministic fallback) → `response_engine.calculate_priority` → Officer reviews/dispatches in `/control-room` (`approve-dispatch` atomic transaction) → Assigned unit executes & views map/audio in `/team`.

---

## 7. Phase 1 Build, Lint, Typecheck & Test Results

- **Backend tests (`./venv/bin/pytest tests/ -q`):** **146 passed, 1 warning** (`34.24s`).
  - *Warning:* `NotOpenSSLWarning` from `urllib3 v2` with macOS Python 3.9 `LibreSSL 2.8.3` (environment-specific, non-fatal).
- **Frontend lint (`npm run lint`):** Passed (`0` errors, `0` warnings).
- **Frontend typecheck (`npx tsc --noEmit`):** Passed (`0` errors).
- **Frontend production build (`npm run build`):** Passed (`14/14` static pages built).

### Gaps / Items Identified for Next Phases
1. **Frontend Error Boundaries & Auth Handling (Phase 2):** No React `error.tsx` / `ErrorBoundary` currently exists for Next.js App Router segments.
2. **Light/Dark UI Contrast Audit & Screenshots (Phase 3):** Systematic WCAG AA contrast check across `/citizen`, `/login`, `/control-room`, and `/team` in both light and dark modes with screenshots in `/docs/ui-checks`.
3. **Model Calibration, Multi-Candidate Comparison & `MODEL_CARD.md` (Phase 4):** Current `train_model.py` trains only `LogisticRegression` on `rainfall_24h` + `elevation_m` without calibrated probabilities (Platt/isotonic), Brier score, multi-model comparison (RF / GradientBoosting), or `MODEL_CARD.md`.
4. **Multilingual AI Triage Evaluation & Duplicate Flagging (Phase 5):** `ai_engine.py` does not yet flag likely duplicate reports or have a 50-report multilingual (EN/HI/TE) evaluation suite saved in the repo.
