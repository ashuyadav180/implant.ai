"""OI-REG-001: Bi-planar 2D-to-3D statistical shape registration using SciPy optimization."""
from typing import Any
import numpy as np
from scipy.optimize import minimize

from ai_services.reconstruction.statistical_shape_model.ssm import KneeSSMParameters, MEAN_PARAMS


MODEL_ID = "OI-REG-001"
MODEL_VERSION = "1.0.0"


def fit_ssm_to_radiographs(
    ap_landmarks: dict[str, Any],
    lat_landmarks: dict[str, Any],
    calibration_mm_per_px: float = 0.22,
    ap_scale: float = 1.0,
    lat_scale: float = 1.0,
) -> dict[str, Any]:
    """Optimize 3D SSM shape parameters to match AP & Lateral radiographic widths/depths/axes."""
    # Convert 2D normalized-canvas pixel spans back to original pixel spans and then mm
    eff_ap_mm_per_px = calibration_mm_per_px / max(ap_scale, 0.1)
    eff_lat_mm_per_px = calibration_mm_per_px / max(lat_scale, 0.1)

    obs_femur_ml = float(np.clip(ap_landmarks["femur_width_px"] * eff_ap_mm_per_px, 58.0, 92.0))
    obs_tibia_ml = float(np.clip(ap_landmarks["tibia_width_px"] * eff_ap_mm_per_px, 56.0, 90.0))
    obs_femur_ap = float(np.clip(lat_landmarks["femur_width_px"] * eff_lat_mm_per_px, 52.0, 84.0))

    # Compute 2D AP alignment angle between femoral and tibial shaft axes
    kp = ap_landmarks["keypoints_2d"]
    f_vec = np.array(kp["femur_shaft_prox"]) - np.array(kp["femur_distal_center"])
    t_vec = np.array(kp["tibia_shaft_dist"]) - np.array(kp["tibia_prox_center"])
    n1, n2 = np.linalg.norm(f_vec), np.linalg.norm(t_vec)
    if n1 > 1e-5 and n2 > 1e-5:
        cos_a = float(np.clip(np.dot(f_vec, t_vec) / (n1 * n2), -1.0, 1.0))
        obs_align = float(np.degrees(np.arccos(cos_a)))
        obs_align = float(np.clip(obs_align, 166.0, 184.0))
    else:
        obs_align = MEAN_PARAMS["knee_alignment_deg"]

    # Regularized least-squares optimization blending image evidence with SSM population prior
    prior = np.array([
        MEAN_PARAMS["femoral_ml_width_mm"],
        MEAN_PARAMS["femoral_ap_depth_mm"],
        MEAN_PARAMS["tibial_ml_width_mm"],
        obs_align,
    ])
    observed = np.array([obs_femur_ml, obs_femur_ap, obs_tibia_ml, obs_align])

    def objective(x: np.ndarray) -> float:
        data_term = np.sum(((x - observed) / np.array([2.5, 2.5, 2.5, 1.2])) ** 2)
        prior_term = 0.25 * np.sum(((x - prior) / np.array([5.5, 5.0, 5.5, 3.0])) ** 2)
        return float(data_term + prior_term)

    res = minimize(objective, prior, method="L-BFGS-B", bounds=[(58, 92), (52, 84), (56, 90), (166, 184)])
    f_ml, f_ap, t_ml, align_deg = [round(float(v), 1) for v in res.x]
    t_ap = round(float(f_ap * 0.748), 1)

    ssm_params = KneeSSMParameters(
        femoral_ml_width_mm=f_ml,
        femoral_ap_depth_mm=f_ap,
        tibial_ml_width_mm=t_ml,
        tibial_ap_depth_mm=t_ap,
        knee_alignment_deg=align_deg,
        joint_space_mm=4.4,
        shape_modes=[
            round((f_ml - MEAN_PARAMS["femoral_ml_width_mm"]) / 5.5, 3),
            round((f_ap - MEAN_PARAMS["femoral_ap_depth_mm"]) / 5.0, 3),
            round((t_ml - MEAN_PARAMS["tibial_ml_width_mm"]) / 5.5, 3),
        ],
    )

    return {
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "ssm_parameters": ssm_params,
        "fit_residual": round(float(res.fun), 4),
        "observed_2d_mm": {
            "femoral_ml_width_mm": round(obs_femur_ml, 1),
            "femoral_ap_depth_mm": round(obs_femur_ap, 1),
            "tibial_ml_width_mm": round(obs_tibia_ml, 1),
            "knee_alignment_deg": round(obs_align, 1),
        },
    }
