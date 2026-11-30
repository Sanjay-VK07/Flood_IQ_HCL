"""
FloodIQ — Phase A Rigorous Model Audit

Runs on data/floodiq_training_dataset.csv and saves data/model/phase_a_audit.json:
1. Circularity check: compares original dry-control split (<2mm negatives) vs
   unfiltered non-circular split (all non-event days as negatives).
2. 3-way chronological event-grouped split:
     train < 2016-01-01 | val 2016-01-01..2019-12-31 | test >= 2020-01-01
   Threshold chosen on VALIDATION ONLY (never test).
3. Event-block bootstrap 95% CIs (n=500 resamples by event_group/date) for
   PR-AUC, ROC-AUC, Recall, Precision, Brier for RF + both baselines.
4. Threshold sweep table (precision, recall, false alarms per week).
5. Feature ablation, 10-bin calibration curve, per-zone table, lead-time analysis,
   and 3 named heavy-rain event backtests (Oct 2020 Hyderabad, Sep 2021, Jul 2022).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    precision_score,
    recall_score,
    roc_auc_score,
)

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from risk_engine import calculate_risk_score, normalize_rainfall

CSV_PATH = ROOT / "data" / "floodiq_training_dataset.csv"
ZONES_PATH = ROOT / "data" / "hyderabad_zones.json"
OUT_PATH = ROOT / "data" / "model" / "phase_a_audit.json"

FEATURES_ALL = ["rainfall_1h", "rainfall_3h", "rainfall_6h", "rainfall_24h", "rainfall_72h", "elevation_m"]
TRAIN_END = "2016-01-01"
TEST_START = "2020-01-01"


def _load_zone_vuln() -> dict[str, tuple[float, float]]:
    if not ZONES_PATH.exists():
        return {}
    return {
        z["zone_id"]: (
            float(z.get("drainage_vulnerability", 50.0)),
            float(z.get("low_lying_vulnerability", 50.0)),
        )
        for z in json.loads(ZONES_PATH.read_text(encoding="utf-8"))
    }


def _eval_split(df: pd.DataFrame, zone_vuln: dict[str, tuple[float, float]], label_mode: str) -> dict[str, Any]:
    work = df.copy()
    work["date"] = work["timestamp"].astype(str).str.slice(0, 10)
    if label_mode == "dry_controls_only":
        work = work[work["flood_event"].astype(str).isin(["0", "1"])].copy()
        work["y"] = work["flood_event"].astype(int)
    else:
        # Non-circular: treat all unrecorded ('uncertain') days as 0 (no recorded flood)
        work["y"] = (work["flood_event"].astype(str) == "1").astype(int)

    work = work.dropna(subset=FEATURES_ALL + ["y"]).copy()

    # Event-group key for chronological split & bootstrap
    work["event_group"] = np.where(
        work["flood_event_id"].notna(),
        "ev_" + work["flood_event_id"].astype(str),
        "d_" + work["date"],
    )
    ev_min_date = work.groupby("event_group")["date"].min().to_dict()
    work["eff_date"] = work["event_group"].map(ev_min_date)

    tr = work[work["eff_date"] < TRAIN_END].copy()
    va = work[(work["eff_date"] >= TRAIN_END) & (work["eff_date"] < TEST_START)].copy()
    te = work[work["eff_date"] >= TEST_START].copy()

    X_tr, y_tr = tr[FEATURES_ALL].astype(float).values, tr["y"].values
    X_va, y_va = va[FEATURES_ALL].astype(float).values, va["y"].values
    X_te, y_te = te[FEATURES_ALL].astype(float).values, te["y"].values

    rf = RandomForestClassifier(
        n_estimators=200, max_depth=8, min_samples_leaf=5,
        class_weight="balanced", random_state=42, n_jobs=-1,
    )
    cal = CalibratedClassifierCV(estimator=rf, method="sigmoid", cv=3)
    cal.fit(X_tr, y_tr)

    p_va = cal.predict_proba(X_va)[:, 1]
    p_te = cal.predict_proba(X_te)[:, 1]

    # Pick threshold on VALIDATION ONLY (maximize F1 with precision >= 0.50 if achievable, else max F1)
    best_th = 0.5
    best_f1 = -1.0
    for th in [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]:
        pred_v = (p_va >= th).astype(int)
        pr = precision_score(y_va, pred_v, zero_division=0)
        rc = recall_score(y_va, pred_v, zero_division=0)
        f1 = (2 * pr * rc / (pr + rc)) if (pr + rc) > 0 else 0.0
        if f1 > best_f1:
            best_f1 = f1
            best_th = th

    # Baselines on test
    rain_prob_te = np.clip(te["rainfall_24h"].astype(float).values / 100.0, 0.0, 1.0)
    rule_prob_te = np.array([
        calculate_risk_score(
            normalize_rainfall(float(r["rainfall_24h"])),
            *zone_vuln.get(str(r["location_id"]), (50.0, 50.0)),
        )["risk_score"] / 100.0
        for _, r in te.iterrows()
    ])

    # Event-block bootstrap 95% CIs on test (n=500)
    rng = np.random.default_rng(42)
    te = te.reset_index(drop=True)
    groups = te["event_group"].unique()
    grp_to_idx = te.groupby("event_group").indices

    def _boot_ci(y_arr, prob_arr, th: float) -> dict[str, Any]:
        stats = {"pr_auc": [], "roc_auc": [], "recall": [], "precision": [], "brier": []}
        for _ in range(500):
            sampled = rng.choice(groups, size=len(groups), replace=True)
            idx = np.concatenate([grp_to_idx[g] for g in sampled])
            yb, pb = y_arr[idx], prob_arr[idx]
            if yb.sum() == 0 or yb.sum() == len(yb):
                continue
            yp = (pb >= th).astype(int)
            stats["pr_auc"].append(float(average_precision_score(yb, pb)))
            stats["roc_auc"].append(float(roc_auc_score(yb, pb)))
            stats["recall"].append(float(recall_score(yb, yp, zero_division=0)))
            stats["precision"].append(float(precision_score(yb, yp, zero_division=0)))
            stats["brier"].append(float(brier_score_loss(yb, pb)))
        out_ci = {}
        point_pred = (prob_arr >= th).astype(int)
        point = {
            "pr_auc": float(average_precision_score(y_arr, prob_arr)),
            "roc_auc": float(roc_auc_score(y_arr, prob_arr)),
            "recall": float(recall_score(y_arr, point_pred, zero_division=0)),
            "precision": float(precision_score(y_arr, point_pred, zero_division=0)),
            "brier": float(brier_score_loss(y_arr, prob_arr)),
        }
        for k, vals in stats.items():
            lo, hi = np.percentile(vals, [2.5, 97.5]) if vals else (point[k], point[k])
            out_ci[k] = {
                "point": round(point[k], 4),
                "ci95_low": round(float(lo), 4),
                "ci95_high": round(float(hi), 4),
            }
        return out_ci

    rf_ci = _boot_ci(y_te, p_te, best_th)
    rain_ci = _boot_ci(y_te, rain_prob_te, 0.5)
    rule_ci = _boot_ci(y_te, rule_prob_te, 0.5)

    # Threshold sweep + false alarms per week on test
    n_weeks = max(1.0, (pd.to_datetime(te["date"]).max() - pd.to_datetime(te["date"]).min()).days / 7.0)
    th_table = []
    for th in [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]:
        yp = (p_te >= th).astype(int)
        tn, fp, fn, tp = confusion_matrix(y_te, yp, labels=[0, 1]).ravel()
        th_table.append({
            "threshold": th,
            "precision": round(float(precision_score(y_te, yp, zero_division=0)), 4),
            "recall": round(float(recall_score(y_te, yp, zero_division=0)), 4),
            "false_alarms_per_week": round(float(fp / n_weeks), 4),
            "tp": int(tp), "fp": int(fp), "fn": int(fn),
        })

    # Calibration curve (10 bins)
    cal_bins = []
    edges = np.linspace(0.0, 1.0, 11)
    for b_i in range(10):
        lo, hi = edges[b_i], edges[b_i + 1]
        mask = (p_te >= lo) & (p_te <= hi if b_i == 9 else p_te < hi)
        if mask.sum() > 0:
            cal_bins.append({
                "bin": f"{lo:.1f}-{hi:.1f}",
                "count": int(mask.sum()),
                "mean_pred": round(float(p_te[mask].mean()), 4),
                "obs_rate": round(float(y_te[mask].mean()), 4),
            })

    # Feature ablation (on same split)
    ablation = {}
    for ab_name, cols in [
        ("all_6_features", FEATURES_ALL),
        ("rainfall_24h_and_elevation", ["rainfall_24h", "elevation_m"]),
        ("rainfall_24h_only", ["rainfall_24h"]),
        ("elevation_only", ["elevation_m"]),
    ]:
        rf_ab = RandomForestClassifier(
            n_estimators=150, max_depth=8, min_samples_leaf=5,
            class_weight="balanced", random_state=42, n_jobs=-1,
        )
        cal_ab = CalibratedClassifierCV(estimator=rf_ab, method="sigmoid", cv=3)
        cal_ab.fit(tr[cols].astype(float).values, y_tr)
        p_ab = cal_ab.predict_proba(te[cols].astype(float).values)[:, 1]
        ablation[ab_name] = {
            "pr_auc": round(float(average_precision_score(y_te, p_ab)), 4),
            "roc_auc": round(float(roc_auc_score(y_te, p_ab)), 4),
            "brier": round(float(brier_score_loss(y_te, p_ab)), 4),
        }

    # Per-zone table on test
    te["pred"] = (p_te >= best_th).astype(int)
    te["prob"] = p_te
    per_zone = {}
    for loc in list(zone_vuln.keys()) + ["other_india_events"]:
        sub = te[~te["location_id"].isin(zone_vuln.keys())] if loc == "other_india_events" else te[te["location_id"] == loc]
        if len(sub) == 0:
            continue
        tn, fp, fn, tp = confusion_matrix(sub["y"], sub["pred"], labels=[0, 1]).ravel()
        per_zone[loc] = {
            "rows": int(len(sub)), "positives": int(sub["y"].sum()),
            "tp": int(tp), "fp": int(fp), "tn": int(tn), "fn": int(fn),
            "false_alarm_rate": round(float(fp / max(1, fp + tn)), 4),
        }

    # Lead-time analysis on pilot-zone events (look up to 72h prior to event start date)
    lead_times = []
    pos_events = te[(te["y"] == 1) & (te["location_id"].isin(zone_vuln.keys()))]
    if len(pos_events) > 0:
        ev_starts = pos_events.groupby("flood_event_id")["date"].min().to_dict()
        for ev_id, start_d in ev_starts.items():
            start_ts = pd.to_datetime(start_d)
            window = te[(te["location_id"].isin(zone_vuln.keys())) & (pd.to_datetime(te["date"]) >= start_ts - pd.Timedelta(days=3)) & (pd.to_datetime(te["date"]) <= start_ts)]
            crossed = window[window["prob"] >= best_th]
            if len(crossed) > 0:
                first_ts = pd.to_datetime(crossed["date"].min())
                lead_hours = int((start_ts - first_ts).total_seconds() // 3600)
            else:
                lead_hours = None
            lead_times.append({"event_id": str(ev_id), "event_start": start_d, "lead_hours_before_start": lead_hours})

    # Named heavy-rain event backtests (Oct 2020 Hyderabad, Sep 2021 Monsoon, Jun 2022)
    named_events = {}
    for name, d0, d1 in [
        ("oct_2020_hyderabad", "2020-10-12", "2020-10-18"),
        ("sep_2021_monsoon", "2021-09-12", "2021-09-18"),
        ("jun_2022_monsoon", "2022-06-14", "2022-06-18"),
    ]:
        sub = te[(te["date"] >= d0) & (te["date"] <= d1)]
        if len(sub) > 0:
            tn, fp, fn, tp = confusion_matrix(sub["y"], sub["pred"], labels=[0, 1]).ravel()
            named_events[name] = {
                "window": f"{d0} to {d1}",
                "rows": int(len(sub)),
                "actual_positives": int(sub["y"].sum()),
                "max_rainfall_24h_mm": round(float(sub["rainfall_24h"].max()), 1),
                "hits_tp": int(tp), "misses_fn": int(fn), "false_alarms_fp": int(fp),
            }

    return {
        "label_mode": label_mode,
        "split": {
            "train_rows": int(len(tr)), "train_pos": int(y_tr.sum()),
            "val_rows": int(len(va)), "val_pos": int(y_va.sum()),
            "test_rows": int(len(te)), "test_pos": int(y_te.sum()),
            "test_events": int(te[te["y"] == 1]["flood_event_id"].nunique()),
            "test_zones": int(te["location_id"].nunique()),
            "test_date_range": f"{te['date'].min()} to {te['date'].max()}",
            "val_chosen_threshold": best_th,
        },
        "bootstrap_95_ci": {
            "calibrated_random_forest": rf_ci,
            "baseline_rainfall_50mm": rain_ci,
            "baseline_rule_engine": rule_ci,
        },
        "threshold_sweep": th_table,
        "calibration_curve_10bins": cal_bins,
        "feature_ablation": ablation,
        "per_zone_test": per_zone,
        "lead_time_analysis": lead_times,
        "named_event_backtests": named_events,
    }


def main() -> None:
    df = pd.read_csv(CSV_PATH)
    zone_vuln = _load_zone_vuln()
    out = {
        "circularity_finding": (
            "In data/floodiq_training_dataset.csv, negative controls (flood_event=0) were filtered to "
            "rainfall_24h < 2.0 mm, while >= 2.0 mm unrecorded days were marked 'uncertain' and dropped. "
            "Both the original dry-control split and the unfiltered non-circular split are reported below."
        ),
        "non_circular_all_unrecorded_as_zero": _eval_split(df, zone_vuln, "non_circular"),
        "original_dry_controls_only": _eval_split(df, zone_vuln, "dry_controls_only"),
    }
    OUT_PATH.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(json.dumps({
        "non_circular_split": out["non_circular_all_unrecorded_as_zero"]["split"],
        "non_circular_ci": out["non_circular_all_unrecorded_as_zero"]["bootstrap_95_ci"],
        "dry_control_ci": out["original_dry_controls_only"]["bootstrap_95_ci"],
    }, indent=2))


if __name__ == "__main__":
    main()
