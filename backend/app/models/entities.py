from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import relationship

from app.database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(255), unique=True, nullable=False, index=True)
    full_name = Column(String(255), nullable=False)
    title = Column(String(255), default="Orthopaedic Researcher")
    initials = Column(String(8), default="OR")
    hashed_password = Column(String(255), nullable=False)
    is_active = Column(Boolean, default=True)
    failed_login_attempts = Column(Integer, default=0)
    locked_until = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    roles = relationship("UserRole", back_populates="user", cascade="all, delete-orphan")


class Role(Base):
    __tablename__ = "roles"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(64), unique=True, nullable=False)  # admin, doctor, researcher
    description = Column(String(255), default="")


class UserRole(Base):
    __tablename__ = "user_roles"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    role_id = Column(Integer, ForeignKey("roles.id", ondelete="CASCADE"), nullable=False)

    user = relationship("User", back_populates="roles")
    role = relationship("Role")


class ResearchSubject(Base):
    __tablename__ = "research_subjects"

    id = Column(Integer, primary_key=True, index=True)
    subject_code = Column(String(64), unique=True, nullable=False, index=True)  # e.g. Subject #0142
    knee_side = Column(String(32), nullable=False, default="Left Knee")
    age_band = Column(String(32), default="55-64")
    procedure_category = Column(String(128), default="Primary TKA Research Cohort")
    cohort_group = Column(String(128), default="Knee Reconstruction Cohort A")
    xray_quality_label = Column(String(64), default="Clear")
    status = Column(String(64), default="Ready for review")  # Uploaded, Processing, Ready for review, Reviewed, Flagged
    is_locked = Column(Boolean, default=False)
    reviewed_by_name = Column(String(255), nullable=True)
    reviewed_by_role = Column(String(64), nullable=True)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    is_synthetic = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    imaging_studies = relationship("ImagingStudy", back_populates="subject", cascade="all, delete-orphan")
    movement_sessions = relationship("MovementSession", back_populates="subject", cascade="all, delete-orphan")
    recovery_observations = relationship("RecoveryObservation", back_populates="subject", cascade="all, delete-orphan")


class ImagingStudy(Base):
    __tablename__ = "imaging_studies"

    id = Column(Integer, primary_key=True, index=True)
    subject_id = Column(Integer, ForeignKey("research_subjects.id", ondelete="CASCADE"), nullable=False)
    study_uid = Column(String(128), unique=True, nullable=False)
    modality = Column(String(32), default="DX/CR")
    quality_status = Column(String(64), default="Quality Passed")
    quality_score = Column(Float, default=0.95)
    quality_warnings = Column(JSON, default=list)
    calibration_mm_per_px = Column(Float, default=0.22)
    calibration_source = Column(String(64), default="Manual default (unverified magnification)")
    notes = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)

    subject = relationship("ResearchSubject", back_populates="imaging_studies")
    files = relationship("ImagingFile", back_populates="study", cascade="all, delete-orphan")
    annotations = relationship("ImageAnnotation", back_populates="study", cascade="all, delete-orphan")
    reconstructions = relationship("Reconstruction", back_populates="study", cascade="all, delete-orphan")


class ImagingFile(Base):
    __tablename__ = "imaging_files"

    id = Column(Integer, primary_key=True, index=True)
    study_id = Column(Integer, ForeignKey("imaging_studies.id", ondelete="CASCADE"), nullable=False)
    view_type = Column(String(32), nullable=False)  # AP, LATERAL
    file_path = Column(String(512), nullable=False)
    original_filename = Column(String(255), nullable=False)
    mime_type = Column(String(128), default="image/png")
    width_px = Column(Integer, default=512)
    height_px = Column(Integer, default=512)
    file_size_bytes = Column(Integer, default=0)
    qc_metrics = Column(JSON, default=dict)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    study = relationship("ImagingStudy", back_populates="files")


class ImageAnnotation(Base):
    __tablename__ = "image_annotations"

    id = Column(Integer, primary_key=True, index=True)
    study_id = Column(Integer, ForeignKey("imaging_studies.id", ondelete="CASCADE"), nullable=False)
    annotation_type = Column(String(64), default="segmentation")
    source = Column(String(64), default="AI")  # AI, Reviewer
    model_version = Column(String(64), default="OI-SEG-001@1.0.0")
    payload = Column(JSON, default=dict)
    version = Column(Integer, default=1)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    study = relationship("ImagingStudy", back_populates="annotations")


