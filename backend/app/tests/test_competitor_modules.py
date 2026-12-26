"""Unit and FastAPI integration tests for OrthoIntelligence advanced clinical research modules."""
from __future__ import annotations

import os
from pathlib import Path
import sys

ROOT_DIR = Path(__file__).resolve().parents[3]
BACKEND_DIR = Path(__file__).resolve().parents[2]
for p in (str(ROOT_DIR), str(BACKEND_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_competitor_modules.db")

from fastapi.testclient import TestClient  # noqa: E402

from ai_services.biomechanics import compute_pca_morphology, simulate_knee_kinematics  # noqa: E402
from ai_services.followup import analyze_implant_followup  # noqa: E402
from ai_services.imaging_intelligence import (  # noqa: E402
    analyze_extended_alignment,
    analyze_osteoarthritis,
    classify_xray_view,
    compare_xray_visits,
    detect_hardware_and_artifacts,
    evaluate_extended_qc,
    verify_laterality_and_calibration,
)
from ai_services.surgical_planning import (  # noqa: E402
    build_strategy_plan,
    evaluate_implant_coverage,
    run_kabsch_icp_registration,
    simulate_joint_balance,
)
from app.main import app  # noqa: E402

SAMPLE_LANDMARKS = [
    {"code": "FSP", "x": 0.0, "y": 2.0, "z": 78.0},
    {"code": "FDC", "x": 0.0, "y": 3.0, "z": 10.0},
    {"code": "MFC", "x": -25.0, "y": 4.0, "z": 6.0},
    {"code": "LFC", "x": 26.0, "y": 2.0, "z": 7.5},
    {"code": "MTP", "x": -24.0, "y": 1.0, "z": -3.2},
    {"code": "LTP", "x": 25.0, "y": 0.5, "z": -3.8},
    {"code": "TSD", "x": 0.0, "y": -2.0, "z": -76.0},
]


def test_extended_alignment_16_params_and_short_knee_gating():
    short_res = analyze_extended_alignment(SAMPLE_LANDMARKS, {"knee_alignment_deg": 178.4}, full_length_imaging=False)
    assert len(short_res["parameters"]) == 16
    p_map = {p["code"]: p for p in short_res["parameters"]}
    assert p_map["HKA"]["value"] is None
    assert p_map["HKA"]["status"] == "requires_long_leg_xray"
    assert p_map["MAD"]["value"] is None
    assert p_map["PREDICTED_AXIS"]["status"] == "research_regression_estimate"
    assert p_map["CPAK"]["value"].startswith("Type ")

    long_res = analyze_extended_alignment(SAMPLE_LANDMARKS, {"knee_alignment_deg": 178.4}, full_length_imaging=True)
    lp_map = {p["code"]: p for p in long_res["parameters"]}
    assert lp_map["HKA"]["value"] is not None
    assert lp_map["FEMUR_LENGTH"]["value"] > 200.0
    assert lp_map["LEG_LENGTH"]["value"] > 400.0


def test_osteoarthritis_view_qc_and_comparison():
    cls_res = classify_xray_view(None, declared_view="AP")
    assert cls_res["predicted_view"] == "AP"
    assert cls_res["clinician_confirmation_required"] is True

    qc = evaluate_extended_qc(None, None, pixel_spacing_mm=None, calibration_source="uncalibrated")
    assert qc["overall_status"] == "Passed with warnings"
    assert any(w["code"] == "CALIBRATION_UNCONFIRMED" for w in qc["warnings"])

    oa = analyze_osteoarthritis(SAMPLE_LANDMARKS, {"joint_space_mm": 3.1, "knee_alignment_deg": 175.0})
    assert 0 <= oa["kl_grade_estimate"] <= 4
    assert oa["joint_space_narrowing"]["medial_jsw_mm"] > 0

    b_align = analyze_extended_alignment(SAMPLE_LANDMARKS, full_length_imaging=False, rotation_deg=1.0)
    f_align = analyze_extended_alignment(SAMPLE_LANDMARKS, full_length_imaging=False, rotation_deg=7.0)
    comp = compare_xray_visits(b_align, f_align, oa, oa)
    assert len(comp["comparability_warnings"]) >= 1


def test_pca_digital_twin_and_surgical_studio_math():
    pca = compute_pca_morphology({"femoral_ml_width_mm": 78.0, "femoral_ap_depth_mm": 70.0})
    assert len(pca["shape_modes"]) == 3
    assert pca["morphology_deviation_rms_mm"] > 0

    twin = simulate_knee_kinematics(SAMPLE_LANDMARKS, {"joint_space_mm": 4.4}, current_angle_deg=90.0)
    assert len(twin["trajectory"]) == 10
    assert twin["pose_state"]["flexion_deg"] == 90.0

    cov = evaluate_implant_coverage(
        {"femur_depth": 67.8, "femur_width": 74.8, "tibia_width": 73.2},
        {"product_family": "Persona", "size_label": "Size 4", "femoral_ap_depth_mm": 68.0, "femoral_ml_width_mm": 75.0, "tibial_ml_width_mm": 73.0},
        component_rotation_deg=2.0,
    )
    assert 80.0 <= cov["femoral_coverage_pct"] <= 105.0

    bal_neutral = simulate_joint_balance({"knee_alignment_deg": 180.0}, {"tibial_proximal_cut_mm": 8.0})
    bal_more_cut = simulate_joint_balance({"knee_alignment_deg": 180.0}, {"tibial_proximal_cut_mm": 10.0})
    assert bal_more_cut["gaps"][0]["medial_gap_mm"] > bal_neutral["gaps"][0]["medial_gap_mm"]

    mech = build_strategy_plan({"ldfa_deg": 87.0, "mpta_deg": 86.0}, philosophy="Mechanical")
    kin = build_strategy_plan({"ldfa_deg": 87.0, "mpta_deg": 86.0}, philosophy="Kinematic")
    assert mech["philosophy"] == "Mechanical"
    assert kin["philosophy"] == "Kinematic"

    # Kabsch + ICP with zero noise must recover transform near machine precision
    reg_clean = run_kabsch_icp_registration(SAMPLE_LANDMARKS, noise_mm=0.0, max_iters=25, seed=7)
    assert reg_clean["fre_rmse_mm"] < 0.05
    assert len(reg_clean["transform_matrix_4x4"]) == 4

    fu = analyze_implant_followup(
        [
            {"visit_label": "Baseline", "postop_week": 1, "alpha_deg": 95.0, "beta_deg": 90.0, "poly_jsw_mm": 5.4, "rom_deg": 90.0},
            {"visit_label": "Week 12", "postop_week": 12, "alpha_deg": 95.0, "beta_deg": 90.2, "poly_jsw_mm": 5.2, "rom_deg": 120.0},
        ],
        subject_code="Subject #0142",
    )
    assert fu["summary"]["rom_gain_since_baseline_deg"] == 30.0
    assert fu["summary"]["cumulative_wear_proxy_mm"] == 0.2


def test_api_endpoints_and_model_registry():
    with TestClient(app) as client:
        sess = client.post("/api/auth/workspace-session")
        assert sess.status_code == 200
        headers = {"Authorization": f"Bearer {sess.json()['access_token']}"}

        subjects = client.get("/api/subjects", headers=headers).json()
        sid = subjects[0]["id"]
        recon = client.get(f"/api/reconstruction/subject/{sid}/latest", headers=headers).json()
        study_id = recon.get("study_id") or recon["study"]["id"]

        r_xray = client.post("/api/xray/analyze", json={"study_id": study_id, "full_length_imaging": False}, headers=headers)
        assert r_xray.status_code == 200
        assert r_xray.json()["alignment"]["total_count"] == 16

        r_twin = client.post("/api/digital-twin/simulate", json={"subject_id": sid, "current_angle_deg": 45}, headers=headers)
        assert r_twin.status_code == 200
        assert len(r_twin.json()["pca_morphology"]["shape_modes"]) == 3

        r_bal = client.post("/api/planning/balance", json={"subject_id": sid, "femoral_distal_cut_mm": 9.5}, headers=headers)
        assert r_bal.status_code == 200
        assert len(r_bal.json()["gaps"]) == 4

        r_plan = client.post(
            "/api/planning/strategy",
            json={"subject_id": sid, "plan_label": "Unit Test Plan", "philosophy": "Kinematic", "save_version": True},
            headers=headers,
        )
        assert r_plan.status_code == 200
        plan_id = r_plan.json()["saved_plan_id"]
        assert plan_id is not None

        r_rev = client.post(
            f"/api/planning/plans/{plan_id}/review",
            json={"decision": "Reviewed", "reviewer_notes": "Confirmed in automated API test"},
            headers=headers,
        )
        assert r_rev.status_code == 200
        assert r_rev.json()["reviewer_status"] == "Reviewed"

        r_reg = client.post("/api/registration/simulate", json={"subject_id": sid, "noise_mm": 0.2}, headers=headers)
        assert r_reg.status_code == 200
        assert r_reg.json()["fre_rmse_mm"] < 1.5

        r_cov = client.post("/api/implants/coverage", json={"subject_id": sid, "component_rotation_deg": 1.0}, headers=headers)
        assert r_cov.status_code == 200
        assert "femoral_coverage_pct" in r_cov.json()

        r_fu = client.get(f"/api/followup/{sid}", headers=headers)
        assert r_fu.status_code == 200
        assert r_fu.json()["visit_count"] >= 1

        models = client.get("/api/models", headers=headers).json()
        model_ids = {m["model_id"] for m in models}
        for expected in (
            "OI-OA-001",
            "OI-BALANCE-001",
            "OI-DIGITALTWIN-001",
            "OI-FOLLOWUP-001",
            "OI-PLANNER-001",
            "OI-REGSIM-001",
            "OI-XRAY3D-001",
            "OI-SAFETY-001",
            "OI-HARDWARE-001",
        ):
            assert expected in model_ids

        # Safety laterality conflict blocking & hardware screener unit + API checks
        blocked = verify_laterality_and_calibration(
            subject_knee_side="Left Knee",
            dicom_laterality="R",
            pixel_spacing_mm=0.22,
            full_length_imaging=False,
            requested_measurement="full_leg_hka",
        )
        assert blocked["status"] == "blocked"
        assert blocked["laterality_match"] is False
        assert "3d_reconstruction" in blocked["blocked_workflows"]
        assert "full_leg_mechanical_hka" in blocked["blocked_workflows"]

        hw = detect_hardware_and_artifacts(study_notes="Revision knee with tibial stem and bone cement")
        assert hw["hardware_suspected"] is True
        assert any(i["category"] == "cement" for i in hw["suspected_items"])

        r_safe = client.get(f"/api/xray/{study_id}/safety-check", headers=headers)
        assert r_safe.status_code == 200
        assert r_safe.json()["safety_verification"]["model_id"] == "OI-SAFETY-001"

        r_cap = client.get("/api/xray/dicom-capabilities", headers=headers)
        assert r_cap.status_code == 200
        assert 16 in r_cap.json()["native_dicom_processing"]["bits_supported"]

        r_rep = client.post("/api/reports/export", json={"subject_id": sid, "report_format": "json"}, headers=headers)
        assert r_rep.status_code == 200
        rep = r_rep.json()["report"]
        assert "findings_separation" in rep
        assert "ai_generated_findings" in rep["findings_separation"]
        assert "clinician_confirmed_findings" in rep["findings_separation"]
        assert "safety_and_hardware" in rep
