import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import App from "./App";
import MainLayout from "./layouts/MainLayout";
import Overview from "./pages/Overview";
import XRayIntelligence from "./pages/XRayIntelligence";
import SurgicalPlanningStudio from "./pages/SurgicalPlanningStudio";
import ImplantSizing from "./pages/ImplantSizing";
import MovementCheck from "./pages/MovementCheck";
import RecoveryTrends from "./pages/RecoveryTrends";
import XRay3DKnee from "./pages/XRay3DKnee";
import ViewerOverlays from "./components/viewer/ViewerOverlays";
import VoiceAssistant from "./components/VoiceAssistant";
import { OrthoVoice2Controller, interpretNaturalUtterance } from "./voice/OrthoVoice";
import { actionRegistry } from "./voice/actionRegistry";
import { workspaceContext } from "./voice/workspaceContext";
import { api, apiFetch } from "./services/api";

vi.mock("./components/KneeThreeViewer", () => ({
  default: (props) => (
    <div data-testid="mock-three-viewer">
      <ViewerOverlays
        kneeSide={props.kneeSide}
        showPlanningOverlay={props.showPlanningOverlay}
        planningConfirmed={false}
        calibrationSource={props.calibrationSource}
        calibrationScale={props.calibrationScale}
      />
    </div>
  ),
}));

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }) => <div data-testid="chart-container">{children}</div>,
  ComposedChart: ({ children }) => <div>{children}</div>,
  LineChart: ({ children }) => <div>{children}</div>,
  BarChart: ({ children }) => <div>{children}</div>,
  Bar: () => null,
  Area: () => null,
  Line: () => null,
  Legend: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  ReferenceLine: () => null,
}));

