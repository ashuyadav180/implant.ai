"""Radiograph upload, quality control (OI-QC-001), and imaging retrieval endpoints."""
from io import BytesIO
from pathlib import Path
import sys
import uuid
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from PIL import Image, UnidentifiedImageError
import pydicom
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import ImagingFile, ImagingStudy, ResearchSubject, User
from app.security.auth import record_audit_log, require_roles, require_roles_media

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.common.preprocessing.dicom_handler import process_dicom_radiograph
from ai_services.common.quality_control.qc import assess_xray_quality


router = APIRouter(prefix="/api/imaging", tags=["imaging"])

ALLOWED_EXTENSIONS = {".png", ".jpg", ".jpeg", ".bmp", ".webp", ".tif", ".tiff", ".dcm", ".dicom"}
ALLOWED_MIME_TYPES = {
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/bmp",
    "image/webp",
    "image/tiff",
    "application/dicom",
    "application/octet-stream",  # permitted only for .dcm/.dicom when browser sends generic binary MIME
}
MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MB


def _validate_upload_content(ext: str, content_type: str | None, content: bytes) -> None:
    mime = (content_type or "").split(";")[0].strip().lower()
    is_dicom = ext in {".dcm", ".dicom"}
    if mime:
        if mime not in ALLOWED_MIME_TYPES:
            raise HTTPException(status_code=400, detail=f"Unsupported MIME type '{mime}'.")
        if mime == "application/octet-stream" and not is_dicom:
            raise HTTPException(status_code=400, detail="Binary octet-stream MIME is only permitted for DICOM files.")

    if is_dicom:
        try:
            ds = pydicom.dcmread(BytesIO(content), force=False)
            if not hasattr(ds, "PixelData") and not hasattr(ds, "Rows"):
                raise HTTPException(status_code=400, detail="DICOM file is missing image pixel metadata.")
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Uploaded file failed DICOM sanity check.") from exc
    else:
        try:
            with Image.open(BytesIO(content)) as img:
                img.verify()
        except (UnidentifiedImageError, Exception) as exc:
            raise HTTPException(status_code=400, detail="Uploaded image file is corrupted or invalid.") from exc


def _save_upload(upload: UploadFile, dest_dir: Path, prefix: str) -> tuple[Path, int, dict]:
    ext = Path(upload.filename or "xray.png").suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )
    content = upload.file.read()
    if len(content) == 0 or len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=400, detail="File must be between 1 byte and 20 MB.")

    _validate_upload_content(ext, upload.content_type, content)

    dest_dir.mkdir(parents=True, exist_ok=True)
    out_path = dest_dir / f"{prefix}_{uuid.uuid4().hex[:8]}{ext}"
    out_path.write_bytes(content)

    dicom_meta = {}
    if ext in {".dcm", ".dicom"}:
        png_path = out_path.with_suffix(".png")
        dicom_meta = process_dicom_radiograph(out_path, png_path)
        out_path = png_path

    return out_path, len(content), dicom_meta


