import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Mic,
  MicOff,
  Pause,
  Play,
  Power,
  RotateCcw,
  Send,
  ShieldAlert,
  VolumeX,
  X,
} from "lucide-react";
import { generateHelpCatalog } from "../voice/actions";
import { actionRegistry } from "../voice/actionRegistry";
import { latencyMonitor } from "../voice/latencyMonitor";
import { OrthoVoice2Controller, stopSpeaking } from "../voice/OrthoVoice";
import { resolveProcessingBadge } from "../voice/providers";
import { subscribeVoiceCommands } from "../voice/voiceBus";
import { workspaceContext } from "../voice/workspaceContext";

const STATE_LABELS = {
  disconnected: { label: "Disconnected", color: "#94a3b8" },
  connecting: { label: "Connecting...", color: "#38bdf8" },
  ready: { label: "Ready", color: "#34d399" },
  listening: { label: "Listening", color: "#10b981" },
  understanding: { label: "Understanding...", color: "#60a5fa" },
  selecting_action: { label: "Selecting Action...", color: "#60a5fa" },
  validating: { label: "Validating...", color: "#fbbf24" },
  confirmation_required: { label: "Confirmation Required", color: "#f59e0b" },
  executing: { label: "Executing...", color: "#38bdf8" },
  verifying: { label: "Verifying...", color: "#38bdf8" },
  completed: { label: "Completed", color: "#34d399" },
  partially_completed: { label: "Partially Completed", color: "#fbbf24" },
  failed: { label: "Failed", color: "#f87171" },
  reconnecting: { label: "Reconnecting...", color: "#fbbf24" },
  paused: { label: "Paused", color: "#cbd5e1" },
};

