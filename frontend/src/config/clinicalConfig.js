/**
 * Shared clinical research definitions, unconfirmed reference range placeholders,
 * uncertainty thresholds, planning-plane rules, and landmark conventions.
 * No clinical or commercial constants are invented; unconfirmed fields carry status "to be confirmed by clinician".
 */

export const RESEARCH_DISCLAIMER =
  "Research prototype — decision support for clinician review only. Not a medical device; not validated for clinical diagnosis or surgical planning.";

export const SYNTHETIC_DATA_LABEL = "Synthetic demo data";

export const SSM_LIMITATION_TEXT =
  "Built from a statistical shape model (Standard RAS); watertight topology is not proof of patient-specific anatomy (e.g., osteophytes).";

export const MAGNIFICATION_NOTICE =
  "Absolute mm values depend on magnification; confirm with a calibration marker.";

export const FEATURE_FLAGS = {
  dicom_viewer: false,
  interop: false,
};

export const LANDMARK_DEFINITIONS = {
  FSP: { code: "FSP", name: "Femoral Shaft Proximal", description: "Proximal intramedullary shaft reference point along distal femur." },
  FDC: { code: "FDC", name: "Femoral Distal Center", description: "Center of the distal femoral intercondylar notch." },
  MFC: { code: "MFC", name: "Medial Femoral Condyle", description: "Most prominent medial epicondylar/condylar reference." },
  LFC: { code: "LFC", name: "Lateral Femoral Condyle", description: "Most prominent lateral epicondylar/condylar reference." },
  AFC: { code: "AFC", name: "Anterior Femoral Cortex", description: "Anterior distal femoral cortex reference for AP depth." },
  PMC: { code: "PMC", name: "Posterior Medial Condyle", description: "Posterior-most femoral condyle point for AP depth." },
  TPC: { code: "TPC", name: "Tibial Plateau Center", description: "Central tibial eminence / intercondylar plateau midpoint." },
  MTP: { code: "MTP", name: "Medial Tibial Plateau", description: "Medial edge of proximal tibial plateau." },
  LTP: { code: "LTP", name: "Lateral Tibial Plateau", description: "Lateral edge of proximal tibial plateau." },
  TSD: { code: "TSD", name: "Tibial Shaft Distal", description: "Distal tibial diaphyseal axis reference point." },
};

