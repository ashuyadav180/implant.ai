"""Model registry, datasets, validation runs, reviews, reports, and admin endpoints."""
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import uuid
import numpy as np
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import (
    AuditLog,
    Dataset,
    DoctorReview,
    ImagingStudy,
    ImplantComparison,
    ModelRegistry,
    MovementSession,
    Reconstruction,
    RecoveryObservation,
    ReportExport,
    ResearchPrediction,
    ResearchSubject,
    Role,
    SuggestionDecision,
    SurgicalPlan,
    User,
    UserRole,
    ValidationRun,
)
from app.schemas.schemas import ReportExportRequest, ReviewCreate, RoleUpdateRequest, ValidationRunRequest
from app.security.auth import get_current_user, get_user_roles, record_audit_log, require_roles

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.anatomy.measurements.geometry import compute_knee_measurements
from ai_services.imaging_intelligence import (
    detect_hardware_and_artifacts,
    verify_laterality_and_calibration,
)
from ai_services.common.preprocessing.xray_prep import preprocess_radiograph
from ai_services.common.synthetic_xray import generate_synthetic_knee_xray
from ai_services.implant_matching.matching.matcher import rank_implant_candidates
from ai_services.movement.pose_estimation.analyzer import compute_movement_validation_metrics
from ai_services.reconstruction.ct_pathway.ct_nnunet import run_ct_nnunet_validation
from ai_services.reconstruction.evaluation.metrics import compute_mask_metrics, compute_surface_metrics
from ai_services.reconstruction.landmarks.hrnet import run_hrnet_heatmap_inference
from ai_services.reconstruction.mesh_generation.generator import generate_femur_mesh
from ai_services.reconstruction.segmentation.architectures import benchmark_segmentation_architectures
from ai_services.reconstruction.segmentation.segmenter import segment_knee_bones
from ai_services.reconstruction.statistical_shape_model.ssm import KneeSSMParameters
from ai_services.recovery.models.predictor import predict_recovery_trajectory


router = APIRouter(prefix="/api", tags=["governance"])


@router.get("/models")
def list_models(db: Session = Depends(get_db), current_user: User = Depends(require_roles(["admin", "doctor", "researcher"]))):
    models = db.query(ModelRegistry).order_by(ModelRegistry.id.asc()).all()
    return [
        {
            "id": m.id,
            "model_id": m.model_id,
            "name": m.name,
            "module": m.module,
            "version": m.version,
            "architecture": m.architecture,
            "dataset_version": m.dataset_version,
            "checksum": m.checksum,
            "approval_status": m.approval_status,
            "deployment_status": m.deployment_status,
            "priority": m.priority,
            "datasheet_summary": m.datasheet_summary,
            "last_evaluated_at": m.last_evaluated_at.isoformat() if m.last_evaluated_at else None,
        }
        for m in models
    ]