class ProcessingJob(Base):
    __tablename__ = "processing_jobs"

    id = Column(Integer, primary_key=True, index=True)
    job_uid = Column(String(64), unique=True, nullable=False, index=True)
    job_type = Column(String(64), nullable=False)  # reconstruction, movement_analysis, validation
    subject_id = Column(Integer, ForeignKey("research_subjects.id", ondelete="SET NULL"), nullable=True)
    status = Column(String(32), default="queued")  # queued, running, completed, failed
    progress = Column(Integer, default=0)
    stage = Column(String(128), default="Initialized")
    result_ref = Column(JSON, default=dict)
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class Reconstruction(Base):
    __tablename__ = "reconstructions"

    id = Column(Integer, primary_key=True, index=True)
    study_id = Column(Integer, ForeignKey("imaging_studies.id", ondelete="CASCADE"), nullable=False)
    status = Column(String(64), default="Complete")  # In Progress, Complete, Failed
    progress = Column(Integer, default=100)
    model_id = Column(String(64), default="OI-RECON-001")
    model_version = Column(String(64), default="1.0.0-ssm-reg")
    uncertainty_score = Column(Float, default=0.08)
    uncertainty_detail = Column(JSON, default=dict)
    reprojection_error_mm = Column(Float, default=1.4)
    result_version = Column(Integer, default=1)
    keypoints_2d = Column(JSON, default=dict)
    segmentation_boxes = Column(JSON, default=dict)
    quality_warnings = Column(JSON, default=list)
    reviewer_status = Column(String(64), default="Ready for review")  # Ready for review, Reviewed, Flagged
    is_locked = Column(Boolean, default=False)
    ssm_parameters = Column(JSON, default=dict)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    study = relationship("ImagingStudy", back_populates="reconstructions")
    mesh_assets = relationship("MeshAsset", back_populates="reconstruction", cascade="all, delete-orphan")
    landmarks = relationship("AnatomicalLandmark", back_populates="reconstruction", cascade="all, delete-orphan")
    measurements = relationship("Measurement", back_populates="reconstruction", cascade="all, delete-orphan")


class MeshAsset(Base):
    __tablename__ = "mesh_assets"

    id = Column(Integer, primary_key=True, index=True)
    reconstruction_id = Column(Integer, ForeignKey("reconstructions.id", ondelete="CASCADE"), nullable=False)
    bone_name = Column(String(64), nullable=False)  # femur, tibia, fibula_reference
    file_format = Column(String(16), default="json")  # json, obj, stl
    file_path = Column(String(512), nullable=False)
    vertex_count = Column(Integer, default=0)
    face_count = Column(Integer, default=0)
    bounding_box = Column(JSON, default=dict)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    reconstruction = relationship("Reconstruction", back_populates="mesh_assets")


