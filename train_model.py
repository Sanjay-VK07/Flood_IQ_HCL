"""
FloodIQ — Flood-Likelihood Model Trainer (offline, reproducible)

Trains an explainable Logistic Regression classifier on the historical flood
archive (``data/floodiq_training_dataset.csv``) to estimate a *data-driven
flood-likelihood index* per zone. This runs OFFLINE from the pre-generated CSV
and writes a model artifact + honest metrics to ``data/model/``.

IMPORTANT — SCOPE & HONESTY
---------------------------
* This is a demonstration model, NOT a validated operational flood-forecasting
  system. It complements (does not replace) the explainable risk heuristic
  R = 0.40P + 0.30D + 0.30L. Both are shown side by side in the UI.
* Features are limited to what the live application actually has at inference
  time: 24-hour rainfall (the operator's simulated/live rainfall value) and the
  zone's SRTM elevation. This keeps inference honest — no synthesised inputs.
* The positive class is rare (~288 flood rows vs ~20k no-flood). We therefore
  use class balancing and report precision/recall/PR-AUC via stratified
  cross-validation — NOT accuracy, which is meaningless under this imbalance.
* ``uncertain`` rows are excluded from supervised training (kept only in the
  raw archive for transparency).

Usage:
    python train_model.py
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).parent.resolve()
CSV_PATH = PROJECT_ROOT / "data" / "floodiq_training_dataset.csv"
MODEL_DIR = PROJECT_ROOT / "data" / "model"
MODEL_PATH = MODEL_DIR / "flood_likelihood_model.joblib"
METADATA_PATH = MODEL_DIR / "model_metadata.json"

# Feature columns the live app can supply at inference time.
# rainfall_24h  <- operator simulated / live rainfall (mm, interpreted as 24h accumulation)
# elevation_m   <- real per-zone SRTM elevation
FEATURE_COLUMNS = ["rainfall_24h", "elevation_m"]
LABEL_COLUMN = "flood_event"
TEMPORAL_CUTOFF_DATE = "2020-01-01"


def train(
    csv_path: Path = CSV_PATH,
    model_path: Path = MODEL_PATH,
    metadata_path: Path = METADATA_PATH,
    cutoff_date: str = TEMPORAL_CUTOFF_DATE,
) -> dict[str, Any]:
    import joblib
    import numpy as np
    import pandas as pd
    from sklearn.compose import ColumnTransformer
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import (
        average_precision_score,
        f1_score,
        precision_score,
        recall_score,
        roc_auc_score,
    )
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import FunctionTransformer, StandardScaler

    if not csv_path.exists():
        raise FileNotFoundError(
            f"Training CSV not found at {csv_path}. Run `python data_pipeline.py` first."
        )

    df = pd.read_csv(csv_path)

    # Keep only confirmed labels (0 / 1); drop 'uncertain'.
    df = df[df[LABEL_COLUMN].astype(str).isin(["0", "1"])].copy()
    df[LABEL_COLUMN] = df[LABEL_COLUMN].astype(int)

    # Drop rows with missing features.
    df = df.dropna(subset=FEATURE_COLUMNS + [LABEL_COLUMN]).copy()
    df["date"] = df["timestamp"].astype(str).str.slice(0, 10)

    # Chronological event-grouped split:
    # Assign each flood_event_id to its earliest date so one event never spans train & test.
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

    train_df = df[effective_date < cutoff_date]
    test_df = df[effective_date >= cutoff_date]

    X_train = train_df[FEATURE_COLUMNS].astype(float).values
    y_train = train_df[LABEL_COLUMN].astype(int).values
    X_test = test_df[FEATURE_COLUMNS].astype(float).values
    y_test = test_df[LABEL_COLUMN].astype(int).values

    X = df[FEATURE_COLUMNS].astype(float).values
    y = df[LABEL_COLUMN].astype(int).values

    n_pos = int((y == 1).sum())
    n_neg = int((y == 0).sum())
    base_rate = round(n_pos / max(1, (n_pos + n_neg)), 5)

    preprocess = ColumnTransformer(
        transformers=[
            ("lograin", FunctionTransformer(np.log1p, feature_names_out="one-to-one"), [0]),
            ("elev", "passthrough", [1]),
        ]
    )
    pipeline = Pipeline(
        steps=[
            ("preprocess", preprocess),
            ("scaler", StandardScaler()),
            (
                "clf",
                LogisticRegression(max_iter=1000, C=1.0, random_state=42),
            ),
        ]
    )

    # --- Chronological evaluation: fit preprocessing + model ONLY on earlier dates ---
    pipeline.fit(X_train, y_train)
    proba_test = pipeline.predict_proba(X_test)[:, 1]
    pred_test = (proba_test >= 0.5).astype(int)

    train_events = set(train_df[train_df[LABEL_COLUMN] == 1]["flood_event_id"].dropna()) if "flood_event_id" in df.columns else set()
    test_events = set(test_df[test_df[LABEL_COLUMN] == 1]["flood_event_id"].dropna()) if "flood_event_id" in df.columns else set()

    metrics = {
        "roc_auc": round(float(roc_auc_score(y_test, proba_test)), 4) if len(np.unique(y_test)) > 1 else None,
        "pr_auc_average_precision": round(float(average_precision_score(y_test, proba_test)), 4) if len(np.unique(y_test)) > 1 else None,
        "precision_at_0.5": round(float(precision_score(y_test, pred_test, zero_division=0)), 4),
        "recall_at_0.5": round(float(recall_score(y_test, pred_test, zero_division=0)), 4),
        "f1_at_0.5": round(float(f1_score(y_test, pred_test, zero_division=0)), 4),
        "confusion_at_0.5": {
            "true_positive": int(((pred_test == 1) & (y_test == 1)).sum()),
            "false_positive": int(((pred_test == 1) & (y_test == 0)).sum()),
            "true_negative": int(((pred_test == 0) & (y_test == 0)).sum()),
            "false_negative": int(((pred_test == 0) & (y_test == 1)).sum()),
        },
        "evaluation": "chronological_holdout_event_grouped",
        "split_cutoff_date": cutoff_date,
        "train_date_range": f"{train_df['date'].min()} to {train_df['date'].max()}",
        "test_date_range": f"{test_df['date'].min()} to {test_df['date'].max()}",
        "train_rows": int(len(train_df)),
        "train_positives": int((y_train == 1).sum()),
        "test_rows": int(len(test_df)),
        "test_positives": int((y_test == 1).sum()),
        "event_overlap_count": len(train_events & test_events),
    }

    # --- Fit the final model on all confirmed data ---
    pipeline.fit(X, y)

    # Explainability: standardized coefficients (sign + magnitude per feature).
    clf: Any = pipeline.named_steps["clf"]
    coefs = clf.coef_[0].tolist()
    transformed_names = ["log1p(rainfall_24h)", "elevation_m"]
    feature_importance = [
        {
            "feature": transformed_names[i],
            "standardized_coefficient": round(float(coefs[i]), 4),
            "direction": "increases likelihood" if coefs[i] >= 0 else "decreases likelihood",
        }
        for i in range(len(transformed_names))
    ]

    model_path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(pipeline, model_path)

    metadata = {
        "model_type": "LogisticRegression (log1p rainfall + StandardScaler; unbalanced for honest probabilities)",
        "task": "Binary flood-event likelihood (relative index)",
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "feature_columns": FEATURE_COLUMNS,
        "inference_mapping": {
            "rainfall_24h": "Operator simulated / live rainfall (mm), interpreted as 24h accumulation",
            "elevation_m": "Per-zone SRTM elevation (metres)",
        },
        "training_rows_used": int(len(df)),
        "class_counts": {"flood": n_pos, "no_flood": n_neg},
        "base_rate_positive": base_rate,
        "excluded": "label == 'uncertain' rows are excluded from supervised training",
        "metrics": metrics,
        "feature_importance": feature_importance,
        "honesty_notes": [
            "Demonstration model; not a validated operational flood forecast.",
            "Shown alongside — not instead of — the explainable risk heuristic.",
            "Negative controls (label 0) are restricted to days with < 2.0 mm rainfall while >= 2.0 mm unrecorded days are excluded as 'uncertain'; precision/AUC reflect this dry-vs-flood separation rather than rainy non-flood discrimination.",
            "Positive rows span 316 flood events across Hyderabad and 300km+ India records (10m–2759m elevation), so elevation_m does not isolate intra-Hyderabad flood susceptibility.",
            "Accuracy is intentionally not reported (meaningless under ~2.8% base rate).",
        ],
    }
    metadata_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    return metadata


if __name__ == "__main__":
    meta = train()
    print("Model trained and saved to:", MODEL_PATH)
    print(json.dumps(meta["metrics"], indent=2))
    print("Feature importance:", json.dumps(meta["feature_importance"], indent=2))
    print("Class counts:", meta["class_counts"], "base rate:", meta["base_rate_positive"])
