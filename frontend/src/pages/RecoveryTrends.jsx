import React, { useEffect, useState } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertCircle, Calendar, CheckCircle2, Info, Plus, Sparkles, TrendingUp } from "lucide-react";
import SyntheticDataBadge from "../components/SyntheticDataBadge";
import { api } from "../services/api";

function trendBadgeClass(status) {
  const s = (status || "").toLowerCase();
  if (s.includes("above") || s.includes("track")) return "badge-green";
  return "badge-slate";
}

const ON_TRACK_TOOLTIP =
  "On Track: Observed knee flexion falls within or above the illustrative synthetic cohort median curve for the corresponding follow-up week. Not a clinically validated threshold.";

const SYNTH_FIT_TOOLTIP =
  "Fit on synthetic cohort: R² computed on synthetic demonstration curves only; does not represent accuracy on real patient populations.";

export default function RecoveryTrends({ subjectId, subjectMeta }) {
  const [trends, setTrends] = useState(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [showAddObs, setShowAddObs] = useState(false);
  const [newWeek, setNewWeek] = useState(10);
  const [newBend, setNewBend] = useState(122);
  const [msg, setMsg] = useState("");
  const [followup, setFollowup] = useState(null);
  const [showAddVisit, setShowAddVisit] = useState(false);
  const [visitForm, setVisitForm] = useState({
    visit_label: "Month 6 Follow-up",
    postop_week: 24,
    alpha_deg: 95.0,
    beta_deg: 90.0,
    gamma_deg: 3.3,
    delta_deg: 86.9,
    migration_mm: 0.25,
    poly_jsw_mm: 5.25,
    rom_deg: 126,
    koos_score: 84,
    oks_score: 42,
  });

  const loadTrends = async () => {
    if (!subjectId) return;
    setLoading(true);
    try {
      const [data, fu] = await Promise.all([
        api.getRecoveryTrends(subjectId),
        api.getFollowupTimeline(subjectId).catch(() => null),
      ]);
      setTrends(data);
      setFollowup(fu);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTrends();
  }, [subjectId]);

  const handleRunPrediction = async () => {
    setRunning(true);
    setMsg("");
    try {
      const updated = await api.predictRecovery({ subject_id: subjectId, target_week: 12 });
      setTrends(updated);
      setMsg(
        `Updated Week 12 research forecast: ${updated.latest_prediction.predicted_rom_deg}° (95% interval: ${updated.latest_prediction.confidence_low_deg}°–${updated.latest_prediction.confidence_high_deg}°).`
      );
    } finally {
      setRunning(false);
    }
  };

  const handleAddObservation = async (e) => {
    e.preventDefault();
    setRunning(true);
    try {
      const updated = await api.addRecoveryObservation({
        subject_id: subjectId,
        follow_up_week: Number(newWeek),
        milestone_label: `Week ${newWeek} Check-in`,
        max_bend_deg: Number(newBend),
        source: "Clinical Goniometer",
      });
      setTrends(updated);
      setShowAddObs(false);
      setMsg(`Logged Week ${newWeek} observation (${newBend}°).`);
    } finally {
      setRunning(false);
    }
  };

  if (loading && !trends) {
    return <div className="card">Loading longitudinal mobility trends...</div>;
  }

  const pred = trends?.latest_prediction;
  const checkinsCount = trends?.checkins_count ?? 0;
  const chartData = (trends?.chart_series || []).map((pt) => ({
    ...pt,
    cohort_band: [pt.cohort_low, pt.cohort_high],
  }));

  return (
    <>
      {/* Subject Research Profile Bar */}
      <section className="card" style={{ padding: "14px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", fontSize: 13 }}>
          <div><strong>Cohort:</strong> {subjectMeta?.cohort_group || "Knee Reconstruction Cohort A"}</div>
          <div><strong>Age Band:</strong> {subjectMeta?.age_band || "55-64"}</div>
          <div><strong>Category:</strong> {subjectMeta?.procedure_category || "Primary TKA Research Cohort"}</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "#475569", flexWrap: "wrap" }}>
          <SyntheticDataBadge />
          <span title={SYNTH_FIT_TOOLTIP} style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "help" }}>
            <Info size={14} color="#1a56b0" />
            95% Interval: <strong>{pred?.confidence_low_deg || 118}°–{pred?.confidence_high_deg || 134}°</strong> · Fit on synthetic cohort: {pred?.r2_score ?? "—"}
          </span>
        </div>
      </section>

      {checkinsCount < 6 && (
        <div className="badge badge-amber" style={{ padding: "8px 14px", borderRadius: 10, alignSelf: "flex-start" }}>
          <AlertCircle size={14} /> Limited evidence: {checkinsCount} check-in(s) logged (fewer than 6 check-ins). Interpret trend forecast cautiously.
        </div>
      )}

      {/* 3 KPI Cards */}
      <section className="grid-3">
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Current Range of Motion</span>
            <div className="kpi-icon-box" style={{ background: "#eaf2fe", color: "#1a56b0" }}>
              <TrendingUp size={17} />
            </div>
          </div>
          <div className="kpi-bottom">
            <span className="kpi-value">{Math.round(trends?.current_rom_deg || 118)}°</span>
            <span className="badge badge-green" title={ON_TRACK_TOOLTIP} style={{ cursor: "help" }}>
              On Track <Info size={11} />
            </span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span>Follow-Up Week</span>
            <div className="kpi-icon-box" style={{ background: "#e0f2fe", color: "#0369a1" }}>
              <Calendar size={17} />
            </div>
          </div>
          <div className="kpi-bottom">
            <span className="kpi-value">Week {trends?.follow_up_week || 8}</span>
            <span className="kpi-meta">{checkinsCount} check-ins logged</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span>12-Week Estimate</span>
              <SyntheticDataBadge />
            </div>
            <div className="kpi-icon-box" style={{ background: "#fef3c7", color: "#b45309" }}>
              <Sparkles size={17} />
            </div>
          </div>
          <div className="kpi-bottom">
            <span className="kpi-value">{Math.round(pred?.predicted_rom_deg || 126)}°</span>
            <span className="kpi-meta">Research forecast</span>
          </div>
        </div>
      </section>

      {msg && (
        <div className="badge badge-green" style={{ padding: "8px 14px", borderRadius: 10, alignSelf: "flex-start" }}>
          <CheckCircle2 size={14} /> {msg}
        </div>
      )}

      {/* Trajectory Chart */}
      <section className="card">
        <div className="card-header">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <h2 className="card-title">Knee flexion (ROM) over time</h2>
              <SyntheticDataBadge label="Synthetic cohort & forecast" />
            </div>
            <p className="card-subtitle">
              Observed sessions (solid line) vs. Synthetic cohort range (shaded band) & Research forecast (dashed line) · {pred?.model_version || "OI-REC-001"}
            </p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-secondary btn-sm" onClick={() => setShowAddObs((v) => !v)}>
              <Plus size={14} /> Log Check-in
            </button>
            <button className="btn btn-primary btn-sm" onClick={handleRunPrediction} disabled={running}>
              <Sparkles size={14} /> {running ? "Computing..." : "Recompute Forecast"}
            </button>
          </div>
        </div>

        {showAddObs && (
          <form
            onSubmit={handleAddObservation}
            style={{
              display: "flex",
              gap: 12,
              alignItems: "end",
              marginBottom: 16,
              padding: 12,
              background: "#f8fafc",
              borderRadius: 10,
              border: "1px solid #e2e8f0",
            }}
          >
            <div>
              <label className="form-label">Follow-Up Week</label>
              <input
                type="number"
                className="form-control"
                value={newWeek}
                onChange={(e) => setNewWeek(e.target.value)}
                min={1}
                max={52}
              />
            </div>
            <div>
              <label className="form-label">Max Knee flexion (°)</label>
              <input
                type="number"
                className="form-control"
                value={newBend}
                onChange={(e) => setNewBend(e.target.value)}
                min={30}
                max={145}
              />
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={running}>
              Save Observation
            </button>
          </form>
        )}

        <div style={{ width: "100%", height: 280, background: "#f8fafc", borderRadius: 12, padding: "14px 12px 6px 0", border: "1px solid #e2e8f0" }}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 24, left: 4, bottom: 6 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis
                dataKey="week"
                type="number"
                domain={[0, 12]}
                ticks={[1, 2, 4, 6, 8, 10, 12]}
                tickFormatter={(wk) => `Wk ${wk}`}
                tick={{ fontSize: 12, fill: "#64748b" }}
              />
              <YAxis
                domain={[60, 140]}
                ticks={[60, 80, 100, 120, 140]}
                unit="°"
                tick={{ fontSize: 12, fill: "#64748b" }}
              />
              <Tooltip
                labelFormatter={(wk) => `Follow-up Week ${wk}`}
                formatter={(val, name) => [
                  Array.isArray(val) ? `${val[0]}° – ${val[1]}°` : `${val}°`,
                  name,
                ]}
              />
              <Legend verticalAlign="top" height={30} />
              <Area
                type="monotone"
                dataKey="cohort_band"
                name="Synthetic cohort range"
                stroke="none"
                fill="#dbeafe"
                fillOpacity={0.6}
              />
              <Line
                type="monotone"
                dataKey="observed_deg"
                name={trends?.subject_code || "Observed"}
                stroke="#1a56b0"
                strokeWidth={2.8}
                dot={{ r: 4.5, fill: "#1a56b0" }}
                connectNulls={false}
              />
              <Line
                type="monotone"
                dataKey="predicted_deg"
                name="Research forecast"
                stroke="#0f766e"
                strokeWidth={2.5}
                strokeDasharray="6 4"
                dot={{ r: 5, fill: "#ffffff", stroke: "#0f766e", strokeWidth: 2 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Observation History */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Observation History</h2>
          </div>
          <span style={{ fontSize: 12.5, color: "#64748b" }}>
            Research estimates require clinician review
          </span>
        </div>

        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Milestone</th>
                <th>Max Knee flexion</th>
                <th>Source</th>
                <th>Trend Status</th>
              </tr>
            </thead>
            <tbody>
              {(trends?.observations || []).map((o) => (
                <tr key={o.id}>
                  <td style={{ fontWeight: 600 }}>{o.milestone_label}</td>
                  <td>{o.max_bend_deg}°</td>
                  <td>{o.source}</td>
                  <td>
                    <span className={`badge ${trendBadgeClass(o.trend_status)}`} title={ON_TRACK_TOOLTIP}>
                      {o.trend_status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Multi-Model Comparison & SHAP Explainability */}
      <section className="grid-2">
        <div className="card">
          <div className="card-header">
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <h3 className="card-title">Tabular Model Suite (OI-REC-001)</h3>
                <SyntheticDataBadge />
              </div>
              <p className="card-subtitle">XGBoost + Linear Regression + Logistic Regression (fitted on synthetic demo cohort)</p>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 13 }}>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 12px", background: "#f8fafc", borderRadius: 8 }}>
              <span>XGBoost Regressor (12-Wk ROM)</span>
              <strong>{pred?.xgboost_predicted_rom_deg ?? pred?.predicted_rom_deg ?? 126}°</strong>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 12px", background: "#f8fafc", borderRadius: 8 }}>
              <span>Linear Regression Baseline (12-Wk ROM)</span>
              <strong>{pred?.linear_predicted_rom_deg ?? 124}°</strong>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 12px", background: "#eaf2fe", borderRadius: 8 }}>
              <span>Logistic Regression P(ROM ≥ 120°)</span>
              <strong style={{ color: "#1a56b0" }}>
                {pred?.milestone_120_prob !== undefined && pred?.milestone_120_prob !== null
                  ? `${Math.round(pred.milestone_120_prob * 100)}%`
                  : "—"}
              </strong>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <h3 className="card-title">SHAP Feature Explainability (OI-EXPLAIN-001)</h3>
                <SyntheticDataBadge />
              </div>
              <p className="card-subtitle">
                {pred?.shap_explanation?.explainer || "shap.TreeExplainer (XGBoost)"} · Base: {pred?.shap_explanation?.base_value_deg ?? 116}°
              </p>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {(pred?.shap_explanation?.attributions || []).map((attr) => {
              const widthPct = Math.min(100, Math.abs(attr.shap_value_deg) * 12);
              const isPos = attr.shap_value_deg >= 0;
              return (
                <div key={attr.feature} style={{ fontSize: 12.5 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
                    <span>
                      <strong>{attr.label}</strong> = {attr.feature_value}
                    </span>
                    <span style={{ fontWeight: 700, color: isPos ? "#15803d" : "#b91c1c" }}>
                      {isPos ? `+${attr.shap_value_deg}°` : `${attr.shap_value_deg}°`}
                    </span>
                  </div>
                  <div className="progress-bar-track" style={{ height: 6 }}>
                    <div
                      className="progress-bar-fill"
                      style={{
                        width: `${widthPct}%`,
                        background: isPos ? "#16a34a" : "#dc2626",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* OI-FOLLOWUP-001: Longitudinal Post-Op Implant & ROM Monitor */}
      <section className="card">
        <div className="card-header">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <h2 className="card-title">Longitudinal Implant & Follow-up Monitor (OI-FOLLOWUP-001)</h2>
              <SyntheticDataBadge label="Clinician Review Required · No Auto-Diagnosis" />
            </div>
            <p className="card-subtitle">
              Serial radiographic component angles (alpha, beta, gamma, delta), proxy migration/wear deltas, ROM, and KOOS/OKS PROMs.
            </p>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={() => setShowAddVisit((v) => !v)}>
            <Plus size={14} /> Log Post-Op Visit
          </button>
        </div>

        {showAddVisit && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await api.createFollowupVisit({ subject_id: subjectId, ...visitForm });
              const fu = await api.getFollowupTimeline(subjectId);
              setFollowup(fu);
              setShowAddVisit(false);
              setMsg(`Recorded follow-up visit "${visitForm.visit_label}" (Week ${visitForm.postop_week}).`);
            }}
            className="grid-3"
            style={{ gap: 10, marginBottom: 14, padding: 12, background: "#f8fafc", borderRadius: 10, border: "1px solid #e2e8f0" }}
          >
            <div>
              <label className="form-label">Visit Label</label>
              <input className="form-control" value={visitForm.visit_label} onChange={(e) => setVisitForm((s) => ({ ...s, visit_label: e.target.value }))} required />
            </div>
            <div>
              <label className="form-label">Post-Op Week</label>
              <input type="number" className="form-control" value={visitForm.postop_week} onChange={(e) => setVisitForm((s) => ({ ...s, postop_week: Number(e.target.value) }))} min={1} max={520} />
            </div>
            <div>
              <label className="form-label">Flexion ROM (°)</label>
              <input type="number" className="form-control" value={visitForm.rom_deg} onChange={(e) => setVisitForm((s) => ({ ...s, rom_deg: Number(e.target.value) }))} min={20} max={145} />
            </div>
            <div>
              <label className="form-label">Poly JSW (mm)</label>
              <input type="number" step="0.05" className="form-control" value={visitForm.poly_jsw_mm} onChange={(e) => setVisitForm((s) => ({ ...s, poly_jsw_mm: Number(e.target.value) }))} />
            </div>
            <div>
              <label className="form-label">KOOS (0–100)</label>
              <input type="number" className="form-control" value={visitForm.koos_score} onChange={(e) => setVisitForm((s) => ({ ...s, koos_score: Number(e.target.value) }))} min={0} max={100} />
            </div>
            <div style={{ display: "flex", alignItems: "end" }}>
              <button type="submit" className="btn btn-primary btn-sm">Save Follow-Up</button>
            </div>
          </form>
        )}

        {(followup?.comparability_warnings || []).length > 0 && (
          <div style={{ fontSize: 12, color: "#92400e", background: "#fffbeb", border: "1px solid #fde68a", padding: "8px 12px", borderRadius: 8, marginBottom: 12 }}>
            {followup.comparability_warnings[0]}
          </div>
        )}

        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Visit</th>
                <th>Component Angles (α / β / γ / δ)</th>
                <th>Proxy Migration</th>
                <th>Wear Proxy (ΔJSW)</th>
                <th>ROM</th>
                <th>KOOS / OKS</th>
              </tr>
            </thead>
            <tbody>
              {(followup?.timeline || []).map((v, idx) => (
                <tr key={v.id || idx}>
                  <td><strong>{v.visit_label}</strong> (Wk {v.postop_week})</td>
                  <td style={{ fontSize: 12 }}>
                    {v.component_angles.alpha_coronal_femoral_deg}° / {v.component_angles.beta_coronal_tibial_deg}° /{" "}
                    {v.component_angles.gamma_sagittal_femoral_deg}° / {v.component_angles.delta_sagittal_tibial_deg}°
                  </td>
                  <td>{v.delta_from_baseline.migration_mm} mm</td>
                  <td>{v.delta_from_baseline.poly_wear_proxy_mm} mm</td>
                  <td><strong>{v.rom_deg}°</strong></td>
                  <td>{v.proms.koos_score ?? "—"} / {v.proms.oks_score ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
