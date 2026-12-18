/**
 * Lightweight custom event bus for OrthoVoice clinical speech commands and live status updates.
 */
export const VOICE_COMMAND_EVENT = "ortho-voice-command";
export const VOICE_STATUS_EVENT = "ortho-voice-status";

export function emitVoiceCommand(intent, params = {}, rawText = "") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(VOICE_COMMAND_EVENT, {
      detail: { intent, params, rawText, timestamp: Date.now() },
    })
  );
}

export function subscribeVoiceCommands(handler) {
  if (typeof window === "undefined") return () => {};
  const wrapped = (e) => {
    if (e?.detail) handler(e.detail);
  };
  window.addEventListener(VOICE_COMMAND_EVENT, wrapped);
  return () => window.removeEventListener(VOICE_COMMAND_EVENT, wrapped);
}

export function emitVoiceStatus(status) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(VOICE_STATUS_EVENT, { detail: status }));
}

export function subscribeVoiceStatus(handler) {
  if (typeof window === "undefined") return () => {};
  const wrapped = (e) => {
    if (e?.detail) handler(e.detail);
  };
  window.addEventListener(VOICE_STATUS_EVENT, wrapped);
  return () => window.removeEventListener(VOICE_STATUS_EVENT, wrapped);
}
