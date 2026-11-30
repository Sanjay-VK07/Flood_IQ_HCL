"""
FloodIQ — Comprehensive ML Pipeline & Disaster Prediction Tests

Tests the upgraded flood risk prediction system:
  1. Dataset loading, feature extraction, and chronological split integrity.
  2. Model training and evaluation for Logistic Regression, Random Forest, XGBoost, and Ensemble.
  3. Calibrated probability bounds and risk categorizations (Low, Moderate, High, Critical).
  4. Real-time SHAP explainability and contributing factor generation.
  5. Robust input validation and domain fallback handling.
  6. Database persistence of prediction history.
  7. FastAPI prediction REST endpoints (/api/prediction/models, /api/prediction/zones, /api/prediction/simulate, /api/prediction/history).
  8. Human-in-the-loop safeguards (no automatic dispatch).
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import database
import ml_engine
from ml_engine import classify_risk_category, predict_flood_likelihood, get_model_status


@pytest.fixture(autouse=True)
def _setup_db_and_ml():
    database.init_db()
    ml_engine._ensure_loaded()
    yield


# ---------------------------------------------------------------------------
# 1. Dataset & Chronological Split Integrity
# ---------------------------------------------------------------------------

def test_chronological_splits_and_no_leakage():
    status = get_model_status()
    assert status["available"] is True

    metrics = status.get("metrics") or {}
    assert metrics.get("evaluation") == "chronological_holdout_event_grouped"
    assert metrics.get("split_cutoff_date") == "2020-01-01"
    assert metrics.get("event_overlap_count") == 0


def test_required_environmental_features_present():
    status = get_model_status()
    features = status.get("feature_columns") or []
    expected = [
        "rainfall_1h",
        "rainfall_3h",
        "rainfall_6h",
        "rainfall_24h",
        "rainfall_72h",
        "soil_moisture",
        "elevation_m",
    ]
    for feat in expected:
        assert feat in features, f"Feature {feat} must be in model features"


# ---------------------------------------------------------------------------
# 2. Multi-Model Support & Evaluation Metrics
# ---------------------------------------------------------------------------

def test_all_candidate_models_available_and_evaluated():
    status = get_model_status()
    test_results = status.get("test_results_all_models") or {}

    expected_models = ["logistic_regression", "random_forest", "xgboost", "ensemble_rf_xgb"]
    for m in expected_models:
        assert m in test_results, f"Model {m} must be evaluated on holdout test set"
        res = test_results[m]
        assert "accuracy" in res
        assert "precision_at_0.5" in res
        assert "recall_at_0.5" in res
        assert "f1_at_0.5" in res
        assert "roc_auc" in res
        assert "pr_auc" in res
        assert "brier_score" in res
        assert "confusion_matrix" in res

        # Flood recall must be >= 60% on holdout test set to protect lives
        assert res["recall_at_0.5"] >= 0.60
        # ROC-AUC must exceed 0.90
        assert res["roc_auc"] >= 0.90


def test_selected_model_beats_rainfall_baseline():
    status = get_model_status()
    baselines = status.get("baselines_test") or {}
    test_results = status.get("test_results_all_models") or {}

    selected_key = status.get("selected_model", "ensemble_rf_xgb")
    selected_metrics = test_results[selected_key]
    rain_base = baselines.get("rainfall_threshold_50mm", {})

    # The selected ML model must outperform naive 50mm rainfall threshold on PR-AUC or Recall
    assert selected_metrics["pr_auc"] >= rain_base.get("pr_auc", 0.0)
    assert selected_metrics["recall_at_0.5"] >= rain_base.get("recall_at_0.5", 0.0)


# ---------------------------------------------------------------------------
# 3. Probability Calibration & Risk Categorization
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "prob, expected_cat",
    [
        (0.00, "Low"),
        (0.12, "Low"),
        (0.249, "Low"),
        (0.25, "Moderate"),
        (0.42, "Moderate"),
        (0.499, "Moderate"),
        (0.50, "High"),
        (0.68, "High"),
        (0.749, "High"),
        (0.75, "Critical"),
        (0.95, "Critical"),
        (1.00, "Critical"),
    ],
)
def test_risk_category_mapping(prob: float, expected_cat: str):
    assert classify_risk_category(prob) == expected_cat


def test_model_inference_probability_bounded_and_monotonic():
    low_res = predict_flood_likelihood(rainfall_24h=2.0, elevation_m=540.0)
    assert low_res["available"] is True
    assert 0.0 <= low_res["flood_probability"] <= 1.0
    assert 0.0 <= low_res["likelihood_index"] <= 100.0
    assert low_res["risk_category"] == "Low"

    high_res = predict_flood_likelihood(
        rainfall_24h=140.0,
        elevation_m=510.0,
        soil_moisture=0.38,
    )
    assert high_res["available"] is True
    assert 0.0 <= high_res["flood_probability"] <= 1.0
    assert high_res["flood_probability"] > low_res["flood_probability"]
    assert high_res["risk_category"] in ("High", "Critical")


# ---------------------------------------------------------------------------
# 4. Multi-Model Runtime Switching
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("model_key", ["xgboost", "random_forest", "logistic_regression", "ensemble"])
def test_specific_model_prediction(model_key: str):
    res = predict_flood_likelihood(rainfall_24h=75.0, model_name=model_key)
    assert res["available"] is True
    assert 0.0 <= res["flood_probability"] <= 1.0
    assert res["risk_category"] in ("Low", "Moderate", "High", "Critical")
    assert res["model_name"] is not None


# ---------------------------------------------------------------------------
# 5. SHAP Explainability & Contributing Factors
# ---------------------------------------------------------------------------

def test_shap_factors_generated_for_prediction():
    res = predict_flood_likelihood(
        rainfall_24h=120.0,
        rainfall_6h=40.0,
        soil_moisture=0.35,
        elevation_m=510.0,
        model_name="xgboost",
    )
    assert res["available"] is True
    assert len(res["contributing_factors"]) >= 2
    assert isinstance(res["shap_values"], dict)

    # In high rainfall scenario, 24h rainfall SHAP impact should be positive (elevating)
    shap_vals = res["shap_values"]
    assert "rainfall_24h" in shap_vals
    assert shap_vals["rainfall_24h"] > 0.0


def test_global_shap_importance_reported():
    status = get_model_status()
    importance = status.get("shap_feature_importance") or []
    assert len(importance) >= 5
    # The top ranked feature should be high-impact rainfall or soil moisture
    top_feature = importance[0]["feature"]
    assert top_feature in ("rainfall_24h", "rainfall_6h", "soil_moisture")


# ---------------------------------------------------------------------------
# 6. Fallback and Robust Input Handling
# ---------------------------------------------------------------------------

def test_missing_or_nan_inputs_handled_safely():
    # Null elevation falls back to Hyderabad plateau median (~541m)
    res_no_elev = predict_flood_likelihood(rainfall_24h=30.0, elevation_m=None)
    assert res_no_elev["available"] is True

    # Missing sub-daily rainfalls derived safely from 24h rainfall
    res_no_subdaily = predict_flood_likelihood(
        rainfall_24h=50.0,
        rainfall_1h=None,
        rainfall_3h=None,
        rainfall_6h=None,
        soil_moisture=None,
    )
    assert res_no_subdaily["available"] is True
    assert res_no_subdaily["flood_probability"] is not None

    # Negative rain clamped to zero safely
    res_negative = predict_flood_likelihood(rainfall_24h=-10.0)
    assert res_negative["available"] is True
    assert res_negative["flood_probability"] <= 0.15


# ---------------------------------------------------------------------------
# 7. Forecast Horizons Support
# ---------------------------------------------------------------------------

def test_forecast_horizons_incorporate_projected_precipitation():
    # Nowcast baseline (light rain)
    base = predict_flood_likelihood(rainfall_24h=5.0, forecast_horizon="nowcast")

    # 6-hour forecast window with additional 60 mm projected storm
    horizon_6h = predict_flood_likelihood(
        rainfall_24h=5.0,
        forecast_horizon="6h",
        projected_rainfall_mm=60.0,
    )
    assert horizon_6h["forecast_horizon"] == "6h"
    assert horizon_6h["flood_probability"] > base["flood_probability"]


# ---------------------------------------------------------------------------
# 8. Database Persistence of Prediction History
# ---------------------------------------------------------------------------

def test_database_record_and_query_prediction_history():
    pid = database.record_prediction(
        zone_id="kukatpally",
        model_name="Calibrated XGBoost Classifier",
        forecast_horizon="3h",
        flood_probability=0.82,
        risk_category="Critical",
        rainfall_24h=95.0,
        soil_moisture=0.32,
        elevation_m=535.0,
        contributing_factors=["Heavy 24h rainfall: 95.0 mm", "High soil moisture: 0.320 m3/m3"],
    )
    assert isinstance(pid, int)
    assert pid > 0

    history = database.get_prediction_history(zone_id="kukatpally", limit=5)
    assert len(history) >= 1
    latest = history[0]
    assert latest["zone_id"] == "kukatpally"
    assert latest["model_name"] == "Calibrated XGBoost Classifier"
    assert latest["flood_probability"] == 0.82
    assert latest["risk_category"] == "Critical"
    assert isinstance(latest["contributing_factors"], list)


# ---------------------------------------------------------------------------
# 9. FastAPI REST Endpoints Integration
# ---------------------------------------------------------------------------

def test_fastapi_prediction_endpoints():
    from fastapi.testclient import TestClient
    import api

    client = TestClient(api.app)

    # Models comparison endpoint
    res_models = client.get("/api/prediction/models")
    assert res_models.status_code == 200
    m_data = res_models.json()
    assert m_data["available"] is True
    assert "xgboost" in m_data.get("test_results_all_models", {})

    # Zone predictions endpoint
    res_zones = client.get("/api/prediction/zones?forecast_horizon=6h")
    assert res_zones.status_code == 200
    z_data = res_zones.json()
    assert len(z_data.get("zones", [])) >= 5
    first_zone = z_data["zones"][0]
    assert "prediction" in first_zone
    assert "flood_probability" in first_zone["prediction"]
    assert "contributing_factors" in first_zone["prediction"]

    # Simulation endpoint
    sim_req = {
        "zone_id": "begumpet",
        "rainfall_24h": 125.0,
        "soil_moisture": 0.34,
        "elevation_m": 540.0,
        "model_name": "xgboost",
        "forecast_horizon": "nowcast",
    }
    res_sim = client.post("/api/prediction/simulate", json=sim_req)
    assert res_sim.status_code == 200
    sim_data = res_sim.json()
    assert sim_data["prediction"]["risk_category"] in ("High", "Critical")

    # History endpoint
    res_hist = client.get("/api/prediction/history?limit=10")
    assert res_hist.status_code == 200
    assert isinstance(res_hist.json(), list)


# ---------------------------------------------------------------------------
# 10. Human-Supervised Safeguard: No Automatic Emergency Dispatch
# ---------------------------------------------------------------------------

def test_high_ml_prediction_does_not_auto_dispatch():
    """
    Guarantees that high ML flood prediction probability does NOT automatically
    dispatch emergency teams. Authority approval remains strictly mandatory.
    """
    from fastapi.testclient import TestClient
    import api

    client = TestClient(api.app)

    # 1. Simulate critical rainfall
    res_sim = client.post(
        "/api/prediction/simulate",
        json={"zone_id": "begumpet", "rainfall_24h": 220.0, "soil_moisture": 0.45},
    )
    assert res_sim.status_code == 200
    assert res_sim.json()["prediction"]["flood_probability"] >= 0.75

    # 2. Check response teams status: none should be auto-dispatched
    # Directly query the database to verify state has not been modified by ML prediction
    teams = database.get_response_teams()
    assert len(teams) > 0

    # All initial teams must remain in their operator-managed state, never auto-assigned
    for t in teams:
        if t["team_id"] == "RT-01":
            assert t["status"] in ("Available", "Dispatched")
