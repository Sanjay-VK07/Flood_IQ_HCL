# FloodIQ — Verifiable Claims & Feature Matrix (`CLAIMS.md`)

Every claim below is backed by an exact file, test, or script output in this repository. Nothing is marked `BUILT-VERIFIED` without executed evidence.

---

## 1. Phase C & Phase D Feature Verification Matrix

| Feature | Status | Real vs. Stubbed / Planned | Evidence (File & Command) |
|---|---|---|---|
| **Offline Queue & Service Worker** | `BUILT-PARTIAL` | **Real:** `sw.js` caches app shell/GeoJSON; `localStorage` queue stores text + GPS with `client_report_id` backend deduplication. **Not built:** IndexedDB storage and split resumable media upload. | `frontend/public/sw.js`, `frontend/src/lib/offlineQueue.ts`, `frontend/src/components/OfflineQueueFlusher.tsx`, `tests/test_api.py` (`./venv/bin/pytest tests/ -q` → `153 passed`) |
| **Voice Note Reporting** | `BUILT-PARTIAL` | **Real:** `MediaRecorder` capture, `POST /api/incidents/voice` validation (MIME/5MB/65s), disk storage (`data/voice_reports/`), RBAC audio playback (`GET /api/incidents/{id}/voice`). **Partial:** `transcribe_voice_note` calls Groq Whisper when `GROQ_API_KEY` is active and preserves audio on failure, but live transcription was not exercised in tests and `/control-room` UI shows the audio player without a transcript box. | `api.py`, `ai_engine.py`, `frontend/src/components/VoiceAudioPlayer.tsx`, `tests/test_api.py::test_language_selection_and_voice_report_lifecycle`, `tests/test_field_resilience.py::test_voice_transcription_fallback_keeps_audio` |
| **Structured SMS Parser** | `BUILT-VERIFIED` (Parser & API) / `PLANNED` (Live Telecom Gateway) | **Real:** Pipe-delimited parser (`FIQ\|TYPE\|lat,lng\|PEOPLE:n\|URGENCY`) + coordinate/category/count validation + `POST /api/incidents/sms`. **Planned:** Live Twilio/MSG91 SMS gateway webhook. | `sms_parser.py`, `api.py`, `tests/test_field_resilience.py::test_structured_sms_parser_valid_and_invalid`, `test_sms_endpoint_creates_incident` (`153 passed`) |
| **Dispatch Ranking** | `BUILT-PARTIAL` | **Real:** Specialty match, team availability, straight-line haversine distance, and straight-line `eta_minutes` (`routing_mode: "straight_line_fallback"` at 22 km/h). **Not built:** Live OSRM/OpenRouteService road routing and live team GPS/workload count. | `response_engine.py`, `tests/test_field_resilience.py::test_dispatch_ranking_includes_eta_and_factors`, `tests/test_api.py::test_atomic_dispatch_rollback_when_team_busy` |
| **Silence Alert (`high_risk_no_reports`)** | `BUILT-PARTIAL` | **Real:** `GET /api/dashboard` flags High/Critical zones with 0 open citizen reports and suggests officer preparedness/welfare check. **Not built:** Dedicated action card in `/control-room` UI. | `api.py`, `tests/test_field_resilience.py::test_high_risk_no_reports_and_health` |
| **Adaptive Follow-Up Questions** | `BUILT-PARTIAL` | **Real:** `GET /api/triage/follow-up` returns fixed safety-critical questions in `en`/`hi`/`te` and keeps `108`/`101`/`100` contacts visible. **Not built:** Dynamic rendering inside `/citizen` form UI and LLM rewording. | `ai_engine.py`, `api.py`, `tests/test_field_resilience.py::test_adaptive_followup_questions_multilingual` |
| **Public Report Rate Limiting** | `BUILT-VERIFIED` | **Real:** Per-IP sliding-window rate limiter (`30 req / 300s`, HTTP `429` + `Retry-After: 60`) on `POST /api/incidents`, `/api/incidents/voice`, and `/api/incidents/sms` (configurable via `FLOODIQ_STRICT_RATE_LIMIT`). | `api.py`, `tests/test_field_resilience.py::test_public_report_rate_limit` |
| **Role-Based Access & Safe Dispatch** | `BUILT-VERIFIED` | **Real:** Bearer HMAC-SHA256 auth, PBKDF2 passwords, strict role checks on `/api/dashboard`, `/api/team/incidents`, `/api/incidents/{id}/voice`, and SQLite transaction lock preventing double-dispatch. | `auth.py`, `database.py`, `tests/test_rbac.py`, `tests/test_api.py` |

---

## 2. Model & Triage Claims

| Claim | Status | Grounded Metric & Source |
|---|---|---|
| Calibrated RF beats baselines on dry-control split (`<2mm` negatives) | `BUILT-VERIFIED` (with circularity caveat) | `PR-AUC = 0.8184 [0.7694, 1.0]` vs `0.7950` (`data/model/phase_a_audit.json`) |
| Calibrated RF beats baselines on unfiltered non-circular split | `NOT VERIFIED BEYOND NOISE` | `PR-AUC = 0.3635 [0.1863, 0.8778]` vs Rule `0.1887 [0.0849, 0.5521]`; 95% CIs overlap (`data/model/phase_a_audit.json`) |
| Model improves probability calibration (Brier score) | `BUILT-VERIFIED` | `Brier = 0.0065 [0.0014, 0.0160]` vs Rule `0.1004 [0.0980, 0.1047]` (`data/model/phase_a_audit.json`) |
| 50-report EN/HI/TE triage eval (`rule_based`) | `BUILT-VERIFIED` | Category acc `0.88`, Urgency acc `0.86`, Dup precision/recall `1.00` (`data/triage_eval_results.json`) |
| 100-report noisy multilingual triage eval | `NOT FINAL (NEEDS HUMAN REVIEW)` | All 100 labels marked `"needs human review"` in `data/triage_eval_100_needs_review.csv`; Groq hit `quota_exhausted` after 10/100 calls (`data/triage_eval_100_preliminary.json`) |
