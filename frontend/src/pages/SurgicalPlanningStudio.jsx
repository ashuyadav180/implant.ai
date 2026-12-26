import React, { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Compass,
  Cpu,
  Layers,
  Pause,
  Play,
  Sliders,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import SyntheticDataBadge from "../components/SyntheticDataBadge";
import { api } from "../services/api";

export default function SurgicalPlanningStudio({ subjects, activeSubjectId, onSelectSubject }) {
  const [subTab, setSubTab] = useState("digital_twin"); // digital_twin | balancing | registration
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  // Digital Twin state
  const [flexionDeg, setFlexionDeg] = useState(15);
  const [playing, setPlaying] = useState(false);
  const [twinData, setTwinData] = useState(null);

  // Gap Balancing & Strategy state
  const [philosophy, setPhilosophy] = useState("Mechanical");
  const [planParams, setPlanParams] = useState({
    femoral_distal_cut_mm: 9.0,
    tibial_proximal_cut_mm: 8.0,
    femoral_coronal_deg: 0.0,
    tibial_coronal_deg: 0.0,
    tibial_slope_deg: 3.0,
    femoral_rotation_deg: 3.0,
    implant_insert_mm: 19.0,
  });
  const [balanceResult, setBalanceResult] = useState(null);
  const [preferences, setPreferences] = useState([]);
  const [savedPlans, setSavedPlans] = useState([]);
  const [planLabel, setPlanLabel] = useState("Plan A");
  const [kinematicPreview, setKinematicPreview] = useState(null);
  const [mechanicalPreview, setMechanicalPreview] = useState(null);

  // Registration Kabsch + ICP state
  const [noiseMm, setNoiseMm] = useState(0.45);
  const [regResult, setRegResult] = useState(null);

  const loadAllForSubject = async (subjId) => {
    if (!subjId) return;
    setLoading(true);
    setErrorMsg("");
    try {
      const [twin, bal, prefs, plans, mech, kin, reg] = await Promise.all([
        api.simulateDigitalTwin({ subject_id: subjId, current_angle_deg: flexionDeg }),
        api.simulateJointBalance({ subject_id: subjId, ...planParams }),
        api.listSurgeonPreferences(),
        api.listSubjectPlans(subjId),
        api.computeStrategyPlan({ subject_id: subjId, philosophy: "Mechanical" }),
        api.computeStrategyPlan({ subject_id: subjId, philosophy: "Kinematic" }),
        api.simulateRegistration({ subject_id: subjId, noise_mm: noiseMm }),
      ]);
      setTwinData(twin);
      setBalanceResult(bal);
      setPreferences(Array.isArray(prefs) ? prefs : []);
      setSavedPlans(Array.isArray(plans) ? plans : []);
      setMechanicalPreview(mech);
      setKinematicPreview(kin);
      setRegResult(reg);
    } catch (err) {
      setErrorMsg(err.message || "Unable to load Surgical Studio data.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (activeSubjectId) {
      loadAllForSubject(activeSubjectId);
    }
  }, [activeSubjectId]);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setFlexionDeg((prev) => (prev >= 135 ? 0 : prev + 5));
    }, 260);
    return () => clearInterval(timer);
  }, [playing]);

  const handleParamChange = async (field, val) => {
    const next = { ...planParams, [field]: Number(val) };
    setPlanParams(next);
    if (!activeSubjectId) return;
    try {
      const bal = await api.simulateJointBalance({ subject_id: activeSubjectId, ...next });
      setBalanceResult(bal);
    } catch {
      // ignore transient debounce failures
    }
  };

  const handleApplyPhilosophy = async (phil) => {
    setPhilosophy(phil);
    if (!activeSubjectId) return;
    const strat = await api.computeStrategyPlan({ subject_id: activeSubjectId, philosophy: phil });
    if (strat?.plan_parameters) {
      setPlanParams(strat.plan_parameters);
      const bal = await api.simulateJointBalance({ subject_id: activeSubjectId, ...strat.plan_parameters });
      setBalanceResult(bal);
    }
  };

  const handleSavePlanVersion = async () => {
    if (!activeSubjectId) return;
    setLoading(true);
    try {
      await api.computeStrategyPlan({
        subject_id: activeSubjectId,
        plan_label: planLabel || "Plan A",
        philosophy,
        overrides: planParams,
        save_version: true,
      });
      const plans = await api.listSubjectPlans(activeSubjectId);
      setSavedPlans(Array.isArray(plans) ? plans : []);
      setFeedback(`Saved ${planLabel} (${philosophy}) for clinician review.`);
    } catch (err) {
      setErrorMsg(err.message || "Could not save plan version.");
    } finally {
      setLoading(false);
    }
  };

  const handleReviewPlan = async (planId, decision) => {
    try {
      await api.reviewSurgicalPlan(planId, {
        decision,
        reviewer_notes: decision === "Reviewed" ? "Reviewed in Research Studio" : "Flagged for parameter adjustment",
      });
      const plans = await api.listSubjectPlans(activeSubjectId);
      setSavedPlans(Array.isArray(plans) ? plans : []);
      setFeedback(`Plan #${planId} marked ${decision}.`);
    } catch (err) {
      setErrorMsg(err.message || "Review update failed.");
    }
  };

  const handleRunRegistration = async (nextNoise = noiseMm) => {
    if (!activeSubjectId) return;
    setNoiseMm(nextNoise);
    const res = await api.simulateRegistration({ subject_id: activeSubjectId, noise_mm: Number(nextNoise) });
    setRegResult(res);
  };

  const rad = (flexionDeg * Math.PI) / 180;
  const tibiaEndX = 110 + Math.sin(rad) * 85;
  const tibiaEndY = 120 + Math.cos(rad) * 85;
  const patellaX = 110 + Math.sin(rad * 0.45) * 24 - 24;
  const patellaY = 112 + Math.cos(rad * 0.45) * 14;

  return (
    <>
      <section className="card" style={{ padding: "14px 20px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <Compass size={18} color="#1a56b0" />
            <select
              className="form-control"
              style={{ width: 240 }}
              value={activeSubjectId || ""}
              onChange={(e) => onSelectSubject(Number(e.target.value))}
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.subject_code} · {s.knee_side}
                </option>
              ))}
            </select>
            <SyntheticDataBadge label="Research Planning Studio · Not Clinical Advice" />
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              className={`btn btn-sm ${subTab === "digital_twin" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setSubTab("digital_twin")}
            >
              <Activity size={14} /> Digital Twin & PCA
            </button>
            <button
              className={`btn btn-sm ${subTab === "balancing" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setSubTab("balancing")}
            >
              <Sliders size={14} /> Joint Balancing & Strategy
            </button>
            <button
              className={`btn btn-sm ${subTab === "registration" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setSubTab("registration")}
            >
              <Cpu size={14} /> 3D Registration (Kabsch+ICP)
            </button>
          </div>
        </div>
      </section>

      {feedback && (
        <div className="badge badge-green" style={{ padding: "8px 14px", borderRadius: 10 }}>
          <CheckCircle2 size={14} /> {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="badge badge-red" style={{ padding: "8px 14px", borderRadius: 10 }}>
          {errorMsg}
        </div>
      )}

      {subTab === "digital_twin" && (
        <>
          <div className="grid-asymmetric">
            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Dynamic Knee Kinematic Twin (OI-DIGITALTWIN-001)</h2>
                  <p className="card-subtitle">
                    {twinData?.biomechanical_boundary || "Geometric kinematic preview only — soft-tissue forces not validated."}
                  </p>
                </div>
                <button className="btn btn-primary btn-sm" onClick={() => setPlaying((p) => !p)}>
                  {playing ? <Pause size={14} /> : <Play size={14} />} {playing ? "Pause" : "Animate 0–135°"}
                </button>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "220px 1fr", gap: 16, alignItems: "center" }}>
                <div style={{ background: "#0f172a", borderRadius: 12, padding: 12, textAlign: "center", color: "#e2e8f0" }}>
                  <svg width="196" height="215" viewBox="0 0 220 225" aria-label="Dynamic Knee Flexion Diagram">
                    {/* Femur Shaft */}
                    <line x1="110" y1="22" x2="110" y2="108" stroke="#e2d9c5" strokeWidth="18" strokeLinecap="round" />
                    <circle cx="110" cy="112" r="14" fill="#d6cbb4" />
                    {/* Tibia Shaft Articulated */}
                    <line
                      x1="110"
                      y1="120"
                      x2={tibiaEndX}
                      y2={tibiaEndY}
                      stroke="#cbd5e1"
                      strokeWidth="16"
                      strokeLinecap="round"
                    />
                    {/* Patella Tracking */}
                    <ellipse cx={patellaX} cy={patellaY} rx="7" ry="11" fill="#38bdf8" />
                    <text x="12" y="212" fill="#94a3b8" fontSize="11">
                      Flexion: {flexionDeg}°
                    </text>
                  </svg>
                </div>

                <div>
                  <label className="form-label">Knee Flexion Angle: <strong>{flexionDeg}°</strong></label>
                  <input
                    type="range"
                    min={0}
                    max={135}
                    step={5}
                    value={flexionDeg}
                    onChange={(e) => setFlexionDeg(Number(e.target.value))}
                    style={{ width: "100%", marginBottom: 14 }}
                  />

                  <div style={{ height: 190 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={twinData?.trajectory || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="flexion_deg" tickFormatter={(v) => `${v}°`} />
                        <YAxis />
                        <Tooltip />
                        <Legend />
                        <Line type="monotone" dataKey="lateral_rollback_mm" name="Lat Rollback (mm)" stroke="#1a56b0" strokeWidth={2} />
                        <Line type="monotone" dataKey="medial_rollback_mm" name="Med Rollback (mm)" stroke="#0f766e" strokeWidth={2} />
                        <Line type="monotone" dataKey="patellar_tilt_deg" name="Patella Tilt (°)" stroke="#d97706" strokeWidth={2} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            </section>

            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Population PCA Shape Modes (OI-SSM+)</h2>
                  <p className="card-subtitle">
                    Morphology Deviation RMS: <strong>{twinData?.pca_morphology?.morphology_deviation_rms_mm ?? "—"} mm</strong> · Fit Confidence{" "}
                    {Math.round((twinData?.pca_morphology?.fitting_confidence || 0.85) * 100)}%
                  </p>
                </div>
              </div>

              <div style={{ display: "grid", gap: 10 }}>
                {(twinData?.pca_morphology?.shape_modes || []).map((mode) => (
                  <div key={mode.mode} style={{ padding: 10, borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                      <strong>{mode.mode} · {mode.label}</strong>
                      <span className="badge badge-blue">z = {mode.z_score}</span>
                    </div>
                    <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 4 }}>
                      Variance explained: {mode.variance_explained_pct}% · {mode.interpretation}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      )}

      {subTab === "balancing" && (
        <>
          <section className="card" style={{ borderColor: "#bfdbfe", background: "#eff6ff", padding: "10px 16px" }}>
            <strong style={{ color: "#1e40af", fontSize: 13 }}>
              {balanceResult?.notice || "Illustrative geometric gap simulation — NOT validated ligament tension."}
            </strong>
          </section>

          <div className="grid-asymmetric">
            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Alignment Philosophy & Bone Cut Sliders (OI-BALANCE-001)</h2>
                  <p className="card-subtitle">Compare Mechanical vs Kinematic vs Functional bone-space predictions.</p>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  {["Mechanical", "Kinematic", "Functional"].map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`btn btn-sm ${philosophy === p ? "btn-primary" : "btn-secondary"}`}
                      onClick={() => handleApplyPhilosophy(p)}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid-2" style={{ gap: 12, marginBottom: 14 }}>
                <div>
                  <label className="form-label">Femoral Distal Cut ({planParams.femoral_distal_cut_mm} mm)</label>
                  <input type="range" min={5} max={13} step={0.5} value={planParams.femoral_distal_cut_mm} onChange={(e) => handleParamChange("femoral_distal_cut_mm", e.target.value)} style={{ width: "100%" }} />
                </div>
                <div>
                  <label className="form-label">Tibial Proximal Cut ({planParams.tibial_proximal_cut_mm} mm)</label>
                  <input type="range" min={5} max={13} step={0.5} value={planParams.tibial_proximal_cut_mm} onChange={(e) => handleParamChange("tibial_proximal_cut_mm", e.target.value)} style={{ width: "100%" }} />
                </div>
                <div>
                  <label className="form-label">Femoral Coronal Angle ({planParams.femoral_coronal_deg}°)</label>
                  <input type="range" min={-5} max={5} step={0.5} value={planParams.femoral_coronal_deg} onChange={(e) => handleParamChange("femoral_coronal_deg", e.target.value)} style={{ width: "100%" }} />
                </div>
                <div>
                  <label className="form-label">Tibial Slope ({planParams.tibial_slope_deg}°)</label>
                  <input type="range" min={0} max={9} step={0.5} value={planParams.tibial_slope_deg} onChange={(e) => handleParamChange("tibial_slope_deg", e.target.value)} style={{ width: "100%" }} />
                </div>
                <div>
                  <label className="form-label">Femoral Ext Rotation ({planParams.femoral_rotation_deg}°)</label>
                  <input type="range" min={-2} max={7} step={0.5} value={planParams.femoral_rotation_deg} onChange={(e) => handleParamChange("femoral_rotation_deg", e.target.value)} style={{ width: "100%" }} />
                </div>
                <div>
                  <label className="form-label">Surgeon Profile Preset</label>
                  <select
                    className="form-control"
                    onChange={(e) => {
                      const prof = preferences.find((x) => x.id === Number(e.target.value));
                      if (prof) {
                        handleApplyPhilosophy(prof.alignment_philosophy);
                      }
                    }}
                  >
                    <option value="">Select saved profile...</option>
                    {preferences.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.profile_name} ({pr.alignment_philosophy})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  className="form-control"
                  style={{ width: 160 }}
                  value={planLabel}
                  onChange={(e) => setPlanLabel(e.target.value)}
                  placeholder="Plan label"
                />
                <button className="btn btn-primary btn-sm" onClick={handleSavePlanVersion} disabled={loading}>
                  <Layers size={14} /> Save Versioned Plan
                </button>
              </div>
            </section>

            <section className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">0° / 30° / 60° / 90° Geometric Gap Profile</h2>
                  <p className="card-subtitle">
                    Predicted Post-Op HKA: <strong>{balanceResult?.predicted_postop_hka_deg ?? 180.0}°</strong> · Flex–Ext Delta: {balanceResult?.extension_flexion_delta_mm ?? 0} mm
                  </p>
                </div>
              </div>

              <div style={{ height: 220 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={balanceResult?.gaps || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="flexion_deg" tickFormatter={(v) => `${v}°`} />
                    <YAxis domain={[12, 26]} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="medial_gap_mm" name="Medial Gap (mm)" fill="#1a56b0" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="lateral_gap_mm" name="Lateral Gap (mm)" fill="#0f766e" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          <section className="card">
            <h3 className="card-title" style={{ marginBottom: 10 }}>
              Multi-Plan Strategy Comparison (Plan A / Plan B / Plan C) & Saved Versions
            </h3>
            <div className="grid-3" style={{ marginBottom: 14 }}>
              <div style={{ padding: 12, background: "#f8fafc", borderRadius: 10, border: "1px solid #e2e8f0" }}>
                <strong>Plan A · Mechanical</strong>
                <div style={{ fontSize: 12.5, color: "#475569", marginTop: 4 }}>
                  Target HKA: {mechanicalPreview?.predicted_postop_hka_deg ?? 180.0}° · Flex–Ext Delta: {mechanicalPreview?.extension_flexion_delta_mm ?? 0.4} mm
                </div>
              </div>
              <div style={{ padding: 12, background: "#f8fafc", borderRadius: 10, border: "1px solid #e2e8f0" }}>
                <strong>Plan B · Constitutional Kinematic</strong>
                <div style={{ fontSize: 12.5, color: "#475569", marginTop: 4 }}>
                  Target HKA: {kinematicPreview?.predicted_postop_hka_deg ?? 179.8}° · Native aHKA: {kinematicPreview?.native_ahka_deg ?? 0.2}°
                </div>
              </div>
              <div style={{ padding: 12, background: "#f8fafc", borderRadius: 10, border: "1px solid #e2e8f0" }}>
                <strong>Plan C · Active Custom ({philosophy})</strong>
                <div style={{ fontSize: 12.5, color: "#475569", marginTop: 4 }}>
                  Target HKA: {balanceResult?.predicted_postop_hka_deg ?? 180.0}° · Fem/Tib Cut: {planParams.femoral_distal_cut_mm}/{planParams.tibial_proximal_cut_mm} mm
                </div>
              </div>
            </div>

            {savedPlans.length > 0 && (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Version / Label</th>
                      <th>Philosophy</th>
                      <th>Cuts (Fem / Tib)</th>
                      <th>Rot / Slope</th>
                      <th>Predicted HKA</th>
                      <th>Status</th>
                      <th>Clinician Sign-off</th>
                    </tr>
                  </thead>
                  <tbody>
                    {savedPlans.map((pl) => (
                      <tr key={pl.id}>
                        <td><strong>v{pl.plan_version}</strong> · {pl.plan_label}</td>
                        <td>{pl.alignment_philosophy}</td>
                        <td>{pl.parameters?.femoral_distal_cut_mm ?? 9} / {pl.parameters?.tibial_proximal_cut_mm ?? 8} mm</td>
                        <td>{pl.parameters?.femoral_rotation_deg ?? 3}° / {pl.parameters?.tibial_slope_deg ?? 3}°</td>
                        <td>{pl.predicted_postop_hka_deg}°</td>
                        <td><span className="badge badge-slate">{pl.reviewer_status}</span></td>
                        <td style={{ display: "flex", gap: 6 }}>
                          <button className="btn btn-secondary btn-sm" onClick={() => handleReviewPlan(pl.id, "Reviewed")}>
                            Mark Reviewed
                          </button>
                          <button className="btn btn-secondary btn-sm" onClick={() => handleReviewPlan(pl.id, "Flagged")}>
                            Flag
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {subTab === "registration" && (
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Virtual 3D Registration Simulator — Kabsch SVD + ICP (OI-REGSIM-001)</h2>
              <p className="card-subtitle">
                Aligns simulated intra-op landmark probes against Knee-RAS-mm bone targets using SVD rigid registration + cKDTree ICP refinement.
              </p>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <label style={{ fontSize: 12.5, fontWeight: 600 }}>Probe Noise: {noiseMm} mm</label>
              <input
                type="range"
                min={0.05}
                max={2.0}
                step={0.05}
                value={noiseMm}
                onChange={(e) => handleRunRegistration(e.target.value)}
              />
            </div>
          </div>

          <div className="grid-2">
            <div>
              <div className="grid-2" style={{ marginBottom: 12 }}>
                <div style={{ padding: 12, borderRadius: 10, background: "#f8fafc" }}>
                  <div style={{ fontSize: 12, color: "#64748b" }}>FRE Registration RMSE</div>
                  <strong style={{ fontSize: 22 }}>{regResult?.fre_rmse_mm ?? "—"} mm</strong>
                </div>
                <div style={{ padding: 12, borderRadius: 10, background: "#f8fafc" }}>
                  <div style={{ fontSize: 12, color: "#64748b" }}>Max Landmark Residual</div>
                  <strong style={{ fontSize: 22 }}>{regResult?.max_residual_mm ?? "—"} mm</strong>
                </div>
              </div>

              <h4 style={{ margin: "6px 0" }}>4×4 Homogeneous Rigid Transform</h4>
              <pre style={{ background: "#0f172a", color: "#e2e8f0", padding: 12, borderRadius: 10, fontSize: 12, overflowX: "auto" }}>
                {(regResult?.transform_matrix_4x4 || []).map((row) => row.map((v) => String(v).padStart(8, " ")).join(" ")).join("\n")}
              </pre>
            </div>

            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Landmark</th>
                    <th>Error (mm)</th>
                    <th>Within 1.5 mm</th>
                  </tr>
                </thead>
                <tbody>
                  {(regResult?.landmark_residuals || []).map((r) => (
                    <tr key={r.code}>
                      <td><strong>{r.code}</strong></td>
                      <td>{r.error_mm} mm</td>
                      <td>
                        <span className={`badge ${r.within_1_5mm ? "badge-green" : "badge-amber"}`}>
                          {r.within_1_5mm ? "Within 1.5 mm" : "Check probe"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
