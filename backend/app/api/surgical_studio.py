"""FastAPI router for Digital Twin Kinematics, Surgical Planning Studio, Overhang, Kabsch+ICP Registration, and Follow-up."""
from __future__ import annotations

from pathlib import Path
import sys
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.security.auth import record_audit_log, require_roles
from app.database import get_db
from app.models import (
    FollowupVisit,
    ImagingStudy,
    ImplantComponent,
    MovementSession,
    Reconstruction,
    RegistrationSimulation,
    ResearchSubject,
    SurgeonPreference,
    SurgicalPlan,
    User,
)

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.biomechanics import (
    compare_kinematic_sessions,
    compute_pca_morphology,
    simulate_knee_kinematics,
)
from ai_services.followup import analyze_implant_followup
from ai_services.surgical_planning import (
    build_strategy_plan,
    evaluate_implant_coverage,
    run_kabsch_icp_registration,
    simulate_joint_balance,
)

router = APIRouter(prefix="/api", tags=["surgical-studio"])


class KinematicsSimulateRequest(BaseModel):
    subject_id: int
    current_angle_deg: float = 15.0
    angles_deg: Optional[List[float]] = None


class SessionCompareRequest(BaseModel):
    session_a_id: int
    session_b_id: int


class GapSimulateRequest(BaseModel):
    subject_id: int
    femoral_distal_cut_mm: float = 9.0
    tibial_proximal_cut_mm: float = 8.0
    femoral_coronal_deg: float = 0.0
    tibial_coronal_deg: float = 0.0
    tibial_slope_deg: float = 3.0
    femoral_rotation_deg: float = 3.0
    implant_insert_mm: float = 19.0


class StrategyPlanRequest(BaseModel):
    subject_id: int
    plan_label: str = "Plan A"
    philosophy: str = "Mechanical"  # Mechanical | Kinematic | Functional
    surgeon_profile_id: Optional[int] = None
    overrides: Optional[Dict[str, float]] = None
    save_version: bool = False


class PlanApproveRequest(BaseModel):
    reviewer_notes: str = ""
    decision: str = "Reviewed"  # Reviewed | Flagged


class SurgeonPrefCreateRequest(BaseModel):
    surgeon_name: str
    profile_name: str
    alignment_philosophy: str = "Mechanical"
    default_femoral_cut_mm: float = 9.0
    default_tibial_cut_mm: float = 8.0
    default_tibial_slope_deg: float = 3.0
    default_femoral_rotation_deg: float = 3.0
    target_gap_mm: float = 19.0
    notes: str = ""


class CoverageRequest(BaseModel):
    subject_id: int
    component_id: Optional[int] = None
    component_rotation_deg: float = 0.0


class RegistrationSimRequest(BaseModel):
    subject_id: int
    noise_mm: float = 0.45
    max_iters: int = 20
    seed: int = 42


class FollowupVisitCreateRequest(BaseModel):
    subject_id: int
    visit_label: str
    postop_week: int
    alpha_deg: float = 95.0
    beta_deg: float = 90.0
    gamma_deg: float = 3.0
    delta_deg: float = 87.0
    migration_mm: float = 0.2
    poly_jsw_mm: float = 5.1
    rom_deg: float = 114.0
    koos_score: Optional[float] = None
    oks_score: Optional[float] = None
    clinician_notes: str = ""


