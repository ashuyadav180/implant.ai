import React from "react";
import { Download, Printer, X } from "lucide-react";
import ResearchDisclaimer from "./ResearchDisclaimer";

export default function ReportModal({ report, onClose }) {
  if (!report) return null;

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `orthointel_${report.subject?.subject_code?.replace(/\s+/g, "_") || "report"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const fmtDiffs = (diffs) => {
    if (!diffs) return "—";
    return Object.entries(diffs)
      .map(([k, v]) => `${k}: ${v.diff > 0 ? `+${v.diff}` : v.diff} mm`)
      .join(", ");
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card printable-report" style={{ maxWidth: 780 }}>
        <div className="card-header">
          <div>
            <h3 className="card-title">OrthoIntelligence AI — Clinical Research Summary</h3>
            <p className="card-subtitle">
              Institution: {report.institution || "[Institution Name — To Be Confirmed]"} · Software: v{report.software_version || "0.1.0-research"}
            </p>
            <p className="card-subtitle">
              De-identified ID: <strong>{report.subject?.subject_code}</strong> ({report.subject?.knee_side}) · Case Status: <strong>{report.subject?.status}</strong> · Generated: {new Date(report.generated_at).toLocaleString()}
            </p>
          </div>
          <button className="btn btn-secondary btn-sm no-print" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div style={{ marginBottom: 14 }}>
          <ResearchDisclaimer />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14, fontSize: 13 }}>
          <div style={{ background: "#f8fafc", padding: 12, borderRadius: 10, border: "1px solid #e2e8f0" }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>1. Study Details & 3D Estimation</div>
            <div>
              Study UID: <code>{report.study_details?.study_uid || "—"}</code> · QC: <strong>{report.study_details?.quality_status || "—"}</strong> · Calibration: {report.study_details?.calibration_mm_per_px || "—"} mm/px ({report.study_details?.calibration_source || "Manual default"})
            </div>
            <div style={{ marginTop: 4 }}>
              Model: <strong>{report.reconstruction?.model_id}@{report.reconstruction?.model_version}</strong> (<strong>Result v{report.reconstruction?.result_version || 1}</strong>{report.reconstruction?.result_updated_at ? ` · ${new Date(report.reconstruction.result_updated_at).toLocaleString()}` : ""}) · Uncertainty: <strong>{report.reconstruction?.uncertainty_tier || "Moderate"}</strong> ({report.reconstruction?.uncertainty_reason}) · Reprojection Error: {report.reconstruction?.reprojection_error_mm ?? "—"} mm
            </div>
            {(report.reconstruction?.uncertainty_causes || []).length > 0 && (
              <div style={{ marginTop: 6, fontSize: 12, color: "#475569" }}>
                <strong>Uncertainty Causes:</strong>{" "}
                {report.reconstruction.uncertainty_causes.slice(0, 4).map((c) => `${c.label} (${c.value} ${c.unit})`).join(" · ")}
              </div>
            )}
          </div>

          <div style={{ background: "#f8fafc", padding: 12, borderRadius: 10, border: "1px solid #e2e8f0" }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>2. Anatomical Measurements (OI-GEO-001)</div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Measurement</th>
                    <th>Value</th>
                    <th>Reference Range</th>
                    <th>Method</th>
                  </tr>
                </thead>
                <tbody>
                  {(report.reconstruction?.measurements || []).map((m, i) => (
                    <tr key={i}>
                      <td style={{ fontWeight: 600 }}>{m.name}</td>
                      <td>{Number(m.value).toFixed(1)} {m.unit}{m.uncertainty != null ? ` ± ${Number(m.uncertainty).toFixed(1)}` : ""}</td>
                      <td style={{ color: "#64748b", fontSize: 12 }}>{m.reference_range || "Range not configured"}</td>
                      <td style={{ fontSize: 11.5 }}>{m.method}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div style={{ background: "#f8fafc", padding: 12, borderRadius: 10, border: "1px solid #e2e8f0" }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>3. Dimensional Implant Candidates (OI-IMPLANT-001)</div>
            {(report.top_implant_candidates || []).map((c, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", borderBottom: "1px solid #e2e8f0", gap: 8 }}>
                <span>
                  #{i + 1} · <strong>{c.fit_label}</strong> ({fmtDiffs(c.dimension_diffs)})
                </span>
                <span>
                  Status: <strong>{c.reviewer_status}</strong> {c.reviewer_name ? `by ${c.reviewer_name}` : ""}
                </span>
              </div>
            ))}
          </div>

          <div style={{ background: "#f8fafc", padding: 12, borderRadius: 10, border: "1px solid #e2e8f0" }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>4. Movement & Recovery Research Summary (Synthetic Demo Cohort)</div>
            <div>
              Latest Session: Max Knee flexion <strong>{report.movement_summary?.[0]?.max_knee_flexion_deg ?? "—"}°</strong> · Reps: {report.movement_summary?.[0]?.completed_reps ?? "—"} · {report.movement_summary?.[0]?.model_version || "OI-ANGLE-001"}
            </div>
            <div style={{ marginTop: 4 }}>
              Week {report.recovery_summary?.prediction?.target_week || 12} Research Forecast: <strong>{report.recovery_summary?.prediction?.predicted_rom_deg ?? "—"}°</strong> ({report.recovery_summary?.prediction?.model_version || "OI-REC-001"})
            </div>
          </div>

          <div style={{ background: "#f8fafc", padding: 12, borderRadius: 10, border: "1px solid #e2e8f0" }}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>5. Clinician Sign-Off & Amendments</div>
            <div>
              Reviewer: <strong>{report.sign_off?.reviewer_name || "Pending clinician sign-off"}</strong>
              {report.sign_off?.reviewer_role ? ` (${report.sign_off.reviewer_role})` : ""}
              {report.sign_off?.reviewed_at ? ` · Signed: ${new Date(report.sign_off.reviewed_at).toLocaleString()}` : ""}
            </div>
            {(report.sign_off?.amendments || []).length > 0 && (
              <div style={{ marginTop: 6, fontSize: 12, color: "#475569" }}>
                {(report.sign_off.amendments || []).slice(0, 4).map((a, idx) => (
                  <div key={idx}>
                    • [{a.decision}] {a.reviewer_name} ({a.reviewer_role}): {a.comments || "Recorded"} ({new Date(a.created_at).toLocaleString()})
                  </div>
                ))}
              </div>
            )}
            {report.suggestions_decisions?.records?.length > 0 && (
              <div style={{ marginTop: 8, fontSize: 12, color: "#334155" }}>
                <strong>Clinician Suggestion Decisions</strong> (Accept: {report.suggestions_decisions.counts?.accept ?? 0}, Modify: {report.suggestions_decisions.counts?.modify ?? 0}, Dismiss: {report.suggestions_decisions.counts?.dismiss ?? 0}):
                {report.suggestions_decisions.records.slice(0, 4).map((d, idx) => (
                  <div key={idx}>
                    • [{d.decision}] Item #{d.suggestion_id} by {d.decided_by_email} (Review-first: {d.review_first_used ? "Yes" : "No"}): {d.reason || "—"}
                  </div>
                ))}
              </div>
            )}
            {report.model_versions?.length > 0 && (
              <div style={{ marginTop: 8, fontSize: 11, color: "#64748b" }}>
                <strong>Model Versions:</strong>{" "}
                {report.model_versions.slice(0, 5).map((mv) => `${mv.model_id}@${mv.version} (${mv.checksum})`).join(" · ")}
              </div>
            )}
          </div>
        </div>

        <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 18 }}>
          <button className="btn btn-secondary" onClick={() => window.print()}>
            <Printer size={14} /> Print / Save PDF
          </button>
          <button className="btn btn-primary" onClick={handleDownloadJson}>
            <Download size={14} /> Download JSON
          </button>
        </div>
      </div>
    </div>
  );
}
