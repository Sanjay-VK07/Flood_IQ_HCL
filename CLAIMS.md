# FloodIQ — Verifiable Claims & Feature Matrix (`CLAIMS.md`)

Status taxonomy:
- **`VERIFIED`** — supported by automated test or direct observed evidence.
- **`BUILT — NOT VERIFIED`** — implementation exists in code/UI, but full end-to-end validation is incomplete.
- **`NOT TESTED`** — validation was not performed.
- **`PLANNED`** — feature is not implemented.

---

## 1. Phase C & D Feature Status Matrix

| Feature | Status | Real vs. Stubbed / Planned | Evidence (File & Command) |
|---|---|---|---|
| **High-Risk Silent-Zone Alert (`high_risk_no_reports`)** | `VERIFIED` (Backend) / `BUILT — NOT VERIFIED` (UI Card) | **Real:** `GET /api/dashboard` flags High/Critical zones with 0 open citizen reports; `/control-room` renders the prioritized alert card with zone, score, rainfall, drivers, and `"Recommendation (officer approval required)"` + `/preparedness` link. **Gap:** UI card was built and typechecked/built, not yet visually triggered in browser under a live High/Critical silent zone. | `api.py`, `frontend/src/app/control-room/page.tsx`, `tests/test_field_resilience.py::test_high_risk_no_reports_and_health` (`./venv/bin/pytest tests/ -q` → `155 passed`) |
| **Adaptive Follow-Up Questions & 108/101/100** | `VERIFIED` | **Real:** `GET /api/triage/follow-up` returns fixed safety-critical EN/HI/TE questions; `/citizen` renders them dynamically with `108`/`101`/`100` `tel:` links and localized EN/HI/TE offline fallback; answered questions append to report and appear in `/control-room`. | `ai_engine.py`, `api.py`, `frontend/src/app/citizen/page.tsx`, `tests/test_field_resilience.py::test_adaptive_followup_questions_multilingual`, browser E2E (`FIQ-21C60BEB`) |
| **Voice Note Storage & RBAC Playback** | `VERIFIED` | **Real:** `MediaRecorder` capture, `POST /api/incidents/voice` validation (MIME / 5 MB / 65s), UUID disk storage outside SQLite, and RBAC playback (`GET /api/incidents/{id}/voice`). | `api.py`, `frontend/src/components/VoiceAudioPlayer.tsx`, `tests/test_api.py::test_language_selection_and_voice_report_lifecycle` |
| **Voice Note Server-Side Transcription (HI/TE)** | `VERIFIED` (API Functionality, Persistence & Fallback) / `BUILT — NOT VERIFIED` (UI Rendering & Accuracy) | **Real:** `transcribe_voice_note` (`whisper-large-v3-turbo`) tested live against Groq API on 1 Hindi (`FIQ-081D8956`, `status: "ok"`, `confidence: null`, Devanagari transcript persisted) and 1 Telugu (`FIQ-2D7DB098`, `status: "ok"`, `confidence: null`, script-mixed Perso-Arabic/Telugu transcript persisted) WAV clip; corrupt audio (`FIQ-49C4A089`) returned `status: "failed"` while preserving audio (`200`); empty/unsupported audio returned `400`. **Caveats:** Single-clip functionality test only — **not** an accuracy evaluation; `VoiceAudioPlayer.tsx` transcript display was not visually verified in browser because `frontend/.env.local` points to Render rather than `localhost:8000`. | `ai_engine.py`, `database.py`, `api.py`, `frontend/src/components/VoiceAudioPlayer.tsx`, `tests/test_field_resilience.py` (`155 passed`) |
| **SOS & Public Report Rate Limiting** | `VERIFIED` | **Real:** Per-IP sliding-window limiter (`30 req / 300s` normal, separate `60 req / 300s` SOS bucket for `Critical` / `Water Rescue` / `Medical Emergency`, `429` + `Retry-After: 60`). | `api.py`, `tests/test_field_resilience.py::test_public_report_rate_limit_and_sos_exception` |
| **RBAC & Input Validation** | `VERIFIED` | **Real:** Unauthenticated (`401`), cross-role (`403`) on `/api/dashboard`, `/api/incidents`, `/api/team/incidents`, `/api/incidents/{id}/voice`, plus `400`/`422` validation on empty descriptions, unknown zones, and out-of-range coordinates. | `auth.py`, `api.py`, `tests/test_rbac.py`, `tests/test_field_resilience.py::test_rbac_control_room_team_and_input_validation` |
| **Offline Queue & Service Worker** | `BUILT — NOT VERIFIED` (SW) / `VERIFIED` (API Dedupe) | **Real:** `sw.js` caches app shell/GeoJSON; `localStorage` queue stores text + GPS with `client_report_id` deduplication. **Not built:** IndexedDB storage and split resumable media upload. | `frontend/public/sw.js`, `frontend/src/lib/offlineQueue.ts`, `tests/test_api.py` |
| **Structured SMS Parser** | `VERIFIED` (Parser & API) / `PLANNED` (Live Telecom Gateway) | **Real:** `parse_structured_sms` (`FIQ\|TYPE\|lat,lng\|PEOPLE:n\|URGENCY`) + `POST /api/incidents/sms`. **Planned:** Live Twilio/MSG91 gateway. | `sms_parser.py`, `api.py`, `tests/test_field_resilience.py::test_structured_sms_parser_valid_and_invalid`, `test_sms_endpoint_creates_incident` |
| **Dispatch Ranking & Safe Transaction** | `VERIFIED` (Straight-Line) / `PLANNED` (Live OSRM) | **Real:** Specialty match, availability, straight-line haversine distance, straight-line `eta_minutes` (`22 km/h`), and atomic SQLite `approve-dispatch`. **Not built:** Live OSRM road routing. | `response_engine.py`, `database.py`, `tests/test_field_resilience.py::test_dispatch_ranking_includes_eta_and_factors`, `tests/test_api.py::test_atomic_dispatch_rollback_when_team_busy` |