def _latest_subject_recon(db: Session, subject_id: int) -> tuple[ResearchSubject, Optional[Reconstruction], list[dict[str, Any]], dict[str, Any]]:
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Subject not found.")
    recon = (
        db.query(Reconstruction)
        .join(ImagingStudy, Reconstruction.study_id == ImagingStudy.id)
        .filter(ImagingStudy.subject_id == subj.id)
        .order_by(Reconstruction.id.desc())
        .first()
    )
    landmarks = (
        [{"code": lm.code, "name": lm.name, "x": lm.x, "y": lm.y, "z": lm.z} for lm in recon.landmarks]
        if recon
        else []
    )
    meas_map = {m.code: m.value for m in recon.measurements} if recon else {}
    anatomy = {
        "femur_depth": meas_map.get("FEMUR_DEPTH", 67.8),
        "femur_width": meas_map.get("FEMUR_WIDTH", 74.8),
        "tibia_width": meas_map.get("TIBIA_WIDTH", 73.2),
        "knee_alignment_deg": meas_map.get("KNEE_ALIGNMENT", 178.4),
        "ldfa_deg": meas_map.get("LDFA", 87.2),
        "mpta_deg": meas_map.get("MPTA", 87.4),
        "joint_space_mm": meas_map.get("JOINT_SPACE", 4.4),
    }
    return subj, recon, landmarks, anatomy


