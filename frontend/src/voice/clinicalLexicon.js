/**
 * Controlled spoken-language normalization for the 3D Knee Planning Viewer.
 *
 * Terms are deliberately limited to the project clinical vocabulary in
 * ai_services/common/clinical_config.json and the measurement definitions in
 * docs/model_datasheets/MODEL_DATASHEETS.md. This is an interpretation aid,
 * not a clinical knowledge base: it never supplies a measurement, diagnosis,
 * or planning value that is not already available in the active workspace.
 */
const PHRASE_ALIASES = [
  [/\b(?:a\s*p|anterior[-\s]*posterior)\b/g, "ap"],
  [/\b(?:lateral|lat|side)\s+(?:view|camera)\b/g, "lateral view"],
  [/\b(?:three[-\s]*quarter|three quarters|three over four)\b/g, "3 4"],
  [/\b(?:lateral distal femoral angle|l\s*d\s*f\s*a)\b/g, "ldfa"],
  [/\b(?:medial proximal tibial angle|m\s*p\s*t\s*a)\b/g, "mpta"],
  [/\b(?:femoral condyle|femoral bone)\b/g, "femur"],
  [/\b(?:tibial plateau|tibial bone)\b/g, "tibia"],
  [/\b(?:fibular bone|fibular)\b/g, "fibula"],
  [/\b(?:resection|resect)\b/g, "cut"],
  [/\b(?:cutting[-\s]*plane|cut plane)\b/g, "cutting plane"],
  [/\bmillimet(?:er|re)s?\b/g, "mm"],
  [/\bcentimet(?:er|re)s?\b/g, "cm"],
  [/\bdegrees?\b/g, "degrees"],
];

const COURTESY_PREFIX = /^(?:(?:doctor|clinician)\s+(?:wants?|would like)\s+to|(?:can|could|would)\s+you\s+(?:please\s+)?|please\s+|i(?: would|'d)\s+like\s+to\s+)/;

export function normalizeClinicalVocabulary(text) {
  let normalized = String(text || "").toLowerCase().trim();
  // Remove only leading courtesy language. Safety negations remain intact and
  // are still caught by the deterministic confirmation gate.
  normalized = normalized.replace(COURTESY_PREFIX, "");
  for (const [pattern, replacement] of PHRASE_ALIASES) {
    normalized = normalized.replace(pattern, replacement);
  }
  return normalized.replace(/\s+/g, " ").trim();
}

/** Browser ASR confidence below this is not trusted for a mutating command. */
export const MUTATING_SPEECH_CONFIDENCE_FLOOR = 0.64;
