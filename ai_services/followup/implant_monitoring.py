"""Longitudinal Postoperative Implant & Recovery Monitoring (OI-FOLLOWUP-001).

Inspired by RAYLYTIC Image Lab longitudinal tracking.
IMPORTANT BOUNDARY: Tracks serial geometric alignment angles, proxy migration/wear deltas,
ROM, and PROMs for clinician review ONLY. Never emits an automated loosening or failure diagnosis.
"""

from __future__ import annotations

from typing import Any, Dict, List

from ai_services.common.constants import RESEARCH_DISCLAIMER

MODEL_ID_FOLLOWUP = "OI-FOLLOWUP-001"
MODEL_VERSION_FOLLOWUP = "1.0.0-longitudinal"


def analyze_implant_followup(
    visits: List[Dict[str, Any]],
    subject_code: str = "Subject",
    calibration_confirmed: bool = False,
) -> Dict[str, Any]:
    """Compute longitudinal component-angle, migration, JSW wear-proxy, ROM, and PROM trends."""
    if not visits:
        return {
            "model_id": MODEL_ID_FOLLOWUP,
            "model_version": MODEL_VERSION_FOLLOWUP,
            "subject_code": subject_code,
            "visit_count": 0,
            "timeline": [],
            "summary": {
                "status": "No follow-up visits recorded",
                "thresholds_status": "to be confirmed by clinician",
            },
            "comparability_warnings": [],
            "disclaimer": RESEARCH_DISCLAIMER,
        }

    ordered = sorted(visits, key=lambda v: float(v.get("postop_week", 0)))
    baseline = ordered[0]
    b_alpha = float(baseline.get("alpha_deg", 95.0))
    b_beta = float(baseline.get("beta_deg", 90.0))
    b_gamma = float(baseline.get("gamma_deg", 3.0))
    b_delta = float(baseline.get("delta_deg", 87.0))
    b_jsw = float(baseline.get("poly_jsw_mm", 5.2))
    b_rom = float(baseline.get("rom_deg", 95.0))

    timeline: List[Dict[str, Any]] = []
    warnings: List[str] = []
    if not calibration_confirmed:
        warnings.append(
            "Follow-up radiographs lack radiopaque marker confirmation; serial mm migration & wear values are illustrative."
        )

    max_migration = 0.0
    max_wear = 0.0
    for idx, v in enumerate(ordered):
        week = int(v.get("postop_week", 0))
        alpha = float(v.get("alpha_deg", b_alpha))
        beta = float(v.get("beta_deg", b_beta))
        gamma = float(v.get("gamma_deg", b_gamma))
        delta = float(v.get("delta_deg", b_delta))
        jsw = float(v.get("poly_jsw_mm", b_jsw))
        migration_mm = float(v.get("migration_mm", 0.0 if idx == 0 else round(abs(beta - b_beta) * 0.25 + 0.15, 2)))
        wear_delta_mm = round(max(0.0, b_jsw - jsw), 2)
        rom = float(v.get("rom_deg", b_rom))
        koos = v.get("koos_score")
        oks = v.get("oks_score")

        max_migration = max(max_migration, migration_mm)
        max_wear = max(max_wear, wear_delta_mm)

        angle_shift = max(abs(alpha - b_alpha), abs(beta - b_beta), abs(gamma - b_gamma), abs(delta - b_delta))
        review_flag = bool(angle_shift >= 2.0 or migration_mm >= 1.5 or wear_delta_mm >= 1.0)
        if review_flag:
            warnings.append(
                f"Week {week}: angular or positional delta observed (max angle shift {angle_shift:.1f}°, "
                f"proxy migration {migration_mm:.2f} mm) — flagged for clinician radiographic review."
            )

        timeline.append(
            {
                "id": v.get("id"),
                "visit_label": v.get("visit_label", f"Week {week}"),
                "postop_week": week,
                "component_angles": {
                    "alpha_coronal_femoral_deg": round(alpha, 1),
                    "beta_coronal_tibial_deg": round(beta, 1),
                    "gamma_sagittal_femoral_deg": round(gamma, 1),
                    "delta_sagittal_tibial_deg": round(delta, 1),
                },
                "delta_from_baseline": {
                    "alpha_delta_deg": round(alpha - b_alpha, 1),
                    "beta_delta_deg": round(beta - b_beta, 1),
                    "migration_mm": round(migration_mm, 2),
                    "poly_wear_proxy_mm": wear_delta_mm,
                },
                "poly_jsw_mm": round(jsw, 2),
                "rom_deg": round(rom, 1),
                "proms": {
                    "koos_score": round(float(koos), 1) if koos is not None else None,
                    "oks_score": round(float(oks), 1) if oks is not None else None,
                },
                "review_attention_flag": review_flag,
                "clinician_notes": v.get("clinician_notes", ""),
            }
        )

    latest = timeline[-1]
    return {
        "model_id": MODEL_ID_FOLLOWUP,
        "model_version": MODEL_VERSION_FOLLOWUP,
        "subject_code": subject_code,
        "visit_count": len(timeline),
        "timeline": timeline,
        "summary": {
            "latest_visit_label": latest["visit_label"],
            "latest_rom_deg": latest["rom_deg"],
            "rom_gain_since_baseline_deg": round(latest["rom_deg"] - b_rom, 1),
            "max_proxy_migration_mm": round(max_migration, 2),
            "cumulative_wear_proxy_mm": round(max_wear, 2),
            "latest_koos": latest["proms"]["koos_score"],
            "latest_oks": latest["proms"]["oks_score"],
            "thresholds_status": "to be confirmed by clinician",
            "clinical_note": "Trends shown are geometric/PRO summaries for clinician review; never an automated failure diagnosis.",
        },
        "comparability_warnings": list(dict.fromkeys(warnings)),
        "disclaimer": RESEARCH_DISCLAIMER,
    }
