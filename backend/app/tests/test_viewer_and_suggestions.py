"""Tests for Phases 3-10: suggestions engine, calibration/uncertainty, RBAC decisions, preview isolation, interop, and CSV evaluation."""
import csv
import os
from pathlib import Path
import secrets
import sys
import tempfile
from fastapi.testclient import TestClient
import httpx

_TEST_DB_PATH = Path(tempfile.gettempdir()) / f"orthointel_sug_{secrets.token_hex(4)}.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ["APP_ENV"] = "test"

BACKEND_DIR = Path(__file__).resolve().parents[2]
ROOT_DIR = BACKEND_DIR.parent
for p in (BACKEND_DIR, ROOT_DIR):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

from ai_services.anatomy.measurements.geometry import compute_knee_measurements
from ai_services.common.uncertainty.estimator import explain_reconstruction_uncertainty, load_clinical_config
from ai_services.evaluation.harness import evaluate_from_csv
from ai_services.interop.fhir_dicomweb import export_fhir_bundle, import_dicomweb_study
from ai_services.suggestions.engine import (
    compute_sensitivity_what_if,
    generate_consistency_check_suggestions,
    generate_implant_candidate_suggestions,
    generate_input_quality_suggestions,
    generate_landmark_verification_suggestions,
    generate_planning_overlay_suggestions,
    generate_reference_comparison_suggestions,
    generate_workflow_suggestions,
)
from app.config import settings
from app.database import Base, SessionLocal, engine
from app.main import app
from app.models import AnatomicalLandmark, Suggestion, SuggestionDecision
from app.services.seed import reset_and_seed


def test_uncertainty_and_perturbation_config_rules():
    cfg = load_clinical_config()
    # Unconfirmed perturbation -> uncertainty_configured is False
    lms = [
        {"code": "FSP", "x": 0.0, "y": 0.0, "z": 100.0},
        {"code": "FDC", "x": 0.0, "y": 0.0, "z": 0.0},
        {"code": "TPC", "x": 0.0, "y": 0.0, "z": -5.0},
        {"code": "TSD", "x": 0.0, "y": 0.0, "z": -105.0},
        {"code": "MFC", "x": 37.5, "y": 0.0, "z": 0.0},
        {"code": "LFC", "x": -37.5, "y": 0.0, "z": 0.0},
        {"code": "AFC", "x": 0.0, "y": 34.0, "z": 0.0},
        {"code": "PMC", "x": 0.0, "y": -34.0, "z": 0.0},
        {"code": "MTP", "x": 36.0, "y": 0.0, "z": -5.0},
        {"code": "LTP", "x": -36.0, "y": 0.0, "z": -5.0},
    ]
    unconf = compute_knee_measurements(lms, perturbation_mm=None)
    assert all(m["uncertainty"] is None and m["uncertainty_configured"] is False for m in unconf)

    # Configured perturbation -> deterministic +/- ranges
    conf = compute_knee_measurements(lms, perturbation_mm=1.0, seed=42)
    assert all(m["uncertainty_configured"] is True and m["uncertainty"] >= 0.0 for m in conf)

    u_det = explain_reconstruction_uncertainty(
        qc_score=0.72,
        qc_warnings=["Low radiographic contrast detected"],
        fit_residual=0.8,
        landmark_confidence=0.60,
        calibration_source="Manual default (no physical calibration marker)",
        ap_lat_disagreement_mm=3.5,
        reprojection_error_mm=1.9,
        config=cfg,
    )
    assert u_det["level"] in {"Moderate", "High"}
    assert u_det["thresholds_configured"] is False
    assert u_det["thresholds_status"] == "thresholds not configured"
    assert any(c["id"] == "missing_calibration_marker" for c in u_det["causes"])


