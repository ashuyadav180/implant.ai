import React, { useEffect, useState } from "react";
import { CheckCircle2, Flag, History, Info, Lock, Plus, RefreshCw, X } from "lucide-react";
import SyntheticDataBadge from "../components/SyntheticDataBadge";
import { IMPLANT_THRESHOLDS_TOOLTIP } from "../config/clinicalConfig";
import { api } from "../services/api";
import { speak } from "../voice/OrthoVoice";
import { subscribeVoiceCommands } from "../voice/voiceBus";
import { workspaceContext } from "../voice/workspaceContext";

function fitBadgeClass(tier) {
  if (tier === "closest" || tier === "within_1mm") return "badge-green";
  if (tier === "between") return "badge-blue";
  if (tier === "large" || tier === "small") return "badge-amber";
  return "badge-slate";
}

function formatSignedDiff(val) {
  if (val === undefined || val === null) return "—";
  const rounded = Number(val).toFixed(1);
  return val > 0 ? `+${rounded} mm` : `${rounded} mm`;
}

export default function ImplantSizing({ subjectId, onRefreshSubjects }) {
  const [manufacturers, setManufacturers] = useState([]);
  const [componentTypes, setComponentTypes] = useState([]);
  const [manufacturerFilter, setManufacturerFilter] = useState("All Catalogues");
  const [componentFilter, setComponentFilter] = useState("Femoral CR");
  const [matchResult, setMatchResult] = useState(null);
  const [history, setHistory] = useState([]);
  const [selected, setSelected] = useState(null);
  const [notes, setNotes] = useState("");
  const [amendmentReason, setAmendmentReason] = useState("");
  const [coverage, setCoverage] = useState(null);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [showAddModal, setShowAddModal] = useState(false);
  const [newEntry, setNewEntry] = useState({
    manufacturer: "",
    product_family: "",
    component_type: "Femoral CR",
    size_label: "",
    femoral_ap_depth_mm: 68.0,
    femoral_ml_width_mm: 75.0,
    tibial_ml_width_mm: 73.0,
    catalogue_version: "2026.1",
    source_document: "",
    is_verified: false,
  });

  const runMatching = async (mfg = manufacturerFilter, comp = componentFilter) => {
    if (!subjectId) return;
    setLoading(true);
    setFeedbackMsg("");
    setErrorMsg("");
    try {
      const [cat, res, hist] = await Promise.all([
        api.getImplantCatalogue(),
        api.matchImplants({
          subject_id: subjectId,
          manufacturer: mfg === "All Catalogues" ? null : mfg,
          component_type: comp === "All Components" ? null : comp,
        }),
        api.getImplantHistory(subjectId),
      ]);
      setManufacturers(cat.manufacturers || []);
      setComponentTypes(cat.component_types || []);
      setMatchResult(res);
      setHistory(hist || []);
      const first = res.candidates?.[0] || null;
      setSelected(first);
      setNotes(first?.reviewer_notes || "");
      setAmendmentReason("");
      try {
        const cov = await api.computeImplantCoverage({
          subject_id: subjectId,
          component_id: first?.id || null,
          component_rotation_deg: rotationDeg,
        });
        setCoverage(cov);
      } catch {
        setCoverage(null);
      }
    } catch (err) {
      setErrorMsg(err.message || "Unable to compute implant matches.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runMatching();
  }, [subjectId]);

  useEffect(() => {
    return workspaceContext.registerHandlers("ImplantSizing", {
      getCandidates: () => matchResult?.candidates || [],
      getSelected: () => selected,
      selectCandidate: handleSelectCandidate,
      refreshAfterVoice: async () => {
        await runMatching();
        await onRefreshSubjects?.();
      },
    });
  }, [matchResult, selected, subjectId]);

  useEffect(() => {
    return subscribeVoiceCommands(async ({ intent, params }) => {
      if (intent === "readout.top_match") {
        const top = selected || matchResult?.candidates?.[0];
        if (!top) {
          speak("No implant candidate loaded.");
          return;
        }
        const diffs = Object.entries(top.dimension_diffs || {})
          .map(([k, d]) => `${k} ${Number(d.diff) >= 0 ? "plus" : "minus"} ${Math.abs(Number(d.diff)).toFixed(1)} millimeters`)
          .join(", ");
        speak(`Closest dimensional candidate is ${top.product_family} ${top.size_label} (${top.fit_label}), ${diffs}. Requires clinician review.`);
      } else if (intent === "clinical.approve" && params?.voiceConfirmed) {
        const cand = selected || matchResult?.candidates?.[0];
        if (!cand) return;
        const voiceNote = notes.trim() ? `${notes.trim()} [source: voice]` : "Marked reviewed via confirmed OrthoVoice command [source: voice]";
        setNotes(voiceNote);
        setSaving(true);
        try {
          await api.recordImplantDecision({
            subject_id: subjectId,
            component_id: cand.component_id,
            decision: "Reviewed",
            reviewer_notes: voiceNote,
            amendment_reason: amendmentReason || "Confirmed voice review (source=voice)",
          });
          setFeedbackMsg(`${cand.product_family} · ${cand.size_label} marked Reviewed via OrthoVoice (source=voice).`);
          await runMatching();
          await onRefreshSubjects?.();
        } catch (err) {
          setErrorMsg(err.message || "Voice review failed.");
        } finally {
          setSaving(false);
        }
      } else if (intent === "clinical.flag" && params?.voiceConfirmed) {
        setErrorMsg("Please enter or dictate a specific clinical flag reason in Reviewer Notes.");
      }
    });
  }, [selected, matchResult, subjectId, notes, amendmentReason]);

  const handleSelectCandidate = (cand) => {
    setSelected(cand);
    setNotes(cand.reviewer_notes || "");
    setAmendmentReason("");
    setFeedbackMsg("");
    setErrorMsg("");
  };

  const handleDecision = async (decision) => {
    if (!selected) return;
    setErrorMsg("");
    setFeedbackMsg("");
    if (decision === "Flagged" && !notes.trim()) {
      setErrorMsg("Please enter a short reason in Reviewer Notes before flagging an issue.");
      return;
    }
    if (matchResult?.is_locked && !amendmentReason.trim() && !notes.trim()) {
      setErrorMsg("This case is locked after review. Provide an amendment reason to record an update.");
      return;
    }

    setSaving(true);
    try {
      const res = await api.recordImplantDecision({
        subject_id: subjectId,
        component_id: selected.component_id,
        decision,
        reviewer_notes: notes,
        amendment_reason: amendmentReason,
      });
      setFeedbackMsg(
        `${selected.product_family} · ${selected.size_label} marked as ${decision}${res.is_amendment ? " (amendment logged)" : ""}.`
      );
      const hist = await api.getImplantHistory(subjectId);
      setHistory(hist || []);
      setMatchResult((prev) =>
        prev
          ? {
              ...prev,
              is_locked: decision === "Reviewed" ? true : prev.is_locked,
              candidates: prev.candidates.map((c) =>
                c.component_id === selected.component_id
                  ? {
                      ...c,
                      reviewer_status: decision,
                      reviewer_notes: notes,
                      reviewer_name: res.reviewer_name,
                      reviewer_role: res.reviewer_role,
                      reviewed_at: res.reviewed_at,
                      reviewed_model_version: res.model_version,
                    }
                  : c
              ),
            }
          : prev
      );
      setSelected((s) =>
        s
          ? {
              ...s,
              reviewer_status: decision,
              reviewer_notes: notes,
              reviewer_name: res.reviewer_name,
              reviewer_role: res.reviewer_role,
              reviewed_at: res.reviewed_at,
              reviewed_model_version: res.model_version,
            }
          : s
      );
      setAmendmentReason("");
      await onRefreshSubjects?.();
    } catch (err) {
      setErrorMsg(err.message || "Failed to save decision.");
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCatalogueEntry = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg("");
    try {
      await api.addImplantCatalogueEntry({
        ...newEntry,
        femoral_ap_depth_mm: Number(newEntry.femoral_ap_depth_mm),
        femoral_ml_width_mm: Number(newEntry.femoral_ml_width_mm),
        tibial_ml_width_mm: Number(newEntry.tibial_ml_width_mm),
      });
      setShowAddModal(false);
      await runMatching();
      setFeedbackMsg(`Added catalogue item ${newEntry.product_family} · ${newEntry.size_label}.`);
    } catch (err) {
      setErrorMsg(err.message || "Could not add catalogue entry.");
    } finally {
      setSaving(false);
    }
  };

  const sidePrefix = matchResult?.knee_side || "Left Knee";
  const isSelectedTibial = (selected?.component_type || "").toLowerCase().includes("tibia");
  const isFilterTibial = componentFilter.toLowerCase().includes("tibia");
  const comparisonRows = isSelectedTibial
    ? [{ key: "Tibia", label: "Tibia ML Width" }]
    : [
        { key: "Depth", label: "Femur AP Depth" },
        { key: "Width", label: "Femur ML Width" },
      ];

  return (
    <>
      {/* Filter Bar */}
      <section className="card">
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr auto auto",
            gap: 12,
            alignItems: "end",
          }}
        >
          <div>
            <label className="form-label">Manufacturer Catalogue</label>
            <select
              className="form-control"
              value={manufacturerFilter}
              onChange={(e) => setManufacturerFilter(e.target.value)}
            >
              <option>All Catalogues</option>
              {manufacturers.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="form-label">Knee Side & Component</label>
            <select
              className="form-control"
              value={componentFilter}
              onChange={(e) => setComponentFilter(e.target.value)}
            >
              <option value="Femoral CR">{sidePrefix} · Femoral CR</option>
              {componentTypes
                .filter((t) => t !== "Femoral CR")
                .map((t) => (
                  <option key={t} value={t}>
                    {sidePrefix} · {t}
                  </option>
                ))}
              <option value="All Components">{sidePrefix} · All Components</option>
            </select>
          </div>

          <button
            className="btn btn-primary"
            onClick={() => runMatching(manufacturerFilter, componentFilter)}
            disabled={loading}
          >
            <RefreshCw size={15} />
            <span>{loading ? "Updating..." : "Update Matches"}</span>
          </button>

          <button className="btn btn-secondary" onClick={() => setShowAddModal(true)}>
            <Plus size={15} /> Add Catalogue
          </button>
        </div>
      </section>

      {feedbackMsg && (
        <div className="badge badge-green" style={{ padding: "8px 14px", borderRadius: 10, alignSelf: "flex-start" }}>
          <CheckCircle2 size={14} /> {feedbackMsg}
        </div>
      )}
      {errorMsg && (
        <div className="badge badge-red" style={{ padding: "8px 14px", borderRadius: 10, alignSelf: "flex-start" }}>
          {errorMsg}
        </div>
      )}

      {/* Main Comparison Split */}
      <div className="grid-asymmetric">
        <section className="card">
          <div className="card-header">
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <h2 className="card-title">Dimensional Candidates</h2>
                <SyntheticDataBadge label="Illustrative / Demo Data" />
              </div>
              <p className="card-subtitle">
                Rule-based mm comparison for {matchResult?.subject_code || "Subject"} (OI-IMPLANT-001) ·{" "}
                <strong data-testid="implants-result-version">
                  Result v{matchResult?.result_version || 1}
                </strong>
                {matchResult?.reconstruction_updated_at
                  ? ` · ${new Date(matchResult.reconstruction_updated_at).toLocaleString()}`
                  : ""}
              </p>
            </div>
            <span title={IMPLANT_THRESHOLDS_TOOLTIP} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "#475569", cursor: "help" }}>
              <Info size={14} /> Size thresholds
            </span>
          </div>

          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Implant Option</th>
                  <th>{isFilterTibial ? "ML (mm)" : "AP × ML (mm)"}</th>
                  <th>Dimensional Note</th>
                </tr>
              </thead>
              <tbody>
                {(matchResult?.candidates || []).map((cand) => {
                  const isSel = selected?.component_id === cand.component_id;
                  const isTib = (cand.component_type || "").toLowerCase().includes("tibia");
                  return (
                    <tr
                      key={cand.component_id}
                      className={`clickable-row ${isSel ? "selected-row" : ""}`}
                      onClick={() => handleSelectCandidate(cand)}
                    >
                      <td>
                        <div style={{ fontWeight: 700 }}>
                          {cand.product_family} · {cand.size_label}
                        </div>
                        <div style={{ fontSize: 12, color: "#64748b" }}>
                          {cand.manufacturer} · {cand.component_type} · Status: <strong>{cand.catalogue_status}</strong>
                        </div>
                      </td>
                      <td>
                        {isTib
                          ? `${cand.tibial_ml_width_mm.toFixed(1)} mm`
                          : `${cand.femoral_ap_depth_mm.toFixed(1)} × ${cand.femoral_ml_width_mm.toFixed(1)}`}
                      </td>
                      <td>
                        <span
                          className={`badge ${fitBadgeClass(cand.fit_tier)}`}
                          title={IMPLANT_THRESHOLDS_TOOLTIP}
                        >
                          {cand.fit_label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          {selected ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="card-header" style={{ marginBottom: 0 }}>
                <div>
                  <h2 className="card-title">
                    {selected.product_family} · {selected.size_label}
                  </h2>
                  <p className="card-subtitle">
                    Signed millimetre differences (knee − implant) for {matchResult?.subject_code}
                  </p>
                </div>
                <span className={`badge ${fitBadgeClass(selected.fit_tier)}`} title={IMPLANT_THRESHOLDS_TOOLTIP}>
                  {selected.fit_label}
                </span>
              </div>

              {matchResult?.is_locked && (
                <div className="badge badge-amber" style={{ whiteSpace: "normal", lineHeight: 1.4 }}>
                  <Lock size={13} style={{ flexShrink: 0 }} />
                  <span>Case locked after review. Submitting an update logs an audited amendment.</span>
                </div>
              )}

              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Dimension</th>
                      <th>Knee</th>
                      <th>Implant</th>
                      <th>Diff (knee − implant)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparisonRows.map((row) => {
                      const d = selected.dimension_diffs?.[row.key];
                      return (
                        <tr key={row.key}>
                          <td style={{ fontWeight: 600 }}>{row.label}</td>
                          <td>{d ? `${d.knee.toFixed(1)} mm` : "—"}</td>
                          <td>{d ? `${d.implant.toFixed(1)} mm` : "—"}</td>
                          <td style={{ fontWeight: 600 }}>{d ? formatSignedDiff(d.diff) : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div style={{ fontSize: 12, color: "#475569", background: "#f8fafc", padding: 10, borderRadius: 8, border: "1px solid #e2e8f0" }}>
                <div>
                  <strong>Catalogue Status:</strong> {selected.catalogue_status} ({selected.verification_status})
                </div>
                <div>
                  <strong>Source Document:</strong> {selected.source_document || "Illustrative placeholder — manufacturer source required"}
                </div>
                <div>
                  <strong>Match Version:</strong> {selected.reviewed_model_version || selected.model_version}
                </div>
                {selected.reviewer_name && (
                  <div style={{ marginTop: 4 }}>
                    <strong>Last Reviewed:</strong> {selected.reviewer_name} ({selected.reviewer_role || "clinician"})
                    {selected.reviewed_at ? ` · ${new Date(selected.reviewed_at).toLocaleString()}` : ""}
                  </div>
                )}
              </div>

              <div>
                <label className="form-label">
                  Reviewer Notes {matchResult?.is_locked ? "" : "(required if flagging an issue)"}
                </label>
                <textarea
                  rows={3}
                  className="form-control"
                  placeholder="Enter clinician notes or reason if flagging..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>

              {matchResult?.is_locked && (
                <div>
                  <label className="form-label">Amendment Reason (required for locked case updates)</label>
                  <input
                    className="form-control"
                    placeholder="Reason for post-review amendment..."
                    value={amendmentReason}
                    onChange={(e) => setAmendmentReason(e.target.value)}
                  />
                </div>
              )}

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <button
                  className="btn btn-danger-outline"
                  onClick={() => handleDecision("Flagged")}
                  disabled={saving}
                >
                  <Flag size={14} /> Flag Issue
                </button>
                <button
                  className="btn btn-primary"
                  onClick={() => handleDecision("Reviewed")}
                  disabled={saving}
                >
                  <CheckCircle2 size={14} /> Mark as reviewed
                </button>
              </div>
            </div>
          ) : (
            <div style={{ color: "#64748b", fontSize: 13 }}>
              Select an implant candidate to inspect side-by-side millimetre differences.
            </div>
          )}
        </section>
      </div>

      {/* OI-IMPLANT+: 3D Overhang & Coverage Evaluation */}
      {coverage && (
        <section className="card">
          <div className="card-header">
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <h3 className="card-title">3D Overhang & Coverage Estimate (OI-IMPLANT+)</h3>
                <SyntheticDataBadge label="Geometric Estimate" />
              </div>
              <p className="card-subtitle">
                Evaluates femoral/tibial ML coverage, mediolateral overhang, and AP notching margin under component rotation.
              </p>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>Axial Rotation: {rotationDeg}°</span>
              <input
                type="range"
                min={-5}
                max={5}
                step={0.5}
                value={rotationDeg}
                onChange={async (e) => {
                  const rot = Number(e.target.value);
                  setRotationDeg(rot);
                  try {
                    const cov = await api.computeImplantCoverage({
                      subject_id: subjectId,
                      component_id: selected?.id || null,
                      component_rotation_deg: rot,
                    });
                    setCoverage(cov);
                  } catch {
                    // ignore
                  }
                }}
              />
            </div>
          </div>
          <div className="kpi-grid">
            <div style={{ padding: 12, borderRadius: 10, background: "#f8fafc" }}>
              <div style={{ fontSize: 11.5, color: "#64748b" }}>Femoral ML Coverage</div>
              <strong style={{ fontSize: 20 }}>{coverage.femoral_coverage_pct}%</strong>
            </div>
            <div style={{ padding: 12, borderRadius: 10, background: "#f8fafc" }}>
              <div style={{ fontSize: 11.5, color: "#64748b" }}>Tibial ML Coverage</div>
              <strong style={{ fontSize: 20 }}>{coverage.tibial_coverage_pct}%</strong>
            </div>
            <div style={{ padding: 12, borderRadius: 10, background: "#f8fafc" }}>
              <div style={{ fontSize: 11.5, color: "#64748b" }}>Medial / Lateral Overhang</div>
              <strong style={{ fontSize: 18 }}>
                {coverage.medial_overhang_mm} / {coverage.lateral_overhang_mm} mm
              </strong>
            </div>
            <div style={{ padding: 12, borderRadius: 10, background: "#f8fafc" }}>
              <div style={{ fontSize: 11.5, color: "#64748b" }}>Anterior Notching Margin</div>
              <strong style={{ fontSize: 20 }}>{coverage.anterior_notching_risk_mm} mm</strong>
            </div>
          </div>
          {(coverage.warnings || []).length > 0 && (
            <div className="badge badge-amber" style={{ marginTop: 10, padding: "6px 12px" }}>
              {coverage.warnings.join(" · ")}
            </div>
          )}
        </section>
      )}

      {/* Audit History */}
      {history.length > 0 && (
        <section className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <History size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />
                Implant Review & Audit History
              </h3>
            </div>
          </div>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Candidate</th>
                  <th>Manufacturer</th>
                  <th>Note</th>
                  <th>Status</th>
                  <th>Reviewer</th>
                  <th>Version</th>
                </tr>
              </thead>
              <tbody>
                {history.slice(0, 8).map((h) => (
                  <tr key={h.id}>
                    <td style={{ fontWeight: 600 }}>{h.label}</td>
                    <td>{h.manufacturer}</td>
                    <td>{h.fit_label}</td>
                    <td>
                      <span
                        className={`badge ${
                          h.reviewer_status === "Reviewed"
                            ? "badge-green"
                            : h.reviewer_status === "Flagged"
                            ? "badge-red"
                            : "badge-slate"
                        }`}
                      >
                        {h.reviewer_status}
                      </span>
                    </td>
                    <td style={{ fontSize: 12, color: "#475569" }}>
                      {h.reviewer_name ? `${h.reviewer_name} (${h.reviewer_role || "clinician"})` : "—"}
                    </td>
                    <td style={{ fontSize: 11.5, color: "#64748b" }}>{h.model_version}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Add Catalogue Entry Modal */}
      {showAddModal && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Add Implant Catalogue Component</h3>
                <p className="card-subtitle">Only mark Verified when backed by an authorised manufacturer source document.</p>
              </div>
              <button className="btn btn-secondary btn-sm" onClick={() => setShowAddModal(false)}>
                <X size={14} />
              </button>
            </div>
            <form onSubmit={handleCreateCatalogueEntry} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="grid-2">
                <div>
                  <label className="form-label">Manufacturer</label>
                  <input
                    className="form-control"
                    placeholder="Manufacturer name"
                    value={newEntry.manufacturer}
                    onChange={(e) => setNewEntry((s) => ({ ...s, manufacturer: e.target.value }))}
                    required
                  />
                </div>
                <div>
                  <label className="form-label">Product Family</label>
                  <input
                    className="form-control"
                    placeholder="Product family"
                    value={newEntry.product_family}
                    onChange={(e) => setNewEntry((s) => ({ ...s, product_family: e.target.value }))}
                    required
                  />
                </div>
              </div>
              <div className="grid-2">
                <div>
                  <label className="form-label">Component Type</label>
                  <select
                    className="form-control"
                    value={newEntry.component_type}
                    onChange={(e) => setNewEntry((s) => ({ ...s, component_type: e.target.value }))}
                  >
                    <option>Femoral CR</option>
                    <option>Femoral PS</option>
                    <option>Tibial Baseplate</option>
                  </select>
                </div>
                <div>
                  <label className="form-label">Size Label</label>
                  <input
                    className="form-control"
                    placeholder="e.g. Size 4"
                    value={newEntry.size_label}
                    onChange={(e) => setNewEntry((s) => ({ ...s, size_label: e.target.value }))}
                    required
                  />
                </div>
              </div>
              <div className="grid-3">
                <div>
                  <label className="form-label">AP Depth (mm)</label>
                  <input
                    type="number"
                    step="0.1"
                    className="form-control"
                    value={newEntry.femoral_ap_depth_mm}
                    onChange={(e) => setNewEntry((s) => ({ ...s, femoral_ap_depth_mm: e.target.value }))}
                    required
                  />
                </div>
                <div>
                  <label className="form-label">ML Width (mm)</label>
                  <input
                    type="number"
                    step="0.1"
                    className="form-control"
                    value={newEntry.femoral_ml_width_mm}
                    onChange={(e) => setNewEntry((s) => ({ ...s, femoral_ml_width_mm: e.target.value }))}
                    required
                  />
                </div>
                <div>
                  <label className="form-label">Tibia Width (mm)</label>
                  <input
                    type="number"
                    step="0.1"
                    className="form-control"
                    value={newEntry.tibial_ml_width_mm}
                    onChange={(e) => setNewEntry((s) => ({ ...s, tibial_ml_width_mm: e.target.value }))}
                    required
                  />
                </div>
              </div>
              <div className="grid-2">
                <div>
                  <label className="form-label">Catalogue Version</label>
                  <input
                    className="form-control"
                    value={newEntry.catalogue_version}
                    onChange={(e) => setNewEntry((s) => ({ ...s, catalogue_version: e.target.value }))}
                    required
                  />
                </div>
                <div>
                  <label className="form-label">Source Document (manufacturer IFU)</label>
                  <input
                    className="form-control"
                    placeholder="Leave empty if illustrative"
                    value={newEntry.source_document}
                    onChange={(e) => setNewEntry((s) => ({ ...s, source_document: e.target.value }))}
                  />
                </div>
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                <input
                  type="checkbox"
                  checked={newEntry.is_verified}
                  onChange={(e) => setNewEntry((s) => ({ ...s, is_verified: e.target.checked }))}
                />
                <span>Mark as manufacturer-verified (requires source document)</span>
              </label>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowAddModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  Save Component
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
