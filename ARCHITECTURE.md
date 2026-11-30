# FloodIQ — System Architecture (`ARCHITECTURE.md`)

## 1. Real Implemented Components
- **Frontend (`frontend/`, Next.js 15 App Router):**
  - Pages: `/` (Overview), `/citizen` (EN/HI/TE reporting, map pin, voice capture, guest tracking), `/login`, `/control-room` (authority triage, dispatch, advisories), `/risk` (6/12/24/48/72h forecast), `/preparedness` (officer checklists), `/team` (assigned queue, destination map, audio playback), `/history`, `/report`, `/system`.
  - Offline resilience: `frontend/public/sw.js` caches app shell/GeoJSON; `frontend/src/lib/offlineQueue.ts` queues written reports in `localStorage` with `client_report_id` deduplication.
- **Backend (`api.py`, FastAPI + Uvicorn):**
  - Auth & RBAC (`auth.py`): PBKDF2-SHA256 password hashing, HMAC-SHA256 bearer tokens, `citizen` / `authority` / `response_team` role guards.
  - Database (`database.py`): SQLite (WAL mode) storing `zones`, `incidents`, `response_teams`, `users`, `incident_updates`, `advisories`, `preparedness_checklists`, and `preparedness_actions`.
  - Weather (`weather.py`): Batched Open-Meteo Forecast API client (`threading.Lock` single-flight, 10-minute fresh cache, `Retry-After` 60s cooldown on HTTP 429, bounded transient retries, stale-cache fallback labeled `cached: true`).
  - Risk & ML (`risk_engine.py`, `ml_engine.py`, `train_model.py`): Explainable heuristic `R = 0.40P + 0.30D + 0.30L` + parallel Platt-calibrated Random Forest likelihood estimate (`data/model/flood_likelihood_model.joblib`).
  - Triage & SMS (`ai_engine.py`, `sms_parser.py`): Optional Groq structured-output triage + EN/HI/TE deterministic fallback, duplicate detection (`detect_likely_duplicate`), optional Whisper transcription, fixed EN/HI/TE follow-up questions, and structured SMS parser (`POST /api/incidents/sms`).
  - Dispatch (`response_engine.py`, `database.py`): Priority scoring, straight-line ETA + specialty/availability ranking, and atomic transactional `approve-dispatch` preventing double-assignment.

## 2. PII, Retention & Security Notes
- Public tracking (`GET /api/public/track/{incident_id}`) omits precise `latitude`/`longitude`, `voice_audio_path`, and `created_by_user_id`.
- Voice audio files are stored outside SQLite in `VOICE_STORAGE_DIR` (`data/voice_reports/`) with UUID filenames, 5 MB / 65s limits, and `Cache-Control: no-store` on playback.
- Server-only secrets (`GROQ_API_KEY`, `FLOODIQ_AUTH_SECRET`, `WEATHER_API_KEY`) are read from environment variables and never exposed to client bundles.
