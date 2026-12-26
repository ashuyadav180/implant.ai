"""Surgical Planning Studio (OI-IMPLANT+, OI-BALANCE-001, OI-PLANNER-001, OI-REGSIM-001).

Combines Formus-inspired implant overhang/coverage analysis, Mako-inspired geometric gap simulation,
ROSA-inspired personalised alignment strategies (Mechanical / Kinematic / Functional), and
CORI-inspired Kabsch SVD + ICP 3D registration simulation.

STRICT RESEARCH BOUNDARY: All outputs are illustrative geometric estimates for clinician review,
NOT autonomous surgical plans or validated soft-tissue force models.
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional

import numpy as np
from scipy.spatial import cKDTree

from ai_services.common.constants import RESEARCH_DISCLAIMER

MODEL_ID_IMPLANT_PLUS = "OI-IMPLANT+"
MODEL_ID_BALANCE = "OI-BALANCE-001"
MODEL_ID_PLANNER = "OI-PLANNER-001"
MODEL_ID_REGSIM = "OI-REGSIM-001"


def evaluate_implant_coverage(
    anatomy: Dict[str, Any],
    candidate: Dict[str, Any],
    component_rotation_deg: float = 0.0,
) -> Dict[str, Any]:
    """Formus-inspired dimensional overhang, underhang, and coverage evaluation."""
    fem_ap = float(anatomy.get("femur_depth") or 67.8)
    fem_ml = float(anatomy.get("femur_width") or 74.8)
    tib_ml = float(anatomy.get("tibia_width") or 73.2)

    cand_ap = float(candidate.get("femoral_ap_depth_mm") or fem_ap)
    cand_ml = float(candidate.get("femoral_ml_width_mm") or fem_ml)
    cand_tib = float(candidate.get("tibial_ml_width_mm") or tib_ml)

    # Projection effect of axial rotation on effective ML/AP footprint
    rad = math.radians(abs(component_rotation_deg))
    eff_ap = cand_ap * math.cos(rad) + cand_ml * 0.12 * math.sin(rad)
    eff_ml = cand_ml * math.cos(rad) + cand_ap * 0.12 * math.sin(rad)

    fem_ml_diff = round(eff_ml - fem_ml, 2)
    fem_ap_diff = round(eff_ap - fem_ap, 2)
    tib_ml_diff = round(cand_tib - tib_ml, 2)

    medial_overhang_mm = round(max(0.0, fem_ml_diff * 0.55), 2)
    lateral_overhang_mm = round(max(0.0, fem_ml_diff * 0.45), 2)
    ap_notching_risk_mm = round(max(0.0, fem_ap - eff_ap), 2)

    fem_coverage_pct = round(float(np.clip(min(eff_ml / max(fem_ml, 1.0), 1.05) * 100.0, 72.0, 105.0)), 1)
    tib_coverage_pct = round(float(np.clip(min(cand_tib / max(tib_ml, 1.0), 1.05) * 100.0, 72.0, 105.0)), 1)

    flags: List[str] = []
    if max(medial_overhang_mm, lateral_overhang_mm) > 2.0:
        flags.append(f"Potential ML overhang ({max(medial_overhang_mm, lateral_overhang_mm):.1f} mm > 2.0 mm review threshold)")
    if ap_notching_risk_mm > 2.5:
        flags.append(f"AP under-sizing ({ap_notching_risk_mm:.1f} mm) — check anterior notching risk")
    if abs(tib_ml_diff) > 2.5:
        flags.append(f"Tibial plateau ML delta {tib_ml_diff:+.1f} mm")

    return {
        "model_id": MODEL_ID_IMPLANT_PLUS,
        "component_id": candidate.get("component_id") or f"{candidate.get('product_family', 'Implant')} {candidate.get('size_label', '')}".strip(),
        "femoral_ml_diff_mm": fem_ml_diff,
        "femoral_ap_diff_mm": fem_ap_diff,
        "tibial_ml_diff_mm": tib_ml_diff,
        "medial_overhang_mm": medial_overhang_mm,
        "lateral_overhang_mm": lateral_overhang_mm,
        "anterior_notching_risk_mm": ap_notching_risk_mm,
        "femoral_coverage_pct": fem_coverage_pct,
        "tibial_coverage_pct": tib_coverage_pct,
        "component_rotation_deg": round(component_rotation_deg, 1),
        "warnings": flags,
        "catalogue_status": candidate.get("verification_status", "Illustrative"),
        "disclaimer": RESEARCH_DISCLAIMER,
    }


def simulate_joint_balance(
    anatomy: Dict[str, Any],
    plan_params: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Mako-inspired multi-angle geometric joint gap simulator at 0, 30, 60, and 90 degrees.

    IMPORTANT: Models geometric bone-cut space deltas ONLY. Soft-tissue laxity,
    ligament stiffness, and dynamic PCL/collateral tension are NOT validated.
    """
    p = plan_params or {}
    fem_distal_cut = float(p.get("femoral_distal_cut_mm", 9.0))
    tib_prox_cut = float(p.get("tibial_proximal_cut_mm", 8.0))
    fem_varus_valgus = float(p.get("femoral_coronal_deg", 0.0))  # + valgus, - varus
    tib_varus_valgus = float(p.get("tibial_coronal_deg", 0.0))    # + valgus, - varus
    tib_slope_deg = float(p.get("tibial_slope_deg", 3.0))
    fem_ext_rot_deg = float(p.get("femoral_rotation_deg", 3.0))  # external rotation lifts lateral flexion gap / tightens medial? Actually ext rot reduces lateral flexion space slightly

    implant_thickness_mm = float(p.get("implant_insert_mm", 19.0))
    baseline_align = float(anatomy.get("knee_alignment_deg") or 178.4)
    native_varus_bias = (180.0 - baseline_align) * 0.45  # varus knee is tighter medially in extension

    angles = [0, 30, 60, 90]
    gaps: List[Dict[str, Any]] = []

    for ang in angles:
        flex_w = ang / 90.0  # 0 in full extension, 1 in 90 deg flexion
        # Bone space created by distal femur (affects extension) + posterior condyle (9.5mm baseline at 90 deg) + tibia cut (all angles)
        extension_space = fem_distal_cut * (1.0 - 0.65 * flex_w) + 9.5 * (0.65 * flex_w) + tib_prox_cut
        slope_effect = (tib_slope_deg - 3.0) * 0.42 * flex_w

        # Coronal tilt lever (~35 mm half-plateau width -> sin(1 deg) ~ 0.61 mm per compartment)
        ext_tilt_mm = (fem_varus_valgus + tib_varus_valgus) * 0.61
        flex_rot_mm = (fem_ext_rot_deg - 3.0) * 0.55

        medial_total = extension_space + slope_effect - (native_varus_bias * 0.6) - ext_tilt_mm * (1.0 - flex_w) + flex_rot_mm * flex_w
        lateral_total = extension_space + slope_effect + (native_varus_bias * 0.5) + ext_tilt_mm * (1.0 - flex_w) - flex_rot_mm * flex_w

        # Remaining laxity/gap relative to standard component composite thickness (for display around ~18-22 mm total gap)
        medial_gap = round(float(np.clip(medial_total + (19.0 - implant_thickness_mm) + 2.0, 12.0, 28.0)), 1)
        lateral_gap = round(float(np.clip(lateral_total + (19.0 - implant_thickness_mm) + 2.0, 12.0, 28.0)), 1)
        imbalance = round(lateral_gap - medial_gap, 1)

        gaps.append(
            {
                "flexion_deg": ang,
                "medial_gap_mm": medial_gap,
                "lateral_gap_mm": lateral_gap,
                "imbalance_mm": imbalance,
                "balanced_within_1_5mm": abs(imbalance) <= 1.5,
            }
        )

    ext_avg = 0.5 * (gaps[0]["medial_gap_mm"] + gaps[0]["lateral_gap_mm"])
    flex_avg = 0.5 * (gaps[-1]["medial_gap_mm"] + gaps[-1]["lateral_gap_mm"])

    return {
        "model_id": MODEL_ID_BALANCE,
        "model_version": "1.0.0-geometric",
        "plan_parameters": {
            "femoral_distal_cut_mm": round(fem_distal_cut, 1),
            "tibial_proximal_cut_mm": round(tib_prox_cut, 1),
            "femoral_coronal_deg": round(fem_varus_valgus, 1),
            "tibial_coronal_deg": round(tib_varus_valgus, 1),
            "tibial_slope_deg": round(tib_slope_deg, 1),
            "femoral_rotation_deg": round(fem_ext_rot_deg, 1),
            "implant_insert_mm": round(implant_thickness_mm, 1),
        },
        "gaps": gaps,
        "extension_flexion_delta_mm": round(flex_avg - ext_avg, 1),
        "predicted_postop_hka_deg": round(180.0 + fem_varus_valgus + tib_varus_valgus, 1),
        "notice": "Illustrative geometric gap simulation — NOT validated ligament tension.",
        "disclaimer": RESEARCH_DISCLAIMER,
    }


