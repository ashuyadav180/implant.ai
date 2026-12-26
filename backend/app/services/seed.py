"""Idempotent database seeding with synthetic research subjects, meshes, implants, and models."""
import hashlib
import json
import secrets
from pathlib import Path
import sys
from sqlalchemy.orm import Session

from app.config import settings
from app.models import (
    AnatomicalLandmark,
    AuditLog,
    Dataset,
    DatasetVersion,
    DoctorReview,
    FollowupVisit,
    ImageAnnotation,
    ImplantCatalogue,
    ImplantComparison,
    ImplantComponent,
    ImplantManufacturer,
    ImagingFile,
    ImagingStudy,
    Measurement,
    MeshAsset,
    ModelEvaluation,
    ModelRegistry,
    MovementMeasurement,
    MovementSession,
    OsteoarthritisAssessment,
    ProcessingJob,
    Reconstruction,
    RecoveryObservation,
    RegistrationSimulation,
    ReportExport,
    ResearchPrediction,
    ResearchSubject,
    Role,
    SurgeonPreference,
    SurgicalPlan,
    User,
    UserRole,
    ValidationRun,
)
from app.security.auth import hash_password

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.common.model_registry.inventory import MODEL_INVENTORY
from ai_services.common.synthetic_xray import generate_synthetic_knee_xray
from ai_services.implant_matching.matching.matcher import rank_implant_candidates
from ai_services.reconstruction.pipeline import run_reconstruction_pipeline
from ai_services.recovery.models.predictor import COHORT_CURVE, predict_recovery_trajectory


