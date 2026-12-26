/**
 * OrthoVoice 2.0 — Context-Aware NLU Parser, Dual-Mode Controller (OpenAI Realtime WebRTC + Local Engine),
 * Multi-Action Batch Execution, Coreference Resolution, & Safe Class B/C Confirmation Manager.
 */
import { api } from "../services/api";
import { ACTION_SPEC_MAP } from "./actions";
import { actionRegistry } from "./actionRegistry";
import { GeminiVoiceClient } from "./GeminiVoiceClient";
import { latencyMonitor } from "./latencyMonitor";
import { formatNumericReadback, hasSafetyNegation } from "./providers";
import { RealtimeVoiceClient } from "./RealtimeVoiceClient";
import { emitVoiceStatus } from "./voiceBus";
import { workspaceContext } from "./workspaceContext";
import { MUTATING_SPEECH_CONFIDENCE_FLOOR, normalizeClinicalVocabulary } from "./clinicalLexicon";

let _speakingHook = null;
export function registerSpeakingHook(fn) {
  _speakingHook = fn;
}

const WORD_NUMS = {
  zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5",
  six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11",
  twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", twenty: "20", twentyfive: "25",
};

export function normalizeSpeech(text) {
  let s = normalizeClinicalVocabulary(text);
  // Normalize common speech-to-text / rapid typing artifacts for cutting & units
  s = s
    .replace(/\bc\s+m\b/g, "cm")
    .replace(/\bm\s+m\b/g, "mm")
    .replace(/\bbottm\b/g, "bottom")
    .replace(/\balll\b/g, "all")
    .replace(/\bdimensuions?\b/g, "dimensions")
    .replace(/\s+and all\s*$/g, "");
  // Preserve decimal points inside numbers (e.g. 8.5); strip punctuation
  s = s.replace(/(?<!\d)\.(?!\d)|[!?]/g, " ").replace(/\s+/g, " ");
  for (const [w, d] of Object.entries(WORD_NUMS)) {
    s = s.replace(new RegExp(`\\b${w}\\b`, "g"), d);
  }
  return s.trim();
}