@router.post("/digital-twin/simulate")
def simulate_digital_twin(
    payload: KinematicsSimulateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj, recon, landmarks, _ = _latest_subject_recon(db, payload.subject_id)
    ssm = recon.ssm_parameters if recon else {}
    pca = compute_pca_morphology(ssm_params=ssm)
    kinematics = simulate_knee_kinematics(
        landmarks=landmarks,
        ssm_params=ssm,
        angles_deg=payload.angles_deg,
        current_angle_deg=payload.current_angle_deg,
    )
    return {
        "subject_id": subj.id,
        "subject_code": subj.subject_code,
        "knee_side": subj.knee_side,
        "pca_morphology": pca,
        **kinematics,
    }


@router.post("/digital-twin/compare-sessions")
def compare_digital_twin_sessions(
    payload: SessionCompareRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    s_a = db.query(MovementSession).filter(MovementSession.id == payload.session_a_id).first()
    s_b = db.query(MovementSession).filter(MovementSession.id == payload.session_b_id).first()
    if not s_a or not s_b:
        raise HTTPException(status_code=404, detail="One or both movement sessions not found.")
    return compare_kinematic_sessions(
        {"session_label": s_a.session_label, "max_knee_bend_deg": s_a.max_knee_bend_deg, "tracking_quality_pct": s_a.tracking_quality_pct, "completed_reps": s_a.completed_reps},
        {"session_label": s_b.session_label, "max_knee_bend_deg": s_b.max_knee_bend_deg, "tracking_quality_pct": s_b.tracking_quality_pct, "completed_reps": s_b.completed_reps},
    )


@router.post("/planning/balance")
def run_joint_balance_sim(
    payload: GapSimulateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj, _, _, anatomy = _latest_subject_recon(db, payload.subject_id)
    res = simulate_joint_balance(anatomy=anatomy, plan_params=payload.model_dump())
    return {"subject_id": subj.id, "subject_code": subj.subject_code, **res}


@router.post("/planning/strategy")
def compute_or_save_strategy(
    payload: StrategyPlanRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj, recon, _, anatomy = _latest_subject_recon(db, payload.subject_id)
    prof_dict: Dict[str, Any] = {}
    if payload.surgeon_profile_id:
        prof = db.query(SurgeonPreference).filter(SurgeonPreference.id == payload.surgeon_profile_id).first()
        if prof:
            prof_dict = {
                "default_femoral_cut_mm": prof.default_femoral_cut_mm,
                "default_tibial_cut_mm": prof.default_tibial_cut_mm,
                "default_tibial_slope_deg": prof.default_tibial_slope_deg,
                "default_femoral_rotation_deg": prof.default_femoral_rotation_deg,
            }
    plan_res = build_strategy_plan(
        anatomy=anatomy,
        philosophy=payload.philosophy,
        surgeon_profile=prof_dict,
        overrides=payload.overrides,
    )
    saved_plan_id = None
    plan_version = None
    if payload.save_version:
        existing_cnt = db.query(SurgicalPlan).filter(SurgicalPlan.subject_id == subj.id).count()
        plan = SurgicalPlan(
            subject_id=subj.id,
            reconstruction_id=recon.id if recon else None,
            plan_label=payload.plan_label,
            alignment_philosophy=plan_res["philosophy"],
            plan_version=existing_cnt + 1,
            parameters=plan_res["plan_parameters"],
            gap_simulation={"gaps": plan_res["gaps"], "extension_flexion_delta_mm": plan_res["extension_flexion_delta_mm"]},
            predicted_postop_hka_deg=plan_res["predicted_postop_hka_deg"],
            reviewer_status="Draft",
        )
        db.add(plan)
        db.commit()
        db.refresh(plan)
        saved_plan_id = plan.id
        plan_version = plan.plan_version
        record_audit_log(db, current_user, "SAVE_SURGICAL_PLAN", "surgical_plan", plan.id, {"philosophy": plan.alignment_philosophy})

    return {
        "subject_id": subj.id,
        "saved_plan_id": saved_plan_id,
        "plan_version": plan_version,
        **plan_res,
    }


@router.get("/planning/{subject_id}/plans")
def list_subject_plans(
    subject_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    plans = (
        db.query(SurgicalPlan)
        .filter(SurgicalPlan.subject_id == subject_id)
        .order_by(SurgicalPlan.plan_version.desc())
        .all()
    )
    return [
        {
            "id": p.id,
            "subject_id": p.subject_id,
            "plan_label": p.plan_label,
            "alignment_philosophy": p.alignment_philosophy,
            "plan_version": p.plan_version,
            "parameters": p.parameters,
            "gap_simulation": p.gap_simulation,
            "predicted_postop_hka_deg": p.predicted_postop_hka_deg,
            "reviewer_status": p.reviewer_status,
            "approved_by": p.approved_by,
            "reviewer_notes": p.reviewer_notes,
            "created_at": p.created_at.isoformat(),
        }
        for p in plans
    ]


@router.post("/planning/plans/{plan_id}/review")
def review_surgical_plan(
    plan_id: int,
    payload: PlanApproveRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["doctor", "admin"])),
):
    plan = db.query(SurgicalPlan).filter(SurgicalPlan.id == plan_id).first()
    if not plan:
        raise HTTPException(status_code=404, detail="Surgical plan not found.")
    if payload.decision == "Flagged" and not payload.reviewer_notes.strip():
        raise HTTPException(status_code=400, detail="A clinical note is required when flagging a plan.")
    plan.reviewer_status = payload.decision
    plan.approved_by = current_user.full_name
    plan.reviewer_notes = payload.reviewer_notes.strip()
    db.commit()
    record_audit_log(db, current_user, "REVIEW_SURGICAL_PLAN", "surgical_plan", plan.id, {"status": plan.reviewer_status})
    return {"id": plan.id, "reviewer_status": plan.reviewer_status, "approved_by": plan.approved_by}


@router.get("/planning/preferences")
def list_surgeon_preferences(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    prefs = db.query(SurgeonPreference).order_by(SurgeonPreference.id.asc()).all()
    return [
        {
            "id": p.id,
            "surgeon_name": p.surgeon_name,
            "profile_name": p.profile_name,
            "alignment_philosophy": p.alignment_philosophy,
            "default_femoral_cut_mm": p.default_femoral_cut_mm,
            "default_tibial_cut_mm": p.default_tibial_cut_mm,
            "default_tibial_slope_deg": p.default_tibial_slope_deg,
            "default_femoral_rotation_deg": p.default_femoral_rotation_deg,
            "target_gap_mm": p.target_gap_mm,
            "notes": p.notes,
        }
        for p in prefs
    ]


@router.post("/planning/preferences")
def create_surgeon_preference(
    payload: SurgeonPrefCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["doctor", "admin"])),
):
    pref = SurgeonPreference(**payload.model_dump())
    db.add(pref)
    db.commit()
    db.refresh(pref)
    record_audit_log(db, current_user, "CREATE_SURGEON_PREFERENCE", "surgeon_preference", pref.id, {"profile": pref.profile_name})
    return {"id": pref.id, **payload.model_dump()}


@router.post("/implants/coverage")
def compute_implant_coverage(
    payload: CoverageRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj, _, _, anatomy = _latest_subject_recon(db, payload.subject_id)
    comp = None
    if payload.component_id:
        comp = db.query(ImplantComponent).filter(ImplantComponent.id == payload.component_id).first()
    if not comp:
        comp = db.query(ImplantComponent).first()
    cand_dict = (
        {
            "component_id": f"{comp.catalogue.product_family} {comp.size_label}" if comp.catalogue else comp.size_label,
            "size_label": comp.size_label,
            "femoral_ap_depth_mm": comp.femoral_ap_depth_mm,
            "femoral_ml_width_mm": comp.femoral_ml_width_mm,
            "tibial_ml_width_mm": comp.tibial_ml_width_mm,
            "verification_status": comp.catalogue.verification_status if comp.catalogue else "Illustrative",
        }
        if comp
        else {"component_id": "Persona CR Size 4 (Illustrative)", "femoral_ap_depth_mm": 68.0, "femoral_ml_width_mm": 75.0, "tibial_ml_width_mm": 73.0}
    )
    return {"subject_id": subj.id, **evaluate_implant_coverage(anatomy, cand_dict, payload.component_rotation_deg)}


@router.post("/registration/simulate")
def simulate_registration(
    payload: RegistrationSimRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj, recon, landmarks, _ = _latest_subject_recon(db, payload.subject_id)
    res = run_kabsch_icp_registration(
        landmarks=landmarks,
        noise_mm=payload.noise_mm,
        max_iters=payload.max_iters,
        seed=payload.seed,
    )
    if recon:
        sim = RegistrationSimulation(
            reconstruction_id=recon.id,
            method=res["method"],
            noise_mm=payload.noise_mm,
            fre_rmse_mm=res["fre_rmse_mm"],
            max_residual_mm=res["max_residual_mm"],
            transform_matrix=res["transform_matrix_4x4"],
            landmark_residuals=res["landmark_residuals"],
        )
        db.add(sim)
        db.commit()
    record_audit_log(db, current_user, "RUN_REGISTRATION_SIM", "research_subject", subj.id, {"fre_rmse_mm": res["fre_rmse_mm"]})
    return {"subject_id": subj.id, "subject_code": subj.subject_code, **res}


@router.get("/followup/{subject_id}")
def get_subject_followup(
    subject_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Subject not found.")
    visits = (
        db.query(FollowupVisit)
        .filter(FollowupVisit.subject_id == subj.id)
        .order_by(FollowupVisit.postop_week.asc())
        .all()
    )
    latest_study = (
        db.query(ImagingStudy)
        .filter(ImagingStudy.subject_id == subj.id)
        .order_by(ImagingStudy.id.desc())
        .first()
    )
    cal_confirmed = bool(latest_study and latest_study.calibration_source == "calibration_marker")
    visit_dicts = [
        {
            "id": v.id,
            "visit_label": v.visit_label,
            "postop_week": v.postop_week,
            "alpha_deg": v.alpha_deg,
            "beta_deg": v.beta_deg,
            "gamma_deg": v.gamma_deg,
            "delta_deg": v.delta_deg,
            "migration_mm": v.migration_mm,
            "poly_jsw_mm": v.poly_jsw_mm,
            "rom_deg": v.rom_deg,
            "koos_score": v.koos_score,
            "oks_score": v.oks_score,
            "clinician_notes": v.clinician_notes,
        }
        for v in visits
    ]
    return analyze_implant_followup(visit_dicts, subject_code=subj.subject_code, calibration_confirmed=cal_confirmed)


@router.post("/followup/visits")
def create_followup_visit(
    payload: FollowupVisitCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["doctor", "admin"])),
):
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == payload.subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Subject not found.")
    v = FollowupVisit(**payload.model_dump(), recorded_by=current_user.full_name)
    db.add(v)
    db.commit()
    db.refresh(v)
    record_audit_log(db, current_user, "ADD_FOLLOWUP_VISIT", "followup_visit", v.id, {"postop_week": v.postop_week})
    return {"id": v.id, **payload.model_dump()}