export default function VoiceAssistant() {
  const [open, setOpen] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  const [connState, setConnState] = useState("disconnected");
  const [transport, setTransport] = useState("disconnected");
  const [modelName, setModelName] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [paused, setPaused] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [speaking, setSpeaking] = useState(false);

  const [lastUserTranscript, setLastUserTranscript] = useState("");
  const [lastAssistantTranscript, setLastAssistantTranscript] = useState("");
  const [activeAction, setActiveAction] = useState("");
  const [lastResult, setLastResult] = useState(null);
  const [pendingConf, setPendingConf] = useState(null);
  const [confirmReason, setConfirmReason] = useState("");
  const [errorText, setErrorText] = useState("");
  const [fallbackReason, setFallbackReason] = useState("");

  const [historyData, setHistoryData] = useState({ history: [], undoCount: 0 });
  const [latencyStats, setLatencyStats] = useState(() => latencyMonitor.getSummary());
  const [ctxSnap, setCtxSnap] = useState(() => workspaceContext.getSnapshot());
  const [manualText, setManualText] = useState("");
  const [hudTab, setHudTab] = useState("live"); // live | log
  const [numericReadback, setNumericReadback] = useState(null);
  const [didYouMean, setDidYouMean] = useState([]);
  const [wakeWordEnabled, setWakeWordEnabled] = useState(false);

  const ctrlRef = useRef(null);

  useEffect(() => {
    ctrlRef.current = new OrthoVoice2Controller((patch) => {
      if (patch.connectionState !== undefined) setConnState(patch.connectionState);
      if (patch.transport !== undefined) setTransport(patch.transport);
      if (patch.model !== undefined) setModelName(patch.model);
      if (patch.sessionId !== undefined) setSessionId(patch.sessionId);
      if (patch.paused !== undefined) setPaused(patch.paused);
      if (patch.micActive !== undefined) setMicActive(patch.micActive);
      if (patch.micLevel !== undefined) setMicLevel(patch.micLevel);
      if (patch.speaking !== undefined) setSpeaking(patch.speaking);
      if (patch.lastUserTranscript !== undefined) setLastUserTranscript(patch.lastUserTranscript);
      if (patch.lastAssistantTranscript !== undefined) setLastAssistantTranscript(patch.lastAssistantTranscript);
      if (patch.activeAction !== undefined) setActiveAction(patch.activeAction);
      if (patch.lastResult !== undefined) setLastResult(patch.lastResult);
      if (patch.numericReadback !== undefined) setNumericReadback(patch.numericReadback);
      if (patch.didYouMean !== undefined) setDidYouMean(patch.didYouMean || []);
      if (patch.pendingConfirmation !== undefined) setPendingConf(patch.pendingConfirmation);
      if (patch.error !== undefined) setErrorText(patch.error);
      if (patch.fallbackReason !== undefined) setFallbackReason(patch.fallbackReason);
      if (patch.showHelp) setShowHelp(true);
    });

    const u1 = actionRegistry.subscribe(setHistoryData);
    const u2 = latencyMonitor.subscribe(setLatencyStats);
    const u3 = workspaceContext.subscribe(setCtxSnap);
    const u4 = subscribeVoiceCommands(({ intent }) => {
      if (intent === "voice.help") setShowHelp(true);
    });

    return () => {
      ctrlRef.current?.stopSession();
      u1();
      u2();
      u3();
      u4();
    };
  }, []);

  const handleToggleSession = async () => {
    setOpen(true);
    if (connState === "disconnected") {
      await ctrlRef.current?.startSession();
    } else {
      ctrlRef.current?.stopSession();
    }
  };

  const handleSubmitText = async (e) => {
    e.preventDefault();
    if (!manualText.trim()) return;
    const text = manualText;
    setManualText("");
    if (connState === "disconnected") {
      setTransport("local_fallback");
      setConnState("ready");
    }
    await ctrlRef.current?.executeText(text);
  };

  const stInfo = STATE_LABELS[connState] || STATE_LABELS.ready;
  const fabClass =
    connState === "disconnected"
      ? "voice-fab voice-fab-idle"
      : speaking
      ? "voice-fab voice-fab-speaking"
      : "voice-fab voice-fab-listening";

  return (
    <>
      <div
        className="voice-assistant-dock"
        style={{
          position: "fixed",
          right: 18,
          bottom: 18,
          zIndex: 120,
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-end",
          gap: 10,
        }}
      >
        {open && (
          <section
            aria-label="OrthoVoice 2.0 Console"
            style={{
              width: 385,
              maxWidth: "calc(100vw - 24px)",
              maxHeight: "78vh",
              overflowY: "auto",
              background: "#0f172a",
              color: "#f8fafc",
              borderRadius: 14,
              border: "1px solid #334155",
              boxShadow: "0 18px 42px rgba(2, 6, 23, 0.48)",
              padding: 12,
              display: "flex",
              flexDirection: "column",
              gap: 9,
              fontSize: 12,
            }}
          >
            {/* Header & Transport Status */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 13.5, display: "flex", alignItems: "center", gap: 6 }}>
                  <Mic size={14} color={stInfo.color} />
                  <span>OrthoVoice 2.0</span>
                  <span style={{ fontSize: 10.5, padding: "2px 6px", borderRadius: 99, background: "#1e293b", color: stInfo.color, border: "1px solid #334155" }}>
                    {stInfo.label}
                  </span>
                </div>
                <div style={{ fontSize: 10.5, color: "#94a3b8", marginTop: 2 }}>
                  Voice processing:{" "}
                  <strong>
                    {
                      resolveProcessingBadge(
                        "browser_local",
                        transport === "gemini_direct" ? "gemini" : "local",
                        ctxSnap.isSynthetic !== false
                      ).mode
                    }
                  </strong>{" "}
                  · Audio stored: <strong>No</strong>
                  {ctxSnap.subjectCode ? ` · ${ctxSnap.subjectCode}` : ""}
                </div>
              </div>
              <div style={{ display: "flex", gap: 4 }}>
                <button type="button" onClick={() => setShowDiagnostics((v) => !v)} title="Toggle Developer Latency & Diagnostics" style={{ background: "#1e293b", border: "1px solid #334155", color: "#cbd5e1", borderRadius: 6, padding: "3px 6px", cursor: "pointer", fontSize: 10.5 }}>
                  <Activity size={12} />
                </button>
                <button type="button" onClick={() => setShowHelp(true)} title="Open Command Reference" style={{ background: "#1e293b", border: "1px solid #334155", color: "#cbd5e1", borderRadius: 6, padding: "3px 6px", cursor: "pointer" }}>
                  <HelpCircle size={12} />
                </button>
                <button type="button" onClick={() => setOpen(false)} title="Minimize Panel" style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", padding: 3 }}>
                  <X size={14} />
                </button>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
              <div style={{ display: "inline-flex", gap: 4 }}>
                <button type="button" className="pill-toggle" style={{ fontSize: 10.5, background: hudTab === "live" ? "#2563eb" : "#1e293b", color: "#f8fafc", border: "1px solid #334155" }} onClick={() => setHudTab("live")}>
                  Live HUD
                </button>
                <button type="button" className="pill-toggle" style={{ fontSize: 10.5, background: hudTab === "log" ? "#2563eb" : "#1e293b", color: "#f8fafc", border: "1px solid #334155" }} onClick={() => setHudTab("log")}>
                  Command Log ({historyData.history.length})
                </button>
              </div>
              <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                <input type="checkbox" checked={wakeWordEnabled} onChange={(e) => setWakeWordEnabled(e.target.checked)} />
                Wake &ldquo;Hey Ortho&rdquo;
              </label>
            </div>

            {fallbackReason && transport === "local_fallback" && (
              <div style={{ fontSize: 10.5, color: "#fde68a", background: "rgba(120,53,15,0.35)", border: "1px solid rgba(245,158,11,0.35)", borderRadius: 7, padding: "5px 8px" }}>
                {fallbackReason}
              </div>
            )}

            {/* Live Transcripts & Action Status */}
            <div style={{ background: "#1e293b", borderRadius: 8, padding: 8, display: "flex", flexDirection: "column", gap: 4, border: "1px solid #334155" }}>
              <div style={{ fontSize: 11, color: "#cbd5e1" }}>
                <strong>You:</strong> {lastUserTranscript || "—"}
              </div>
              <div style={{ fontSize: 11.5, color: "#93c5fd" }}>
                <strong>OrthoVoice:</strong> {lastAssistantTranscript || lastResult?.message || "Ready for registered workspace commands."}
              </div>
              {activeAction && (
                <div style={{ fontSize: 10.5, color: "#38bdf8" }}>
                  Executing: <code>{activeAction}</code>
                </div>
              )}
              {lastResult && (
                <div style={{ fontSize: 10.5, color: lastResult.success ? "#86efac" : "#fca5a5", display: "flex", alignItems: "center", gap: 4 }}>
                  {lastResult.success ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
                  <span>
                    {lastResult.action} [{lastResult.execution_id}] · {lastResult.status}
                  </span>
                </div>
              )}
            </div>

            {/* Large Numeric Readback Badge + 10s Undo Option */}
            {hudTab === "live" && numericReadback && (
              <div
                data-testid="voice-numeric-readback-badge"
                style={{
                  background: "#1e3a8a",
                  border: "1px solid #60a5fa",
                  borderRadius: 9,
                  padding: "7px 10px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <div>
                  <div style={{ fontSize: 10, color: "#bfdbfe", textTransform: "uppercase" }}>{numericReadback.label}</div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: "#ffffff" }}>{numericReadback.valueText}</div>
                </div>
                {historyData.undoCount > 0 && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => actionRegistry.undoLast()} style={{ fontSize: 10.5 }}>
                    <RotateCcw size={11} /> Undo
                  </button>
                )}
              </div>
            )}

            {/* Did You Mean? Ambiguous Recovery Chips */}
            {hudTab === "live" && didYouMean.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }} data-testid="voice-did-you-mean">
                <span style={{ fontSize: 10.5, color: "#94a3b8" }}>Did you mean:</span>
                {didYouMean.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    className="pill-toggle"
                    style={{ fontSize: 10.5, background: "#1e293b", color: "#93c5fd", border: "1px solid #3b82f6" }}
                    onClick={() => ctrlRef.current?.executeText(chip)}
                  >
                    {chip}
                  </button>
                ))}
              </div>
            )}

            {errorText && (
              <div role="alert" style={{ fontSize: 11, color: "#fecaca", background: "rgba(127,29,29,0.5)", border: "1px solid #ef4444", borderRadius: 7, padding: "5px 8px" }}>
                {errorText}
              </div>
            )}

            {/* Class B/C Explicit Confirmation Card */}
            {pendingConf && (
              <div style={{ background: "rgba(146,64,14,0.35)", border: "1.5px solid #f59e0b", borderRadius: 9, padding: 9, display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontWeight: 700, color: "#fde68a", display: "flex", alignItems: "center", gap: 5, fontSize: 11.5 }}>
                  <ShieldAlert size={14} /> Confirmation Required (Class {pendingConf.action_class})
                </div>
                <div style={{ fontSize: 11.5, color: "#fffbeb" }}>
                  {pendingConf.proposed_change?.summary || pendingConf.message}
                </div>
                <input
                  aria-label="Confirmation audit note"
                  placeholder="Optional reason / note for audit trail..."
                  value={confirmReason}
                  onChange={(e) => setConfirmReason(e.target.value)}
                  style={{ fontSize: 11, padding: "4px 7px", borderRadius: 5, border: "1px solid #f59e0b", background: "#0f172a", color: "#fff" }}
                />
                <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => { ctrlRef.current?.confirmPending(false); setConfirmReason(""); }}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => { ctrlRef.current?.confirmPending(true, confirmReason); setConfirmReason(""); }}>
                    Confirm Action
                  </button>
                </div>
              </div>
            )}

            {/* Transport Session Controls */}
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              <button type="button" className="pill-toggle" onClick={handleToggleSession} style={{ fontSize: 11, background: connState === "disconnected" ? "#10b981" : "#ef4444", color: "#fff", border: "none" }}>
                <Power size={11} style={{ verticalAlign: "middle", marginRight: 3 }} />
                {connState === "disconnected" ? "Start Voice Session" : "End Session"}
              </button>
              {transport === "gemini_direct" && connState !== "disconnected" && (
                <button
                  type="button"
                  className="pill-toggle"
                  onMouseDown={() => ctrlRef.current?.startPushToTalk()}
                  onMouseUp={() => ctrlRef.current?.stopPushToTalk()}
                  onMouseLeave={() => ctrlRef.current?.stopPushToTalk()}
                  onTouchStart={() => ctrlRef.current?.startPushToTalk()}
                  onTouchEnd={() => ctrlRef.current?.stopPushToTalk()}
                  title="Hold while speaking to send an audio command immediately to Gemini"
                  style={{ fontSize: 11, background: "#2563eb", color: "#fff", border: "none" }}
                >
                  <Mic size={11} style={{ verticalAlign: "middle", marginRight: 2 }} /> Hold to Speak
                </button>
              )}
              {connState !== "disconnected" && (
                <button type="button" className="pill-toggle" onClick={() => ctrlRef.current?.togglePause()} style={{ fontSize: 11 }}>
                  {paused ? <Play size={11} /> : <Pause size={11} />} {paused ? "Resume" : "Pause"}
                </button>
              )}
              <button type="button" className="pill-toggle" onClick={() => { stopSpeaking(); ctrlRef.current?.realtimeClient?.interruptSpeech(); }} style={{ fontSize: 11 }}>
                <VolumeX size={11} style={{ verticalAlign: "middle", marginRight: 2 }} /> Stop Speech
              </button>
              <button type="button" className="pill-toggle" disabled={historyData.undoCount === 0} onClick={() => actionRegistry.undoLast()} style={{ fontSize: 11 }}>
                <RotateCcw size={11} style={{ verticalAlign: "middle", marginRight: 2 }} /> Undo ({historyData.undoCount})
              </button>
            </div>
            {transport === "gemini_direct" && micActive && (
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10, color: "#94a3b8" }}>
                <span>Mic Level</span>
                <div style={{ flex: 1, height: 4, borderRadius: 99, background: "#1e293b", overflow: "hidden" }}>
                  <div style={{ width: `${Math.round(micLevel * 100)}%`, height: "100%", background: micLevel > 0.2 ? "#10b981" : "#38bdf8", transition: "width 80ms linear" }} />
                </div>
              </div>
            )}

            {/* Keyboard & Text Command Fallback */}
            <form onSubmit={handleSubmitText} style={{ display: "flex", gap: 5 }}>
              <input
                aria-label="Type voice command"
                placeholder="Type natural command (multi-step supported)..."
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                style={{ flex: 1, fontSize: 11.5, padding: "6px 8px", borderRadius: 7, border: "1px solid #334155", background: "#1e293b", color: "#f8fafc" }}
              />
              <button type="submit" aria-label="Execute command" style={{ padding: "6px 10px", borderRadius: 7, border: "none", background: "#2563eb", color: "#fff", cursor: "pointer" }}>
                <Send size={13} />
              </button>
            </form>

            {/* Recent Verified Action History / Command Log Tab */}
            {(hudTab === "log" || historyData.history.length > 0) && (
              <div style={{ borderTop: "1px solid #334155", paddingTop: 6 }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: "#94a3b8", marginBottom: 4 }}>Command Log</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3, maxHeight: hudTab === "log" ? 210 : 100, overflowY: "auto" }}>
                  {historyData.history.length === 0 ? (
                    <div style={{ fontSize: 10.5, color: "#64748b" }}>No voice actions logged yet.</div>
                  ) : (
                    historyData.history.slice(0, hudTab === "log" ? 20 : 5).map((h) => (
                      <div key={h.execution_id} style={{ fontSize: 10.5, color: h.success ? "#cbd5e1" : "#fca5a5", background: "#1e293b", padding: "4px 7px", borderRadius: 5 }}>
                        <code>{h.action}</code> [{h.action_class}] · {h.message}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Developer Diagnostics Panel (Section 18) */}
            {showDiagnostics && (
              <div data-testid="voice-diagnostics-panel" style={{ borderTop: "1px solid #334155", paddingTop: 7, fontSize: 10.5, color: "#cbd5e1", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
                <div>Session ID: <code>{sessionId || "none"}</code></div>
                <div>Mic: <strong>{micActive ? "active" : "idle"}</strong> · Reconnects: <strong>{latencyStats.reconnectCount}</strong></div>
                <div>Tool calls: <strong>{latencyStats.toolCalls}</strong> · Failures: <strong>{latencyStats.toolFailures}</strong></div>
                <div>Latency P50 / P90 / P95: <strong>{latencyStats.medianMs ?? "—"} / {latencyStats.p90Ms ?? "—"} / {latencyStats.p95Ms ?? "—"} ms</strong></div>
              </div>
            )}
          </section>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setOpen((v) => !v)}
            style={{ borderRadius: 999, padding: "7px 11px", boxShadow: "0 6px 16px rgba(15,23,42,0.14)" }}
          >
            <Activity size={13} /> {open ? "Hide OrthoVoice" : "OrthoVoice 2.0"}
          </button>

          <button
            type="button"
            className={fabClass}
            onClick={handleToggleSession}
            title={connState === "disconnected" ? "Connect OrthoVoice 2.0" : "Disconnect OrthoVoice 2.0"}
            aria-label={connState === "disconnected" ? "Connect OrthoVoice 2.0" : "Disconnect OrthoVoice 2.0"}
            aria-pressed={connState !== "disconnected"}
          >
            {connState === "disconnected" ? <MicOff size={20} /> : <Mic size={20} />}
          </button>
        </div>
      </div>

      {/* Dynamically Generated Command Reference Modal from Single Registry (actions.ts) */}
      {showHelp && (
        <div className="modal-backdrop" role="dialog" aria-label="OrthoVoice 2.0 Command Reference" style={{ zIndex: 140 }}>
          <div className="modal-card" style={{ maxWidth: 740, maxHeight: "84vh", overflowY: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16 }}>OrthoVoice 2.0 — Registered Functions &amp; Spoken Examples</h3>
                <div style={{ fontSize: 12, color: "#64748b" }}>
                  Swappable ASR/Planner/TTS · Risk Tiers: T0 (Immediate), T1 (Readback + Undo), T2 (Separate Confirm Required)
                </div>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowHelp(false)}>
                <X size={14} /> Close
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
              {Object.entries(generateHelpCatalog()).map(([cat, items]) => (
                <div key={cat} style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8, padding: 10 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: "#1e40af", marginBottom: 4 }}>{cat}</div>
                  <ul style={{ margin: "0 0 0 16px", padding: 0, fontSize: 11.5, color: "#334155", lineHeight: 1.55 }}>
                    {items.map((it) => (
                      <li key={it.id}>
                        <span className="oi-code-chip" style={{ marginRight: 5 }}>{it.tier}</span>
                        <strong>{it.id}</strong> — {it.description} <em>({it.examples.join(" · ")})</em>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
