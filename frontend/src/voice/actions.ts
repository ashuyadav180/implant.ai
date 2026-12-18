/**
 * Single Source of Truth Action Registry for OrthoVoice 2.0 (Phase 8.1).
 * Every control and workflow step on X-Ray & 3D Knee (and workspace tabs) has one
 * canonical definition: schema, risk tier (T0 | T1 | T2), availability predicate,
 * bounds, and example phrases. Both Help UI and LLM tool schemas are generated from this list.
 */
import { ILLUSTRATIVE_PREVIEW_BOUNDS } from "../config/clinicalConfig";

export type RiskTier = "T0" | "T1" | "T2";

export type ParameterRule = {
  type: "string" | "number" | "boolean";
  enum?: string[];
  min?: number;
  max?: number;
  unit?: string;
  required?: boolean;
  description?: string;
};

export interface VoiceActionSpec {
  id: string;
  name: string; // compatibility alias for actionRegistry.js
  controller: string;
  category:
    | "Navigation"
    | "3D Camera & Views"
    | "Layers & Display"
    | "Radiographs & Calibration"
    | "Landmarks & Measurements"
    | "Cut Planning"
    | "Clinician Review & Exports"
    | "System";
  description: string;
  riskTier: RiskTier;
  parameters: Record<string, ParameterRule>;
  availability?: "always" | "requires_reveal" | "requires_doctor" | "requires_2pt_ready";
  reversible: boolean;
  examplePhrases: string[];
}

export interface UIStateSnapshot {
  currentPage: string;
  openDockTab: "measurements" | "landmarks" | "details";
  openReviewTab: "suggestions" | "details" | "log";
  selectedLandmarkCode: string | null;
  reviewFirstActive: boolean;
  aiRevealed: boolean;
  userRole: string;
  isSynthetic: boolean;
  calibrationPointCount: number;
  calibrationConfirmed: boolean;
  activeOverlays: string[];
  resultVersion: number;
}

const F_DEPTH = ILLUSTRATIVE_PREVIEW_BOUNDS?.femoral_depth_mm || { min: 0, max: 15 };
const T_DEPTH = ILLUSTRATIVE_PREVIEW_BOUNDS?.tibial_depth_mm || { min: 0, max: 15 };
const F_VALG = ILLUSTRATIVE_PREVIEW_BOUNDS?.femoral_valgus_deg || { min: 0, max: 9 };
const T_SLOPE = ILLUSTRATIVE_PREVIEW_BOUNDS?.tibial_slope_deg || { min: 0, max: 10 };

