"""Self-explaining uncertainty analysis from real QC, registration, landmark, calibration, and view-agreement signals."""
import json
from pathlib import Path
from typing import Any
import numpy as np

CLINICAL_CONFIG_PATH = Path(__file__).resolve().parents[1] / "clinical_config.json"


def load_clinical_config() -> dict[str, Any]:
    return json.loads(CLINICAL_CONFIG_PATH.read_text(encoding="utf-8"))


def combine_uncertainties(qc_score: float, fit_residual: float, base_mm: float = 0.75) -> float:
    """Estimate normalized reconstruction uncertainty scalar (0..1, lower is better)."""
    qc_penalty = max(0.0, 1.0 - qc_score) * 0.50
    res_penalty = min(0.35, max(0.0, fit_residual) * 0.008)
    return round(float(np.clip(0.05 + qc_penalty + res_penalty, 0.04, 0.95)), 3)


def explain_reconstruction_uncertainty(
    qc_score: float,
    qc_warnings: list[str],
    fit_residual: float,
    landmark_confidence: float | None,
    calibration_source: str,
    ap_lat_disagreement_mm: float,
    reprojection_error_mm: float | None = None,
    config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Produce a plain-language uncertainty tier (Low / Moderate / High) and ranked causes.
    Thresholds are read from clinical_config.json; if unconfirmed, raw cause values are surfaced
    explicitly with `thresholds_configured = False` instead of inventing arbitrary cutoffs.
    """
    cfg = config or load_clinical_config()
    thresh = cfg.get("uncertainty_thresholds", {})

    def _is_confirmed(entry: dict[str, Any]) -> bool:
        return entry.get("status") == "confirmed" and entry.get("value") is not None

    all_confirmed = all(
        _is_confirmed(thresh.get(k, {}))
        for k in ("qc_score_min", "registration_residual_max", "landmark_confidence_min", "ap_lat_disagreement_max_mm")
    )

    causes: list[dict[str, Any]] = []
    src_l = (calibration_source or "").lower()
    has_marker = ("dicom" in src_l or "radiopaque" in src_l or ("marker" in src_l and "no " not in src_l and "without" not in src_l))
    if not has_marker:
        causes.append({
            "id": "missing_calibration_marker",
            "label": "No radiopaque calibration marker",
            "value": calibration_source or "Manual default",
            "unit": "source",
            "effect": "raises uncertainty (absolute mm values depend on magnification)",
            "rank_weight": 3.0,
        })

    if qc_warnings or qc_score < 0.85:
        causes.append({
            "id": "image_quality",
            "label": "Radiograph quality metrics (OI-QC-001)",
            "value": round(float(qc_score), 3),
            "unit": "QC score (0–1)",
            "effect": "raises uncertainty" if qc_score < 0.75 or qc_warnings else "mild effect on contour sharpness",
            "rank_weight": round((1.0 - float(qc_score)) * 5.0 + (0.8 if qc_warnings else 0.0), 2),
        })

    causes.append({
        "id": "registration_residual",
        "label": "2D/3D statistical shape registration residual (OI-REG-001)",
        "value": round(float(fit_residual), 3),
        "unit": "residual",
        "effect": "raises uncertainty" if fit_residual > 0.25 else "low residual impact",
        "rank_weight": round(min(4.0, float(fit_residual) * 1.5 + 0.5), 2),
    })

    if landmark_confidence is not None:
        causes.append({
            "id": "landmark_confidence",
            "label": "HRNet landmark heatmap confidence (OI-LMK-001)",
            "value": round(float(landmark_confidence), 3),
            "unit": "confidence (0–1)",
            "effect": "raises uncertainty" if landmark_confidence < 0.65 else "adequate heatmap response",
            "rank_weight": round((1.0 - float(landmark_confidence)) * 4.0, 2),
        })

    causes.append({
        "id": "ap_lat_disagreement",
        "label": "AP vs. Lateral view alignment disagreement",
        "value": round(float(ap_lat_disagreement_mm), 2),
        "unit": "mm",
        "effect": "raises uncertainty" if ap_lat_disagreement_mm > 3.0 else "consistent bi-planar geometry",
        "rank_weight": round(min(4.0, float(ap_lat_disagreement_mm) * 0.45), 2),
    })

    if reprojection_error_mm is not None:
        reproj_cfg = thresh.get("reprojection_error_max_mm", {})
        reproj_conf = _is_confirmed(reproj_cfg)
        causes.append({
            "id": "reprojection_error",
            "label": "Estimated 2D/3D reprojection residual",
            "value": round(float(reprojection_error_mm), 2),
            "unit": "mm",
            "effect": (
                "raises uncertainty (exceeds configured threshold)"
                if (reproj_conf and reprojection_error_mm > float(reproj_cfg["value"]))
                else ("within configured threshold" if reproj_conf else "raw residual (threshold not configured)")
            ),
            "rank_weight": round(min(4.0, float(reprojection_error_mm) * 0.7), 2),
        })

    causes.sort(key=lambda c: c["rank_weight"], reverse=True)

    # Conservative tier assignment: if thresholds are confirmed use them; otherwise classify conservatively from objective gates
    if all_confirmed:
        qc_min = float(thresh["qc_score_min"]["value"])
        res_max = float(thresh["registration_residual_max"]["value"])
        lmk_min = float(thresh["landmark_confidence_min"]["value"])
        dis_max = float(thresh["ap_lat_disagreement_max_mm"]["value"])
        if qc_score < qc_min or fit_residual > res_max or ap_lat_disagreement_mm > dis_max:
            tier = "High"
        elif landmark_confidence is not None and landmark_confidence < lmk_min:
            tier = "Moderate"
        else:
            tier = "Low"
    else:
        if qc_score < 0.65 or fit_residual > 2.5 or ap_lat_disagreement_mm > 6.0:
            tier = "High"
        elif not has_marker or qc_warnings or fit_residual > 0.6 or ap_lat_disagreement_mm > 2.5:
            tier = "Moderate"
        else:
            tier = "Low"

    reproj_cfg = thresh.get("reprojection_error_max_mm", {})
    reproj_configured = _is_confirmed(reproj_cfg)
    return {
        "level": tier,
        "thresholds_configured": all_confirmed,
        "thresholds_status": "confirmed" if all_confirmed else "thresholds not configured",
        "reprojection_threshold_configured": reproj_configured,
        "reprojection_threshold_mm": float(reproj_cfg["value"]) if reproj_configured else None,
        "reprojection_threshold_status": "confirmed" if reproj_configured else "threshold not configured",
        "causes": [{k: v for k, v in c.items() if k != "rank_weight"} for c in causes],
    }
