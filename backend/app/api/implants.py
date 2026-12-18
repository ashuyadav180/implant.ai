"""Implant catalogue and rule-based dimensional matching endpoints."""
from datetime import datetime, timezone
from pathlib import Path
import sys
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    DoctorReview,
    ImagingStudy,
    ImplantCatalogue,
    ImplantComparison,
    ImplantComponent,
    ImplantManufacturer,
    Reconstruction,
    ResearchSubject,
    User,
)
from app.schemas.schemas import ImplantDecisionRequest, ImplantMatchRequest
from app.security.auth import get_current_user, get_user_roles, record_audit_log, require_roles

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.implant_matching.matching.matcher import rank_implant_candidates


router = APIRouter(prefix="/api/implants", tags=["implants"])


class CatalogueEntryCreate(BaseModel):
    manufacturer: str
    product_family: str
    component_type: str = "Femoral CR"
    side: str = "Left/Right"
    size_label: str
    femoral_ap_depth_mm: float
    femoral_ml_width_mm: float
    tibial_ml_width_mm: float
    catalogue_version: str = "2026.1-DEMO"
    source_document: str = ""
    is_verified: bool = False


def _load_catalogue_items(db: Session, manufacturer: str | None = None, component_type: str | None = None):
    comps = db.query(ImplantComponent).all()
    items = []
    for c in comps:
        mfg_name = c.catalogue.manufacturer.name
        if manufacturer and manufacturer != "All Catalogues" and mfg_name != manufacturer:
            continue
        if component_type and component_type != "All Components" and c.component_type != component_type:
            continue
        has_source = bool((c.catalogue.source_document or "").strip())
        is_verified = bool(c.catalogue.is_verified) and has_source
        items.append(
            {
                "id": c.id,
                "manufacturer": mfg_name,
                "product_family": c.catalogue.product_family,
                "component_type": c.component_type,
                "side": c.side,
                "size_label": c.size_label,
                "femoral_ap_depth_mm": c.femoral_ap_depth_mm,
                "femoral_ml_width_mm": c.femoral_ml_width_mm,
                "tibial_ml_width_mm": c.tibial_ml_width_mm,
                "dimension_units": c.dimension_units,
                "catalogue_version": c.catalogue.catalogue_version,
                "source_document": c.catalogue.source_document or "",
                "is_verified": is_verified,
                "verification_status": "Verified" if is_verified else "Illustrative",
                "catalogue_status": "manufacturer document" if is_verified else "illustrative",
            }
        )
    return items


