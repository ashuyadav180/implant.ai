"""2D-to-3D Reconstruction background job orchestration & mesh serving."""
import hashlib
import json
from pathlib import Path
import sys
import uuid
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.config import settings
from app.database import SessionLocal, get_db
from app.models import (
    AnatomicalLandmark,
    AuditLog,
    ImagingStudy,
    Measurement,
    MeshAsset,
    ProcessingJob,
    Reconstruction,
    ResearchSubject,
    Suggestion,
    User,
)
from app.schemas.schemas import CalibrationUpdateRequest
from app.security.auth import record_audit_log, require_roles, require_roles_media

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.common.uncertainty.estimator import explain_reconstruction_uncertainty, load_clinical_config
from ai_services.reconstruction.ct_pathway.ct_nnunet import run_ct_nnunet_validation
from ai_services.reconstruction.pipeline import run_reconstruction_pipeline


router = APIRouter(prefix="/api", tags=["reconstruction"])


def _execute_reconstruction_job(job_uid: str, study_id: int) -> None:
    db = SessionLocal()
    try:
        job = db.query(ProcessingJob).filter(ProcessingJob.job_uid == job_uid).first()
        study = db.query(ImagingStudy).filter(ImagingStudy.id == study_id).first()
        if not job or not study:
            return

        job.status = "running"
        job.progress = 20
        job.stage = "Preprocessing & bone segmentation"
        study.subject.status = "Processing"
        db.commit()

        ap_file = next((f for f in study.files if f.view_type == "AP"), None)
        lat_file = next((f for f in study.files if f.view_type == "LATERAL"), None)
        if not ap_file or not lat_file:
            raise ValueError("Both AP and Lateral radiographs are required for 3D reconstruction.")

        job.progress = 55
        job.stage = "2D-to-3D SSM fitting & mesh generation"
        db.commit()

        mesh_dir = settings.storage_root / "meshes" / f"study_{study.id}_{uuid.uuid4().hex[:4]}"
        recon_out = run_reconstruction_pipeline(
            ap_file.file_path,
            lat_file.file_path,
            mesh_dir,
            side=study.subject.knee_side,
            calibration_mm_per_px=study.calibration_mm_per_px,
            calibration_source=study.calibration_source or "Manual default (no physical calibration marker)",
        )

        ssm_dump = dict(recon_out["ssm_parameters"])
        ssm_dump["fit_residual"] = recon_out.get("fit_residual", 0.25)
        ssm_dump["ap_lat_disagreement_mm"] = recon_out.get("ap_lat_disagreement_mm", 1.2)

        recon = Reconstruction(
            study_id=study.id,
            status="Complete",
            progress=100,
            model_id=recon_out["model_id"],
            model_version=recon_out["model_version"],
            uncertainty_score=recon_out["uncertainty_score"],
            uncertainty_detail=recon_out.get("uncertainty_detail", {}),
            reprojection_error_mm=recon_out.get("reprojection_error_mm", 1.4),
            result_version=1,
            keypoints_2d=recon_out.get("keypoints_2d", {}),
            segmentation_boxes=recon_out.get("segmentation_summary", {}),
            quality_warnings=recon_out["warnings"],
            reviewer_status="Ready for review",
            ssm_parameters=ssm_dump,
        )
        db.add(recon)
        db.flush()

        for bone_key in ("femur", "tibia", "fibula", "patella"):
            if bone_key in recon_out["meshes"]:
                m_info = recon_out["meshes"][bone_key]
                db.add(
                    MeshAsset(
                        reconstruction_id=recon.id,
                        bone_name=bone_key,
                        file_format="json",
                        file_path=m_info["json_path"],
                        vertex_count=m_info["vertex_count"],
                        face_count=m_info["face_count"],
                        bounding_box=m_info["bounding_box"],
                    )
                )

        for lm in recon_out["landmarks_3d"]:
            db.add(
                AnatomicalLandmark(
                    reconstruction_id=recon.id,
                    name=lm["name"],
                    code=lm["code"],
                    x=lm["x"],
                    y=lm["y"],
                    z=lm["z"],
                    ai_x=lm["x"],
                    ai_y=lm["y"],
                    ai_z=lm["z"],
                    coordinate_system=lm["coordinate_system"],
                    confidence=lm["confidence"],
                    source=lm["source"],
                    model_version=lm["model_version"],
                )
            )

        for m in recon_out["measurements"]:
            db.add(
                Measurement(
                    reconstruction_id=recon.id,
                    name=m["name"],
                    code=m["code"],
                    value=m["value"],
                    unit=m["unit"],
                    calculation_method=m["calculation_method"],
                    uncertainty=m["uncertainty"],
                    source=m["source"],
                )
            )

        study.subject.status = "Ready for review"
        job.status = "completed"
        job.progress = 100
        job.stage = "Complete"
        job.result_ref = {"reconstruction_id": recon.id, "study_id": study.id}
        db.commit()
    except Exception as exc:
        if "job" in locals() and job:
            job.status = "failed"
            job.stage = "Failed"
            job.error_message = str(exc)
            db.commit()
    finally:
        db.close()