export const ACTION_SPECS: VoiceActionSpec[] = [
  {
    id: "navigate_page",
    name: "navigate_page",
    controller: "NavigationController",
    category: "Navigation",
    description: "Switch workspace tab.",
    riskTier: "T0",
    reversible: false,
    parameters: {
      page: { type: "string", enum: ["overview", "xray3d", "implants", "movement", "recovery", "governance"], required: true },
    },
    examplePhrases: ["open implant sizing", "go to overview", "open 3D knee"],
  },
  {
    id: "switch_dock_tab",
    name: "switch_dock_tab",
    controller: "NavigationController",
    category: "Navigation",
    description: "Switch bottom dock tab between measurements, landmarks, and details.",
    riskTier: "T0",
    reversible: false,
    parameters: {
      tab: { type: "string", enum: ["measurements", "landmarks", "details"], required: true },
    },
    examplePhrases: ["show landmarks tab", "open measurements tab", "open details and cut planning"],
  },
  {
    id: "toggle_focus_mode",
    name: "toggle_focus_mode",
    controller: "NavigationController",
    category: "Navigation",
    description: "Toggle Focus Mode maximizing radiographs and 3D canvas.",
    riskTier: "T0",
    reversible: true,
    parameters: { enabled: { type: "boolean", required: false } },
    examplePhrases: ["enter focus mode", "exit focus mode", "toggle focus mode"],
  },
  {
    id: "toggle_fullscreen",
    name: "toggle_fullscreen",
    controller: "NavigationController",
    category: "Navigation",
    description: "Enter or exit full screen 3D viewer.",
    riskTier: "T0",
    reversible: true,
    parameters: { enabled: { type: "boolean", required: true } },
    examplePhrases: ["open full screen", "exit full screen"],
  },
  {
    id: "set_camera_preset",
    name: "set_camera_preset",
    controller: "CameraController",
    category: "3D Camera & Views",
    description: "Switch 3D knee camera preset (AP, Lat, or 3/4).",
    riskTier: "T0",
    reversible: true,
    parameters: { preset: { type: "string", enum: ["ap", "lat", "iso", "previous"], required: true } },
    examplePhrases: ["show AP view", "show lateral view", "three-quarter view"],
  },
  {
    id: "rotate_camera",
    name: "rotate_camera",
    controller: "CameraController",
    category: "3D Camera & Views",
    description: "Orbit 3D camera in a direction.",
    riskTier: "T0",
    reversible: true,
    parameters: {
      direction: { type: "string", enum: ["left", "right", "up", "down"], required: true },
      degrees: { type: "number", min: 5, max: 90, unit: "deg" },
    },
    examplePhrases: ["rotate left", "rotate right 30 degrees"],
  },
  {
    id: "zoom_camera",
    name: "zoom_camera",
    controller: "CameraController",
    category: "3D Camera & Views",
    description: "Zoom 3D camera in or out.",
    riskTier: "T0",
    reversible: true,
    parameters: { direction: { type: "string", enum: ["in", "out"], required: true } },
    examplePhrases: ["zoom in", "zoom out", "make it bigger"],
  },
  {
    id: "reset_camera",
    name: "reset_camera",
    controller: "CameraController",
    category: "3D Camera & Views",
    description: "Reset and auto-fit 3D camera.",
    riskTier: "T0",
    reversible: false,
    parameters: {},
    examplePhrases: ["reset camera", "auto-fit model"],
  },
  {
    id: "save_camera",
    name: "save_camera",
    controller: "CameraController",
    category: "3D Camera & Views",
    description: "Save current 3D camera viewpoint.",
    riskTier: "T0",
    reversible: false,
    parameters: {},
    examplePhrases: ["save camera"],
  },
  {
    id: "restore_camera",
    name: "restore_camera",
    controller: "CameraController",
    category: "3D Camera & Views",
    description: "Restore saved 3D camera viewpoint.",
    riskTier: "T0",
    reversible: true,
    parameters: {},
    examplePhrases: ["restore camera"],
  },
  {
    id: "set_bone_visibility",
    name: "set_bone_visibility",
    controller: "BoneVisibilityController",
    category: "Layers & Display",
    description: "Show or hide femur, tibia, patella, fibula, or all bones.",
    riskTier: "T0",
    reversible: true,
    parameters: {
      bone: { type: "string", enum: ["femur", "tibia", "patella", "fibula", "all"], required: true },
      visible: { type: "boolean", required: true },
    },
    examplePhrases: ["hide fibula", "show femur", "show all bones"],
  },
  {
    id: "set_display_setting",
    name: "set_display_setting",
    controller: "DisplayController",
    category: "Layers & Display",
    description: "Toggle wireframe, axes, X-ray planes, background theme, or opacity.",
    riskTier: "T0",
    reversible: true,
    parameters: {
      setting: { type: "string", enum: ["wireframe", "axes", "xray_planes", "background", "bone_opacity", "xray_opacity"], required: true },
      value: { type: "string", required: true },
    },
    examplePhrases: ["enable wireframe", "show axes", "light background", "bone opacity 60%"],
  },
  {
    id: "set_overlay",
    name: "set_overlay",
    controller: "OverlayController",
    category: "Layers & Display",
    description: "Show/hide 3D landmarks, labels, or uncertainty rings.",
    riskTier: "T0",
    reversible: true,
    parameters: {
      overlay: { type: "string", enum: ["landmarks", "labels", "uncertainty", "clear"], required: true },
      visible: { type: "boolean" },
    },
    examplePhrases: ["show landmarks", "show labels", "show uncertainty", "clear overlays"],
  },
  {
    id: "control_section_plane",
    name: "control_section_plane",
    controller: "SectionPlaneController",
    category: "Layers & Display",
    description: "Enable, switch axis, offset, or reset the Ras viewing section plane.",
    riskTier: "T1",
    reversible: true,
    parameters: {
      visible: { type: "boolean" },
      axis: { type: "string", enum: ["z", "y", "x"] },
      offset_mm: { type: "number", min: -90, max: 90, unit: "mm" },
      reset: { type: "boolean" },
    },
    examplePhrases: ["axial section plane", "section offset 12", "reset section"],
  },
  {
    id: "control_radiograph",
    name: "control_radiograph",
    controller: "RadiographController",
    category: "Radiographs & Calibration",
    description: "Control radiograph view, zoom, contrast, invert, and 2D overlays.",
    riskTier: "T0",
    reversible: true,
    parameters: {
      view: { type: "string", enum: ["ap", "lat", "both"] },
      action: { type: "string", enum: ["focus", "zoom_in", "zoom_out", "zoom_set", "reset", "contrast", "invert", "compare_original", "landmarks_2d", "seg_boxes"] },
      zoom_level: { type: "number", min: 0.7, max: 2.6, unit: "x" },
      enabled: { type: "boolean" },
    },
    examplePhrases: ["focus lateral radiograph", "set AP zoom 1.5", "contrast enhancement", "invert grayscale"],
  },
  {
    id: "move_calibration_crosshair",
    name: "move_calibration_crosshair",
    controller: "RadiographController",
    category: "Radiographs & Calibration",
    description: "Move pointerless 2-point calibration crosshair by pixel delta.",
    riskTier: "T0",
    reversible: true,
    parameters: {
      direction: { type: "string", enum: ["left", "right", "up", "down"], required: true },
      pixels: { type: "number", min: 1, max: 200, unit: "px", required: true },
    },
    examplePhrases: ["move crosshair left 10 pixels", "move crosshair up 20 pixels"],
  },
  {
    id: "mark_calibration_point",
    name: "mark_calibration_point",
    controller: "RadiographController",
    category: "Radiographs & Calibration",
    description: "Record the current crosshair location as calibration point 1 or 2.",
    riskTier: "T1",
    reversible: true,
    parameters: {},
    examplePhrases: ["mark point", "mark calibration point"],
  },
  {
    id: "complete_calibration",
    name: "complete_calibration",
    controller: "RadiographController",
    category: "Radiographs & Calibration",
    description: "Apply manual 2-point calibration with a known reference length in mm.",
    riskTier: "T2",
    availability: "requires_2pt_ready",
    reversible: false,
    parameters: {
      known_mm: { type: "number", min: 1, max: 500, unit: "mm", required: true },
    },
    examplePhrases: ["apply calibration 25 millimeters"],
  },
  {
    id: "select_landmark",
    name: "select_landmark",
    controller: "LandmarkController",
    category: "Landmarks & Measurements",
    description: "Select a specific anatomical landmark (FSP, FDC, MFC, LFC, AFC, PMC, TPC, MTP, LTP, TSD).",
    riskTier: "T0",
    reversible: false,
    parameters: {
      code: { type: "string", enum: ["FSP", "FDC", "MFC", "LFC", "AFC", "PMC", "TPC", "MTP", "LTP", "TSD"], required: true },
    },
    examplePhrases: ["select landmark MFC", "inspect landmark TPC"],
  },
  {
    id: "nudge_landmark",
    name: "nudge_landmark",
    controller: "LandmarkController",
    category: "Landmarks & Measurements",
    description: "Nudge selected or named landmark coordinate by mm delta along X, Y, or Z (Standard RAS).",
    riskTier: "T1",
    reversible: true,
    parameters: {
      code: { type: "string", enum: ["FSP", "FDC", "MFC", "LFC", "AFC", "PMC", "TPC", "MTP", "LTP", "TSD"] },
      axis: { type: "string", enum: ["x", "y", "z"], required: true },
      delta_mm: { type: "number", min: -25, max: 25, unit: "mm", required: true },
    },
    examplePhrases: ["nudge MFC Z plus 0.5 mm", "move TPC X left 2 mm"],
  },
  {
    id: "undo_landmark",
    name: "undo_landmark",
    controller: "LandmarkController",
    category: "Landmarks & Measurements",
    description: "Undo the most recent landmark coordinate adjustment.",
    riskTier: "T1",
    reversible: true,
    parameters: {},
    examplePhrases: ["undo landmark", "revert landmark edit"],
  },
  {
    id: "redo_landmark",
    name: "redo_landmark",
    controller: "LandmarkController",
    category: "Landmarks & Measurements",
    description: "Redo the previously undone landmark adjustment.",
    riskTier: "T1",
    reversible: true,
    parameters: {},
    examplePhrases: ["redo landmark"],
  },
  {
    id: "read_measurements",
    name: "read_measurements",
    controller: "MeasurementController",
    category: "Landmarks & Measurements",
    description: "Highlight and read aloud anatomical measurements and reliability summary.",
    riskTier: "T0",
    reversible: false,
    parameters: {
      code: { type: "string", enum: ["ALL", "KNEE_ALIGNMENT", "FEMUR_DEPTH", "FEMUR_WIDTH", "TIBIA_WIDTH", "JOINT_SPACE", "LDFA", "MPTA", "UNCERTAINTY"] },
    },
    examplePhrases: ["read measurements", "show joint space", "read reliability summary"],
  },
  {
    id: "read_ai_insights",
    name: "read_ai_insights",
    controller: "SuggestionController",
    category: "Clinician Review & Exports",
    description: "Read AI baseline landmark coordinates, suggestions, or top implant match.",
    riskTier: "T0",
    availability: "requires_reveal",
    reversible: false,
    parameters: {
      target: { type: "string", enum: ["suggestions", "ai_baseline", "top_match"], required: true },
    },
    examplePhrases: ["read suggestions", "read top implant match"],
  },
  {
    id: "configure_cut_preview",
    name: "configure_cut_preview",
    controller: "CutPlanningPreviewController",
    category: "Cut Planning",
    description: "Adjust illustrative femoral or tibial resection depth, angles, or reset cut preview.",
    riskTier: "T1",
    reversible: true,
    parameters: {
      femoralCutMm: { type: "number", min: F_DEPTH.min, max: F_DEPTH.max, unit: "mm" },
      femoralValgusDeg: { type: "number", min: F_VALG.min, max: F_VALG.max, unit: "deg" },
      tibialCutMm: { type: "number", min: T_DEPTH.min, max: T_DEPTH.max, unit: "mm" },
      tibialSlopeDeg: { type: "number", min: T_SLOPE.min, max: T_SLOPE.max, unit: "deg" },
      active: { type: "boolean" },
      reset: { type: "boolean" },
    },
    examplePhrases: ["tibial cut depth 8 mm", "femoral valgus angle 5 degrees", "reset cuts"],
  },
  {
    id: "create_dynamic_cut",
    name: "create_dynamic_cut",
    controller: "CutPlanningPreviewController",
    category: "Cut Planning",
    description: "Create, translate, rotate, resize, or reset a dynamic multi-plane 3D cut preview.",
    riskTier: "T1",
    reversible: true,
    parameters: {
      op: { type: "string", enum: ["create", "translate", "rotate", "resize", "duplicate", "remove", "reset", "dimensions"], required: true },
      direction: { type: "string", enum: ["left", "right", "anterior", "posterior", "superior", "inferior", "top", "bottom", "horizontal", "vertical", "oblique"] },
      offset_mm: { type: "number", min: -120, max: 120, unit: "mm" },
      yaw_deg: { type: "number", min: -180, max: 180, unit: "deg" },
      pitch_deg: { type: "number", min: -180, max: 180, unit: "deg" },
      roll_deg: { type: "number", min: -180, max: 180, unit: "deg" },
    },
    examplePhrases: ["cut from bottom 3 cm", "oblique cut yaw 45 pitch 30", "reset all cuts"],
  },
  {
    id: "dictate_review_note",
    name: "dictate_review_note",
    controller: "ClinicianReviewController",
    category: "Clinician Review & Exports",
    description: "Populate clinician review / amendment note field from speech dictation.",
    riskTier: "T1",
    reversible: true,
    parameters: { note: { type: "string", required: true } },
    examplePhrases: ["dictate note lateral plateau verified"],
  },
  {
    id: "reveal_ai",
    name: "reveal_ai",
    controller: "SuggestionController",
    category: "Clinician Review & Exports",
    description: "Confirm independent review complete and reveal AI baseline & suggestions.",
    riskTier: "T2",
    reversible: false,
    parameters: {},
    examplePhrases: ["reveal AI suggestions", "I have reviewed the landmarks reveal AI"],
  },
  {
    id: "flag_case",
    name: "flag_case",
    controller: "ClinicianReviewController",
    category: "Clinician Review & Exports",
    description: "Flag case with a required written reason for researcher re-inspection.",
    riskTier: "T2",
    availability: "requires_doctor",
    reversible: false,
    parameters: { reason: { type: "string", required: true } },
    examplePhrases: ["flag case motion blur on lateral"],
  },
  {
    id: "mark_case_reviewed",
    name: "mark_case_reviewed",
    controller: "ClinicianReviewController",
    category: "Clinician Review & Exports",
    description: "Mark case reviewed and proceed to Implant Sizing.",
    riskTier: "T2",
    availability: "requires_doctor",
    reversible: false,
    parameters: { note: { type: "string" } },
    examplePhrases: ["mark case reviewed and check implants"],
  },
  {
    id: "export_artifact",
    name: "export_artifact",
    controller: "ExportController",
    category: "Clinician Review & Exports",
    description: "Export report summary, PNG snapshot, metadata JSON, or QC report.",
    riskTier: "T2",
    reversible: false,
    parameters: { format: { type: "string", enum: ["summary", "png", "metadata", "qc"], required: true } },
    examplePhrases: ["export report summary", "export PNG snapshot"],
  },
  {
    id: "voice_help_or_stop",
    name: "voice_help_or_stop",
    controller: "WorkspaceContextController",
    category: "System",
    description: "Open the generated What Can I Say overlay or stop voice listening.",
    riskTier: "T0",
    reversible: false,
    parameters: { op: { type: "string", enum: ["help", "stop", "undo"], required: true } },
    examplePhrases: ["what can I say", "help", "stop listening", "undo"],
  },
];

