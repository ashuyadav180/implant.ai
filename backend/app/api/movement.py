"""Camera-based knee movement analysis and session logging endpoints."""
from pathlib import Path
import sys
import uuid
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import MovementMeasurement, MovementSession, RecoveryObservation, ResearchSubject, User
from app.schemas.schemas import MovementAnalyzeRequest
from app.security.auth import record_audit_log, require_roles

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.movement.angle_calculation.angles import analyze_angle_timeseries
from ai_services.movement.pose_estimation.analyzer import analyze_uploaded_video_motion
from ai_services.recovery.models.predictor import COHORT_CURVE


router = APIRouter(prefix="/api/movement", tags=["movement"])


@router.get("/{subject_id}")
def list_subject_movement_sessions(
    subject_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Subject not found.")
    sessions = (
        db.query(MovementSession)
        .filter(MovementSession.subject_id == subject_id)
        .order_by(MovementSession.id.desc())
        .all()
    )
    return {
        "subject_id": subj.id,
        "subject_code": subj.subject_code,
        "sessions": [
            {
                "id": s.id,
                "session_label": s.session_label,
                "source_type": s.source_type,
                "max_knee_bend_deg": s.max_knee_bend_deg,
                "min_extension_deg": s.min_extension_deg,
                "target_bend_deg": s.target_bend_deg,
                "completed_reps": s.completed_reps,
                "target_reps": s.target_reps,
                "tracking_quality_pct": s.tracking_quality_pct,
                "warnings": s.warnings,
                "model_version": s.model_version,
                "reviewer_status": s.reviewer_status,
                "created_at": s.created_at.isoformat(),
                "repetitions": [
                    {
                        "id": m.id,
                        "rep_number": m.rep_number,
                        "peak_bend_deg": m.peak_bend_deg,
                        "smoothness_label": m.smoothness_label,
                        "visibility_score": m.visibility_score,
                        "frame_timestamp_sec": m.frame_timestamp_sec,
                    }
                    for m in sorted(s.measurements, key=lambda x: x.rep_number, reverse=True)
                ],
            }
            for s in sessions
        ],
    }


@router.post("/analyse", status_code=201)
def analyse_movement_stream(
    payload: MovementAnalyzeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == payload.subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Subject not found.")

    analysis = analyze_angle_timeseries(
        payload.angles_deg,
        payload.timestamps_sec,
        payload.visibilities,
    )

    session = MovementSession(
        subject_id=subj.id,
        session_label=payload.session_label,
        source_type=payload.source_type,
        max_knee_bend_deg=analysis["max_knee_bend_deg"],
        min_extension_deg=analysis["min_extension_deg"],
        target_bend_deg=payload.target_bend_deg,
        completed_reps=analysis["completed_reps"],
        target_reps=payload.target_reps,
        tracking_quality_pct=analysis["tracking_quality_pct"],
        warnings=analysis["warnings"],
    )
    db.add(session)
    db.flush()

    for rep in analysis["repetitions"]:
        db.add(
            MovementMeasurement(
                session_id=session.id,
                rep_number=rep["rep_number"],
                peak_bend_deg=rep["peak_bend_deg"],
                smoothness_label=rep["smoothness_label"],
                visibility_score=rep["visibility_score"],
                frame_timestamp_sec=rep["frame_timestamp_sec"],
            )
        )

    if payload.save_to_recovery:
        existing_obs = (
            db.query(RecoveryObservation)
            .filter(RecoveryObservation.subject_id == subj.id)
            .order_by(RecoveryObservation.follow_up_week.desc())
            .first()
        )
        next_week = payload.follow_up_week or ((existing_obs.follow_up_week + 1) if existing_obs else 8)
        med, low, high = COHORT_CURVE.get(next_week, (114.0, 102.0, 122.0))
        status_lbl = "Above Cohort Median" if session.max_knee_bend_deg >= med else "On Track"
        db.add(
            RecoveryObservation(
                subject_id=subj.id,
                follow_up_week=next_week,
                milestone_label=f"Week {next_week} Check-in",
                max_bend_deg=session.max_knee_bend_deg,
                cohort_median_deg=med,
                cohort_low_deg=low,
                cohort_high_deg=high,
                source="Movement Check Camera",
                trend_status=status_lbl,
            )
        )

    db.commit()
    record_audit_log(db, current_user, "LOG_MOVEMENT_SESSION", "movement_session", session.id, {"reps": session.completed_reps})
    return {
        "session_id": session.id,
        "analysis": analysis,
    }


@router.post("/upload-video", status_code=201)
def analyse_uploaded_video(
    subject_id: int = Form(...),
    session_label: str = Form("Uploaded Video Flexion Set"),
    video_file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Subject not found.")

    ext = Path(video_file.filename or "clip.mp4").suffix.lower()
    if ext not in {".mp4", ".webm", ".mov", ".avi"}:
        raise HTTPException(status_code=400, detail="Unsupported video format. Use MP4, WebM, MOV, or AVI.")
    mime = (video_file.content_type or "").split(";")[0].strip().lower()
    if mime and mime not in {"video/mp4", "video/webm", "video/quicktime", "video/x-msvideo", "application/octet-stream"}:
        raise HTTPException(status_code=400, detail=f"Unsupported video MIME type '{mime}'.")

    content = video_file.file.read()
    if len(content) == 0 or len(content) > 50 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Video file must be between 1 byte and 50 MB.")

    vid_dir = settings.storage_root / "uploads" / "videos"
    vid_dir.mkdir(parents=True, exist_ok=True)
    vid_path = vid_dir / f"vid_{uuid.uuid4().hex[:8]}{ext}"
    vid_path.write_bytes(content)

    analysis = analyze_uploaded_video_motion(vid_path)
    session = MovementSession(
        subject_id=subj.id,
        session_label=session_label,
        source_type="Uploaded Video Pose Analysis",
        max_knee_bend_deg=analysis["max_knee_bend_deg"],
        min_extension_deg=analysis["min_extension_deg"],
        completed_reps=analysis["completed_reps"],
        target_reps=15,
        tracking_quality_pct=analysis["tracking_quality_pct"],
        warnings=analysis["warnings"],
    )
    db.add(session)
    db.flush()
    for rep in analysis["repetitions"]:
        db.add(
            MovementMeasurement(
                session_id=session.id,
                rep_number=rep["rep_number"],
                peak_bend_deg=rep["peak_bend_deg"],
                smoothness_label=rep["smoothness_label"],
                visibility_score=rep["visibility_score"],
                frame_timestamp_sec=rep["frame_timestamp_sec"],
            )
        )
    db.commit()
    record_audit_log(db, current_user, "UPLOAD_MOVEMENT_VIDEO", "movement_session", session.id)
    return {"session_id": session.id, "analysis": analysis}