def seed_database(db: Session, demo_passwords: dict[str, str] | None = None) -> None:
    """Populate roles, env-configured demo users, illustrative catalogues, models, and synthetic demo subjects."""
    if db.query(Role).count() == 0:
        roles = [
            Role(name="admin", description="Platform and model registry administrator"),
            Role(name="doctor", description="Orthopaedic clinician reviewer"),
            Role(name="researcher", description="Orthopaedic AI researcher"),
        ]
        db.add_all(roles)
        db.commit()

    role_map = {r.name: r for r in db.query(Role).all()}

    if db.query(User).count() == 0 and settings.app_env in ("development", "demo", "test"):
        pw_map = demo_passwords or {
            "doctor": settings.demo_doctor_password,
            "researcher": settings.demo_researcher_password,
            "admin": settings.demo_admin_password,
        }
        users_spec = [
            ("dr.vance@orthointel.org", "Dr. Elena Vance", "Orthopaedic Researcher", "EV", pw_map.get("doctor") or "", "doctor"),
            ("researcher@orthointel.org", "Dr. Marcus Chen", "Biomechanics Researcher", "MC", pw_map.get("researcher") or "", "researcher"),
            ("admin@orthointel.org", "Alex Rivera", "System Administrator", "AR", pw_map.get("admin") or "", "admin"),
        ]
        for email, full_name, title, initials, pw, role_name in users_spec:
            effective_pw = pw.strip() or secrets.token_urlsafe(18)
            u = User(
                email=email,
                full_name=full_name,
                title=title,
                initials=initials,
                hashed_password=hash_password(effective_pw),
                is_active=True,
            )
            db.add(u)
            db.flush()
            db.add(UserRole(user_id=u.id, role_id=role_map[role_name].id))
            if role_name == "doctor":
                db.add(UserRole(user_id=u.id, role_id=role_map["researcher"].id))
        db.commit()

    # Model registry (reads real SHA-256 weight checksums from ai_services/weights/manifest.json when present)
    manifest_path = ROOT_DIR / "ai_services" / "weights" / "manifest.json"
    weight_manifest = {}
    if manifest_path.exists():
        try:
            weight_manifest = json.loads(manifest_path.read_text(encoding="utf-8")).get("models", {})
        except Exception:
            weight_manifest = {}

    existing_model_ids = {m[0] for m in db.query(ModelRegistry.model_id).all()}
    added_models = False
    for item in MODEL_INVENTORY:
        if item["model_id"] in existing_model_ids:
            continue
        existing_model_ids.add(item["model_id"])
        w_meta = weight_manifest.get(item["model_id"])
        checksum = (
            w_meta["checksum"]
            if w_meta and w_meta.get("checksum")
            else "sha256:" + hashlib.sha256(f"{item['model_id']}:{item['version']}:{item['architecture']}".encode("utf-8")).hexdigest()[:24]
        )
        mr = ModelRegistry(
            model_id=item["model_id"],
            name=item["name"],
            module=item["module"],
            version=item["version"],
            architecture=item["architecture"],
            checksum=checksum,
            priority=item["priority"],
            approval_status=item["approval_status"],
            deployment_status=item["deployment_status"],
            datasheet_summary={
                "intended_use": "Research prototype — decision support for clinician review only; not validated for clinical use.",
                "human_review": "Required",
                "split_strategy": "Patient-level split required (not yet validated on clinical dataset)",
            },
        )
        db.add(mr)
        db.flush()
        db.add(
            ModelEvaluation(
                model_registry_id=mr.id,
                dataset_name="SYNTH-DEMO-ONLY",
                metrics={"status": "Not yet validated on real clinical data"},
                confidence_intervals={"note": "Pending ethics-approved reference dataset"},
                notes="Prototype baseline initialized on synthetic demonstration data.",
            )
        )
        added_models = True
    if added_models:
        db.commit()

    # Datasets
    if db.query(Dataset).count() == 0:
        datasets_spec = [
            ("CC0-KNEE-REF + SYNTH-RAD-DEMO", "Reconstruction", "Wikimedia Commons CC0 (Mikael Häggström, M.D.) + Synthetic Variants", "CC0 1.0 Public Domain", 3, 6, "Demo only (not split for training)", "De-identified CC0 AP/lateral radiographs without paired CT ground truth."),
            ("KNEE-ANAT-SYNTH-DEMO", "Anatomy", "OrthoIntelligence Synthetic Demo", "Research Prototype Only", 3, 30, "Demo only", "Parametric landmark templates; requires expert clinical validation."),
            ("IMPLANT-CAT-ILLUSTRATIVE", "Implant", "Illustrative Sizing Placeholder", "Unverified Placeholder", 4, 14, "Illustrative only", "Illustrative dimensions only — confirm against official manufacturer IFU before any use."),
            ("MOVEMENT-DEMO-TRAJ", "Movement", "OrthoIntelligence Demo Lab", "Research Prototype Only", 3, 3, "Demo only", "Synthetic side-view flexion demonstration sessions; not validated against motion capture."),
            ("RECOVERY-SYNTH-DEMO", "Recovery", "OrthoIntelligence Synthetic Sandbox", "Synthetic Demo Only", 3, 15, "Demo only", "Synthetic mobility trajectories for UI workflow demonstration only."),
        ]
        for name, mod, org, lic, sc, rc, split, lim in datasets_spec:
            ds = Dataset(
                name=name,
                module=mod,
                source_organisation=org,
                licence=lic,
                subject_count=sc,
                record_count=rc,
                split_strategy=split,
                limitations=lim,
            )
            db.add(ds)
            db.flush()
            db.add(DatasetVersion(dataset_id=ds.id, version="1.0.0-demo", checksum="sha256:demo-placeholder"))
        db.commit()

    # Illustrative Implant Catalogues (unverified placeholders until manufacturer document & verified flag are provided)
    if db.query(ImplantManufacturer).count() == 0:
        zb = ImplantManufacturer(name="Zimmer Biomet (Illustrative)", country="Placeholder")
        st = ImplantManufacturer(name="Stryker (Illustrative)", country="Placeholder")
        dp = ImplantManufacturer(name="DePuy Synthes (Illustrative)", country="Placeholder")
        sn = ImplantManufacturer(name="Smith & Nephew (Illustrative)", country="Placeholder")
        db.add_all([zb, st, dp, sn])
        db.flush()

        cat_zb = ImplantCatalogue(
            manufacturer_id=zb.id,
            product_family="Persona CR (Illustrative)",
            catalogue_version="DEMO-v1",
            source_document="",
            is_verified=False,
            verification_status="Illustrative",
        )
        cat_zb_ps = ImplantCatalogue(
            manufacturer_id=zb.id,
            product_family="Persona PS (Illustrative)",
            catalogue_version="DEMO-v1",
            source_document="",
            is_verified=False,
            verification_status="Illustrative",
        )
        cat_st = ImplantCatalogue(
            manufacturer_id=st.id,
            product_family="Triathlon CR (Illustrative)",
            catalogue_version="DEMO-v1",
            source_document="",
            is_verified=False,
            verification_status="Illustrative",
        )
        cat_dp = ImplantCatalogue(
            manufacturer_id=dp.id,
            product_family="Attune CR (Illustrative)",
            catalogue_version="DEMO-v1",
            source_document="",
            is_verified=False,
            verification_status="Illustrative",
        )
        cat_sn = ImplantCatalogue(
            manufacturer_id=sn.id,
            product_family="Legion CR (Illustrative)",
            catalogue_version="DEMO-v1",
            source_document="",
            is_verified=False,
            verification_status="Illustrative",
        )
        cat_tib = ImplantCatalogue(
            manufacturer_id=zb.id,
            product_family="Persona Tibial (Illustrative)",
            catalogue_version="DEMO-v1",
            source_document="",
            is_verified=False,
            verification_status="Illustrative",
        )
        db.add_all([cat_zb, cat_zb_ps, cat_st, cat_dp, cat_sn, cat_tib])
        db.flush()

        components = [
            ImplantComponent(catalogue_id=cat_zb.id, component_type="Femoral CR", side="Left/Right", size_label="Size 3", femoral_ap_depth_mm=65.0, femoral_ml_width_mm=72.0, tibial_ml_width_mm=70.0),
            ImplantComponent(catalogue_id=cat_zb.id, component_type="Femoral CR", side="Left/Right", size_label="Size 4", femoral_ap_depth_mm=68.0, femoral_ml_width_mm=75.0, tibial_ml_width_mm=73.0),
            ImplantComponent(catalogue_id=cat_zb.id, component_type="Femoral CR", side="Left/Right", size_label="Size 5", femoral_ap_depth_mm=70.0, femoral_ml_width_mm=77.0, tibial_ml_width_mm=76.0),
            ImplantComponent(catalogue_id=cat_zb.id, component_type="Femoral CR", side="Left/Right", size_label="Size 6", femoral_ap_depth_mm=73.0, femoral_ml_width_mm=80.0, tibial_ml_width_mm=79.0),
            ImplantComponent(catalogue_id=cat_zb_ps.id, component_type="Femoral PS", side="Left/Right", size_label="Size 4", femoral_ap_depth_mm=68.5, femoral_ml_width_mm=75.0, tibial_ml_width_mm=73.0),
            ImplantComponent(catalogue_id=cat_zb_ps.id, component_type="Femoral PS", side="Left/Right", size_label="Size 5", femoral_ap_depth_mm=70.5, femoral_ml_width_mm=77.5, tibial_ml_width_mm=76.0),
            ImplantComponent(catalogue_id=cat_st.id, component_type="Femoral CR", side="Left/Right", size_label="Size 3", femoral_ap_depth_mm=64.0, femoral_ml_width_mm=70.5, tibial_ml_width_mm=69.0),
            ImplantComponent(catalogue_id=cat_st.id, component_type="Femoral CR", side="Left/Right", size_label="Size 4", femoral_ap_depth_mm=67.5, femoral_ml_width_mm=74.0, tibial_ml_width_mm=72.5),
            ImplantComponent(catalogue_id=cat_st.id, component_type="Femoral CR", side="Left/Right", size_label="Size 5", femoral_ap_depth_mm=70.5, femoral_ml_width_mm=77.5, tibial_ml_width_mm=76.5),
            ImplantComponent(catalogue_id=cat_dp.id, component_type="Femoral CR", side="Left/Right", size_label="Size 4", femoral_ap_depth_mm=66.5, femoral_ml_width_mm=73.0, tibial_ml_width_mm=72.0),
            ImplantComponent(catalogue_id=cat_dp.id, component_type="Femoral CR", side="Left/Right", size_label="Size 5", femoral_ap_depth_mm=69.0, femoral_ml_width_mm=76.0, tibial_ml_width_mm=75.0),
            ImplantComponent(catalogue_id=cat_dp.id, component_type="Femoral CR", side="Left/Right", size_label="Size 6", femoral_ap_depth_mm=72.0, femoral_ml_width_mm=79.0, tibial_ml_width_mm=78.0),
            ImplantComponent(catalogue_id=cat_sn.id, component_type="Femoral CR", side="Left/Right", size_label="Size 4", femoral_ap_depth_mm=67.0, femoral_ml_width_mm=73.5, tibial_ml_width_mm=72.0),
            ImplantComponent(catalogue_id=cat_sn.id, component_type="Femoral CR", side="Left/Right", size_label="Size 5", femoral_ap_depth_mm=69.5, femoral_ml_width_mm=76.5, tibial_ml_width_mm=75.0),
            ImplantComponent(catalogue_id=cat_tib.id, component_type="Tibial Baseplate", side="Left/Right", size_label="Size C", femoral_ap_depth_mm=0.0, femoral_ml_width_mm=0.0, tibial_ml_width_mm=71.0),
            ImplantComponent(catalogue_id=cat_tib.id, component_type="Tibial Baseplate", side="Left/Right", size_label="Size D", femoral_ap_depth_mm=0.0, femoral_ml_width_mm=0.0, tibial_ml_width_mm=73.5),
            ImplantComponent(catalogue_id=cat_tib.id, component_type="Tibial Baseplate", side="Left/Right", size_label="Size E", femoral_ap_depth_mm=0.0, femoral_ml_width_mm=0.0, tibial_ml_width_mm=76.5),
        ]
        db.add_all(components)
        db.commit()

    # Seed Subjects, Studies, Reconstructions, Movements, Recovery
    if db.query(ResearchSubject).count() == 0:
        subjects_spec = [
            {
                "code": "Subject #0142",
                "side": "Left Knee",
                "age_band": "55-64",
                "status": "Ready for review",
                "is_locked": False,
                "recon_status": "Complete",
                "recon_progress": 100,
                "override_ssm": {
                    "femoral_ml_width_mm": 74.8,
                    "femoral_ap_depth_mm": 68.2,
                    "tibial_ml_width_mm": 73.5,
                    "knee_alignment_deg": 176.4,
                },
                "seed": 142,
            },
            {
                "code": "Subject #0139",
                "side": "Right Knee",
                "age_band": "65-74",
                "status": "Processing",
                "is_locked": False,
                "recon_status": "In Progress",
                "recon_progress": 68,
                "override_ssm": {
                    "femoral_ml_width_mm": 76.2,
                    "femoral_ap_depth_mm": 69.5,
                    "tibial_ml_width_mm": 75.0,
                    "knee_alignment_deg": 174.8,
                },
                "seed": 139,
            },
            {
                "code": "Subject #0136",
                "side": "Left Knee",
                "age_band": "45-54",
                "status": "Reviewed",
                "is_locked": True,
                "recon_status": "Complete",
                "recon_progress": 100,
                "override_ssm": {
                    "femoral_ml_width_mm": 71.8,
                    "femoral_ap_depth_mm": 65.4,
                    "tibial_ml_width_mm": 70.6,
                    "knee_alignment_deg": 177.2,
                },
                "seed": 136,
            },
        ]

        all_components = [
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
                "is_verified": bool(c.catalogue.is_verified),
                "verification_status": c.catalogue.verification_status,
            }
            for c in db.query(ImplantComponent).all()
        ]

        for idx, spec in enumerate(subjects_spec):
            subj = ResearchSubject(
                subject_code=spec["code"],
                knee_side=spec["side"],
                age_band=spec["age_band"],
                xray_quality_label="Clear",
                status=spec["status"],
                is_locked=spec["is_locked"],
                reviewed_by_name="Dr. Elena Vance" if spec["is_locked"] else None,
                reviewed_by_role="doctor" if spec["is_locked"] else None,
                is_synthetic=True,
            )
            db.add(subj)
            db.flush()

            slug = spec["code"].lower().replace(" ", "_").replace("#", "")
            ap_path = settings.data_root / "synthetic" / f"{slug}_ap.png"
            lat_path = settings.data_root / "synthetic" / f"{slug}_lat.png"
            generate_synthetic_knee_xray(ap_path, "AP", seed=spec["seed"], side=spec["side"])
            generate_synthetic_knee_xray(lat_path, "LATERAL", seed=spec["seed"] + 1, side=spec["side"])

            study = ImagingStudy(
                subject_id=subj.id,
                study_uid=f"STUDY-{slug.upper()}-001",
                quality_status="Quality Passed",
                quality_score=0.96,
                quality_warnings=[],
                calibration_mm_per_px=0.22,
                calibration_source="Illustrative default (0.22 mm/px — no physical calibration marker)",
                notes="CC0 Public Domain / synthetic AP & Lateral knee radiographs for research workspace demonstration.",
            )
            db.add(study)
            db.flush()

            db.add_all([
                ImagingFile(
                    study_id=study.id,
                    view_type="AP",
                    file_path=str(ap_path),
                    original_filename=ap_path.name,
                    mime_type="image/png",
                    width_px=600,
                    height_px=800,
                    file_size_bytes=ap_path.stat().st_size,
                    qc_metrics={"contrast_span": 182.0, "orientation": "Portrait"},
                ),
                ImagingFile(
                    study_id=study.id,
                    view_type="LATERAL",
                    file_path=str(lat_path),
                    original_filename=lat_path.name,
                    mime_type="image/png",
                    width_px=600,
                    height_px=800,
                    file_size_bytes=lat_path.stat().st_size,
                    qc_metrics={"contrast_span": 176.0, "orientation": "Portrait"},
                ),
            ])

            mesh_dir = settings.storage_root / "meshes" / f"study_{study.id}"
            recon_out = run_reconstruction_pipeline(
                ap_path,
                lat_path,
                mesh_dir,
                side=spec["side"],
                override_params=spec["override_ssm"],
            )

            recon = Reconstruction(
                study_id=study.id,
                status=spec["recon_status"],
                progress=spec["recon_progress"],
                model_id=recon_out["model_id"],
                model_version=recon_out["model_version"],
                uncertainty_score=recon_out["uncertainty_score"],
                reprojection_error_mm=1.35,
                keypoints_2d=recon_out.get("keypoints_2d", {}),
                segmentation_boxes=recon_out.get("segmentation_summary", {}),
                quality_warnings=recon_out["warnings"],
                reviewer_status=spec["status"],
                is_locked=spec["is_locked"],
                ssm_parameters=recon_out["ssm_parameters"],
            )
            db.add(recon)
            db.flush()

            for bone_key in ("femur", "tibia", "fibula", "patella"):
                if bone_key in recon_out["meshes"]:
                    m_info = recon_out["meshes"][bone_key]
                    db.add(
                        MeshAsset(
                            reconstruction_id=recon.id,
                            bone_name=bone_key,
                            file_format="json",
                            file_path=m_info["json_path"],
                            vertex_count=m_info["vertex_count"],
                            face_count=m_info["face_count"],
                            bounding_box=m_info["bounding_box"],
                        )
                    )

            for lm in recon_out["landmarks_3d"]:
                db.add(
                    AnatomicalLandmark(
                        reconstruction_id=recon.id,
                        name=lm["name"],
                        code=lm["code"],
                        x=lm["x"],
                        y=lm["y"],
                        z=lm["z"],
                        ai_x=lm["x"],
                        ai_y=lm["y"],
                        ai_z=lm["z"],
                        coordinate_system=lm["coordinate_system"],
                        confidence=lm["confidence"],
                        source=lm["source"],
                        model_version=lm["model_version"],
                        reviewer_status="Reviewed" if spec["status"] == "Reviewed" else "Pending",
                    )
                )

            meas_map = {}
            for m in recon_out["measurements"]:
                db.add(
                    Measurement(
                        reconstruction_id=recon.id,
                        name=m["name"],
                        code=m["code"],
                        value=m["value"],
                        unit=m["unit"],
                        calculation_method=m["calculation_method"],
                        uncertainty=m["uncertainty"],
                        source=m["source"],
                        reviewer_status="Reviewed" if spec["status"] == "Reviewed" else "Pending",
                    )
                )
                meas_map[m["code"]] = m["value"]

            # Precompute implant comparisons
            ranked = rank_implant_candidates(
                {
                    "femur_depth": meas_map.get("FEMUR_DEPTH"),
                    "femur_width": meas_map.get("FEMUR_WIDTH"),
                    "tibia_width": meas_map.get("TIBIA_WIDTH"),
                },
                all_components,
            )
            for r in ranked[:6]:
                is_demo_rev = spec["status"] == "Reviewed" and r == ranked[0]
                db.add(
                    ImplantComparison(
                        subject_id=subj.id,
                        reconstruction_id=recon.id,
                        component_id=r["component_id"],
                        mismatch_score=r["mismatch_score"],
                        fit_percentage=0.0,
                        fit_label=r["fit_label"],
                        dimension_diffs=r["dimension_diffs"],
                        missing_fields=r["missing_fields"],
                        model_version=r["model_version"],
                        reviewer_status="Reviewed" if is_demo_rev else "Pending",
                        reviewer_notes="",
                        reviewer_name="Dr. Elena Vance" if is_demo_rev else None,
                        reviewer_role="doctor" if is_demo_rev else None,
                    )
                )

            # Seed Movement Session
            ms = MovementSession(
                subject_id=subj.id,
                session_label="Seated flexion set",
                source_type="Movement Check Camera (Demo)",
                max_knee_bend_deg=118.0 if idx == 0 else (109.0 if idx == 1 else 121.0),
                min_extension_deg=4.0,
                target_bend_deg=120.0,
                completed_reps=12 if idx == 0 else 10,
                target_reps=15,
                tracking_quality_pct=94.0,
                warnings=[],
                reviewer_status="Reviewed" if idx == 2 else "Pending",
            )
            db.add(ms)
            db.flush()

            reps_seed = [
                (12, 118.4, "Steady", 42.0),
                (11, 116.8, "Steady", 38.5),
                (10, 114.2, "Slight Hesitation", 34.0),
                (9, 115.0, "Steady", 30.2),
            ]
            for rep_num, peak, smooth, ts in reps_seed:
                db.add(
                    MovementMeasurement(
                        session_id=ms.id,
                        rep_number=rep_num,
                        peak_bend_deg=peak if idx == 0 else round(peak - idx * 3.5, 1),
                        smoothness_label=smooth,
                        visibility_score=0.95,
                        frame_timestamp_sec=ts,
                    )
                )

            # Seed Recovery Observations
            obs_spec = [
                (1, "Week 1 Check-in", 74.0, "Clinical Goniometer", "Baseline Logged"),
                (2, "Week 2 Check-in", 86.0, "Clinical Goniometer", "On Track"),
                (4, "Week 4 Check-in", 101.0, "Clinical Goniometer", "Baseline Logged"),
                (6, "Week 6 Check-in", 112.0, "Movement Check Camera", "On Track"),
                (8, "Week 8 Check-in", 118.0 if idx == 0 else (108.0 if idx == 1 else 121.0), "Movement Check Camera", "Above Cohort Median"),
            ]
            obs_dicts = []
            for wk, label, bend, src, status in obs_spec:
                med, low, high = COHORT_CURVE.get(wk, (100.0, 90.0, 110.0))
                db.add(
                    RecoveryObservation(
                        subject_id=subj.id,
                        follow_up_week=wk,
                        milestone_label=label,
                        max_bend_deg=bend,
                        cohort_median_deg=med,
                        cohort_low_deg=low,
                        cohort_high_deg=high,
                        prom_score=58.0 + wk * 3.2,
                        source=src,
                        trend_status=status,
                    )
                )
                obs_dicts.append({"follow_up_week": wk, "max_bend_deg": bend})

            pred = predict_recovery_trajectory(obs_dicts, target_week=12)
            db.add(
                ResearchPrediction(
                    subject_id=subj.id,
                    target_week=12,
                    predicted_rom_deg=126.0 if idx == 0 else pred["predicted_rom_deg"],
                    confidence_low_deg=pred["confidence_low_deg"],
                    confidence_high_deg=pred["confidence_high_deg"],
                    calibration_brier_or_r2=pred["r2_score"],
                    feature_snapshot={"observations_count": len(obs_dicts), "latest_week": 8},
                )
            )

        db.commit()

    # Seed Surgeon Preferences, initial Surgical Plan & Longitudinal Follow-up Visits
    if db.query(SurgeonPreference).count() == 0:
        db.add_all(
            [
                SurgeonPreference(
                    surgeon_name="Dr. Elena Vance",
                    profile_name="Neutral Mechanical Default",
                    alignment_philosophy="Mechanical",
                    default_femoral_cut_mm=9.0,
                    default_tibial_cut_mm=8.0,
                    default_tibial_slope_deg=3.0,
                    default_femoral_rotation_deg=3.0,
                    target_gap_mm=19.0,
                    notes="Illustrative neutral 180 deg HKA research template.",
                ),
                SurgeonPreference(
                    surgeon_name="Dr. Elena Vance",
                    profile_name="Constitutional Kinematic Profile",
                    alignment_philosophy="Kinematic",
                    default_femoral_cut_mm=9.0,
                    default_tibial_cut_mm=8.0,
                    default_tibial_slope_deg=5.0,
                    default_femoral_rotation_deg=0.0,
                    target_gap_mm=19.0,
                    notes="Follows constitutional pre-arthritic joint-line obliquity within +/-3.5 deg guard.",
                ),
            ]
        )
        db.commit()

    first_subject = db.query(ResearchSubject).order_by(ResearchSubject.id.asc()).first()
    if first_subject and db.query(FollowupVisit).count() == 0:
        db.add_all(
            [
                FollowupVisit(
                    subject_id=first_subject.id,
                    visit_label="Post-op Baseline (Wk 1)",
                    postop_week=1,
                    alpha_deg=95.2,
                    beta_deg=90.1,
                    gamma_deg=3.2,
                    delta_deg=87.0,
                    migration_mm=0.0,
                    poly_jsw_mm=5.4,
                    rom_deg=88.0,
                    koos_score=48.0,
                    oks_score=22.0,
                    clinician_notes="Synthetic baseline postoperative demo trajectory.",
                ),
                FollowupVisit(
                    subject_id=first_subject.id,
                    visit_label="Week 6 Check-in",
                    postop_week=6,
                    alpha_deg=95.0,
                    beta_deg=90.0,
                    gamma_deg=3.4,
                    delta_deg=86.8,
                    migration_mm=0.18,
                    poly_jsw_mm=5.35,
                    rom_deg=110.0,
                    koos_score=67.0,
                    oks_score=33.0,
                    clinician_notes="Steady flexion progression on synthetic demo cohort.",
                ),
                FollowupVisit(
                    subject_id=first_subject.id,
                    visit_label="Month 3 Follow-up",
                    postop_week=12,
                    alpha_deg=95.1,
                    beta_deg=89.9,
                    gamma_deg=3.3,
                    delta_deg=86.9,
                    migration_mm=0.24,
                    poly_jsw_mm=5.3,
                    rom_deg=124.0,
                    koos_score=79.5,
                    oks_score=40.0,
                    clinician_notes="Synthetic longitudinal follow-up check-in.",
                ),
            ]
        )
        db.commit()

    # No fabricated validation accuracy figures are seeded; run live checks via Validation Lab
    if db.query(ValidationRun).count() == 0:
        db.add(
            ValidationRun(
                run_uid="VAL-PLACEHOLDER-001",
                module="All",
                model_id="OI-RECON-001",
                dataset_version="NONE-CLINICAL",
                reference_standard="Pending ethics-approved clinical ground truth",
                metrics={"status": "Not yet validated on real patient data"},
                passed=False,
                failure_analysis="Click 'Run Synthetic Self-Checks' to execute automated code benchmarks; real clinical validation requires institutional ground truth.",
            )
        )
        db.add(
            AuditLog(
                user_email="system",
                action="INITIAL_SYNTHETIC_SEED",
                resource_type="platform",
                resource_id="v1",
                details={"note": "Seeded de-identified synthetic demo cohort, illustrative catalogues, and model inventory."},
            )
        )
        db.commit()


def reset_and_seed(db: Session, demo_passwords: dict[str, str] | None = None) -> None:
    """Clear all tables and re-seed cleanly to a deterministic demo state."""
    for model in (
        RegistrationSimulation,
        FollowupVisit,
        SurgicalPlan,
        SurgeonPreference,
        OsteoarthritisAssessment,
        AuditLog,
        ReportExport,
        DoctorReview,
        ValidationRun,
        ModelEvaluation,
        ModelRegistry,
        DatasetVersion,
        Dataset,
        ResearchPrediction,
        RecoveryObservation,
        MovementMeasurement,
        MovementSession,
        ImplantComparison,
        ImplantComponent,
        ImplantCatalogue,
        ImplantManufacturer,
        Measurement,
        AnatomicalLandmark,
        MeshAsset,
        Reconstruction,
        ProcessingJob,
        ImageAnnotation,
        ImagingFile,
        ImagingStudy,
        ResearchSubject,
        UserRole,
        User,
        Role,
    ):
        db.query(model).delete()
    db.commit()
    seed_database(db, demo_passwords=demo_passwords)