@router.post("/upload", status_code=201)
def upload_imaging_study(
    subject_id: int = Form(...),
    calibration_mm_per_px: float = Form(0.22),
    notes: str = Form(""),
    ap_file: UploadFile = File(...),
    lateral_file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Research subject not found.")

    study_uid = f"STUDY-{subj.id}-{uuid.uuid4().hex[:6].upper()}"
    upload_dir = settings.storage_root / "uploads" / study_uid

    ap_path, ap_bytes, ap_dcm = _save_upload(ap_file, upload_dir, "ap")
    lat_path, lat_bytes, lat_dcm = _save_upload(lateral_file, upload_dir, "lateral")

    calib_source = "Manual calibration (verify against physical magnification marker)"
    if ap_dcm.get("calibration_mm_per_px"):
        calibration_mm_per_px = ap_dcm["calibration_mm_per_px"]
        calib_source = "DICOM ImagerPixelSpacing / PixelSpacing"

    qc_ap = assess_xray_quality(ap_path, expected_view="AP")
    qc_lat = assess_xray_quality(lat_path, expected_view="LATERAL")

    avg_score = round(0.5 * (qc_ap["quality_score"] + qc_lat["quality_score"]), 3)
    warnings = list(dict.fromkeys(
        qc_ap["warnings"]
        + qc_lat["warnings"]
        + ap_dcm.get("phi_warnings", [])
        + lat_dcm.get("phi_warnings", [])
    ))
    overall_status = "Quality Passed" if (qc_ap["passed"] and qc_lat["passed"] and avg_score >= 0.75) else (
        "Review Warning" if (qc_ap["passed"] and qc_lat["passed"]) else "Failed"
    )

    study = ImagingStudy(
        subject_id=subj.id,
        study_uid=study_uid,
        quality_status=overall_status,
        quality_score=avg_score,
        quality_warnings=warnings,
        calibration_mm_per_px=calibration_mm_per_px,
        calibration_source=calib_source,
        notes=notes,
    )
    db.add(study)
    db.flush()

    f_ap = ImagingFile(
        study_id=study.id,
        view_type="AP",
        file_path=str(ap_path),
        original_filename=ap_file.filename or ap_path.name,
        mime_type=ap_file.content_type or "image/png",
        width_px=qc_ap["metrics"].get("width_px", 0),
        height_px=qc_ap["metrics"].get("height_px", 0),
        file_size_bytes=ap_bytes,
        qc_metrics=qc_ap["metrics"],
    )
    f_lat = ImagingFile(
        study_id=study.id,
        view_type="LATERAL",
        file_path=str(lat_path),
        original_filename=lateral_file.filename or lat_path.name,
        mime_type=lateral_file.content_type or "image/png",
        width_px=qc_lat["metrics"].get("width_px", 0),
        height_px=qc_lat["metrics"].get("height_px", 0),
        file_size_bytes=lat_bytes,
        qc_metrics=qc_lat["metrics"],
    )
    db.add_all([f_ap, f_lat])

    subj.xray_quality_label = "Clear" if overall_status == "Quality Passed" else overall_status
    subj.status = "Uploaded"
    db.commit()
    db.refresh(study)

    record_audit_log(db, current_user, "UPLOAD_IMAGING_STUDY", "imaging_study", study.id, {"status": overall_status})

    return {
        "study_id": study.id,
        "study_uid": study.study_uid,
        "subject_id": subj.id,
        "quality_status": study.quality_status,
        "quality_score": study.quality_score,
        "quality_warnings": study.quality_warnings,
        "files": [
            {"id": f_ap.id, "view_type": "AP", "url": f"/api/imaging/file/{f_ap.id}", "qc": qc_ap},
            {"id": f_lat.id, "view_type": "LATERAL", "url": f"/api/imaging/file/{f_lat.id}", "qc": qc_lat},
        ],
    }


@router.get("/{study_id}")
def get_imaging_study(
    study_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    study = db.query(ImagingStudy).filter(ImagingStudy.id == study_id).first()
    if not study:
        raise HTTPException(status_code=404, detail="Imaging study not found.")
    return {
        "id": study.id,
        "subject_id": study.subject_id,
        "study_uid": study.study_uid,
        "quality_status": study.quality_status,
        "quality_score": study.quality_score,
        "quality_warnings": study.quality_warnings,
        "calibration_mm_per_px": study.calibration_mm_per_px,
        "files": [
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
    }


@router.get("/file/{file_id}")
def get_imaging_file(
    file_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles_media(["admin", "doctor", "researcher"])),
):
    img_file = db.query(ImagingFile).filter(ImagingFile.id == file_id).first()
    if not img_file:
        raise HTTPException(status_code=404, detail="Image file not found.")
    path = Path(img_file.file_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Stored image file missing on disk.")
    return FileResponse(path, media_type=img_file.mime_type)
