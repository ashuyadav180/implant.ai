"""FastAPI router for Advanced X-Ray Intelligence (OI-XRAY3D / OI-GEO+) and Osteoarthritis Analysis (OI-OA-001)."""
from __future__ import annotations

from pathlib import Path
import sys
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.security.auth import record_audit_log, require_roles
from app.database import get_db
from app.models import (
    ImagingFile,
    ImagingStudy,
    OsteoarthritisAssessment,
    Reconstruction,
    ResearchSubject,
    User,
)

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.imaging_intelligence import (
    analyze_extended_alignment,
    analyze_osteoarthritis,
    classify_xray_view,
    compare_xray_visits,
    detect_hardware_and_artifacts,
    evaluate_extended_qc,
    verify_laterality_and_calibration,
)

router = APIRouter(prefix="/api", tags=["xray-intelligence"])


class XRayClassifyRequest(BaseModel):
    study_id: int
    view_override: str = "auto"
    full_length_imaging: bool = False


class XRayCompareRequest(BaseModel):
    baseline_study_id: int
    followup_study_id: int


class AlignmentAnalyzeRequest(BaseModel):
    study_id: int
    full_length_imaging: bool = False
    view_type: Optional[str] = None
    rotation_deg: float = 0.0


def _load_study_context(db: Session, study_id: int) -> tuple[ImagingStudy, Optional[Reconstruction], list[dict[str, Any]], dict[str, Optional[Path]]]:
    study = db.query(ImagingStudy).filter(ImagingStudy.id == study_id).first()
    if not study:
        raise HTTPException(status_code=404, detail="Imaging study not found.")
    recon = (
        db.query(Reconstruction)
        .filter(Reconstruction.study_id == study.id)
        .order_by(Reconstruction.id.desc())
        .first()
    )
    if not recon:
        recon = (
            db.query(Reconstruction)
            .join(ImagingStudy, Reconstruction.study_id == ImagingStudy.id)
            .filter(ImagingStudy.subject_id == study.subject_id)
            .order_by(Reconstruction.id.desc())
            .first()
        )
    landmarks: list[dict[str, Any]] = []
    if recon:
        landmarks = [
            {"code": lm.code, "name": lm.name, "x": lm.x, "y": lm.y, "z": lm.z}
            for lm in recon.landmarks
        ]
    files = db.query(ImagingFile).filter(ImagingFile.study_id == study.id).all()
    ap_path = next((Path(f.file_path) for f in files if (f.view_type or "").upper() == "AP"), None)
    lat_path = next((Path(f.file_path) for f in files if (f.view_type or "").upper() == "LATERAL"), None)
    return study, recon, landmarks, {"ap": ap_path, "lat": lat_path}