class AnatomicalLandmark(Base):
    __tablename__ = "anatomical_landmarks"

    id = Column(Integer, primary_key=True, index=True)
    reconstruction_id = Column(Integer, ForeignKey("reconstructions.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(128), nullable=False)
    code = Column(String(64), nullable=False)
    x = Column(Float, nullable=False)
    y = Column(Float, nullable=False)
    z = Column(Float, nullable=False)
    ai_x = Column(Float, nullable=True)
    ai_y = Column(Float, nullable=True)
    ai_z = Column(Float, nullable=True)
    coordinate_system = Column(String(64), default="Knee-RAS-mm")
    confidence = Column(Float, default=0.92)
    source = Column(String(32), default="AI")  # AI, Reviewer
    model_version = Column(String(64), default="OI-ANAT-001@1.0.0")
    reviewer_status = Column(String(32), default="Pending")
    version = Column(Integer, default=1)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    reconstruction = relationship("Reconstruction", back_populates="landmarks")


class Measurement(Base):
    __tablename__ = "measurements"

    id = Column(Integer, primary_key=True, index=True)
    reconstruction_id = Column(Integer, ForeignKey("reconstructions.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(128), nullable=False)
    code = Column(String(64), nullable=False)
    value = Column(Float, nullable=False)
    unit = Column(String(32), nullable=False)
    calculation_method = Column(String(128), default="OI-GEO-001@1.0.0")
    uncertainty = Column(Float, default=0.8)
    source = Column(String(64), default="3D Estimated Mesh")
    reviewer_status = Column(String(32), default="Pending")
    created_at = Column(DateTime(timezone=True), default=utcnow)

    reconstruction = relationship("Reconstruction", back_populates="measurements")


class ImplantManufacturer(Base):
    __tablename__ = "implant_manufacturers"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(128), unique=True, nullable=False)
    country = Column(String(64), default="Global")
    created_at = Column(DateTime(timezone=True), default=utcnow)

    catalogues = relationship("ImplantCatalogue", back_populates="manufacturer", cascade="all, delete-orphan")


class ImplantCatalogue(Base):
    __tablename__ = "implant_catalogues"

    id = Column(Integer, primary_key=True, index=True)
    manufacturer_id = Column(Integer, ForeignKey("implant_manufacturers.id", ondelete="CASCADE"), nullable=False)
    product_family = Column(String(128), nullable=False)
    catalogue_version = Column(String(64), nullable=False)
    source_document = Column(String(255), nullable=False, default="")
    is_verified = Column(Boolean, default=False)
    verification_status = Column(String(32), default="Illustrative")  # Verified, Illustrative, Deprecated
    created_at = Column(DateTime(timezone=True), default=utcnow)

    manufacturer = relationship("ImplantManufacturer", back_populates="catalogues")
    components = relationship("ImplantComponent", back_populates="catalogue", cascade="all, delete-orphan")


class ImplantComponent(Base):
    __tablename__ = "implant_components"

    id = Column(Integer, primary_key=True, index=True)
    catalogue_id = Column(Integer, ForeignKey("implant_catalogues.id", ondelete="CASCADE"), nullable=False)
    component_type = Column(String(64), nullable=False)  # Femoral CR, Femoral PS, Tibial Baseplate
    side = Column(String(32), default="Left/Right")
    size_label = Column(String(64), nullable=False)
    femoral_ap_depth_mm = Column(Float, nullable=False)
    femoral_ml_width_mm = Column(Float, nullable=False)
    tibial_ml_width_mm = Column(Float, nullable=False)
    dimension_units = Column(String(16), default="mm")
    extra_dimensions = Column(JSON, default=dict)

    catalogue = relationship("ImplantCatalogue", back_populates="components")


class ImplantComparison(Base):
    __tablename__ = "implant_comparisons"

    id = Column(Integer, primary_key=True, index=True)
    subject_id = Column(Integer, ForeignKey("research_subjects.id", ondelete="CASCADE"), nullable=False)
    reconstruction_id = Column(Integer, ForeignKey("reconstructions.id", ondelete="SET NULL"), nullable=True)
    component_id = Column(Integer, ForeignKey("implant_components.id", ondelete="CASCADE"), nullable=False)
    mismatch_score = Column(Float, nullable=False)
    fit_percentage = Column(Float, nullable=False)
    fit_label = Column(String(64), nullable=False)
    dimension_diffs = Column(JSON, default=dict)
    missing_fields = Column(JSON, default=list)
    model_version = Column(String(64), default="OI-IMPLANT-001@1.1.0")
    reviewer_status = Column(String(32), default="Pending")  # Pending, Reviewed, Flagged
    reviewer_notes = Column(Text, default="")
    reviewer_name = Column(String(255), nullable=True)
    reviewer_role = Column(String(64), nullable=True)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class MovementSession(Base):
    __tablename__ = "movement_sessions"

    id = Column(Integer, primary_key=True, index=True)
    subject_id = Column(Integer, ForeignKey("research_subjects.id", ondelete="CASCADE"), nullable=False)
    session_label = Column(String(128), default="Seated Flexion Set")
    source_type = Column(String(64), default="Webcam Pose Analysis")
    max_knee_bend_deg = Column(Float, default=0.0)
    min_extension_deg = Column(Float, default=4.0)
    target_bend_deg = Column(Float, default=120.0)
    completed_reps = Column(Integer, default=0)
    target_reps = Column(Integer, default=15)
    tracking_quality_pct = Column(Float, default=94.0)
    warnings = Column(JSON, default=list)
    model_version = Column(String(64), default="OI-POSE-001@1.0.0+OI-ANGLE-001@1.0.0")
    reviewer_status = Column(String(32), default="Pending")
    created_at = Column(DateTime(timezone=True), default=utcnow)

    subject = relationship("ResearchSubject", back_populates="movement_sessions")
    measurements = relationship("MovementMeasurement", back_populates="session", cascade="all, delete-orphan")


class MovementMeasurement(Base):
    __tablename__ = "movement_measurements"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(Integer, ForeignKey("movement_sessions.id", ondelete="CASCADE"), nullable=False)
    rep_number = Column(Integer, nullable=False)
    peak_bend_deg = Column(Float, nullable=False)
    smoothness_label = Column(String(64), default="Steady")  # Steady, Slight Hesitation, Guarded
    visibility_score = Column(Float, default=0.95)
    frame_timestamp_sec = Column(Float, default=0.0)
    landmarks_sample = Column(JSON, default=dict)

    session = relationship("MovementSession", back_populates="measurements")


class RecoveryObservation(Base):
    __tablename__ = "recovery_observations"

    id = Column(Integer, primary_key=True, index=True)
    subject_id = Column(Integer, ForeignKey("research_subjects.id", ondelete="CASCADE"), nullable=False)
    follow_up_week = Column(Integer, nullable=False)
    milestone_label = Column(String(128), nullable=False)
    max_bend_deg = Column(Float, nullable=False)
    cohort_median_deg = Column(Float, default=100.0)
    cohort_low_deg = Column(Float, default=88.0)
    cohort_high_deg = Column(Float, default=114.0)
    prom_score = Column(Float, default=72.0)
    source = Column(String(128), default="Movement Check Camera")
    trend_status = Column(String(64), default="On Track")
    missing_data_flag = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    subject = relationship("ResearchSubject", back_populates="recovery_observations")


class ResearchPrediction(Base):
    __tablename__ = "research_predictions"

    id = Column(Integer, primary_key=True, index=True)
    subject_id = Column(Integer, ForeignKey("research_subjects.id", ondelete="CASCADE"), nullable=False)
    target_week = Column(Integer, default=12)
    predicted_rom_deg = Column(Float, nullable=False)
    confidence_low_deg = Column(Float, nullable=False)
    confidence_high_deg = Column(Float, nullable=False)
    calibration_brier_or_r2 = Column(Float, default=0.84)
    model_version = Column(String(64), default="OI-REC-001@1.0.0")
    feature_snapshot = Column(JSON, default=dict)
    reviewer_notes = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)


class Dataset(Base):
    __tablename__ = "datasets"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(128), unique=True, nullable=False)
    module = Column(String(64), nullable=False)
    source_organisation = Column(String(255), nullable=False)
    licence = Column(String(128), nullable=False)
    subject_count = Column(Integer, default=0)
    record_count = Column(Integer, default=0)
    split_strategy = Column(String(128), default="Patient-level 70/15/15")
    limitations = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)

    versions = relationship("DatasetVersion", back_populates="dataset", cascade="all, delete-orphan")