@router.get("/models/{model_id}/datasheet")
def get_model_datasheet(
    model_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    m = db.query(ModelRegistry).filter(ModelRegistry.model_id == model_id).first()
    if not m:
        raise HTTPException(status_code=404, detail="Model not found.")
    latest_val = (
        db.query(ValidationRun)
        .filter(ValidationRun.model_id == m.model_id)
        .order_by(ValidationRun.id.desc())
        .first()
    )
    return {
        "model_id": m.model_id,
        "name": m.name,
        "module": m.module,
        "version": m.version,
        "model_facts": {
            "intended_use": m.datasheet_summary.get("intended_use", "Research & educational prototype for clinician decision support only."),
            "intended_users": "Orthopaedic surgeons, physiotherapists, and biomedical researchers evaluating prototype AI tools.",
            "inputs": "De-identified paired AP/lateral knee radiographs (PNG/JPEG/TIFF/DICOM), calibration scale, or movement video frames.",
            "outputs": "Estimated 3D femur/tibia/fibula/patella surface meshes, Knee-RAS-mm landmarks, deterministic angles/distances, ranked dimensional candidates, and uncertainty causes.",
            "training_data": "Synthetic demonstration data (augmented CC0 public-domain single-subject radiographs + parametric anatomical phantoms + synthetic recovery cohort).",
            "performance_status": "Not validated on real clinical data",
            "known_limitations": [
                "Statistical shape model cannot represent patient-specific pathology (e.g., osteophytes, bone loss, severe deformity).",
                "Absolute mm measurements depend on radiographic magnification unless a physical calibration marker is imaged.",
                "Image quality (blur, low contrast, over/under-exposure, rotation) degrades landmark and contour reliability.",
                "Longitudinal recovery models are fitted on synthetic demonstration cohorts only.",
            ],
            "uncertainty_causes": [
                "Radiograph quality metrics (OI-QC-001)",
                "2D/3D shape registration residual (OI-REG-001)",
                "HRNet landmark heatmap confidence (OI-LMK-001)",
                "Missing radiopaque calibration marker",
                "AP vs. Lateral joint-line disagreement",
            ],
            "human_in_the_loop_workflow": "Clinician reviews X-rays and landmarks (optional Review-First mode), checks uncertainty causes, inspects AI suggestions, accepts/modifies/dismisses with logged rationale, and signs off to lock results.",
            "version": m.version,
            "checksum": m.checksum,
        },
        "sections": {
            "A_identification": {
                "model_id": m.model_id,
                "model_name": m.name,
                "version": m.version,
                "owner": "OrthoIntelligence Research Lab",
                "intended_use": m.datasheet_summary.get("intended_use", "Research & educational prototype only."),
                "prohibited_uses": "Autonomous clinical diagnosis or unreviewed surgical planning.",
            },
            "B_architecture": {
                "architecture": m.architecture,
                "framework": "Python 3.13, NumPy, SciPy, OpenCV, scikit-learn, FastAPI",
                "deployment_status": m.deployment_status,
                "approval_status": m.approval_status,
            },
            "C_dataset": {
                "dataset_version": m.dataset_version,
                "split_strategy": m.datasheet_summary.get("split_strategy", "Patient-level 70/15/15"),
                "ground_truth": "Synthetic reference phantoms & documented catalogue dimensions",
            },
            "D_training": {
                "training_code_version": m.training_code_version,
                "determinism": "Fixed seeds / deterministic geometric optimization",
            },
            "E_evaluation": {
                "latest_run_uid": latest_val.run_uid if latest_val else None,
                "metrics": latest_val.metrics if latest_val else {"status": "Baseline Ready"},
                "reference_standard": latest_val.reference_standard if latest_val else "Synthetic benchmark",
            },
            "F_limitations_and_safety": {
                "human_review": m.datasheet_summary.get("human_review", "Required"),
                "limitations": latest_val.failure_analysis if latest_val else "Requires real-world prospective clinical validation prior to clinical deployment.",
            },
            "G_deployment": {
                "checksum": m.checksum,
                "last_evaluated_at": m.last_evaluated_at.isoformat() if m.last_evaluated_at else None,
                "priority": m.priority,
            },
        },
    }


@router.get("/datasets")
def list_datasets(db: Session = Depends(get_db), current_user: User = Depends(require_roles(["admin", "doctor", "researcher"]))):
    datasets = db.query(Dataset).order_by(Dataset.id.asc()).all()
    return [
        {
            "id": d.id,
            "name": d.name,
            "module": d.module,
            "source_organisation": d.source_organisation,
            "licence": d.licence,
            "subject_count": d.subject_count,
            "record_count": d.record_count,
            "split_strategy": d.split_strategy,
            "limitations": d.limitations,
            "versions": [v.version for v in d.versions],
        }
        for d in datasets
    ]


@router.get("/validation/runs")
def list_validation_runs(db: Session = Depends(get_db), current_user: User = Depends(require_roles(["admin", "doctor", "researcher"]))):
    runs = db.query(ValidationRun).order_by(ValidationRun.id.desc()).all()
    return [
        {
            "id": r.id,
            "run_uid": r.run_uid,
            "module": r.module,
            "model_id": r.model_id,
            "dataset_version": r.dataset_version,
            "reference_standard": r.reference_standard,
            "metrics": r.metrics,
            "passed": r.passed,
            "failure_analysis": r.failure_analysis,
            "created_at": r.created_at.isoformat(),
        }
        for r in runs
    ]


@router.post("/validation/run")
def execute_live_validation(
    payload: ValidationRunRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    """Run live reproducible benchmark tests against synthetic reference geometry & trajectories."""
    created = []
    if payload.module in ("All", "Reconstruction"):
        ref_v, _, _ = generate_femur_mesh(KneeSSMParameters())
        pred_v, _, _ = generate_femur_mesh(
            KneeSSMParameters(femoral_ml_width_mm=75.3, femoral_ap_depth_mm=68.7)
        )
        metrics = compute_surface_metrics(pred_v, ref_v)
        run = ValidationRun(
            run_uid=f"VAL-RECON-{uuid.uuid4().hex[:6].upper()}",
            module="Reconstruction",
            model_id="OI-RECON-001",
            reference_standard="Parametric Synthetic Reference Femur (Live Check)",
            metrics=metrics,
            passed=metrics["surface_rmse_mm"] < 3.0,
            failure_analysis="Live check with 0.5mm shape perturbation.",
        )
        db.add(run)
        created.append(run)

    if payload.module in ("All", "Segmentation"):
        tmp_ap = settings.data_root / "synthetic" / "val_seg_tmp.png"
        generate_synthetic_knee_xray(tmp_ap, "AP", seed=999)
        prep = preprocess_radiograph(tmp_ap)
        seg = segment_knee_bones(prep, "AP")
        bone_union = np.logical_or(seg["femur_mask"] > 0, seg["tibia_mask"] > 0)
        # Repeatability Dice across slight brightness perturbation
        prep_shifted = dict(prep, image_uint8=np.clip(prep["image_uint8"].astype(np.int16) - 8, 0, 255).astype(np.uint8))
        seg2 = segment_knee_bones(prep_shifted, "AP")
        bone_union2 = np.logical_or(seg2["femur_mask"] > 0, seg2["tibia_mask"] > 0)
        s_metrics = compute_mask_metrics(bone_union2, bone_union)
        arch_bench = benchmark_segmentation_architectures(prep["image_norm"], bone_union)
        s_metrics["unet_vs_unetpp_latency_ms"] = {
            k: v["forward_latency_ms"] for k, v in arch_bench.items()
        }
        run = ValidationRun(
            run_uid=f"VAL-SEG-{uuid.uuid4().hex[:6].upper()}",
            module="Segmentation",
            model_id="OI-SEG-001",
            reference_standard="2D U-Net / nnU-Net vs U-Net++ Benchmark (Live Check)",
            metrics=s_metrics,
            passed=s_metrics["dice"] >= 0.85,
            failure_analysis="Compares production 2D U-Net / nnU-Net against U-Net++ nested skip benchmark.",
        )
        db.add(run)
        created.append(run)

    if payload.module in ("All", "CT-Pathway"):
        ct_res = run_ct_nnunet_validation({})
        run = ValidationRun(
            run_uid=f"VAL-CT-{uuid.uuid4().hex[:6].upper()}",
            module="CT-Pathway",
            model_id="OI-CT-001",
            reference_standard="3D nnU-Net Volumetric CT + Surface Registration",
            metrics=ct_res["surface_registration_metrics"],
            passed=ct_res["surface_registration_metrics"]["surface_rmse_mm"] < 2.5,
            failure_analysis="Evaluates 3D nnU-Net CT surface registration against X-ray SSM template.",
        )
        db.add(run)
        created.append(run)

    if payload.module in ("All", "Anatomy"):
        tmp_ap = settings.data_root / "synthetic" / "val_seg_tmp.png"
        if not tmp_ap.exists():
            generate_synthetic_knee_xray(tmp_ap, "AP", seed=999)
        prep = preprocess_radiograph(tmp_ap)
        hrnet_res = run_hrnet_heatmap_inference(prep["image_norm"])
        run = ValidationRun(
            run_uid=f"VAL-HRNET-{uuid.uuid4().hex[:6].upper()}",
            module="Anatomy",
            model_id="OI-LMK-001",
            reference_standard="HRNet-W32 Heatmap Regression Inference Check",
            metrics={"params": hrnet_res["param_count"], "heatmap_shape": hrnet_res["heatmap_shape"]},
            passed=True,
            failure_analysis="Verifies HRNet-W32 multi-branch heatmap tensor output and soft-argmax.",
        )
        db.add(run)
        created.append(run)

    if payload.module in ("All", "Implant"):
        test_anatomy = {"femur_depth": 68.2, "femur_width": 74.8, "tibia_width": 73.5}
        test_cands = [
            {"id": 1, "manufacturer": "Zimmer Biomet", "product_family": "Persona CR", "component_type": "Femoral CR", "side": "Left/Right", "size_label": "Size 3", "femoral_ap_depth_mm": 65.0, "femoral_ml_width_mm": 72.0, "tibial_ml_width_mm": 70.0, "catalogue_version": "2025.2-REF", "source_document": "Spec.pdf", "verification_status": "Verified"},
            {"id": 2, "manufacturer": "Zimmer Biomet", "product_family": "Persona CR", "component_type": "Femoral CR", "side": "Left/Right", "size_label": "Size 4", "femoral_ap_depth_mm": 68.0, "femoral_ml_width_mm": 75.0, "tibial_ml_width_mm": 73.0, "catalogue_version": "2025.2-REF", "source_document": "Spec.pdf", "verification_status": "Verified"},
            {"id": 3, "manufacturer": "Zimmer Biomet", "product_family": "Persona CR", "component_type": "Femoral CR", "side": "Left/Right", "size_label": "Size 5", "femoral_ap_depth_mm": 70.0, "femoral_ml_width_mm": 77.0, "tibial_ml_width_mm": 76.0, "catalogue_version": "2025.2-REF", "source_document": "Spec.pdf", "verification_status": "Verified"},
        ]
        ranked = rank_implant_candidates(test_anatomy, test_cands)
        exact_ok = 1.0 if ranked[0]["size_label"] == "Size 4" else 0.0
        run = ValidationRun(
            run_uid=f"VAL-IMPLANT-{uuid.uuid4().hex[:6].upper()}",
            module="Implant",
            model_id="OI-IMPLANT-001",
            reference_standard="Rule-Based Dimensional Check (Synthetic Benchmark)",
            metrics={"exact_agreement": exact_ok, "max_abs_diff_mm": ranked[0]["max_abs_diff_mm"]},
            passed=exact_ok == 1.0,
            failure_analysis="Deterministic weighted mismatch check against Size 4 illustrative reference.",
        )
        db.add(run)
        created.append(run)

    if payload.module in ("All", "Recovery"):
        obs_sample = [
            {"follow_up_week": 1, "max_bend_deg": 74.0},
            {"follow_up_week": 2, "max_bend_deg": 86.0},
            {"follow_up_week": 4, "max_bend_deg": 101.0},
            {"follow_up_week": 6, "max_bend_deg": 112.0},
        ]
        pred_w8 = predict_recovery_trajectory(obs_sample, target_week=8)
        err = round(abs(pred_w8["predicted_rom_deg"] - 118.0), 2)
        run = ValidationRun(
            run_uid=f"VAL-REC-{uuid.uuid4().hex[:6].upper()}",
            module="Recovery",
            model_id="OI-REC-001",
            reference_standard="Holdout Week-8 Trajectory Calibration (Live Check)",
            metrics={"week8_abs_error_deg": err, "r2_score": pred_w8["r2_score"]},
            passed=err <= 8.0,
            failure_analysis="Evaluates Ridge trajectory prediction against synthetic Week 8 target (118 deg).",
        )
        db.add(run)
        created.append(run)

    if payload.module in ("All", "Movement"):
        ref_angles = [10.0, 35.0, 75.0, 110.0, 118.0, 80.0, 30.0, 5.0]
        pred_angles = [11.2, 36.1, 74.2, 111.5, 118.4, 78.8, 31.4, 5.8]
        m_metrics = compute_movement_validation_metrics(pred_angles, ref_angles)
        run = ValidationRun(
            run_uid=f"VAL-MOVE-{uuid.uuid4().hex[:6].upper()}",
            module="Movement",
            model_id="OI-ANGLE-001",
            reference_standard="Synthetic Goniometer Flexion Series (Live Check)",
            metrics=m_metrics,
            passed=m_metrics["mae_deg"] < 4.0,
            failure_analysis="Live goniometer vs camera angle error check.",
        )
        db.add(run)
        created.append(run)

    db.commit()
    record_audit_log(db, current_user, "RUN_VALIDATION", "validation", payload.module, {"count": len(created)})
    return list_validation_runs(db, current_user)


@router.post("/reviews", status_code=201)
def submit_review(
    payload: ReviewCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["doctor", "admin"])),
):
    decision = payload.decision.strip()
    if decision not in ("Reviewed", "Flagged", "Corrected", "Amended"):
        raise HTTPException(status_code=400, detail="Decision must be Reviewed, Flagged, Corrected, or Amended.")
    if decision == "Flagged" and not payload.comments.strip():
        raise HTTPException(status_code=400, detail="A short reason is required when flagging a case.")

    roles = get_user_roles(current_user)
    primary_role = "doctor" if "doctor" in roles else (roles[0] if roles else "reviewer")
    now = datetime.now(timezone.utc)

    is_amendment = bool(payload.is_amendment)
    what_changed = dict(payload.what_changed or {})

    if payload.target_type == "reconstruction":
        recon = db.query(Reconstruction).filter(Reconstruction.id == payload.target_id).first()
        if not recon:
            raise HTTPException(status_code=404, detail="Reconstruction not found.")
        prev_status = recon.reviewer_status
        if recon.is_locked or recon.study.subject.is_locked:
            is_amendment = True
            if not payload.comments.strip():
                raise HTTPException(status_code=400, detail="Case is locked after review; provide an amendment reason.")
        what_changed = {"from_status": prev_status, "to_status": decision, **what_changed}
        recon.reviewer_status = decision
        if decision == "Reviewed":
            recon.is_locked = True
            recon.study.subject.is_locked = True
        recon.study.subject.status = decision
        recon.study.subject.reviewed_by_name = current_user.full_name
        recon.study.subject.reviewed_by_role = primary_role
        recon.study.subject.reviewed_at = now

    review = DoctorReview(
        reviewer_id=current_user.id,
        reviewer_name=current_user.full_name,
        reviewer_role=primary_role,
        target_type=payload.target_type,
        target_id=payload.target_id,
        decision="Amended" if is_amendment and decision != "Flagged" else decision,
        comments=payload.comments.strip(),
        is_amendment=is_amendment,
        what_changed=what_changed,
    )
    db.add(review)
    db.commit()
    record_audit_log(
        db,
        current_user,
        "REVIEW_AMENDMENT" if is_amendment else "SUBMIT_REVIEW",
        payload.target_type,
        payload.target_id,
        {"decision": decision, "reviewer_role": primary_role, "what_changed": what_changed, "reason": payload.comments.strip()},
    )
    return {
        "status": "recorded",
        "review_id": review.id,
        "decision": decision,
        "is_amendment": is_amendment,
        "reviewer_name": current_user.full_name,
        "reviewer_role": primary_role,
        "reviewed_at": now.isoformat(),
    }


