import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Eye,
  Gauge,
  RefreshCw,
  ScanLine,
} from "lucide-react";
import SyntheticDataBadge from "../components/SyntheticDataBadge";
import { api } from "../services/api";

export default function XRayIntelligence({ subjects, activeSubjectId, onSelectSubject }) {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [reconData, setReconData] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [fullLengthMode, setFullLengthMode] = useState(false);
  const [viewConfirmed, setViewConfirmed] = useState(false);
  const [compareBaselineId, setCompareBaselineId] = useState("");
  const [compareFollowupId, setCompareFollowupId] = useState("");
  const [compareResult, setCompareResult] = useState(null);

  const activeSubject = subjects.find((s) => s.id === activeSubjectId) || subjects[0];

  const loadStudyAndAnalyze = async (subjId, isFullLength = fullLengthMode) => {
    if (!subjId) return;
    setLoading(true);
    setErrorMsg("");
    try {
      const rec = await api.getLatestReconstruction(subjId);
      setReconData(rec);
      const studyId = rec?.study_id || rec?.study?.id || 1;
      const res = await api.analyzeXrayIntelligence({
        study_id: studyId,
        full_length_imaging: isFullLength,
      });
      setAnalysis(res);
      setViewConfirmed(false);
      if (!compareBaselineId) setCompareBaselineId(String(studyId));
      if (!compareFollowupId) setCompareFollowupId(String(studyId));
    } catch (err) {
      setErrorMsg(err.message || "Unable to load X-ray intelligence for this subject.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (activeSubjectId) {
      loadStudyAndAnalyze(activeSubjectId, fullLengthMode);
    }
  }, [activeSubjectId]);

  const handleToggleFullLength = async (nextVal) => {
    setFullLengthMode(nextVal);
    if (reconData?.study?.id || activeSubjectId) {
      await loadStudyAndAnalyze(activeSubjectId, nextVal);
    }
  };

  const handleCompareVisits = async () => {
    if (!compareBaselineId || !compareFollowupId) return;
    setLoading(true);
    try {
      const res = await api.compareXrays({
        baseline_study_id: Number(compareBaselineId),
        followup_study_id: Number(compareFollowupId),
      });
      setCompareResult(res);
    } catch (err) {
      setErrorMsg(err.message || "Comparison failed.");
    } finally {
      setLoading(false);
    }
  };

  const viewCls = analysis?.view_classification;
  const qc = analysis?.quality_check;
  const align = analysis?.alignment;
  const oa = analysis?.osteoarthritis;
  const cpak = align?.cpak;

  return (
    <>
      <section className="card" style={{ padding: "14px 20px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <ScanLine size={18} color="#1a56b0" />
            <select
              className="form-control"
              style={{ width: 250 }}
              value={activeSubjectId || ""}
              onChange={(e) => onSelectSubject(Number(e.target.value))}
              aria-label="Select Research Subject"
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.subject_code} · {s.knee_side}
                </option>
              ))}
            </select>
            <SyntheticDataBadge label="Research Prototype · OI-XRAY3D / OI-OA-001" />
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={fullLengthMode}
                onChange={(e) => handleToggleFullLength(e.target.checked)}
              />
              Long-Leg AP Film Available
            </label>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => loadStudyAndAnalyze(activeSubjectId, fullLengthMode)}
              disabled={loading}
            >
              <RefreshCw size={14} /> {loading ? "Analyzing..." : "Re-run Intelligence"}
            </button>
          </div>
        </div>
      </section>

      {errorMsg && (
        <div className="badge badge-red" style={{ padding: "10px 14px", borderRadius: 10 }}>
          <AlertTriangle size={14} /> {errorMsg}
        </div>
      )}

      {/* Top Summary Strip: View Classifier + Extended QC + CPAK + KL Estimate */}
      <section className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Detected X-Ray View (OI-IMG-001)</span>
            <Eye size={16} color="#1a56b0" />
          </div>
          <div className="kpi-bottom" style={{ alignItems: "center" }}>
            <span className="kpi-value" style={{ fontSize: 22 }}>
              {viewCls?.predicted_view || "AP"}
            </span>
            <button
              type="button"
              className={`btn btn-sm ${viewConfirmed ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setViewConfirmed((v) => !v)}
            >
              {viewConfirmed ? "View Confirmed" : "Confirm View"}
            </button>
          </div>
          <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 6 }}>
            Confidence {Math.round((viewCls?.confidence || 0.85) * 100)}% · Rotation {viewCls?.estimated_rotation_deg ?? 0}°
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">CPAK Phenotype (OI-GEO+)</span>
            <Gauge size={16} color="#0f766e" />
          </div>
          <div className="kpi-bottom">
            <span className="kpi-value" style={{ fontSize: 22 }}>{cpak?.cpak_type || "Type II"}</span>
            <span className="badge badge-blue">aHKA {cpak?.ahka_deg ?? 0.2}°</span>
          </div>
          <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 6 }}>
            {cpak?.ahka_band || "Neutral"} · JLO {cpak?.jlo_deg ?? 174.6}° ({cpak?.jlo_band || "Apex Distal"})
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Research KL Grade (OI-OA-001)</span>
            <Activity size={16} color="#b45309" />
          </div>
          <div className="kpi-bottom">
            <span className="kpi-value" style={{ fontSize: 22 }}>KL {oa?.kl_grade_estimate ?? "—"}</span>
            <span className="badge badge-amber">
              {oa?.compartment_pattern || "Pending"}
            </span>
          </div>
          <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 6 }}>
            Clinician review required · Med {oa?.joint_space_narrowing?.medial_jsw_mm ?? "—"} / Lat {oa?.joint_space_narrowing?.lateral_jsw_mm ?? "—"} mm
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Extended QC (OI-QC-001)</span>
            <CheckCircle2 size={16} color="#15803d" />
          </div>
          <div className="kpi-bottom">
            <span className="kpi-value" style={{ fontSize: 19 }}>
              {qc?.overall_status || "Pending"}
            </span>
            <span className="badge badge-slate">
              {(qc?.warnings || []).length} warning(s)
            </span>
          </div>
          <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 6 }}>
            {align ? `${align.available_count}/${align.total_count} alignment parameters active` : "Loading..."}
          </div>
        </div>
      </section>

      {/* Quality Warnings Banner */}
      {(qc?.warnings || []).length > 0 && (
        <section className="card" style={{ borderColor: "#fde68a", background: "#fffbeb" }}>
          <h3 className="card-title" style={{ color: "#92400e", marginBottom: 6 }}>
            Radiograph Quality & Calibration Notices
          </h3>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: "#78350f", display: "grid", gap: 4 }}>
            {qc.warnings.map((w, idx) => (
              <li key={idx}>
                <strong>[{w.view}]</strong> {w.message} <em>(Affects: {w.affects})</em>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Split: 16-Parameter LAMA Alignment Grid + KOALA Osteoarthritis Intelligence */}
      <div className="grid-asymmetric">
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">16-Parameter Alignment & Morphometry (OI-GEO+)</h2>
              <p className="card-subtitle">
                Full-leg metrics (HKA, MAD, lengths, LLD) require Long-Leg AP imaging. Short-knee PREDICTED_AXIS is an unvalidated estimate.
              </p>
            </div>
            <span className="badge badge-slate">Ranges: to be confirmed</span>
          </div>

          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code / Metric</th>
                  <th>Value</th>
                  <th>Category</th>
                  <th>Availability & Source</th>
                </tr>
              </thead>
              <tbody>
                {(align?.parameters || []).map((param) => (
                  <tr key={param.code} title={param.definition}>
                    <td>
                      <strong>{param.code}</strong>
                      <div style={{ fontSize: 11.5, color: "#64748b" }}>{param.name}</div>
                    </td>
                    <td style={{ fontWeight: 700, color: param.value !== null ? "#0f172a" : "#94a3b8" }}>
                      {param.value !== null && param.value !== undefined
                        ? `${param.value} ${param.unit === "class" ? "" : param.unit}`
                        : "Requires Long-Leg Film"}
                    </td>
                    <td>
                      <span className="badge badge-slate">{param.category}</span>
                    </td>
                    <td style={{ fontSize: 11.5, color: "#475569" }}>{param.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Osteoarthritis Intelligence (OI-OA-001)</h2>
              <p className="card-subtitle">
                Research-grade Kellgren-Lawrence proxy, compartment JSW, and OARSI sub-scores for clinician review.
              </p>
            </div>
          </div>

          <div style={{ display: "grid", gap: 12 }}>
            <div style={{ padding: 12, background: "#f8fafc", borderRadius: 10, border: "1px solid #e2e8f0" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong>Kellgren-Lawrence Proxy</strong>
                <span className="badge badge-amber" style={{ fontSize: 14 }}>
                  KL Grade {oa?.kl_grade_estimate ?? "—"} / 4
                </span>
              </div>
              <p style={{ margin: "6px 0 0", fontSize: 12.5, color: "#475569" }}>{oa?.kl_summary}</p>
            </div>

            <div className="grid-2">
              <div style={{ padding: 10, borderRadius: 8, background: "#f1f5f9" }}>
                <div style={{ fontSize: 11.5, color: "#64748b" }}>Medial JSW Estimate</div>
                <strong style={{ fontSize: 18 }}>{oa?.joint_space_narrowing?.medial_jsw_mm ?? "—"} mm</strong>
              </div>
              <div style={{ padding: 10, borderRadius: 8, background: "#f1f5f9" }}>
                <div style={{ fontSize: 11.5, color: "#64748b" }}>Lateral JSW Estimate</div>
                <strong style={{ fontSize: 18 }}>{oa?.joint_space_narrowing?.lateral_jsw_mm ?? "—"} mm</strong>
              </div>
            </div>

            <div>
              <h4 style={{ margin: "4px 0 8px", fontSize: 13 }}>OARSI Ordinal Sub-Scores (0–3 Research Scale)</h4>
              <div style={{ display: "grid", gap: 6, fontSize: 12.5 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Medial Joint-Space Narrowing</span>
                  <strong>{oa?.oarsi_subscores?.medial_jsn ?? 0} / 3</strong>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Lateral Joint-Space Narrowing</span>
                  <strong>{oa?.oarsi_subscores?.lateral_jsn ?? 0} / 3</strong>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Marginal Osteophytes (Edge Contour Proxy)</span>
                  <strong>{oa?.oarsi_subscores?.osteophytes ?? 0} / 3</strong>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Subchondral Sclerosis Index</span>
                  <strong>{oa?.oarsi_subscores?.subchondral_sclerosis ?? 0} / 3</strong>
                </div>
              </div>
            </div>

            <div style={{ fontSize: 11.5, color: "#64748b", background: "#f8fafc", padding: 10, borderRadius: 8 }}>
              <strong>Limitations:</strong> {(oa?.limitations || []).join(" ")}
            </div>
          </div>
        </section>
      </div>

      {/* Cross-Visit X-Ray Comparator */}
      <section className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Serial Radiograph Comparison (Baseline vs Follow-up)</h3>
            <p className="card-subtitle">Compare alignment and JSW changes between two imaging studies.</p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input
              type="number"
              className="form-control"
              style={{ width: 110 }}
              value={compareBaselineId}
              onChange={(e) => setCompareBaselineId(e.target.value)}
              placeholder="Base Study ID"
              min={1}
            />
            <ArrowLeftRight size={15} color="#64748b" />
            <input
              type="number"
              className="form-control"
              style={{ width: 110 }}
              value={compareFollowupId}
              onChange={(e) => setCompareFollowupId(e.target.value)}
              placeholder="Follow-up ID"
              min={1}
            />
            <button className="btn btn-secondary btn-sm" onClick={handleCompareVisits} disabled={loading}>
              Compare Studies
            </button>
          </div>
        </div>

        {compareResult && (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>Baseline</th>
                  <th>Follow-up</th>
                  <th>Signed Delta</th>
                </tr>
              </thead>
              <tbody>
                {(compareResult.parameter_deltas || []).map((d) => (
                  <tr key={d.code}>
                    <td><strong>{d.code}</strong> · {d.name}</td>
                    <td>{d.baseline} {d.unit}</td>
                    <td>{d.followup} {d.unit}</td>
                    <td><strong>{d.delta >= 0 ? `+${d.delta}` : d.delta} {d.unit}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