export const ACTION_SPEC_MAP = new Map<string, VoiceActionSpec>(
  ACTION_SPECS.map((s) => [s.id, s])
);

export function generateHelpCatalog() {
  const grouped: Record<string, { id: string; tier: RiskTier; description: string; examples: string[] }[]> = {};
  for (const spec of ACTION_SPECS) {
    if (!grouped[spec.category]) grouped[spec.category] = [];
    grouped[spec.category].push({
      id: spec.id,
      tier: spec.riskTier,
      description: spec.description,
      examples: spec.examplePhrases,
    });
  }
  return grouped;
}

export function generateLLMTools() {
  return ACTION_SPECS.map((s) => {
    const properties: Record<string, any> = {};
    const required: string[] = [];
    for (const [k, rule] of Object.entries(s.parameters)) {
      properties[k] = {
        type: rule.type,
        ...(rule.enum ? { enum: rule.enum } : {}),
        ...(rule.min != null ? { minimum: rule.min } : {}),
        ...(rule.max != null ? { maximum: rule.max } : {}),
      };
      if (rule.required) required.push(k);
    }
    return {
      id: s.id,
      name: s.name,
      riskTier: s.riskTier,
      description: `${s.controller} [${s.riskTier}]: ${s.description}`,
      parameters: { type: "object", properties, ...(required.length ? { required } : {}) },
    };
  });
}