export const MEASUREMENT_DEFINITIONS = {
  KNEE_ALIGNMENT: {
    label: "Knee Alignment",
    definition:
      "Coronal-plane (X-Z in Standard RAS) angle between distal femoral shaft axis (FDC→FSP) and proximal tibial shaft axis (TPC→TSD).",
    axis_convention:
      "Short-knee anatomical shaft axes in Standard RAS (+X Right, +Y Anterior, +Z Superior); mechanical HKA requires full-length standing hip-to-ankle imaging — to be confirmed.",
    varus_valgus_convention:
      "Varus/valgus sign convention relative to medial/lateral condyle side — to be confirmed by clinician.",
    coordinate_frame: "Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)",
    method_version: "OI-GEO-001@1.1.0-ras",
    unit: "°",
    status: "to be confirmed",
    lines: [
      ["FSP", "FDC"],
      ["TPC", "TSD"],
    ],
    apKeypoints: [
      ["femur_shaft_prox", "femur_distal_center"],
      ["tibia_prox_center", "tibia_shaft_dist"],
    ],
  },
  FEMUR_DEPTH: {
    label: "Femur Depth (AP)",
    definition:
      "Anteroposterior condylar depth measured from Anterior Femoral Cortex (AFC) to Posterior Medial Condyle (PMC) along +Y Anterior in Standard RAS.",
    axis_convention: "Sagittal Y-span |AFC.y − PMC.y| — to be confirmed.",
    varus_valgus_convention: "N/A (linear dimension)",
    coordinate_frame: "Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)",
    method_version: "OI-GEO-001@1.1.0-ras",
    unit: "mm",
    status: "to be confirmed",
    lines: [["AFC", "PMC"]],
    latKeypoints: [["femur_left_edge", "femur_right_edge"]],
  },
  FEMUR_WIDTH: {
    label: "Femur Width (ML)",
    definition:
      "Mediolateral condylar width measured between Medial Femoral Condyle (MFC) and Lateral Femoral Condyle (LFC) along X in Standard RAS.",
    axis_convention: "Coronal X-span ||MFC − LFC|| — to be confirmed.",
    varus_valgus_convention: "N/A (linear dimension)",
    coordinate_frame: "Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)",
    method_version: "OI-GEO-001@1.1.0-ras",
    unit: "mm",
    status: "to be confirmed",
    lines: [["MFC", "LFC"]],
    apKeypoints: [["femur_left_edge", "femur_right_edge"]],
  },
  TIBIA_WIDTH: {
    label: "Tibia Width (ML)",
    definition:
      "Mediolateral proximal tibial plateau width between Medial Tibial Plateau (MTP) and Lateral Tibial Plateau (LTP) in Standard RAS.",
    axis_convention: "Coronal X-span ||MTP − LTP|| at proximal subchondral rim — to be confirmed.",
    varus_valgus_convention: "N/A (linear dimension)",
    coordinate_frame: "Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)",
    method_version: "OI-GEO-001@1.1.0-ras",
    unit: "mm",
    status: "to be confirmed",
    lines: [["MTP", "LTP"]],
    apKeypoints: [["tibia_left_edge", "tibia_right_edge"]],
  },
  JOINT_SPACE: {
    label: "Joint Space Estimate",
    definition:
      "Central Superior–Inferior (Z) separation between Femoral Distal Center (FDC) and Tibial Plateau Center (TPC) in Standard RAS.",
    axis_convention: "Central Z-gap |FDC.z − TPC.z|; separate medial/lateral compartment JSW require weight-bearing AP view — to be confirmed.",
    varus_valgus_convention: "N/A (linear dimension)",
    coordinate_frame: "Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)",
    method_version: "OI-GEO-001@1.1.0-ras",
    unit: "mm",
    status: "to be confirmed",
    lines: [["FDC", "TPC"]],
    apKeypoints: [["femur_distal_center", "tibia_prox_center"]],
  },
  LDFA: {
    label: "Lateral Distal Femoral Angle (LDFA)",
    definition:
      "Coronal (X-Z) angle between anatomical femoral shaft axis (FSP–FDC) and distal condylar tangent (MFC–LFC).",
    axis_convention: "Anatomical short-knee reference axis (mechanical axis requires hip center) — to be confirmed.",
    varus_valgus_convention: "Lateral/medial orientation convention — to be confirmed by clinician.",
    coordinate_frame: "Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)",
    method_version: "OI-GEO-001@1.1.0-ras",
    unit: "°",
    status: "to be confirmed",
    lines: [
      ["FSP", "FDC"],
      ["MFC", "LFC"],
    ],
    apKeypoints: [
      ["femur_shaft_prox", "femur_distal_center"],
      ["femur_left_edge", "femur_right_edge"],
    ],
  },
  MPTA: {
    label: "Medial Proximal Tibial Angle (MPTA)",
    definition:
      "Coronal (X-Z) angle between anatomical tibial shaft axis (TPC–TSD) and proximal tibial plateau tangent (MTP–LTP).",
    axis_convention: "Tibial anatomical shaft to plateau tangent — to be confirmed.",
    varus_valgus_convention: "Medial/lateral orientation convention — to be confirmed by clinician.",
    coordinate_frame: "Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)",
    method_version: "OI-GEO-001@1.1.0-ras",
    unit: "°",
    status: "to be confirmed",
    lines: [
      ["TPC", "TSD"],
      ["MTP", "LTP"],
    ],
    apKeypoints: [
      ["tibia_prox_center", "tibia_shaft_dist"],
      ["tibia_left_edge", "tibia_right_edge"],
    ],
  },
};

export const REFERENCE_RANGES = {
  KNEE_ALIGNMENT: { measure: "Knee Alignment", low: null, high: null, unit: "°", source: "", status: "to be confirmed by clinician" },
  FEMUR_DEPTH: { measure: "Femur Depth (AP)", low: null, high: null, unit: "mm", source: "", status: "to be confirmed by clinician" },
  FEMUR_WIDTH: { measure: "Femur Width (ML)", low: null, high: null, unit: "mm", source: "", status: "to be confirmed by clinician" },
  TIBIA_WIDTH: { measure: "Tibia Width (ML)", low: null, high: null, unit: "mm", source: "", status: "to be confirmed by clinician" },
  JOINT_SPACE: { measure: "Joint Space Estimate", low: null, high: null, unit: "mm", source: "", status: "to be confirmed by clinician" },
  LDFA: { measure: "LDFA", low: null, high: null, unit: "°", source: "", status: "to be confirmed by clinician" },
  MPTA: { measure: "MPTA", low: null, high: null, unit: "°", source: "", status: "to be confirmed by clinician" },
};

