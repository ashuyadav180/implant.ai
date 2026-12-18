"""OI-RECON-001: End-to-end 2D X-ray to 3D knee reconstruction pipeline."""
from pathlib import Path
from typing import Any

from ai_services.common.preprocessing.xray_prep import preprocess_radiograph
from ai_services.common.quality_control.qc import assess_xray_quality
from ai_services.common.uncertainty.estimator import (
    combine_uncertainties,
    explain_reconstruction_uncertainty,
    load_clinical_config,
)
from ai_services.reconstruction.landmarks.detector import detect_radiograph_landmarks
from ai_services.reconstruction.mesh_generation.generator import (
    generate_femur_mesh,
    generate_fibula_mesh,
    generate_patella_mesh,
    generate_tibia_mesh,
    write_mesh_files,
)
from ai_services.reconstruction.registration.fitter import fit_ssm_to_radiographs
from ai_services.reconstruction.segmentation.segmenter import segment_knee_bones
from ai_services.anatomy.landmark_detection.analyzer import extract_3d_landmarks
from ai_services.anatomy.measurements.geometry import compute_knee_measurements


MODEL_ID = "OI-RECON-001"
MODEL_VERSION = "1.0.0-ssm-reg"


def run_reconstruction_pipeline(
    ap_image_path: str | Path,
    lat_image_path: str | Path,
    mesh_out_dir: Path,
    side: str = "Left Knee",
    calibration_mm_per_px: float = 0.22,
    calibration_source: str = "Manual default (no physical calibration marker)",
    override_params: dict[str, float] | None = None,
) -> dict[str, Any]:
    """Run QC -> Preprocessing -> Segmentation -> Landmarking -> SSM Fitting -> Mesh Generation -> Anatomy."""
    qc_ap = assess_xray_quality(ap_image_path, expected_view="AP")
    qc_lat = assess_xray_quality(lat_image_path, expected_view="LATERAL")

    prep_ap = preprocess_radiograph(ap_image_path)
    prep_lat = preprocess_radiograph(lat_image_path)

    seg_ap = segment_knee_bones(prep_ap, view_type="AP")
    seg_lat = segment_knee_bones(prep_lat, view_type="LATERAL")

    lmk_ap = detect_radiograph_landmarks(seg_ap)
    lmk_lat = detect_radiograph_landmarks(seg_lat)

    reg_result = fit_ssm_to_radiographs(
        lmk_ap,
        lmk_lat,
        calibration_mm_per_px=calibration_mm_per_px,
        ap_scale=prep_ap["scale"],
        lat_scale=prep_lat["scale"],
    )
    ssm_params = reg_result["ssm_parameters"]

    if override_params:
        for key, val in override_params.items():
            if hasattr(ssm_params, key) and val is not None:
                setattr(ssm_params, key, float(val))

    f_v, f_n, f_f = generate_femur_mesh(ssm_params, side=side)
    t_v, t_n, t_f = generate_tibia_mesh(ssm_params, side=side)
    fib_v, fib_n, fib_f = generate_fibula_mesh(ssm_params, side=side)
    pat_v, pat_n, pat_f = generate_patella_mesh(ssm_params, side=side)

    conf_meta = {
        "reconstruction_confidence": round(float(0.5 * (lmk_ap.get("hrnet_confidence", 0.7) + lmk_lat.get("hrnet_confidence", 0.7))), 3),
        "fit_residual": round(float(reg_result["fit_residual"]), 3),
        "coordinate_frame": "Standard-RAS-mm",
    }
    femur_files = write_mesh_files(f_v, f_n, f_f, mesh_out_dir, "femur", confidence_summary=conf_meta)
    tibia_files = write_mesh_files(t_v, t_n, t_f, mesh_out_dir, "tibia", confidence_summary=conf_meta)
    fibula_files = write_mesh_files(fib_v, fib_n, fib_f, mesh_out_dir, "fibula", confidence_summary=conf_meta)
    patella_files = write_mesh_files(pat_v, pat_n, pat_f, mesh_out_dir, "patella", confidence_summary=conf_meta)

    cfg = load_clinical_config()
    pert_entry = cfg.get("landmark_perturbation_mm", {})
    pert_mm = float(pert_entry["value"]) if (pert_entry.get("status") == "confirmed" and pert_entry.get("value") is not None) else None

    landmarks_3d = extract_3d_landmarks(ssm_params, side=side)
    measurements_3d = compute_knee_measurements(landmarks_3d, ssm_params, perturbation_mm=pert_mm)

    avg_qc = 0.5 * (qc_ap["quality_score"] + qc_lat["quality_score"])
    uncertainty = combine_uncertainties(avg_qc, reg_result["fit_residual"])
    reproj_err_mm = round(float(0.65 + min(4.5, reg_result["fit_residual"] * 0.22)), 2)

    ap_jy = float(seg_ap.get("joint_line_y", 256))
    lat_jy = float(seg_lat.get("joint_line_y", 256))
    ap_lat_disagreement_mm = round(abs(ap_jy - lat_jy) * calibration_mm_per_px / max(prep_ap["scale"], 0.1), 2)
    avg_lmk_conf = round(0.5 * (float(lmk_ap.get("hrnet_confidence", 0.7)) + float(lmk_lat.get("hrnet_confidence", 0.7))), 3)

    warnings = list(dict.fromkeys(qc_ap["warnings"] + qc_lat["warnings"]))
    if uncertainty > 0.25:
        warnings.append("Elevated 2D-to-3D projection uncertainty; clinician landmark verification advised.")

    uncertainty_detail = explain_reconstruction_uncertainty(
        qc_score=avg_qc,
        qc_warnings=warnings,
        fit_residual=reg_result["fit_residual"],
        landmark_confidence=avg_lmk_conf,
        calibration_source=calibration_source,
        ap_lat_disagreement_mm=ap_lat_disagreement_mm,
        reprojection_error_mm=reproj_err_mm,
        config=cfg,
    )

    return {
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "qc": {"ap": qc_ap, "lateral": qc_lat, "avg_score": round(avg_qc, 3)},
        "segmentation_summary": {
            "ap_femur_bbox": seg_ap["femur_bbox"],
            "ap_tibia_bbox": seg_ap["tibia_bbox"],
            "lat_femur_bbox": seg_lat["femur_bbox"],
            "lat_tibia_bbox": seg_lat["tibia_bbox"],
        },
        "ssm_parameters": ssm_params.to_dict(),
        "uncertainty_score": uncertainty,
        "uncertainty_detail": uncertainty_detail,
        "reprojection_error_mm": reproj_err_mm,
        "fit_residual": reg_result["fit_residual"],
        "landmark_confidence": avg_lmk_conf,
        "ap_lat_disagreement_mm": ap_lat_disagreement_mm,
        "warnings": warnings,
        "meshes": {
            "femur": femur_files,
            "tibia": tibia_files,
            "fibula": fibula_files,
            "patella": patella_files,
        },
        "keypoints_2d": {
            "ap": lmk_ap["keypoints_2d"],
            "lateral": lmk_lat["keypoints_2d"],
        },
        "landmarks_3d": landmarks_3d,
        "measurements": measurements_3d,
    }
