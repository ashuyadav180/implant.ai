import React from "react";
import { Info } from "lucide-react";
import { MEASUREMENT_DEFINITIONS } from "../../config/clinicalConfig";

function fmtTimestamp(iso) {
  if (!iso) return "Synthetic baseline";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function sourceChip(m) {
  const s = String(m?.source || "").toLowerCase();
  if (s.includes("verified")) return { label: "Verified", cls: "badge-green" };
  if (s.includes("clinician") || s.includes("edited")) return { label: "Clinician-edited", cls: "badge-blue" };
  return { label: "Mesh estimate", cls: "badge-slate" };
}

/**
 * Grouped Measurements Grid (Phase 5):
 * - Grouped as Linear (mm) and Angular (degrees)
 * - Consistent 1-decimal formatting across cards, reports, and implants
 * - Single section-level notice ("Uncertainty and reference ranges are not configured.")
 *   instead of repeating unconfigured strings on every card
 * - Clicking a card toggles measurement vector overlays on both 2D radiographs and 3D viewer
 */
export default function MeasurementTools({
  recon,
  activeMeasurementCode,
  onSelectMeasurement,
  poorlyAligned = false,
}) {
  const measurements = recon?.measurements || [];
  const refRanges = recon?.clinical_config?.reference_ranges || {};
  const linearCodes = new Set(["FEMUR_DEPTH", "FEMUR_WIDTH", "TIBIA_WIDTH", "JOINT_SPACE"]);
  const angularCodes = new Set(["KNEE_ALIGNMENT", "LDFA", "MPTA"]);

  const linearList = measurements.filter((m) => linearCodes.has(m.code) || m.unit === "mm");
  const angularList = measurements.filter((m) => angularCodes.has(m.code) || m.unit !== "mm");

  const anyUncertaintyConfigured = measurements.some((m) => m.uncertainty_configured && m.uncertainty != null);
  const anyRefConfigured = Object.values(refRanges).some((r) => r?.status === "confirmed" && r.low != null && r.high != null);
  const unconfiguredNotice =
    !anyUncertaintyConfigured && !anyRefConfigured
      ? "Uncertainty and reference ranges are not configured."
      : !anyUncertaintyConfigured
      ? "Measurement uncertainty is not configured."
      : !anyRefConfigured
      ? "Reference ranges are not configured."
      : "";

  const renderGroup = (title, items) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontSize: 11.5, fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.03em" }}>
        {title}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 8 }}>
        {items.map((m) => {
          const def = MEASUREMENT_DEFINITIONS[m.code] || {};
          const active = activeMeasurementCode === m.code;
          const src = sourceChip(m);
          const rr = refRanges[m.code];
          const hasConfirmedRef = rr?.status === "confirmed" && rr.low != null && rr.high != null;
          const hasConfirmedUnc = Boolean(m.uncertainty_configured && m.uncertainty != null);
          const tooltipText = [
            def.definition || m.method,
            def.axis_convention ? `Axis: ${def.axis_convention}` : null,
            def.varus_valgus_convention && !def.varus_valgus_convention.startsWith("N/A") ? `Convention: ${def.varus_valgus_convention}` : null,
            def.coordinate_frame ? `Frame: ${def.coordinate_frame}` : null,
          ]
            .filter(Boolean)
            .join("\n");

          return (
            <button
              key={m.code}
              type="button"
              onClick={() => onSelectMeasurement(active ? null : m.code)}
              aria-pressed={active}
              title={tooltipText}
              data-action-id={`measure-${m.code.toLowerCase()}`}
              style={{
                textAlign: "left",
                padding: "9px 11px",
                borderRadius: 10,
                border: active ? "2px solid #2563eb" : "1px solid #e2e8f0",
                background: active ? "#eff6ff" : "#ffffff",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                gap: 4,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: "#0f172a" }}>{def.label || m.name}</span>
                <Info size={13} color="#64748b" aria-label="Measurement definition" />
              </div>

              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 6 }}>
                <span style={{ fontSize: 18, fontWeight: 700, color: "#0f172a", fontVariantNumeric: "tabular-nums" }}>
                  {Number(m.value).toFixed(1)} {m.unit}
                  {hasConfirmedUnc ? (
                    <span style={{ fontSize: 12, fontWeight: 500, color: "#475569" }}>
                      {" "}± {Number(m.uncertainty).toFixed(1)} {m.unit}
                    </span>
                  ) : null}
                </span>
                <span className={`badge ${src.cls}`} style={{ fontSize: 10 }}>{src.label}</span>
              </div>

              {hasConfirmedRef && (
                <div style={{ fontSize: 10.5, color: "#166534" }}>
                  Ref: {Number(rr.low).toFixed(1)}–{Number(rr.high).toFixed(1)} {rr.unit}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {poorlyAligned && (
        <div
          style={{
            padding: "8px 10px",
            borderRadius: 8,
            background: "#fffbeb",
            border: "1px solid #fde68a",
            fontSize: 12,
            color: "#92400e",
          }}
        >
          <strong>Measurements Primary Result:</strong> Elevated reprojection residual — treat the 3D surface mesh as an illustrative estimate and verify landmark positions directly on radiographs.
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 11.5, color: "#475569" }}>
        <span>
          Coordinate Frame: <strong>Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)</strong> · Engine{" "}
          <span className="oi-code-chip">OI-GEO-001</span>
        </span>
        <span className="badge badge-slate" data-testid="measurements-result-version">
          Result v{recon?.result_version || 1} · {fmtTimestamp(recon?.result_updated_at || recon?.created_at)}
        </span>
      </div>

      {unconfiguredNotice && (
        <div
          data-testid="measurements-unconfigured-notice"
          style={{
            padding: "6px 10px",
            borderRadius: 8,
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
            fontSize: 11.5,
            color: "#475569",
          }}
        >
          {unconfiguredNotice} Click any measurement card to overlay its axis/vector in 2D radiographs and 3D view.
        </div>
      )}

      {renderGroup("Linear Dimensions (mm)", linearList)}
      {renderGroup("Angular Alignment (degrees)", angularList)}
    </div>
  );
}