@router.post("/reconstruction/{study_id}/run", status_code=202)
def start_reconstruction(
    study_id: int,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    study = db.query(ImagingStudy).filter(ImagingStudy.id == study_id).first()
    if not study:
        raise HTTPException(status_code=404, detail="Imaging study not found.")

    job_uid = f"JOB-{uuid.uuid4().hex[:10].upper()}"
    job = ProcessingJob(
        job_uid=job_uid,
        job_type="reconstruction",
        subject_id=study.subject_id,
        status="queued",
        progress=5,
        stage="Queued for 2D-to-3D reconstruction",
    )
    db.add(job)
    db.commit()

    background_tasks.add_task(_execute_reconstruction_job, job_uid, study.id)
    record_audit_log(db, current_user, "START_RECONSTRUCTION", "imaging_study", study.id, {"job_uid": job_uid})
    return {"job_id": job_uid, "status": job.status, "study_id": study.id}


@router.get("/jobs/{job_uid}")
def get_job_status(
    job_uid: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    job = db.query(ProcessingJob).filter(ProcessingJob.job_uid == job_uid).first()
    if not job:
        raise HTTPException(status_code=404, detail="Processing job not found.")
    return {
        "job_id": job.job_uid,
        "job_type": job.job_type,
        "status": job.status,
        "progress": job.progress,
        "stage": job.stage,
        "result_ref": job.result_ref,
        "error_message": job.error_message,
    }


def _serialize_reconstruction(recon: Reconstruction, db: Session | None = None) -> dict:
    study = recon.study
    cfg = load_clinical_config()
    pert_cfg = cfg.get("landmark_perturbation_mm", {})
    pert_configured = pert_cfg.get("status") == "confirmed" and pert_cfg.get("value") is not None
    avg_lmk_conf = round(sum(lm.confidence for lm in recon.landmarks) / len(recon.landmarks), 3) if recon.landmarks else 0.85
    u_detail = dict(
        recon.uncertainty_detail
        or explain_reconstruction_uncertainty(
            qc_score=study.quality_score,
            qc_warnings=recon.quality_warnings or study.quality_warnings or [],
            fit_residual=float((recon.ssm_parameters or {}).get("fit_residual", 0.25)),
            landmark_confidence=avg_lmk_conf,
            calibration_source=study.calibration_source or "",
            ap_lat_disagreement_mm=float((recon.ssm_parameters or {}).get("ap_lat_disagreement_mm", 1.2)),
            reprojection_error_mm=recon.reprojection_error_mm,
            config=cfg,
        )
    )
    if u_detail.get("thresholds_status") != "confirmed":
        u_detail.setdefault("provisional_rule_id", "OI-REG-001")

    topology_reports = {}
    for m in recon.mesh_assets:
        p = Path(m.file_path)
        if p.exists():
            try:
                raw_m = json.loads(p.read_text(encoding="utf-8"))
                topology_reports[m.bone_name] = {
                    "mesh_source": raw_m.get("mesh_source", "X-ray-estimated"),
                    "reconstruction_method": raw_m.get("reconstruction_method", "OI-SSM-001+OI-REG-001"),
                    "version": raw_m.get("version", recon.model_version),
                    "coordinate_frame": raw_m.get("coordinate_frame", "Standard-RAS-mm"),
                    **(raw_m.get("topology_report") or {}),
                }
            except Exception:
                pass

    cal_history = []
    studies_for_subject = []
    duplicate_detected = False
    if db is not None:
        cal_logs = (
            db.query(AuditLog)
            .filter(
                AuditLog.resource_type == "imaging_study",
                AuditLog.resource_id == str(study.id),
                AuditLog.action == "UPDATE_CALIBRATION",
            )
            .order_by(AuditLog.id.desc())
            .all()
        )
        cal_history = [
            {
                "id": c.id,
                "clinician": c.user_email,
                "timestamp": c.created_at.isoformat(),
                **(c.details or {}),
            }
            for c in cal_logs
        ]
        subj_studies = db.query(ImagingStudy).filter(ImagingStudy.subject_id == study.subject_id).order_by(ImagingStudy.id.desc()).all()
        for st in subj_studies:
            latest_r = st.reconstructions[-1] if st.reconstructions else None
            studies_for_subject.append({
                "study_id": st.id,
                "study_uid": st.study_uid,
                "reconstruction_id": latest_r.id if latest_r else None,
                "quality_status": st.quality_status,
                "calibration_source": st.calibration_source,
                "created_at": st.created_at.isoformat(),
            })
    dicom_meta = []
    file_hashes = []
    for f in study.files:
        fp = Path(f.file_path)
        sha = hashlib.sha256(fp.read_bytes()).hexdigest() if fp.exists() else ""
        if sha:
            file_hashes.append(sha)
        dicom_meta.append({
            "file_id": f.id,
            "view_type": f.view_type,
            "filename": f.original_filename,
            "mime_type": f.mime_type,
            "dimensions_px": f"{f.width_px}×{f.height_px}",
            "pixel_spacing_mm": study.calibration_mm_per_px,
            "sha256_prefix": sha[:12],
            "qc_metrics": f.qc_metrics or {},
        })
    if len(file_hashes) != len(set(file_hashes)):
        duplicate_detected = True
    what_changed = []
    result_updated_at = recon.created_at.isoformat()
    if db is not None:
        recent_changes = (
            db.query(AuditLog)
            .filter(
                AuditLog.action.in_(["UPDATE_LANDMARK", "UPDATE_CALIBRATION", "DECIDE_SUGGESTION", "VOICE_UPDATE_LANDMARK"]),
                AuditLog.resource_id.in_([str(recon.id), str(study.id), str(study.subject_id)]),
            )
            .order_by(AuditLog.id.desc())
            .limit(8)
            .all()
        )
        if recent_changes:
            result_updated_at = recent_changes[0].created_at.isoformat()
        for ch in recent_changes:
            what_changed.append({
                "action": ch.action,
                "user": ch.user_email,
                "timestamp": ch.created_at.isoformat(),
                "details": ch.details or {},
            })

    return {
        "id": recon.id,
        "study_id": study.id,
        "subject_id": study.subject_id,
        "subject_code": study.subject.subject_code,
        "knee_side": study.subject.knee_side,
        "is_synthetic": bool(study.subject.is_synthetic),
        "status": recon.status,
        "progress": recon.progress,
        "model_id": recon.model_id,
        "model_version": recon.model_version,
        "uncertainty_score": recon.uncertainty_score,
        "uncertainty_detail": u_detail,
        "reprojection_error_mm": recon.reprojection_error_mm or 1.4,
        "result_version": int(recon.result_version or 1),
        "result_updated_at": result_updated_at,
        "what_changed": what_changed,
        "clinical_config": cfg,
        "feature_flags": {
            "interop": settings.feature_interop,
            "dicom_viewer": settings.feature_dicom_viewer,
        },
        "keypoints_2d": recon.keypoints_2d or {},
        "segmentation_boxes": recon.segmentation_boxes or {},
        "quality_status": study.quality_status,
        "quality_warnings": recon.quality_warnings,
        "reviewer_status": recon.reviewer_status,
        "is_locked": bool(recon.is_locked or study.subject.is_locked),
        "reviewed_by_name": study.subject.reviewed_by_name,
        "reviewed_by_role": study.subject.reviewed_by_role,
        "reviewed_at": study.subject.reviewed_at.isoformat() if study.subject.reviewed_at else None,
        "ssm_parameters": recon.ssm_parameters,
        "created_at": recon.created_at.isoformat(),
        "xrays": [
            {
                "id": f.id,
                "view_type": f.view_type,
                "original_filename": f.original_filename,
                "width_px": f.width_px,
                "height_px": f.height_px,
                "qc_metrics": f.qc_metrics,
                "url": f"/api/imaging/file/{f.id}",
            }
            for f in study.files
        ],
        "calibration_mm_per_px": study.calibration_mm_per_px,
        "calibration_source": study.calibration_source or "Manual default (unverified magnification)",
        "calibration_history": cal_history,
        "dicom_metadata": dicom_meta,
        "duplicate_study_detected": duplicate_detected,
        "studies_for_subject": studies_for_subject,
        "topology_reports": topology_reports,
        "meshes": [
            {
                "id": m.id,
                "bone_name": m.bone_name,
                "vertex_count": m.vertex_count,
                "face_count": m.face_count,
                "bounding_box": m.bounding_box,
                "url": f"/api/reconstruction/{recon.id}/mesh/{m.bone_name}",
                "obj_url": f"/api/reconstruction/{recon.id}/mesh/{m.bone_name}?format=obj",
                "stl_url": f"/api/reconstruction/{recon.id}/mesh/{m.bone_name}?format=stl",
            }
            for m in recon.mesh_assets
        ],
        "landmarks": [
            {
                "id": lm.id,
                "code": lm.code,
                "name": lm.name,
                "x": lm.x,
                "y": lm.y,
                "z": lm.z,
                "ai_x": lm.ai_x if lm.ai_x is not None else lm.x,
                "ai_y": lm.ai_y if lm.ai_y is not None else lm.y,
                "ai_z": lm.ai_z if lm.ai_z is not None else lm.z,
                "coordinate_system": lm.coordinate_system,
                "confidence": lm.confidence,
                "source": lm.source,
                "model_version": lm.model_version,
                "reviewer_status": lm.reviewer_status,
                "version": lm.version,
            }
            for lm in recon.landmarks
        ],
        "measurements": [
            {
                "id": m.id,
                "code": m.code,
                "name": m.name,
                "value": m.value,
                "unit": m.unit,
                "calculation_method": m.calculation_method,
                "uncertainty": m.uncertainty if pert_configured else None,
                "uncertainty_configured": pert_configured,
                "source": m.source,
                "reviewer_status": m.reviewer_status,
            }
            for m in recon.measurements
        ],
    }


@router.get("/reconstruction/{recon_id}")
def get_reconstruction(
    recon_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    recon = db.query(Reconstruction).filter(Reconstruction.id == recon_id).first()
    if not recon:
        raise HTTPException(status_code=404, detail="Reconstruction not found.")
    return _serialize_reconstruction(recon, db)


@router.get("/reconstruction/subject/{subject_id}/latest")
def get_latest_reconstruction_for_subject(
    subject_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Subject not found.")
    recons = (
        db.query(Reconstruction)
        .join(ImagingStudy, Reconstruction.study_id == ImagingStudy.id)
        .filter(ImagingStudy.subject_id == subject_id)
        .order_by(Reconstruction.id.desc())
        .all()
    )
    if not recons:
        raise HTTPException(status_code=404, detail="No reconstruction available for this subject.")
    return _serialize_reconstruction(recons[0], db)


@router.get("/reconstruction/{recon_id}/quality-report")
def get_reconstruction_quality_report(
    recon_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    recon = db.query(Reconstruction).filter(Reconstruction.id == recon_id).first()
    if not recon:
        raise HTTPException(status_code=404, detail="Reconstruction not found.")
    data = _serialize_reconstruction(recon, db)
    return {
        "reconstruction_id": recon.id,
        "subject_code": data["subject_code"],
        "model_id": data["model_id"],
        "model_version": data["model_version"],
        "coordinate_frame": "Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)",
        "topology_reports": data["topology_reports"],
        "anatomical_accuracy_note": "Topology validity does not verify patient-specific anatomical accuracy; shape fitted from 2D synthetic radiographs.",
        "uncertainty_detail": data["uncertainty_detail"],
        "reprojection_error_mm": data["reprojection_error_mm"],
        "quality_status": data["quality_status"],
        "quality_warnings": data["quality_warnings"],
        "calibration_source": data["calibration_source"],
        "calibration_mm_per_px": data["calibration_mm_per_px"],
    }


@router.get("/reconstruction/{recon_id}/mesh/{bone_name}")
def get_reconstruction_mesh(
    recon_id: int,
    bone_name: str,
    format: str = "json",
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles_media(["admin", "doctor", "researcher"])),
):
    asset = (
        db.query(MeshAsset)
        .filter(MeshAsset.reconstruction_id == recon_id, MeshAsset.bone_name == bone_name.lower())
        .first()
    )
    if not asset:
        raise HTTPException(status_code=404, detail="Mesh asset not found.")
    json_path = Path(asset.file_path)
    fmt = format.lower()
    if fmt == "obj":
        obj_path = json_path.with_suffix(".obj")
        if not obj_path.exists():
            raise HTTPException(status_code=404, detail="OBJ mesh export missing.")
        return FileResponse(obj_path, filename=f"recon_{recon_id}_{bone_name}.obj", media_type="text/plain")
    if fmt == "stl":
        stl_path = json_path.with_suffix(".stl")
        if not stl_path.exists():
            raise HTTPException(status_code=404, detail="STL mesh export missing.")
        return FileResponse(stl_path, filename=f"recon_{recon_id}_{bone_name}.stl", media_type="application/sla")

    if not json_path.exists():
        raise HTTPException(status_code=404, detail="JSON mesh missing.")
    return json.loads(json_path.read_text(encoding="utf-8"))


@router.post("/reconstruction/{recon_id}/ct-validate")
def validate_against_ct_pathway(
    recon_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    recon = db.query(Reconstruction).filter(Reconstruction.id == recon_id).first()
    if not recon:
        raise HTTPException(status_code=404, detail="Reconstruction not found.")
    result = run_ct_nnunet_validation(recon.ssm_parameters or {})
    record_audit_log(db, current_user, "RUN_CT_NNUNET_VALIDATION", "reconstruction", recon.id, result["surface_registration_metrics"])
    return result


@router.put("/reconstruction/{recon_id}/calibration")
def update_manual_calibration(
    recon_id: int,
    payload: CalibrationUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["doctor"])),
):
    recon = db.query(Reconstruction).filter(Reconstruction.id == recon_id).first()
    if not recon:
        raise HTTPException(status_code=404, detail="Reconstruction not found.")
    if payload.calibration_mm_per_px <= 0.01 or payload.calibration_mm_per_px > 2.0:
        raise HTTPException(status_code=400, detail="Calibration scale must be between 0.01 and 2.0 mm/px.")

    study = recon.study
    prev_scale = study.calibration_mm_per_px
    study.calibration_mm_per_px = round(float(payload.calibration_mm_per_px), 4)
    study.calibration_source = payload.calibration_source
    recon.result_version = int(recon.result_version or 1) + 1
    db.query(Suggestion).filter(
        Suggestion.case_id == recon.id,
        Suggestion.result_version < recon.result_version,
        Suggestion.status == "new",
    ).update({
        "status": "superseded",
        "superseded_reason": f"Superseded by calibration update ({prev_scale} -> {study.calibration_mm_per_px} mm/px, result v{recon.result_version})",
    })
    avg_lmk_conf = round(sum(lm.confidence for lm in recon.landmarks) / len(recon.landmarks), 3) if recon.landmarks else 0.85
    recon.uncertainty_detail = explain_reconstruction_uncertainty(
        qc_score=study.quality_score,
        qc_warnings=recon.quality_warnings or [],
        fit_residual=float((recon.ssm_parameters or {}).get("fit_residual", 0.25)),
        landmark_confidence=avg_lmk_conf,
        calibration_source=study.calibration_source,
        ap_lat_disagreement_mm=float((recon.ssm_parameters or {}).get("ap_lat_disagreement_mm", 1.2)),
        reprojection_error_mm=recon.reprojection_error_mm,
    )
    db.commit()
    record_audit_log(
        db,
        current_user,
        "UPDATE_CALIBRATION",
        "imaging_study",
        study.id,
        {
            "from_mm_per_px": prev_scale,
            "to_mm_per_px": study.calibration_mm_per_px,
            "source": study.calibration_source,
            "known_length_mm": payload.known_length_mm,
            "pixel_distance": payload.pixel_distance,
            "selected_points": payload.selected_points,
        },
    )
    return _serialize_reconstruction(recon, db)