def build_strategy_plan(
    anatomy: Dict[str, Any],
    philosophy: str = "Mechanical",
    surgeon_profile: Optional[Dict[str, Any]] = None,
    overrides: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """ROSA-inspired personalised alignment strategy engine (Mechanical vs Kinematic vs Functional)."""
    prof = surgeon_profile or {}
    ov = overrides or {}
    ldfa = float(anatomy.get("ldfa_deg") or 87.2)
    mpta = float(anatomy.get("mpta_deg") or 87.4)
    native_ahka = mpta - ldfa

    phil_norm = philosophy.strip().lower()
    if phil_norm == "kinematic":
        # Follow constitutional joint line (bounded conservatively for illustrative preview)
        fem_coronal = round(float(np.clip(90.0 - ldfa, -3.5, 3.5)), 1)
        tib_coronal = round(float(np.clip(mpta - 90.0, -3.5, 3.5)), 1)
        fem_rot = 0.0
        rationale = "Restores constitutional pre-arthritic joint-line obliquity (aHKA-guided illustrative parameters)."
    elif phil_norm == "functional":
        fem_coronal = round(float(np.clip((90.0 - ldfa) * 0.5, -2.5, 2.5)), 1)
        tib_coronal = round(float(np.clip((mpta - 90.0) * 0.5, -2.5, 2.5)), 1)
        fem_rot = 2.0
        rationale = "Blends bone-cut orientation with geometric gap symmetry across extension and 90° flexion."
    else:
        philosophy = "Mechanical"
        fem_coronal = 0.0
        tib_coronal = 0.0
        fem_rot = float(prof.get("default_femoral_rotation_deg", 3.0))
        rationale = "Perpendicular to mechanical axes (neutral 180° HKA target)."

    plan_params = {
        "femoral_distal_cut_mm": float(ov.get("femoral_distal_cut_mm", prof.get("default_femoral_cut_mm", 9.0))),
        "tibial_proximal_cut_mm": float(ov.get("tibial_proximal_cut_mm", prof.get("default_tibial_cut_mm", 8.0))),
        "femoral_coronal_deg": float(ov.get("femoral_coronal_deg", fem_coronal)),
        "tibial_coronal_deg": float(ov.get("tibial_coronal_deg", tib_coronal)),
        "tibial_slope_deg": float(ov.get("tibial_slope_deg", prof.get("default_tibial_slope_deg", 3.0))),
        "femoral_rotation_deg": float(ov.get("femoral_rotation_deg", fem_rot)),
        "implant_insert_mm": float(ov.get("implant_insert_mm", 19.0)),
    }

    balance_preview = simulate_joint_balance(anatomy, plan_params)
    return {
        "model_id": MODEL_ID_PLANNER,
        "philosophy": philosophy.title(),
        "rationale": rationale,
        "native_ahka_deg": round(native_ahka, 1),
        "plan_parameters": balance_preview["plan_parameters"],
        "predicted_postop_hka_deg": balance_preview["predicted_postop_hka_deg"],
        "gaps": balance_preview["gaps"],
        "extension_flexion_delta_mm": balance_preview["extension_flexion_delta_mm"],
        "requires_clinician_signoff": True,
        "disclaimer": RESEARCH_DISCLAIMER,
    }


def _kabsch_rigid(P: np.ndarray, Q: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Solve R, t minimizing || (P @ R.T + t) - Q ||_F using SVD (Kabsch algorithm)."""
    p_mean = P.mean(axis=0)
    q_mean = Q.mean(axis=0)
    P_c = P - p_mean
    Q_c = Q - q_mean
    H = P_c.T @ Q_c
    U, _, Vt = np.linalg.svd(H)
    R = Vt.T @ U.T
    if np.linalg.det(R) < 0:
        Vt[-1, :] *= -1
        R = Vt.T @ U.T
    t = q_mean - (R @ p_mean)
    return R, t


def run_kabsch_icp_registration(
    landmarks: List[Dict[str, Any]],
    noise_mm: float = 0.45,
    max_iters: int = 20,
    seed: int = 42,
) -> Dict[str, Any]:
    """CORI-inspired virtual 3D bone registration using Kabsch SVD + Iterative Closest Point (ICP).

    Simulates registering simulated intra-op surface/landmark probes against pre-op Knee-RAS-mm
    reference landmarks and returns real mathematical 4x4 transform, FRE/TRE RMSE, and per-point residuals.
    """
    pts: List[List[float]] = []
    codes: List[str] = []
    for lm in landmarks:
        codes.append(str(lm.get("code", f"LM{len(codes)+1}")))
        pts.append([float(lm.get("x", 0.0)), float(lm.get("y", 0.0)), float(lm.get("z", 0.0))])

    if len(pts) < 4:
        # Fallback anatomical fiducial cloud if fewer than 4 points supplied
        codes = ["FSP", "MFC", "LFC", "MTP", "LTP", "TSD"]
        pts = [
            [0.0, 2.0, 75.0],
            [-26.0, 4.0, 6.0],
            [26.0, 2.0, 7.0],
            [-24.0, 1.0, -4.0],
            [25.0, 0.0, -4.0],
            [0.0, -2.0, -78.0],
        ]

    preop = np.asarray(pts, dtype=float)
    rng = np.random.default_rng(seed)

    # Apply a known synthetic intra-op probe rigid pose + acquisition noise
    rx, ry, rz = np.radians([4.5, -6.2, 8.1])
    Rx = np.array([[1, 0, 0], [0, math.cos(rx), -math.sin(rx)], [0, math.sin(rx), math.cos(rx)]])
    Ry = np.array([[math.cos(ry), 0, math.sin(ry)], [0, 1, 0], [-math.sin(ry), 0, math.cos(ry)]])
    Rz = np.array([[math.cos(rz), -math.sin(rz), 0], [math.sin(rz), math.cos(rz), 0], [0, 0, 1]])
    R_true = Rz @ Ry @ Rx
    t_true = np.array([12.5, -8.0, 5.4])

    intraop_probe = (preop @ R_true.T) + t_true + rng.normal(0.0, max(0.0, float(noise_mm)), size=preop.shape)

    # Step 1: Initial coarse Kabsch SVD alignment on paired anatomical fiducials
    R_est, t_est = _kabsch_rigid(intraop_probe, preop)
    aligned = (intraop_probe @ R_est.T) + t_est

    # Step 2: ICP refinement loop using cKDTree nearest-neighbor correspondences
    tree = cKDTree(preop)
    convergence_history: List[float] = []
    for _ in range(max(1, int(max_iters))):
        dists, indices = tree.query(aligned)
        rmse_step = float(np.sqrt(np.mean(dists**2)))
        convergence_history.append(round(rmse_step, 4))
        matched_targets = preop[indices]
        R_delta, t_delta = _kabsch_rigid(aligned, matched_targets)
        aligned = (aligned @ R_delta.T) + t_delta
        R_est = R_delta @ R_est
        t_est = (R_delta @ t_est) + t_delta
        if len(convergence_history) > 1 and abs(convergence_history[-1] - convergence_history[-2]) < 1e-5:
            break

    per_point_err = np.linalg.norm(aligned - preop, axis=1)
    fre_rmse_mm = round(float(np.sqrt(np.mean(per_point_err**2))), 3)
    max_err_mm = round(float(np.max(per_point_err)), 3)

    # Build 4x4 homogeneous matrix
    mat4 = np.eye(4, dtype=float)
    mat4[:3, :3] = R_est
    mat4[:3, 3] = t_est

    landmark_residuals = [
        {
            "code": codes[i],
            "error_mm": round(float(per_point_err[i]), 3),
            "within_1_5mm": bool(per_point_err[i] <= 1.5),
        }
        for i in range(len(codes))
    ]

    # Simulated bone resection deviation check based on registration error
    cut_depth_deviation_mm = round(fre_rmse_mm * 0.68, 2)
    cut_angle_deviation_deg = round(fre_rmse_mm * 0.45, 2)

    return {
        "model_id": MODEL_ID_REGSIM,
        "model_version": "1.0.0-kabsch-icp",
        "method": "Kabsch SVD Coarse Alignment + cKDTree Iterative Closest Point (ICP)",
        "point_count": len(codes),
        "simulated_noise_mm": round(float(noise_mm), 3),
        "iterations_run": len(convergence_history),
        "convergence_rmse_history_mm": convergence_history,
        "fre_rmse_mm": fre_rmse_mm,
        "max_residual_mm": max_err_mm,
        "transform_matrix_4x4": [[round(float(v), 4) for v in row] for row in mat4],
        "landmark_residuals": landmark_residuals,
        "simulated_resection_deviation": {
            "depth_deviation_mm": cut_depth_deviation_mm,
            "angular_deviation_deg": cut_angle_deviation_deg,
            "note": "Simulation metric on synthetic probe noise; requires calibrated optical/robotic hardware in vivo.",
        },
        "disclaimer": RESEARCH_DISCLAIMER,
    }
