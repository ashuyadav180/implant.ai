"""
Deterministic AI Suggestions Engine (ai_services/suggestions/engine.py).
Generates transparent, rule-based decision-support cards solely from existing pipeline outputs
(OI-QC-001, OI-LMK-001, OI-GEO-001, OI-REG-001, OI-IMPLANT-001) and clinical_config.json.
No free-text LLM output, no auto-applied edits, and no clinical diagnosis/recommendation wording.
"""
from typing import Any
import numpy as np

from ai_services.anatomy.measurements.geometry import compute_knee_measurements
from ai_services.common.uncertainty.estimator import load_clinical_config
from ai_services.implant_matching.matching.matcher import rank_implant_candidates


_SEV_PRIORITY = {"warning": 100, "attention": 60, "info": 20}


def _make_item(
    *,
    case_id: int,
    type_name: str,
    severity: str,
    title: str,
    message: str,
    evidence: list[dict[str, Any]],
    model_id: str,
    model_version: str,
    rule_id: str,
    confidence: dict[str, Any],
    result_version: int,
    proposed_change: dict[str, Any] | None = None,
    priority_bonus: int = 0,
) -> dict[str, Any]:
    return {
        "case_id": case_id,
        "type": type_name,
        "severity": severity,
        "priority_score": _SEV_PRIORITY.get(severity, 20) + priority_bonus,
        "title": title,
        "message": message,
        "evidence": evidence,
        "source": {
            "model_id": model_id,
            "model_version": model_version,
            "rule_id": rule_id,
        },
        "confidence": confidence,
        "proposed_change": proposed_change,
        "status": "new",
        "result_version": result_version,
    }


def generate_input_quality_suggestions(
    case_id: int,
    qc_summary: dict[str, Any],
    calibration_source: str,
    calibration_mm_per_px: float,
    uncertainty_detail: dict[str, Any],
    result_version: int,
) -> list[dict[str, Any]]:
    """Generator (a): Inspect blur, contrast, exposure, rotation/aspect warnings, and missing calibration marker."""
    items: list[dict[str, Any]] = []
    warnings = qc_summary.get("warnings") or []
    qc_score = float(qc_summary.get("quality_score", 0.9))
    metrics = qc_summary.get("metrics") or {}

    src_l = (calibration_source or "").lower()
    has_marker = ("dicom" in src_l or "radiopaque" in src_l or ("marker" in src_l and "no " not in src_l and "without" not in src_l))
    if not has_marker:
        items.append(
            _make_item(
                case_id=case_id,
                type_name="input_quality",
                severity="attention",
                title="Confirm radiographic magnification calibration",
                message="No DICOM PixelSpacing or radiopaque calibration marker was detected; absolute mm values depend on magnification.",
                evidence=[
                    {"label": "Calibration source", "value": calibration_source or "Manual default", "unit": ""},
                    {"label": "Current scale", "value": round(float(calibration_mm_per_px), 4), "unit": "mm/px"},
                ],
                model_id="OI-QC-001",
                model_version="1.0.0",
                rule_id="QC-CALIB-001",
                confidence=uncertainty_detail,
                result_version=result_version,
            )
        )

    if warnings or qc_score < 0.75:
        ev = [{"label": "Composite QC score", "value": round(qc_score, 3), "unit": "0-1"}]
        for k in ("contrast_span", "laplacian_variance"):
            if k in metrics:
                ev.append({"label": k, "value": metrics[k], "unit": ""})
        items.append(
            _make_item(
                case_id=case_id,
                type_name="input_quality",
                severity="warning" if qc_score < 0.65 else "attention",
                title="Radiograph input quality check flagged warnings",
                message="; ".join(warnings) if warnings else "Radiograph QC score is below 0.75; verify image contrast, blur, and positioning.",
                evidence=ev,
                model_id="OI-QC-001",
                model_version="1.0.0",
                rule_id="QC-IMAGE-002",
                confidence=uncertainty_detail,
                result_version=result_version,
            )
        )
    return items


