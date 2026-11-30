"""
FloodIQ — 50-Report Multilingual (EN/HI/TE) Triage & Duplicate Evaluation

Generates/loads 50 hand-labelled citizen flood reports (20 EN, 15 HI, 15 TE),
runs FloodIQ's triage engine and duplicate detector, and saves real evaluation
metrics to data/triage_eval_results.json.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import ai_engine

EVAL_DATA_PATH = ROOT / "data" / "triage_eval_50.json"
EVAL_RESULTS_PATH = ROOT / "data" / "triage_eval_results.json"


def run_evaluation() -> dict:
    cases = json.loads(EVAL_DATA_PATH.read_text(encoding="utf-8"))
    total = len(cases)
    cat_correct = 0
    urg_correct = 0
    dup_tp = dup_fp = dup_tn = dup_fn = 0
    by_lang: dict[str, dict[str, int]] = {}
    seen_open: list[dict] = []

    for c in cases:
        lang = c["language"]
        by_lang.setdefault(lang, {"total": 0, "category_correct": 0, "urgency_correct": 0})
        by_lang[lang]["total"] += 1

        res = ai_engine.triage_incident(
            description=c["description"],
            zone_name=c["zone_name"],
            location_text=c["location_text"],
            people_affected=c["people_affected"],
        )
        pred_cat = res["ai_category"]
        pred_urg = res["ai_urgency"]
        if pred_cat == c["expected_category"]:
            cat_correct += 1
            by_lang[lang]["category_correct"] += 1
        if pred_urg == c["expected_urgency"]:
            urg_correct += 1
            by_lang[lang]["urgency_correct"] += 1

        dup = ai_engine.detect_likely_duplicate(
            zone_id=c["zone_id"],
            description=c["description"],
            location_text=c["location_text"],
            existing_incidents=seen_open,
        )
        pred_dup = dup is not None
        exp_dup = bool(c["expected_duplicate"])
        if pred_dup and exp_dup:
            dup_tp += 1
        elif pred_dup and not exp_dup:
            dup_fp += 1
        elif not pred_dup and not exp_dup:
            dup_tn += 1
        else:
            dup_fn += 1

        seen_open.append({
            "incident_id": c["id"],
            "zone_id": c["zone_id"],
            "description": c["description"],
            "location_text": c["location_text"],
            "status": "Triaged",
        })

    dup_prec = dup_tp / max(1, dup_tp + dup_fp)
    dup_rec = dup_tp / max(1, dup_tp + dup_fn)

    summary = {
        "total_reports": total,
        "triage_mode_used": ai_engine.get_ai_status()["mode"],
        "category_accuracy": round(cat_correct / total, 4),
        "urgency_accuracy": round(urg_correct / total, 4),
        "by_language": {
            k: {
                "total": v["total"],
                "category_accuracy": round(v["category_correct"] / v["total"], 4),
                "urgency_accuracy": round(v["urgency_correct"] / v["total"], 4),
            }
            for k, v in by_lang.items()
        },
        "duplicate_detection": {
            "tp": dup_tp,
            "fp": dup_fp,
            "tn": dup_tn,
            "fn": dup_fn,
            "precision": round(dup_prec, 4),
            "recall": round(dup_rec, 4),
        },
    }
    EVAL_RESULTS_PATH.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary


if __name__ == "__main__":
    out = run_evaluation()
    print(json.dumps(out, indent=2))
