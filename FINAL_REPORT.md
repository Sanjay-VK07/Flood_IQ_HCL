# FloodIQ — Final Engineering & Verification Report (`FINAL_REPORT.md`)

**Branch:** `floodiq-verification-and-resilience`  
**Date:** 2026-11-30

---

## 1. Exact Verification Results
- **Backend test suite (`./venv/bin/pytest tests/ -q`):** **`153 passed, 1 warning in 23.59s`** (`NotOpenSSLWarning` on macOS Python 3.9 + LibreSSL 2.8.3).
- **Frontend lint (`npm run lint`):** Passed (`0` errors, `0` warnings).
- **Frontend typecheck (`npx tsc --noEmit`):** Passed (`0` errors).
- **Frontend build (`npm run build`):** Passed (`14/14` routes built).

---

## 2. Built vs. Planned / Partial Summary (see `CLAIMS.md`)
- **BUILT-VERIFIED:**
  - Structured SMS parser + `POST /api/incidents/sms` (`sms_parser.py`, `tests/test_field_resilience.py`)
  - Public report per-IP rate limiting (`api.py`, `tests/test_field_resilience.py`)
  - RBAC on `/control-room`, `/team`, `/api/incidents/{id}/voice`, and atomic dispatch (`auth.py`, `database.py`, `tests/test_rbac.py`, `tests/test_api.py`)
  - Light & Dark WCAG AA contrast tokens + `@custom-variant dark` + 360px header fix (`globals.css`, `docs/ui-checks/`)
  - Phase A non-circular model audit & 95% bootstrap CIs (`scripts/audit_model_phase_a.py`, `data/model/phase_a_audit.json`, `MODEL_CARD.md`, `MODEL_LIMITS.md`)
- **BUILT-PARTIAL:**
  - Offline queue (`sw.js` + `localStorage` queue with `client_report_id` dedupe; IndexedDB & split resumable media upload not yet built)
  - Voice note (`MediaRecorder` + disk storage + RBAC playback verified; server-side Whisper transcription falls back safely when offline/unconfigured, and transcript UI box not yet rendered)
  - Dispatch ranking (specialty, availability, straight-line distance & ETA verified; live OSRM road routing not yet connected)
  - Silence alert `high_risk_no_reports` & adaptive follow-up questions `/api/triage/follow-up` (backend endpoints verified; dedicated UI panels not yet wired)
- **PLANNED:**
  - Live SMS telecom gateway (Twilio/MSG91)
  - Human review & confirmation of `data/triage_eval_100_needs_review.csv` labels

---

## 3. What Is Not Validated
1. **Preview Deployment & Lighthouse Audit (Phase E):** Not executed on the new branch `floodiq-verification-and-resilience` in this session (branch is ready to push for PR + Vercel/Render preview).
2. **100-Report Noisy Triage Dataset (`data/triage_eval_100_needs_review.csv`):** All 100 labels are marked `"needs human review"`; Groq hit `quota_exhausted` after 10/100 calls (`data/triage_eval_100_preliminary.json`).
3. **Rainy Non-Flood Discrimination:** Historical dataset lacks dense municipal waterlogging logs on `>= 2.0 mm` non-event days (`MODEL_LIMITS.md`).
