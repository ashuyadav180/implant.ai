"""OI-ANAT-001: 3D anatomical landmark extraction in Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)."""
from typing import Any
import numpy as np

from ai_services.reconstruction.statistical_shape_model.ssm import KneeSSMParameters


MODEL_ID = "OI-ANAT-001"
MODEL_VERSION = "1.1.0-ras"


def extract_3d_landmarks(params: KneeSSMParameters, side: str = "Left Knee") -> list[dict[str, Any]]:
    """Compute anatomical 3D landmark coordinates in Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)."""
    half_ml = params.femoral_ml_width_mm * 0.5
    half_ap = params.femoral_ap_depth_mm * 0.5
    half_tib = params.tibial_ml_width_mm * 0.5
    # In Standard RAS, for Left Knee medial is +X (Right) and lateral is -X (Left)
    med_sign = 1.0 if "Left" in side else -1.0
    lat_sign = -med_sign
    tilt_rad = np.radians(180.0 - params.knee_alignment_deg) * lat_sign * 0.65
    f_prox_x = float(np.sin(tilt_rad) * 110.0)

    landmarks = [
        {"code": "FSP", "name": "Femoral Shaft Proximal", "x": round(f_prox_x, 2), "y": 0.0, "z": 114.0, "confidence": 0.94},
        {"code": "FDC", "name": "Femoral Distal Center", "x": 0.0, "y": -5.0, "z": 4.0, "confidence": 0.95},
        {"code": "MFC", "name": "Medial Femoral Condyle", "x": round(med_sign * half_ml, 2), "y": -7.5, "z": 7.5, "confidence": 0.93},
        {"code": "LFC", "name": "Lateral Femoral Condyle", "x": round(lat_sign * half_ml, 2), "y": -7.5, "z": 8.0, "confidence": 0.93},
        {"code": "AFC", "name": "Anterior Femoral Cortex", "x": 0.0, "y": round(half_ap - 7.5, 2), "z": 14.0, "confidence": 0.91},
        {"code": "PMC", "name": "Posterior Medial Condyle", "x": round(med_sign * half_ml * 0.55, 2), "y": round(-half_ap - 7.5, 2), "z": 10.0, "confidence": 0.90},
        {"code": "TPC", "name": "Tibial Plateau Center", "x": 0.0, "y": -2.0, "z": round(-params.joint_space_mm, 2), "confidence": 0.95},
        {"code": "MTP", "name": "Medial Tibial Plateau", "x": round(med_sign * half_tib, 2), "y": -2.0, "z": round(-params.joint_space_mm - 0.8, 2), "confidence": 0.92},
        {"code": "LTP", "name": "Lateral Tibial Plateau", "x": round(lat_sign * half_tib, 2), "y": -2.0, "z": round(-params.joint_space_mm - 0.5, 2), "confidence": 0.92},
        {"code": "TSD", "name": "Tibial Shaft Distal", "x": 0.0, "y": 0.0, "z": -114.0, "confidence": 0.94},
    ]

    for item in landmarks:
        item["coordinate_system"] = "Standard-RAS-mm"
        item["source"] = "AI"
        item["model_version"] = f"{MODEL_ID}@{MODEL_VERSION}"
        item["reviewer_status"] = "Pending"
    return landmarks