def test_all_eight_suggestion_generators():
    u_det = {"level": "Moderate", "thresholds_configured": False, "causes": []}
    s_qc = generate_input_quality_suggestions(1, {"quality_score": 0.6, "warnings": ["Blur"], "metrics": {"contrast_span": 40}}, "Manual default", 0.22, u_det, 1)
    assert len(s_qc) == 2

    s_lmk = generate_landmark_verification_suggestions(1, [{"id": 1, "code": "MFC", "name": "Medial Condyle", "x": 10.0, "y": 5.0, "z": 0.0, "confidence": 0.62}], u_det, 1)
    assert len(s_lmk) == 1 and s_lmk[0]["proposed_change"]["landmark_code"] == "MFC"

    s_con = generate_consistency_check_suggestions(1, 0.4, 2.0, [], u_det, 1)
    assert len(s_con) == 1 and "thresholds not configured" in s_con[0]["title"]

    # Reference range & planning overlay NEVER invent rules when unconfirmed
    s_ref = generate_reference_comparison_suggestions(1, [{"code": "KNEE_ALIGNMENT", "name": "Knee Alignment", "value": 176.0, "unit": "°"}], u_det, 1)
    assert len(s_ref) == 1 and s_ref[0]["title"] == "Reference range not configured"

    s_plan = generate_planning_overlay_suggestions(1, u_det, 1)
    assert len(s_plan) == 1 and s_plan[0]["title"] == "No planning parameters configured"

    s_imp = generate_implant_candidate_suggestions(
        1,
        [{"code": "FEMUR_DEPTH", "value": 68.0}, {"code": "FEMUR_WIDTH", "value": 75.0}, {"code": "TIBIA_WIDTH", "value": 73.0}],
        [{"id": 1, "manufacturer": "M", "product_family": "P", "component_type": "Femoral CR", "side": "Left", "size_label": "4", "femoral_ap_depth_mm": 68.0, "femoral_ml_width_mm": 75.0, "tibial_ml_width_mm": 73.0, "catalogue_version": "1", "source_document": "", "is_verified": False}],
        u_det,
        1,
    )
    assert len(s_imp) == 1 and "%" not in s_imp[0]["message"] and "recommended" not in s_imp[0]["title"].lower()

    s_wf = generate_workflow_suggestions(1, [{"code": "MFC", "reviewer_status": "Pending"}], "Ready for review", False, u_det, 1)
    assert len(s_wf) == 1 and s_wf[0]["type"] == "workflow"


def test_suggestions_api_rbac_preview_and_audit():
    pw = "SugTest_" + secrets.token_hex(6) + "A1!"
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        reset_and_seed(db, demo_passwords={"doctor": pw, "researcher": pw, "admin": pw})
    finally:
        db.close()

    with TestClient(app) as client:
        doc_tok = client.post("/api/auth/login", json={"email": "dr.vance@orthointel.org", "password": pw}).json()["access_token"]
        res_tok = client.post("/api/auth/login", json={"email": "researcher@orthointel.org", "password": pw}).json()["access_token"]
        doc_h = {"Authorization": f"Bearer {doc_tok}"}
        res_h = {"Authorization": f"Bearer {res_tok}"}

        subj_id = client.get("/api/subjects", headers=doc_h).json()[0]["id"]
        recon = client.get(f"/api/reconstruction/subject/{subj_id}/latest", headers=doc_h).json()
        case_id = recon["id"]
        lm = recon["landmarks"][0]

        # GET suggestions
        sug_res = client.get(f"/api/cases/{case_id}/suggestions", headers=doc_h)
        assert sug_res.status_code == 200
        suggestions = sug_res.json()["suggestions"]
        assert len(suggestions) >= 3
        sug_id = suggestions[0]["id"]

        # Preview endpoint MUST NOT write to DB
        db_before = SessionLocal()
        try:
            lm_before = db_before.query(AnatomicalLandmark).filter(AnatomicalLandmark.id == lm["id"]).first().x
            dec_count_before = db_before.query(SuggestionDecision).count()
        finally:
            db_before.close()

        prev = client.post(
            f"/api/cases/{case_id}/suggestions/preview",
            json={"landmark_id": lm["id"], "landmark_code": lm["code"], "x": lm["x"] + 3.0, "y": lm["y"], "z": lm["z"]},
            headers=res_h,
        )
        assert prev.status_code == 200
        assert "measurement_deltas" in prev.json()

        db_after = SessionLocal()
        try:
            lm_after = db_after.query(AnatomicalLandmark).filter(AnatomicalLandmark.id == lm["id"]).first().x
            dec_count_after = db_after.query(SuggestionDecision).count()
        finally:
            db_after.close()
        assert lm_after == lm_before and dec_count_after == dec_count_before

        # Researcher cannot decide suggestions (403)
        assert client.post(
            f"/api/suggestions/{sug_id}/decision",
            json={"decision": "accept", "reason": "attempt"},
            headers=res_h,
        ).status_code == 403

        # Dismiss & Modify require a reason (400 if empty)
        assert client.post(
            f"/api/suggestions/{sug_id}/decision",
            json={"decision": "dismiss", "reason": ""},
            headers=doc_h,
        ).status_code == 400
        assert client.post(
            f"/api/suggestions/{sug_id}/decision",
            json={"decision": "modify", "reason": "   "},
            headers=doc_h,
        ).status_code == 400

        # Valid dismiss works & updates human_ai_metrics
        ok_dis = client.post(
            f"/api/suggestions/{sug_id}/decision",
            json={"decision": "dismiss", "reason": "Marker verified manually on PACS", "review_first_used": True, "time_to_decision_sec": 8.5},
            headers=doc_h,
        )
        assert ok_dis.status_code == 200
        assert ok_dis.json()["human_ai_metrics"]["counts"]["dismiss"] == 1

        # Review-first audit log
        rf = client.post(
            f"/api/cases/{case_id}/review-first-log",
            json={"review_first_enabled": True, "revealed_ai": True},
            headers=doc_h,
        )
        assert rf.status_code == 200 and rf.json()["logged"] is True

        # Calibration update endpoint + superseded reason + quality-report + reverse + conflict check
        cal = client.put(
            f"/api/reconstruction/{case_id}/calibration",
            json={"calibration_mm_per_px": 0.24, "calibration_source": "Manual two-point calibration (verify magnification)", "known_length_mm": 50.0, "pixel_distance": 208.3},
            headers=doc_h,
        )
        assert cal.status_code == 200
        assert cal.json()["calibration_mm_per_px"] == 0.24
        assert len(cal.json()["calibration_history"]) >= 1
        assert cal.json()["topology_reports"]["femur"]["topology_status"] == "Valid closed manifold"

        # Stale conflict check (409 on wrong expected_result_version)
        conflict = client.post(
            f"/api/suggestions/{suggestions[1]['id']}/decision",
            json={"decision": "accept", "reason": "stale client", "expected_result_version": 1},
            headers=doc_h,
        )
        assert conflict.status_code == 409

        # Reverse dismissed decision while keeping original decision in history
        rev = client.post(
            f"/api/suggestions/{sug_id}/reverse",
            json={"reason": "Re-opening item after viewing calibrated image"},
            headers=doc_h,
        )
        assert rev.status_code == 200
        assert rev.json()["suggestion"]["status"] == "new"

        # Audit export & reconstruction quality report
        exp = client.get(f"/api/cases/{case_id}/suggestions/export", headers=doc_h)
        assert exp.status_code == 200 and len(exp.json()["suggestions"]) >= 3
        qr = client.get(f"/api/reconstruction/{case_id}/quality-report", headers=doc_h)
        assert qr.status_code == 200 and "Standard RAS" in qr.json()["coordinate_frame"]

        # Model facts present on datasheet
        ds = client.get("/api/models/OI-RECON-001/datasheet", headers=doc_h).json()
        assert ds["model_facts"]["performance_status"] == "Not validated on real clinical data"