class DatasetVersion(Base):
    __tablename__ = "dataset_versions"

    id = Column(Integer, primary_key=True, index=True)
    dataset_id = Column(Integer, ForeignKey("datasets.id", ondelete="CASCADE"), nullable=False)
    version = Column(String(32), nullable=False)
    checksum = Column(String(128), nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    dataset = relationship("Dataset", back_populates="versions")


class ModelRegistry(Base):
    __tablename__ = "model_registry"

    id = Column(Integer, primary_key=True, index=True)
    model_id = Column(String(64), unique=True, nullable=False, index=True)
    name = Column(String(128), nullable=False)
    module = Column(String(64), nullable=False)
    version = Column(String(32), nullable=False)
    architecture = Column(String(255), nullable=False)
    dataset_version = Column(String(64), default="SYNTH-KNEE-v1.0")
    training_code_version = Column(String(64), default="git-main")
    artifact_path = Column(String(255), default="")
    checksum = Column(String(128), default="sha256:deterministic-baseline")
    approval_status = Column(String(32), default="Research Prototype")
    deployment_status = Column(String(32), default="Active")
    priority = Column(String(32), default="High")
    datasheet_summary = Column(JSON, default=dict)
    last_evaluated_at = Column(DateTime(timezone=True), default=utcnow)


class ModelEvaluation(Base):
    __tablename__ = "model_evaluations"

    id = Column(Integer, primary_key=True, index=True)
    model_registry_id = Column(Integer, ForeignKey("model_registry.id", ondelete="CASCADE"), nullable=False)
    dataset_name = Column(String(128), nullable=False)
    metrics = Column(JSON, default=dict)
    confidence_intervals = Column(JSON, default=dict)
    notes = Column(Text, default="")
    evaluated_at = Column(DateTime(timezone=True), default=utcnow)


class ValidationRun(Base):
    __tablename__ = "validation_runs"

    id = Column(Integer, primary_key=True, index=True)
    run_uid = Column(String(64), unique=True, nullable=False)
    module = Column(String(64), nullable=False)
    model_id = Column(String(64), nullable=False)
    dataset_version = Column(String(64), default="SYNTH-VAL-v1.0")
    reference_standard = Column(String(255), nullable=False)
    metrics = Column(JSON, default=dict)
    passed = Column(Boolean, default=True)
    failure_analysis = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)


