"""AI Suggestions endpoints: list/regenerate, side-effect-free what-if preview, and audited clinician decisions."""
from datetime import datetime, timezone
from pathlib import Path
import sys
from fastapi import APIRouter, Depends, HTTPException
import numpy as np
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    AnatomicalLandmark,
    ImplantComponent,
    Measurement,
    Reconstruction,
    Suggestion,
    SuggestionDecision,
    User,
)
from app.schemas.schemas import (
    ReviewFirstLogRequest,
    SuggestionDecisionRequest,
    SuggestionPreviewRequest,
    SuggestionReverseRequest,
)
from app.security.auth import get_user_roles, record_audit_log, require_roles

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.anatomy.measurements.geometry import compute_knee_measurements
from ai_services.common.uncertainty.estimator import explain_reconstruction_uncertainty, load_clinical_config
from ai_services.suggestions.engine import compute_sensitivity_what_if, generate_case_suggestions

router = APIRouter(prefix="/api", tags=["suggestions"])


def _load_case_context(recon: Reconstruction, db: Session):
    study = recon.study
    landmarks = [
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
            "confidence": lm.confidence,
            "coordinate_system": lm.coordinate_system,
            "model_version": lm.model_version,
            "reviewer_status": lm.reviewer_status,
        }
        for lm in recon.landmarks
    ]
    measurements = [
        {
            "id": m.id,
            "code": m.code,
            "name": m.name,
            "value": m.value,
            "unit": m.unit,
        }
        for m in recon.measurements
    ]
    components = [
        {
            "id": c.id,
            "manufacturer": c.catalogue.manufacturer.name,
            "product_family": c.catalogue.product_family,
            "component_type": c.component_type,
            "side": c.side,
            "size_label": c.size_label,
            "femoral_ap_depth_mm": c.femoral_ap_depth_mm,
            "femoral_ml_width_mm": c.femoral_ml_width_mm,
            "tibial_ml_width_mm": c.tibial_ml_width_mm,
            "catalogue_version": c.catalogue.catalogue_version,
            "source_document": c.catalogue.source_document,
            "is_verified": c.catalogue.is_verified,
        }
        for c in db.query(ImplantComponent).all()
    ]
    avg_lmk_conf = round(float(np.mean([l["confidence"] for l in landmarks])), 3) if landmarks else 0.85
    qc_summary = {
        "quality_score": study.quality_score,
        "warnings": recon.quality_warnings or study.quality_warnings or [],
        "metrics": study.files[0].qc_metrics if study.files else {},
    }
    u_detail = recon.uncertainty_detail or explain_reconstruction_uncertainty(
        qc_score=study.quality_score,
        qc_warnings=qc_summary["warnings"],
        fit_residual=float((recon.ssm_parameters or {}).get("fit_residual", 0.25)),
        landmark_confidence=avg_lmk_conf,
        calibration_source=study.calibration_source or "",
        ap_lat_disagreement_mm=float((recon.ssm_parameters or {}).get("ap_lat_disagreement_mm", 1.2)),
        reprojection_error_mm=recon.reprojection_error_mm,
    )
    return study, landmarks, measurements, components, qc_summary, u_detail


def _serialize_suggestion(s: Suggestion) -> dict:
    return {
        "id": s.id,
        "case_id": s.case_id,
        "type": s.type,
        "severity": s.severity,
        "priority_score": int(getattr(s, "priority_score", 20) or 20),
        "title": s.title,
        "message": s.message,
        "evidence": s.evidence or [],
        "source": s.source or {},
        "confidence": s.confidence or {},
        "proposed_change": s.proposed_change,
        "status": s.status,
        "superseded_reason": getattr(s, "superseded_reason", None),
        "decided_by": s.decided_by,
        "decided_at": s.decided_at.isoformat() if s.decided_at else None,
        "decision_reason": s.decision_reason,
        "result_version": s.result_version,
        "created_at": s.created_at.isoformat(),
    }


