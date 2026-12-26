import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import XRay3DKnee from "../../pages/XRay3DKnee";
import { api } from "../../services/api";

// Mock Three.js canvas while capturing ref methods so toolbar Camera & Export PNG clicks verify cleanly
const threeCalls = {
  resetView: vi.fn(),
  saveCamera: vi.fn(() => true),
  restoreCamera: vi.fn(() => true),
  exportScreenshot: vi.fn(),
};

vi.mock("../../components/KneeThreeViewer", () => {
  const React = require("react");
  return {
    default: React.forwardRef(function MockKneeThreeViewer(props, ref) {
      React.useImperativeHandle(ref, () => threeCalls);
      return (
        <div
          data-testid="mock-xray-three-canvas"
          data-view={props.viewPreset}
          data-femur={String(props.showFemur)}
          data-tibia={String(props.showTibia)}
          data-patella={String(props.showPatella)}
          data-fibula={String(props.showFibula)}
          data-wireframe={String(props.showWireframe)}
          data-axes={String(props.showAxes)}
          data-section={String(props.showSectionPlane)}
          data-bg={props.bgTheme}
          data-planning={String(props.showPlanningOverlay)}
          data-planes-count={String((props.dynamicCutPlanes || []).length)}
          data-active-measure={props.activeMeasurementCode || ""}
        />
      );
    }),
  };
});

const MOCK_RECON = {
  id: 1,
  study_id: 1,
  subject_id: 1,
  subject_code: "Subject #0142",
  knee_side: "Left Knee",
  model_id: "OI-RECON-001",
  model_version: "1.0.0-ssm-reg",
  result_version: 1,
  uncertainty_score: 0.24,
  uncertainty_detail: {
    level: "Moderate",
    thresholds_configured: false,
    thresholds_status: "thresholds not configured",
    causes: [{ id: "cal", label: "No marker", value: "Manual", unit: "source", effect: "raises uncertainty" }],
  },
  reprojection_error_mm: 1.4,
  quality_status: "Quality Passed",
  quality_warnings: ["Low contrast near distal shaft"],
  reviewer_status: "Ready for review",
  is_locked: false,
  calibration_mm_per_px: 0.22,
  calibration_source: "Manual default (no physical calibration marker)",
  xrays: [
    { id: 1, view_type: "AP", url: "/api/imaging/file/1" },
    { id: 2, view_type: "LATERAL", url: "/api/imaging/file/2" },
  ],
  meshes: [
    { bone_name: "femur", url: "/api/mesh/femur.json", stl_url: "/api/mesh/femur.stl", obj_url: "/api/mesh/femur.obj" },
  ],
  dicom_metadata: [
    { file_id: 1, view_type: "AP", filename: "ap.png", dimensions_px: "512x512", pixel_spacing_mm: 0.22, sha256_prefix: "abc123" },
  ],
  keypoints_2d: {
    ap: { femur_shaft_prox: [256, 80], femur_distal_center: [256, 250], femur_left_edge: [180, 260], femur_right_edge: [330, 260], tibia_prox_center: [256, 280], tibia_shaft_dist: [256, 440], tibia_left_edge: [185, 290], tibia_right_edge: [325, 290] },
    lateral: { femur_left_edge: [190, 250], femur_right_edge: [320, 250] },
  },
  segmentation_boxes: { ap_femur_bbox: [150, 60, 350, 270], ap_tibia_bbox: [160, 275, 340, 460] },
  landmarks: [
    { id: 10, code: "MFC", name: "Medial Femoral Condyle", x: -25.0, y: 4.0, z: 6.0, ai_x: -25.0, ai_y: 4.0, ai_z: 6.0, confidence: 0.9, source: "AI" },
    { id: 11, code: "LFC", name: "Lateral Femoral Condyle", x: 26.0, y: 2.0, z: 7.0, ai_x: 26.0, ai_y: 2.0, ai_z: 7.0, confidence: 0.9, source: "AI" },
  ],
  measurements: [
    { code: "KNEE_ALIGNMENT", name: "Knee Alignment", value: 178.4, unit: "°", method: "OI-GEO-001", source: "Mesh estimate" },
    { code: "FEMUR_WIDTH", name: "Femur Width (ML)", value: 74.8, unit: "mm", method: "OI-GEO-001", source: "Mesh estimate" },
  ],
};