describe("OrthoIntelligence AI Frontend Pages", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("bootstraps workspace directly without a login screen and displays research disclaimer", async () => {
    vi.spyOn(api, "initWorkspaceSession").mockResolvedValue({
      access_token: "test-access",
      refresh_token: "test-refresh",
      user: { id: 1, full_name: "Dr. Elena Vance", title: "Orthopaedic Researcher", initials: "EV", roles: ["doctor"] },
    });
    vi.spyOn(api, "getDashboardSummary").mockResolvedValue({
      total_subjects: 3,
      total_studies: 3,
      total_reconstructions: 3,
      completed_reconstructions: 2,
      total_movement_sessions: 3,
      active_jobs: 0,
    });
    vi.spyOn(api, "listSubjects").mockResolvedValue([
      { id: 1, subject_code: "Subject #0142", knee_side: "Left Knee", status: "Ready for review", is_synthetic: true },
    ]);

    render(<App />);
    await waitFor(() => expect(screen.getByText(/Welcome back, Dr\. Elena Vance/i)).toBeTruthy());
    expect(screen.getByTestId("research-disclaimer")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Sign In to Research Workspace/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /OrthoVoice 2\.0/i })).toBeNull();
  });

  it("renders MainLayout with persistent disclaimer, user tooltip, and case status pill", () => {
    render(
      <MainLayout
        activeTab="overview"
        onSelectTab={() => { }}
        pageTitle="Overview"
        subjects={[{ id: 1, subject_code: "Subject #0142", knee_side: "Left Knee", status: "Reviewed", is_locked: true }]}
        activeSubjectId={1}
        onSelectSubject={() => { }}
        onExportSummary={() => { }}
        exporting={false}
        user={{ full_name: "Dr. Elena Vance", email: "dr.vance@orthointel.org", roles: ["doctor"] }}
        onLogout={() => { }}
      >
        <div>Workspace Child</div>
      </MainLayout>
    );
    expect(screen.getByTestId("research-disclaimer")).toBeTruthy();
    expect(screen.getByText("Reviewed")).toBeTruthy();
    expect(screen.getByTitle(/Dr. Elena Vance/i)).toBeTruthy();
  });

  it("renders Overview with Synthetic demo data badges and Reviewed (demo) status", () => {
    render(
      <Overview
        user={{ full_name: "Dr. Elena Vance", roles: ["doctor"] }}
        summary={{
          total_subjects: 3,
          total_studies: 3,
          total_reconstructions: 3,
          completed_reconstructions: 2,
          total_movement_sessions: 3,
          active_jobs: 0,
        }}
        subjects={[
          { id: 1, subject_code: "Subject #0136", knee_side: "Left Knee", xray_quality_label: "Clear", recon_status: "Complete", status: "Reviewed", is_synthetic: true },
        ]}
        onNavigate={() => { }}
        onSelectSubjectAndNavigate={() => { }}
        onOpenUpload={() => { }}
      />
    );
    expect(screen.getAllByText(/Synthetic demo data/i).length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText("Reviewed (demo)")).toBeTruthy();
  });

  it("renders ImplantSizing without % Fit or Tibia on femoral components and disables review without reason if flagging", async () => {
    vi.spyOn(api, "matchImplants").mockResolvedValue({
      subject_code: "Subject #0142",
      knee_side: "Left Knee",
      model_version: "OI-IMPLANT-001@1.1.0",
      is_locked: false,
      anatomy: { femur_depth: 68.2, femur_width: 74.8, tibia_width: 73.5 },
      candidates: [
        {
          component_id: 1,
          manufacturer: "Zimmer Biomet",
          product_family: "Persona CR",
          component_type: "Femoral CR",
          side: "Left/Right",
          size_label: "Size 4",
          femoral_ap_depth_mm: 68.0,
          femoral_ml_width_mm: 75.0,
          tibial_ml_width_mm: 73.0,
          catalogue_version: "2025.2",
          source_document: "",
          is_verified: false,
          catalogue_status: "illustrative",
          fit_label: "Closest match",
          max_abs_diff_mm: 0.2,
          dimension_diffs: {
            Depth: { knee: 68.2, implant: 68.0, diff: 0.2 },
            Width: { knee: 74.8, implant: 75.0, diff: -0.2 },
          },
          missing_fields: [],
          model_version: "OI-IMPLANT-001@1.1.0",
        },
      ],
    });
    vi.spyOn(api, "getImplantCatalogue").mockResolvedValue([]);
    vi.spyOn(api, "getImplantHistory").mockResolvedValue([]);

    render(<ImplantSizing subjectId={1} onRefreshSubjects={() => { }} />);
    await waitFor(() => expect(screen.getAllByText("Closest match").length).toBeGreaterThanOrEqual(1));
    expect(screen.getByText("AP × ML (mm)")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Mark as reviewed/i })).toBeTruthy();
    expect(screen.queryByText(/99% Fit/i)).toBeNull();
    expect(screen.queryByText(/Approve Size/i)).toBeNull();
    expect(screen.queryByText("Tibia")).toBeNull();

    // Clicking Flag Issue without a reason shows validation error without submitting
    fireEvent.click(screen.getByRole("button", { name: /Flag Issue/i }));
    await waitFor(() => expect(screen.getByText(/Please enter a short reason in Reviewer Notes/i)).toBeTruthy());
  });

  it("renders MovementCheck with Demo preview label, knee flexion wording, and consent check before camera starts", async () => {
    vi.spyOn(api, "getMovementSessions").mockResolvedValue({
      sessions: [
        {
          id: 1,
          max_knee_bend_deg: 118,
          min_extension_deg: 4,
          target_bend_deg: 120,
          completed_reps: 12,
          target_reps: 15,
          tracking_quality_pct: 94,
          repetitions: [{ id: 1, rep_number: 12, peak_bend_deg: 118.4, smoothness_label: "Steady" }],
        },
      ],
    });

    render(<MovementCheck subjectId={1} />);
    await waitFor(() => expect(screen.getAllByText(/Demo preview \(camera off\)/i).length).toBeGreaterThanOrEqual(1));
    const consentBox = screen.getByRole("checkbox");
    expect(consentBox.checked).toBe(false);
    const startBtn = screen.getByRole("button", { name: /Start Camera/i });
    fireEvent.click(startBtn);
    await waitFor(() => expect(screen.getByText(/confirm camera consent/i)).toBeTruthy());
    expect(screen.getAllByText(/Knee flexion/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Steady")).toBeTruthy();
  });

  it("renders RecoveryTrends with honest synthetic cohort labels and limited evidence note", async () => {
    vi.spyOn(api, "getRecoveryTrends").mockResolvedValue({
      current_rom_deg: 118,
      follow_up_week: 8,
      checkins_count: 4,
      chart_series: [
        { week: 1, observed_deg: 74, cohort_low: 65, cohort_high: 82 },
        { week: 8, observed_deg: 118, predicted_deg: 118, cohort_low: 102, cohort_high: 122 },
        { week: 12, observed_deg: null, predicted_deg: 126, cohort_low: 110, cohort_high: 130 },
      ],
      latest_prediction: { target_week: 12, predicted_rom_deg: 126, r2_score: 0.94, model_version: "OI-REC-001@1.0.0" },
      observations: [],
    });

    render(<RecoveryTrends subjectId={1} subjectMeta={{ subject_code: "Subject #0142" }} />);
    await waitFor(() => expect(screen.getByText(/Knee flexion \(ROM\) over time/i)).toBeTruthy());
    expect(screen.getByText(/Fit on synthetic cohort/i)).toBeTruthy();
    expect(screen.getByText(/Limited evidence/i)).toBeTruthy();
  });

  it("renders rebuilt 3-area XRay3DKnee viewer with toolbar toggles, self-explaining uncertainty, review-first, and suggestion cards", async () => {
    vi.spyOn(api, "getLatestReconstruction").mockResolvedValue({
      id: 1,
      study_id: 1,
      subject_id: 1,
      subject_code: "Subject #0142",
      knee_side: "Left Knee",
      model_id: "OI-RECON-001",
      model_version: "1.0.0-ssm-reg",
      result_version: 1,
      uncertainty_score: 0.36,
      uncertainty_detail: {
        level: "High",
        thresholds_configured: false,
        thresholds_status: "thresholds not configured",
        causes: [
          { id: "missing_calibration_marker", label: "No radiopaque calibration marker", value: "Manual calibration", unit: "source", effect: "raises uncertainty" },
        ],
      },
      reprojection_error_mm: 3.2,
      quality_status: "Quality Passed",
      quality_warnings: [],
      reviewer_status: "Ready for review",
      is_locked: false,
      calibration_mm_per_px: 0.22,
      calibration_source: "Manual default (no physical calibration marker)",
      xrays: [{ id: 1, view_type: "AP", url: "/api/imaging/file/1" }, { id: 2, view_type: "LATERAL", url: "/api/imaging/file/2" }],
      meshes: [],
      landmarks: [
        { id: 10, code: "MFC", name: "Medial Femoral Condyle", x: -37.5, y: 8.0, z: -2.0, ai_x: -37.5, ai_y: 8.0, ai_z: -2.0, confidence: 0.72, source: "AI" },
      ],
      measurements: [
        { code: "KNEE_ALIGNMENT", name: "Knee Alignment", value: 176.4, unit: "°", uncertainty: null, uncertainty_configured: false },
        { code: "FEMUR_DEPTH", name: "Femur Depth", value: 68.2, unit: "mm", uncertainty: null, uncertainty_configured: false },
        { code: "FEMUR_WIDTH", name: "Femur Width", value: 74.8, unit: "mm", uncertainty: null, uncertainty_configured: false },
        { code: "TIBIA_WIDTH", name: "Tibia Width", value: 73.5, unit: "mm", uncertainty: null, uncertainty_configured: false },
      ],
    });
    vi.spyOn(api, "getMeasurements").mockResolvedValue({ measurements: [], edit_history: [] });
    vi.spyOn(api, "getModelDatasheet").mockResolvedValue({
      model_id: "OI-RECON-001",
      name: "3D Knee Reconstruction",
      version: "1.0.0-ssm-reg",
      model_facts: {
        performance_status: "Not validated on real clinical data",
        intended_use: "Research prototype",
        known_limitations: ["SSM pathology limitation"],
        uncertainty_causes: ["Missing calibration marker"],
      },
    });
    vi.spyOn(api, "getCaseSuggestions").mockResolvedValue({
      case_id: 1,
      result_version: 1,
      suggestions: [
        {
          id: 101,
          case_id: 1,
          type: "input_quality",
          severity: "attention",
          title: "Confirm radiographic magnification calibration",
          message: "No radiopaque marker detected.",
          evidence: [{ label: "Calibration source", value: "Manual default", unit: "" }],
          source: { model_id: "OI-QC-001", model_version: "1.0.0", rule_id: "QC-CALIB-001" },
          confidence: { level: "High", thresholds_status: "thresholds not configured", causes: [] },
          proposed_change: null,
          status: "new",
        },
        {
          id: 102,
          case_id: 1,
          type: "reference_comparison",
          severity: "info",
          title: "Reference range not configured",
          message: "Clinician confirmation pending.",
          evidence: [],
          source: { model_id: "OI-GEO-001", model_version: "1.0.0", rule_id: "REF-UNCONF-001" },
          confidence: { level: "High", thresholds_status: "thresholds not configured", causes: [] },
          proposed_change: null,
          status: "new",
        },
      ],
      human_ai_metrics: { counts: { accept: 0, modify: 0, dismiss: 0 }, decisions: [] },
    });
    vi.spyOn(api, "logReviewFirst").mockResolvedValue({ logged: true });

    render(
      <XRay3DKnee
        subjectId={1}
        userRole="doctor"
        onOpenUpload={() => { }}
        onProceedToImplants={() => { }}
        onRefreshSubjects={() => { }}
      />
    );

    await waitFor(() => expect(screen.getByText(/Uncertainty:\s*High/i)).toBeTruthy());
    expect(screen.getAllByText(/Estimated surface model/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Standard RAS/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Scale unavailable — calibration not confirmed/i)).toBeTruthy();
    expect(screen.getAllByText(/threshold not configured/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/provisional rule: OI-REG-001/i)).toBeTruthy();
    expect(screen.getByText(/patient-specific anatomy/i)).toBeTruthy();
    expect(screen.getAllByText(/Absolute mm values depend on magnification/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId("measurements-unconfigured-notice").textContent).toMatch(/Uncertainty and reference ranges are not configured/i);

    // Consolidated Planning popover -> Cut Planes toggle has aria-pressed and updates state cleanly
    fireEvent.click(screen.getByRole("button", { name: /Planning/i }));
    const cutBtn = screen.getByRole("button", { name: /Cut Planes/i });
    expect(cutBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(cutBtn);
    expect(cutBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/No planning parameters configured/i)).toBeTruthy();

    // Suggestion card + Why? expander + filter
    expect(screen.getByText(/Confirm radiographic magnification calibration/i)).toBeTruthy();
    const whyBtns = screen.getAllByRole("button", { name: /Why\?/i });
    fireEvent.click(whyBtns[0]);
    expect(screen.getByText(/QC-CALIB-001/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Filter suggestions by severity/i), { target: { value: "info" } });
    expect(screen.queryByText(/Confirm radiographic magnification calibration/i)).toBeNull();
    expect(screen.getByText(/Reference range not configured/i)).toBeTruthy();

    // Review-first hides AI suggestions until clinician explicitly confirms reveal
    const reviewFirstBox = screen.getByLabelText(/Review first mode/i);
    fireEvent.click(reviewFirstBox);
    expect(screen.getByText(/Independent Review First Active/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /I have reviewed the landmarks/i }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm — Reveal AI/i }));
    expect(screen.getByText(/Reference range not configured/i)).toBeTruthy();

    // Measurement chip click highlights measurement
    const alignChip = screen.getByRole("button", { name: /Knee Alignment/i });
    fireEvent.click(alignChip);
    expect(alignChip.getAttribute("aria-pressed")).toBe("true");
  });

  it("parses and executes OrthoVoice 2.0 commands with bound checks, multi-action batching, and confirmation gating", async () => {
    expect(interpretNaturalUtterance("open implant sizing").steps[0].name).toBe("navigate_page");
    expect(interpretNaturalUtterance("rotate left").steps[0]).toEqual({ name: "rotate_camera", params: { direction: "left", degrees: 15 } });
    expect(interpretNaturalUtterance("tibial cut depth 8 millimeters").steps[0]).toEqual({
      name: "update_cut_preview_param",
      params: { op: "set_param", field: "tibialCutMm", value: 8 },
    });
    expect(interpretNaturalUtterance("unknown gibberish phrase").steps).toEqual([]);

    workspaceContext.updateContext({
      userRole: "doctor",
      currentPage: "xray3d",
      activeStudyId: 1,
      reconstructionId: 1,
      femurVisible: true,
      cutPreview: { active: false, femoralCutMm: 9, femoralValgusDeg: 5, tibialCutMm: 8, tibialSlopeDeg: 3 },
    });
    const navCalls = [];
    const cutUpdates = [];
    workspaceContext.registerHandlers("Navigation", { navigate: (tab) => navCalls.push(tab) });
    workspaceContext.registerHandlers("XRay3D", {
      mutateCutPreview: (p) => {
        if (p.op === "set_param") {
          cutUpdates.push({ ...workspaceContext.getSnapshot().cutPreviewState, [p.field]: p.value });
        }
      },
      submitReview: vi.fn().mockResolvedValue({ id: 1, reviewer_status: "Reviewed" }),
    });

    const states = [];
    const ctrl = new OrthoVoice2Controller((s) => states.push(s));
    ctrl.speakFeedback = false;

    // Out-of-bounds parameter rejected against ILLUSTRATIVE_PREVIEW_BOUNDS
    const badRes = await actionRegistry.execute("update_cut_preview_param", { op: "set_param", field: "femoralCutMm", value: 25 });
    expect(badRes.success).toBe(false);
    expect(badRes.error_code).toBe("VALIDATION_ERROR");

    // Class B cut parameter change requires confirmation before applying
    await ctrl.executeText("tibial cut depth 8.5 millimeters");
    expect(cutUpdates.length).toBe(0);
    expect(states[states.length - 1].connectionState).toBe("confirmation_required");

    await ctrl.confirmPending(true, "Clinician preview check");
    expect(cutUpdates.length).toBe(1);
    expect(cutUpdates[0].tibialCutMm).toBe(8.5);

    // UI render check: OrthoVoice 2.0 Console + Reference Modal
    render(<VoiceAssistant />);
    fireEvent.click(screen.getByRole("button", { name: /^OrthoVoice 2\.0$/i }));
    await waitFor(() => expect(screen.getByRole("region", { name: /OrthoVoice 2\.0 Console/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Open Command Reference/i }));
    await waitFor(() => expect(screen.getByText(/Registered Functions & Spoken Examples/i)).toBeTruthy());
  });

  it("renders XRayIntelligence and SurgicalPlanningStudio with research boundaries and interactive tabs", async () => {
    vi.spyOn(api, "getLatestReconstruction").mockResolvedValue({ study: { id: 1 } });
    vi.spyOn(api, "analyzeXrayIntelligence").mockResolvedValue({
      view_classification: { predicted_view: "AP", confidence: 0.91, estimated_rotation_deg: 1.2 },
      quality_check: { overall_status: "Passed with warnings", warnings: [{ view: "Global", message: "Calibration unconfirmed", affects: "mm scales" }] },
      alignment: {
        cpak: { cpak_type: "Type II", ahka_deg: 0.2, ahka_band: "Neutral", jlo_deg: 174.6, jlo_band: "Apex Distal" },
        available_count: 8,
        total_count: 16,
        parameters: [
          { code: "HKA", name: "Hip-Knee-Ankle Angle", value: null, unit: "deg", category: "Coronal Global", source: "Requires long leg" },
          { code: "PREDICTED_AXIS", name: "Predicted Coronal Axis", value: 179.1, unit: "deg", category: "Coronal Global", source: "OI-GEO+" },
        ],
      },
      osteoarthritis: {
        kl_grade_estimate: 2,
        kl_summary: "Mild compartment narrowing proxy",
        compartment_pattern: "Medial predominant",
        joint_space_narrowing: { medial_jsw_mm: 3.4, lateral_jsw_mm: 4.5 },
        oarsi_subscores: { medial_jsn: 1, lateral_jsn: 0, osteophytes: 1, subchondral_sclerosis: 1 },
        limitations: ["Synthetic demo only."],
      },
    });

    const subjects = [{ id: 1, subject_code: "Subject #0142", knee_side: "Left Knee" }];
    render(<XRayIntelligence subjects={subjects} activeSubjectId={1} onSelectSubject={() => {}} />);
    await waitFor(() => expect(screen.getByText(/16-Parameter Alignment & Morphometry/i)).toBeTruthy());
    expect(screen.getByText(/KL Grade 2 \/ 4/i)).toBeTruthy();
    expect(screen.getByText(/Requires Long-Leg Film/i)).toBeTruthy();

    vi.spyOn(api, "simulateDigitalTwin").mockResolvedValue({
      pca_morphology: {
        morphology_deviation_rms_mm: 1.42,
        fitting_confidence: 0.88,
        shape_modes: [{ mode: "PC1", label: "Isotropic Knee Size Scaling", z_score: 0.24, variance_explained_pct: 54.2, interpretation: "Scale" }],
      },
      trajectory: [{ flexion_deg: 0, medial_rollback_mm: 0, lateral_rollback_mm: 0, patellar_tilt_deg: 4.2 }],
      biomechanical_boundary: "Geometric kinematic preview ONLY",
    });
    vi.spyOn(api, "simulateJointBalance").mockResolvedValue({
      predicted_postop_hka_deg: 180.0,
      extension_flexion_delta_mm: 0.4,
      notice: "Illustrative geometric gap simulation — NOT validated ligament tension.",
      gaps: [{ flexion_deg: 0, medial_gap_mm: 19.0, lateral_gap_mm: 19.2 }],
    });
    vi.spyOn(api, "listSurgeonPreferences").mockResolvedValue([]);
    vi.spyOn(api, "listSubjectPlans").mockResolvedValue([]);
    vi.spyOn(api, "computeStrategyPlan").mockResolvedValue({ predicted_postop_hka_deg: 180.0, extension_flexion_delta_mm: 0.4, native_ahka_deg: 0.2 });
    vi.spyOn(api, "simulateRegistration").mockResolvedValue({
      fre_rmse_mm: 0.35,
      max_residual_mm: 0.62,
      transform_matrix_4x4: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]],
      landmark_residuals: [{ code: "FSP", error_mm: 0.31, within_1_5mm: true }],
    });

    render(<SurgicalPlanningStudio subjects={subjects} activeSubjectId={1} onSelectSubject={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Dynamic Knee Kinematic Twin/i)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Joint Balancing & Strategy/i }));
    await waitFor(() => expect(screen.getByText(/NOT validated ligament tension/i)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /3D Registration/i }));
    await waitFor(() => expect(screen.getByText(/0\.35 mm/i)).toBeTruthy());
  });
});
