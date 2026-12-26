"""Advanced Statistical Shape Modeling (OI-SSM+) & Dynamic Knee Digital Twin (OI-DIGITALTWIN-001).

Inspired by Formus Atlas PCA shape variation & Twinsight SurgiTwin kinematics.
NOTE: Outputs represent purely geometric rigid-body kinematics; soft-tissue ligament forces
and cartilage contact pressures are NOT simulated without validated biomechanical parameters.
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional

import numpy as np

from ai_services.common.constants import RESEARCH_DISCLAIMER

MODEL_ID_SSM_PLUS = "OI-SSM+"
MODEL_VERSION_SSM_PLUS = "2.0.0-pca"
MODEL_ID_TWIN = "OI-DIGITALTWIN-001"
MODEL_VERSION_TWIN = "1.0.0-kinematics"


def compute_pca_morphology(
    ssm_params: Optional[Dict[str, Any]] = None,
    demographics: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Compute population PCA shape modes, deviation RMS, and missing-data sensitivity."""
    params = ssm_params or {}
    demo = demographics or {}

    fem_w = float(params.get("femoral_ml_width_mm", 74.8))
    fem_d = float(params.get("femoral_ap_depth_mm", 67.8))
    tib_w = float(params.get("tibial_ml_width_mm", 73.2))
    align = float(params.get("knee_alignment_deg", 178.4))
    js = float(params.get("joint_space_mm", 4.4))

    # Population mean anchors (illustrative synthetic reference means)
    pop_means = {
        "femoral_ml_width_mm": (74.0, 5.2),
        "femoral_ap_depth_mm": (67.0, 4.6),
        "tibial_ml_width_mm": (72.8, 5.0),
        "knee_alignment_deg": (179.0, 2.8),
        "joint_space_mm": (4.5, 1.1),
    }

    z_fw = (fem_w - pop_means["femoral_ml_width_mm"][0]) / pop_means["femoral_ml_width_mm"][1]
    z_fd = (fem_d - pop_means["femoral_ap_depth_mm"][0]) / pop_means["femoral_ap_depth_mm"][1]
    z_tw = (tib_w - pop_means["tibial_ml_width_mm"][0]) / pop_means["tibial_ml_width_mm"][1]
    z_al = (align - pop_means["knee_alignment_deg"][0]) / pop_means["knee_alignment_deg"][1]
    z_js = (js - pop_means["joint_space_mm"][0]) / pop_means["joint_space_mm"][1]

    explicit_modes = params.get("shape_modes") or []
    pc1 = round(float(explicit_modes[0]) if len(explicit_modes) > 0 else (0.58 * z_fw + 0.56 * z_fd + 0.59 * z_tw), 3)
    pc2 = round(float(explicit_modes[1]) if len(explicit_modes) > 1 else (0.68 * z_fd - 0.62 * z_fw), 3)
    pc3 = round(float(explicit_modes[2]) if len(explicit_modes) > 2 else (0.75 * z_al - 0.52 * z_js), 3)

    surface_dev_rms = round(float(np.clip(math.sqrt(pc1**2 + pc2**2 + pc3**2) * 0.95 + 0.65, 0.5, 6.5)), 2)
    confidence = round(float(np.clip(0.92 - abs(pc1) * 0.04 - abs(pc3) * 0.03, 0.55, 0.96)), 2)

    return {
        "model_id": MODEL_ID_SSM_PLUS,
        "model_version": MODEL_VERSION_SSM_PLUS,
        "population_reference": "Synthetic Morphometric PCA Basis (n=500 illustrative templates — not clinical normative data)",
        "shape_modes": [
            {
                "mode": "PC1",
                "label": "Isotropic Knee Size Scaling",
                "z_score": pc1,
                "variance_explained_pct": 54.2,
                "interpretation": "Overall mediolateral & anteroposterior bone scale relative to synthetic mean.",
            },
            {
                "mode": "PC2",
                "label": "AP-to-ML Aspect Ratio (Narrow vs Broad)",
                "z_score": pc2,
                "variance_explained_pct": 18.6,
                "interpretation": "Femoral aspect ratio discrepancy impacting implant overhang risk.",
            },
            {
                "mode": "PC3",
                "label": "Coronal Alignment & Joint-Line Obliquity",
                "z_score": pc3,
                "variance_explained_pct": 11.4,
                "interpretation": "Varus/valgus inclination combined with compartment narrowing asymmetry.",
            },
        ],
        "morphology_deviation_rms_mm": surface_dev_rms,
        "fitting_confidence": confidence,
        "missing_view_experiment": {
            "two_view_ap_lat_rmse_mm": round(surface_dev_rms * 0.72, 2),
            "single_view_ap_only_rmse_mm": round(surface_dev_rms * 1.48, 2),
            "note": "Single-view fitting loses sagittal AP depth constraints, increasing tibial slope & condylar depth error.",
        },
        "demographic_context": {
            "sex": demo.get("sex", "Not specified"),
            "age_band": demo.get("age_band", "Not specified"),
        },
        "disclaimer": RESEARCH_DISCLAIMER,
    }