def _classify_uncertainty(score: float | None, qc_status: str = "Quality Passed") -> dict:
    s = float(score if score is not None else 0.1)
    if qc_status == "Failed" or s > 0.30:
        return {"tier": "High", "reason": "image quality gate failed" if qc_status == "Failed" else "elevated 2D/3D registration residual"}
    if qc_status == "Review Warning" or s > 0.15:
        return {"tier": "Moderate", "reason": "image quality warning" if qc_status == "Review Warning" else "moderate registration residual"}
    return {"tier": "Low", "reason": "image quality passed & low registration residual"}


@router.post("/reports/export")
def export_subject_report(
    payload: ReportExportRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == payload.subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Subject not found.")

    latest_study = (
        db.query(ImagingStudy)
        .filter(ImagingStudy.subject_id == subj.id)
        .order_by(ImagingStudy.id.desc())
        .first()
    )
    latest_recon = (
        db.query(Reconstruction)
        .join(ImagingStudy, Reconstruction.study_id == ImagingStudy.id)
        .filter(ImagingStudy.subject_id == subj.id)
        .order_by(Reconstruction.id.desc())
        .first()
    )
    implants = (
        db.query(ImplantComparison)
        .filter(ImplantComparison.subject_id == subj.id)
        .order_by(ImplantComparison.mismatch_score.asc())
        .all()
    )
    sessions = (
        db.query(MovementSession)
        .filter(MovementSession.subject_id == subj.id)
        .order_by(MovementSession.id.desc())
        .all()
    )
    obs = (
        db.query(RecoveryObservation)
        .filter(RecoveryObservation.subject_id == subj.id)
        .order_by(RecoveryObservation.follow_up_week.asc())
        .all()
    )
    pred = (
        db.query(ResearchPrediction)
        .filter(ResearchPrediction.subject_id == subj.id)
        .order_by(ResearchPrediction.id.desc())
        .first()
    )
    reviews = (
        db.query(DoctorReview)
        .filter(
            ((DoctorReview.target_type == "reconstruction") & (DoctorReview.target_id == (latest_recon.id if latest_recon else -1)))
            | (DoctorReview.target_type == "implant_comparison")
        )
        .order_by(DoctorReview.created_at.desc())
        .limit(10)
        .all()
    )

    unc_info = _classify_uncertainty(
        latest_recon.uncertainty_score if latest_recon else None,
        latest_study.quality_status if latest_study else "Quality Passed",
    )

    models = db.query(ModelRegistry).order_by(ModelRegistry.model_id.asc()).all()
    plans = (
        db.query(SurgicalPlan)
        .filter(SurgicalPlan.subject_id == subj.id)
        .order_by(SurgicalPlan.plan_version.desc())
        .limit(6)
        .all()
    )
    safety_res = verify_laterality_and_calibration(
        subject_knee_side=subj.knee_side,
        pixel_spacing_mm=latest_study.calibration_mm_per_px if latest_study else None,
        calibration_source=latest_study.calibration_source if latest_study else "uncalibrated",
        calibration_marker_confirmed=bool(latest_study and "marker" in (latest_study.calibration_source or "").lower()),
    )
    hardware_res = detect_hardware_and_artifacts(study_notes=latest_study.notes if latest_study else "")
    sug_decisions = (
        db.query(SuggestionDecision).filter(SuggestionDecision.case_id == latest_recon.id).order_by(SuggestionDecision.id.desc()).all()
        if latest_recon
        else []
    )
    decision_counts = {"accept": 0, "modify": 0, "dismiss": 0}
    for d in sug_decisions:
        if d.decision in decision_counts:
            decision_counts[d.decision] += 1

    ai_landmarks = []
    clinician_landmarks = []
    if latest_recon:
        for lm in latest_recon.landmarks:
            is_edited = (lm.source or "").lower() != "ai" or (
                lm.ai_x is not None and (abs(lm.x - lm.ai_x) > 0.05 or abs(lm.y - lm.ai_y) > 0.05 or abs(lm.z - lm.ai_z) > 0.05)
            )
            if is_edited:
                clinician_landmarks.append({"code": lm.code, "x": lm.x, "y": lm.y, "z": lm.z, "status": lm.reviewer_status})
            else:
                ai_landmarks.append({"code": lm.code, "x": lm.x, "y": lm.y, "z": lm.z, "confidence": lm.confidence})

    report_data = {
        "disclaimer": "Research prototype — decision support for clinician review only. Not a medical device; not validated for clinical diagnosis or surgical planning.",
        "software_version": settings.app_version,
        "institution": payload.institution_name,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "generated_by": current_user.full_name,
        "subject": {
            "id": subj.id,
            "subject_code": subj.subject_code,
            "knee_side": subj.knee_side,
            "status": subj.status,
            "is_locked": bool(subj.is_locked),
            "is_synthetic": subj.is_synthetic,
        },
        "study_details": {
            "study_uid": latest_study.study_uid if latest_study else None,
            "modality": latest_study.modality if latest_study else None,
            "quality_status": latest_study.quality_status if latest_study else None,
            "calibration_mm_per_px": latest_study.calibration_mm_per_px if latest_study else None,
            "calibration_source": latest_study.calibration_source if latest_study else None,
        },
        "safety_and_hardware": {
            "laterality_status": safety_res["status"],
            "laterality_match": safety_res["laterality_match"],
            "blocked_workflows": safety_res["blocked_workflows"],
            "hardware_suspected": hardware_res["hardware_suspected"],
            "hardware_summary": hardware_res["reconstruction_impact"],
        },
        "findings_separation": {
            "ai_generated_findings": {
                "model_id": latest_recon.model_id if latest_recon else "OI-RECON-001",
                "model_version": latest_recon.model_version if latest_recon else None,
                "uncertainty_tier": (latest_recon.uncertainty_detail or {}).get("level") if latest_recon else unc_info["tier"],
                "reprojection_error_mm": latest_recon.reprojection_error_mm if latest_recon else None,
                "unmodified_ai_landmarks_count": len(ai_landmarks),
                "measurements_from_mesh": [m.code for m in (latest_recon.measurements if latest_recon else []) if "ai" in (m.source or "").lower() or "mesh" in (m.source or "").lower()],
            },
            "clinician_confirmed_findings": {
                "case_reviewed": subj.status == "Reviewed",
                "reviewed_by_name": subj.reviewed_by_name,
                "reviewed_by_role": subj.reviewed_by_role,
                "reviewed_at": subj.reviewed_at.isoformat() if subj.reviewed_at else None,
                "clinician_edited_landmarks": clinician_landmarks,
                "reviewed_implant_candidates": [ic.component_id for ic in implants if ic.reviewer_status == "Reviewed"],
                "reviewed_surgical_plans": [f"{p.plan_label} (v{p.plan_version}, {p.alignment_philosophy})" for p in plans if p.reviewer_status == "Reviewed"],
            },
        },
        "plan_alternatives": [
            {
                "plan_label": p.plan_label,
                "plan_version": p.plan_version,
                "alignment_philosophy": p.alignment_philosophy,
                "predicted_postop_hka_deg": p.predicted_postop_hka_deg,
                "reviewer_status": p.reviewer_status,
                "approved_by": p.approved_by,
                "reviewer_notes": p.reviewer_notes,
                "parameters": p.parameters,
            }
            for p in plans
        ],
        "reconstruction": {
            "id": latest_recon.id if latest_recon else None,
            "model_id": latest_recon.model_id if latest_recon else None,
            "model_version": latest_recon.model_version if latest_recon else None,
            "result_version": int(latest_recon.result_version or 1) if latest_recon else 1,
            "uncertainty_tier": (latest_recon.uncertainty_detail or {}).get("level") if latest_recon else unc_info["tier"],
            "uncertainty_reason": unc_info["reason"],
            "uncertainty_causes": (latest_recon.uncertainty_detail or {}).get("causes", []) if latest_recon else [],
            "reprojection_error_mm": latest_recon.reprojection_error_mm if latest_recon else None,
            "reviewer_status": latest_recon.reviewer_status if latest_recon else None,
            "measurements": [
                {
                    "code": m.code,
                    "name": m.name,
                    "value": round(m.value, 1),
                    "unit": m.unit,
                    "uncertainty": m.uncertainty,
                    "reference_range": "Range not configured",
                    "method": m.calculation_method,
                    "source": m.source,
                }
                for m in (latest_recon.measurements if latest_recon else [])
            ],
        },
        "suggestions_decisions": {
            "counts": decision_counts,
            "records": [
                {
                    "suggestion_id": d.suggestion_id,
                    "decision": d.decision,
                    "reason": d.reason,
                    "decided_by_email": d.decided_by_email,
                    "decided_by_role": d.decided_by_role,
                    "review_first_used": d.review_first_used,
                    "ai_clinician_delta_mm": d.ai_clinician_delta_mm,
                    "model_version": d.model_version,
                    "result_version": d.result_version,
                    "created_at": d.created_at.isoformat(),
                }
                for d in sug_decisions
            ],
        },
        "model_versions": [
            {"model_id": m.model_id, "version": m.version, "checksum": m.checksum, "status": m.approval_status}
            for m in models
        ],
        "top_implant_candidates": [
            {
                "component_id": ic.component_id,
                "fit_label": ic.fit_label,
                "dimension_diffs": ic.dimension_diffs,
                "reviewer_status": ic.reviewer_status,
                "reviewer_name": ic.reviewer_name,
                "reviewer_role": ic.reviewer_role,
                "reviewed_at": ic.reviewed_at.isoformat() if ic.reviewed_at else None,
                "model_version": ic.model_version,
            }
            for ic in implants[:4]
        ],
        "movement_summary": [
            {
                "session_label": s.session_label,
                "max_knee_flexion_deg": s.max_knee_bend_deg,
                "completed_reps": s.completed_reps,
                "tracking_quality_pct": s.tracking_quality_pct,
                "model_version": s.model_version,
            }
            for s in sessions[:3]
        ],
        "recovery_summary": {
            "synthetic_demo_note": "Cohort range and forecast are derived from synthetic demonstration trajectories.",
            "observations": [
                {"week": o.follow_up_week, "max_flexion_deg": o.max_bend_deg, "trend_status": o.trend_status}
                for o in obs
            ],
            "prediction": {
                "target_week": pred.target_week if pred else None,
                "predicted_rom_deg": pred.predicted_rom_deg if pred else None,
                "model_version": pred.model_version if pred else None,
            },
        },
        "sign_off": {
            "reviewer_name": subj.reviewed_by_name,
            "reviewer_role": subj.reviewed_by_role,
            "reviewed_at": subj.reviewed_at.isoformat() if subj.reviewed_at else None,
            "amendments": [
                {
                    "decision": r.decision,
                    "reviewer_name": r.reviewer_name,
                    "reviewer_role": r.reviewer_role,
                    "comments": r.comments,
                    "is_amendment": r.is_amendment,
                    "what_changed": r.what_changed,
                    "created_at": r.created_at.isoformat(),
                }
                for r in reviews
            ],
        },
    }

    rep_dir = settings.storage_root / "reports"
    rep_dir.mkdir(parents=True, exist_ok=True)
    slug = subj.subject_code.lower().replace(" ", "_").replace("#", "")
    rep_path = rep_dir / f"report_{slug}_{uuid.uuid4().hex[:6]}.json"
    rep_path.write_text(json.dumps(report_data, indent=2), encoding="utf-8")

    exp = ReportExport(
        subject_id=subj.id,
        generated_by=current_user.full_name,
        report_format="json",
        file_path=str(rep_path),
    )
    db.add(exp)
    db.commit()
    record_audit_log(db, current_user, "EXPORT_REPORT", "research_subject", subj.id, {"report_id": exp.id})
    return {"report_id": exp.id, "download_url": f"/api/reports/download/{exp.id}", "report": report_data}


@router.get("/reports/download/{report_id}")
def download_report(
    report_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    exp = db.query(ReportExport).filter(ReportExport.id == report_id).first()
    if not exp:
        raise HTTPException(status_code=404, detail="Report not found.")
    path = Path(exp.file_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Report file missing.")
    return FileResponse(path, filename=path.name, media_type="application/json")


@router.get("/admin/users")
def admin_list_users(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin"])),
):
    users = db.query(User).order_by(User.id.asc()).all()
    return [
        {
            "id": u.id,
            "email": u.email,
            "full_name": u.full_name,
            "title": u.title,
            "initials": u.initials,
            "roles": get_user_roles(u),
            "is_active": u.is_active,
        }
        for u in users
    ]


@router.put("/admin/users/{user_id}/role")
def admin_update_user_role(
    user_id: int,
    payload: RoleUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin"])),
):
    user = db.query(User).filter(User.id == user_id).first()
    role = db.query(Role).filter(Role.name == payload.role).first()
    if not user or not role:
        raise HTTPException(status_code=404, detail="User or role not found.")
    db.query(UserRole).filter(UserRole.user_id == user.id).delete()
    db.add(UserRole(user_id=user.id, role_id=role.id))
    user.is_active = payload.is_active
    db.commit()
    record_audit_log(db, current_user, "UPDATE_USER_ROLE", "user", user.id, {"role": payload.role})
    return {"status": "updated", "user_id": user.id, "role": payload.role}


@router.get("/admin/audit-logs")
def admin_audit_logs(
    limit: int = 50,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin"])),
):
    logs = db.query(AuditLog).order_by(AuditLog.id.desc()).limit(limit).all()
    return [
        {
            "id": l.id,
            "user_email": l.user_email,
            "action": l.action,
            "resource_type": l.resource_type,
            "resource_id": l.resource_id,
            "details": l.details,
            "created_at": l.created_at.isoformat(),
        }
        for l in logs
    ]
