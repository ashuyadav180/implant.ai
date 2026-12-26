/**
 * Standalone synthetic preview fallback for frontend-only environments (e.g., Vercel static deployment
 * when VITE_API_BASE_URL is unset or backend is unreachable).
 * Strictly labelled as synthetic demo data; never replaces a connected live FastAPI backend.
 */
import { PLANNING_PARAMETERS, REFERENCE_RANGES } from "../config/clinicalConfig";

const CLINICAL_CONFIG = {
  reference_ranges: REFERENCE_RANGES,
  planning_parameters: PLANNING_PARAMETERS,
  uncertainty_thresholds: {
    reprojection_error_max_mm: { status: "to be confirmed by clinician", value: null, unit: "mm" },
  },
};

function buildCylinderSegmentMesh(radiusBottom, radiusTop, height, zCenter, xOffset = 0, yOffset = 0, radialSegs = 20, heightSegs = 12, flareCondyles = false) {
  const positions = [];
  const indices = [];

  // Ring vertices
  for (let iy = 0; iy <= heightSegs; iy += 1) {
    const v = iy / heightSegs;
    const z = zCenter - height * 0.5 + v * height;
    const rBase = radiusBottom + (radiusTop - radiusBottom) * v;
    for (let ix = 0; ix <= radialSegs; ix += 1) {
      const u = (ix / radialSegs) * Math.PI * 2;
      let rx = rBase;
      let ry = rBase * 0.85;
      if (flareCondyles) {
        const condyleFactor = Math.exp(-Math.pow((v - 0.12) / 0.18, 2));
        rx *= 1 + 0.55 * condyleFactor;
        ry *= 1 + 0.25 * condyleFactor;
      }
      positions.push(xOffset + Math.cos(u) * rx, yOffset + Math.sin(u) * ry, z);
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy += 1) {
    for (let ix = 0; ix < radialSegs; ix += 1) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = (iy + 1) * stride + ix;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  // Watertight caps
  const bottomCenterIdx = positions.length / 3;
  positions.push(xOffset, yOffset, zCenter - height * 0.5);
  for (let ix = 0; ix < radialSegs; ix += 1) {
    indices.push(bottomCenterIdx, ix + 1, ix);
  }
  const topRingStart = heightSegs * stride;
  const topCenterIdx = positions.length / 3;
  positions.push(xOffset, yOffset, zCenter + height * 0.5);
  for (let ix = 0; ix < radialSegs; ix += 1) {
    indices.push(topCenterIdx, topRingStart + ix, topRingStart + ix + 1);
  }

  return { vertices: positions, indices };
}

export function buildStaticDemoMesh(boneName) {
  if (boneName === "femur") return buildCylinderSegmentMesh(26, 17, 108, 60, 0, 0, 22, 14, true);
  if (boneName === "tibia") return buildCylinderSegmentMesh(15, 25, 104, -58, 0, -2, 22, 14, false);
  if (boneName === "fibula") return buildCylinderSegmentMesh(6, 7.5, 88, -62, -32, -8, 14, 10, false);
  return buildCylinderSegmentMesh(13, 13, 16, 18, 0, 26, 16, 8, false);
}

const DEMO_SUBJECTS = [
  {
    id: 1,
    subject_code: "Subject #0142",
    knee_side: "Left Knee",
    age_band: "55-64",
    procedure_category: "Primary TKA Research Cohort",
    cohort_group: "Knee Reconstruction Cohort A",
    xray_quality_label: "Clear",
    status: "Ready for review",
    is_locked: false,
    reviewed_by_name: null,
    reviewed_by_role: null,
    reviewed_at: null,
    is_synthetic: true,
    latest_study_id: 1,
    latest_reconstruction_id: 1,
    reconstruction_progress: 100,
    reconstruction_status: "Complete",
    created_at: "2026-12-18T10:00:00Z",
  },
  {
    id: 2,
    subject_code: "Subject #0139",
    knee_side: "Right Knee",
    age_band: "65-74",
    procedure_category: "Primary TKA Research Cohort",
    cohort_group: "Knee Reconstruction Cohort A",
    xray_quality_label: "Clear",
    status: "Processing",
    is_locked: false,
    reviewed_by_name: null,
    reviewed_by_role: null,
    reviewed_at: null,
    is_synthetic: true,
    latest_study_id: 2,
    latest_reconstruction_id: 2,
    reconstruction_progress: 68,
    reconstruction_status: "In Progress",
    created_at: "2026-12-18T09:30:00Z",
  },
  {
    id: 3,
    subject_code: "Subject #0136",
    knee_side: "Left Knee",
    age_band: "45-54",
    procedure_category: "Primary TKA Research Cohort",
    cohort_group: "Knee Reconstruction Cohort A",
    xray_quality_label: "Clear",
    status: "Reviewed",
    is_locked: true,
    reviewed_by_name: "Dr. Elena Vance",
    reviewed_by_role: "doctor",
    reviewed_at: "2026-12-18T09:00:00Z",
    is_synthetic: true,
    latest_study_id: 3,
    latest_reconstruction_id: 3,
    reconstruction_progress: 100,
    reconstruction_status: "Complete",
    created_at: "2026-12-18T08:30:00Z",
  },
];

const DEMO_LANDMARKS = [
  { id: 1, code: "FSP", name: "Femoral Shaft Proximal", x: -1.2, y: 1.5, z: 98.0, ai_x: -1.2, ai_y: 1.5, ai_z: 98.0, confidence: 0.89, source: "AI" },
  { id: 2, code: "FDC", name: "Femoral Distal Center", x: 0.0, y: 1.0, z: 4.5, ai_x: 0.0, ai_y: 1.0, ai_z: 4.5, confidence: 0.91, source: "AI" },
  { id: 3, code: "MFC", name: "Medial Femoral Condyle", x: 37.0, y: 3.0, z: 5.0, ai_x: 37.0, ai_y: 3.0, ai_z: 5.0, confidence: 0.84, source: "AI" },
  { id: 4, code: "LFC", name: "Lateral Femoral Condyle", x: -37.8, y: 2.0, z: 6.0, ai_x: -37.8, ai_y: 2.0, ai_z: 6.0, confidence: 0.83, source: "AI" },
  { id: 5, code: "AFC", name: "Anterior Femoral Cortex", x: 0.0, y: 34.5, z: 16.0, ai_x: 0.0, ai_y: 34.5, ai_z: 16.0, confidence: 0.86, source: "AI" },
  { id: 6, code: "PMC", name: "Posterior Medial Condyle", x: 18.0, y: -33.7, z: 7.0, ai_x: 18.0, ai_y: -33.7, ai_z: 7.0, confidence: 0.81, source: "AI" },
  { id: 7, code: "TPC", name: "Tibial Plateau Center", x: 0.2, y: -1.5, z: -2.0, ai_x: 0.2, ai_y: -1.5, ai_z: -2.0, confidence: 0.90, source: "AI" },
  { id: 8, code: "MTP", name: "Medial Tibial Plateau", x: 36.2, y: -1.0, z: -2.5, ai_x: 36.2, ai_y: -1.0, ai_z: -2.5, confidence: 0.85, source: "AI" },
  { id: 9, code: "LTP", name: "Lateral Tibial Plateau", x: -37.3, y: -2.0, z: -2.0, ai_x: -37.3, ai_y: -2.0, ai_z: -2.0, confidence: 0.84, source: "AI" },
  { id: 10, code: "TSD", name: "Tibial Shaft Distal", x: 1.5, y: -2.0, z: -98.0, ai_x: 1.5, ai_y: -2.0, ai_z: -98.0, confidence: 0.88, source: "AI" },
];

const DEMO_MEASUREMENTS = [
  { code: "KNEE_ALIGNMENT", name: "Knee Alignment", value: 177.9, unit: "°", method: "3D vector angle (OI-GEO-001)", uncertainty: null, uncertainty_configured: false, source: "Mesh estimate" },
  { code: "FEMUR_DEPTH", name: "Femur Depth (AP)", value: 68.2, unit: "mm", method: "Sagittal Y-span (OI-GEO-001)", uncertainty: null, uncertainty_configured: false, source: "Mesh estimate" },
  { code: "FEMUR_WIDTH", name: "Femur Width (ML)", value: 74.8, unit: "mm", method: "Coronal condylar span (OI-GEO-001)", uncertainty: null, uncertainty_configured: false, source: "Mesh estimate" },
  { code: "TIBIA_WIDTH", name: "Tibia Width (ML)", value: 73.5, unit: "mm", method: "Coronal tibial plateau (OI-GEO-001)", uncertainty: null, uncertainty_configured: false, source: "Mesh estimate" },
  { code: "JOINT_SPACE", name: "Joint Space Estimate", value: 6.5, unit: "mm", method: "Central FDC-TPC Z separation (OI-GEO-001)", uncertainty: null, uncertainty_configured: false, source: "Mesh estimate" },
  { code: "LDFA", name: "Lateral Distal Femoral Angle (LDFA)", value: 89.2, unit: "°", method: "Anatomical shaft vs distal femoral condyle (OI-GEO-001)", uncertainty: null, uncertainty_configured: false, source: "Mesh estimate" },
  { code: "MPTA", name: "Medial Proximal Tibial Angle (MPTA)", value: 88.9, unit: "°", method: "Anatomical tibial shaft vs plateau tangent (OI-GEO-001)", uncertainty: null, uncertainty_configured: false, source: "Mesh estimate" },
];

export function handleStaticFallbackRequest(path) {
  if (path.startsWith("/demo-mesh/")) {
    const bone = path.replace("/demo-mesh/", "").split("?")[0];
    return buildStaticDemoMesh(bone);
  }
  if (path.startsWith("/api/dashboard/summary")) {
    return {
      kpis: { research_subjects: 128, actual_subjects_in_db: 3, imaging_studies: 186, completed_reconstructions: 186, movement_sessions: 340, active_jobs: 0, active_this_week: 14 },
      recent_cases: DEMO_SUBJECTS,
      validation_summary: { total_runs: 1, passed_runs: 0 },
      recent_activity: [],
    };
  }
  if (path === "/api/subjects") return DEMO_SUBJECTS;
  if (/^\/api\/reconstruction\/subject\/\d+\/latest/.test(path) || /^\/api\/reconstruction\/\d+$/.test(path)) {
    return {
      id: 1,
      study_id: 1,
      subject_id: 1,
      subject_code: "Subject #0142",
      knee_side: "Left Knee",
      is_synthetic: true,
      status: "Complete",
      progress: 100,
      model_id: "OI-RECON-001",
      model_version: "1.0.0-ssm-reg",
      uncertainty_score: 0.68,
      reprojection_error_mm: 2.1,
      result_version: 1,
      result_updated_at: "2026-12-18T10:00:00Z",
      what_changed: [],
      clinical_config: CLINICAL_CONFIG,
      uncertainty_detail: {
        level: "High",
        provisional_rule_id: "OI-REG-001",
        thresholds_status: "thresholds not configured",
        causes: [
          { id: "c1", label: "No radiopaque calibration marker", value: "Manual default", unit: "", effect: "Absolute mm scale depends on magnification" },
          { id: "c2", label: "2D/3D statistical shape registration residual (OI-REG-001)", value: "2.1", unit: "mm", effect: "Raises 3D shape uncertainty" },
        ],
      },
      keypoints_2d: {
        ap: { femur_shaft_prox: [255, 110], femur_distal_center: [256, 250], femur_left_edge: [195, 245], femur_right_edge: [315, 245], tibia_prox_center: [256, 268], tibia_left_edge: [200, 275], tibia_right_edge: [310, 275], tibia_shaft_dist: [262, 420] },
        lateral: { femur_shaft_prox: [265, 100], femur_distal_center: [248, 248], femur_left_edge: [190, 240], femur_right_edge: [305, 250], tibia_prox_center: [255, 272], tibia_left_edge: [215, 274], tibia_right_edge: [298, 278], tibia_shaft_dist: [285, 420] },
      },
      segmentation_boxes: { ap_femur_bbox: [185, 70, 325, 258], ap_tibia_bbox: [190, 262, 320, 445], lat_femur_bbox: [175, 65, 320, 258], lat_tibia_bbox: [205, 264, 315, 445] },
      quality_status: "Passed with warnings",
      quality_warnings: ["Static browser preview mode (synthetic demo X-rays); connect FastAPI backend for DICOM processing."],
      reviewer_status: "Ready for review",
      is_locked: false,
      calibration_mm_per_px: 0.22,
      calibration_source: "Manual default (unverified magnification)",
      calibration_history: [],
      dicom_metadata: [],
      studies_for_subject: [{ study_id: 1, study_uid: "DEMO-STUDY-0142", reconstruction_id: 1, quality_status: "Passed" }],
      xrays: [
        { id: 1, view_type: "AP", original_filename: "subject_0142_ap.png", width_px: 600, height_px: 800, url: "/demo-xrays/ap.png" },
        { id: 2, view_type: "LATERAL", original_filename: "subject_0142_lat.png", width_px: 600, height_px: 800, url: "/demo-xrays/lat.png" },
      ],
      meshes: [
        { id: 1, bone_name: "femur", url: "/demo-mesh/femur" },
        { id: 2, bone_name: "tibia", url: "/demo-mesh/tibia" },
        { id: 3, bone_name: "fibula", url: "/demo-mesh/fibula" },
        { id: 4, bone_name: "patella", url: "/demo-mesh/patella" },
      ],
      landmarks: DEMO_LANDMARKS,
      measurements: DEMO_MEASUREMENTS,
    };
  }
  if (/\/suggestions/.test(path)) {
    return {
      case_id: 1,
      result_version: 1,
      suggestions: [
        {
          id: 101,
          case_id: 1,
          type: "input_quality",
          severity: "attention",
          title: "Confirm radiographic magnification calibration",
          message: "No physical calibration marker detected; verify 0.22 mm/px scale.",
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
          message: "Institutional reference ranges remain pending clinician confirmation.",
          evidence: [],
          source: { model_id: "OI-GEO-001", model_version: "1.1.0-ras", rule_id: "REF-UNCONF-001" },
          confidence: { level: "High", thresholds_status: "thresholds not configured", causes: [] },
          proposed_change: null,
          status: "new",
        },
      ],
      human_ai_metrics: { counts: { accept: 0, modify: 0, dismiss: 0 }, decisions: [] },
    };
  }
  if (path.includes("/measurements")) return { measurements: DEMO_MEASUREMENTS, edit_history: [] };
  if (path.includes("/implants/catalogue")) return { manufacturers: ["Zimmer Biomet (Illustrative)", "Stryker (Illustrative)"], component_types: ["Femoral CR", "Tibial Baseplate"] };
  if (path.includes("/implants/match")) {
    return {
      subject_id: 1,
      subject_code: "Subject #0142",
      knee_side: "Left Knee",
      subject_status: "Ready for review",
      is_locked: false,
      is_synthetic: true,
      result_version: 1,
      reconstruction_updated_at: "2026-12-18T10:00:00Z",
      anatomy: { femur_depth: 68.2, femur_width: 74.8, tibia_width: 73.5 },
      candidates: [
        {
          component_id: 1,
          manufacturer: "Zimmer Biomet",
          product_family: "Persona CR (Illustrative)",
          component_type: "Femoral CR",
          size_label: "Size 5",
          femoral_ap_depth_mm: 68.0,
          femoral_ml_width_mm: 74.5,
          fit_label: "Closest match",
          fit_tier: "closest",
          mismatch_score: 0.04,
          source_document: "Illustrative prototype catalogue — to be verified against manufacturer IFU",
          is_verified: false,
          dimension_diffs: { Depth: { measured: 68.2, catalogue: 68.0, diff: 0.2 }, Width: { measured: 74.8, catalogue: 74.5, diff: 0.3 } },
          reviewer_status: "Pending",
        },
      ],
    };
  }
  if (path.includes("/implants/history")) return [];
  if (path.includes("/movement")) {
    return {
      sessions: [
        {
          id: 1,
          max_knee_bend_deg: 118.4,
          completed_reps: 12,
          tracking_quality_pct: 94,
          model_version: "OI-POSE-001",
          repetitions: [
            { id: 1, rep_number: 1, peak_bend_deg: 118.4, smoothness_label: "Steady", visibility_score: 0.94, frame_timestamp_sec: 2.1 },
            { id: 2, rep_number: 2, peak_bend_deg: 116.2, smoothness_label: "Slight Hesitation", visibility_score: 0.91, frame_timestamp_sec: 4.5 },
          ],
        },
      ],
    };
  }
  if (path.includes("/recovery")) {
    return {
      checkins_count: 4,
      trend_status: "On Track",
      current_rom_deg: 118.4,
      follow_up_week: 8,
      subject_code: "Subject #0142",
      observations: [
        { id: 1, milestone_label: "Week 2 Check-in", max_bend_deg: 88, source: "Synthetic demo", trend_status: "On Track" },
        { id: 2, milestone_label: "Week 4 Check-in", max_bend_deg: 102, source: "Synthetic demo", trend_status: "On Track" },
        { id: 3, milestone_label: "Week 6 Check-in", max_bend_deg: 112, source: "Synthetic demo", trend_status: "On Track" },
        { id: 4, milestone_label: "Week 8 Check-in", max_bend_deg: 118, source: "Synthetic demo", trend_status: "On Track" },
      ],
      chart_series: [
        { week: 2, observed_deg: 88, cohort_low: 80, cohort_high: 96, predicted_deg: 89 },
        { week: 4, observed_deg: 102, cohort_low: 92, cohort_high: 108, predicted_deg: 101 },
        { week: 6, observed_deg: 112, cohort_low: 100, cohort_high: 118, predicted_deg: 113 },
        { week: 8, observed_deg: 118, cohort_low: 108, cohort_high: 124, predicted_deg: 119 },
        { week: 12, observed_deg: null, cohort_low: 116, cohort_high: 132, predicted_deg: 126.4 },
      ],
      latest_prediction: {
        target_week: 12,
        predicted_rom_deg: 126.4,
        xgboost_predicted_rom_deg: 126.4,
        linear_predicted_rom_deg: 124.2,
        milestone_120_prob: 0.84,
        confidence_low_deg: 120.2,
        confidence_high_deg: 132.5,
        r2_synthetic: 0.89,
        model_version: "OI-REC-001",
        shap_explanation: {
          explainer: "shap.TreeExplainer (XGBoost)",
          base_value_deg: 116,
          attributions: [
            { feature: "week8_rom", label: "Week 8 Flexion", feature_value: "118°", shap_value_deg: 6.2 },
            { feature: "tracking_quality", label: "Movement Smoothness", feature_value: "Steady", shap_value_deg: 4.2 },
          ],
        },
      },
    };
  }
  if (path === "/api/models") {
    return [
      { id: 1, model_id: "OI-SEG-001", name: "2D Bone Segmentation (ResNet34-UNet)", module: "Segmentation", version: "1.0.0", approval_status: "Research prototype (Synthetic)", checksum: "sha256:ddfd688b6eddfde118954a82" },
      { id: 2, model_id: "OI-LMK-001", name: "Anatomical Landmark Detection (HRNet-W32)", module: "Landmarks", version: "1.0.0", approval_status: "Research prototype (Synthetic)", checksum: "sha256:e59e08d9772d715162a1b834" },
      { id: 3, model_id: "OI-RECON-001", name: "2D-to-3D Knee SSM Reconstruction", module: "Reconstruction", version: "1.0.0-ssm-reg", approval_status: "Research prototype (Synthetic)", checksum: "deterministic" },
      { id: 4, model_id: "OI-IMPLANT-001", name: "Dimensional Implant Matcher", module: "Implant Sizing", version: "1.0.0", approval_status: "Deterministic rule engine", checksum: "deterministic" },
      { id: 5, model_id: "OI-POSE-001", name: "MediaPipe Pose Landmarker Lite", module: "Movement", version: "1.0.0", approval_status: "Research prototype", checksum: "sha256:59929e1d1ee95287735ddd83" },
      { id: 6, model_id: "OI-REC-001", name: "Recovery Analytics (XGBoost + Logistic/Linear)", module: "Recovery", version: "1.0.0", approval_status: "Research prototype (Synthetic)", checksum: "sha256:af4984e26309caa955edcbd3" },
    ];
  }
  if (path === "/api/datasets") {
    return [
      { id: 1, name: "Synthetic Bi-Planar Knee Demo Cohort", module: "3D Reconstruction", licence: "Internal Research Demo", subject_count: 3, record_count: 6, split_strategy: "Subject-level demo split", limitations: "Synthetic demonstration radiographs only; not clinical ground truth." },
    ];
  }
  if (path === "/api/validation/runs" || path === "/api/validation/run") {
    return [
      { id: 1, run_uid: "VAL-DEMO-001", module: "All", model_id: "OI-RECON-001", reference_standard: "Synthetic benchmark harness", metrics: { note: "Synthetic code test run — clinical validation pending" }, passed: false },
    ];
  }
  if (path.includes("/reports/export")) {
    return {
      report: {
        subject: { subject_code: "Subject #0142", knee_side: "Left Knee", status: "Ready for review (demo)" },
        generated_at: new Date().toISOString(),
        study_details: { study_uid: "DEMO-STUDY-0142", quality_status: "Passed", calibration_mm_per_px: 0.22, calibration_source: "Manual default" },
        reconstruction: {
          model_id: "OI-RECON-001",
          model_version: "1.0.0-ssm-reg",
          result_version: 1,
          uncertainty_tier: "High",
          uncertainty_reason: "Static demo preview — provisional rule: OI-REG-001",
          reprojection_error_mm: 2.1,
          measurements: DEMO_MEASUREMENTS,
        },
        top_implant_candidates: [{ fit_label: "Closest match", reviewer_status: "Pending", dimension_diffs: { Depth: { diff: 0.2 }, Width: { diff: 0.3 } } }],
      },
    };
  }
  if (path.includes("/datasheet")) return { model_id: "OI-RECON-001", name: "3D Knee Reconstruction", version: "1.0.0-ssm-reg", sections: { A_identification: { owner: "OrthoIntelligence Research", intended_use: "Research prototype", prohibited_uses: "Clinical diagnosis or surgical planning" }, B_architecture: { architecture: "SSM + 2D/3D registration", framework: "PyTorch / NumPy", approval_status: "Research only" }, C_dataset: { dataset_version: "synthetic-demo-v1", split_strategy: "Synthetic holdout", ground_truth: "None on real CT" }, D_training: { training_code_version: "v0.1.0", determinism: "Seeded" }, E_evaluation: { reference_standard: "Synthetic benchmark", metrics: {} }, F_limitations_and_safety: { human_review: "Required", limitations: "Cannot represent patient-specific osteophytes" }, G_deployment: { checksum: "deterministic", priority: "Research", last_evaluated_at: "2026-12-18" } } };
  if (path === "/api/admin/users" || path === "/api/admin/audit-logs") return [];

  // Fallback handlers for X-Ray Intelligence, OA, Digital Twin, Planning Studio & Follow-up
  if (path === "/api/xray/analyze" || path.includes("/xray/") || path.includes("/osteoarthritis/")) {
    return {
      study_id: 1,
      subject_id: 1,
      view_classification: {
        model_id: "OI-IMG-001",
        predicted_view: "AP",
        confidence: 0.89,
        estimated_rotation_deg: 1.4,
        confirmation_status: "Pending clinician review",
        rationale: "Symmetric coronal knee projection (Static Preview).",
      },
      quality_check: {
        overall_status: "Passed with warnings",
        warnings: [
          { view: "Global", severity: "high", message: "Calibration unconfirmed (static demo).", affects: "mm measurements" },
        ],
      },
      alignment: {
        model_id: "OI-GEO+",
        cpak: { cpak_type: "Type II", ahka_deg: 0.2, ahka_band: "Neutral", jlo_deg: 174.6, jlo_band: "Apex Distal" },
        available_count: 8,
        total_count: 16,
        parameters: [
          { code: "HKA", name: "Hip-Knee-Ankle Angle", value: null, estimated_value: 179.1, unit: "deg", status: "requires_long_leg_xray" },
          { code: "PREDICTED_AXIS", name: "Predicted Coronal Axis", value: 179.1, unit: "deg", status: "research_regression_estimate" },
          { code: "mLDFA", name: "Lateral Distal Femoral Angle", value: 87.2, unit: "deg", status: "anatomical_short_knee_estimate" },
          { code: "mMPTA", name: "Medial Proximal Tibial Angle", value: 87.4, unit: "deg", status: "anatomical_short_knee_estimate" },
          { code: "JLCA", name: "Joint Line Convergence Angle", value: 1.3, unit: "deg", status: "measured_knee_ap" },
          { code: "CPAK", name: "CPAK Phenotype", value: "Type II", unit: "class", status: "computed_from_ldfa_mpta" },
          { code: "PTS", name: "Posterior Tibial Slope", value: 6.2, unit: "deg", status: "measured_lateral_or_3d" },
          { code: "ROTATION_ANGLE", name: "Estimated Axial Rotation", value: 1.4, unit: "deg", status: "estimated_from_image" },
        ],
      },
      osteoarthritis: {
        model_id: "OI-OA-001",
        kl_grade_estimate: 2,
        kl_summary: "Mild compartment narrowing proxy (Static Demo)",
        confidence: 0.72,
        compartment_pattern: "Medial predominant",
        joint_space_narrowing: { medial_jsw_mm: 3.4, lateral_jsw_mm: 4.5, asymmetry_mm: 1.1 },
        oarsi_subscores: { medial_jsn: 1, lateral_jsn: 0, osteophytes: 1, subchondral_sclerosis: 1, effusion_synovitis_cue: false },
        limitations: ["Synthetic static preview only."],
      },
      kl_grade_estimate: 2,
      joint_space_narrowing: { medial_jsw_mm: 3.4, lateral_jsw_mm: 4.5, asymmetry_mm: 1.1 },
      oarsi_subscores: { medial_jsn: 1, lateral_jsn: 0, osteophytes: 1, subchondral_sclerosis: 1 },
      cpak: { cpak_type: "Type II", ahka_deg: 0.2, jlo_deg: 174.6 },
      parameters: [],
    };
  }
  if (path === "/api/digital-twin/simulate") {
    return {
      subject_id: 1,
      model_id: "OI-DIGITALTWIN-001",
      pca_morphology: {
        model_id: "OI-SSM+",
        morphology_deviation_rms_mm: 1.42,
        fitting_confidence: 0.88,
        shape_modes: [
          { mode: "PC1", label: "Isotropic Knee Size Scaling", z_score: 0.24, variance_explained_pct: 54.2 },
          { mode: "PC2", label: "AP-to-ML Aspect Ratio", z_score: -0.11, variance_explained_pct: 18.6 },
          { mode: "PC3", label: "Coronal Alignment & Joint-Line", z_score: -0.35, variance_explained_pct: 11.4 },
        ],
      },
      pose_state: { flexion_deg: 15, tibia_pitch_rad: -0.26, femur_rollback_ap_mm: -1.5, patella_shift_ml_mm: -0.4 },
      trajectory: [0, 30, 60, 90, 120].map((d) => ({
        flexion_deg: d,
        medial_rollback_mm: Number((3.8 * Math.sin((d * Math.PI) / 180)).toFixed(1)),
        lateral_rollback_mm: Number((10.2 * Math.sin((d * Math.PI) / 180)).toFixed(1)),
        patellar_tilt_deg: Number((4.2 + d * 0.04).toFixed(1)),
        patellar_shift_mm: Number((-1.5 + d * 0.02).toFixed(1)),
        medial_gap_mm: Number((4.1 + d * 0.005).toFixed(1)),
        lateral_gap_mm: Number((4.6 + d * 0.012).toFixed(1)),
      })),
      biomechanical_boundary: "Geometric kinematic preview ONLY (Static Fallback).",
    };
  }
  if (path === "/api/planning/balance" || path === "/api/planning/strategy") {
    return {
      model_id: "OI-BALANCE-001",
      philosophy: "Mechanical",
      predicted_postop_hka_deg: 180.0,
      extension_flexion_delta_mm: 0.4,
      notice: "Illustrative geometric gap simulation — NOT validated ligament tension.",
      gaps: [0, 30, 60, 90].map((a) => ({ flexion_deg: a, medial_gap_mm: 18.8, lateral_gap_mm: 19.3, imbalance_mm: 0.5, balanced_within_1_5mm: true })),
    };
  }
  if (path === "/api/planning/preferences") {
    return [
      { id: 1, surgeon_name: "Dr. Elena Vance", profile_name: "Neutral Mechanical Default", alignment_philosophy: "Mechanical", default_femoral_cut_mm: 9.0, default_tibial_cut_mm: 8.0, default_tibial_slope_deg: 3.0, default_femoral_rotation_deg: 3.0 },
    ];
  }
  if (path.includes("/planning/") && path.endsWith("/plans")) return [];
  if (path === "/api/implants/coverage") {
    return { component_id: "Persona CR Size 4", femoral_coverage_pct: 99.2, tibial_coverage_pct: 99.5, medial_overhang_mm: 0.1, lateral_overhang_mm: 0.1, anterior_notching_risk_mm: 0.0, warnings: [] };
  }
  if (path === "/api/registration/simulate") {
    return {
      model_id: "OI-REGSIM-001",
      method: "Kabsch SVD + ICP (Static Demo)",
      point_count: 10,
      fre_rmse_mm: 0.42,
      max_residual_mm: 0.78,
      convergence_rmse_history_mm: [1.1, 0.54, 0.42],
      transform_matrix_4x4: [[0.99, -0.1, 0.08, 12.1], [0.1, 0.99, -0.05, -7.8], [-0.08, 0.05, 0.99, 5.2], [0, 0, 0, 1]],
      landmark_residuals: [{ code: "FSP", error_mm: 0.38, within_1_5mm: true }, { code: "MFC", error_mm: 0.45, within_1_5mm: true }],
    };
  }
  if (path.startsWith("/api/followup/")) {
    return {
      visit_count: 2,
      summary: { latest_visit_label: "Week 6 Check-in", latest_rom_deg: 110, rom_gain_since_baseline_deg: 22, max_proxy_migration_mm: 0.18, cumulative_wear_proxy_mm: 0.05, latest_koos: 67, latest_oks: 33 },
      timeline: [
        { id: 1, visit_label: "Post-op Baseline", postop_week: 1, component_angles: { alpha_coronal_femoral_deg: 95.2, beta_coronal_tibial_deg: 90.1, gamma_sagittal_femoral_deg: 3.2, delta_sagittal_tibial_deg: 87.0 }, delta_from_baseline: { migration_mm: 0.0, poly_wear_proxy_mm: 0.0 }, rom_deg: 88, proms: { koos_score: 48, oks_score: 22 } },
        { id: 2, visit_label: "Week 6 Check-in", postop_week: 6, component_angles: { alpha_coronal_femoral_deg: 95.0, beta_coronal_tibial_deg: 90.0, gamma_sagittal_femoral_deg: 3.4, delta_sagittal_tibial_deg: 86.8 }, delta_from_baseline: { migration_mm: 0.18, poly_wear_proxy_mm: 0.05 }, rom_deg: 110, proms: { koos_score: 67, oks_score: 33 } },
      ],
      comparability_warnings: ["Static preview follow-up data."],
    };
  }
  if (path.includes("/safety-check")) {
    return {
      study_id: 1,
      subject_id: 1,
      safety_verification: {
        model_id: "OI-SAFETY-001",
        status: "warning",
        laterality_resolved: "Left",
        laterality_match: true,
        blocked_workflows: [],
        warnings: ["Manual calibration lacks marker confirmation (Static Demo)."],
      },
      hardware_screening: {
        model_id: "OI-HARDWARE-001",
        hardware_suspected: false,
        suspected_items: [],
        reconstruction_impact: "No metallic hardware suspected on screening.",
      },
    };
  }
  return {};
}
