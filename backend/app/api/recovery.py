"""Longitudinal recovery trends and scikit-learn research prediction endpoints."""
from pathlib import Path
import sys
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import RecoveryObservation, ResearchPrediction, ResearchSubject, User
from app.schemas.schemas import RecoveryObservationCreate, RecoveryPredictRequest
from app.security.auth import record_audit_log, require_roles

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.recovery.models.predictor import COHORT_CURVE, predict_recovery_trajectory


router = APIRouter(prefix="/api/recovery", tags=["recovery"])


@router.get("/{subject_id}/trends")
def get_recovery_trends(
    subject_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Subject not found.")

    obs = (
        db.query(RecoveryObservation)
        .filter(RecoveryObservation.subject_id == subject_id)
        .order_by(RecoveryObservation.follow_up_week.asc())
        .all()
    )
    preds = (
        db.query(ResearchPrediction)
        .filter(ResearchPrediction.subject_id == subject_id)
        .order_by(ResearchPrediction.id.desc())
        .all()
    )
    latest_pred = preds[0] if preds else None
    latest_obs = obs[-1] if obs else None

    chart_series = []
    for o in obs:
        chart_series.append(
            {
                "label": f"Wk {o.follow_up_week}",
                "week": o.follow_up_week,
                "observed_deg": o.max_bend_deg,
                "predicted_deg": None,
                "cohort_low": o.cohort_low_deg,
                "cohort_high": o.cohort_high_deg,
                "cohort_median": o.cohort_median_deg,
            }
        )
    if latest_obs and latest_pred:
        # Connect dashed prediction line from last observed point to target week
        chart_series[-1]["predicted_deg"] = latest_obs.max_bend_deg
        med, low, high = COHORT_CURVE.get(latest_pred.target_week, (122.0, 110.0, 130.0))
        chart_series.append(
            {
                "label": f"Wk {latest_pred.target_week} (Est)",
                "week": latest_pred.target_week,
                "observed_deg": None,
                "predicted_deg": latest_pred.predicted_rom_deg,
                "cohort_low": low,
                "cohort_high": high,
                "cohort_median": med,
            }
        )

    obs_list = [{"follow_up_week": o.follow_up_week, "max_bend_deg": o.max_bend_deg, "prom_score": o.prom_score} for o in obs]
    live_models_out = predict_recovery_trajectory(obs_list, target_week=latest_pred.target_week if latest_pred else 12)

    return {
        "subject_id": subj.id,
        "subject_code": subj.subject_code,
        "current_rom_deg": latest_obs.max_bend_deg if latest_obs else 0.0,
        "follow_up_week": latest_obs.follow_up_week if latest_obs else 0,
        "checkins_count": len(obs),
        "latest_prediction": {
            "target_week": latest_pred.target_week if latest_pred else 12,
            "predicted_rom_deg": latest_pred.predicted_rom_deg if latest_pred else live_models_out["predicted_rom_deg"],
            "xgboost_predicted_rom_deg": live_models_out.get("xgboost_predicted_rom_deg"),
            "linear_predicted_rom_deg": live_models_out.get("linear_predicted_rom_deg"),
            "milestone_120_prob": live_models_out.get("milestone_120_prob"),
            "confidence_low_deg": latest_pred.confidence_low_deg if latest_pred else live_models_out["confidence_low_deg"],
            "confidence_high_deg": latest_pred.confidence_high_deg if latest_pred else live_models_out["confidence_high_deg"],
            "r2_score": latest_pred.calibration_brier_or_r2 if latest_pred else live_models_out["r2_score"],
            "model_version": latest_pred.model_version if latest_pred else live_models_out["model_version"],
            "reviewer_notes": latest_pred.reviewer_notes if latest_pred else "",
            "shap_explanation": live_models_out.get("shap_explanation"),
        },
        "chart_series": chart_series,
        "observations": [
            {
                "id": o.id,
                "follow_up_week": o.follow_up_week,
                "milestone_label": o.milestone_label,
                "max_bend_deg": o.max_bend_deg,
                "prom_score": o.prom_score,
                "source": o.source,
                "trend_status": o.trend_status,
                "missing_data_flag": o.missing_data_flag,
            }
            for o in reversed(obs)
        ],
    }


@router.post("/observations", status_code=201)
def add_recovery_observation(
    payload: RecoveryObservationCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == payload.subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Subject not found.")

    med, low, high = COHORT_CURVE.get(payload.follow_up_week, (112.0, 100.0, 122.0))
    trend_status = "Above Cohort Median" if payload.max_bend_deg >= med else "On Track"
    obs = RecoveryObservation(
        subject_id=subj.id,
        follow_up_week=payload.follow_up_week,
        milestone_label=payload.milestone_label,
        max_bend_deg=payload.max_bend_deg,
        cohort_median_deg=med,
        cohort_low_deg=low,
        cohort_high_deg=high,
        prom_score=payload.prom_score,
        source=payload.source,
        trend_status=trend_status,
    )
    db.add(obs)
    db.commit()
    record_audit_log(db, current_user, "ADD_RECOVERY_OBS", "research_subject", subj.id, {"week": payload.follow_up_week})
    return get_recovery_trends(subj.id, db, current_user)


@router.post("/predict")
def run_recovery_prediction(
    payload: RecoveryPredictRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    obs = (
        db.query(RecoveryObservation)
        .filter(RecoveryObservation.subject_id == payload.subject_id)
        .order_by(RecoveryObservation.follow_up_week.asc())
        .all()
    )
    obs_list = [{"follow_up_week": o.follow_up_week, "max_bend_deg": o.max_bend_deg, "prom_score": o.prom_score} for o in obs]
    pred_out = predict_recovery_trajectory(obs_list, target_week=payload.target_week)

    rp = ResearchPrediction(
        subject_id=payload.subject_id,
        target_week=payload.target_week,
        predicted_rom_deg=pred_out["predicted_rom_deg"],
        confidence_low_deg=pred_out["confidence_low_deg"],
        confidence_high_deg=pred_out["confidence_high_deg"],
        calibration_brier_or_r2=pred_out["r2_score"],
        model_version=f"{pred_out['model_id']}@{pred_out['model_version']}",
        feature_snapshot={"observations_count": len(obs_list)},
        reviewer_notes=payload.reviewer_notes,
    )
    db.add(rp)
    db.commit()
    record_audit_log(db, current_user, "RUN_RECOVERY_PREDICTION", "research_subject", payload.subject_id)
    return get_recovery_trends(payload.subject_id, db, current_user)
