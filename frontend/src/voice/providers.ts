/**
 * Swappable Voice Pipeline Providers + Safety-Tier & Review-First Validator (Phase 8.2 - 8.5).
 *
 * Guarantees:
 * - Zero silent cloud fallback: if an on-device/local ASR or planner provider is unavailable, returns explicit unavailable status.
 * - PlanValidator runs in deterministic code (NOT by the LLM): enforces schema bounds, availability predicates,
 *   Review-First gating (refusing AI baseline/suggestions until revealed), negation detection before T1/T2,
 *   and strict T2 isolation + separate confirmation (planner cannot self-confirm or chain T2).
 */
import { ACTION_SPEC_MAP, type RiskTier, type UIStateSnapshot, generateLLMTools } from "./actions";

export type ASRProviderType = "browser_local" | "faster_whisper" | "moonshine" | "parakeet";
export type PlannerProviderType = "local" | "gemini" | "openai" | "anthropic";
export type TTSProviderType = "browser" | "piper";
export type ProcessingBadgeMode = "on-device" | "local server" | "cloud";

export interface PlannedStep {
  action: string;
  params: Record<string, any>;
  confirmed?: boolean; // stripped/ignored by validator
}

export interface ValidationResult {
  valid: boolean;
  status:
    | "approved"
    | "confirmation_required"
    | "blocked_review_first"
    | "negation_clarification"
    | "rejected_schema"
    | "rejected_chaining"
    | "rejected_permission";
  tier: RiskTier;
  steps: { action: string; params: Record<string, any>; tier: RiskTier }[];
  reason: string;
  suggestions?: string[];
  clampedNotices?: string[];
}

export function resolveProcessingBadge(
  asr: ASRProviderType,
  planner: PlannerProviderType,
  isSynthetic: boolean
): { mode: ProcessingBadgeMode; cloudBlocked: boolean } {
  const isCloudPlanner = planner === "gemini" || planner === "openai" || planner === "anthropic";
  if (isCloudPlanner && !isSynthetic) {
    return { mode: "on-device", cloudBlocked: true };
  }
  if (isCloudPlanner && isSynthetic) {
    return { mode: "cloud", cloudBlocked: false };
  }
  if (asr === "faster_whisper" || planner === "local") {
    return { mode: "local server", cloudBlocked: false };
  }
  return { mode: "on-device", cloudBlocked: false };
}

export function checkBrowserLocalASR(): { available: boolean; processLocallySupported: boolean; reason?: string } {
  if (typeof window === "undefined") {
    return { available: false, processLocallySupported: false, reason: "Not running in a browser context." };
  }
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  if (!SR) {
    return {
      available: false,
      processLocallySupported: false,
      reason: "Browser SpeechRecognition is unavailable; choose Backend Whisper ASR or type command.",
    };
  }
  let supportsLocal = false;
  try {
    const inst = new SR();
    supportsLocal = "processLocally" in inst;
  } catch {
    supportsLocal = false;
  }
  return { available: true, processLocallySupported: supportsLocal };
}

