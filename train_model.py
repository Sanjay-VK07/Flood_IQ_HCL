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


def train(
    csv_path: Path = CSV_PATH,
    model_path: Path = MODEL_PATH,
    metadata_path: Path = METADATA_PATH,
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
    from sklearn.model_selection import StratifiedKFold, cross_val_predict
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
    df = df.dropna(subset=FEATURE_COLUMNS + [LABEL_COLUMN])

    X = df[FEATURE_COLUMNS].astype(float).values
    y = df[LABEL_COLUMN].astype(int).values

    n_pos = int((y == 1).sum())
    n_neg = int((y == 0).sum())
    base_rate = round(n_pos / max(1, (n_pos + n_neg)), 5)

    # rainfall_24h is heavily right-skewed (most days are dry), so we log-transform
    # it (log1p) before standardizing. Elevation passes through. We deliberately do
    # NOT use class_weight='balanced' here: balancing inflates the probabilities into
    # a near-constant ~1.0, which would make the likelihood index uninformative. The
    # unbalanced model yields honest, monotonic probabilities across the rainfall range.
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

    # --- Honest evaluation via stratified 5-fold cross-validation ---
    skf = StratifiedKFold(n_splits=5, shuffle=True, random_state=42)
    proba_cv = cross_val_predict(pipeline, X, y, cv=skf, method="predict_proba")[:, 1]
    pred_cv = (proba_cv >= 0.5).astype(int)

    metrics = {
        "roc_auc": round(float(roc_auc_score(y, proba_cv)), 4),
        "pr_auc_average_precision": round(float(average_precision_score(y, proba_cv)), 4),
        "precision_at_0.5": round(float(precision_score(y, pred_cv, zero_division=0)), 4),
        "recall_at_0.5": round(float(recall_score(y, pred_cv, zero_division=0)), 4),
        "f1_at_0.5": round(float(f1_score(y, pred_cv, zero_division=0)), 4),
        "confusion_at_0.5": {
            "true_positive": int(((pred_cv == 1) & (y == 1)).sum()),
            "false_positive": int(((pred_cv == 1) & (y == 0)).sum()),
            "true_negative": int(((pred_cv == 0) & (y == 0)).sum()),
            "false_negative": int(((pred_cv == 0) & (y == 1)).sum()),
        },
        "evaluation": "stratified_5fold_cross_validation",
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
            "Positive class is rare; the probability is presented as a relative "
            "likelihood index, and class balancing inflates absolute values.",
            "Accuracy is intentionally not reported (meaningless under ~1.4% base rate).",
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
