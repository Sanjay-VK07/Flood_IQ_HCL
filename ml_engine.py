"""
FloodIQ — Flood Prediction & ML Inference Engine

Loads trained, calibrated models (XGBoost, Random Forest, Logistic Regression, Ensemble)
and provides:
  - Multi-model zone-level flood probability estimation (0.0 to 1.0)
  - Risk categorization: Low (0-24.9%), Moderate (25-49.9%), High (50-74.9%), Critical (75-100%)
  - Clearly defined forecast horizons (Nowcast, 3-hour, 6-hour, 24-hour)
  - Real-time SHAP explainability and human-understandable contributing factors
  - Robust validation and domain-informed fallbacks for missing/invalid environmental features
  - Backward compatibility with existing FloodIQ APIs and heuristic signals

Design principles:
  * Fully offline: loads local joblib artifacts, zero cloud dependency.
  * Graceful degradation: if model artifacts are unavailable, returns available=False safely.
  * Disclaimers: Feature attribution represents statistical association within the model,
    not hydraulic causation. AI predictions NEVER trigger automatic dispatch.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union

import numpy as np

PROJECT_ROOT = Path(__file__).parent.resolve()
MODEL_DIR = PROJECT_ROOT / "data" / "model"
MODEL_PATH = MODEL_DIR / "flood_likelihood_model.joblib"
BUNDLE_PATH = MODEL_DIR / "flood_prediction_bundle.joblib"
METADATA_PATH = MODEL_DIR / "model_metadata.json"
METRICS_PATH = MODEL_DIR / "metrics.json"

logger = logging.getLogger(__name__)

# In-memory singleton state
_bundle: Optional[Dict[str, Any]] = None
_model: Any = None
_metadata: Optional[Dict[str, Any]] = None
_metrics: Optional[Dict[str, Any]] = None
_shap_explainers: Dict[str, Any] = {}
_load_attempted = False
_load_error: Optional[str] = None

# Default environmental fallbacks based on Hyderabad historical pilot data
DEFAULT_HYDERABAD_ELEVATION_M = 541.0
DEFAULT_SOIL_MOISTURE = 0.139  # historical median volumetric soil moisture (0-7cm)


class SoftVotingEnsemble:
    """Soft-voting ensemble of calibrated estimators."""

    def __init__(self, estimators: list[tuple[str, Any]], weights: Optional[list[float]] = None):
        self.estimators = estimators
        self.weights = weights if weights is not None else [1.0 / len(estimators)] * len(estimators)

    def predict_proba(self, X: np.ndarray) -> np.ndarray:
        probas = [est.predict_proba(X) * w for (_, est), w in zip(self.estimators, self.weights)]
        return sum(probas)

    def predict(self, X: np.ndarray) -> np.ndarray:
        prob = self.predict_proba(X)[:, 1]
        return (prob >= 0.5).astype(int)


def _ensure_loaded() -> None:
    """Lazy-load the model artifacts, bundle, metadata, and SHAP explainers (idempotent)."""
    global _bundle, _model, _metadata, _metrics, _shap_explainers, _load_attempted, _load_error
    if _load_attempted:
        return
    _load_attempted = True

    try:
        import joblib

        if not MODEL_PATH.exists():
            _load_error = "Model artifact not found. Run `python train_model.py`."
            return
        if BUNDLE_PATH.exists():
            _bundle = joblib.load(BUNDLE_PATH)
            _model = _bundle.get("selected_model")
        else:
            _model = joblib.load(MODEL_PATH)

        if METADATA_PATH.exists():
            _metadata = json.loads(METADATA_PATH.read_text(encoding="utf-8"))
        if METRICS_PATH.exists():
            _metrics = json.loads(METRICS_PATH.read_text(encoding="utf-8"))

        # Initialize SHAP TreeExplainers on uncalibrated tree models if available
        if _bundle and "uncalibrated_models" in _bundle:
            uncal = _bundle["uncalibrated_models"]
            try:
                import shap

                if "xgboost" in uncal:
                    _shap_explainers["xgboost"] = shap.TreeExplainer(uncal["xgboost"])
                if "random_forest" in uncal:
                    _shap_explainers["random_forest"] = shap.TreeExplainer(uncal["random_forest"])
            except Exception as e:
                logger.warning("Could not initialize SHAP explainers: %s", e)

    except Exception as exc:
        _load_error = f"{type(exc).__name__}: {exc}"
        _model = None
        _bundle = None
        logger.warning("Flood prediction model failed to load: %s", _load_error)


def reset_model_state() -> None:
    """Reset in-memory model cache (primarily for tests)."""
    global _bundle, _model, _metadata, _metrics, _shap_explainers, _load_attempted, _load_error
    _bundle = None
    _model = None
    _metadata = None
    _metrics = None
    _shap_explainers = {}
    _load_attempted = False
    _load_error = None


def is_model_available() -> bool:
    _ensure_loaded()
    return _model is not None


def classify_risk_category(probability: float) -> str:
    """
    Map flood probability (0.0–1.0) to standardized FloodIQ risk category.
      0.00 – 0.249 : Low
      0.25 – 0.499 : Moderate
      0.50 – 0.749 : High
      0.75 – 1.000 : Critical
    """
    if probability < 0.25:
        return "Low"
    elif probability < 0.50:
        return "Moderate"
    elif probability < 0.75:
        return "High"
    else:
        return "Critical"


def _band(index: float) -> str:
    """Legacy band helper (0-100 scale). Maps to Low, Moderate, Elevated/High."""
    prob = max(0.0, min(1.0, index / 100.0))
    return classify_risk_category(prob)


def _compute_shap_contributing_factors(
    feature_vector: np.ndarray,
    feature_names: List[str],
    model_key: str = "xgboost",
) -> Tuple[List[str], Dict[str, float]]:
    """
    Generate human-interpretable contributing factors from SHAP values.
    Returns (top_contributing_factors, shap_dict).
    """
    explainer = _shap_explainers.get(model_key) or _shap_explainers.get("xgboost") or _shap_explainers.get("random_forest")
    if explainer is None:
        # Fallback to transparent feature rule heuristics if SHAP is uninitialized
        return _heuristic_factors_fallback(feature_vector[0], feature_names)

    try:
        raw_shap = explainer.shap_values(feature_vector)
        if isinstance(raw_shap, list):  # Classification with list per class
            raw_shap = raw_shap[1]
        vals = raw_shap[0] if len(raw_shap.shape) > 1 else raw_shap

        shap_dict = {name: round(float(v), 4) for name, v in zip(feature_names, vals)}

        # Sort features by absolute contribution magnitude
        sorted_feats = sorted(zip(feature_names, feature_vector[0], vals), key=lambda x: abs(x[2]), reverse=True)

        factors = []
        for name, raw_val, impact in sorted_feats[:4]:
            direction = "elevating" if impact > 0 else "suppressing"
            impact_sign = f"+{impact:.2f}" if impact > 0 else f"{impact:.2f}"

            if name == "rainfall_24h":
                if raw_val >= 50.0:
                    factors.append(f"Heavy 24h accumulated rainfall ({raw_val:.1f} mm) strongly elevated flood likelihood ({impact_sign} SHAP impact).")
                elif raw_val >= 20.0:
                    factors.append(f"Moderate 24h rainfall ({raw_val:.1f} mm) increased runoff ({impact_sign} SHAP impact).")
                else:
                    factors.append(f"Low 24h rainfall ({raw_val:.1f} mm) {direction} flood risk ({impact_sign} SHAP impact).")

            elif name == "rainfall_6h":
                if raw_val >= 30.0:
                    factors.append(f"Intense 6h short-duration rainfall burst ({raw_val:.1f} mm) indicates rapid drainage saturation ({impact_sign} SHAP impact).")
                elif raw_val > 5.0:
                    factors.append(f"6h rainfall accumulation ({raw_val:.1f} mm) contributed to surface flow ({impact_sign} SHAP impact).")

            elif name == "soil_moisture":
                if raw_val >= 0.30:
                    factors.append(f"Saturated soil moisture ({raw_val:.3f} m³/m³) severely restricts water infiltration ({impact_sign} SHAP impact).")
                elif raw_val >= 0.20:
                    factors.append(f"Elevated soil moisture ({raw_val:.3f} m³/m³) reduces ground absorption capacity ({impact_sign} SHAP impact).")
                else:
                    factors.append(f"Moderate/dry soil moisture ({raw_val:.3f} m³/m³) permits infiltration ({impact_sign} SHAP impact).")

            elif name == "elevation_m":
                if raw_val < 520.0:
                    factors.append(f"Low terrain elevation ({raw_val:.0f} m) substantially increases natural water-pooling risk ({impact_sign} SHAP impact).")
                elif raw_val > 560.0:
                    factors.append(f"Higher terrain elevation ({raw_val:.0f} m) promotes natural surface gravity drainage ({impact_sign} SHAP impact).")
                else:
                    factors.append(f"Zone elevation ({raw_val:.0f} m) represents typical plateau topography ({impact_sign} SHAP impact).")

            elif name == "rainfall_72h":
                if raw_val >= 80.0:
                    factors.append(f"Substantial 72h antecedent rainfall ({raw_val:.1f} mm) pre-saturated the catchment ({impact_sign} SHAP impact).")

            elif name in ("rainfall_1h", "rainfall_3h"):
                if raw_val >= 15.0:
                    factors.append(f"High recent rainfall rate ({raw_val:.1f} mm in {name[-2:]}) elevated flash hazard ({impact_sign} SHAP impact).")

        if not factors:
            factors.append("Environmental baseline conditions within normal seasonal limits.")

        return factors, shap_dict

    except Exception as e:
        logger.debug("SHAP explanation generation error: %s", e)
        return _heuristic_factors_fallback(feature_vector[0], feature_names)


def _heuristic_factors_fallback(vals: np.ndarray, names: List[str]) -> Tuple[List[str], Dict[str, float]]:
    fmap = dict(zip(names, vals))
    r24 = fmap.get("rainfall_24h", 0.0)
    r6 = fmap.get("rainfall_6h", 0.0)
    elev = fmap.get("elevation_m", DEFAULT_HYDERABAD_ELEVATION_M)
    sm = fmap.get("soil_moisture", DEFAULT_SOIL_MOISTURE)

    drivers = [
        f"24h rainfall: {r24:.1f} mm",
        f"6h rainfall: {r6:.1f} mm",
        f"Soil moisture: {sm:.3f} m³/m³",
        f"Zone elevation: {elev:.0f} m",
    ]
    return drivers, {}


def predict_flood_likelihood(
    rainfall_24h: float,
    elevation_m: Optional[float] = None,
    *,
    rainfall_1h: Optional[float] = None,
    rainfall_3h: Optional[float] = None,
    rainfall_6h: Optional[float] = None,
    rainfall_72h: Optional[float] = None,
    soil_moisture: Optional[float] = None,
    model_name: str = "selected",
    forecast_horizon: str = "nowcast",
    projected_rainfall_mm: Optional[float] = None,
) -> Dict[str, Any]:
    """
    Return a calibrated data-driven flood probability estimate (0.0–1.0) and risk category
    for one zone, with SHAP-driven contributing factors.

    Parameters:
      - rainfall_24h: 24h cumulative rainfall (mm)
      - elevation_m: Zone terrain elevation (m). Falls back to Hyderabad median (541 m) if None.
      - rainfall_1h, rainfall_3h, rainfall_6h, rainfall_72h: Sub-daily & antecedent rainfall (mm).
      - soil_moisture: Volumetric soil moisture 0-7cm. Falls back to historical median (0.139).
      - model_name: "selected" (Ensemble), "xgboost", "random_forest", or "logistic_regression".
      - forecast_horizon: "nowcast", "3h", "6h", or "24h".
      - projected_rainfall_mm: Optional future rainfall accumulation for the horizon window.
    """
    _ensure_loaded()
    if _model is None:
        return {
            "available": False,
            "flood_probability": None,
            "likelihood_index": None,
            "risk_category": None,
            "band": None,
            "model_name": None,
            "forecast_horizon": forecast_horizon,
            "contributing_factors": [],
            "top_drivers": [],
            "shap_values": {},
            "source": "model_unavailable",
            "note": _load_error or "Model artifact not loaded. Run `python train_model.py`.",
        }

    # 1. Validate & Sanitize incoming environmental inputs
    elev = float(elevation_m) if elevation_m is not None and not np.isnan(elevation_m) else DEFAULT_HYDERABAD_ELEVATION_M
    elev = max(0.0, min(9000.0, elev))

    r24 = max(0.0, float(rainfall_24h) if rainfall_24h is not None and not np.isnan(rainfall_24h) else 0.0)

    # If projected rainfall is supplied for a forecast horizon (e.g. 3h, 6h), incorporate it safely
    # without altering antecedent 72h history
    added_proj = max(0.0, float(projected_rainfall_mm)) if projected_rainfall_mm is not None else 0.0
    effective_r24 = r24 + added_proj

    r1 = float(rainfall_1h) if rainfall_1h is not None and not np.isnan(rainfall_1h) else round(r24 / 12.0, 2)
    r3 = float(rainfall_3h) if rainfall_3h is not None and not np.isnan(rainfall_3h) else round(r24 / 5.0, 2)
    r6 = float(rainfall_6h) if rainfall_6h is not None and not np.isnan(rainfall_6h) else round(r24 / 3.0, 2)
    r72 = float(rainfall_72h) if rainfall_72h is not None and not np.isnan(rainfall_72h) else r24
    sm = float(soil_moisture) if soil_moisture is not None and not np.isnan(soil_moisture) else DEFAULT_SOIL_MOISTURE
    sm = max(0.0, min(1.0, sm))

    if added_proj > 0:
        if forecast_horizon == "3h":
            r3 += added_proj
            r6 += added_proj
        elif forecast_horizon == "6h":
            r6 += added_proj
        r72 = max(r72 + added_proj, effective_r24)

    r1 = max(0.0, r1)
    r3 = max(0.0, r3)
    r6 = max(0.0, r6)
    r72 = max(0.0, r72)

    # 2. Select model candidate from bundle
    target_est = _model
    model_key = "ensemble_rf_xgb"

    if _bundle and "calibrated_models" in _bundle:
        cal_models = _bundle["calibrated_models"]
        norm_key = model_name.lower().strip()
        if norm_key in cal_models:
            target_est = cal_models[norm_key]
            model_key = norm_key
        elif norm_key in ("ensemble", "voting", "selected"):
            target_est = cal_models.get("ensemble_rf_xgb", _model)
            model_key = "ensemble_rf_xgb"
        elif norm_key in ("xgb", "xgboost"):
            target_est = cal_models.get("xgboost", _model)
            model_key = "xgboost"
        elif norm_key in ("rf", "random_forest"):
            target_est = cal_models.get("random_forest", _model)
            model_key = "random_forest"
        elif norm_key in ("lr", "logistic", "logistic_regression"):
            target_est = cal_models.get("logistic_regression", _model)
            model_key = "logistic_regression"

    # 3. Assemble feature vector based on metadata feature columns
    expected_cols = (_metadata or {}).get("feature_columns") or [
        "rainfall_1h",
        "rainfall_3h",
        "rainfall_6h",
        "rainfall_24h",
        "rainfall_72h",
        "soil_moisture",
        "elevation_m",
    ]

    f_map = {
        "rainfall_1h": r1,
        "rainfall_3h": r3,
        "rainfall_6h": r6,
        "rainfall_24h": effective_r24,
        "rainfall_72h": r72,
        "soil_moisture": sm,
        "elevation_m": elev,
    }
    feature_row = np.array([[f_map.get(col, 0.0) for col in expected_cols]], dtype=float)

    try:
        # Predict probability
        proba = float(target_est.predict_proba(feature_row)[0][1])
        proba = max(0.0, min(1.0, proba))
        index = round(proba * 100.0, 1)
        category = classify_risk_category(proba)

        # 4. Generate SHAP explainability
        factors, shap_dict = _compute_shap_contributing_factors(
            feature_row, expected_cols, model_key="xgboost" if model_key in ("xgboost", "ensemble_rf_xgb") else "random_forest"
        )

        simple_drivers = [
            f"24h rainfall: {effective_r24:.1f} mm",
            f"6h rainfall: {r6:.1f} mm",
            f"Soil moisture: {sm:.3f} m³/m³",
            f"Elevation: {elev:.0f} m",
        ]

        # Friendly display name
        display_names = {
            "ensemble_rf_xgb": "Calibrated XGBoost + Random Forest Ensemble",
            "xgboost": "Calibrated XGBoost Classifier",
            "random_forest": "Calibrated Random Forest Classifier",
            "logistic_regression": "Calibrated Logistic Regression Baseline",
        }
        friendly_name = display_names.get(model_key, model_key)

        return {
            "available": True,
            "flood_probability": round(proba, 4),
            "likelihood_index": index,
            "risk_category": category,
            "band": category,
            "model_name": friendly_name,
            "model_key": model_key,
            "forecast_horizon": forecast_horizon,
            "contributing_factors": factors,
            "top_drivers": simple_drivers,
            "shap_values": shap_dict,
            "source": f"calibrated_{model_key}_historical_archive",
            "note": (
                f"Calibrated statistical estimate ({friendly_name}) from historical archive. "
                "Supporting signal alongside heuristic risk. Authority approval is mandatory before any emergency dispatch."
            ),
        }

    except Exception as exc:
        logger.exception("Prediction calculation error: %s", exc)
        return {
            "available": False,
            "flood_probability": None,
            "likelihood_index": None,
            "risk_category": None,
            "band": None,
            "model_name": None,
            "forecast_horizon": forecast_horizon,
            "contributing_factors": [],
            "top_drivers": [],
            "shap_values": {},
            "source": "model_error",
            "note": f"{type(exc).__name__}: {exc}",
        }


def get_model_status() -> Dict[str, Any]:
    """Operational telemetry for the System diagnostics page and audit logging."""
    _ensure_loaded()
    if _model is None:
        return {
            "available": False,
            "error": _load_error,
            "model_type": None,
        }

    meta = _metadata or {}
    metrics = _metrics or {}

    return {
        "available": True,
        "model_type": meta.get("model_type", "Calibrated XGBoost + Random Forest Ensemble"),
        "task": meta.get("task"),
        "trained_at": meta.get("trained_at"),
        "selected_model": metrics.get("selected_model", "ensemble_rf_xgb"),
        "feature_columns": meta.get("feature_columns"),
        "training_rows_used": meta.get("training_rows_used"),
        "class_counts": meta.get("class_counts"),
        "metrics": meta.get("metrics"),
        "test_results_all_models": metrics.get("test_results", {}),
        "validation_results": metrics.get("validation_results", {}),
        "baselines_test": metrics.get("baselines_test", {}),
        "feature_importance": meta.get("shap_feature_importance", []),
        "shap_feature_importance": meta.get("shap_feature_importance", []),
        "missing_environmental_features_plan": meta.get("missing_environmental_features_plan", []),
        "honesty_notes": meta.get("honesty_notes", []),
    }
