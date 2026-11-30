# FloodIQ — Machine Learning Model Card (`MODEL_CARD.md`)

**Production Multi-Model Evaluation & Explainable Flood-Risk Architecture**

---

## 1. Executive Summary & Objective

FloodIQ upgrades its predictive disaster-intelligence layer by benchmarking and operationalizing three machine-learning candidates:
1. **Model 1: Logistic Regression** — Baseline model with StandardScaler normalization and log1p feature transformation.
2. **Model 2: Random Forest** — Tuned ensemble classifier (`n_estimators=200`, `max_depth=8`, `min_samples_leaf=4`, `class_weight='balanced'`).
3. **Model 3: XGBoost** — High-sensitivity gradient boosted trees with explicit class-imbalance weighting (`scale_pos_weight=26.79`, `max_depth=4`, `learning_rate=0.05`, `reg_alpha=0.1`, `reg_lambda=1.0`).
4. **Ensemble Candidate: Calibrated Soft-Voting Ensemble (Random Forest + XGBoost)** — Soft-probability consensus combining RF's zero false alarm rate with XGBoost's high flood sensitivity.

Predictions are output as **calibrated probabilities (0.0–1.0)**, **discrete risk categories** (`Low`, `Moderate`, `High`, `Critical`), **forecast horizons** (`Nowcast`, `3h`, `6h`, `24h`), and **real-time TreeSHAP feature attributions**.

---

## 2. Chronological Holdout Benchmark & Split Methodology

To strictly prevent temporal data leakage and optimistic bias, data splits are chronological and event-isolated:
- **Total Labeled Records:** `20,557` (Zenodo Global Flood Inventory `zenodo_19288171` + Open-Meteo Hyderabad Historical Archive 1985–2025).
- **Training Set (< 2018-01-01):** `10,918` records (`463` positive flood events).
- **Validation Set (2018-01-01 to 2019-12-31):** `2,562` records (`22` positive flood events) — used strictly for probability calibration and threshold verification.
- **Chronological Holdout Test Set (>= 2020-01-01):** `7,077` records (`91` positive flood events, `6,986` non-flood controls). Zero event overlap with train set.

---

## 3. Holdout Test Set Model Comparison (>= 2020)

| Model Candidate | Recall (@0.5) | Precision (@0.5) | F1 Score | ROC-AUC | PR-AUC | Brier Score | Confusion Matrix (TP / FP / TN / FN) |
|---|---|---|---|---|---|---|---|
| **Logistic Regression (Baseline)** | 62.64% | 100.0% | 0.7703 | 0.9842 | 0.8295 | 0.0042 | TP: 57 · FP: 0 · TN: 6,986 · FN: 34 |
| **Random Forest (Tuned)** | 64.84% | 100.0% | 0.7867 | 0.9782 | 0.8078 | 0.0050 | TP: 59 · FP: 0 · TN: 6,986 · FN: 32 |
| **XGBoost (High Sensitivity)** | **74.73%** | 88.31% | 0.8095 | 0.9778 | 0.8043 | 0.0072 | TP: 68 · FP: 9 · TN: 6,977 · FN: 23 |
| **Soft-Voting Ensemble (RF + XGB)** | 70.33% | **100.0%** | **0.8258** | 0.9783 | 0.8081 | 0.0057 | TP: 64 · FP: 0 · TN: 6,986 · FN: 27 |
| *Baseline: Rain >= 50mm Threshold* | 21.98% | 100.0% | 0.3604 | 0.8895 | 0.7950 | 0.0083 | TP: 20 · FP: 0 · TN: 6,986 · FN: 71 |
| *Baseline: Heuristic Rule Engine* | 14.29% | 100.0% | 0.2500 | 0.8895 | 0.7950 | 0.0943 | TP: 13 · FP: 0 · TN: 6,986 · FN: 78 |

### Key Model Selection Findings:
1. **XGBoost achieves the highest flood recall (74.73% vs 62.64% baseline)**, successfully capturing 68 of 91 real flood days (minimizing catastrophic false negatives in disaster warning).
2. **Random Forest achieves 100% precision (0 false alarms)** on the holdout test set with 64.84% recall.
3. **The Soft-Voting Ensemble (Random Forest + XGBoost)** achieves the optimal operational trade-off: **100% precision, 70.33% recall, and the highest overall F1 score (0.8258)**. It is selected as the primary default inference model.
4. All machine learning candidates heavily outperform naive 50mm rainfall thresholding (21.98% recall) and simple heuristic scoring (14.29% recall).

---

## 4. Explainable AI: SHAP Feature Importance

To ensure transparent decision-making for municipal disaster managers, predictions are interpreted via **TreeSHAP** (`shap.TreeExplainer`):

| Rank | Feature | Mean Absolute SHAP Value | Domain Interpretation |
|---|---|---|---|
| **1** | `soil_moisture` | **3.3159** | Volumetric surface soil moisture (determines whether ground absorbs or sheds rainfall). |
| **2** | `rainfall_24h` | **0.8946** | 24-hour accumulated rainfall (primary volume driver of regional inundation). |
| **3** | `rainfall_72h` | **0.6225** | 72-hour antecedent rainfall (catchment pre-saturation and water-table elevation). |
| **4** | `rainfall_6h` | **0.0842** | Short-duration intense rainfall bursts (urban drainage overwhelm). |
| **5** | `elevation_m` | **0.0676** | SRTM 90m terrain elevation (low-lying terrain drives gravity pooling). |
| **6** | `rainfall_1h` | **0.0567** | 1-hour peak downpour rate. |
| **7** | `rainfall_3h` | **0.0295** | 3-hour precipitation burst intensity. |

> **Important Disclosure:** SHAP values represent statistical attribution within the model, not hydraulic proof of causation.

---

## 5. Missing Environmental Data & Realistic Integration Plan

| Environmental Feature | Current Dataset Status | Current System Handling | Realistic Integration Plan |
|---|---|---|---|
| **River Water Level & River-Level Changes** | Unavailable in historical CSV | Low-lying score and terrain elevation proxy pooling; no synthetic river observations generated. | Integrate Central Water Commission (CWC) and India-WRIS automated streamflow gauges (e.g. Musi River gauging station at Hyderabad) via state hydrology telemetry API. |
| **Continuous Terrain Slope Gradient** | Unavailable in current CSV | SRTM 90m elevation and zone low-lying vulnerability scores proxy natural drainage. | Compute high-resolution slope gradient rasters from Copernicus DEM 30m / FABDEM for Hyderabad municipal boundaries. |

---

## 6. Risk Categorization Mapping

Calibrated flood probabilities map monotonically to four discrete operational categories:
- `Low`: Probability < 0.25 (Baseline monitoring)
- `Moderate`: Probability 0.25 – 0.499 (Drainage alert, routine inspections)
- `High`: Probability 0.50 – 0.749 (Pre-positioning response assets, community advisories)
- `Critical`: Probability &ge; 0.75 (Urgent emergency posture, command center activation)

---

## 7. Human-in-the-Loop Safeguard Guarantee

**Strict Operational Mandate:**
AI predictions serve purely as a probabilistic early-warning advisory signal alongside FloodIQ's explainable heuristic risk score. **Under no circumstances does an ML prediction automatically dispatch emergency response teams.** Human authority operator approval remains strictly mandatory in the software workflow.
