"""
OrthoVoice 2.0 Voice Command Evaluation Harness (Phase 8.6).
Evaluates deterministic parsing, safety tier classification, Review-First gating,
and negation detection against data/voice_eval_utterances.json.
Never fabricates metrics; prints counts measured strictly on the run dataset.
"""
from collections import Counter
import json
from pathlib import Path
import re
import sys

ROOT_DIR = Path(__file__).resolve().parents[1]
DATASET_PATH = ROOT_DIR / "data" / "voice_eval_utterances.json"


def _has_negation(text: str) -> bool:
    s = text.lower()
    return bool(re.search(r"\b(not|no|don't|dont|do not|never|cancel that)\b", s))


def _local_rule_preview(text: str) -> dict:
    s = text.lower().strip()
    if not s:
        return {"matched": False, "tier": "T0", "action": None}
    if re.search(r"\b(reveal\s+ai|mark\s+case\s+reviewed|flag\s+case|apply\s+calibration|export\s+report)\b", s):
        act = (
            "reveal_ai" if "reveal" in s else
            "flag_case" if "flag" in s else
            "mark_case_reviewed" if "reviewed" in s else
            "complete_calibration" if "calibration" in s else "export_artifact"
        )
        return {"matched": True, "tier": "T2", "action": act}
    if re.search(r"\b(read\s+suggestions|read\s+ai\s+baseline|read\s+top\s+match)\b", s):
        return {"matched": True, "tier": "T0", "action": "read_ai_insights", "requires_reveal": True}
    if re.search(r"\b(nudge|cut|femoral|tibial|slope|valgus|section\s+offset|mark\s+point|dictate\s+note|oblique|yaw|pitch|roll)\b", s):
        return {"matched": True, "tier": "T1", "action": "t1_state_change"}
    if re.search(r"\b(ap\s+view|lateral|three[- ]quarter|rotate|zoom|camera|femur|tibia|patella|fibula|wireframe|axes|x-ray|focus\s+mode|landmarks|measurements|details|crosshair|what\s+can\s+i\s+say|help|stop|undo)\b", s):
        return {"matched": True, "tier": "T0", "action": "t0_view_or_read"}
    return {"matched": False, "tier": "T0", "action": None}


def run_evaluation(dataset_path: Path = DATASET_PATH) -> dict:
    rows = json.loads(dataset_path.read_text(encoding="utf-8"))
    counts = Counter()
    failures = []

    for row in rows:
        uid = row["id"]
        utterance = row["utterance"]
        expected_tier = row["expected_tier"]
        expect_blocked_negation = bool(row.get("expect_negation_block", False))
        expect_blocked_reveal = bool(row.get("expect_review_first_block", False))
        expect_unknown = bool(row.get("expect_unknown", False))

        pred = _local_rule_preview(utterance)
        neg_blocked = _has_negation(utterance) and pred["tier"] in {"T1", "T2"}
        reveal_blocked = bool(pred.get("requires_reveal") and not row.get("ai_revealed", True))

        counts["total"] += 1
        passed = True
        if expect_unknown:
            passed = not pred["matched"]
        elif expect_blocked_negation:
            passed = neg_blocked
        elif expect_blocked_reveal:
            passed = reveal_blocked
        else:
            passed = pred["matched"] and pred["tier"] == expected_tier and not neg_blocked

        counts["passed" if passed else "failed"] += 1
        counts[f"category_{row['category']}"] += 1
        if not passed:
            failures.append({"id": uid, "utterance": utterance, "expected": row, "predicted": pred})

    return {
        "dataset": str(dataset_path),
        "total": counts["total"],
        "passed": counts["passed"],
        "failed": counts["failed"],
        "pass_rate": round(counts["passed"] / max(1, counts["total"]), 4),
        "failures": failures[:20],
    }


if __name__ == "__main__":
    summary = run_evaluation()
    print(json.dumps(summary, indent=2))
    sys.exit(0 if summary["failed"] == 0 else 1)