---

## 2. Model, Triage & Build Evidence

- **Backend pytest (`./venv/bin/pytest tests/ -q`):** **`195 passed, 1 warning in 45.44s`** (`NotOpenSSLWarning` on macOS Python 3.9 + LibreSSL 2.8.3).
- **Frontend checks (`npm run lint && npx tsc --noEmit && npm run build`):** Passed (`0` errors, `14/14` routes built).
- **Model Metrics (`data/model/metrics.json`, `data/model/phase_a_audit.json`):**
  - Unfiltered non-circular split (`2020–2025`, `10,696` rows, `91` positives, `41` events): Calibrated RF `PR-AUC = 0.3635 [0.1863, 0.8778]` vs. Rule Engine `0.1887 [0.0849, 0.5521]` (95% CIs overlap — does **not** beat baselines beyond noise on PR-AUC; improves Brier calibration `0.0065` vs `0.1004`).
- **100-Report Noisy Triage Dataset (`data/triage_eval_100_needs_review.csv`):**
  - **REQUIRES HUMAN REVIEW BEFORE QUOTING SCORES:** All 100 labels are marked `"needs human review"`; Groq hit `quota_exhausted` after 10/100 calls (`data/triage_eval_100_preliminary.json`).
- **Preview Deployment & Lighthouse:**
  - `lighthouse` CLI is not installed in this environment (`NOT TESTED`).
  - Branch `floodiq-verification-and-resilience` is pushed to GitHub; deploying a Vercel/Render preview of this branch will expose `/api/triage/follow-up` and the Control Room updates on the cloud URLs as well.

---

## Operational Workflow & Safety Improvements (Implemented on `main`)

| Feature | Status | Implementation & Verification | What Is Real vs Future Idea |
| :--- | :--- | :--- | :--- |
| **1. Persisted Response-Time Metrics** | **BUILT-VERIFIED** | `database.py` (`compute_response_time_metrics`), `api.py` (`GET /api/metrics/response-times`), `frontend/src/app/history/page.tsx`. Tested in `tests/test_operations_improvements.py`. | **Real:** Stage-to-stage elapsed times derived strictly from persisted `incidents.created_at` and `incident_updates.updated_at`; operational and demo/seeded cohorts are strictly separated; sample count `n` shown everywhere; averages withheld for `n < 3`. **Future:** Exportable SLA trend charts across multi-month archives. |
| **2. Report Credibility Cues** | **BUILT-VERIFIED** | `ai_engine.py` (`compute_report_credibility_cues`), `api.py` (`GET /api/incidents/{id}` for `authority`), `frontend/src/app/control-room/page.tsx`. Tested in `tests/test_operations_improvements.py`. | **Real:** Advisory duplicate, nearby/same-zone corroboration, and forecast-context signals with neutral labels; immediate life-safety escalation regardless of forecast/duplicates; low forecast never reduces priority. **Future:** Verified municipal sensor/CCTV cross-checks. |
| **3. Reported Waterlogging Hotspots** | **BUILT-VERIFIED** | `database.py` (`get_reported_waterlogging_hotspots`), `api.py` (`GET /api/hotspots`, `GET /api/dashboard`), `frontend/src/components/HyderabadMapInner.tsx`. Tested in `tests/test_operations_improvements.py`. | **Real:** Aggregates open reports with coordinates onto a 2-decimal (~1.1 km) grid, suppresses clusters `< 3` reports, omits all PII/incident IDs, and labels as unconfirmed reported hotspots. **Future:** Time-decay weighting and street-network snapping. |
| **4. Responder Safety Check-In** | **BUILT-VERIFIED** | `config.py` (`RESPONDER_CHECKIN_INTERVAL_MINUTES`), `database.py` (`team_checkins`, `checkin_alert_acknowledgements`), `api.py` (`/api/team/incidents/{id}/checkin`, `/api/checkins/alerts`, `/api/incidents/{id}/checkin-alert/acknowledge`), `team/page.tsx`, `control-room/page.tsx`. Tested in `tests/test_operations_improvements.py`. | **Real:** Manual team check-ins logged to timeline, configurable interval, overdue officer alerts, late check-ins, and officer alert acknowledgement. **Not included by design:** Continuous GPS tracking or automatic rescue dispatch. |
