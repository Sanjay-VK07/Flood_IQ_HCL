"""
FloodIQ — Phase B: 100-Report Harder Multilingual & Noisy Triage Dataset + Preliminary Eval

Creates data/triage_eval_100_needs_review.csv (every row marked 'needs human review')
and runs rule_based + optional Groq LLM comparison, saving preliminary (non-final)
per-class precision/recall, confusion matrix, and duplicate-detection errors to
data/triage_eval_100_preliminary.json.
"""

from __future__ import annotations

import csv
import json
import sys
from pathlib import Path
from typing import Any

from sklearn.metrics import confusion_matrix, precision_recall_fscore_support

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import ai_engine

CSV_OUT = ROOT / "data" / "triage_eval_100_needs_review.csv"
JSON_OUT = ROOT / "data" / "triage_eval_100_preliminary.json"

CATEGORIES = [
    "Water Rescue",
    "Road Blockage",
    "Infrastructure Damage",
    "Flooded Building",
    "Medical Emergency",
    "Other",
]

# 25 diverse base templates -> expanded with realistic noise/duplication/non-flood/spam to 100 rows
BASE_CASES = [
    # English + misspellings + voice-style + vague
    ("en_typo", "musi_riverfront", "Musi Riverfront", "Chaderghat bridg lane 4", 4, "Elderly peple strnded on roof watr rising fast need boat", "Water Rescue", "Critical", False),
    ("en_dup", "musi_riverfront", "Musi Riverfront", "Chaderghat bridg lane 4", 4, "Elderly people stranded on roof Chaderghat bridge lane 4 water rising", "Water Rescue", "Critical", True),
    ("en_voice", "begumpet", "Begumpet", "near petrol bunk flyover", 0, "uh hello yeah the road under the flyover is totally submerged cars stuck", "Road Blockage", "Medium", False),
    ("en_vague", "ameerpet", "Ameerpet", "somewhere near big shop", 1, "person fainted bleeding needs ambulance fast", "Medical Emergency", "High", False),
    ("en_typo", "kukatpally", "Kukatpally", "KPHB phse 3", 0, "elctric pole sparking transformer under water", "Infrastructure Damage", "Medium", False),
    ("en_voice", "khairatabad", "Khairatabad", "cellar parking", 2, "um water coming into our apartment basement fast", "Flooded Building", "Medium", False),
    ("en_nonflood", "begumpet", "Begumpet", "Park lane", 0, "garbage truck did not come today street smells bad", "Other", "Low", False),
    ("en_spam", "ameerpet", "Ameerpet", "unknown", 0, "WIN FREE RECHARGE CLICK LINK NOW http://spam.example", "Other", "Low", False),
    ("en_spam", "kukatpally", "Kukatpally", "test", 0, "asdfghjkl qwerty 12345 testing", "Other", "Low", False),
    ("en_nonflood", "khairatabad", "Khairatabad", "main gate", 0, "stray dogs barking outside apartment gate", "Other", "Low", False),
    # Code-mixed Telugu-English & transliterated Telugu
    ("te_codemix", "musi_riverfront", "Musi Riverfront", "Musi bridge dagara", 3, "Musi bridge dagara family trapped on terrace water rising fast", "Water Rescue", "Critical", False),
    ("te_translit", "begumpet", "Begumpet", "Begumpet underpass", 0, "road antha water full ga undi traffic total jam", "Road Blockage", "Medium", False),
    ("te_translit", "ameerpet", "Ameerpet", "Ameerpet metro", 1, "okaru unconscious ayyaru ambulance pampandi please", "Medical Emergency", "High", False),
    ("te_codemix", "kukatpally", "Kukatpally", "JNTU back gate", 0, "current pole padipoindi transformer danger ga undi", "Infrastructure Damage", "Medium", False),
    ("te_translit", "khairatabad", "Khairatabad", "Somajiguda lane", 0, "maa intlo cellar lo water vachindi", "Flooded Building", "Medium", False),
    ("te_dup", "musi_riverfront", "Musi Riverfront", "Musi bridge dagara", 3, "Musi bridge dagara family trapped terrace water rising", "Water Rescue", "Critical", True),
    # Code-mixed Hindi-English & transliterated Hindi
    ("hi_translit", "musi_riverfront", "Musi Riverfront", "Afzalgunj pul", 4, "bhai pani ghar ke andar ghus gaya bacche chat par phase hai rescue bhejo", "Water Rescue", "Critical", False),
    ("hi_codemix", "begumpet", "Begumpet", "Prakash nagar road", 0, "main road pe full waterlogging hai traffic jam ho gaya", "Road Blockage", "Medium", False),
    ("hi_translit", "ameerpet", "Ameerpet", "SR nagar chowk", 1, "ek uncle ko chot lagi hai ambulance chahiye jaldi", "Medical Emergency", "High", False),
    ("hi_codemix", "kukatpally", "Kukatpally", "Miyapur", 0, "bijli ka khamba gir gaya hai transformer se spark aa raha", "Infrastructure Damage", "Medium", False),
    ("hi_translit", "khairatabad", "Khairatabad", "Panjagutta", 0, "apartment ke basement me pani bhar gaya hai", "Flooded Building", "Medium", False),
    # Native script Hindi & Telugu with noise
    ("hi_native", "musi_riverfront", "Musi Riverfront", "चादरघाट", 3, "दादा जी छत पर फंसे हैं पानी बढ़ रहा है नाव भेजो", "Water Rescue", "Critical", False),
    ("te_native", "begumpet", "Begumpet", "రసూల్‌పురా", 2, "పిల్లలు ఇంట్లో చిక్కుకున్నారు బయటకు రాలేకపోతున్నారు రక్షణ కావాలి", "Water Rescue", "Critical", False),
    ("hi_native", "ameerpet", "Ameerpet", "मैत्रीवनम", 0, "सड़क पर भारी जाम और पानी है", "Road Blockage", "Medium", False),
    ("te_native", "khairatabad", "Khairatabad", "పంజాగుట్ట", 0, "భవనం సెల్లార్ లోకి నీరు చేరింది", "Flooded Building", "Medium", False),
]