def regenerate_case_suggestions(
    recon: Reconstruction,
    db: Session,
    superseded_reason: str | None = None,
) -> list[Suggestion]:
    """Retain older non-superseded suggestions with explicit superseded_reason when result_version advances."""
    res_ver = int(recon.result_version or 1)
    reason_text = superseded_reason or f"Superseded by updated case version (result v{res_ver})"
    db.query(Suggestion).filter(
        Suggestion.case_id == recon.id,
        Suggestion.result_version < res_ver,
        Suggestion.status == "new",
    ).update({"status": "superseded", "superseded_reason": reason_text})

    study, landmarks, measurements, components, qc_summary, u_detail = _load_case_context(recon, db)
    generated = generate_case_suggestions(
        case_id=recon.id,
        qc_summary=qc_summary,
        calibration_source=study.calibration_source or "",
        calibration_mm_per_px=study.calibration_mm_per_px,
        fit_residual=float((recon.ssm_parameters or {}).get("fit_residual", 0.25)),
        ap_lat_disagreement_mm=float((recon.ssm_parameters or {}).get("ap_lat_disagreement_mm", 1.2)),
        landmarks=landmarks,
        measurements=measurements,
        catalogue_candidates=components,
        uncertainty_detail=u_detail,
        reviewer_status=recon.reviewer_status,
        is_locked=bool(recon.is_locked),
        result_version=res_ver,
    )
    created = []
    for item in generated:
        s = Suggestion(
            case_id=recon.id,
            type=item["type"],
            severity=item["severity"],
            priority_score=int(item.get("priority_score", 20)),
            title=item["title"],
            message=item["message"],
            evidence=item["evidence"],
            source=item["source"],
            confidence=item["confidence"],
            proposed_change=item["proposed_change"],
            status="new",
            result_version=res_ver,
        )
        db.add(s)
        created.append(s)
    db.commit()
    return created


def _compute_human_ai_metrics(case_id: int, db: Session) -> dict:
    decisions = db.query(SuggestionDecision).filter(SuggestionDecision.case_id == case_id).order_by(SuggestionDecision.id.desc()).all()
    counts = {"accept": 0, "modify": 0, "dismiss": 0}
    times, deltas = [], []
    for d in decisions:
        if d.decision in counts:
            counts[d.decision] += 1
        if d.time_to_decision_sec is not None:
            times.append(float(d.time_to_decision_sec))
        if d.ai_clinician_delta_mm is not None:
            deltas.append(float(d.ai_clinician_delta_mm))
    return {
        "counts": counts,
        "total_decisions": len(decisions),
        "mean_time_to_decision_sec": round(sum(times) / len(times), 1) if times else None,
        "mean_ai_clinician_delta_mm": round(sum(deltas) / len(deltas), 2) if deltas else None,
        "decisions": [
            {
                "id": d.id,
                "suggestion_id": d.suggestion_id,
                "decision": d.decision,
                "reason": d.reason,
                "decided_by_email": d.decided_by_email,
                "decided_by_role": d.decided_by_role,
                "review_first_used": d.review_first_used,
                "time_to_decision_sec": d.time_to_decision_sec,
                "ai_clinician_delta_mm": d.ai_clinician_delta_mm,
                "model_version": d.model_version,
                "result_version": d.result_version,
                "created_at": d.created_at.isoformat(),
            }
            for d in decisions
        ],
    }


