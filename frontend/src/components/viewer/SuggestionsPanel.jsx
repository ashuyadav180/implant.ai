import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Edit2,
  Eye,
  HelpCircle,
  Info,
  ShieldCheck,
  X,
} from "lucide-react";
import ModelFactsDrawer from "./ModelFactsDrawer";
import { api } from "../../services/api";
import { subscribeVoiceCommands } from "../../voice/voiceBus";
import { workspaceContext } from "../../voice/workspaceContext";

const REVIEW_FIRST_STORAGE_KEY = "orthointel_review_first_pref";

function severityBadge(sev) {
  if (sev === "warning") return "badge-red";
  if (sev === "attention") return "badge-amber";
  return "badge-slate";
}

export default function SuggestionsPanel({
  recon,
  suggestionsData,
  loadingSuggestions = false,
  errorSuggestions = "",
  reviewFirstEnabled,
  onToggleReviewFirst,
  aiRevealed,
  onRevealAi,
  onHoverSuggestion,
  onDecided,
  userRole = "doctor",
  perfInfo = null,
}) {
  const [panelTab, setPanelTab] = useState("suggestions"); // suggestions | details | log
  const [sevFilter, setSevFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [expandedWhy, setExpandedWhy] = useState({});
  const [activeIndex, setActiveIndex] = useState(0);
  const [showSuperseded, setShowSuperseded] = useState(false);
  const [confirmRevealOpen, setConfirmRevealOpen] = useState(false);
  const [showShortcutHelp, setShowShortcutHelp] = useState(false);

  // Per-card dismiss/modify/reverse interaction state
  const [dismissTargetId, setDismissTargetId] = useState(null);
  const [dismissReason, setDismissReason] = useState("");
  const [reverseTargetId, setReverseTargetId] = useState(null);
  const [reverseReason, setReverseReason] = useState("");
  const [modifyTarget, setModifyTarget] = useState(null);
  const [modCoords, setModCoords] = useState({ x: 0, y: 0, z: 0 });
  const [modReason, setModReason] = useState("");
  const [whatIfPreview, setWhatIfPreview] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState("");

  const openedAtRef = useRef(Date.now());
  const dismissInputRef = useRef(null);

  const suggestions = suggestionsData?.suggestions || [];
  const metrics = suggestionsData?.human_ai_metrics || {};
  const decisions = metrics.decisions || [];
  const uncertaintyDetail = recon?.uncertainty_detail || {};
  const causes = uncertaintyDetail.causes || [];

  const filtered = useMemo(() => {
    return suggestions.filter((s) => {
      if (!showSuperseded && s.status === "superseded") return false;
      if (sevFilter !== "all" && s.severity !== sevFilter) return false;
      if (typeFilter !== "all" && s.type !== typeFilter) return false;
      return true;
    });
  }, [suggestions, sevFilter, typeFilter, showSuperseded]);

  useEffect(() => {
    setActiveIndex(0);
    openedAtRef.current = Date.now();
  }, [recon?.id]);

  useEffect(() => {
    return workspaceContext.registerHandlers("SuggestionsPanel", {
      setPanelTab,
      setSevFilter,
      getSuggestions: () => suggestionsData?.suggestions || [],
      expandFirstWhy: (id) => {
        setPanelTab("suggestions");
        setExpandedWhy((w) => ({ ...w, [id]: true }));
      },
      exportAudit: handleExportAudit,
    });
  }, [suggestionsData, recon]);

  useEffect(() => {
    return subscribeVoiceCommands(({ intent, params }) => {
      if (intent === "suggestions.tab" && params?.tab) {
        setPanelTab(params.tab);
      }
    });
  }, []);

  // Keyboard shortcuts: J (next), K (prev), A (accept active), D (dismiss active)
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (panelTab !== "suggestions" || (reviewFirstEnabled && !aiRevealed) || filtered.length === 0) return;

      if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        setActiveIndex((i) => Math.min(filtered.length - 1, i + 1));
      } else if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key === "a" || e.key === "A") {
        const cur = filtered[activeIndex];
        if (cur && cur.status === "new" && userRole === "doctor") {
          e.preventDefault();
          handleDecision(cur, "accept", "Accepted via clinician review");
        }
      } else if (e.key === "d" || e.key === "D") {
        const cur = filtered[activeIndex];
        if (cur && cur.status === "new" && userRole === "doctor") {
          e.preventDefault();
          setDismissTargetId(cur.id);
          setDismissReason("");
          setTimeout(() => dismissInputRef.current?.focus(), 40);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panelTab, reviewFirstEnabled, aiRevealed, filtered, activeIndex, userRole]);

  const handleDecision = async (sug, decision, reason = "", modifiedCoords = null) => {
    setActionError("");
    if ((decision === "dismiss" || decision === "modify") && !reason.trim()) {
      setActionError(`Please enter a reason to ${decision} this item.`);
      return;
    }
    setSubmitting(true);
    try {
      const elapsedSec = Number(((Date.now() - openedAtRef.current) / 1000).toFixed(1));
      await api.decideSuggestion(sug.id, {
        decision,
        reason: reason.trim(),
        modified_coords: modifiedCoords,
        review_first_used: Boolean(reviewFirstEnabled),
        time_to_decision_sec: elapsedSec,
        expected_result_version: recon?.result_version || 1,
      });
      setDismissTargetId(null);
      setModifyTarget(null);
      setWhatIfPreview(null);
      setDismissReason("");
      setModReason("");
      await onDecided?.();
    } catch (err) {
      setActionError(err.message || "Failed to record decision.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReverse = async (sug) => {
    setActionError("");
    if (!reverseReason.trim()) {
      setActionError("Please enter a written reason to reverse a prior decision.");
      return;
    }
    setSubmitting(true);
    try {
      await api.reverseSuggestion(sug.id, { reason: reverseReason.trim() });
      setReverseTargetId(null);
      setReverseReason("");
      await onDecided?.();
    } catch (err) {
      setActionError(err.message || "Failed to reverse decision.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportAudit = async () => {
    if (!recon?.id) return;
    try {
      const bundle = await api.exportSuggestionsAudit(recon.id);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(recon.subject_code || "case").replace(/[^a-z0-9]/gi, "_")}_suggestions_audit.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setActionError(err.message || "Audit export failed.");
    }
  };

  const openModify = async (sug) => {
    setActionError("");
    const prop = sug.proposed_change || {};
    const cur = prop.proposed_coords || prop.current_coords || { x: 0, y: 0, z: 0 };
    const initCoords = { x: Number(cur.x), y: Number(cur.y), z: Number(cur.z) };
    setModifyTarget(sug);
    setModCoords(initCoords);
    setModReason("");
    await runPreview(sug, initCoords);
  };

  const runPreview = async (sug, coords) => {
    if (!recon?.id || !sug?.proposed_change) {
      setWhatIfPreview(null);
      return;
    }
    try {
      const prev = await api.previewSuggestionWhatIf(recon.id, {
        landmark_id: sug.proposed_change.landmark_id,
        landmark_code: sug.proposed_change.landmark_code,
        x: Number(coords.x),
        y: Number(coords.y),
        z: Number(coords.z),
      });
      setWhatIfPreview(prev);
    } catch {
      setWhatIfPreview(null);
    }
  };

  const typesAvailable = Array.from(new Set(suggestions.map((s) => s.type)));
  const isDoctor = userRole === "doctor";

  return (
    <aside
      aria-label="Clinical Decision Support Panel"
      className="card"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        padding: 12,
        height: "fit-content",
        maxHeight: "calc(100vh - 88px)",
        position: "sticky",
        top: 72,
        overflowY: "auto",
        color: "#0f172a",
      }}
    >
      {/* Header & Research Prototype Label */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, position: "relative" }}>
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: "#0f172a" }}>Clinician Review Panel</div>
          <div style={{ fontSize: 11, color: "#64748b" }}>Research prototype · models fitted on synthetic data</div>
        </div>
        <button
          type="button"
          className={`pill-toggle ${showShortcutHelp ? "active" : ""}`}
          onClick={() => setShowShortcutHelp((v) => !v)}
          aria-expanded={showShortcutHelp}
          title="Keyboard shortcuts help (J / K / A / D)"
          style={{ fontSize: 11, display: "inline-flex", alignItems: "center", gap: 3, padding: "2px 6px" }}
        >
          <HelpCircle size={13} /> J/K/A/D
        </button>
        {showShortcutHelp && (
          <div
            role="dialog"
            aria-label="Keyboard shortcuts reference"
            className="toolbar-popover-menu align-right"
            style={{ top: "100%", right: 0, minWidth: 210, fontSize: 11.5 }}
          >
            <strong>Review Panel Shortcuts</strong>
            <div><code>J</code> — Next suggestion</div>
            <div><code>K</code> — Previous suggestion</div>
            <div><code>A</code> — Accept highlighted item</div>
            <div><code>D</code> — Dismiss highlighted item</div>
          </div>
        )}
      </div>

      {/* Review-First Toggle (R6) */}
      <div
        style={{
          padding: "8px 10px",
          borderRadius: 8,
          background: "#f8fafc",
          border: "1px solid #e2e8f0",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
          fontSize: 12,
          color: "#0f172a",
        }}
      >
        <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontWeight: 600, color: "#0f172a" }}>
          <input
            type="checkbox"
            checked={reviewFirstEnabled}
            onChange={(e) => {
              localStorage.setItem(REVIEW_FIRST_STORAGE_KEY, String(e.target.checked));
              onToggleReviewFirst?.(e.target.checked);
            }}
          />
          <span>Review first mode</span>
        </label>
        <span className={`badge ${reviewFirstEnabled && !aiRevealed ? "badge-amber" : "badge-slate"}`}>
          {reviewFirstEnabled && !aiRevealed ? "AI hidden" : "AI visible"}
        </span>
      </div>

      {/* Panel Tabs */}
      <div className="tabs-bar" role="tablist">
        <button
          role="tab"
          aria-selected={panelTab === "suggestions"}
          className={`tab-btn ${panelTab === "suggestions" ? "active" : ""}`}
          onClick={() => setPanelTab("suggestions")}
        >
          Suggestions ({filtered.filter((s) => s.status === "new").length})
        </button>
        <button
          role="tab"
          aria-selected={panelTab === "details"}
          className={`tab-btn ${panelTab === "details" ? "active" : ""}`}
          onClick={() => setPanelTab("details")}
        >
          Details
        </button>
        <button
          role="tab"
          aria-selected={panelTab === "log"}
          className={`tab-btn ${panelTab === "log" ? "active" : ""}`}
          onClick={() => setPanelTab("log")}
        >
          Decision log ({decisions.length})
        </button>
      </div>

      {actionError && (
        <div role="alert" className="badge badge-red" style={{ whiteSpace: "normal", padding: "6px 10px" }}>
          {actionError}
        </div>
      )}

      {/* TAB 1: SUGGESTIONS */}
      {panelTab === "suggestions" && (
        <>
          {reviewFirstEnabled && !aiRevealed ? (
            <div
              style={{
                padding: 16,
                borderRadius: 10,
                background: "#fffbeb",
                border: "1px solid #fde68a",
                display: "flex",
                flexDirection: "column",
                gap: 10,
                fontSize: 12.5,
                color: "#78350f",
              }}
            >
              <div style={{ fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                <ShieldCheck size={16} /> Independent Review First Active
              </div>
              <p style={{ margin: 0, lineHeight: 1.5 }}>
                AI suggestions and AI-proposed landmark coordinates are hidden so you can inspect the radiographs and landmarks independently first.
              </p>
              {!confirmRevealOpen ? (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setConfirmRevealOpen(true)} data-action-id="reveal-ai-prompt">
                  <Eye size={14} /> I have reviewed the landmarks — Reveal AI
                </button>
              ) : (
                <div style={{ padding: 8, background: "#ffffff", border: "1px solid #f59e0b", borderRadius: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: "#0f172a" }}>
                    Confirm independent review complete? This reveal is logged.
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      data-action-id="confirm-reveal-ai"
                      onClick={() => {
                        setConfirmRevealOpen(false);
                        onRevealAi?.();
                      }}
                    >
                      Confirm — Reveal AI
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmRevealOpen(false)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Severity & Type Filters */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <select
                  aria-label="Filter suggestions by severity"
                  className="form-control"
                  style={{ padding: "5px 8px", fontSize: 12 }}
                  value={sevFilter}
                  onChange={(e) => setSevFilter(e.target.value)}
                >
                  <option value="all">All Severities</option>
                  <option value="warning">Warning</option>
                  <option value="attention">Attention</option>
                  <option value="info">Info</option>
                </select>
                <select
                  aria-label="Filter suggestions by type"
                  className="form-control"
                  style={{ padding: "5px 8px", fontSize: 12 }}
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                >
                  <option value="all">All Types</option>
                  {typesAvailable.map((t) => (
                    <option key={t} value={t}>{t.replace(/_/g, " ")}</option>
                  ))}
                </select>
              </div>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "#475569", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={showSuperseded}
                  onChange={(e) => setShowSuperseded(e.target.checked)}
                />
                <span>Show superseded items with reason ({suggestions.filter((s) => s.status === "superseded").length})</span>
              </label>

              {loadingSuggestions && <div style={{ fontSize: 12.5, color: "#64748b" }}>Loading suggestions...</div>}
              {errorSuggestions && <div className="badge badge-red">{errorSuggestions}</div>}

              {!loadingSuggestions && filtered.length === 0 && (
                <div style={{ fontSize: 12.5, color: "#64748b", padding: 12, textAlign: "center" }}>
                  No suggestions match the current filter.
                </div>
              )}

              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {filtered.map((s, idx) => {
                  const isFocused = idx === activeIndex;
                  const whyOpen = Boolean(expandedWhy[s.id]);
                  const decided = s.status !== "new";
                  return (
                    <div
                      key={s.id}
                      onMouseEnter={() => {
                        setActiveIndex(idx);
                        onHoverSuggestion?.(s);
                      }}
                      onMouseLeave={() => onHoverSuggestion?.(null)}
                      style={{
                        border: isFocused ? "1.5px solid #2563eb" : "1px solid #e2e8f0",
                        background: decided ? "#f8fafc" : "#ffffff",
                        borderRadius: 10,
                        padding: 10,
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 6 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>{s.title}</span>
                        <span className={`badge ${severityBadge(s.severity)}`} style={{ flexShrink: 0 }}>
                          {s.confidence?.level || s.severity}
                        </span>
                      </div>

                      <p style={{ margin: 0, fontSize: 12, color: "#334155", lineHeight: 1.45 }}>{s.message}</p>

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="pill-toggle"
                          style={{ fontSize: 11, padding: "3px 8px" }}
                          onClick={() => setExpandedWhy((w) => ({ ...w, [s.id]: !w[s.id] }))}
                        >
                          Why? {whyOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                        </button>

                        {decided ? (
                          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                            <span className="badge badge-slate" style={{ fontSize: 11 }}>
                              {s.status}{s.superseded_reason ? ` — ${s.superseded_reason}` : s.decision_reason ? ` — ${s.decision_reason}` : ""}
                            </span>
                            {(s.status === "accepted" || s.status === "dismissed") && isDoctor && (
                              <button
                                type="button"
                                className="pill-toggle"
                                style={{ fontSize: 10.5, padding: "2px 7px" }}
                                onClick={() => {
                                  setReverseTargetId(s.id);
                                  setReverseReason("");
                                }}
                              >
                                Undo Decision
                              </button>
                            )}
                          </div>
                        ) : (
                          <div style={{ display: "flex", gap: 4 }}>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={!isDoctor || submitting}
                              title={isDoctor ? "Accept note (A)" : "Doctor role required"}
                              onClick={() => handleDecision(s, "accept", "Clinician acknowledged item")}
                            >
                              <Check size={12} /> Accept
                            </button>
                            {s.proposed_change && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                disabled={!isDoctor || submitting}
                                onClick={() => openModify(s)}
                              >
                                <Edit2 size={12} /> Modify
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-danger-outline btn-sm"
                              disabled={!isDoctor || submitting}
                              title={isDoctor ? "Dismiss with reason (D)" : "Doctor role required"}
                              onClick={() => {
                                setDismissTargetId(s.id);
                                setDismissReason("");
                              }}
                            >
                              <X size={12} /> Dismiss
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Dismiss inline reason box */}
                      {dismissTargetId === s.id && (
                        <div style={{ marginTop: 4, display: "flex", gap: 6 }}>
                          <input
                            ref={dismissInputRef}
                            className="form-control"
                            style={{ padding: "5px 8px", fontSize: 12 }}
                            placeholder="Required reason to dismiss..."
                            value={dismissReason}
                            onChange={(e) => setDismissReason(e.target.value)}
                          />
                          <button
                            type="button"
                            className="btn btn-danger-outline btn-sm"
                            disabled={submitting}
                            onClick={() => handleDecision(s, "dismiss", dismissReason)}
                          >
                            Confirm
                          </button>
                        </div>
                      )}

                      {/* Modify & "What changes" preview */}
                      {modifyTarget?.id === s.id && (
                        <div style={{ marginTop: 6, padding: 8, background: "#f0f9ff", border: "1px solid #bae6fd", borderRadius: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                          <div style={{ fontSize: 11.5, fontWeight: 700 }}>
                            Adjust {s.proposed_change?.landmark_code} (Knee-RAS-mm)
                          </div>
                          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 4 }}>
                            {["x", "y", "z"].map((ax) => (
                              <input
                                key={ax}
                                type="number"
                                step="0.5"
                                aria-label={`Modify ${ax}`}
                                className="form-control"
                                style={{ padding: "4px 6px", fontSize: 11.5 }}
                                value={modCoords[ax]}
                                onChange={(e) => {
                                  const next = { ...modCoords, [ax]: Number(e.target.value) };
                                  setModCoords(next);
                                  runPreview(s, next);
                                }}
                              />
                            ))}
                          </div>
                          {whatIfPreview && (
                            <div style={{ fontSize: 11, background: "#fff", padding: 6, borderRadius: 6, border: "1px solid #e2e8f0" }}>
                              <strong>What changes (preview only):</strong>
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 3 }}>
                                {whatIfPreview.measurement_deltas?.slice(0, 4).map((d) => (
                                  <span key={d.code}>
                                    {d.code}: {d.before}→{d.after}{d.unit} ({d.delta >= 0 ? "+" : ""}{d.delta})
                                  </span>
                                ))}
                              </div>
                              <div style={{ marginTop: 3, color: whatIfPreview.top_candidate_changed ? "#92400e" : "#475569" }}>
                                Top implant candidate: {whatIfPreview.top_candidate_before} → {whatIfPreview.top_candidate_after}
                                {whatIfPreview.top_candidate_changed ? " (CHANGED)" : " (unchanged)"}
                              </div>
                            </div>
                          )}
                          <input
                            className="form-control"
                            style={{ padding: "5px 8px", fontSize: 11.5 }}
                            placeholder="Required reason for modification..."
                            value={modReason}
                            onChange={(e) => setModReason(e.target.value)}
                          />
                          <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setModifyTarget(null)}>Cancel</button>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={submitting}
                              onClick={() => handleDecision(s, "modify", modReason, modCoords)}
                            >
                              Confirm & Apply
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Undo/Reverse Decision box */}
                      {reverseTargetId === s.id && (
                        <div style={{ marginTop: 4, display: "flex", gap: 6 }}>
                          <input
                            className="form-control"
                            style={{ padding: "5px 8px", fontSize: 12 }}
                            placeholder="Required reason to reverse prior decision..."
                            value={reverseReason}
                            onChange={(e) => setReverseReason(e.target.value)}
                          />
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={submitting}
                            onClick={() => handleReverse(s)}
                          >
                            Confirm Undo
                          </button>
                        </div>
                      )}

                      {/* Why? Expander */}
                      {whyOpen && (
                        <div style={{ marginTop: 4, padding: 8, background: "#f8fafc", borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                          <div>
                            <strong>Source:</strong> {s.source?.model_id}@{s.source?.model_version} · Rule <code>{s.source?.rule_id}</code>
                          </div>
                          <div>
                            <strong>Evidence:</strong>
                            <ul style={{ margin: "3px 0 0 16px", padding: 0 }}>
                              {(s.evidence || []).map((ev, i) => (
                                <li key={i}>{ev.label}: <strong>{String(ev.value)}</strong> {ev.unit}</li>
                              ))}
                            </ul>
                          </div>
                          {s.confidence?.causes?.length > 0 && (
                            <div>
                              <strong>Uncertainty causes ({s.confidence.thresholds_status || "thresholds not configured"}):</strong>{" "}
                              {s.confidence.causes.slice(0, 3).map((c) => `${c.label} (${c.value})`).join("; ")}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}

      {/* TAB 2: DETAILS (Uncertainty Causes + Model Facts) */}
      {panelTab === "details" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ padding: 10, borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <strong>Uncertainty Breakdown</strong>
              <span className={`badge ${uncertaintyDetail.level === "High" ? "badge-red" : uncertaintyDetail.level === "Low" ? "badge-green" : "badge-amber"}`}>
                {uncertaintyDetail.level || "Moderate"} ({uncertaintyDetail.thresholds_status || "thresholds not configured"})
              </span>
            </div>
            {causes.length > 0 ? (
              <ul style={{ margin: "4px 0 0 16px", padding: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                {causes.map((c) => (
                  <li key={c.id}>
                    <strong>{c.label}:</strong> {String(c.value)} {c.unit} — <em>{c.effect}</em>
                  </li>
                ))}
              </ul>
            ) : (
              <div style={{ color: "#64748b" }}>No detailed uncertainty causes recorded.</div>
            )}
          </div>

          <div style={{ padding: 10, borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 11.5 }}>
            <strong>Mesh Topology vs Anatomical Accuracy</strong>
            <div style={{ color: "#475569", marginTop: 4 }}>
              Watertight topology does not verify patient-specific anatomical accuracy.
            </div>
            {Object.entries(recon?.topology_reports || {}).map(([bone, rep]) => (
              <div key={bone} style={{ marginTop: 6, padding: 6, background: "#fff", borderRadius: 6, border: "1px solid #e2e8f0" }}>
                <strong>{bone.toUpperCase()}</strong> ({rep.mesh_source} · v{rep.version}):
                <div style={{ color: "#475569" }}>
                  {rep.topology_status} · Boundary: {rep.boundary_edges} · Non-manifold: {rep.non_manifold_edges} · Components: {rep.connected_components} · Vol: {rep.signed_volume_mm3} mm³
                </div>
              </div>
            ))}
          </div>

          <div style={{ padding: 10, borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 11.5 }} data-testid="details-what-changed">
            <strong>Version &amp; What Changed (Result v{recon?.result_version || 1})</strong>
            {recon?.what_changed?.length > 0 ? (
              <ul style={{ margin: "4px 0 0 16px", padding: 0 }}>
                {recon.what_changed.slice(0, 5).map((ch, idx) => (
                  <li key={idx}>
                    {ch.action} by {ch.user} ({new Date(ch.timestamp).toLocaleString()})
                  </li>
                ))}
              </ul>
            ) : (
              <div style={{ color: "#64748b", marginTop: 3 }}>Initial reconstruction baseline (Result v1).</div>
            )}
          </div>

          <div style={{ padding: 10, borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 11.5 }} data-testid="details-render-telemetry">
            <strong>Viewer Render Telemetry (Developer)</strong>
            <div style={{ color: "#475569", marginTop: 3 }}>
              {perfInfo ? `Render ${perfInfo.fps} FPS · ${perfInfo.triangles?.toLocaleString?.() || perfInfo.triangles} triangles` : "WebGL telemetry active on desktop viewport."}
            </div>
          </div>

          <div style={{ padding: 10, borderRadius: 8, background: "#ffffff", border: "1px solid #e2e8f0" }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 8 }}>Model Facts ({recon?.model_id})</div>
            <ModelFactsDrawer modelId={recon?.model_id || "OI-RECON-001"} />
          </div>
        </div>
      )}

      {/* TAB 3: DECISION LOG & HUMAN-AI METRICS */}
      {panelTab === "log" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
            <strong>Audit & Research Log</strong>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleExportAudit}>
              Export Audit JSON
            </button>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: "#eff6ff", border: "1px solid #bfdbfe" }}>
            <strong>Human-AI Team Research Metrics</strong>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginTop: 6 }}>
              <div>Accept: <strong>{metrics.counts?.accept ?? 0}</strong></div>
              <div>Modify: <strong>{metrics.counts?.modify ?? 0}</strong></div>
              <div>Dismiss: <strong>{metrics.counts?.dismiss ?? 0}</strong></div>
              <div>Mean decision time: <strong>{metrics.mean_time_to_decision_sec != null ? `${metrics.mean_time_to_decision_sec}s` : "—"}</strong></div>
              <div style={{ gridColumn: "1 / -1" }}>
                Mean AI vs Clinician landmark delta: <strong>{metrics.mean_ai_clinician_delta_mm != null ? `${metrics.mean_ai_clinician_delta_mm} mm` : "—"}</strong>
              </div>
            </div>
          </div>

          {decisions.length === 0 ? (
            <div style={{ color: "#64748b", textAlign: "center", padding: 12 }}>No clinician suggestion decisions logged yet.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {decisions.map((d) => (
                <div key={d.id} style={{ padding: 8, borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
                    <span>{d.decision.toUpperCase()} (Item #{d.suggestion_id})</span>
                    <span>v{d.result_version}</span>
                  </div>
                  <div style={{ color: "#475569", marginTop: 2 }}>{d.reason || "No comment"}</div>
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                    {d.decided_by_email} ({d.decided_by_role}) · Review-first: {d.review_first_used ? "Yes" : "No"} · {new Date(d.created_at).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