export function hasSafetyNegation(transcript: string): boolean {
  const s = String(transcript || "").toLowerCase();
  return /\b(not|no|don't|dont|do not|never|cancel that)\b/.test(s);
}

/**
 * Validate planned actions purely in code against ACTION_SPEC_MAP, bounds, Review-First, RBAC, and negations.
 */
export function validatePlan(
  rawSteps: PlannedStep[],
  uiState: UIStateSnapshot,
  transcript = ""
): ValidationResult {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    return {
      valid: false,
      status: "rejected_schema",
      tier: "T0",
      steps: [],
      reason: "No valid actions proposed.",
      suggestions: ["show AP view", "hide fibula", "read measurements"],
    };
  }

  if (rawSteps.length > 5) {
    return {
      valid: false,
      status: "rejected_schema",
      tier: "T0",
      steps: [],
      reason: "Plan exceeded the maximum of 5 actions.",
    };
  }

  const normalizedSteps: { action: string; params: Record<string, any>; tier: RiskTier }[] = [];
  const clampedNotices: string[] = [];
  let highestTier: RiskTier = "T0";

  for (const raw of rawSteps) {
    const spec = ACTION_SPEC_MAP.get(raw.action);
    if (!spec) {
      return {
        valid: false,
        status: "rejected_schema",
        tier: "T0",
        steps: [],
        reason: `Unregistered action '${raw.action}'. Only registered controls are permitted.`,
      };
    }

    // Strict availability predicates (Review-First gating & doctor RBAC)
    if (spec.availability === "requires_reveal" && uiState.reviewFirstActive && !uiState.aiRevealed) {
      return {
        valid: false,
        status: "blocked_review_first",
        tier: spec.riskTier,
        steps: [],
        reason: "Review-first mode is active. AI baseline, suggestions, and top matches stay hidden until you reveal AI.",
      };
    }
    if (spec.availability === "requires_doctor" && uiState.userRole !== "doctor") {
      return {
        valid: false,
        status: "rejected_permission",
        tier: spec.riskTier,
        steps: [],
        reason: `Action '${spec.id}' requires doctor clinician role.`,
      };
    }
    if (spec.availability === "requires_2pt_ready" && uiState.calibrationPointCount < 2) {
      return {
        valid: false,
        status: "rejected_schema",
        tier: spec.riskTier,
        steps: [],
        reason: "Mark two points on the radiograph before applying manual calibration.",
      };
    }

    // Parameter schema & numeric bound checking
    const cleanParams: Record<string, any> = {};
    const inParams = raw.params || {};
    for (const [key, rule] of Object.entries(spec.parameters)) {
      const val = inParams[key];
      if (val === undefined || val === null || val === "") {
        if (rule.required) {
          return {
            valid: false,
            status: "rejected_schema",
            tier: spec.riskTier,
            steps: [],
            reason: `Missing required parameter '${key}' for action '${spec.id}'.`,
          };
        }
        continue;
      }

      if (rule.enum && !rule.enum.includes(String(val))) {
        return {
          valid: false,
          status: "rejected_schema",
          tier: spec.riskTier,
          steps: [],
          reason: `Invalid value '${val}' for '${key}'. Allowed: ${rule.enum.join(", ")}.`,
        };
      }

      if (rule.type === "number") {
        const num = Number(val);
        if (!Number.isFinite(num)) {
          return {
            valid: false,
            status: "rejected_schema",
            tier: spec.riskTier,
            steps: [],
            reason: `Parameter '${key}' must be a finite number.`,
          };
        }
        if ((rule.min != null && num < rule.min) || (rule.max != null && num > rule.max)) {
          // Safe clamp with explicit announcement for resection previews; reject extremes cleanly
          if (spec.id === "configure_cut_preview" && rule.min != null && rule.max != null && num >= -5 && num <= 30) {
            const clamped = Math.max(rule.min, Math.min(rule.max, num));
            cleanParams[key] = clamped;
            clampedNotices.push(`clamped to ${clamped} ${rule.unit || ""}`.trim());
          } else {
            return {
              valid: false,
              status: "rejected_schema",
              tier: spec.riskTier,
              steps: [],
              reason: `Value ${num} ${rule.unit || ""} is outside permitted bounds [${rule.min ?? "-∞"}, ${rule.max ?? "+∞"}].`.trim(),
            };
          }
        } else {
          cleanParams[key] = num;
        }
      } else if (rule.type === "boolean") {
        cleanParams[key] = Boolean(val);
      } else {
        cleanParams[key] = String(val);
      }
    }

    if (spec.riskTier === "T2") highestTier = "T2";
    else if (spec.riskTier === "T1" && highestTier !== "T2") highestTier = "T1";

    normalizedSteps.push({ action: spec.id, params: cleanParams, tier: spec.riskTier });
  }

  // T2 actions are NEVER chained with other actions
  if (highestTier === "T2" && normalizedSteps.length > 1) {
    return {
      valid: false,
      status: "rejected_chaining",
      tier: "T2",
      steps: [],
      reason: "High-risk T2 sign-off/record actions cannot be chained with other commands.",
    };
  }

  // Negation safety gate before executing T1 or T2
  if ((highestTier === "T1" || highestTier === "T2") && hasSafetyNegation(transcript)) {
    return {
      valid: false,
      status: "negation_clarification",
      tier: highestTier,
      steps: normalizedSteps,
      reason: "Negation ('not/no/don't') detected in your speech; clarify before modifying state or signing off.",
    };
  }

  // T2 always requires a separate Confirm utterance or button click (planner cannot self-confirm)
  if (highestTier === "T2") {
    return {
      valid: true,
      status: "confirmation_required",
      tier: "T2",
      steps: normalizedSteps,
      reason: "Clinician confirmation required: say 'Confirm' or press Confirm.",
      clampedNotices,
    };
  }

  return {
    valid: true,
    status: "approved",
    tier: highestTier,
    steps: normalizedSteps,
    reason: clampedNotices.length ? clampedNotices.join("; ") : "Validated.",
    clampedNotices,
  };
}

export function formatNumericReadback(actionId: string, params: Record<string, any>): { label: string; valueText: string } | null {
  if (actionId === "configure_cut_preview") {
    if (params.femoralCutMm != null) return { label: "Femoral cut", valueText: `${Number(params.femoralCutMm).toFixed(1)} mm` };
    if (params.tibialCutMm != null) return { label: "Tibial cut", valueText: `${Number(params.tibialCutMm).toFixed(1)} mm` };
    if (params.femoralValgusDeg != null) return { label: "Femoral valgus", valueText: `${Number(params.femoralValgusDeg).toFixed(1)}°` };
    if (params.tibialSlopeDeg != null) return { label: "Tibial slope", valueText: `${Number(params.tibialSlopeDeg).toFixed(1)}°` };
  }
  if (actionId === "nudge_landmark") {
    return {
      label: `Landmark ${params.code || ""} ${String(params.axis || "").toUpperCase()}`,
      valueText: `${Number(params.delta_mm) >= 0 ? "+" : ""}${Number(params.delta_mm).toFixed(1)} mm`,
    };
  }
  if (actionId === "control_section_plane" && params.offset_mm != null) {
    return { label: "Section offset", valueText: `${Number(params.offset_mm).toFixed(1)} mm` };
  }
  if (actionId === "control_radiograph" && params.zoom_level != null) {
    return { label: "Radiograph zoom", valueText: `${Number(params.zoom_level).toFixed(1)}×` };
  }
  if (actionId === "complete_calibration" && params.known_mm != null) {
    return { label: "Calibration span", valueText: `${Number(params.known_mm).toFixed(1)} mm` };
  }
  return null;
}

export function buildPlannerToolDefinitions() {
  return generateLLMTools();
}
