"""
FloodIQ — Flood-Likelihood Model Inference Engine

Loads the Logistic Regression artifact produced by ``train_model.py`` and
exposes a *data-driven flood-likelihood index* (0–100) per zone. This is a
PARALLEL signal shown alongside — never replacing — the explainable risk
heuristic (R = 0.40P + 0.30D + 0.30L).

Design guarantees:
* Fully offline: loads a local joblib artifact; no network.
* Graceful degradation: if the model file or scikit-learn is unavailable,
  ``available`` is False and the app keeps working on the heuristic alone.
* Honest labelling: the returned value is a relative likelihood index, not a
  calibrated absolute flood frequency (see model_metadata.json).
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Optional

PROJECT_ROOT = Path(__file__).parent.resolve()
MODEL_PATH = PROJECT_ROOT / "data" / "model" / "flood_likelihood_model.joblib"
METADATA_PATH = PROJECT_ROOT / "data" / "model" / "model_metadata.json"

logger = logging.getLogger(__name__)

_model: Any = None
_metadata: Optional[dict[str, Any]] = None
_load_attempted = False
_load_error: Optional[str] = None


def _ensure_loaded() -> None:
    """Lazy-load the model artifact and metadata once (idempotent)."""
    global _model, _metadata, _load_attempted, _load_error
    if _load_attempted:
        return
    _load_attempted = True
    try:
        if not MODEL_PATH.exists():
            _load_error = "Model artifact not found. Run `python train_model.py`."
            return
        import joblib  # imported lazily so missing sklearn never breaks the app

        _model = joblib.load(MODEL_PATH)
        if METADATA_PATH.exists():
            _metadata = json.loads(METADATA_PATH.read_text(encoding="utf-8"))
    except Exception as exc:  # pragma: no cover - defensive
        _load_error = f"{type(exc).__name__}: {exc}"
        _model = None
        logger.warning("Flood-likelihood model failed to load: %s", _load_error)


def reset_model_state() -> None:
    """Reset in-memory model cache (for tests)."""
    global _model, _metadata, _load_attempted, _load_error
    _model = None
    _metadata = None
    _load_attempted = False
    _load_error = None


def is_model_available() -> bool:
    _ensure_loaded()
    return _model is not None


def _band(index: float) -> str:
    if index < 25:
        return "Low"
    elif index < 50:
        return "Moderate"
    elif index < 75:
        return "Elevated"
    else:
        return "High"


def predict_flood_likelihood(
    rainfall_24h: float,
    elevation_m: Optional[float],
) -> dict[str, Any]:
    """
    Return a data-driven flood-likelihood index for one zone.

    Args:
        rainfall_24h: 24h rainfall in mm (the operator simulated / live value).
        elevation_m: zone SRTM elevation in metres (None falls back to a Hyderabad
                     median so the model still runs).

    Returns a dict with:
        available (bool), likelihood_index (0–100) | None, band (str) | None,
        source (str), note (str).
    """
    _ensure_loaded()
    if _model is None:
        return {
            "available": False,
            "likelihood_index": None,
            "band": None,
            "source": "model_unavailable",
            "note": _load_error or "Model not loaded.",
        }

    # Elevation fallback: median of the 5 Hyderabad pilot zones (~540 m).
    elev = float(elevation_m) if elevation_m is not None else 540.0
    try:
        import numpy as np

        features = np.array([[float(rainfall_24h), elev]], dtype=float)
        proba = float(_model.predict_proba(features)[0][1])
        index = round(max(0.0, min(100.0, proba * 100.0)), 1)
        return {
            "available": True,
            "likelihood_index": index,
            "band": _band(index),
            "source": "logistic_regression_historical_archive",
            "note": "Relative likelihood index from historical archive; shown alongside the risk heuristic.",
        }
    except Exception as exc:  # pragma: no cover - defensive
        return {
            "available": False,
            "likelihood_index": None,
            "band": None,
            "source": "model_error",
            "note": f"{type(exc).__name__}: {exc}",
        }


def get_model_status() -> dict[str, Any]:
    """Operational telemetry for the System diagnostics page."""
    _ensure_loaded()
    if _model is None:
        return {
            "available": False,
            "error": _load_error,
            "model_type": None,
        }
    meta = _metadata or {}
    return {
        "available": True,
        "model_type": meta.get("model_type"),
        "task": meta.get("task"),
        "trained_at": meta.get("trained_at"),
        "feature_columns": meta.get("feature_columns"),
        "training_rows_used": meta.get("training_rows_used"),
        "class_counts": meta.get("class_counts"),
        "base_rate_positive": meta.get("base_rate_positive"),
        "metrics": meta.get("metrics"),
        "feature_importance": meta.get("feature_importance"),
        "honesty_notes": meta.get("honesty_notes"),
    }
