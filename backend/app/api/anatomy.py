"""Anatomical landmarks, geometric measurements, edit history, and reviewer corrections."""
from pathlib import Path
import sys
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AnatomicalLandmark, AuditLog, DoctorReview, Measurement, Reconstruction, Suggestion, User
from app.schemas.schemas import LandmarkUpdate
from app.security.auth import get_current_user, get_user_roles, record_audit_log, require_roles

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.anatomy.measurements.geometry import compute_knee_measurements
from ai_services.common.uncertainty.estimator import load_clinical_config


router = APIRouter(prefix="/api/anatomy", tags=["anatomy"])


@router.post("/{recon_id}/analyse")
def analyse_anatomy(
    recon_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    recon = db.query(Reconstruction).filter(Reconstruction.id == recon_id).first()
    if not recon:
        raise HTTPException(status_code=404, detail="Reconstruction not found.")

    cfg = load_clinical_config()
    p_cfg = cfg.get("landmark_perturbation_mm", {})
    pert_mm = float(p_cfg["value"]) if (p_cfg.get("status") == "confirmed" and p_cfg.get("value") is not None) else None

    lm_dicts = [
        {"code": lm.code, "name": lm.name, "x": lm.x, "y": lm.y, "z": lm.z}
        for lm in recon.landmarks
    ]
    computed = compute_knee_measurements(lm_dicts, ssm_params=None, perturbation_mm=pert_mm)

    recon.result_version = int(recon.result_version or 1) + 1
    db.query(Suggestion).filter(
        Suggestion.case_id == recon.id,
        Suggestion.result_version < recon.result_version,
        Suggestion.status == "new",
    ).update({
        "status": "superseded",
        "superseded_reason": f"Superseded by landmark/measurement recomputation (result v{recon.result_version})",
    })

    db.query(Measurement).filter(Measurement.reconstruction_id == recon.id).delete()
    for m in computed:
        db.add(
            Measurement(
                reconstruction_id=recon.id,
                code=m["code"],
                name=m["name"],
                value=m["value"],
                unit=m["unit"],
                calculation_method=m["calculation_method"],
                uncertainty=m["uncertainty"],
                source="Reviewer-Adjusted Landmarks" if any(l.source == "Reviewer" for l in recon.landmarks) else m["source"],
            )
        )
    db.commit()
    record_audit_log(db, current_user, "RECOMPUTE_ANATOMY_MEASUREMENTS", "reconstruction", recon.id)
    return get_measurements(recon_id, db, current_user)


@router.get("/{recon_id}/measurements")
def get_measurements(
    recon_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    recon = db.query(Reconstruction).filter(Reconstruction.id == recon_id).first()
    if not recon:
        raise HTTPException(status_code=404, detail="Reconstruction not found.")
    lm_ids = [lm.id for lm in recon.landmarks]
    edit_logs = (
        db.query(AuditLog)
        .filter(AuditLog.resource_type == "anatomical_landmark", AuditLog.resource_id.in_([str(i) for i in lm_ids]))
        .order_by(AuditLog.created_at.desc())
        .all()
        if lm_ids
        else []
    )
    return {
        "reconstruction_id": recon.id,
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
                "uncertainty": m.uncertainty,
                "source": m.source,
                "reviewer_status": m.reviewer_status,
            }
            for m in recon.measurements
        ],
        "edit_history": [
            {
                "id": log.id,
                "user_email": log.user_email,
                "action": log.action,
                "details": log.details,
                "created_at": log.created_at.isoformat(),
            }
            for log in edit_logs
        ],
    }


@router.put("/landmarks/{landmark_id}")
def update_landmark(
    landmark_id: int,
    payload: LandmarkUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["doctor", "admin"])),
):
    lm = db.query(AnatomicalLandmark).filter(AnatomicalLandmark.id == landmark_id).first()
    if not lm:
        raise HTTPException(status_code=404, detail="Landmark not found.")

    recon = lm.reconstruction
    is_locked = bool(recon.is_locked or recon.study.subject.is_locked)
    if is_locked and not payload.amendment_reason.strip():
        raise HTTPException(
            status_code=400,
            detail="Case is locked after review; provide an amendment reason to modify landmarks.",
        )

    if lm.ai_x is None:
        lm.ai_x, lm.ai_y, lm.ai_z = lm.x, lm.y, lm.z

    prev = {"x": lm.x, "y": lm.y, "z": lm.z}
    lm.x = payload.x
    lm.y = payload.y
    lm.z = payload.z
    lm.source = "Reviewer"
    lm.reviewer_status = payload.reviewer_status
    lm.version = (lm.version or 1) + 1

    roles = get_user_roles(current_user)
    primary_role = "doctor" if "doctor" in roles else (roles[0] if roles else "reviewer")
    if is_locked:
        db.add(
            DoctorReview(
                reviewer_id=current_user.id,
                reviewer_name=current_user.full_name,
                reviewer_role=primary_role,
                target_type="anatomical_landmark",
                target_id=lm.id,
                decision="Amended",
                comments=payload.amendment_reason.strip(),
                is_amendment=True,
                what_changed={"code": lm.code, "from": prev, "to": {"x": lm.x, "y": lm.y, "z": lm.z}},
            )
        )

    db.commit()
    record_audit_log(
        db,
        current_user,
        "AMEND_LANDMARK" if is_locked else "UPDATE_LANDMARK",
        "anatomical_landmark",
        lm.id,
        {
            "code": lm.code,
            "from": prev,
            "to": {"x": lm.x, "y": lm.y, "z": lm.z},
            "reason": payload.amendment_reason.strip() or "Clinician adjustment",
        },
    )
    return analyse_anatomy(lm.reconstruction_id, db, current_user)