@router.get("/cases/{case_id}/suggestions")
def list_case_suggestions(
    case_id: int,
    regenerate: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    recon = db.query(Reconstruction).filter(Reconstruction.id == case_id).first()
    if not recon:
        raise HTTPException(status_code=404, detail="Case reconstruction not found.")

    res_ver = int(recon.result_version or 1)
    existing_for_ver = db.query(Suggestion).filter(
        Suggestion.case_id == case_id,
        Suggestion.result_version == res_ver,
    ).all()

    if regenerate or not existing_for_ver:
        if regenerate:
            db.query(Suggestion).filter(Suggestion.case_id == case_id, Suggestion.status == "new").update({
                "status": "superseded",
                "superseded_reason": f"Regenerated during case review (result v{res_ver})",
            })
            db.commit()
        regenerate_case_suggestions(recon, db)

    all_sugs = (
        db.query(Suggestion)
        .filter(Suggestion.case_id == case_id)
        .order_by(Suggestion.result_version.desc(), Suggestion.priority_score.desc(), Suggestion.id.asc())
        .all()
    )
    return {
        "case_id": case_id,
        "result_version": res_ver,
        "suggestions": [_serialize_suggestion(s) for s in all_sugs],
        "human_ai_metrics": _compute_human_ai_metrics(case_id, db),
    }


@router.post("/cases/{case_id}/suggestions/preview")
def preview_suggestion_what_if(
    case_id: int,
    payload: SuggestionPreviewRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    """Side-effect-free sensitivity what-if preview: computes measurement deltas & implant rank change without writing to DB."""
    recon = db.query(Reconstruction).filter(Reconstruction.id == case_id).first()
    if not recon:
        raise HTTPException(status_code=404, detail="Case reconstruction not found.")
    _, landmarks, _, components, _, _ = _load_case_context(recon, db)
    return compute_sensitivity_what_if(
        landmarks,
        {"landmark_id": payload.landmark_id, "landmark_code": payload.landmark_code, "x": payload.x, "y": payload.y, "z": payload.z},
        components,
    )


@router.post("/suggestions/{suggestion_id}/decision")
def decide_suggestion(
    suggestion_id: int,
    payload: SuggestionDecisionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["doctor"])),
):
    """Doctor-only decision endpoint (accept | modify | dismiss). Requires reason for dismiss & modify."""
    sug = db.query(Suggestion).filter(Suggestion.id == suggestion_id).first()
    if not sug:
        raise HTTPException(status_code=404, detail="Suggestion not found.")

    decision = payload.decision.lower().strip()
    if decision not in {"accept", "modify", "dismiss"}:
        raise HTTPException(status_code=400, detail="Decision must be 'accept', 'modify', or 'dismiss'.")

    if decision in {"dismiss", "modify"} and not payload.reason.strip():
        raise HTTPException(status_code=400, detail=f"A reason is required when decision is '{decision}'.")

    recon = db.query(Reconstruction).filter(Reconstruction.id == sug.case_id).first()
    if recon and payload.expected_result_version is not None and int(recon.result_version or 1) != payload.expected_result_version:
        raise HTTPException(
            status_code=409,
            detail=f"Concurrent edit detected: expected result v{payload.expected_result_version}, but case is now v{recon.result_version}. Refresh before confirming.",
        )
    if sug.status != "new":
        raise HTTPException(
            status_code=409,
            detail=f"Suggestion is already '{sug.status}'. Reverse the prior decision first if change is required.",
        )
    roles = get_user_roles(current_user)
    primary_role = "doctor" if "doctor" in roles else (roles[0] if roles else "doctor")

    delta_mm = None
    if payload.modified_coords and sug.proposed_change:
        lm_id = sug.proposed_change.get("landmark_id")
        lm = db.query(AnatomicalLandmark).filter(AnatomicalLandmark.id == lm_id).first() if lm_id else None
        if lm and recon:
            ai_x = lm.ai_x if lm.ai_x is not None else lm.x
            ai_y = lm.ai_y if lm.ai_y is not None else lm.y
            ai_z = lm.ai_z if lm.ai_z is not None else lm.z
            nx = float(payload.modified_coords.get("x", lm.x))
            ny = float(payload.modified_coords.get("y", lm.y))
            nz = float(payload.modified_coords.get("z", lm.z))
            delta_mm = round(float(np.linalg.norm([nx - ai_x, ny - ai_y, nz - ai_z])), 2)

            lm.x, lm.y, lm.z = nx, ny, nz
            lm.source = "Reviewer"
            lm.reviewer_status = "Corrected"
            lm.version += 1

            # Deterministically recompute measurements
            cfg = load_clinical_config()
            p_cfg = cfg.get("landmark_perturbation_mm", {})
            pert_mm = float(p_cfg["value"]) if (p_cfg.get("status") == "confirmed" and p_cfg.get("value") is not None) else None
            lm_dicts = [{"code": x.code, "x": x.x, "y": x.y, "z": x.z} for x in recon.landmarks]
            recomputed = compute_knee_measurements(lm_dicts, perturbation_mm=pert_mm)
            by_code = {r["code"]: r for r in recomputed}
            for m in recon.measurements:
                if m.code in by_code:
                    m.value = by_code[m.code]["value"]
                    m.uncertainty = by_code[m.code]["uncertainty"] or 0.0
            recon.result_version = int(recon.result_version or 1) + 1

    status_map = {"accept": "accepted", "modify": "modified", "dismiss": "dismissed"}
    sug.status = status_map[decision]
    sug.decided_by = current_user.email
    sug.decided_at = datetime.now(timezone.utc)
    sug.decision_reason = payload.reason.strip()

    model_ver = f"{(sug.source or {}).get('model_id', 'OI-SUG-001')}@{(sug.source or {}).get('model_version', '1.0.0')}"
    sd = SuggestionDecision(
        suggestion_id=sug.id,
        case_id=sug.case_id,
        decision=decision,
        reason=payload.reason.strip(),
        decided_by_email=current_user.email,
        decided_by_role=primary_role,
        review_first_used=payload.review_first_used,
        time_to_decision_sec=payload.time_to_decision_sec,
        ai_clinician_delta_mm=delta_mm,
        model_version=model_ver,
        result_version=int(recon.result_version or 1) if recon else sug.result_version,
    )
    db.add(sd)
    db.commit()

    record_audit_log(
        db,
        current_user,
        f"SUGGESTION_{decision.upper()}",
        "suggestion",
        sug.id,
        {
            "case_id": sug.case_id,
            "reason": payload.reason.strip(),
            "model_version": model_ver,
            "result_version": sd.result_version,
            "review_first_used": payload.review_first_used,
        },
    )

    if payload.modified_coords and recon:
        lm_code = (sug.proposed_change or {}).get("landmark_code", "landmark")
        regenerate_case_suggestions(
            recon,
            db,
            superseded_reason=f"Superseded after clinician modified {lm_code} (result v{recon.result_version})",
        )

    return {
        "suggestion": _serialize_suggestion(sug),
        "human_ai_metrics": _compute_human_ai_metrics(sug.case_id, db),
    }