export const PLANNING_PARAMETERS = {
  distal_femoral_resection_mm: { name: "Distal Femoral Resection Depth", value: null, unit: "mm", source: "", status: "to be confirmed by clinician" },
  proximal_tibial_resection_mm: { name: "Proximal Tibial Resection Depth", value: null, unit: "mm", source: "", status: "to be confirmed by clinician" },
  posterior_tibial_slope_deg: { name: "Posterior Tibial Slope", value: null, unit: "°", source: "", status: "to be confirmed by clinician" },
  rule_id: { name: "Clinician Planning Rule ID", value: null, unit: "id", source: "", status: "to be confirmed by clinician" },
};

export const ILLUSTRATIVE_PREVIEW_BOUNDS = {
  status: "software_preview_bound_only",
  note: "Software UI preview bounds only — NOT clinically validated cut limits.",
  femoral_depth_mm: { min: 0, max: 15, default: 9.0, unit: "mm", label: "Femoral preview depth" },
  tibial_depth_mm: { min: 0, max: 15, default: 8.0, unit: "mm", label: "Tibial preview depth" },
  femoral_valgus_deg: { min: 0, max: 9, default: 5.0, unit: "°", label: "Femoral preview valgus angle" },
  tibial_slope_deg: { min: 0, max: 10, default: 3.0, unit: "°", label: "Tibial preview slope" },
  preview_opacity: { min: 0.1, max: 0.9, default: 0.35, unit: "scalar", label: "Preview plane opacity" },
};

export function arePlanningParamsConfirmed(params = PLANNING_PARAMETERS) {
  return (
    params?.distal_femoral_resection_mm?.status === "confirmed" &&
    params?.distal_femoral_resection_mm?.value != null &&
    params?.proximal_tibial_resection_mm?.status === "confirmed" &&
    params?.proximal_tibial_resection_mm?.value != null
  );
}

export const IMPLANT_THRESHOLDS_TOOLTIP =
  "Plain dimensional labels based on signed difference (knee − implant): 'Closest match' = smallest weighted mismatch and max |diff| ≤ 1.0 mm; 'Within 1 mm' = max |diff| ≤ 1.0 mm; 'Between sizes' = mixed +/− differences across dimensions; 'Slightly Small' = mean (knee − implant) > +1.0 mm (implant smaller than measured anatomy); 'Slightly Large' = mean (knee − implant) < −1.0 mm (implant larger than measured anatomy).";

export const SMOOTHNESS_DEFINITIONS = {
  Steady: "Consistent flexion velocity across peak (second-difference angular jitter < 1.8°/frame²).",
  "Slight Hesitation": "Mild deceleration or oscillation near peak flexion (jitter 1.8–3.5°/frame²).",
  Guarded: "Pronounced pause or jerky velocity around peak flexion (jitter ≥ 3.5°/frame²).",
};

export const UNCERTAINTY_TIERS = {
  doc: "Uncertainty tier combines image quality (OI-QC-001), registration residual (OI-REG-001), landmark confidence (OI-LMK-001), missing calibration marker, and AP/Lateral disagreement. Specific institutional thresholds remain to be confirmed by clinician.",
  classify(score, qcStatus = "Quality Passed") {
    const s = Number(score ?? 0.1);
    if (qcStatus === "Failed" || s > 0.30) {
      return {
        tier: "High",
        badgeClass: "badge-red",
        reason: qcStatus === "Failed" ? "image quality gate failed" : "elevated 2D/3D registration residual",
      };
    }
    if (qcStatus === "Review Warning" || s > 0.15) {
      return {
        tier: "Moderate",
        badgeClass: "badge-amber",
        reason: qcStatus === "Review Warning" ? "image quality warning" : "moderate registration residual",
      };
    }
    return {
      tier: "Low",
      badgeClass: "badge-green",
      reason: "image quality passed & low registration residual",
    };
  },
};

export const CASE_LIFECYCLE_STATUSES = [
  "Uploaded",
  "Processing",
  "Ready for review",
  "Reviewed",
  "Flagged",
];