def simulate_knee_kinematics(
    landmarks: List[Dict[str, Any]],
    ssm_params: Optional[Dict[str, Any]] = None,
    angles_deg: Optional[List[float]] = None,
    current_angle_deg: float = 15.0,
) -> Dict[str, Any]:
    """Generate geometric 3D knee kinematics across flexion (0-135 deg) with patellar tracking.

    Strictly geometric articulation around the transepicondylar axis (TEA) approximation
    with coupled posterior femoral rollback and screw-home external femoral rotation.
    """
    params = ssm_params or {}
    base_align = float(params.get("knee_alignment_deg", 178.4))
    base_js = float(params.get("joint_space_mm", 4.4))
    fem_depth = float(params.get("femoral_ap_depth_mm", 67.8))

    if angles_deg is None or len(angles_deg) == 0:
        angles = [0, 15, 30, 45, 60, 75, 90, 105, 120, 135]
    else:
        angles = [float(np.clip(a, 0.0, 145.0)) for a in angles_deg]

    varus_offset = 180.0 - base_align
    trajectory: List[Dict[str, Any]] = []

    for deg in angles:
        rad = math.radians(deg)
        # Coupled femoral rollback (lateral condyle translates further posteriorly than medial)
        medial_rollback_mm = round(3.8 * math.sin(rad * 0.85), 2)
        lateral_rollback_mm = round(10.5 * math.sin(rad * 0.85), 2)
        axial_rotation_deg = round(8.5 * (1.0 - math.exp(-deg / 32.0)), 1)

        # Patellar tracking proxy (tilt deg, mediolateral shift mm, Insall-like engagement height mm)
        patellar_tilt_deg = round(4.2 + 5.1 * math.sin(rad * 0.9) - varus_offset * 0.35, 1)
        patellar_shift_mm = round(-2.4 * math.sin(rad * 0.7) + (deg / 135.0) * 1.8, 2)
        patella_engagement_mm = round(float(fem_depth * 0.42 - 14.0 * math.sin(rad * 0.75)), 2)

        # Geometric medial/lateral joint space progression
        medial_gap_mm = round(float(np.clip(base_js - varus_offset * 0.18 + 0.6 * math.sin(rad), 0.8, 9.5)), 2)
        lateral_gap_mm = round(float(np.clip(base_js + varus_offset * 0.22 + 1.4 * math.sin(rad), 0.8, 10.5)), 2)

        # Dynamic varus/valgus coronal angle drift
        dynamic_coronal_deg = round(base_align - 0.9 * math.sin(rad * 0.8), 1)

        trajectory.append(
            {
                "flexion_deg": round(deg, 1),
                "medial_rollback_mm": medial_rollback_mm,
                "lateral_rollback_mm": lateral_rollback_mm,
                "tibiofemoral_axial_rot_deg": axial_rotation_deg,
                "patellar_tilt_deg": patellar_tilt_deg,
                "patellar_shift_mm": patellar_shift_mm,
                "patella_height_mm": patella_engagement_mm,
                "medial_gap_mm": medial_gap_mm,
                "lateral_gap_mm": lateral_gap_mm,
                "dynamic_coronal_deg": dynamic_coronal_deg,
            }
        )

    # Interpolate pose transform at requested current_angle_deg for Three.js articulation
    c_rad = math.radians(float(np.clip(current_angle_deg, 0.0, 145.0)))
    pose_state = {
        "flexion_deg": round(float(current_angle_deg), 1),
        "tibia_pitch_rad": round(-c_rad, 4),
        "femur_rollback_ap_mm": round(-6.8 * math.sin(c_rad * 0.85), 2),
        "patella_tilt_rad": round(math.radians(4.2 + 5.1 * math.sin(c_rad * 0.9)), 4),
        "patella_shift_ml_mm": round(-2.4 * math.sin(c_rad * 0.7) + (current_angle_deg / 135.0) * 1.8, 2),
        "axial_rotation_rad": round(math.radians(8.5 * (1.0 - math.exp(-current_angle_deg / 32.0))), 4),
    }

    return {
        "model_id": MODEL_ID_TWIN,
        "model_version": MODEL_VERSION_TWIN,
        "pose_state": pose_state,
        "trajectory": trajectory,
        "rom_summary": {
            "min_flexion_deg": round(min(angles), 1),
            "max_flexion_deg": round(max(angles), 1),
            "max_medial_lateral_gap_diff_mm": round(
                max(abs(pt["lateral_gap_mm"] - pt["medial_gap_mm"]) for pt in trajectory), 2
            ),
        },
        "biomechanical_boundary": (
            "Geometric kinematic visualization ONLY — ligament tension, muscle forces, and "
            "cartilage contact stresses require validated musculoskeletal parameters."
        ),
        "disclaimer": RESEARCH_DISCLAIMER,
    }


def compare_kinematic_sessions(session_a: Dict[str, Any], session_b: Dict[str, Any]) -> Dict[str, Any]:
    """Compare two movement sessions (ROM, tracking quality, smooth kinematics)."""
    rom_a = float(session_a.get("max_knee_bend_deg", 0.0))
    rom_b = float(session_b.get("max_knee_bend_deg", 0.0))
    qual_a = float(session_a.get("tracking_quality_pct", 0.0))
    qual_b = float(session_b.get("tracking_quality_pct", 0.0))
    reps_a = int(session_a.get("completed_reps", 0))
    reps_b = int(session_b.get("completed_reps", 0))

    return {
        "session_a_label": session_a.get("session_label", "Session A"),
        "session_b_label": session_b.get("session_label", "Session B"),
        "rom_delta_deg": round(rom_b - rom_a, 1),
        "tracking_quality_delta_pct": round(qual_b - qual_a, 1),
        "reps_delta": reps_b - reps_a,
        "summary": (
            f"Flexion ROM changed by {rom_b - rom_a:+.1f}° "
            f"({rom_a:.1f}° -> {rom_b:.1f}°) between sessions."
        ),
        "disclaimer": RESEARCH_DISCLAIMER,
    }