@router.post("/suggestions/{suggestion_id}/reverse")
def reverse_suggestion_decision(
    suggestion_id: int,
    payload: SuggestionReverseRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["doctor"])),
):
    """Reverse an accepted or dismissed decision back to 'new' while retaining the original decision audit record."""
    sug = db.query(Suggestion).filter(Suggestion.id == suggestion_id).first()
    if not sug:
        raise HTTPException(status_code=404, detail="Suggestion not found.")
    if sug.status not in {"accepted", "dismissed"}:
        raise HTTPException(
            status_code=400,
            detail="Only accepted or dismissed decisions can be reversed directly; use Undo for landmark edits.",
        )
    if not payload.reason.strip():
        raise HTTPException(status_code=400, detail="A written reason is required to reverse a decision.")

    prior_status = sug.status
    sug.status = "new"
    sug.decision_reason = f"Reversed from {prior_status}: {payload.reason.strip()}"
    roles = get_user_roles(current_user)
    primary_role = "doctor" if "doctor" in roles else (roles[0] if roles else "doctor")
    sd = SuggestionDecision(
        suggestion_id=sug.id,
        case_id=sug.case_id,
        decision="reverse",
        reason=f"Reversed {prior_status}: {payload.reason.strip()}",
        decided_by_email=current_user.email,
        decided_by_role=primary_role,
        review_first_used=False,
        model_version=f"{(sug.source or {}).get('model_id', 'OI-SUG-001')}@{(sug.source or {}).get('model_version', '1.0.0')}",
        result_version=sug.result_version,
    )
    db.add(sd)
    db.commit()
    record_audit_log(
        db,
        current_user,
        "SUGGESTION_REVERSE",
        "suggestion",
        sug.id,
        {"case_id": sug.case_id, "prior_status": prior_status, "reason": payload.reason.strip()},
    )
    return {
        "suggestion": _serialize_suggestion(sug),
        "human_ai_metrics": _compute_human_ai_metrics(sug.case_id, db),
    }


@router.get("/cases/{case_id}/suggestions/export")
def export_suggestion_audit(
    case_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    """Export full suggestion lifecycle & clinician decision audit JSON."""
    recon = db.query(Reconstruction).filter(Reconstruction.id == case_id).first()
    if not recon:
        raise HTTPException(status_code=404, detail="Case reconstruction not found.")
    all_sugs = db.query(Suggestion).filter(Suggestion.case_id == case_id).order_by(Suggestion.result_version.desc(), Suggestion.id.asc()).all()
    return {
        "case_id": case_id,
        "subject_code": recon.study.subject.subject_code,
        "result_version": int(recon.result_version or 1),
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "suggestions": [_serialize_suggestion(s) for s in all_sugs],
        "human_ai_metrics": _compute_human_ai_metrics(case_id, db),
    }


@router.post("/cases/{case_id}/review-first-log")
def log_review_first_mode(
    case_id: int,
    payload: ReviewFirstLogRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    recon = db.query(Reconstruction).filter(Reconstruction.id == case_id).first()
    if not recon:
        raise HTTPException(status_code=404, detail="Case reconstruction not found.")
    record_audit_log(
        db,
        current_user,
        "REVIEW_FIRST_REVEAL" if payload.revealed_ai else "REVIEW_FIRST_TOGGLE",
        "reconstruction",
        case_id,
        {
            "review_first_enabled": payload.review_first_enabled,
            "revealed_ai": payload.revealed_ai,
            "notes": payload.notes,
        },
    )
    return {"logged": True, "case_id": case_id, "review_first_enabled": payload.review_first_enabled, "revealed_ai": payload.revealed_ai}
