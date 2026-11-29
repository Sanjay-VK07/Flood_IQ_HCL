"""
FloodIQ — ML Flood-Likelihood Engine Tests

Covers the parallel flood-likelihood signal:
  - Graceful degradation when the model artifact is absent.
  - Valid, bounded, monotonic likelihood output when the artifact is present.
  - Honest status telemetry for the System diagnostics page.

These tests never require the network and never touch the real database.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import ml_engine


@pytest.fixture(autouse=True)
def _reset():
    ml_engine.reset_model_state()
    yield
    ml_engine.reset_model_state()


def test_graceful_when_model_missing(monkeypatch):
    monkeypatch.setattr(ml_engine, "MODEL_PATH", Path("/nonexistent/floodiq_model.joblib"))
    ml_engine.reset_model_state()
    assert ml_engine.is_model_available() is False
    res = ml_engine.predict_flood_likelihood(50.0, 540.0)
    assert res["available"] is False
    assert res["likelihood_index"] is None
    status = ml_engine.get_model_status()
    assert status["available"] is False


_ARTIFACT_PRESENT = ml_engine.MODEL_PATH.exists()
_skip_no_artifact = pytest.mark.skipif(
    not _ARTIFACT_PRESENT,
    reason="Model artifact not trained (run `python train_model.py`).",
)


@_skip_no_artifact
def test_prediction_is_bounded_and_available():
    res = ml_engine.predict_flood_likelihood(50.0, 540.0)
    assert res["available"] is True
    assert 0.0 <= res["likelihood_index"] <= 100.0
    assert res["band"] in {"Low", "Moderate", "Elevated", "High"}


@_skip_no_artifact
def test_prediction_monotonic_in_rainfall():
    low = ml_engine.predict_flood_likelihood(2.0, 540.0)["likelihood_index"]
    high = ml_engine.predict_flood_likelihood(120.0, 540.0)["likelihood_index"]
    assert high >= low


@_skip_no_artifact
def test_elevation_none_falls_back():
    res = ml_engine.predict_flood_likelihood(40.0, None)
    assert res["available"] is True
    assert res["likelihood_index"] is not None


@_skip_no_artifact
def test_status_reports_metrics():
    status = ml_engine.get_model_status()
    assert status["available"] is True
    assert "roc_auc" in (status.get("metrics") or {})
    assert isinstance(status.get("feature_importance"), list)


@_skip_no_artifact
def test_chronological_eval_metadata_and_event_isolation():
    status = ml_engine.get_model_status()
    metrics = status.get("metrics") or {}
    assert metrics.get("evaluation") == "chronological_holdout_event_grouped"
    assert metrics.get("split_cutoff_date") == "2020-01-01"
    assert metrics.get("event_overlap_count") == 0
    assert status.get("training_rows_used") == 20557