@router.post("/xray/classify")
def classify_study_xray(
    payload: XRayClassifyRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    study, _, _, paths = _load_study_context(db, payload.study_id)
    target_path = paths["ap"] or paths["lat"]
    res = classify_xray_view(
        image_path=target_path,
        declared_view=payload.view_override,
        full_length_imaging=payload.full_length_imaging,
    )
    record_audit_log(db, current_user, "XRAY_VIEW_CLASSIFY", "imaging_study", study.id, {"predicted_view": res["predicted_view"]})
    return {"study_id": study.id, "subject_id": study.subject_id, **res}


@router.post("/xray/quality-check")
def check_study_quality(
    payload: XRayClassifyRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    study, _, _, paths = _load_study_context(db, payload.study_id)
    qc = evaluate_extended_qc(
        ap_path=paths["ap"],
        lat_path=paths["lat"],
        pixel_spacing_mm=study.calibration_mm_per_px,
        calibration_source=study.calibration_source or "uncalibrated",
    )
    return {"study_id": study.id, "subject_id": study.subject_id, **qc}


@router.post("/xray/analyze")
def run_full_xray_intelligence(
    payload: AlignmentAnalyzeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    study, recon, landmarks, paths = _load_study_context(db, payload.study_id)
    view_res = classify_xray_view(
        image_path=paths["ap"] or paths["lat"],
        declared_view=payload.view_type or "auto",
        full_length_imaging=payload.full_length_imaging,
    )
    qc_res = evaluate_extended_qc(
        ap_path=paths["ap"],
        lat_path=paths["lat"],
        pixel_spacing_mm=study.calibration_mm_per_px,
        calibration_source=study.calibration_source or "uncalibrated",
    )
    ssm_params = recon.ssm_parameters if recon else {}
    align_res = analyze_extended_alignment(
        landmarks=landmarks,
        ssm_params=ssm_params,
        pixel_spacing_mm=study.calibration_mm_per_px,
        view_type=payload.view_type or view_res["predicted_view"],
        full_length_imaging=payload.full_length_imaging,
        rotation_deg=payload.rotation_deg or view_res["estimated_rotation_deg"],
    )
    oa_res = analyze_osteoarthritis(
        landmarks=landmarks,
        ssm_params=ssm_params,
        ap_image_path=paths["ap"],
        pixel_spacing_mm=study.calibration_mm_per_px,
    )

    assessment = OsteoarthritisAssessment(
        study_id=study.id,
        subject_id=study.subject_id,
        kl_grade_estimate=oa_res["kl_grade_estimate"],
        medial_jsw_mm=oa_res["joint_space_narrowing"]["medial_jsw_mm"],
        lateral_jsw_mm=oa_res["joint_space_narrowing"]["lateral_jsw_mm"],
        oarsi_subscores=oa_res["oarsi_subscores"],
        alignment_16_params=align_res,
        view_classification=view_res,
        confidence=oa_res["confidence"],
        clinician_confirmed=False,
    )
    db.add(assessment)
    db.commit()
    db.refresh(assessment)
    record_audit_log(
        db,
        current_user,
        "XRAY_INTELLIGENCE_RUN",
        "imaging_study",
        study.id,
        {"assessment_id": assessment.id, "kl_grade": oa_res["kl_grade_estimate"], "cpak": align_res["cpak"]["cpak_type"]},
    )
    return {
        "assessment_id": assessment.id,
        "study_id": study.id,
        "subject_id": study.subject_id,
        "view_classification": view_res,
        "quality_check": qc_res,
        "alignment": align_res,
        "osteoarthritis": oa_res,
    }


@router.get("/xray/{study_id}/measurements")
def get_study_extended_measurements(
    study_id: int,
    full_length_imaging: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    study, recon, landmarks, paths = _load_study_context(db, study_id)
    ssm_params = recon.ssm_parameters if recon else {}
    view_res = classify_xray_view(image_path=paths["ap"] or paths["lat"], full_length_imaging=full_length_imaging)
    align_res = analyze_extended_alignment(
        landmarks=landmarks,
        ssm_params=ssm_params,
        pixel_spacing_mm=study.calibration_mm_per_px,
        view_type=view_res["predicted_view"],
        full_length_imaging=full_length_imaging,
        rotation_deg=view_res["estimated_rotation_deg"],
    )
    return {"study_id": study.id, "subject_id": study.subject_id, "view_classification": view_res, **align_res}


@router.post("/xray/compare")
def compare_study_xrays(
    payload: XRayCompareRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    s_base, r_base, lm_base, p_base = _load_study_context(db, payload.baseline_study_id)
    s_fu, r_fu, lm_fu, p_fu = _load_study_context(db, payload.followup_study_id)
    a_base = analyze_extended_alignment(lm_base, r_base.ssm_parameters if r_base else {}, s_base.calibration_mm_per_px)
    a_fu = analyze_extended_alignment(lm_fu, r_fu.ssm_parameters if r_fu else {}, s_fu.calibration_mm_per_px)
    oa_base = analyze_osteoarthritis(lm_base, r_base.ssm_parameters if r_base else {}, p_base["ap"], s_base.calibration_mm_per_px)
    oa_fu = analyze_osteoarthritis(lm_fu, r_fu.ssm_parameters if r_fu else {}, p_fu["ap"], s_fu.calibration_mm_per_px)
    diff = compare_xray_visits(a_base, a_fu, oa_base, oa_fu)
    return {
        "baseline_study_id": s_base.id,
        "followup_study_id": s_fu.id,
        **diff,
    }


@router.post("/osteoarthritis/analyze")
def run_osteoarthritis_analysis(
    payload: AlignmentAnalyzeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    study, recon, landmarks, paths = _load_study_context(db, payload.study_id)
    oa_res = analyze_osteoarthritis(
        landmarks=landmarks,
        ssm_params=recon.ssm_parameters if recon else {},
        ap_image_path=paths["ap"],
        pixel_spacing_mm=study.calibration_mm_per_px,
    )
    record_audit_log(db, current_user, "OA_ANALYZE", "imaging_study", study.id, {"kl_grade_estimate": oa_res["kl_grade_estimate"]})
    return {"study_id": study.id, "subject_id": study.subject_id, **oa_res}


@router.get("/osteoarthritis/{study_id}/results")
def get_osteoarthritis_results(
    study_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    latest = (
        db.query(OsteoarthritisAssessment)
        .filter(OsteoarthritisAssessment.study_id == study_id)
        .order_by(OsteoarthritisAssessment.id.desc())
        .first()
    )
    study, recon, landmarks, paths = _load_study_context(db, study_id)
    live = analyze_osteoarthritis(landmarks, recon.ssm_parameters if recon else {}, paths["ap"], study.calibration_mm_per_px)
    if latest:
        return {
            "assessment_id": latest.id,
            "study_id": study.id,
            "subject_id": study.subject_id,
            "clinician_confirmed": latest.clinician_confirmed,
            "confirmed_by": latest.confirmed_by,
            **live,
        }
    return {"study_id": study.id, "subject_id": study.subject_id, "clinician_confirmed": False, **live}


@router.post("/alignment/analyze")
def analyze_alignment_endpoint(
    payload: AlignmentAnalyzeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    study, recon, landmarks, paths = _load_study_context(db, payload.study_id)
    res = analyze_extended_alignment(
        landmarks=landmarks,
        ssm_params=recon.ssm_parameters if recon else {},
        pixel_spacing_mm=study.calibration_mm_per_px,
        view_type=payload.view_type or ("Long-Leg AP" if payload.full_length_imaging else "AP"),
        full_length_imaging=payload.full_length_imaging,
        rotation_deg=payload.rotation_deg,
    )
    return {"study_id": study.id, "subject_id": study.subject_id, **res}


class SafetyVerifyRequest(BaseModel):
    dicom_laterality: Optional[str] = None
    visible_marker_side: Optional[str] = None
    imager_pixel_spacing_mm: Optional[float] = None
    calibration_marker_confirmed: bool = False
    full_length_imaging: bool = False
    requested_measurement: str = "short_knee"


@router.get("/xray/{study_id}/safety-check")
@router.post("/xray/{study_id}/safety-check")
def check_study_safety_and_hardware(
    study_id: int,
    payload: Optional[SafetyVerifyRequest] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    study, _, _, paths = _load_study_context(db, study_id)
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == study.subject_id).first()
    req = payload or SafetyVerifyRequest()
    cal_source = study.calibration_source or "uncalibrated"
    cal_confirmed = req.calibration_marker_confirmed or ("marker" in cal_source.lower())

    safety = verify_laterality_and_calibration(
        subject_knee_side=subj.knee_side if subj else "Unknown",
        dicom_laterality=req.dicom_laterality,
        visible_marker_side=req.visible_marker_side,
        pixel_spacing_mm=study.calibration_mm_per_px,
        imager_pixel_spacing_mm=req.imager_pixel_spacing_mm,
        calibration_source=cal_source,
        calibration_marker_confirmed=cal_confirmed,
        full_length_imaging=req.full_length_imaging,
        requested_measurement=req.requested_measurement,
    )
    hardware = detect_hardware_and_artifacts(
        ap_path=paths["ap"],
        lat_path=paths["lat"],
        study_notes=study.notes or "",
    )
    return {
        "study_id": study.id,
        "subject_id": study.subject_id,
        "safety_verification": safety,
        "hardware_screening": hardware,
    }


@router.get("/xray/dicom-capabilities")
def get_dicom_pacs_capabilities(
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    return {
        "native_dicom_processing": {
            "bits_supported": [8, 12, 16],
            "modality_lut": "RescaleSlope + RescaleIntercept supported",
            "voi_lut": "WindowCenter / WindowWidth supported",
            "spacing_handling": "PixelSpacing and ImagerPixelSpacing extracted independently",
            "laterality_tag": "ImageLaterality / Laterality (0020,0062) cross-checked against subject record",
            "original_preservation": "Raw uploaded DICOM retained on disk alongside normalized PNG preview",
        },
        "dicomweb_and_viewer_integration": {
            "cornerstone3d_flag": "dicom_viewer",
            "ohif_evaluation": "Planned Milestone A external viewer adapter",
            "qido_rs_wado_rs_stow_rs": "Requires institutional PACS endpoint & TLS credentials (not configured)",
        },
    }