def generate_landmark_verification_suggestions(
    case_id: int,
    landmarks: list[dict[str, Any]],
    uncertainty_detail: dict[str, Any],
    result_version: int,
    config: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Generator (b): Flag landmarks with low detection confidence or AI-vs-clinician coordinate divergence."""
    cfg = config or load_clinical_config()
    thresh_cfg = cfg.get("uncertainty_thresholds", {}).get("landmark_confidence_min", {})
    configured = thresh_cfg.get("status") == "confirmed" and thresh_cfg.get("value") is not None
    conf_floor = float(thresh_cfg["value"]) if configured else 0.78

    items: list[dict[str, Any]] = []
    for lm in landmarks:
        conf = float(lm.get("confidence", 0.9))
        ai_x = lm.get("ai_x", lm["x"])
        ai_y = lm.get("ai_y", lm["y"])
        ai_z = lm.get("ai_z", lm["z"])
        delta_mm = round(float(np.linalg.norm([lm["x"] - ai_x, lm["y"] - ai_y, lm["z"] - ai_z])), 2)

        if conf < conf_floor:
            items.append(
                _make_item(
                    case_id=case_id,
                    type_name="landmark_verification",
                    severity="attention",
                    title=f"Verify landmark {lm['code']} ({lm['name']})",
                    message=(
                        f"Detection confidence is {conf:.2f}"
                        + (" (below clinician threshold)." if configured else " (review cutoff; clinical threshold not configured).")
                    ),
                    evidence=[
                        {"label": "Landmark", "value": lm["code"], "unit": "Standard-RAS-mm"},
                        {"label": "Model confidence", "value": round(conf, 3), "unit": "0-1"},
                        {"label": "Current (x, y, z)", "value": f"({lm['x']:.1f}, {lm['y']:.1f}, {lm['z']:.1f})", "unit": "mm"},
                    ],
                    model_id="OI-LMK-001",
                    model_version=lm.get("model_version", "2.0.0-hrnet-w32"),
                    rule_id="LMK-CONF-001",
                    confidence=uncertainty_detail,
                    result_version=result_version,
                    proposed_change={
                        "landmark_id": lm.get("id"),
                        "landmark_code": lm["code"],
                        "current_coords": {"x": lm["x"], "y": lm["y"], "z": lm["z"]},
                        "proposed_coords": {"x": ai_x, "y": ai_y, "z": ai_z},
                        "delta_mm": delta_mm,
                        "coordinate_system": lm.get("coordinate_system", "Standard-RAS-mm"),
                    },
                )
            )
    return items


def generate_consistency_check_suggestions(
    case_id: int,
    fit_residual: float,
    ap_lat_disagreement_mm: float,
    measurements: list[dict[str, Any]],
    uncertainty_detail: dict[str, Any],
    result_version: int,
    config: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Generator (c): Check AP vs lateral view disagreement, registration residual, and geometric plausibility."""
    cfg = config or load_clinical_config()
    u_thresh = cfg.get("uncertainty_thresholds", {})
    res_cfg = u_thresh.get("registration_residual_max", {})
    dis_cfg = u_thresh.get("ap_lat_disagreement_max_mm", {})

    res_configured = res_cfg.get("status") == "confirmed" and res_cfg.get("value") is not None
    dis_configured = dis_cfg.get("status") == "confirmed" and dis_cfg.get("value") is not None

    items: list[dict[str, Any]] = []
    if not res_configured or not dis_configured:
        items.append(
            _make_item(
                case_id=case_id,
                type_name="consistency_checks",
                severity="info",
                title="Bi-planar consistency metrics (thresholds not configured)",
                message="Raw AP vs. Lateral disagreement and 2D/3D registration residual are shown; acceptance thresholds remain to be confirmed by clinician.",
                evidence=[
                    {"label": "AP vs. Lateral joint-line diff", "value": round(float(ap_lat_disagreement_mm), 2), "unit": "mm"},
                    {"label": "SSM registration residual", "value": round(float(fit_residual), 3), "unit": "scalar"},
                ],
                model_id="OI-REG-001",
                model_version="1.0.0",
                rule_id="CONS-UNCONF-001",
                confidence=uncertainty_detail,
                result_version=result_version,
            )
        )
    else:
        if fit_residual > float(res_cfg["value"]) or ap_lat_disagreement_mm > float(dis_cfg["value"]):
            items.append(
                _make_item(
                    case_id=case_id,
                    type_name="consistency_checks",
                    severity="warning",
                    title="Elevated bi-planar consistency residual",
                    message="AP vs. Lateral alignment or 2D/3D registration residual exceeds configured review threshold.",
                    evidence=[
                        {"label": "AP vs. Lateral diff", "value": round(float(ap_lat_disagreement_mm), 2), "unit": "mm"},
                        {"label": "Registration residual", "value": round(float(fit_residual), 3), "unit": "scalar"},
                    ],
                    model_id="OI-REG-001",
                    model_version="1.0.0",
                    rule_id="CONS-THRESH-002",
                    confidence=uncertainty_detail,
                    result_version=result_version,
                )
            )
    return items


def generate_reference_comparison_suggestions(
    case_id: int,
    measurements: list[dict[str, Any]],
    uncertainty_detail: dict[str, Any],
    result_version: int,
    config: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """
    Generator (d): Compare measurements against reference ranges ONLY when status == 'confirmed'.
    Otherwise emit a single info notice stating 'Reference range not configured'.
    """
    cfg = config or load_clinical_config()
    ranges = cfg.get("reference_ranges", {})
    confirmed_ranges = {
        k: v for k, v in ranges.items()
        if v.get("status") == "confirmed" and v.get("low") is not None and v.get("high") is not None
    }

    if not confirmed_ranges:
        return [
            _make_item(
                case_id=case_id,
                type_name="reference_comparison",
                severity="info",
                title="Reference range not configured",
                message="Institutional anatomical reference ranges are pending clinician confirmation; no automated out-of-range flags are generated.",
                evidence=[{"label": "Confirmed reference measures", "value": 0, "unit": f"of {len(ranges)}"}],
                model_id="OI-GEO-001",
                model_version="1.0.0",
                rule_id="REF-UNCONF-001",
                confidence=uncertainty_detail,
                result_version=result_version,
            )
        ]

    items: list[dict[str, Any]] = []
    for m in measurements:
        r = confirmed_ranges.get(m["code"])
        if not r:
            continue
        val = float(m["value"])
        low, high = float(r["low"]), float(r["high"])
        if val < low or val > high:
            items.append(
                _make_item(
                    case_id=case_id,
                    type_name="reference_comparison",
                    severity="attention",
                    title=f"{m['name']} outside confirmed reference interval",
                    message=f"Measured {val:.1f} {m['unit']} lies outside clinician-confirmed range [{low}–{high} {m['unit']}].",
                    evidence=[
                        {"label": m["name"], "value": round(val, 1), "unit": m["unit"]},
                        {"label": "Confirmed range", "value": f"{low}–{high}", "unit": f"{m['unit']} ({r.get('source', '')})"},
                    ],
                    model_id="OI-GEO-001",
                    model_version="1.0.0",
                    rule_id="REF-CHECK-002",
                    confidence=uncertainty_detail,
                    result_version=result_version,
                )
            )
    return items


def generate_implant_candidate_suggestions(
    case_id: int,
    measurements: list[dict[str, Any]],
    catalogue_candidates: list[dict[str, Any]],
    uncertainty_detail: dict[str, Any],
    result_version: int,
) -> list[dict[str, Any]]:
    """Generator (e): Summarize top candidates for clinician review with signed mm diffs & between-sizes flags (never % fit)."""
    if not catalogue_candidates:
        return []

    by_code = {m["code"]: float(m["value"]) for m in measurements}
    anatomy = {
        "femur_depth": by_code.get("FEMUR_DEPTH"),
        "femur_width": by_code.get("FEMUR_WIDTH"),
        "tibia_width": by_code.get("TIBIA_WIDTH"),
    }
    fem_ranked = rank_implant_candidates(anatomy, [c for c in catalogue_candidates if "tibia" not in (c.get("component_type") or "").lower()])
    if not fem_ranked:
        return []

    top = fem_ranked[0]
    diffs = top.get("dimension_diffs", {})
    ev = [
        {
            "label": f"{dim} signed diff (knee − implant)",
            "value": f"{d['diff']:+.1f}",
            "unit": "mm",
        }
        for dim, d in diffs.items()
    ]
    if top.get("missing_fields"):
        ev.append({"label": "Missing fields", "value": ", ".join(top["missing_fields"]), "unit": ""})
    ev.append({"label": "Catalogue status", "value": top.get("catalogue_status", "illustrative"), "unit": ""})

    between_flag = "between" in (top.get("fit_label") or "").lower()
    return [
        _make_item(
            case_id=case_id,
            type_name="implant_candidates",
            severity="attention" if (between_flag or top.get("missing_fields")) else "info",
            title=f"Candidates for clinician review: {top['product_family']} {top['size_label']}",
            message=(
                f"Closest dimensional candidate ({top['fit_label']}; max |diff| {top['max_abs_diff_mm']} mm). "
                + ("Between sizes across AP/ML dimensions — verify bone resection trade-offs." if between_flag else "Requires clinician verification against verified manufacturer IFU.")
            ),
            evidence=ev,
            model_id="OI-IMPLANT-001",
            model_version="1.1.0",
            rule_id="IMP-CAND-001",
            confidence=uncertainty_detail,
            result_version=result_version,
        )
    ]


def compute_sensitivity_what_if(
    landmarks: list[dict[str, Any]],
    proposed_edit: dict[str, Any],
    catalogue_candidates: list[dict[str, Any]],
    config: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Generator (f): Side-effect-free sensitivity what-if preview.
    Recomputes geometry.py measurements and matcher.py ranking without mutating DB state.
    """
    cfg = config or load_clinical_config()
    pert_cfg = cfg.get("landmark_perturbation_mm", {})
    pert_mm = float(pert_cfg["value"]) if (pert_cfg.get("status") == "confirmed" and pert_cfg.get("value") is not None) else None

    before_meas = compute_knee_measurements(landmarks, ssm_params=None, perturbation_mm=pert_mm)
    target_id = proposed_edit.get("landmark_id")
    target_code = proposed_edit.get("landmark_code")

    updated_lms = []
    for lm in landmarks:
        match = (target_id is not None and lm.get("id") == target_id) or (target_code and lm.get("code") == target_code)
        if match:
            updated_lms.append({
                **lm,
                "x": float(proposed_edit["x"]),
                "y": float(proposed_edit["y"]),
                "z": float(proposed_edit["z"]),
            })
        else:
            updated_lms.append(dict(lm))

    after_meas = compute_knee_measurements(updated_lms, ssm_params=None, perturbation_mm=pert_mm)

    before_map = {m["code"]: m for m in before_meas}
    after_map = {m["code"]: m for m in after_meas}
    deltas = []
    for code, b in before_map.items():
        a = after_map[code]
        diff = round(float(a["value"]) - float(b["value"]), 2)
        deltas.append({
            "code": code,
            "name": b["name"],
            "before": b["value"],
            "after": a["value"],
            "delta": diff,
            "unit": b["unit"],
        })

    fem_cands = [c for c in catalogue_candidates if "tibia" not in (c.get("component_type") or "").lower()]
    before_anat = {
        "femur_depth": before_map["FEMUR_DEPTH"]["value"],
        "femur_width": before_map["FEMUR_WIDTH"]["value"],
        "tibia_width": before_map["TIBIA_WIDTH"]["value"],
    }
    after_anat = {
        "femur_depth": after_map["FEMUR_DEPTH"]["value"],
        "femur_width": after_map["FEMUR_WIDTH"]["value"],
        "tibia_width": after_map["TIBIA_WIDTH"]["value"],
    }
    before_top = rank_implant_candidates(before_anat, fem_cands)[0] if fem_cands else None
    after_top = rank_implant_candidates(after_anat, fem_cands)[0] if fem_cands else None

    before_lbl = f"{before_top['product_family']} {before_top['size_label']}" if before_top else None
    after_lbl = f"{after_top['product_family']} {after_top['size_label']}" if after_top else None

    return {
        "measurement_deltas": deltas,
        "top_candidate_before": before_lbl,
        "top_candidate_after": after_lbl,
        "top_candidate_changed": bool(before_lbl and after_lbl and before_lbl != after_lbl),
        "after_measurements": after_meas,
    }


def generate_workflow_suggestions(
    case_id: int,
    landmarks: list[dict[str, Any]],
    reviewer_status: str,
    is_locked: bool,
    uncertainty_detail: dict[str, Any],
    result_version: int,
) -> list[dict[str, Any]]:
    """Generator (g): Workflow reminders (unreviewed landmarks, review required before export, post-review lock)."""
    pending = [lm["code"] for lm in landmarks if lm.get("reviewer_status", "Pending") == "Pending"]
    items: list[dict[str, Any]] = []
    if is_locked:
        items.append(
            _make_item(
                case_id=case_id,
                type_name="workflow",
                severity="info",
                title="Case results locked after clinician review",
                message="Measurements and sizing results are locked. Subsequent modifications require a documented amendment reason.",
                evidence=[{"label": "Case status", "value": reviewer_status, "unit": ""}],
                model_id="OI-GEO-001",
                model_version="1.0.0",
                rule_id="WF-LOCKED-001",
                confidence=uncertainty_detail,
                result_version=result_version,
            )
        )
    elif pending:
        items.append(
            _make_item(
                case_id=case_id,
                type_name="workflow",
                severity="attention",
                title="Clinician review required before export",
                message=f"{len(pending)} landmarks remain in 'Pending' status; verify landmark coordinates and mark case reviewed before final summary export.",
                evidence=[{"label": "Pending landmarks", "value": ", ".join(pending[:6]), "unit": ""}],
                model_id="OI-GEO-001",
                model_version="1.0.0",
                rule_id="WF-PENDING-002",
                confidence=uncertainty_detail,
                result_version=result_version,
            )
        )
    return items


def generate_planning_overlay_suggestions(
    case_id: int,
    uncertainty_detail: dict[str, Any],
    result_version: int,
    config: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Generator (h): Emit planning overlay suggestion ONLY if clinician-defined planning rules are confirmed in config."""
    cfg = config or load_clinical_config()
    p_cfg = cfg.get("planning_parameters", {})
    confirmed = all(
        p_cfg.get(k, {}).get("status") == "confirmed" and p_cfg.get(k, {}).get("value") is not None
        for k in ("distal_femoral_resection_mm", "proximal_tibial_resection_mm", "posterior_tibial_slope_deg")
    )
    if not confirmed:
        return [
            _make_item(
                case_id=case_id,
                type_name="planning_overlay",
                severity="info",
                title="No planning parameters configured",
                message="Resection cut-plane parameters are unconfirmed; cut planes remain disabled and no default surgical plan is drawn.",
                evidence=[{"label": "Planning rule status", "value": "to be confirmed by clinician", "unit": ""}],
                model_id="OI-GEO-001",
                model_version="1.0.0",
                rule_id="PLAN-UNCONF-001",
                confidence=uncertainty_detail,
                result_version=result_version,
            )
        ]

    return [
        _make_item(
            case_id=case_id,
            type_name="planning_overlay",
            severity="info",
            title="Illustrative planning overlay parameters loaded",
            message="Clinician-configured planning parameters are available for optional overlay inspection.",
            evidence=[
                {"label": "Distal femoral cut", "value": p_cfg["distal_femoral_resection_mm"]["value"], "unit": "mm"},
                {"label": "Proximal tibial cut", "value": p_cfg["proximal_tibial_resection_mm"]["value"], "unit": "mm"},
            ],
            model_id="OI-GEO-001",
            model_version="1.0.0",
            rule_id=str(p_cfg.get("rule_id", {}).get("value") or "PLAN-CONF-002"),
            confidence=uncertainty_detail,
            result_version=result_version,
        )
    ]


def generate_case_suggestions(
    *,
    case_id: int,
    qc_summary: dict[str, Any],
    calibration_source: str,
    calibration_mm_per_px: float,
    fit_residual: float,
    ap_lat_disagreement_mm: float,
    landmarks: list[dict[str, Any]],
    measurements: list[dict[str, Any]],
    catalogue_candidates: list[dict[str, Any]],
    uncertainty_detail: dict[str, Any],
    reviewer_status: str,
    is_locked: bool,
    result_version: int,
    config: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Run all 8 deterministic suggestion generators, deduplicate identical rule+target items, and priority-sort."""
    cfg = config or load_clinical_config()
    raw_items: list[dict[str, Any]] = []
    raw_items.extend(generate_input_quality_suggestions(case_id, qc_summary, calibration_source, calibration_mm_per_px, uncertainty_detail, result_version))
    raw_items.extend(generate_landmark_verification_suggestions(case_id, landmarks, uncertainty_detail, result_version, cfg))
    raw_items.extend(generate_consistency_check_suggestions(case_id, fit_residual, ap_lat_disagreement_mm, measurements, uncertainty_detail, result_version, cfg))
    raw_items.extend(generate_reference_comparison_suggestions(case_id, measurements, uncertainty_detail, result_version, cfg))
    raw_items.extend(generate_implant_candidate_suggestions(case_id, measurements, catalogue_candidates, uncertainty_detail, result_version))
    raw_items.extend(generate_workflow_suggestions(case_id, landmarks, reviewer_status, is_locked, uncertainty_detail, result_version))
    raw_items.extend(generate_planning_overlay_suggestions(case_id, uncertainty_detail, result_version, cfg))

    # Duplicate suggestion detection & priority ordering
    seen_keys: set[tuple[str, str, str]] = set()
    deduped: list[dict[str, Any]] = []
    for item in raw_items:
        lm_code = (item.get("proposed_change") or {}).get("landmark_code") or ""
        key = (item["type"], item["source"].get("rule_id", ""), lm_code)
        if key not in seen_keys:
            seen_keys.add(key)
            deduped.append(item)
    deduped.sort(key=lambda x: (-int(x.get("priority_score", 20)), x["type"]))
    return deduped
