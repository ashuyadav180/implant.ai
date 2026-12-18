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
  return {};
}