class DoctorReview(Base):
    __tablename__ = "doctor_reviews"

    id = Column(Integer, primary_key=True, index=True)
    reviewer_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    reviewer_name = Column(String(255), nullable=True)
    reviewer_role = Column(String(64), nullable=True)
    target_type = Column(String(64), nullable=False)  # reconstruction, measurement, implant_comparison, movement_session
    target_id = Column(Integer, nullable=False)
    decision = Column(String(32), nullable=False)  # Reviewed, Flagged, Corrected, Amended
    comments = Column(Text, default="")
    is_amendment = Column(Boolean, default=False)
    what_changed = Column(JSON, default=dict)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    user_email = Column(String(255), default="system")
    action = Column(String(128), nullable=False)
    resource_type = Column(String(64), default="")
    resource_id = Column(String(64), default="")
    details = Column(JSON, default=dict)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class ReportExport(Base):
    __tablename__ = "report_exports"

    id = Column(Integer, primary_key=True, index=True)
    subject_id = Column(Integer, ForeignKey("research_subjects.id", ondelete="CASCADE"), nullable=False)
    generated_by = Column(String(255), default="Dr. Elena Vance")
    report_format = Column(String(16), default="json")
    file_path = Column(String(512), nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)


class Suggestion(Base):
    __tablename__ = "suggestions"

    id = Column(Integer, primary_key=True, index=True)
    case_id = Column(Integer, ForeignKey("reconstructions.id", ondelete="CASCADE"), nullable=False, index=True)
    type = Column(String(64), nullable=False)
    severity = Column(String(32), default="info")  # info | attention | warning
    title = Column(String(255), nullable=False)
    message = Column(Text, nullable=False)
    evidence = Column(JSON, default=list)
    source = Column(JSON, default=dict)
    confidence = Column(JSON, default=dict)
    proposed_change = Column(JSON, nullable=True)
    status = Column(String(32), default="new")  # new | accepted | modified | dismissed | superseded
    priority_score = Column(Integer, default=20)
    superseded_reason = Column(Text, nullable=True)
    decided_by = Column(String(255), nullable=True)
    decided_at = Column(DateTime(timezone=True), nullable=True)
    decision_reason = Column(Text, nullable=True)
    result_version = Column(Integer, default=1)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    decisions = relationship("SuggestionDecision", back_populates="suggestion", cascade="all, delete-orphan")


class SuggestionDecision(Base):
    __tablename__ = "suggestion_decisions"

    id = Column(Integer, primary_key=True, index=True)
    suggestion_id = Column(Integer, ForeignKey("suggestions.id", ondelete="CASCADE"), nullable=False, index=True)
    case_id = Column(Integer, ForeignKey("reconstructions.id", ondelete="CASCADE"), nullable=False, index=True)
    decision = Column(String(32), nullable=False)  # accept | modify | dismiss
    reason = Column(Text, default="")
    decided_by_email = Column(String(255), nullable=False)
    decided_by_role = Column(String(64), nullable=False)
    review_first_used = Column(Boolean, default=False)
    time_to_decision_sec = Column(Float, nullable=True)
    ai_clinician_delta_mm = Column(Float, nullable=True)
    model_version = Column(String(64), default="OI-SUG-001@1.0.0")
    result_version = Column(Integer, default=1)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    suggestion = relationship("Suggestion", back_populates="decisions")


