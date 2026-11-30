# FloodIQ — Flood-Likelihood Model Card (`MODEL_CARD.md`)

All metrics below are from `data/model/metrics.json` and `data/model/phase_a_audit.json`.

## 1. Label Provenance & Circularity Audit
- **Positive Labels (`flood_event = 1`):** Derived from the **Zenodo Global Flood Inventory (`zenodo_19288171`)**, containing `28` unique regional flood events within 300 km of Hyderabad (`1986–2025`), expanded across event windows (`576` positive rows). Positive labels are independent of Open-Meteo rainfall.
- **Negative Labels (`flood_event = 0`):** In the raw training CSV (`data/floodiq_training_dataset.csv`), negative controls (`19,981` rows) were restricted to `rainfall_24h < 2.0 mm`, while `8,674` unrecorded days with `rainfall_24h >= 2.0 mm` were marked `uncertain` and dropped.
- **Circularity Check:** Filtering negatives to `< 2.0 mm` introduces rainfall-threshold circularity. `scripts/audit_model_phase_a.py` therefore evaluates **both** the dry-control split and an **unfiltered non-circular split** (treating all unrecorded days as `0`).

## 2. Chronological Event-Grouped Split (Validation-Only Threshold)
- **Train (`< 2016-01-01`):** `11,196` rows, `321` positives (non-circular)
- **Validation (`2016-01-01 to 2019-12-31`, threshold selection only):** `7,339` rows, `164` positives → selected threshold `0.2`
- **Test (`2020-01-01 to 2025-10-31`):** `10,696` rows, `91` positives, `41` unique events, `46` locations (`0` event overlap).

## 3. Non-Circular Test Results with 95% Event-Block Bootstrap CIs (`n=500`)

| Model / Baseline | PR-AUC [95% CI] | ROC-AUC [95% CI] | Precision [95% CI] | Recall [95% CI] | Brier [95% CI] |
|---|---|---|---|---|---|
| **Calibrated RF (`th=0.2`)** | `0.3635` [`0.1863, 0.8778`] | `0.7520` [`0.6482, 0.9977`] | `0.5410` [`0.3668, 0.7865`] | `0.3626` [`0.1649, 0.8990`] | `0.0065` [`0.0014, 0.0160`] |
| Baseline: Rain >= 50mm | `0.1603` [`0.0690, 0.5240`] | `0.7649` [`0.6792, 0.9787`] | `0.2439` [`0.1451, 0.3942`] | `0.2198` [`0.0841, 0.6279`] | `0.0158` [`0.0100, 0.0258`] |
| Baseline: Rule Engine | `0.1887` [`0.0849, 0.5521`] | `0.7649` [`0.6769, 0.9813`] | `0.3421` [`0.1586, 0.6667`] | `0.1429` [`0.0470, 0.4271`] | `0.1004` [`0.0980, 0.1047`] |

- **Does RF beat baselines beyond noise?** **No** on PR-AUC or ROC-AUC (95% CIs overlap). **Yes** on probability calibration (Brier `0.0065` vs `0.0158` / `0.1004`).

## 4. Named Historical Event Backtests (`phase_a_audit.json`)
- **Oct 2020 Hyderabad (`2020-10-12` to `2020-10-18`, max 24h rain `87.4 mm`):** `TP=0, FN=15, FP=10` — model flagged the `2020-10-13/14` rain peak (`72h` lead time before Zenodo's `2020-10-16` start label), counting as `FP` during peak rain and `FN` on `Oct 16–18`.
- **Sep 2021 Monsoon (`2021-09-12` to `2021-09-18`, max `123.4 mm`):** `TP=3, FN=0, FP=0`.
- **Jun 2022 Monsoon (`2022-06-14` to `2022-06-18`, max `310.0 mm`):** `TP=1, FN=0, FP=0`.

See [MODEL_LIMITS.md](file:///Users/vksanjay28/.gemini/antigravity/scratch/FloodIQ/MODEL_LIMITS.md) for detailed failure cases and scope limits.
