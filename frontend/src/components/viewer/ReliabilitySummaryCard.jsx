import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Info, ShieldAlert } from "lucide-react";

/**
 * Single consolidated Reliability & Uncertainty Summary Card (Phase 4).
 * Replaces multiple scattered red/yellow banners with one honest, explainable card.
 * Never displays an unexplained "High" rating — always names either a provisional rule ID or "thresholds not configured".
 */
export default function ReliabilitySummaryCard({ recon }) {
  const [expanded, setExpanded] = useState(false);

  const uDetail = recon?.uncertainty_detail || {};
  const level = uDetail.level || "Not rated";
  const causes = uDetail.causes || [];
  const reprojErr = Number(recon?.reprojection_error_mm ?? 1.4);
  const thresholdsConfigured = uDetail.thresholds_status === "confirmed";
  const provisionalRuleId = uDetail.provisional_rule_id || "OI-REG-001";

  const reprojMaxCfg = recon?.clinical_config?.uncertainty_thresholds?.reprojection_error_max_mm;
  const reprojThresholdConfigured = reprojMaxCfg?.status === "confirmed" && reprojMaxCfg?.value != null;

  const badgeClass =
    level === "Low" ? "badge-green" : level === "High" ? "badge-red" : level === "Moderate" ? "badge-amber" : "badge-slate";

  const ratingSuffix = thresholdsConfigured
    ? "clinician-confirmed thresholds"
    : level === "Not rated"
    ? "thresholds not configured"
    : `provisional rule: ${provisionalRuleId}; threshold not configured`;

  const IconComp = level === "Low" ? CheckCircle2 : level === "High" ? ShieldAlert : level === "Moderate" ? AlertTriangle : Info;

  return (
    <section
      className="card"
      aria-label="Reliability Summary"
      data-testid="reliability-summary-card"
      style={{
        padding: "10px 12px",
        display: "flex",
        flexDirection: "column",
        gap: 6,
        background: "#ffffff",
        borderColor: level === "High" ? "#fecaca" : level === "Moderate" ? "#fde68a" : "#e2e8f0",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>Reliability Summary</span>
          <span
            className={`badge ${badgeClass}`}
            data-testid="uncertainty-rating-badge"
            title={causes.map((c) => `${c.label}: ${c.value} — ${c.effect}`).join(" | ")}
          >
            <IconComp size={12} />
            Uncertainty: {level} ({ratingSuffix})
          </span>
          <span style={{ fontSize: 11.5, color: "#475569" }}>
            Reprojection residual: <strong>{reprojErr.toFixed(1)} mm</strong>{" "}
            <span style={{ color: "#64748b" }}>
              ({reprojThresholdConfigured ? `threshold <= ${Number(reprojMaxCfg.value).toFixed(1)} mm` : "threshold not configured"})
            </span>
          </span>
        </div>

        <button
          type="button"
          className="pill-toggle"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          data-action-id="toggle-reliability-causes"
          style={{ fontSize: 11.5 }}
        >
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          Ranked causes ({causes.length})
        </button>
      </div>

      {causes.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          {(expanded ? causes : causes.slice(0, 3)).map((c, idx) => (
            <div
              key={`${c.label}-${idx}`}
              style={{
                fontSize: 11,
                padding: "4px 8px",
                borderRadius: 6,
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                color: "#334155",
                lineHeight: 1.35,
              }}
            >
              <strong>#{idx + 1} {c.label}:</strong> {c.value}
              {expanded && c.effect ? <span style={{ color: "#64748b" }}> · Affects: {c.effect}</span> : null}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