@router.get("/catalogue")
def get_implant_catalogue(
    manufacturer: str | None = None,
    component_type: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    items = _load_catalogue_items(db, manufacturer, component_type)
    manufacturers = sorted({i["manufacturer"] for i in _load_catalogue_items(db)})
    component_types = sorted({i["component_type"] for i in _load_catalogue_items(db)})
    return {
        "manufacturers": manufacturers,
        "component_types": component_types,
        "items": items,
    }


@router.post("/catalogue", status_code=201)
def add_catalogue_entry(
    payload: CatalogueEntryCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor"])),
):
    has_source = bool(payload.source_document.strip())
    is_verified = bool(payload.is_verified) and has_source
    if payload.is_verified and not has_source:
        raise HTTPException(
            status_code=400,
            detail="A manufacturer source document reference is required before marking a catalogue entry Verified.",
        )

    mfg = db.query(ImplantManufacturer).filter(ImplantManufacturer.name == payload.manufacturer.strip()).first()
    if not mfg:
        mfg = ImplantManufacturer(name=payload.manufacturer.strip(), country="Global")
        db.add(mfg)
        db.flush()

    cat = (
        db.query(ImplantCatalogue)
        .filter(
            ImplantCatalogue.manufacturer_id == mfg.id,
            ImplantCatalogue.product_family == payload.product_family.strip(),
            ImplantCatalogue.catalogue_version == payload.catalogue_version.strip(),
        )
        .first()
    )
    if not cat:
        cat = ImplantCatalogue(
            manufacturer_id=mfg.id,
            product_family=payload.product_family.strip(),
            catalogue_version=payload.catalogue_version.strip(),
            source_document=payload.source_document.strip(),
            is_verified=is_verified,
            verification_status="Verified" if is_verified else "Illustrative",
        )
        db.add(cat)
        db.flush()

    comp = ImplantComponent(
        catalogue_id=cat.id,
        component_type=payload.component_type,
        side=payload.side,
        size_label=payload.size_label.strip(),
        femoral_ap_depth_mm=payload.femoral_ap_depth_mm,
        femoral_ml_width_mm=payload.femoral_ml_width_mm,
        tibial_ml_width_mm=payload.tibial_ml_width_mm,
    )
    db.add(comp)
    db.commit()
    db.refresh(comp)
    record_audit_log(
        db,
        current_user,
        "ADD_IMPLANT_CATALOGUE_ENTRY",
        "implant_component",
        comp.id,
        {"manufacturer": mfg.name, "family": cat.product_family, "size": comp.size_label, "verified": is_verified},
    )
    return {"status": "created", "component_id": comp.id, "is_verified": is_verified}


@router.get("/history/{subject_id}")
def get_implant_decision_history(
    subject_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    comparisons = (
        db.query(ImplantComparison)
        .filter(ImplantComparison.subject_id == subject_id)
        .order_by(ImplantComparison.created_at.desc())
        .all()
    )
    comp_map = {c.id: c for c in db.query(ImplantComponent).all()}
    return [
        {
            "id": ic.id,
            "component_id": ic.component_id,
            "label": (
                f"{comp_map[ic.component_id].catalogue.product_family} · {comp_map[ic.component_id].size_label}"
                if ic.component_id in comp_map
                else f"Component #{ic.component_id}"
            ),
            "manufacturer": comp_map[ic.component_id].catalogue.manufacturer.name if ic.component_id in comp_map else "",
            "fit_label": ic.fit_label,
            "reviewer_status": ic.reviewer_status,
            "reviewer_notes": ic.reviewer_notes,
            "reviewer_name": ic.reviewer_name,
            "reviewer_role": ic.reviewer_role,
            "reviewed_at": ic.reviewed_at.isoformat() if ic.reviewed_at else None,
            "model_version": ic.model_version,
            "created_at": ic.created_at.isoformat(),
        }
        for ic in comparisons
    ]


@router.post("/match")
def match_implants(
    payload: ImplantMatchRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == payload.subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Subject not found.")

    latest_recon = (
        db.query(Reconstruction)
        .join(ImagingStudy, Reconstruction.study_id == ImagingStudy.id)
        .filter(ImagingStudy.subject_id == subj.id)
        .order_by(Reconstruction.id.desc())
        .first()
    )
    if not latest_recon:
        raise HTTPException(status_code=404, detail="No reconstruction measurements available for subject.")

    meas_map = {m.code: m.value for m in latest_recon.measurements}
    anatomy = {
        "femur_depth": meas_map.get("FEMUR_DEPTH"),
        "femur_width": meas_map.get("FEMUR_WIDTH"),
        "tibia_width": meas_map.get("TIBIA_WIDTH"),
    }

    candidates = _load_catalogue_items(db, payload.manufacturer, payload.component_type)
    ranked = rank_implant_candidates(anatomy, candidates)

    existing_decisions = {
        comp.component_id: {
            "status": comp.reviewer_status,
            "notes": comp.reviewer_notes,
            "reviewer_name": comp.reviewer_name,
            "reviewer_role": comp.reviewer_role,
            "reviewed_at": comp.reviewed_at.isoformat() if comp.reviewed_at else None,
            "model_version": comp.model_version,
        }
        for comp in db.query(ImplantComparison).filter(ImplantComparison.subject_id == subj.id).all()
    }
    for r in ranked:
        dec = existing_decisions.get(r["component_id"])
        r["reviewer_status"] = dec["status"] if dec else "Pending"
        r["reviewer_notes"] = dec["notes"] if dec else ""
        r["reviewer_name"] = dec["reviewer_name"] if dec else None
        r["reviewer_role"] = dec["reviewer_role"] if dec else None
        r["reviewed_at"] = dec["reviewed_at"] if dec else None
        if dec and dec.get("model_version"):
            r["reviewed_model_version"] = dec["model_version"]

    record_audit_log(db, current_user, "RUN_IMPLANT_MATCH", "research_subject", subj.id, {"candidates": len(ranked)})
    return {
        "subject_id": subj.id,
        "subject_code": subj.subject_code,
        "knee_side": subj.knee_side,
        "subject_status": subj.status,
        "is_locked": bool(subj.is_locked),
        "is_synthetic": bool(subj.is_synthetic),
        "reconstruction_id": latest_recon.id,
        "result_version": int(latest_recon.result_version or 1),
        "reconstruction_updated_at": latest_recon.created_at.isoformat(),
        "anatomy": anatomy,
        "candidates": ranked,
    }


@router.post("/decision")
def record_implant_decision(
    payload: ImplantDecisionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["doctor", "admin"])),
):
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == payload.subject_id).first()
    if not subj:
        raise HTTPException(status_code=404, detail="Subject not found.")

    decision = payload.decision.strip()
    if decision not in ("Reviewed", "Flagged"):
        raise HTTPException(status_code=400, detail="Decision must be 'Reviewed' or 'Flagged'.")
    if decision == "Flagged" and not payload.reviewer_notes.strip():
        raise HTTPException(status_code=400, detail="A short reason is required when flagging an implant issue.")

    is_amendment = bool(subj.is_locked)
    if is_amendment and not payload.amendment_reason.strip() and not payload.reviewer_notes.strip():
        raise HTTPException(status_code=400, detail="This case is locked after review; provide an amendment reason.")

    comp = (
        db.query(ImplantComparison)
        .filter(
            ImplantComparison.subject_id == payload.subject_id,
            ImplantComparison.component_id == payload.component_id,
        )
        .first()
    )
    implant = db.query(ImplantComponent).filter(ImplantComponent.id == payload.component_id).first()
    if not implant:
        raise HTTPException(status_code=404, detail="Implant component not found.")

    now = datetime.now(timezone.utc)
    roles = get_user_roles(current_user)
    primary_role = "doctor" if "doctor" in roles else (roles[0] if roles else "reviewer")

    prev_status = comp.reviewer_status if comp else "Pending"
    if not comp:
        comp = ImplantComparison(
            subject_id=subj.id,
            component_id=implant.id,
            mismatch_score=0.05,
            fit_percentage=0.0,
            fit_label="Closest match",
        )
        db.add(comp)
        db.flush()

    comp.reviewer_status = decision
    comp.reviewer_notes = payload.reviewer_notes.strip()
    comp.reviewer_name = current_user.full_name
    comp.reviewer_role = primary_role
    comp.reviewed_at = now
    comp.model_version = "OI-IMPLANT-001@1.1.0"

    review = DoctorReview(
        reviewer_id=current_user.id,
        reviewer_name=current_user.full_name,
        reviewer_role=primary_role,
        target_type="implant_comparison",
        target_id=comp.id,
        decision="Amended" if is_amendment else decision,
        comments=payload.amendment_reason.strip() or payload.reviewer_notes.strip(),
        is_amendment=is_amendment,
        what_changed={"component_id": implant.id, "from_status": prev_status, "to_status": decision},
    )
    db.add(review)

    subj.status = decision
    if decision == "Reviewed":
        subj.is_locked = True
    subj.reviewed_by_name = current_user.full_name
    subj.reviewed_by_role = primary_role
    subj.reviewed_at = now

    db.commit()

    record_audit_log(
        db,
        current_user,
        "IMPLANT_AMENDMENT" if is_amendment else f"IMPLANT_{decision.upper()}",
        "implant_comparison",
        comp.id,
        {
            "subject_id": payload.subject_id,
            "component_id": payload.component_id,
            "reviewer_role": primary_role,
            "is_amendment": is_amendment,
        },
    )
    return {
        "status": "ok",
        "decision": decision,
        "is_amendment": is_amendment,
        "component_id": payload.component_id,
        "reviewer_name": current_user.full_name,
        "reviewer_role": primary_role,
        "reviewed_at": now.isoformat(),
        "model_version": comp.model_version,
    }
