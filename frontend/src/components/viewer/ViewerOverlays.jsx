import React from "react";
import { AlertTriangle, Compass, Info } from "lucide-react";
import { MAGNIFICATION_NOTICE, SSM_LIMITATION_TEXT } from "../../config/clinicalConfig";

export default function ViewerOverlays({
  section = "all",
  kneeSide = "Left Knee",
  viewPreset = "iso",
  bgTheme = "dark",
  showPlanningOverlay = false,
  planningConfirmed = false,
  cutPreviewActive = false,
  calibrationSource = "",
  calibrationScale = 0.22,
  showSectionPlane = false,
  sectionAxis = "z",
  sectionOffsetMm = 0,
  onChangeSectionAxis,
  onChangeSectionOffset,
  onResetSectionPlane,
  webglLost = false,
  perfInfo = null,
}) {
  const isLight = bgTheme === "light";
  const srcL = (calibrationSource || "").toLowerCase();
  const hasMarker =
    srcL.includes("dicom") ||
    srcL.includes("radiopaque") ||
    (srcL.includes("marker") && !srcL.includes("no ") && !srcL.includes("without"));
  const isManualTwoPoint = srcL.includes("two-point") || srcL.includes("manual two-point");
  const hasValidScale = (hasMarker || isManualTwoPoint) && Number(calibrationScale) > 0;

  const footerNode = (
    <div
      data-testid="viewer-footer-bar"
      style={{
        marginTop: 6,
        padding: "6px 10px",
        borderRadius: 8,
        background: "#f8fafc",
        border: "1px solid #e2e8f0",
        fontSize: 11,
        color: "#334155",
        display: "flex",
        justifyContent: "space-between",
        gap: 8,
        flexWrap: "wrap",
        alignItems: "center",
      }}
    >
      <span>
        <strong>Illustrative estimate</strong> · Built from statistical shape model (not a medical device).{" "}
        <strong>Calibration:</strong> {calibrationSource || "Manual default"},{" "}
        {Number(calibrationScale || 0.22).toFixed(2)} mm/px
      </span>
      {!hasMarker && (
        <span style={{ color: "#92400e", display: "inline-flex", alignItems: "center", gap: 4 }}>
          <Info size={12} /> {MAGNIFICATION_NOTICE}
        </span>
      )}
    </div>
  );

  if (section === "footer") return footerNode;

  return (
    <>
      {/* Top-left: Estimated surface model badge & limitation */}
      <div
        style={{
          position: "absolute",
          top: 10,
          left: 12,
          display: "flex",
          flexDirection: "column",
          gap: 4,
          maxWidth: "calc(100% - 190px)",
          pointerEvents: "none",
        }}
      >
        <span
          className="badge badge-slate"
          style={{
            background: isLight ? "rgba(255,255,255,0.9)" : "rgba(15,23,42,0.84)",
            color: isLight ? "#0f172a" : "#e2e8f0",
            border: "1px solid rgba(148,163,184,0.35)",
            width: "fit-content",
          }}
        >
          Estimated surface model · Standard RAS
        </span>
        <div
          style={{
            fontSize: 10.5,
            lineHeight: 1.35,
            padding: "4px 8px",
            borderRadius: 6,
            background: isLight ? "rgba(255,255,255,0.86)" : "rgba(15,23,42,0.78)",
            color: isLight ? "#334155" : "#cbd5e1",
            border: "1px solid rgba(148,163,184,0.25)",
          }}
        >
          {SSM_LIMITATION_TEXT}
        </div>
      </div>

      {/* Top-right: Standard RAS Orientation Gizmo (+X Right, +Y Anterior, +Z Superior) */}
      <div
        aria-label="Standard RAS anatomical orientation gizmo"
        style={{
          position: "absolute",
          top: 10,
          right: 12,
          background: isLight ? "rgba(255,255,255,0.92)" : "rgba(15,23,42,0.86)",
          color: isLight ? "#0f172a" : "#e2e8f0",
          border: "1px solid rgba(148,163,184,0.35)",
          borderRadius: 8,
          padding: "6px 10px",
          fontSize: 11,
          lineHeight: 1.35,
          pointerEvents: "none",
          textAlign: "center",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 4, fontWeight: 700 }}>
          <Compass size={12} /> <span>Sup (+Z)</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontWeight: 600, marginTop: 2 }}>
          {viewPreset === "lat" ? (
            <>
              <span>Ant (+Y)</span>
              <span>Post (−Y)</span>
            </>
          ) : (
            <>
              <span>R (+X)</span>
              <span>L (−X)</span>
            </>
          )}
        </div>
        <div style={{ fontSize: 10, color: isLight ? "#475569" : "#94a3b8" }}>
          {kneeSide} · Inf (−Z)
        </div>
      </div>

      {/* Planning overlay banner & color legend (Phase 4 & OrthoVoice 2.0 Cut Preview) */}
      {(showPlanningOverlay || cutPreviewActive) && (
        <div
          style={{
            position: "absolute",
            bottom: 42,
            right: 12,
            maxWidth: 340,
            background: "rgba(146, 64, 14, 0.94)",
            color: "#ffffff",
            borderRadius: 8,
            padding: "7px 10px",
            fontSize: 11,
            lineHeight: 1.4,
            pointerEvents: "none",
          }}
        >
          <div style={{ fontWeight: 700 }}>ILLUSTRATIVE RESEARCH PLANNING PREVIEW — NOT A CLINICALLY APPROVED SURGICAL PLAN</div>
          {!planningConfirmed && !cutPreviewActive ? (
            <div style={{ color: "#fde68a", marginTop: 2 }}>
              No planning parameters configured (no default cut planes drawn).
            </div>
          ) : (
            <div style={{ marginTop: 3, fontSize: 10.5 }}>
              Orange = distal femoral cut plane · Green = proximal tibial cut plane · Pink = landmarks
            </div>
          )}
        </div>
      )}

      {/* Configurable Viewing Section Plane Controls (visually distinct from Planning Cut Planes) */}
      {showSectionPlane && (
        <div
          style={{
            position: "absolute",
            bottom: 42,
            left: 12,
            background: "rgba(30, 64, 175, 0.92)",
            color: "#fff",
            fontSize: 10.5,
            padding: "6px 10px",
            borderRadius: 8,
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <strong>Viewing Section Plane (RAS):</strong>
          <select
            aria-label="Section plane axis"
            value={sectionAxis}
            onChange={(e) => onChangeSectionAxis?.(e.target.value)}
            style={{ fontSize: 10.5, padding: "2px 4px", borderRadius: 4, border: "none", color: "#0f172a" }}
          >
            <option value="z">Axial (Z Sup/Inf)</option>
            <option value="y">Coronal (Y Ant/Post)</option>
            <option value="x">Sagittal (X R/L)</option>
          </select>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <span>{sectionOffsetMm} mm</span>
            <input
              type="range"
              aria-label="Section plane offset in mm"
              min={-90}
              max={90}
              step={2}
              value={sectionOffsetMm}
              onChange={(e) => onChangeSectionOffset?.(Number(e.target.value))}
              style={{ width: 80 }}
            />
          </label>
          <button
            type="button"
            onClick={onResetSectionPlane}
            style={{ fontSize: 10, padding: "2px 6px", borderRadius: 4, border: "1px solid rgba(255,255,255,0.5)", background: "transparent", color: "#fff", cursor: "pointer" }}
          >
            Reset
          </button>
        </div>
      )}

      {/* Bottom-left: Guarded Scale Bar + Interaction Hint */}
      <div
        style={{
          position: "absolute",
          bottom: 10,
          left: 12,
          display: "flex",
          alignItems: "center",
          gap: 10,
          pointerEvents: "none",
          flexWrap: "wrap",
        }}
      >
        <div
          style={{
            background: isLight ? "rgba(255,255,255,0.9)" : "rgba(15,23,42,0.82)",
            color: hasValidScale ? (isLight ? "#0f172a" : "#e2e8f0") : "#fbbf24",
            border: "1px solid rgba(148,163,184,0.35)",
            borderRadius: 6,
            padding: "3px 8px",
            fontSize: 10.5,
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          {hasValidScale ? (
            <>
              <span style={{ display: "inline-block", width: 42, height: 3, background: "#38bdf8", borderRadius: 2 }} />
              <strong>20 mm</strong>
            </>
          ) : (
            <span>Scale unavailable — calibration not confirmed</span>
          )}
        </div>
        <span
          style={{
            fontSize: 10.5,
            color: isLight ? "#334155" : "#cbd5e1",
            background: isLight ? "rgba(255,255,255,0.82)" : "rgba(15,23,42,0.72)",
            padding: "3px 8px",
            borderRadius: 6,
          }}
        >
          Drag to rotate · Scroll to zoom
        </span>
      </div>

      {/* WebGL Context Lost / Unavailable Fallback */}
      {webglLost && (
        <div
          role="alert"
          style={{
            position: "absolute",
            inset: 0,
            background: "rgba(15,23,42,0.92)",
            color: "#f8fafc",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            padding: 20,
            textAlign: "center",
          }}
        >
          <AlertTriangle size={24} color="#fbbf24" />
          <strong>3D WebGL viewport unavailable</strong>
          <span style={{ fontSize: 12.5, color: "#cbd5e1" }}>
            GPU rendering could not be initialized or was interrupted. Use the 2D radiographs and deterministic measurements table below.
          </span>
        </div>
      )}

      {section === "all" && footerNode}
    </>
  );
}
