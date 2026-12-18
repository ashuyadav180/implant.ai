"""Pydantic request and response schemas for OrthoIntelligence AI APIs."""
from datetime import datetime
from typing import Any
from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    email: str
    password: str


class RefreshRequest(BaseModel):
    refresh_token: str


class RegisterRequest(BaseModel):
    email: str
    password: str = Field(min_length=8)
    full_name: str
    title: str = "Orthopaedic Researcher"
    role: str = "researcher"


class UserOut(BaseModel):
    id: int
    email: str
    full_name: str
    title: str
    initials: str
    roles: list[str]
    is_active: bool = True


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str = ""
    expires_in: int = 3600
    token_type: str = "bearer"
    user: UserOut


class SubjectCreate(BaseModel):
    subject_code: str
    knee_side: str = "Left Knee"
    age_band: str = "55-64"
    procedure_category: str = "Primary TKA Research Cohort"
    cohort_group: str = "Knee Reconstruction Cohort A"


class SubjectOut(BaseModel):
    id: int
    subject_code: str
    knee_side: str
    age_band: str
    procedure_category: str
    cohort_group: str
    xray_quality_label: str
    status: str
    is_locked: bool = False
    reviewed_by_name: str | None = None
    reviewed_by_role: str | None = None
    reviewed_at: datetime | None = None
    is_synthetic: bool
    latest_study_id: int | None = None
    latest_reconstruction_id: int | None = None
    reconstruction_progress: int = 100
    reconstruction_status: str = "Complete"
    created_at: datetime


class LandmarkUpdate(BaseModel):
    x: float
    y: float
    z: float
    reviewer_status: str = "Corrected"
    amendment_reason: str = ""


class ImplantMatchRequest(BaseModel):
    subject_id: int
    manufacturer: str | None = None
    component_type: str | None = None
    side: str | None = None


class ImplantDecisionRequest(BaseModel):
    subject_id: int
    component_id: int
    decision: str  # Reviewed, Flagged
    reviewer_notes: str = ""
    amendment_reason: str = ""


class MovementAnalyzeRequest(BaseModel):
    subject_id: int
    session_label: str = "Seated flexion set"
    source_type: str = "Webcam Pose Analysis"
    target_reps: int = 15
    target_bend_deg: float = 120.0
    angles_deg: list[float]
    timestamps_sec: list[float] | None = None
    visibilities: list[float] | None = None
    save_to_recovery: bool = False
    follow_up_week: int | None = None


class RecoveryPredictRequest(BaseModel):
    subject_id: int
    target_week: int = 12
    reviewer_notes: str = ""


class RecoveryObservationCreate(BaseModel):
    subject_id: int
    follow_up_week: int
    milestone_label: str
    max_bend_deg: float
    prom_score: float = 74.0
    source: str = "Clinical Goniometer"


class ReviewCreate(BaseModel):
    target_type: str
    target_id: int
    decision: str  # Reviewed, Flagged, Corrected, Amended
    comments: str = ""
    is_amendment: bool = False
    what_changed: dict[str, Any] = Field(default_factory=dict)


class ReportExportRequest(BaseModel):
    subject_id: int
    report_format: str = "json"
    institution_name: str = "[Institution Name — To Be Confirmed]"


class ValidationRunRequest(BaseModel):
    module: str = "All"


class RoleUpdateRequest(BaseModel):
    role: str
    is_active: bool = True


class CalibrationUpdateRequest(BaseModel):
    calibration_mm_per_px: float
    calibration_source: str = "Manual two-point calibration (verify magnification)"
    known_length_mm: float | None = None
    pixel_distance: float | None = None
    selected_points: list[dict[str, float]] = Field(default_factory=list)


class SuggestionDecisionRequest(BaseModel):
    decision: str  # accept | modify | dismiss
    reason: str = ""
    modified_coords: dict[str, float] | None = None
    review_first_used: bool = False
    time_to_decision_sec: float | None = None
    expected_result_version: int | None = None


class SuggestionReverseRequest(BaseModel):
    reason: str = ""


class SuggestionPreviewRequest(BaseModel):
    landmark_id: int | None = None
    landmark_code: str | None = None
    x: float
    y: float
    z: float


class ReviewFirstLogRequest(BaseModel):
    review_first_enabled: bool
    revealed_ai: bool = False
    notes: str = ""


class VoiceSessionRequest(BaseModel):
    subject_id: int | None = None
    study_id: int | None = None
    knee_side: str | None = None
    current_page: str = "overview"
    vad_threshold: float | None = None
    silence_duration_ms: int | None = None
    tools: list[dict[str, Any]] = Field(default_factory=list)


class VoiceExecuteRequest(BaseModel):
    execution_id: str
    action: str
    action_class: str = "B"  # A | B | C
    params: dict[str, Any] = Field(default_factory=dict)
    confirmed: bool = False
    reason: str = ""


class VoiceAuditRequest(BaseModel):
    execution_id: str
    action: str
    action_class: str = "A"
    risk_tier: str = "T0"
    success: bool = True
    message: str = ""
    transcript: str = ""
    plan: list[dict[str, Any]] = Field(default_factory=list)
    validation_status: str = "valid"
    confirmation_required: bool = False
    confirmed: bool = False
    result_version: int | None = None
    processing_mode: str = "on-device"
    latency_ms: float | None = None
    transport: str = "local_fallback"
    session_id: str = ""


class VoicePlanRequest(BaseModel):
    transcript: str
    subject_id: int | None = None
    state_snapshot: dict[str, Any] = Field(default_factory=dict)
    tools: list[dict[str, Any]] = Field(default_factory=list)
    provider: str | None = None  # local | gemini | anthropic | openai


class VoiceGeminiTurnRequest(BaseModel):
    session_id: str = ""
    text: str | None = None
    audio_base64: str | None = None
    audio_mime_type: str = "audio/webm"
    context: dict[str, Any] = Field(default_factory=dict)
    tools: list[dict[str, Any]] = Field(default_factory=list)
    history: list[dict[str, str]] = Field(default_factory=list)