export function isSpeechSupported() {
  if (typeof window === "undefined") return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function needsHighConfidenceRepeat(text, confidence, ctx = workspaceContext.getSnapshot()) {
  if (typeof confidence !== "number" || confidence >= MUTATING_SPEECH_CONFIDENCE_FLOOR) return false;
  const parsed = interpretNaturalUtterance(text, ctx);
  const registryMarksMutation = parsed.steps?.some((step) => {
    const spec = ACTION_SPEC_MAP.get(step.name);
    return spec && spec.riskTier !== "T0";
  });
  // Dynamic cut previews are registered as reversible Class A viewer actions,
  // but remain state-changing and deserve the same ASR confidence safeguard.
  const clinicalMutation = /\b(cut|resection|nudge|calibrat|landmark|dictate|reveal ai|flag case|mark case|approve|save|export)\b/.test(normalizeSpeech(text));
  return Boolean(registryMarksMutation || clinicalMutation);
}

export function speak(text) {
  if (typeof window === "undefined" || !text) return;
  try {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "en-US";
    utter.rate = 1.05;
    utter.onstart = () => {
      _speakingHook?.(true);
      emitVoiceStatus({ speaking: true });
    };
    utter.onend = () => {
      _speakingHook?.(false);
      emitVoiceStatus({ speaking: false });
    };
    utter.onerror = () => {
      _speakingHook?.(false);
      emitVoiceStatus({ speaking: false });
    };
    window.speechSynthesis.speak(utter);
  } catch {
    _speakingHook?.(false);
    emitVoiceStatus({ speaking: false });
  }
}

export function stopSpeaking() {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
  _speakingHook?.(false);
  emitVoiceStatus({ speaking: false });
}

/**
 * Parse a single clause using workspace context for coreference & conversational variations.
 * Returns { steps: [{ name, params }], clarification?, control? } or null.
 */
export function parseSingleClause(clause, ctx = workspaceContext.getSnapshot()) {
  const s = normalizeSpeech(clause);
  if (!s) return null;

  if (/^(help|commands|cheat sheet|what can i say)$/.test(s)) return { control: "help" };
  if (/\b(stop listening|mic off|mute mic|end session)\b/.test(s)) return { control: "stop" };
  if (/\b(stop speaking|be quiet|cancel speech)\b/.test(s)) return { control: "stop_speaking" };
  if (/^(confirm|confirm action|yes proceed)$/.test(s)) return { control: "confirm_pending" };
  if (/^(cancel|abort|never mind)$/.test(s)) return { control: "cancel_pending" };
  if (/^(undo|undo last|revert that)$/.test(s)) return { steps: [{ name: "undo_last_action", params: {} }] };

  // Context-aware coreferences ("hide that bone", "the previous view", "make it bigger", "read it again", "explain why it is uncertain")
  if (/\b(hide|remove)\s+(that bone|this bone|it)\b/.test(s)) {
    if (!ctx.selectedBone) {
      return { clarification: "Which bone would you like to hide: femur, tibia, patella, or fibula?" };
    }
    return { steps: [{ name: "set_bone_visibility", params: { bone: ctx.selectedBone, visible: false } }] };
  }
  if (/\bshow\s+(that bone|this bone)\b/.test(s)) {
    if (!ctx.selectedBone) return { clarification: "Which bone would you like to show: femur, tibia, patella, or fibula?" };
    return { steps: [{ name: "set_bone_visibility", params: { bone: ctx.selectedBone, visible: true } }] };
  }
  if (/\b(previous view|go back to the previous view|last view)\b/.test(s)) {
    return { steps: [{ name: "set_view_preset", params: { preset: "previous" } }] };
  }
  if (/\b(make it bigger|zoom closer|closer view)\b/.test(s)) {
    return { steps: [{ name: "zoom_camera", params: { direction: "in" } }] };
  }
  if (/\b(make it smaller|zoom back|further away)\b/.test(s)) {
    return { steps: [{ name: "zoom_camera", params: { direction: "out" } }] };
  }
  if (/\b(read it again|read the value again|say that again|repeat value)\b/.test(s)) {
    if (ctx.selectedMeasurement) {
      return { steps: [{ name: "control_measurements", params: { mode: "read_one", code: ctx.selectedMeasurement } }] };
    }
    return { steps: [{ name: "control_measurements", params: { mode: "read_all" } }] };
  }
  if (/\b(explain why it is uncertain|why is it uncertain|uncertainty causes|explain uncertainty)\b/.test(s)) {
    return { steps: [{ name: "control_measurements", params: { mode: "explain_uncertainty" } }] };
  }
  if (/\b(show those lines|turn those lines on|display measurement line)\b/.test(s)) {
    if (!ctx.selectedMeasurement) {
      return { clarification: "Which measurement lines should I highlight: Knee Alignment, Femur Width, Tibia Width, Joint Space, LDFA, or MPTA?" };
    }
    return { steps: [{ name: "control_measurements", params: { mode: "highlight", code: ctx.selectedMeasurement } }] };
  }
  if (/\b(hide measurement lines|hide those lines|turn lines off)\b/.test(s)) {
    return { steps: [{ name: "control_measurements", params: { mode: "hide_lines" } }] };
  }
  if (/\b(open its details|show its details|model facts)\b/.test(s)) {
    return { steps: [{ name: "control_reconstruction", params: { action: "open_model_facts" } }] };
  }
  if (/\bcompare these two measurements\b/.test(s)) {
    return { steps: [{ name: "control_measurements", params: { mode: "compare" } }] };
  }

  // Navigation
  if (/(open|go to|show|switch to)\s+(implant|implants|implant sizing)/.test(s)) return { steps: [{ name: "navigate_page", params: { tab: "implants" } }] };
  if (/(open|go to|show|switch to)\s+(movement|movement check)/.test(s)) return { steps: [{ name: "navigate_page", params: { tab: "movement" } }] };
  if (/(open|go to|show|switch to)\s+(recovery|recovery trends)/.test(s)) return { steps: [{ name: "navigate_page", params: { tab: "recovery" } }] };
  if (/(open|go to|show|switch to)\s+(dashboard|overview|home)/.test(s)) return { steps: [{ name: "navigate_page", params: { tab: "overview" } }] };
  if (/(open|go to|show|switch to)\s+(models|validation|models and validation)/.test(s)) return { steps: [{ name: "navigate_page", params: { tab: "governance" } }] };
  if (/(open|go to|show|switch to)\s+(x ?ray|3d viewer|3d knee|imaging)/.test(s)) return { steps: [{ name: "navigate_page", params: { tab: "xray3d" } }] };

  // Full screen & Camera
  if (/\b(exit|close|leave)\s+full\s*screen\b/.test(s)) return { steps: [{ name: "set_fullscreen", params: { open: false } }] };
  if (/\b(open|enter)?\s*full\s*screen\b/.test(s)) return { steps: [{ name: "set_fullscreen", params: { open: true } }] };

  let m = s.match(/\brotate\s+(left|right|up|down)\b/);
  if (m) return { steps: [{ name: "rotate_camera", params: { direction: m[1], degrees: 15 } }] };

  if (/\bzoom\s+in\b/.test(s) && !/\b(ap|lateral|radiograph|x ?ray)\b/.test(s)) return { steps: [{ name: "zoom_camera", params: { direction: "in" } }] };
  if (/\bzoom\s+out\b/.test(s) && !/\b(ap|lateral|radiograph|x ?ray)\b/.test(s)) return { steps: [{ name: "zoom_camera", params: { direction: "out" } }] };
  if (/\b(reset view|reset camera|auto fit|auto-fit|default cam|default camera)\b/.test(s)) return { steps: [{ name: "reset_camera", params: {} }] };
  if (/\bsave cam(era)?\b/.test(s)) return { steps: [{ name: "save_camera", params: {} }] };
  if (/\b(restore|load) cam(era)?\b/.test(s)) return { steps: [{ name: "restore_camera", params: {} }] };

  if (/\b(ap|a p|front)\s+(view|camera)\b/.test(s) || /^show ap$/.test(s)) return { steps: [{ name: "set_view_preset", params: { preset: "ap" } }] };
  if (/\b(lateral|side)\s+(view|camera)\b/.test(s) || /\bshow the side\b/.test(s)) return { steps: [{ name: "set_view_preset", params: { preset: "lat" } }] };
  if (/\b(three quarter|3 4|3\/4|isometric)\s+(view|camera)\b/.test(s)) return { steps: [{ name: "set_view_preset", params: { preset: "iso" } }] };

  // Bones (match explicit "all bones" or trailing "show all" so "show all plane dimensions" never collides)
  if (/\b(show|hide)\s+(?:all\s+bones|all$|every\s+bone)\b/.test(s)) return { steps: [{ name: "set_all_bones_visibility", params: { visible: s.includes("show") } }] };
  m = s.match(/\b(show|hide|toggle)\s+(?:the\s+)?(femur|tibia|patella|fibula)\b/);
  if (m) return { steps: [{ name: "set_bone_visibility", params: { bone: m[2], visible: m[1] === "show" ? true : m[1] === "hide" ? false : undefined } }] };

  // Display & overlays
  if (/\b(show|enable|hide|disable)\s+(?:the\s+)?wireframe\b/.test(s)) return { steps: [{ name: "set_display_setting", params: { wireframe: /(show|enable)/.test(s) } }] };
  if (/\b(show|enable|display|hide|disable)\s+(?:the\s+)?(anatomical\s+)?axes\b/.test(s)) return { steps: [{ name: "set_display_setting", params: { axes: /(show|enable|display)/.test(s) } }] };
  if (/\b(show|enable|hide|disable)\s+(?:the\s+)?x ?ray planes?\b/.test(s)) return { steps: [{ name: "set_display_setting", params: { xray_planes: /(show|enable)/.test(s) } }] };
  if (/\b(light|dark)\s+(background|theme|bg)\b/.test(s)) return { steps: [{ name: "set_display_setting", params: { bg_theme: s.includes("light") ? "light" : "dark" } }] };
  m = s.match(/\b(standard|clearcoat|high|matte)\s+shading\b/);
  if (m) return { steps: [{ name: "set_display_setting", params: { shading: m[1] === "high" ? "high" : m[1] } }] };
  m = s.match(/\bbone opacity\s*(?:to)?\s*(\d+)\s*(?:percent|%)?\b/);
  if (m) return { steps: [{ name: "set_display_setting", params: { bone_opacity: Number(m[1]) > 1 ? Number(m[1]) / 100 : Number(m[1]) } }] };
  m = s.match(/\bx ?ray opacity\s*(?:to)?\s*(\d+)\s*(?:percent|%)?\b/);
  if (m) return { steps: [{ name: "set_display_setting", params: { xray_opacity: Number(m[1]) > 1 ? Number(m[1]) / 100 : Number(m[1]) } }] };
  if (/\breset visual( settings|s)?\b/.test(s)) return { steps: [{ name: "set_display_setting", params: { reset_visuals: true } }] };

  if (/\b(show|hide)\s+(?:the\s+)?landmarks\b/.test(s) && !s.includes("2d") && !s.includes("tab") && !s.includes("dock")) return { steps: [{ name: "set_planning_overlays", params: { landmarks: s.includes("show") } }] };
  if (/\b(show|hide)\s+(?:the\s+)?labels\b/.test(s)) return { steps: [{ name: "set_planning_overlays", params: { labels: s.includes("show") } }] };
  if (/\b(show|hide)\s+(?:the\s+)?uncertainty\b/.test(s)) return { steps: [{ name: "set_planning_overlays", params: { uncertainty: s.includes("show") } }] };
  if (/\bclear( illustrative)? overlays\b/.test(s)) return { steps: [{ name: "set_planning_overlays", params: { clear_all: true } }] };

  // Section plane
  if (/\breset section\b/.test(s)) return { steps: [{ name: "set_section_plane", params: { reset: true } }] };
  m = s.match(/\b(axial|coronal|sagittal)\s+(section|slice|plane)\b/);
  if (m) return { steps: [{ name: "set_section_plane", params: { visible: true, axis: { axial: "z", coronal: "y", sagittal: "x" }[m[1]] } }] };
  m = s.match(/\bsection offset\s*(?:to)?\s*(-?\d+)\b/);
  if (m) return { steps: [{ name: "set_section_plane", params: { visible: true, offset_mm: Number(m[1]) } }] };
  if (/\b(show|enable|hide|disable)\s+(?:the\s+)?section(\s+plane)?\b/.test(s)) return { steps: [{ name: "set_section_plane", params: { visible: /(show|enable)/.test(s) } }] };

  // Radiograph controls
  if (/\b(open|focus|switch to)\s+(the\s+)?ap\s+(image|view|radiograph)\b/.test(s)) return { steps: [{ name: "control_radiograph", params: { view: "AP" } }] };
  if (/\b(open|focus|switch to)\s+(the\s+)?(lateral|side)\s+(image|view|radiograph)\b/.test(s)) return { steps: [{ name: "control_radiograph", params: { view: "LATERAL" } }] };
  if (/\bzoom (in|out)\s+(ap|lateral|radiograph|x ?ray)\b/.test(s) || /\b(ap|lateral|radiograph)\s+zoom\s+(in|out)\b/.test(s)) {
    const dir = s.includes("out") ? -0.25 : 0.25;
    const view = s.includes("ap") ? "AP" : s.includes("lateral") ? "LATERAL" : "both";
    return { steps: [{ name: "control_radiograph", params: { view, zoom_delta: dir } }] };
  }
  if (/\bpan\s+(left|right|up|down)\b/.test(s)) {
    const dx = s.includes("left") ? -24 : s.includes("right") ? 24 : 0;
    const dy = s.includes("up") ? -24 : s.includes("down") ? 24 : 0;
    return { steps: [{ name: "control_radiograph", params: { pan_dx: dx, pan_dy: dy } }] };
  }
  if (/\breset (image|radiograph)\b/.test(s)) return { steps: [{ name: "control_radiograph", params: { zoom_reset: true } }] };
  if (/\b(contrast enhancement|enhance contrast|contrast plus)\b/.test(s)) return { steps: [{ name: "control_radiograph", params: { contrast: true } }] };
  if (/\b(invert grayscale|invert image)\b/.test(s)) return { steps: [{ name: "control_radiograph", params: { invert: true } }] };
  if (/\bcompare original\b/.test(s)) return { steps: [{ name: "control_radiograph", params: { compare_original: true } }] };
  if (/\b(show|hide)\s+2d landmarks\b/.test(s)) return { steps: [{ name: "control_radiograph", params: { landmarks_2d: s.includes("show") } }] };
  if (/\b(show|hide)\s+(segmentation|seg)\b/.test(s)) return { steps: [{ name: "control_radiograph", params: { seg_boxes: s.includes("show") } }] };
  if (/\b(display|show|read)\s+dicom metadata\b/.test(s)) return { steps: [{ name: "control_radiograph", params: { dicom_meta: true } }] };
  if (/\b(read|check)\s+calibration\b/.test(s)) return { steps: [{ name: "control_radiograph", params: { read_calibration: true } }] };
  if (/\b(read|check)\s+(image )?quality warnings?\b/.test(s)) return { steps: [{ name: "control_radiograph", params: { read_qc: true } }] };

  // --- Dynamic 3D Cutting-Plane Engine Commands (Distinguishing position vs orientation, distance vs angle, single vs multi-plane) ---
  if (/\b(reset|clear|remove)\s+all\s+(?:cutting\s+planes?|3d\s+cuts|cuts)\b/.test(s)) {
    return { steps: [{ name: "resetAllCutPlanes", params: {} }] };
  }

  // Show cutting-plane / all dimensions & parameters
  if (/\b(?:show|read|get)\s+(?:all\s+)?(?:cutting[- ]plane|plane)\s+dimensions\b|\b(?:in detail|detailed).*(dimensions|measurements)\b|\b(?:all|full)\s+(dimensions|sizes)\b|\bdimensions\s+in\s+detail\b/.test(s)) {
    return { steps: [{ name: "getCutPlaneDimensions", params: {} }] };
  }
  if (/\b(?:get|read)\s+(?:cutting\s+)?plane\s+parameters\b/.test(s)) {
    return { steps: [{ name: "getCutPlaneParameters", params: {} }] };
  }

  // Hide / Show / Remove / Select specific plane by ordinal ("second plane", "first plane", "plane 2")
  m = s.match(/\b(hide|show|select|remove|delete)\s+(?:the\s+)?(first|second|third|last|plane\s*\d+|\d+(?:st|nd|rd|th)?)\s*plane\b|\b(hide|show|select|remove|delete)\s+plane\s*(\d+)\b/);
  if (m) {
    const act = m[1] || m[3];
    const refMap = { first: "1", second: "2", third: "3", last: "last" };
    const token = (m[2] || m[4] || "").trim().toLowerCase();
    const planeRef = refMap[token] || token.replace(/\D/g, "") || "1";
    if (act === "remove" || act === "delete") {
      return { steps: [{ name: "removeCutPlane", params: { plane_ref: planeRef } }] };
    }
    if (act === "hide" || act === "show") {
      return { steps: [{ name: "selectCutTarget", params: { plane_ref: planeRef, visible: act === "show" } }] };
    }
    return { steps: [{ name: "selectCutTarget", params: { plane_ref: planeRef } }] };
  }

  // Parallel & Duplicate plane creation
  m = s.match(/\b(?:two|2)\s+parallel\s+(?:cutting\s+)?planes?\s+(?:separated\s+by|apart\s+by|at)?\s*(-?\d+(?:\.\d+)?)\s*(cm|centimeters?|mm|millimeters?)?\b/);
  if (m) {
    const val = parseFloat(m[1]);
    const mm = (m[2] || "mm").startsWith("c") ? val * 10 : val;
    return { steps: [{ name: "createCutPlane", params: { direction: "horizontal", parallel_count: 2, separation_mm: mm } }] };
  }
  m = s.match(/\b(?:create\s+another|duplicate|add\s+another)\s+(?:cutting\s+)?plane(?:\s*(-?\d+(?:\.\d+)?)\s*(cm|centimeters?|mm|millimeters?)?\s*(?:away)?)?\b/);
  if (m) {
    const val = m[1] !== undefined ? parseFloat(m[1]) : 15;
    const mm = (m[2] || "mm").startsWith("c") ? val * 10 : val;
    return { steps: [{ name: "duplicateCutPlane", params: { separation_mm: mm } }] };
  }

  // Resize plane width / height
  m = s.match(/\b(?:increase|decrease|set|resize|change)?\s*(?:the\s+)?plane\s+(width|height)\s*(?:to)?\s*(-?\d+(?:\.\d+)?)\s*(cm|centimeters?|mm|millimeters?)?\b/);
  if (m) {
    const val = parseFloat(m[2]);
    const mm = (m[3] || "mm").startsWith("c") ? val * 10 : val;
    return { steps: [{ name: "updateCutPlaneDimensions", params: m[1] === "width" ? { width_mm: mm } : { height_mm: mm } }] };
  }

  // Translate existing cutting plane ("move the cutting plane 15 mm toward the anterior side", "move the plane 10 mm anteriorly", "move the cut 10 mm toward the bottom")
  m = s.match(/\b(?:move|shift|translate)\s+(?:the\s+)?(?:existing\s+)?(?:cutting\s+|cut\s+)?plane(?:\s+by)?\s+(-?\d+(?:\.\d+)?)\s*(cm|centimeters?|mm|millimeters?)?\s*(?:toward(?:s)?\s+(?:the\s+)?)?(anteriorly|posteriorly|anterior|posterior|left|right|bottom|top|superior|inferior|medial|lateral|front|back|up|down)(?:\s+side)?\b/);
  if (m) {
    const val = parseFloat(m[1]);
    const mm = (m[2] || "mm").startsWith("c") ? val * 10 : val;
    const dirNorm = { anteriorly: "anterior", posteriorly: "posterior", front: "anterior", back: "posterior", up: "top", down: "bottom" }[m[3]] || m[3];
    return { steps: [{ name: "updateCutPlanePosition", params: { toward_direction: dirNorm, distance_mm: mm } }] };
  }
  m = s.match(/\b(?:move|shift|translate)\s+(?:the\s+)?(?:cut|plane)\s+(-?\d+(?:\.\d+)?)\s*(cm|centimeters?|mm|millimeters?)?\s*(?:toward(?:s)?\s+(?:the\s+)?)?(anteriorly|posteriorly|anterior|posterior|left|right|bottom|top|superior|inferior|medial|lateral|front|back)\b/);
  if (m) {
    const val = parseFloat(m[1]);
    const mm = (m[2] || "mm").startsWith("c") ? val * 10 : val;
    const dirNorm = { anteriorly: "anterior", posteriorly: "posterior", front: "anterior", back: "posterior" }[m[3]] || m[3];
    return { steps: [{ name: "updateCutPlanePosition", params: { toward_direction: dirNorm, distance_mm: mm } }] };
  }

  // Rotate existing cutting plane ("rotate the existing plane roll 20 degrees", "rotate the plane 20 degrees clockwise")
  m = s.match(/\b(?:rotate|turn|tilt)\s+(?:the\s+)?(?:existing\s+)?(?:cutting\s+)?plane\s+(?:(yaw|pitch|roll)\s*(?:by|to)?\s*(-?\d+(?:\.\d+)?)|(-?\d+(?:\.\d+)?)\s*(?:degrees?|deg)?\s*(clockwise|counterclockwise|yaw|pitch|roll)?)\b/);
  if (m) {
    const axis = (m[1] || m[4] || "clockwise").toLowerCase();
    const deg = parseFloat(m[2] ?? m[3]);
    if (axis === "yaw") return { steps: [{ name: "updateCutPlaneRotation", params: { delta_yaw_deg: deg } }] };
    if (axis === "pitch") return { steps: [{ name: "updateCutPlaneRotation", params: { delta_pitch_deg: deg } }] };
    if (axis === "roll") return { steps: [{ name: "updateCutPlaneRotation", params: { delta_roll_deg: deg } }] };
    if (axis === "clockwise") return { steps: [{ name: "updateCutPlaneRotation", params: { delta_roll_deg: -deg } }] };
    return { steps: [{ name: "updateCutPlaneRotation", params: { delta_roll_deg: deg } }] };
  }

  // Explicit horizontal / vertical / oblique with YPR / directional offset + tilt cuts
  if (/\b(?:make|create)\s+(?:a|an)\s+(horizontal|vertical)\s+cut(?:\s+from\s+(?:the\s+)?(left|right|bottom|top|anterior|posterior))?\b/.test(s)) {
    const hm = s.match(/\b(?:make|create)\s+(?:a|an)\s+(horizontal|vertical)\s+cut(?:\s+from\s+(?:the\s+)?(left|right|bottom|top|anterior|posterior))?\b/);
    const dir = hm[2] || hm[1];
    return { steps: [{ name: "createCutPlane", params: { direction: dir, offset_mm: 0 } }] };
  }

  if (/\b(cut|slice|trim|resect|oblique|angled|tilt|from\s+(?:the\s+)?(?:left|right|bottom|top|anterior|posterior|medial|lateral|proximal|distal|front|back))\b/.test(s)) {
    const yawM = s.match(/\byaw\s*(?:of|to|at)?\s*(-?\d+(?:\.\d+)?)\b/);
    const pitchM = s.match(/\bpitch\s*(?:of|to|at)?\s*(-?\d+(?:\.\d+)?)\b/);
    const rollM = s.match(/\broll\s*(?:of|to|at)?\s*(-?\d+(?:\.\d+)?)\b/);
    const tiltM = s.match(/\b(?:tilted?|tilt)\s*(?:by|at|of)?\s*(-?\d+(?:\.\d+)?)\s*(?:degrees?|deg)?\b/);

    const dirRx = /\b(?:from\s+)?(?:the\s+)?(left|right|bottom|lower|inferior|top|upper|superior|front|anterior|back|posterior|medial|lateral|proximal|distal)(?:\s+side)?(?:\s*(?:by|at|of)?\s*(-?\d+(?:\.\d+)?)\s*(cm|centimeters?|centimetres?|mm|millimeters?|millimetres?))?/g;
    const cuts = [];
    let dm;
    while ((dm = dirRx.exec(s)) !== null) {
      let offMm = 0;
      if (dm[2] !== undefined) {
        const val = parseFloat(dm[2]);
        const unit = (dm[3] || "mm").toLowerCase();
        offMm = unit.startsWith("c") ? val * 10 : val;
      }
      cuts.push({
        direction: dm[1],
        offset_mm: offMm,
        ...(tiltM ? { tilt_deg: parseFloat(tiltM[1]) } : {}),
        ...(yawM ? { yaw_deg: parseFloat(yawM[1]) } : {}),
        ...(pitchM ? { pitch_deg: parseFloat(pitchM[1]) } : {}),
        ...(rollM ? { roll_deg: parseFloat(rollM[1]) } : {}),
      });
    }
    if (cuts.length > 0) {
      return { steps: cuts.map((c) => ({ name: "createCutPlane", params: c })) };
    }
    if (yawM || pitchM || rollM) {
      return {
        steps: [
          {
            name: "createCutPlane",
            params: {
              direction: "oblique",
              yaw_deg: yawM ? parseFloat(yawM[1]) : 0,
              pitch_deg: pitchM ? parseFloat(pitchM[1]) : 0,
              roll_deg: rollM ? parseFloat(rollM[1]) : 0,
            },
          },
        ],
      };
    }
    // Ambiguous bare angle ("Cut at 30 degrees") without reference axis or plane -> ask clarification cleanly
    const bareAng = s.match(/\b(-?\d+(?:\.\d+)?)\s*(?:degrees?|deg)\b/);
    if (bareAng) {
      return {
        clarification: `Which reference axis (yaw, pitch, or roll) or anatomical direction should the ${bareAng[1]}° cut angle be measured from?`,
      };
    }
  }
  if (/\b(open|show)\s+cut\s+planning\b/.test(s)) return { steps: [{ name: "control_cut_planning", params: { op: "open" } }] };
  if (/\bclose\s+cut\s+planning\b/.test(s)) return { steps: [{ name: "control_cut_planning", params: { op: "close" } }] };
  if (/\bshow\s+(the\s+)?(femoral and tibial|both|cut)\s+planes?\b/.test(s)) return { steps: [{ name: "control_cut_planning", params: { op: "show_both" } }] };
  if (/\bhide\s+(the\s+)?(both|cut)\s+planes?\b/.test(s)) return { steps: [{ name: "control_cut_planning", params: { op: "hide_both" } }] };
  if (/\b(show|hide|select)\s+femoral\s+plane\b/.test(s)) {
    const op = s.includes("hide") ? "hide_femoral" : s.includes("select") ? "select_femoral" : "show_femoral";
    return { steps: [{ name: "control_cut_planning", params: { op } }] };
  }
  if (/\b(show|hide|select)\s+tibial\s+plane\b/.test(s)) {
    const op = s.includes("hide") ? "hide_tibial" : s.includes("select") ? "select_tibial" : "show_tibial";
    return { steps: [{ name: "control_cut_planning", params: { op } }] };
  }
  if (/\bread( the)? current( preview)? parameters\b/.test(s)) return { steps: [{ name: "control_cut_planning", params: { op: "read" } }] };
  if (/\bcompare( original and modified)? preview\b/.test(s)) return { steps: [{ name: "control_cut_planning", params: { op: "compare" } }] };
  if (/\b(undo|redo|reset|save|restore) (cut |preview )?(configuration|preview|cuts)\b/.test(s)) {
    const op = s.includes("undo") ? "undo" : s.includes("redo") ? "redo" : s.includes("save") ? "save" : s.includes("restore") ? "restore" : "reset";
    return { steps: [{ name: "update_cut_preview_param", params: { op } }] };
  }
  m = s.match(/(?:cut\s+)?(?:femoral|femur)\s+(?:preview\s+)?(?:cut|resection)?\s*(?:depth)?\s*(?:to|at)?\s*(-?\d+(?:\.\d+)?)\s*(cm|centimeters?|millimeters|millimetres|mm)?\b/);
  if (m && !s.includes("angle") && !s.includes("valgus")) {
    const v = parseFloat(m[1]);
    return { steps: [{ name: "update_cut_preview_param", params: { op: "set_param", field: "femoralCutMm", value: m[2]?.startsWith("c") ? v * 10 : v } }] };
  }
  m = s.match(/(?:cut\s+)?(?:tibial|tibia)\s+(?:preview\s+)?(?:cut|resection)?\s*(?:depth)?\s*(?:to|at)?\s*(-?\d+(?:\.\d+)?)\s*(cm|centimeters?|millimeters|millimetres|mm)?\b/);
  if (m && !s.includes("slope")) {
    const v = parseFloat(m[1]);
    return { steps: [{ name: "update_cut_preview_param", params: { op: "set_param", field: "tibialCutMm", value: m[2]?.startsWith("c") ? v * 10 : v } }] };
  }
  m = s.match(/femoral\s+(?:preview\s+)?(?:valgus\s+)?angle\s*(?:to|at)?\s*(-?\d+(?:\.\d+)?)\s*(?:degrees|deg)?\b/);
  if (m) {
    return { steps: [{ name: "update_cut_preview_param", params: { op: "set_param", field: "femoralValgusDeg", value: parseFloat(m[1]) } }] };
  }
  m = s.match(/tibial\s+(?:preview\s+)?slope\s*(?:to|at)?\s*(-?\d+(?:\.\d+)?)\s*(?:degrees|deg)?\b/);
  if (m) {
    return { steps: [{ name: "update_cut_preview_param", params: { op: "set_param", field: "tibialSlopeDeg", value: parseFloat(m[1]) } }] };
  }

  // Pointerless X-Ray & 3D Knee Controls (Phase 8.1)
  if (/\b(enter|enable|show|toggle|exit|disable)\s+focus\s+mode\b|\bfocus\s+mode\s+(on|off)\b/.test(s)) {
    const off = /\b(exit|disable|off)\b/.test(s);
    const on = /\b(enter|enable|show|on)\b/.test(s);
    return { steps: [{ name: "toggle_focus_mode", params: on ? { enabled: true } : off ? { enabled: false } : {} }] };
  }
  if (/\b(open|show|switch to)\s+(measurements|landmarks|details)(\s+tab|\s+dock)?\b/.test(s)) {
    const tab = s.includes("landmarks") ? "landmarks" : s.includes("details") ? "details" : "measurements";
    return { steps: [{ name: "switch_dock_tab", params: { tab } }] };
  }
  m = s.match(/\b(?:select|inspect)\s+(?:landmark\s+)?(fsp|fdc|mfc|lfc|afc|pmc|tpc|mtp|ltp|tsd)\b/);
  if (m) return { steps: [{ name: "select_landmark", params: { code: m[1].toUpperCase() } }] };

  m = s.match(/\b(?:nudge|move)\s+(?:(fsp|fdc|mfc|lfc|afc|pmc|tpc|mtp|ltp|tsd)\s+)?([xyz])\s+(plus|minus|\+|-|up|down|left|right)?\s*(\d+(?:\.\d+)?)\s*(?:mm|millimeters?|millimetres?)?\b/);
  if (m) {
    const dirWord = m[3] || "plus";
    const neg = dirWord === "minus" || dirWord === "-" || dirWord === "left" || dirWord === "down";
    const val = parseFloat(m[4]) * (neg ? -1 : 1);
    return { steps: [{ name: "nudge_landmark", params: { ...(m[1] ? { code: m[1].toUpperCase() } : {}), axis: m[2], delta_mm: val } }] };
  }

  m = s.match(/\bmove\s+crosshair\s+(left|right|up|down)\s+(\d+(?:\.\d+)?)\s*(?:px|pixels?)?\b/);
  if (m) return { steps: [{ name: "move_calibration_crosshair", params: { direction: m[1], pixels: parseFloat(m[2]) } }] };
  if (/\bmark\s+(?:calibration\s+)?point\b/.test(s)) return { steps: [{ name: "mark_calibration_point", params: {} }] };
  m = s.match(/\b(?:complete|apply)\s+calibration\s+(\d+(?:\.\d+)?)\s*(?:mm|millimeters?|millimetres?)?\b/);
  if (m) return { steps: [{ name: "complete_calibration", params: { known_mm: parseFloat(m[1]) } }] };
  m = s.match(/\bset\s+(ap|lateral|lat)\s+zoom\s+(?:to\s+)?(\d+(?:\.\d+)?)\b/);
  if (m) return { steps: [{ name: "control_radiograph", params: { view: m[1] === "ap" ? "AP" : "LATERAL", zoom_level: parseFloat(m[2]) } }] };

  m = s.match(/\b(?:dictate|set)\s+(?:review\s+)?note\s+(.+)$/);
  if (m) return { steps: [{ name: "dictate_review_note", params: { note: m[1].trim() } }] };
  if (/\breveal\s+ai(?:\s+suggestions|\s+baseline)?\b/.test(s)) return { steps: [{ name: "reveal_ai", params: {} }] };
  m = s.match(/\bflag\s+case(?:\s+(?:with reason|for|as))?\s*(.*)$/);
  if (m && s.startsWith("flag case")) {
    const rsn = m[1]?.trim() || "Clinician voice flag — verification needed";
    return { steps: [{ name: "flag_case", params: { reason: rsn } }] };
  }
  if (/\bmark\s+case\s+reviewed\b|\bmark\s+reviewed\s+and\s+check\s+implants\b/.test(s)) {
    return { steps: [{ name: "mark_case_reviewed", params: {} }] };
  }

  // Landmarks & Measurements
  if (/\bcompare ai and reviewer landmarks\b/.test(s)) return { steps: [{ name: "control_landmarks", params: { mode: "compare_ai_reviewer" } }] };
  if (/\bundo landmark\b/.test(s)) return { steps: [{ name: "control_landmarks", params: { mode: "undo" } }] };
  if (/\bredo landmark\b/.test(s)) return { steps: [{ name: "control_landmarks", params: { mode: "redo" } }] };
  m = s.match(/\b(read|open editor for)\s+landmark\s+([a-z]{3})\b/);
  if (m) return { steps: [{ name: "control_landmarks", params: { mode: m[1] === "read" ? "read" : "open_editor", landmark_code: m[2].toUpperCase() } }] };

  if (/\b(in detail|detailed).*(dimensions|measurements)\b|\b(all|full)\s+(dimensions|sizes)\b|\bdimensions\s+in\s+detail\b/.test(s)) {
    return { steps: [{ name: "control_measurements", params: { mode: "read_all_detailed" } }] };
  }
  if (/\bread( all| available)? measurements\b/.test(s)) return { steps: [{ name: "control_measurements", params: { mode: "read_all" } }] };
  const mMap = [
    ["KNEE_ALIGNMENT", /\b(knee alignment|alignment)\b/],
    ["FEMUR_DEPTH", /\b(femur depth|femoral depth)\b/],
    ["FEMUR_WIDTH", /\b(femur width|femoral width)\b/],
    ["TIBIA_WIDTH", /\b(tibia width|tibial width)\b/],
    ["JOINT_SPACE", /\bjoint[- ]space\b/],
    ["LDFA", /\b(ldfa|l d f a)\b/],
    ["MPTA", /\b(mpta|m p t a)\b/],
  ];
  for (const [code, rx] of mMap) {
    if (rx.test(s)) {
      const mode = s.includes("explain") ? "explain" : (s.includes("display") || s.includes("show") || s.includes("highlight")) ? "highlight" : "read_one";
      return { steps: [{ name: "control_measurements", params: { mode, code } }] };
    }
  }

  // Suggestions & Review & Implants & Reports
  if (/\b(open )?(suggestions|details|decision log)\b/.test(s)) {
    const tab = s.includes("details") ? "details" : s.includes("log") ? "log" : "suggestions";
    return { steps: [{ name: "control_suggestions", params: { op: "tab", tab } }] };
  }
  if (/\bread unresolved suggestions\b/.test(s)) return { steps: [{ name: "control_suggestions", params: { op: "read_unresolved" } }] };
  if (/\bfilter\s+(warning|attention|info)\b/.test(s)) {
    const sev = s.includes("warning") ? "warning" : s.includes("attention") ? "attention" : "info";
    return { steps: [{ name: "control_suggestions", params: { op: "filter", severity: sev } }] };
  }
  if (/\bexplain( a)? suggestion\b/.test(s)) return { steps: [{ name: "control_suggestions", params: { op: "explain" } }] };
  if (/\b(open|toggle) review first\b/.test(s)) return { steps: [{ name: "control_suggestions", params: { op: "toggle_review_first" } }] };
  if (/\breveal ai\b/.test(s)) return { steps: [{ name: "control_suggestions", params: { op: "reveal_ai" } }] };

  if (/\b(read available implant|read top match|read implant)\b/.test(s)) return { steps: [{ name: "control_implants", params: { mode: "read_candidates" } }] };
  if (/\bread (catalogue|provenance)\b/.test(s)) return { steps: [{ name: "control_implants", params: { mode: "read_provenance" } }] };
  if (/\bread compatibility\b/.test(s)) return { steps: [{ name: "control_implants", params: { mode: "read_warnings" } }] };
  if (/\b(save|approve) (research candidate|implant|size)\b/.test(s)) return { steps: [{ name: "save_research_candidate", params: {} }] };
  if (/\b(mark case reviewed|sign off case)\b/.test(s)) return { steps: [{ name: "submit_case_review", params: { op: "signoff_reviewed" } }] };
  if (/\bflag (issue|case)\b/.test(s)) return { steps: [{ name: "submit_case_review", params: { op: "flag_case" } }] };
  if (/\bread review status\b/.test(s)) return { steps: [{ name: "submit_case_review", params: { op: "read_status" } }] };

  if (/\b(export report|open summary|export summary)\b/.test(s)) return { steps: [{ name: "open_summary_report", params: {} }] };
  if (/\bexport (png|screenshot)\b/.test(s)) return { steps: [{ name: "export_artifact", params: { format: "png" } }] };
  if (/\bexport metadata\b/.test(s)) return { steps: [{ name: "export_artifact", params: { format: "metadata" } }] };
  if (/\bexport (quality|qc) report\b/.test(s)) return { steps: [{ name: "export_artifact", params: { format: "quality_report" } }] };

  return null;
}

/**
 * Multi-action & context-aware NLU interpreter.
 */
export function interpretNaturalUtterance(rawText, ctx = workspaceContext.getSnapshot()) {
  const rawLower = String(rawText || "")
    .toLowerCase()
    .trim()
    .replace(/\s+and\s+all+\s*$/g, "")
    // Keep comma-separated plane modifiers attached to their cutting clause
    .replace(/,\s+(?=(?:tilted?|yaw|pitch|roll|separated|toward)\b)/g, " ");
  if (!rawLower) return { steps: [] };

  // Special compound phrases containing "and" that must NOT split naively
  if (/show (the )?(femoral and tibial|both) planes/.test(rawLower) || /compare original/.test(rawLower)) {
    const single = parseSingleClause(rawLower, ctx);
    if (single) return single;
  }

  const clauses = rawLower
    .split(/\s*(?:,|;|\band then\b|\bthen\b|\band\b)\s*/)
    .map((c) => normalizeSpeech(c))
    .filter(Boolean);
  const steps = [];
  const unresolved = [];

  for (const c of clauses) {
    const res = parseSingleClause(c, ctx);
    if (!res) {
      unresolved.push(c);
      continue;
    }
    if (res.control || res.clarification) return res;
    if (res.steps) steps.push(...res.steps);
  }

  return { steps, unresolved };
}

export class OrthoVoice2Controller {
  constructor(onStateChange) {
    this.onStateChange = onStateChange;
    this.realtimeClient = null;
    this.geminiClient = null;
    this.recognition = null;
    this.transport = "disconnected"; // disconnected | gemini_direct | webrtc_realtime | local_fallback
    this.modelName = "";
    this.sessionId = "";
    this.connectionState = "disconnected";
    this.listening = false;
    this.paused = false;
    this.speakingActive = false;
    this.speakFeedback = true;
    this.pendingAction = null;
    this.historyTranscript = [];
    // Monotonic turn id prevents a late cloud response from acting after the
    // browser fast lane has already understood and executed the command.
    this.geminiTurnGeneration = 0;
    registerSpeakingHook((isSp) => {
      this.speakingActive = isSp;
      this.geminiClient?.setSpeakingMuted(isSp);
    });
  }

  _emit(patch) {
    this.onStateChange?.(patch);
    emitVoiceStatus(patch);
  }

  _addTranscript(role, text, interim = false) {
    if (!text) return;
    if (!interim) {
      this.historyTranscript = [...this.historyTranscript.slice(-15), { role, text, ts: Date.now() }];
    }
    this._emit({
      lastUserTranscript: role === "user" ? text : undefined,
      lastAssistantTranscript: role === "assistant" ? text : undefined,
      transcripts: this.historyTranscript,
    });
  }

  async startSession() {
    this._emit({ connectionState: "connecting", error: "" });
    this.realtimeClient = new RealtimeVoiceClient({
      onStateChange: (st) => {
        this.connectionState = st.connectionState;
        this._emit(st);
      },
      onTranscript: ({ role, text, interim }) => this._addTranscript(role, text, interim),
      onFunctionResult: (res) => {
        this._emit({
          lastResult: res,
          pendingConfirmation: res.status === "confirmation_required" ? res : null,
          activeAction: "",
        });
      },
    });

    const conn = await this.realtimeClient.connect();
    this.sessionId = conn.sessionId || "";

    if (conn.transport === "gemini_direct") {
      this.transport = "gemini_direct";
      this.modelName = conn.model || "gemini-3.1-flash-lite";
      this.geminiClient = new GeminiVoiceClient({
        onStateChange: (st) => {
          this.connectionState = st.connectionState;
          this._emit(st);
        },
        onLevel: (lvl) => this._emit({ micLevel: lvl }),
        onError: (msg) => this._emit({ error: msg }),
        onAudioUtterance: ({ audioBase64, mimeType }) => {
          this._handleGeminiTurn({ audioBase64, mimeType });
        },
      });
      try {
        await this.geminiClient.connect();
        this.listening = true;
        this._emit({
          transport: "gemini_direct",
          model: this.modelName,
          connectionState: "listening",
          sessionId: this.sessionId,
          micActive: true,
          fallbackReason: "",
          error: "",
        });
        // Parallel local fast-lane: if browser SpeechRecognition works offline/online silently,
        // execute simple local commands in <20ms and cancel redundant Gemini audio uploads.
        if (isSpeechSupported()) {
          this._startSilentSpeechFastLane();
        }
      } catch (err) {
        // Still allow Gemini NLU text commands cleanly even if microphone hardware/permission is absent
        this.listening = false;
        this._emit({
          transport: "gemini_direct",
          model: this.modelName,
          connectionState: "ready",
          sessionId: this.sessionId,
          micActive: false,
          error: err?.message || "Microphone unavailable — use text box or check permissions.",
        });
      }
      return conn;
    }

    if (conn.transport === "webrtc_realtime") {
      this.transport = "webrtc_realtime";
      this.listening = true;
      this._emit({ transport: "webrtc_realtime", connectionState: "ready", sessionId: conn.sessionId });
      return conn;
    }

    if (conn.transport === "mic_denied") {
      this.transport = "disconnected";
      this._emit({ transport: "disconnected", connectionState: "disconnected", error: conn.reason, micDenied: true });
      return conn;
    }

    // Fallback cleanly to local SpeechRecognition + text input via the same actionRegistry
    this.transport = "local_fallback";
    this.connectionState = "ready";
    this._emit({
      transport: "local_fallback",
      connectionState: "ready",
      sessionId: conn.sessionId,
      fallbackReason: conn.reason,
    });
    if (isSpeechSupported()) {
      this._startLocalSpeech();
    }
    return { transport: "local_fallback", sessionId: conn.sessionId, reason: conn.reason };
  }

  async _handleGeminiTurn({ text, audioBase64, mimeType }) {
    const turnGeneration = ++this.geminiTurnGeneration;
    const t0 = performance.now();
    this._emit({
      connectionState: "understanding",
      lastUserTranscript: text || "Audio command → Gemini",
      error: "",
    });
    try {
      const res = await api.sendGeminiVoiceTurn({
        session_id: this.sessionId,
        text: text || null,
        audio_base64: audioBase64 || null,
        audio_mime_type: mimeType || "audio/webm",
        context: workspaceContext.getSnapshot(),
        tools: actionRegistry.getRealtimeToolDefinitions(),
        history: this.historyTranscript.slice(-4).map((h) => ({ role: h.role, text: h.text })),
      });
      // Audio upload and cloud inference are asynchronous. Do not let an old
      // response execute a second (or different) action after a newer final
      // transcript has taken ownership of the turn.
      if (turnGeneration !== this.geminiTurnGeneration) {
        return { success: false, status: "superseded", message: "Superseded by a newer voice command." };
      }
      const intentDone = performance.now();
      const calls = res.function_calls || [];

      if (calls.length > 0) {
        const steps = calls.map((c) => ({ name: c.name, params: c.args || {} }));
        this._emit({ connectionState: "executing", activeAction: steps.map((s) => s.name).join(" → ") });
        const batch = await actionRegistry.executeBatch(steps, {
          transport: "gemini_direct",
          timingMarks: { speechEnd: t0, intentDone },
        });
        if (batch.status === "confirmation_required") {
          const last = batch.results[batch.results.length - 1];
          this.pendingAction = last.proposed_change;
          this._addTranscript("assistant", last.message);
          this._emit({
            connectionState: "confirmation_required",
            pendingConfirmation: last,
            lastResult: last,
            activeAction: "",
          });
          if (this.speakFeedback) speak(last.message);
          return batch;
        }
        const reply = batch.message || res.spoken_reply || "Action completed.";
        this._addTranscript("assistant", reply);
        this._emit({
          connectionState: this.listening && !this.paused ? "listening" : batch.status,
          lastResult: batch.results[batch.results.length - 1],
          activeAction: "",
          error: batch.success ? "" : reply,
        });
        if (this.speakFeedback) speak(reply);
        return batch;
      }

      const textReply = res.spoken_reply || "Ready for registered workspace commands.";
      this._addTranscript("assistant", textReply);
      this._emit({
        connectionState: this.listening && !this.paused ? "listening" : "completed",
        activeAction: "",
      });
      if (this.speakFeedback) speak(textReply);
      return { success: true, message: textReply };
    } catch (err) {
      const msg = err?.message || "Gemini voice turn failed.";
      this._emit({ connectionState: "failed", error: msg, activeAction: "" });
      return { success: false, message: msg };
    }
  }

  _startSilentSpeechFastLane() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";
    let disabledByNetwork = false;
    rec.onresult = (ev) => {
      if (this.paused || this.speakingActive) return;
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const res = ev.results[i];
        const txt = res[0]?.transcript || "";
        if (res.isFinal) {
          if (needsHighConfidenceRepeat(txt, res[0]?.confidence)) {
            this._requestClearerCommand();
            continue;
          }
          const quick = interpretNaturalUtterance(txt, workspaceContext.getSnapshot());
          if (quick?.steps?.length && (!quick.unresolved || quick.unresolved.length === 0)) {
            // Invalidate an audio turn that may already be in flight before
            // executing the deterministic parse.
            this.geminiTurnGeneration += 1;
            this.geminiClient?.cancelCurrentUtterance();
            this.executeText(txt);
          }
        } else {
          interim += txt;
        }
      }
      if (interim.trim()) {
        this._emit({ lastUserTranscript: `${interim.trim()} ...` });
      }
    };
    rec.onerror = (err) => {
      if (err?.error === "network" || err?.error === "service-not-allowed") {
        // Silently fall back exclusively to GeminiVoiceClient MediaRecorder VAD with zero red banner
        disabledByNetwork = true;
        try { rec.stop(); } catch {}
        this.recognition = null;
      }
    };
    rec.onend = () => {
      if (!disabledByNetwork && this.listening && !this.paused && this.transport === "gemini_direct") {
        try { rec.start(); } catch {}
      }
    };
    this.recognition = rec;
    try { rec.start(); } catch {}
  }

  startPushToTalk() {
    this.geminiClient?.startPushToTalk();
  }

  stopPushToTalk() {
    this.geminiClient?.stopPushToTalk();
  }

  _startLocalSpeech() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";
    rec.onstart = () => {
      this.listening = true;
      this._emit({ connectionState: "listening", micActive: true });
    };
    rec.onresult = (ev) => {
      if (this.paused || this.speakingActive) return;
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const res = ev.results[i];
        const txt = res[0]?.transcript || "";
        if (res.isFinal) {
          if (needsHighConfidenceRepeat(txt, res[0]?.confidence)) {
            this._requestClearerCommand();
            continue;
          }
          this.executeText(txt);
        } else {
          interim += txt;
        }
      }
      if (interim.trim()) {
        this._emit({ lastUserTranscript: `${interim.trim()} ...` });
      }
    };
    rec.onerror = (err) => {
      if (err?.error === "no-speech" || err?.error === "aborted") return;
      if (err?.error === "network") {
        this._emit({ error: "Browser Web Speech unavailable offline — switch to Gemini session or type command below." });
        return;
      }
      this._emit({ error: err?.error === "not-allowed" ? "Microphone permission denied." : `Mic notice: ${err?.error}` });
    };
    rec.onend = () => {
      if (this.listening && !this.paused && this.transport === "local_fallback") {
        try { rec.start(); } catch {}
      }
    };
    this.recognition = rec;
    try { rec.start(); } catch {}
  }

  _requestClearerCommand() {
    const message = "I did not hear that change clearly. Please repeat the command.";
    this._addTranscript("assistant", message);
    this._emit({ connectionState: "listening", activeAction: "", error: "" });
    if (this.speakFeedback) speak(message);
  }

  async confirmPending(confirmed, customReason = "") {
    const p = this.pendingAction;
    if (!p) return null;
    this.pendingAction = null;
    this._emit({ pendingConfirmation: null });
    if (!confirmed) {
      const msg = `Cancelled ${p.action}.`;
      this._addTranscript("assistant", msg);
      if (this.speakFeedback) speak(msg);
      return null;
    }
    this._emit({ connectionState: "executing", activeAction: p.action });
    const res = await actionRegistry.execute(p.action, p.params, {
      confirmed: true,
      reason: customReason,
      transport: this.transport,
    });
    this._emit({
      connectionState: res.success ? "completed" : "failed",
      lastResult: res,
      activeAction: "",
    });
    this._addTranscript("assistant", res.message);
    if (this.speakFeedback) speak(res.message);
    return res;
  }

  async executeText(rawText) {
    const trimmed = String(rawText || "").trim();
    if (!trimmed) return null;
    const t0 = performance.now();
    this._addTranscript("user", trimmed);
    this._emit({ connectionState: "understanding" });

    const ctx = workspaceContext.getSnapshot();
    const parsed = interpretNaturalUtterance(trimmed, ctx);

    if (parsed.control === "help") {
      this._emit({ connectionState: "completed", showHelp: true });
      return null;
    }
    if (parsed.control === "stop_speaking") {
      stopSpeaking();
      this.realtimeClient?.interruptSpeech();
      this._emit({ connectionState: "ready" });
      return null;
    }
    if (parsed.control === "stop") {
      this.stopSession();
      return null;
    }
    if (parsed.control === "confirm_pending") {
      return this.pendingAction
        ? this.confirmPending(true)
        : this._emit({ connectionState: "ready", lastAssistantTranscript: "No action awaiting confirmation." });
    }
    if (parsed.control === "cancel_pending") {
      return this.confirmPending(false);
    }

    if (parsed.clarification) {
      this._addTranscript("assistant", parsed.clarification);
      this._emit({ connectionState: "ready" });
      if (this.speakFeedback) speak(parsed.clarification);
      return { success: false, status: "clarification", message: parsed.clarification };
    }

    const canTryGemini =
      this.transport === "gemini_direct" ||
      (this.transport === "disconnected" && typeof import.meta !== "undefined" && !import.meta.env?.VITEST);

    // A deterministic, schema-validated command is both faster and more
    // reliable than asking a general model to reinterpret the whole turn.
    // Cloud inference is deliberately reserved for fully unresolved language.
    if (!parsed.steps?.length) {
      if (canTryGemini) {
        return this._handleGeminiTurn({ text: trimmed });
      }
      const msg = "Command not recognized. Say 'What can I say' for available commands.";
      this._addTranscript("assistant", msg);
      this._emit({
        connectionState: "failed",
        error: `Unrecognized: "${trimmed}"`,
        didYouMean: ["show AP view", "hide fibula", "read measurements", "show landmarks tab"],
      });
      if (this.speakFeedback) speak(msg);
      return null;
    }

    // Safety negation gate before any T1/T2 state-changing or sign-off command
    const hasMutatingStep = parsed.steps.some((st) => {
      const sp = ACTION_SPEC_MAP.get(st.name);
      return sp && sp.riskTier !== "T0";
    });
    if (hasMutatingStep && hasSafetyNegation(trimmed)) {
      const negMsg = "Detected a negation ('not/no/don't') in a state-changing command. Please re-state without negation if you intend to proceed.";
      this._addTranscript("assistant", negMsg);
      this._emit({
        connectionState: "ready",
        lastAssistantTranscript: negMsg,
        didYouMean: [],
      });
      if (this.speakFeedback) speak(negMsg);
      return { success: false, status: "negation_clarification", message: negMsg };
    }

    this._emit({ connectionState: "executing", activeAction: parsed.steps.map((s) => s.name).join(" → "), didYouMean: [] });
    const batch = await actionRegistry.executeBatch(parsed.steps, {
      transport: this.transport,
      timingMarks: { speechEnd: t0, intentDone: performance.now() },
    });

    if (batch.status === "confirmation_required") {
      const last = batch.results[batch.results.length - 1];
      this.pendingAction = last.proposed_change;
      this._addTranscript("assistant", last.message);
      this._emit({
        connectionState: "confirmation_required",
        pendingConfirmation: last,
        lastResult: last,
        activeAction: "",
      });
      if (this.speakFeedback) speak(last.message);
      return batch;
    }

    const partialNote =
      parsed.unresolved?.length && batch.succeeded_count > 0
        ? ` Unrecognized clause: ${parsed.unresolved.join(", ")}.`
        : "";
    const finalMsg = `${batch.message}${partialNote}`;
    const lastStep = parsed.steps[parsed.steps.length - 1];
    const numBadge = lastStep ? formatNumericReadback(lastStep.name, lastStep.params || {}) : null;
    this._addTranscript("assistant", finalMsg);
    this._emit({
      connectionState: this.listening && !this.paused ? "listening" : batch.status,
      lastResult: batch.results[batch.results.length - 1],
      numericReadback: numBadge,
      activeAction: "",
      error: batch.success ? "" : finalMsg,
    });
    if (this.speakFeedback) speak(finalMsg);
    return batch;
  }

  togglePause() {
    this.paused = !this.paused;
    this.realtimeClient?.setPaused(this.paused);
    this.geminiClient?.setPaused(this.paused);
    if (this.recognition) {
      if (this.paused) try { this.recognition.stop(); } catch {}
      else this._startLocalSpeech();
    }
    this._emit({ connectionState: this.paused ? "paused" : this.listening ? "listening" : "ready", paused: this.paused, micActive: !this.paused });
  }

  stopSession() {
    this.listening = false;
    this.paused = false;
    this.pendingAction = null;
    stopSpeaking();
    try { this.recognition?.stop(); } catch {}
    this.recognition = null;
    this.geminiClient?.disconnect();
    this.geminiClient = null;
    this.realtimeClient?.disconnect(false);
    this.realtimeClient = null;
    this.transport = "disconnected";
    this.connectionState = "disconnected";
    this._emit({
      transport: "disconnected",
      connectionState: "disconnected",
      micActive: false,
      micLevel: 0,
      pendingConfirmation: null,
      activeAction: "",
    });
  }
}