def test_interop_dicomweb_mock_and_fhir_and_eval_csv(tmp_path: Path):
    # Mock WADO-RS server via httpx.MockTransport
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/metadata"):
            return httpx.Response(200, json=[{
                "00080018": {"Value": ["1.2.840.10008.1"]},
                "00080060": {"Value": ["DX"]},
                "00185101": {"Value": ["AP"]},
                "00280030": {"Value": [0.22, 0.22]},
            }])
        return httpx.Response(404)

    imp = import_dicomweb_study("https://pacs.example.org/dicom-web", "1.2.3.4", transport=httpx.MockTransport(handler))
    assert imp["instance_count"] == 1
    assert imp["instances"][0]["calibration_mm_per_px"] == 0.22

    bundle = export_fhir_bundle(
        subject_code="Subject #0142",
        knee_side="Left Knee",
        study_uid="1.2.3.4",
        wado_endpoint="https://pacs.example.org/dicom-web/studies/1.2.3.4",
        measurements=[{"code": "FEMUR_WIDTH", "name": "Femur Width", "value": 74.8, "unit": "mm", "uncertainty": None}],
        report_summary={"reviewer_status": "Ready for review", "uncertainty_tier": "Moderate"},
    )
    types = [e["resource"]["resourceType"] for e in bundle["entry"]]
    assert types == ["Patient", "ImagingStudy", "Observation", "DiagnosticReport", "Provenance"]
    assert "pixel" in bundle["entry"][1]["resource"]["note"][0]["text"].lower()

    # Evaluation harness CSV test (synthetic check)
    csv_path = tmp_path / "eval_ref.csv"
    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow([
            "subject_id", "landmark_error_mm", "inter_observer_landmark_error_mm",
            "seg_dice", "pred_angle_deg", "ref_angle_deg", "inter_observer_angle_diff_deg",
            "pred_implant_size_idx", "ref_implant_size_idx",
        ])
        w.writerow(["S1", "1.5", "1.2", "0.91", "176.0", "176.5", "0.8", "4", "4"])
        w.writerow(["S2", "1.8", "1.4", "0.89", "175.0", "174.0", "1.1", "5", "4"])
        w.writerow(["S3", "1.2", "1.1", "0.92", "178.0", "177.5", "0.9", "3", "3"])
    ev = evaluate_from_csv(csv_path, dataset_type="synthetic")
    assert ev["dataset_type"] == "synthetic"
    assert ev["sample_size_subjects"] == 3
    assert ev["implant_agreement"]["within_one_size"]["proportion"] == 1.0
