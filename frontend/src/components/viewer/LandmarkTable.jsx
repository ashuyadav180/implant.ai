import React, { useMemo, useState } from "react";
import { RotateCcw, RotateCw } from "lucide-react";
import { LANDMARK_DEFINITIONS } from "../../config/clinicalConfig";

function computeEuclideanDelta(lm) {
  const ax = lm.ai_x ?? lm.x;
  const ay = lm.ai_y ?? lm.y;
  const az = lm.ai_z ?? lm.z;
  const dx = Number(lm.x) - Number(ax);
  const dy = Number(lm.y) - Number(ay);
  const dz = Number(lm.z) - Number(az);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function deriveLandmarkStatus(lm) {
  const s = (lm.source || "AI").toLowerCase();
  if (s.includes("clinician") || computeEuclideanDelta(lm) > 0.05) return { label: "Edited", cls: "badge-blue" };
  if (s.includes("review")) return { label: "Reviewed", cls: "badge-green" };
  return { label: "Unreviewed", cls: "badge-slate" };
}

/**
 * Full-width Landmark Table & Side Inspector (Phase 6):
 * - No horizontal scroll on desktop
 * - Inline Active X/Y/Z editing + ±0.5 mm inspector nudges + Reset to AI baseline (after reveal)
 * - Delta from AI (mm), Confidence, Status (Unreviewed | Reviewed | Edited), Undo/Redo counts
 * - Styled code chips for OI-GEO-001 (no stray backticks)
 */
export default function LandmarkTable({
  recon,
  hoveredLandmarkCode,
  selectedLandmarkCode,
  onHoverLandmark,
  onSelectLandmark,
  editCoords,
  setEditCoords,
  amendmentReason,
  setAmendmentReason,
  onSaveLandmark,
  onQuickSaveCoords,
  onUndo,
  onRedo,
  undoCount = 0,
  redoCount = 0,
  saving = false,
  editHistory = [],
  reviewFirstActive = false,
  aiRevealed = true,
  poorlyAligned = false,
}) {
  const landmarks = recon?.landmarks || [];
  const [inlineDrafts, setInlineDrafts] = useState({}); // { [id]: { x, y, z } }
  const [landmarkNote, setLandmarkNote] = useState("");
  const hideAiBaseline = reviewFirstActive && !aiRevealed;

  const selectedLm = useMemo(
    () => landmarks.find((l) => l.code === selectedLandmarkCode) || landmarks[0] || null,
    [landmarks, selectedLandmarkCode]
  );

  const reviewedCount = useMemo(
    () => landmarks.filter((l) => deriveLandmarkStatus(l).label !== "Unreviewed").length,
    [landmarks]
  );

  const handleRowKeyDown = (e, idx) => {
    if (e.key === "ArrowDown" && idx < landmarks.length - 1) {
      e.preventDefault();
      onSelectLandmark?.(landmarks[idx + 1]);
    } else if (e.key === "ArrowUp" && idx > 0) {
      e.preventDefault();
      onSelectLandmark?.(landmarks[idx - 1]);
    }
  };

  const handleNudge = (axis, deltaMm) => {
    if (!selectedLm) return;
    const base = {
      x: editCoords.x !== "" ? Number(editCoords.x) : Number(selectedLm.x),
      y: editCoords.y !== "" ? Number(editCoords.y) : Number(selectedLm.y),
      z: editCoords.z !== "" ? Number(editCoords.z) : Number(selectedLm.z),
    };
    const next = { ...base, [axis]: +(base[axis] + deltaMm).toFixed(1) };
    setEditCoords({ x: String(next.x), y: String(next.y), z: String(next.z) });
    const note = landmarkNote.trim() || `Inspector ${deltaMm >= 0 ? "+" : ""}${deltaMm.toFixed(1)} mm ${axis.toUpperCase()} nudge`;
    onQuickSaveCoords?.(selectedLm, next, note);
  };

  const handleResetToAi = () => {
    if (!selectedLm || hideAiBaseline) return;
    const next = {
      x: Number((selectedLm.ai_x ?? selectedLm.x).toFixed(1)),
      y: Number((selectedLm.ai_y ?? selectedLm.y).toFixed(1)),
      z: Number((selectedLm.ai_z ?? selectedLm.z).toFixed(1)),
    };
    setEditCoords({ x: String(next.x), y: String(next.y), z: String(next.z) });
    onQuickSaveCoords?.(selectedLm, next, "Reset to AI baseline coordinates");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {/* Header row with Undo/Redo & reviewed progress */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ fontSize: 12, color: "#475569", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span>
            Interactive Anatomical Landmarks (<span className="oi-code-chip">OI-GEO-001</span> · Standard RAS mm)
          </span>
          <span className="badge badge-blue" data-testid="landmark-reviewed-count">
            {reviewedCount} of {landmarks.length} reviewed
          </span>
        </div>

        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onUndo} disabled={undoCount === 0 || saving} title="Undo last landmark edit">
            <RotateCcw size={12} /> Undo ({undoCount})
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRedo} disabled={redoCount === 0 || saving} title="Redo landmark edit">
            <RotateCw size={12} /> Redo ({redoCount})
          </button>
        </div>
      </div>

      {/* Main Split: Full-Width Table + Side Inspector */}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 290px", gap: 12, alignItems: "start" }}>
        <div style={{ minWidth: 0 }}>
          <table className="data-table" style={{ width: "100%", tableLayout: "fixed" }} aria-label="Anatomical Landmark Coordinates Table">
            <thead>
              <tr>
                <th style={{ width: poorlyAligned ? "24%" : "22%" }}>Landmark</th>
                <th style={{ width: "18%" }}>AI Baseline</th>
                <th style={{ width: "26%" }}>Active X / Y / Z (mm)</th>
                <th style={{ width: "11%" }}>Delta</th>
                <th style={{ width: "10%" }}>Conf.</th>
                <th style={{ width: "13%" }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {landmarks.map((lm, idx) => {
                const isSel = selectedLandmarkCode === lm.code;
                const isHov = hoveredLandmarkCode === lm.code;
                const draft = inlineDrafts[lm.id];
                const st = deriveLandmarkStatus(lm);
                const delta = computeEuclideanDelta(lm);
                const fullName = LANDMARK_DEFINITIONS[lm.code]?.name || lm.name;

                return (
                  <tr
                    key={lm.id}
                    tabIndex={0}
                    onKeyDown={(e) => handleRowKeyDown(e, idx)}
                    onMouseEnter={() => onHoverLandmark?.(lm.code)}
                    onMouseLeave={() => onHoverLandmark?.(null)}
                    onClick={() => onSelectLandmark?.(lm)}
                    className={`clickable-row ${isSel ? "selected-row" : ""}`}
                    style={{ background: isHov && !isSel ? "#eff6ff" : undefined }}
                  >
                    <td style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                      <span className="oi-code-chip" style={{ marginRight: 5 }}>{lm.code}</span>
                      <span style={{ fontSize: 11.5, fontWeight: 600, color: "#0f172a" }}>{fullName}</span>
                    </td>
                    <td style={{ fontSize: 11, color: "#64748b", fontVariantNumeric: "tabular-nums" }}>
                      {hideAiBaseline ? (
                        <span className="badge badge-amber" style={{ fontSize: 10 }}>Hidden (Review first)</span>
                      ) : (
                        `${Number(lm.ai_x ?? lm.x).toFixed(1)}, ${Number(lm.ai_y ?? lm.y).toFixed(1)}, ${Number(lm.ai_z ?? lm.z).toFixed(1)}`
                      )}
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 4 }}>
                        {["x", "y", "z"].map((ax) => {
                          const val = draft?.[ax] ?? Number(lm[ax]).toFixed(1);
                          return (
                            <input
                              key={ax}
                              type="number"
                              step="0.5"
                              aria-label={`${lm.code} ${ax.toUpperCase()} coordinate`}
                              value={val}
                              onChange={(e) => {
                                const v = e.target.value;
                                setInlineDrafts((prev) => ({
                                  ...prev,
                                  [lm.id]: { x: lm.x, y: lm.y, z: lm.z, ...prev[lm.id], [ax]: v },
                                }));
                              }}
                              onBlur={() => {
                                const d = inlineDrafts[lm.id];
                                if (!d) return;
                                const nx = Number(d.x);
                                const ny = Number(d.y);
                                const nz = Number(d.z);
                                if (Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)) {
                                  if (Math.abs(nx - lm.x) > 0.01 || Math.abs(ny - lm.y) > 0.01 || Math.abs(nz - lm.z) > 0.01) {
                                    onQuickSaveCoords?.(lm, { x: nx, y: ny, z: nz }, "Inline table edit");
                                  }
                                }
                                setInlineDrafts((prev) => {
                                  const cp = { ...prev };
                                  delete cp[lm.id];
                                  return cp;
                                });
                              }}
                              style={{
                                width: "100%",
                                fontSize: 11,
                                padding: "3px 4px",
                                border: "1px solid #cbd5e1",
                                borderRadius: 5,
                                fontVariantNumeric: "tabular-nums",
                              }}
                            />
                          );
                        })}
                      </div>
                    </td>
                    <td style={{ fontSize: 11.5, fontVariantNumeric: "tabular-nums", color: delta > 0.2 ? "#1d4ed8" : "#64748b", fontWeight: delta > 0.2 ? 700 : 400 }}>
                      {hideAiBaseline ? "—" : `${delta.toFixed(1)} mm`}
                    </td>
                    <td style={{ fontSize: 11.5, fontVariantNumeric: "tabular-nums" }}>
                      {Math.round(Number(lm.confidence || 0.75) * 100)}%
                    </td>
                    <td>
                      <span className={`badge ${st.cls}`} style={{ fontSize: 10.5 }}>{st.label}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div style={{ marginTop: 8, fontSize: 11, color: "#64748b" }}>
            Hover or use Up/Down arrows on rows to highlight in 2D radiographs and 3D scene. Deterministic geometry runs via <span className="oi-code-chip">OI-GEO-001</span>.
          </div>
        </div>

        {/* Side Landmark Inspector & Resting Code Legend */}
        <aside
          aria-label="Landmark Side Inspector"
          style={{
            padding: 10,
            borderRadius: 10,
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {selectedLm ? (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <span className="oi-code-chip" style={{ marginRight: 5 }}>{selectedLm.code}</span>
                  <strong style={{ fontSize: 12.5 }}>{LANDMARK_DEFINITIONS[selectedLm.code]?.name || selectedLm.name}</strong>
                </div>
                <button
                  type="button"
                  className="pill-toggle"
                  disabled={hideAiBaseline || saving}
                  onClick={handleResetToAi}
                  title={hideAiBaseline ? "Reveal AI first to reset to baseline" : "Reset coordinates to AI baseline"}
                  style={{ fontSize: 10.5 }}
                >
                  Reset to AI baseline
                </button>
              </div>

              <div style={{ fontSize: 11, color: "#475569" }}>
                {LANDMARK_DEFINITIONS[selectedLm.code]?.description}
              </div>

              {/* ±0.5 mm Quick Nudge Controls */}
              <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                {["x", "y", "z"].map((ax) => (
                  <div key={ax} style={{ display: "grid", gridTemplateColumns: "32px 1fr 48px 48px", gap: 4, alignItems: "center" }}>
                    <span style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase" }}>{ax}</span>
                    <input
                      type="number"
                      step="0.5"
                      className="form-control"
                      style={{ padding: "4px 6px", fontSize: 11.5 }}
                      value={editCoords[ax]}
                      onChange={(e) => setEditCoords((prev) => ({ ...prev, [ax]: e.target.value }))}
                    />
                    <button type="button" className="pill-toggle" onClick={() => handleNudge(ax, -0.5)} disabled={saving} style={{ fontSize: 10.5, padding: "3px 5px" }}>
                      -0.5
                    </button>
                    <button type="button" className="pill-toggle" onClick={() => handleNudge(ax, 0.5)} disabled={saving} style={{ fontSize: 10.5, padding: "3px 5px" }}>
                      +0.5
                    </button>
                  </div>
                ))}
              </div>

              <input
                className="form-control"
                style={{ padding: "5px 8px", fontSize: 11.5 }}
                placeholder="Optional landmark edit note..."
                value={landmarkNote}
                onChange={(e) => setLandmarkNote(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={saving}
                onClick={() => {
                  onQuickSaveCoords?.(selectedLm, editCoords, landmarkNote.trim() || "Inspector coordinate edit");
                  setLandmarkNote("");
                }}
              >
                {saving ? "Saving..." : "Save Landmark Coordinates"}
              </button>
            </>
          ) : null}

          {/* Landmark Code Legend (useful even at rest) */}
          <div style={{ borderTop: "1px solid #cbd5e1", paddingTop: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "#334155", marginBottom: 4 }}>Landmark Code Legend</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, fontSize: 10.5, color: "#475569" }}>
              {Object.values(LANDMARK_DEFINITIONS).map((d) => (
                <button
                  key={d.code}
                  type="button"
                  onMouseEnter={() => onHoverLandmark?.(d.code)}
                  onMouseLeave={() => onHoverLandmark?.(null)}
                  onClick={() => {
                    const match = landmarks.find((l) => l.code === d.code);
                    if (match) onSelectLandmark?.(match);
                  }}
                  style={{
                    background: selectedLandmarkCode === d.code ? "#dbeafe" : "#ffffff",
                    border: "1px solid #e2e8f0",
                    borderRadius: 5,
                    padding: "2px 5px",
                    textAlign: "left",
                    cursor: "pointer",
                    fontSize: 10.5,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                  title={`${d.code}: ${d.name} — ${d.description}`}
                >
                  <strong>{d.code}</strong> · {d.name.split(" ")[0]}
                </button>
              ))}
            </div>
          </div>

          {editHistory.length > 0 && (
            <div style={{ borderTop: "1px solid #cbd5e1", paddingTop: 6, fontSize: 10.5, color: "#475569" }}>
              <strong>Recent Edits ({editHistory.length}):</strong>
              {editHistory.slice(0, 3).map((eh) => (
                <div key={eh.id}>• {eh.landmark_code}: {eh.reason || "Adjusted"} ({eh.editor_name})</div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
