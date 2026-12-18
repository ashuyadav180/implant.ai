"""Feature-flagged DICOMweb import & HL7 FHIR R4 export routes (R11)."""
from pathlib import Path
import sys
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import ImagingStudy, Reconstruction, ResearchSubject, User
from app.security.auth import record_audit_log, require_roles

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.interop.fhir_dicomweb import export_dicom_sr_payload, export_fhir_bundle, import_dicomweb_study

router = APIRouter(prefix="/api/interop", tags=["interop"])


def _require_interop_flag():
    if not settings.feature_interop:
        raise HTTPException(
            status_code=404,
            detail="Interoperability module is disabled (set FEATURE_INTEROP=true to enable).",
        )


class DicomwebImportRequest(BaseModel):
    wado_base_url: str
    study_instance_uid: str


@router.post("/dicomweb/import")
def dicomweb_import(
    payload: DicomwebImportRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["doctor", "admin"])),
):
    _require_interop_flag()
    try:
        study_meta = import_dicomweb_study(payload.wado_base_url, payload.study_instance_uid)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"DICOMweb WADO-RS request failed: {exc}") from exc
    record_audit_log(db, current_user, "DICOMWEB_IMPORT", "imaging_study", payload.study_instance_uid, {"instances": study_meta["instance_count"]})
    return study_meta


@router.get("/fhir/subject/{subject_id}/bundle")
def export_subject_fhir_bundle(
    subject_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    _require_interop_flag()
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Research subject not found.")
    study = db.query(ImagingStudy).filter(ImagingStudy.subject_id == subject_id).order_by(ImagingStudy.id.desc()).first()
    recon = (
        db.query(Reconstruction).filter(Reconstruction.study_id == study.id).order_by(Reconstruction.id.desc()).first()
        if study
        else None
    )
    measurements = [
        {
            "code": m.code,
            "name": m.name,
            "value": m.value,
            "unit": m.unit,
            "calculation_method": m.calculation_method,
            "uncertainty": m.uncertainty,
            "reference_range": "Range not configured",
        }
        for m in (recon.measurements if recon else [])
    ]
    bundle = export_fhir_bundle(
        subject_code=subj.subject_code,
        knee_side=subj.knee_side,
        study_uid=study.study_uid if study else f"SUBJ-{subj.id}",
        wado_endpoint=None,
        measurements=measurements,
        report_summary={
            "reviewer_status": recon.reviewer_status if recon else subj.status,
            "uncertainty_tier": (recon.uncertainty_detail or {}).get("level", "Moderate") if recon else "High",
        },
    )
    record_audit_log(db, current_user, "FHIR_BUNDLE_EXPORT", "research_subject", subj.id)
    return bundle


@router.get("/dicom-sr/subject/{subject_id}")
def export_subject_dicom_sr(
    subject_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    _require_interop_flag()
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Research subject not found.")
    study = db.query(ImagingStudy).filter(ImagingStudy.subject_id == subject_id).order_by(ImagingStudy.id.desc()).first()
    recon = (
        db.query(Reconstruction).filter(Reconstruction.study_id == study.id).order_by(Reconstruction.id.desc()).first()
        if study
        else None
    )
    measurements = [
        {"code": m.code, "name": m.name, "value": m.value, "unit": m.unit, "calculation_method": m.calculation_method}
        for m in (recon.measurements if recon else [])
    ]
    sr = export_dicom_sr_payload(
        subject_code=subj.subject_code,
        knee_side=subj.knee_side,
        study_uid=study.study_uid if study else f"SUBJ-{subj.id}",
        measurements=measurements,
        uncertainty_tier=(recon.uncertainty_detail or {}).get("level", "Moderate") if recon else "High",
        model_version=f"{recon.model_id}@{recon.model_version}" if recon else "OI-RECON-001",
    )
    record_audit_log(db, current_user, "DICOM_SR_EXPORT", "research_subject", subj.id)
    return sr
