"""
FloodIQ — Flood-Likelihood Model Trainer & Evaluator (offline, reproducible)

Evaluates baselines and calibrated ML candidates on ``data/floodiq_training_dataset.csv``
using a strict chronological, event-grouped split (train < 2020-01-01, test >= 2020-01-01).

Writes:
  - data/model/flood_likelihood_model.joblib
  - data/model/metrics.json
  - data/model/model_metadata.json
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).parent.resolve()
CSV_PATH = PROJECT_ROOT / "data" / "floodiq_training_dataset.csv"
ZONES_PATH = PROJECT_ROOT / "data" / "hyderabad_zones.json"
MODEL_DIR = PROJECT_ROOT / "data" / "model"
MODEL_PATH = MODEL_DIR / "flood_likelihood_model.joblib"
METADATA_PATH = MODEL_DIR / "model_metadata.json"
METRICS_PATH = MODEL_DIR / "metrics.json"

FEATURE_COLUMNS = [
    "rainfall_1h",
    "rainfall_3h",
    "rainfall_6h",
    "rainfall_24h",
    "rainfall_72h",
    "elevation_m",
]
LABEL_COLUMN = "flood_event"
TEMPORAL_CUTOFF_DATE = "2020-01-01"


def _compute_metrics(y_true, y_prob, threshold: float = 0.5) -> dict[str, Any]:
    import numpy as np
    from sklearn.metrics import (
        average_precision_score,
        brier_score_loss,
        confusion_matrix,
        f1_score,
        precision_recall_curve,
        precision_score,
        recall_score,
        roc_auc_score,
    )

    y_pred = (y_prob >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    far = float(fp / (fp + tn)) if (fp + tn) > 0 else 0.0

    prec_curve, rec_curve, _ = precision_recall_curve(y_true, y_prob)
    valid_rec = [float(r) for p, r in zip(prec_curve, rec_curve) if p >= 0.80]
    recall_at_p80 = max(valid_rec) if valid_rec else 0.0

    return {
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 4),
        "pr_auc": round(float(average_precision_score(y_true, y_prob)), 4),
        "brier_score": round(float(brier_score_loss(y_true, y_prob)), 4),
        "precision_at_0.5": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall_at_0.5": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1_at_0.5": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "recall_at_precision_80": round(recall_at_p80, 4),
        "false_alarm_rate": round(far, 4),
        "confusion_matrix": {
            "true_positive": int(tp),
            "false_positive": int(fp),
            "true_negative": int(tn),
            "false_negative": int(fn),
        },
    }


def train(
    csv_path: Path = CSV_PATH,
    model_path: Path = MODEL_PATH,
    metadata_path: Path = METADATA_PATH,
    metrics_path: Path = METRICS_PATH,
    cutoff_date: str = TEMPORAL_CUTOFF_DATE,
) -> dict[str, Any]:
    import joblib
    import numpy as np
    import pandas as pd
    from sklearn.calibration import CalibratedClassifierCV
    from sklearn.compose import ColumnTransformer
    from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
    from sklearn.linear_model import LogisticRegression
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import FunctionTransformer, StandardScaler

    from risk_engine import calculate_risk_score, normalize_rainfall

    if not csv_path.exists():
        raise FileNotFoundError(
            f"Training CSV not found at {csv_path}. Run `python data_pipeline.py` first."
        )

    df = pd.read_csv(csv_path)
    df = df[df[LABEL_COLUMN].astype(str).isin(["0", "1"])].copy()
    df[LABEL_COLUMN] = df[LABEL_COLUMN].astype(int)
    df = df.dropna(subset=FEATURE_COLUMNS + [LABEL_COLUMN]).copy()
    df["date"] = df["timestamp"].astype(str).str.slice(0, 10)

    # Chronological event-grouped split: one flood_event_id never spans train & test.
    if "flood_event_id" in df.columns:
        ev_min_date = (
            df[df["flood_event_id"].notna()]
            .groupby("flood_event_id")["date"]
            .min()
            .to_dict()
        )
        effective_date = df.apply(
            lambda r: ev_min_date[r["flood_event_id"]]
            if pd.notna(r["flood_event_id"]) and r["flood_event_id"] in ev_min_date
            else r["date"],
            axis=1,
        )
    else:
        effective_date = df["date"]

    train_mask = effective_date < cutoff_date
    test_mask = effective_date >= cutoff_date
    df_train = df[train_mask].copy()
    df_test = df[test_mask].copy()

    train_events = set(df_train["flood_event_id"].dropna()) if "flood_event_id" in df.columns else set()
    test_events = set(df_test["flood_event_id"].dropna()) if "flood_event_id" in df.columns else set()
    event_overlap = len(train_events & test_events)

    X_train = df_train[FEATURE_COLUMNS].astype(float).values
    y_train = df_train[LABEL_COLUMN].values
    X_test = df_test[FEATURE_COLUMNS].astype(float).values
    y_test = df_test[LABEL_COLUMN].values

    # Load Hyderabad zone vulnerabilities for rule-based baseline
    zone_vuln: dict[str, tuple[float, float]] = {}
    if ZONES_PATH.exists():
        for z in json.loads(ZONES_PATH.read_text(encoding="utf-8")):
            zone_vuln[z["zone_id"]] = (
                float(z.get("drainage_vulnerability", 50.0)),
                float(z.get("low_lying_vulnerability", 50.0)),
            )

    # Baseline (a): rainfall threshold (rainfall_24h >= 50 mm)
    rain24_test = df_test["rainfall_24h"].astype(float).values
    base_rain_prob = np.clip(rain24_test / 100.0, 0.0, 1.0)
    baseline_rainfall = _compute_metrics(y_test, base_rain_prob, threshold=0.5)

    # Baseline (b): current rule-based engine (score / 100 >= 0.50 -> High/Critical)
    rule_scores = []
    for _, row in df_test.iterrows():
        d_val, l_val = zone_vuln.get(str(row["location_id"]), (50.0, 50.0))
        p_val = normalize_rainfall(float(row["rainfall_24h"]))
        rule_scores.append(calculate_risk_score(p_val, d_val, l_val)["risk_score"] / 100.0)
    base_rule_prob = np.array(rule_scores, dtype=float)
    baseline_rule = _compute_metrics(y_test, base_rule_prob, threshold=0.5)

    # Candidate 1: Logistic Regression (log1p rainfall + StandardScaler, balanced, Platt-calibrated)
    rain_idx = [0, 1, 2, 3, 4]
    elev_idx = [5]
    lr_prep = ColumnTransformer(
        transformers=[
            ("rain_log", Pipeline([
                ("log1p", FunctionTransformer(np.log1p, validate=False)),
                ("scale", StandardScaler()),
            ]), rain_idx),
            ("elev", StandardScaler(), elev_idx),
        ]
    )
    lr_base = Pipeline([
        ("prep", lr_prep),
        ("clf", LogisticRegression(max_iter=1000, class_weight="balanced", random_state=42)),
    ])

    # Candidate 2: Random Forest (balanced, Platt-calibrated)
    rf_base = RandomForestClassifier(
        n_estimators=200,
        max_depth=8,
        min_samples_leaf=5,
        class_weight="balanced",
        random_state=42,
        n_jobs=-1,
    )

    # Candidate 3: HistGradientBoosting (balanced, Platt-calibrated)
    hgb_base = HistGradientBoostingClassifier(
        max_iter=150,
        max_depth=5,
        learning_rate=0.05,
        class_weight="balanced",
        random_state=42,
    )

    candidates = {
        "logistic_regression": lr_base,
        "random_forest": rf_base,
        "hist_gradient_boosting": hgb_base,
    }

    candidate_results: dict[str, Any] = {}
    fitted_calibrated: dict[str, Any] = {}
    fitted_uncalibrated: dict[str, Any] = {}

    for name, est in candidates.items():
        est.fit(X_train, y_train)
        fitted_uncalibrated[name] = est
        uncal_prob = est.predict_proba(X_test)[:, 1]
        uncal_metrics = _compute_metrics(y_test, uncal_prob, threshold=0.5)

        cal = CalibratedClassifierCV(estimator=est, method="sigmoid", cv=3)
        cal.fit(X_train, y_train)
        fitted_calibrated[name] = cal
        cal_prob = cal.predict_proba(X_test)[:, 1]
        cal_metrics = _compute_metrics(y_test, cal_prob, threshold=0.5)

        candidate_results[name] = {
            "calibrated": cal_metrics,
            "uncalibrated_brier": uncal_metrics["brier_score"],
        }

    # Select best calibrated model by PR-AUC, then recall@precision>=0.80
    best_name = max(
        candidate_results.keys(),
        key=lambda k: (
            candidate_results[k]["calibrated"]["pr_auc"],
            candidate_results[k]["calibrated"]["recall_at_precision_80"],
        ),
    )
    best_model = fitted_calibrated[best_name]
    best_metrics = candidate_results[best_name]["calibrated"]
    best_prob = best_model.predict_proba(X_test)[:, 1]

    # Per-zone test breakdown
    per_zone: dict[str, Any] = {}
    df_test_eval = df_test.copy()
    df_test_eval["prob"] = best_prob
    df_test_eval["pred"] = (best_prob >= 0.5).astype(int)
    for loc_group in list(zone_vuln.keys()) + ["other_india_events"]:
        if loc_group == "other_india_events":
            sub = df_test_eval[~df_test_eval["location_id"].isin(zone_vuln.keys())]
        else:
            sub = df_test_eval[df_test_eval["location_id"] == loc_group]
        if len(sub) == 0:
            continue
        pos = int(sub[LABEL_COLUMN].sum())
        tp_z = int(((sub[LABEL_COLUMN] == 1) & (sub["pred"] == 1)).sum())
        fp_z = int(((sub[LABEL_COLUMN] == 0) & (sub["pred"] == 1)).sum())
        tn_z = int(((sub[LABEL_COLUMN] == 0) & (sub["pred"] == 0)).sum())
        fn_z = int(((sub[LABEL_COLUMN] == 1) & (sub["pred"] == 0)).sum())
        per_zone[loc_group] = {
            "rows": int(len(sub)),
            "positives": pos,
            "tp": tp_z,
            "fp": fp_z,
            "tn": tn_z,
            "fn": fn_z,
            "false_alarm_rate": round(fp_z / max(1, fp_z + tn_z), 4),
        }

    # Real historical heavy-rain backtest: Oct 2020 Hyderabad floods (2020-10-12 to 2020-10-16)
    oct_2020 = df_test_eval[(df_test_eval["date"] >= "2020-10-12") & (df_test_eval["date"] <= "2020-10-16")]
    backtest_oct_2020 = []
    for _, r in oct_2020.sort_values(["date", "location_id"]).head(20).iterrows():
        d_val, l_val = zone_vuln.get(str(r["location_id"]), (50.0, 50.0))
        rule_idx = calculate_risk_score(normalize_rainfall(float(r["rainfall_24h"])), d_val, l_val)["risk_score"]
        backtest_oct_2020.append({
            "date": str(r["date"]),
            "location_id": str(r["location_id"]),
            "rainfall_24h_mm": round(float(r["rainfall_24h"]), 1),
            "actual_flood_event": int(r[LABEL_COLUMN]),
            "rule_index": round(rule_idx, 1),
            "model_probability": round(float(r["prob"]), 4),
        })

    # Feature importance from LogisticRegression (transparent coefficients)
    lr_clf = fitted_uncalibrated["logistic_regression"].named_steps["clf"]
    feature_importance = [
        {
            "feature": f"log1p({col})" if col != "elevation_m" else col,
            "standardized_coefficient": round(float(coef), 4),
            "direction": "increases likelihood" if coef > 0 else "decreases likelihood",
        }
        for col, coef in zip(FEATURE_COLUMNS, lr_clf.coef_[0])
    ]

    model_path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(best_model, model_path)

    beats_rule = best_metrics["pr_auc"] > baseline_rule["pr_auc"]
    beats_threshold = best_metrics["pr_auc"] > baseline_rainfall["pr_auc"]

    metrics_payload = {
        "selected_model": best_name,
        "calibration": "sigmoid (Platt scaling, 3-fold CV)",
        "selection_criterion": "PR-AUC (Average Precision), tie-break Recall@Precision>=0.80",
        "beats_baselines": {
            "beats_rainfall_threshold_pr_auc": beats_threshold,
            "beats_rule_engine_pr_auc": beats_rule,
        },
        "dataset": {
            "path": "data/floodiq_training_dataset.csv",
            "total_labeled_rows": int(len(df)),
            "train_rows": int(len(df_train)),
            "train_positives": int(y_train.sum()),
            "test_rows": int(len(df_test)),
            "test_positives": int(y_test.sum()),
            "base_rate_test": round(float(y_test.mean()), 5),
            "split_cutoff_date": cutoff_date,
            "train_date_range": f"{df_train['date'].min()} to {df_train['date'].max()}",
            "test_date_range": f"{df_test['date'].min()} to {df_test['date'].max()}",
            "event_overlap_count": int(event_overlap),
        },
        "baselines": {
            "rainfall_threshold_50mm": baseline_rainfall,
            "rule_based_engine": baseline_rule,
        },
        "candidates": candidate_results,
        "selected_model_per_zone_test": per_zone,
        "backtest_october_2020_hyderabad": backtest_oct_2020,
    }
    metrics_path.write_text(json.dumps(metrics_payload, indent=2), encoding="utf-8")

    metadata = {
        "model_type": f"{best_name} (Platt-calibrated, class_weight=balanced)",
        "task": "Binary flood-event likelihood estimate (supporting signal alongside rule-based index)",
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "feature_columns": FEATURE_COLUMNS,
        "inference_mapping": {
            "rainfall_1h": "1h rainfall (mm)",
            "rainfall_3h": "3h rainfall (mm)",
            "rainfall_6h": "6h rainfall (mm)",
            "rainfall_24h": "24h rainfall (mm)",
            "rainfall_72h": "72h rainfall (mm)",
            "elevation_m": "Per-zone SRTM elevation (metres)",
        },
        "training_rows_used": int(len(df)),
        "class_counts": {"flood": int((df[LABEL_COLUMN] == 1).sum()), "no_flood": int((df[LABEL_COLUMN] == 0).sum())},
        "base_rate_positive": round(float(df[LABEL_COLUMN].mean()), 5),
        "excluded": "label == 'uncertain' rows are excluded from supervised training",
        "metrics": {
            **best_metrics,
            "evaluation": "chronological_holdout_event_grouped",
            "split_cutoff_date": cutoff_date,
            "train_date_range": f"{df_train['date'].min()} to {df_train['date'].max()}",
            "test_date_range": f"{df_test['date'].min()} to {df_test['date'].max()}",
            "train_rows": int(len(df_train)),
            "train_positives": int(y_train.sum()),
            "test_rows": int(len(df_test)),
            "test_positives": int(y_test.sum()),
            "event_overlap_count": int(event_overlap),
        },
        "feature_importance": feature_importance,
        "honesty_notes": [
            "Supporting likelihood estimate only — not a flood depth or inundation-time prediction.",
            "Shown alongside — not instead of — the explainable risk heuristic R = 0.40P + 0.30D + 0.30L.",
            "Negative controls (label 0) are restricted to days with < 2.0 mm rainfall while >= 2.0 mm unrecorded days are excluded as 'uncertain'.",
            "See data/model/metrics.json and MODEL_CARD.md for baseline comparisons and limitations.",
        ],
    }
    metadata_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    return metrics_payload


if __name__ == "__main__":
    res = train()
    print(json.dumps({
        "selected_model": res["selected_model"],
        "beats_baselines": res["beats_baselines"],
        "baselines": res["baselines"],
        "candidates": res["candidates"],
    }, indent=2))