describe("X-Ray & 3D Knee Complete Button & Interactive Control Suite", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    threeCalls.resetView.mockClear();
    threeCalls.saveCamera.mockClear();
    threeCalls.restoreCamera.mockClear();
    threeCalls.exportScreenshot.mockClear();

    // Stub URL.createObjectURL for JSON export downloads
    globalThis.URL.createObjectURL = vi.fn(() => "blob:mock");
    globalThis.URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    vi.spyOn(api, "getLatestReconstruction").mockResolvedValue(MOCK_RECON);
    vi.spyOn(api, "getStudySafetyCheck").mockResolvedValue({
      safety_verification: { model_id: "OI-SAFETY-001", status: "warning", laterality_match: true, warnings: [] },
      hardware_screening: { model_id: "OI-HARDWARE-001", hardware_suspected: false, suspected_items: [] },
    });
    vi.spyOn(api, "getMeasurements").mockResolvedValue({ measurements: MOCK_RECON.measurements, edit_history: [] });
    vi.spyOn(api, "getMeshJson").mockResolvedValue({ vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] });
    vi.spyOn(api, "getCaseSuggestions").mockResolvedValue({
      case_id: 1,
      suggestions: [
        {
          id: 99,
          type: "landmark_verification",
          severity: "attention",
          title: "Verify MFC coordinate",
          message: "Check medial femoral condyle landmark.",
          status: "new",
          evidence: [{ label: "Residual", value: "1.4 mm" }],
          confidence: { level: "Moderate" },
        },
      ],
    });
    vi.spyOn(api, "getQualityReport").mockResolvedValue({ quality_status: "Quality Passed" });
    vi.spyOn(api, "updateLandmark").mockImplementation(async (_id, payload) => ({
      landmarks: [
        { ...MOCK_RECON.landmarks[0], x: payload.x, y: payload.y, z: payload.z, source: "Clinician" },
        MOCK_RECON.landmarks[1],
      ],
      measurements: MOCK_RECON.measurements,
      edit_history: [{ id: 1, landmark_code: "MFC", reason: payload.amendment_reason, editor_name: "Dr. Elena Vance" }],
    }));
    vi.spyOn(api, "updateCalibration").mockResolvedValue({ ...MOCK_RECON, calibration_mm_per_px: 0.25 });
    vi.spyOn(api, "decideSuggestion").mockResolvedValue({ status: "accepted" });
    vi.spyOn(api, "submitReview").mockResolvedValue({ id: 1, reviewer_status: "Reviewed" });
  });

  it("exercises radiograph controls, 3D toolbar popovers, dynamic cuts, landmarks, measurements, suggestions, fullscreen, and sign-off", async () => {
    const onProceedToImplants = vi.fn();
    render(<XRay3DKnee subjectId={1} userRole="doctor" onOpenUpload={vi.fn()} onProceedToImplants={onProceedToImplants} onRefreshSubjects={vi.fn()} />);

    await waitFor(() => expect(screen.getByTestId("mock-xray-three-canvas")).toBeTruthy());
    expect(screen.getByText(/Laterality Gate \(OI-SAFETY-001\)/i)).toBeTruthy();

    // 1. Radiograph Panel: focus tabs, toolbar toggles, More menu, Zoom, QC expand, 2-pt calibration
    fireEvent.click(screen.getByRole("tab", { name: /^AP$/i }));
    fireEvent.click(screen.getByRole("tab", { name: /Side-by-side/i }));
    fireEvent.click(screen.getByRole("button", { name: /Contrast\+/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Invert$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Seg Boxes/i }));
    fireEvent.click(screen.getByRole("button", { name: /^More$/i }));
    fireEvent.click(screen.getByRole("button", { name: /DICOM Metadata/i }));
    expect(screen.getByText(/De-Identified DICOM \/ Image Metadata/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Zoom in AP/i }));
    fireEvent.click(screen.getByRole("button", { name: /1 note/i }));
    fireEvent.click(screen.getByRole("button", { name: /Calibrate 2-pt/i }));
    expect(screen.getByText(/Manual 2-Point Calibration/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Cancel 2-pt/i }));

    // 2. 3D Overlay Toolbar: Views, Layers, Camera, Export, Focus, Fullscreen + Esc
    fireEvent.click(screen.getByRole("button", { name: /^Lat$/i }));
    expect(screen.getByTestId("mock-xray-three-canvas").getAttribute("data-view")).toBe("lat");

    fireEvent.click(screen.getByRole("button", { name: /Layers/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Femur$/i }));
    expect(screen.getByTestId("mock-xray-three-canvas").getAttribute("data-femur")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: /Show All/i }));
    expect(screen.getByTestId("mock-xray-three-canvas").getAttribute("data-femur")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Wireframe/i }));
    fireEvent.click(screen.getByRole("button", { name: /Dark bg/i }));
    expect(screen.getByTestId("mock-xray-three-canvas").getAttribute("data-bg")).toBe("light");
    fireEvent.click(screen.getByRole("button", { name: /Reset Visuals/i }));
    expect(screen.getByTestId("mock-xray-three-canvas").getAttribute("data-bg")).toBe("dark");

    fireEvent.click(screen.getByRole("button", { name: /Camera/i }));
    fireEvent.click(screen.getByRole("button", { name: /Save Cam/i }));
    expect(threeCalls.saveCamera).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Camera/i }));
    fireEvent.click(screen.getByRole("button", { name: /Restore Cam/i }));
    expect(threeCalls.restoreCamera).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Export/i }));
    fireEvent.click(screen.getByRole("button", { name: /PNG Snapshot/i }));
    expect(threeCalls.exportScreenshot).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Export/i }));
    fireEvent.click(screen.getByRole("button", { name: /Metadata JSON/i }));

    // 3. Dynamic Cut Planes (Stage 4: Details & Cut Planning)
    fireEvent.click(screen.getByRole("tab", { name: /Details & Cut Planning/i }));
    fireEvent.click(screen.getByRole("button", { name: /Add Plane/i }));
    expect(screen.getByTestId("mock-xray-three-canvas").getAttribute("data-planes-count")).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: /Duplicate/i }));
    expect(screen.getByTestId("mock-xray-three-canvas").getAttribute("data-planes-count")).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: /^Undo \(/i }));
    expect(screen.getByTestId("mock-xray-three-canvas").getAttribute("data-planes-count")).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: /Reset All/i }));
    expect(screen.getByTestId("mock-xray-three-canvas").getAttribute("data-planes-count")).toBe("0");

    // 4. Measurement chip toggle & Landmarks ±0.5 mm nudge + Undo
    fireEvent.click(screen.getByRole("tab", { name: /^Measurements/i }));
    fireEvent.click(screen.getByRole("button", { name: /Femur Width \(ML\)/i }));
    expect(screen.getByTestId("mock-xray-three-canvas").getAttribute("data-active-measure")).toBe("FEMUR_WIDTH");

    fireEvent.click(screen.getByRole("tab", { name: /^Landmarks/i }));
    fireEvent.click(screen.getAllByText("MFC")[0]);
    const nudgeBtns = screen.getAllByRole("button", { name: /^\+0\.5$/i });
    fireEvent.click(nudgeBtns[0]);
    await waitFor(() => expect(api.updateLandmark).toHaveBeenCalled());

    // 5. Fullscreen enter + Escape exit
    fireEvent.click(screen.getByRole("button", { name: /Full screen 3D workspace/i }));
    expect(screen.getByRole("dialog", { name: /Full Screen 3D Knee Anatomy/i })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Full Screen 3D Knee Anatomy/i })).toBeNull());

    // 6. Workflow Steps 1-3 + Flag empty guard + Mark Reviewed & Check Implants
    fireEvent.click(screen.getByRole("button", { name: /Flag/i }));
    await waitFor(() => expect(screen.getByText(/Please enter a short reason/i)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Review images/i }));
    fireEvent.click(screen.getByRole("button", { name: /Review landmarks/i }));
    fireEvent.click(screen.getByRole("button", { name: /Check measurements/i }));

    const proceedBtn = screen.getByRole("button", { name: /Mark Reviewed & Check Implants/i });
    expect(proceedBtn.disabled).toBe(false);
    fireEvent.click(proceedBtn);
    await waitFor(() => expect(api.submitReview).toHaveBeenCalledWith(expect.objectContaining({ decision: "Reviewed" })));
    expect(onProceedToImplants).toHaveBeenCalledTimes(1);
  }, 15000);
});
