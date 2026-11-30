# FloodIQ — Jury Q&A (`JURY_QA.md`)

All answers below cite only verified files and saved script outputs.

**Q1: Does your ML model predict flood depth or exact inundation time?**  
No. FloodIQ estimates rainfall-based urban flood risk/likelihood only (`R = 0.40P + 0.30D + 0.30L` plus a supporting calibrated Random Forest index). It never predicts flood depth or inundation timing (`MODEL_CARD.md`, `MODEL_LIMITS.md`).

**Q2: Did your ML model statistically beat the baselines?**  
When we removed the circular `< 2.0 mm` negative-control filter (`scripts/audit_model_phase_a.py`, `data/model/phase_a_audit.json`), the calibrated Random Forest achieved `PR-AUC = 0.3635` (95% CI `[0.1863, 0.8778]`) vs. `0.1887` (`[0.0849, 0.5521]`) for the rule engine. Because the 95% event-block bootstrap CIs overlap, it does **not** beat the baselines beyond statistical noise on PR-AUC/ROC-AUC; it **does** improve probability calibration (`Brier = 0.0065` vs `0.1004`).

**Q3: What happens if Open-Meteo returns HTTP 429 or goes offline?**  
`weather.py` batches all 5 zones into one request with a 10-minute cache and `Retry-After` cooldown. On 429 or outage, it serves the last good cached forecast clearly labeled `cached: true` (`"Live weather temporarily unavailable — showing last available assessment"`). If no cached data exists, it shows `"Live weather temporarily unavailable"` without fabricating scores, while emergency reporting, tracking, and `108/101/100` contacts stay active.

**Q4: Can an AI or citizen report automatically dispatch a rescue team?**  
No. AI triage (`ai_engine.py`) and dispatch ranking (`response_engine.py`) only provide suggestions (`"Automated triage suggestion — officer review required"`). Only an authenticated `authority` officer can approve dispatch via `POST /api/incidents/{id}/approve-dispatch`, enforced atomically in SQLite.

**Q5: How do you handle multilingual and voice reports without leaking PII?**  
Citizens can report in English, Hindi, or Telugu with optional map pin and optional voice audio (`<= 60s`, `<= 5 MB`). Coordinates and voice audio are restricted to `authority`, the assigned `response_team`, and the creator — never exposed on `/api/public/track/{id}`.