class OsteoarthritisAssessment(Base):
    __tablename__ = "osteoarthritis_assessments"

    id = Column(Integer, primary_key=True, index=True)
    study_id = Column(Integer, ForeignKey("imaging_studies.id", ondelete="CASCADE"), nullable=False, index=True)
    subject_id = Column(Integer, ForeignKey("research_subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    kl_grade_estimate = Column(Integer, default=2)
    medial_jsw_mm = Column(Float, default=3.4)
    lateral_jsw_mm = Column(Float, default=4.6)
    oarsi_subscores = Column(JSON, default=dict)
    alignment_16_params = Column(JSON, default=dict)
    view_classification = Column(JSON, default=dict)
    confidence = Column(Float, default=0.72)
    clinician_confirmed = Column(Boolean, default=False)
    confirmed_by = Column(String(255), nullable=True)
    model_version = Column(String(64), default="OI-OA-001@1.0.0")
    created_at = Column(DateTime(timezone=True), default=utcnow)


class SurgeonPreference(Base):
    __tablename__ = "surgeon_preferences"

    id = Column(Integer, primary_key=True, index=True)
    surgeon_name = Column(String(128), nullable=False)
    profile_name = Column(String(128), nullable=False)
    alignment_philosophy = Column(String(64), default="Mechanical")  # Mechanical | Kinematic | Functional
    default_femoral_cut_mm = Column(Float, default=9.0)
    default_tibial_cut_mm = Column(Float, default=8.0)
    default_tibial_slope_deg = Column(Float, default=3.0)
    default_femoral_rotation_deg = Column(Float, default=3.0)
    target_gap_mm = Column(Float, default=19.0)
    notes = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)


class SurgicalPlan(Base):
    __tablename__ = "surgical_plans"

    id = Column(Integer, primary_key=True, index=True)
    subject_id = Column(Integer, ForeignKey("research_subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    reconstruction_id = Column(Integer, ForeignKey("reconstructions.id", ondelete="SET NULL"), nullable=True)
    plan_label = Column(String(128), default="Plan A")
    alignment_philosophy = Column(String(64), default="Mechanical")
    plan_version = Column(Integer, default=1)
    parameters = Column(JSON, default=dict)
    gap_simulation = Column(JSON, default=dict)
    predicted_postop_hka_deg = Column(Float, default=180.0)
    reviewer_status = Column(String(64), default="Draft")  # Draft | Reviewed | Flagged
    approved_by = Column(String(255), nullable=True)
    reviewer_notes = Column(Text, default="")
    model_version = Column(String(64), default="OI-PLANNER-001@1.0.0")
    created_at = Column(DateTime(timezone=True), default=utcnow)


class FollowupVisit(Base):
    __tablename__ = "followup_visits"

    id = Column(Integer, primary_key=True, index=True)
    subject_id = Column(Integer, ForeignKey("research_subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    visit_label = Column(String(64), nullable=False)
    postop_week = Column(Integer, default=6)
    alpha_deg = Column(Float, default=95.0)
    beta_deg = Column(Float, default=90.0)
    gamma_deg = Column(Float, default=3.0)
    delta_deg = Column(Float, default=87.0)
    migration_mm = Column(Float, default=0.0)
    poly_jsw_mm = Column(Float, default=5.2)
    rom_deg = Column(Float, default=108.0)
    koos_score = Column(Float, nullable=True)
    oks_score = Column(Float, nullable=True)
    clinician_notes = Column(Text, default="")
    recorded_by = Column(String(255), default="Dr. Elena Vance")
    created_at = Column(DateTime(timezone=True), default=utcnow)


class RegistrationSimulation(Base):
    __tablename__ = "registration_simulations"

    id = Column(Integer, primary_key=True, index=True)
    reconstruction_id = Column(Integer, ForeignKey("reconstructions.id", ondelete="CASCADE"), nullable=False, index=True)
    method = Column(String(128), default="Kabsch SVD + ICP")
    noise_mm = Column(Float, default=0.45)
    fre_rmse_mm = Column(Float, default=0.35)
    max_residual_mm = Column(Float, default=0.7)
    transform_matrix = Column(JSON, default=list)
    landmark_residuals = Column(JSON, default=list)
    model_version = Column(String(64), default="OI-REGSIM-001@1.0.0")
    created_at = Column(DateTime(timezone=True), default=utcnow)