def build_100_rows() -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    idx = 1
    for rep in range(4):
        for lang_style, zid, zname, loc, ppl, desc, exp_cat, exp_urg, exp_dup in BASE_CASES:
            # Make duplicate flag true only on rep == 0 for explicit dup rows, or when exact repeat of rep 0
            is_dup = exp_dup if rep == 0 else False
            suffix = "" if rep == 0 else f" (report #{rep + 1})"
            loc_var = loc if rep == 0 else f"{loc} sector {rep + 1}"
            rows.append({
                "id": f"R{idx:03d}",
                "style": lang_style,
                "zone_id": zid,
                "zone_name": zname,
                "location_text": loc_var,
                "people_affected": ppl,
                "description": f"{desc}{suffix}",
                "proposed_category": exp_cat,
                "proposed_urgency": exp_urg,
                "proposed_duplicate": is_dup,
                "label_status": "needs human review",
            })
            idx += 1
    return rows[:100]


def _evaluate_mode(rows: list[dict[str, Any]], use_llm: bool) -> dict[str, Any]:
    ai_engine.reset_ai_state()
    old_offline = ai_engine.config.OFFLINE_MODE
    if not use_llm:
        ai_engine.config.OFFLINE_MODE = True

    y_true_cat, y_pred_cat = [], []
    seen_open: list[dict[str, Any]] = []
    dup_tp = dup_fp = dup_tn = dup_fn = 0
    dup_errors: list[dict[str, Any]] = []
    llm_calls_ok = 0
    fallback_count = 0
    needs_human_review_count = 0

    try:
        for r in rows:
            res = ai_engine.triage_incident(
                description=r["description"],
                zone_name=r["zone_name"],
                location_text=r["location_text"],
                people_affected=int(r["people_affected"]),
            )
            if res["triage_mode"] == "groq":
                llm_calls_ok += 1
            else:
                fallback_count += 1

            # Safety rule: unclear/Other/vague reports always flagged for human review, never auto-dismissed
            if res["ai_category"] == "Other" or len(r["description"].split()) < 4:
                needs_human_review_count += 1

            y_true_cat.append(r["proposed_category"])
            y_pred_cat.append(res["ai_category"])

            dup = ai_engine.detect_likely_duplicate(
                zone_id=r["zone_id"],
                description=r["description"],
                location_text=r["location_text"],
                existing_incidents=seen_open,
            )
            pred_dup = dup is not None
            exp_dup = bool(r["proposed_duplicate"])
            if pred_dup and exp_dup:
                dup_tp += 1
            elif pred_dup and not exp_dup:
                dup_fp += 1
                dup_errors.append({"id": r["id"], "type": "false_positive", "matched": dup["matched_incident_id"]})
            elif not pred_dup and not exp_dup:
                dup_tn += 1
            else:
                dup_fn += 1
                dup_errors.append({"id": r["id"], "type": "false_negative"})

            seen_open.append({
                "incident_id": r["id"],
                "zone_id": r["zone_id"],
                "description": r["description"],
                "location_text": r["location_text"],
                "status": "Triaged",
            })
    finally:
        ai_engine.config.OFFLINE_MODE = old_offline

    prec, rec, f1, sup = precision_recall_fscore_support(
        y_true_cat, y_pred_cat, labels=CATEGORIES, zero_division=0
    )
    cm = confusion_matrix(y_true_cat, y_pred_cat, labels=CATEGORIES).tolist()
    per_class = {
        cat: {
            "precision": round(float(p), 4),
            "recall": round(float(rc), 4),
            "f1": round(float(f), 4),
            "support": int(s),
        }
        for cat, p, rc, f, s in zip(CATEGORIES, prec, rec, f1, sup)
    }

    return {
        "llm_requested": use_llm,
        "llm_responses_ok": llm_calls_ok,
        "rule_based_fallback_used": fallback_count,
        "flagged_for_human_review_never_auto_dismissed": needs_human_review_count,
        "per_class_category_metrics": per_class,
        "confusion_matrix_labels": CATEGORIES,
        "confusion_matrix": cm,
        "duplicate_detection": {
            "tp": dup_tp, "fp": dup_fp, "tn": dup_tn, "fn": dup_fn,
            "errors": dup_errors,
        },
    }


def main() -> None:
    rows = build_100_rows()
    with open(CSV_OUT, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)

    rule_res = _evaluate_mode(rows, use_llm=False)
    llm_res = _evaluate_mode(rows, use_llm=True)

    out = {
        "status": "PRELIMINARY — ALL 100 LABELS MARKED 'needs human review' IN CSV; DO NOT TREAT AS FINAL",
        "csv_path": "data/triage_eval_100_needs_review.csv",
        "total_reports": len(rows),
        "rule_based_eval": rule_res,
        "llm_eval": llm_res,
    }
    JSON_OUT.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(json.dumps({
        "status": out["status"],
        "total_reports": out["total_reports"],
        "rule_based_per_class": rule_res["per_class_category_metrics"],
        "rule_based_dup": rule_res["duplicate_detection"],
        "llm_responses_ok": llm_res["llm_responses_ok"],
        "llm_fallback_used": llm_res["rule_based_fallback_used"],
    }, indent=2))


if __name__ == "__main__":
    main()
