import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Contrast,
  Crosshair,
  MoreHorizontal,
  Ruler,
  Sliders,
  Upload,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { MAGNIFICATION_NOTICE, MEASUREMENT_DEFINITIONS } from "../../config/clinicalConfig";
import { withMediaToken } from "../../services/api";

const CODE_TO_KEYPOINT = {
  FSP: "femur_shaft_prox",
  FDC: "femur_distal_center",
  MFC: "femur_left_edge",
  LFC: "femur_right_edge",
  TPC: "tibia_prox_center",
  MTP: "tibia_left_edge",
  LTP: "tibia_right_edge",
  TSD: "tibia_shaft_dist",
  AFC: "femur_left_edge",
  PMC: "femur_right_edge",
};

function RadiographOverlaySvg({
  viewType,
  keypoints,
  femurBox,
  tibiaBox,
  showLandmarks,
  showBoxes,
  highlightedCode,
  activeMeasurementCode,
  activeMeasurementValue,
  calibrationPoints = [],
  crosshairPos = null,
}) {
  const kpEntries = keypoints ? Object.entries(keypoints) : [];
  const activeKpName = highlightedCode ? CODE_TO_KEYPOINT[highlightedCode] : null;
  const mDef = activeMeasurementCode ? MEASUREMENT_DEFINITIONS[activeMeasurementCode] : null;
  const linesToDraw =
    viewType === "AP" ? mDef?.apKeypoints || [] : viewType === "LATERAL" ? mDef?.latKeypoints || [] : [];

  return (
    <svg viewBox="0 0 512 512" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
      {showBoxes && femurBox?.length === 4 && (
        <rect x={femurBox[0]} y={femurBox[1]} width={Math.max(4, femurBox[2] - femurBox[0])} height={Math.max(4, femurBox[3] - femurBox[1])} fill="rgba(56, 189, 248, 0.10)" stroke="#38bdf8" strokeWidth="2" strokeDasharray="6 4" />
      )}
      {showBoxes && tibiaBox?.length === 4 && (
        <rect x={tibiaBox[0]} y={tibiaBox[1]} width={Math.max(4, tibiaBox[2] - tibiaBox[0])} height={Math.max(4, tibiaBox[3] - tibiaBox[1])} fill="rgba(34, 197, 94, 0.10)" stroke="#22c55e" strokeWidth="2" strokeDasharray="6 4" />
      )}
      {linesToDraw.map(([kA, kB], idx) => {
        const a = keypoints?.[kA];
        const b = keypoints?.[kB];
        if (!a || !b) return null;
        return (
          <g key={idx}>
            <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="#f59e0b" strokeWidth="3" />
            <circle cx={a[0]} cy={a[1]} r="5" fill="#f59e0b" />
            <circle cx={b[0]} cy={b[1]} r="5" fill="#f59e0b" />
            {idx === 0 && activeMeasurementValue != null && (
              <text x={(a[0] + b[0]) / 2 + 8} y={(a[1] + b[1]) / 2} fill="#fbbf24" fontSize="16" fontWeight="700">
                {activeMeasurementValue}
              </text>
            )}
          </g>
        );
      })}
      {showLandmarks &&
        kpEntries.map(([name, pt]) => {
          const isHl = name === activeKpName;
          return (
            <g key={name}>
              <circle cx={pt[0]} cy={pt[1]} r={isHl ? 8 : 5} fill={isHl ? "#ef4444" : "#f59e0b"} stroke="#0f172a" strokeWidth="1.5" />
            </g>
          );
        })}
      {calibrationPoints.map((pt, i) => (
        <circle key={i} cx={pt.x} cy={pt.y} r={6} fill="#06b6d4" stroke="#ffffff" strokeWidth="2" />
      ))}
      {calibrationPoints.length === 2 && (
        <line x1={calibrationPoints[0].x} y1={calibrationPoints[0].y} x2={calibrationPoints[1].x} y2={calibrationPoints[1].y} stroke="#06b6d4" strokeWidth="2.5" strokeDasharray="4 3" />
      )}
      {crosshairPos && (
        <g aria-label="Calibration Crosshair">
          <line x1={crosshairPos.x - 18} y1={crosshairPos.y} x2={crosshairPos.x + 18} y2={crosshairPos.y} stroke="#06b6d4" strokeWidth="2" />
          <line x1={crosshairPos.x} y1={crosshairPos.y - 18} x2={crosshairPos.x} y2={crosshairPos.y + 18} stroke="#06b6d4" strokeWidth="2" />
          <circle cx={crosshairPos.x} cy={crosshairPos.y} r="7" fill="none" stroke="#06b6d4" strokeWidth="2" />
        </g>
      )}
    </svg>
  );
}

/**
 * Radiograph Panel (Phase 3): AP | Lat | Side-by-side (default), compact toolbar + More menu,
 * independent zoom per view, consolidated "Quality passed with warnings" expandable strip,
 * and bottom Calibration strip with 2-pt interactive/voice-crosshair calibration.
 */
export default function RadiographPanel({
  recon,
  apFile,
  latFile,
  radiographFocus,
  setRadiographFocus,
  contrast,
  setContrast,
  invert,
  setInvert,
  compareOrig,
  setCompareOrig,
  show2dLandmarks,
  setShow2dLandmarks,
  showSegBoxes,
  setShowSegBoxes,
  syncZoom,
  setSyncZoom,
  apZoom,
  setApZoom,
  latZoom,
  setLatZoom,
  wlWindow,
  setWlWindow,
  wlLevel,
  setWlLevel,
  calibrationMode,
  setCalibrationMode,
  calibrationPoints,
  calibrationView,
  calibrationCrosshair,
  onClearCalibration,
  onRadiographClick,
  hoveredLandmarkCode,
  selectedLandmarkCode,
  activeMeasurementCode,
  activeMeasurementFormatted,
  hideAiOverlays = false,
  onOpenUpload,
  onOpenCalibrateModal,
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [showDicomMeta, setShowDicomMeta] = useState(false);
  const [showWlPanel, setShowWlPanel] = useState(false);
  const [qcExpanded, setQcExpanded] = useState(false);

  const calSource = recon?.calibration_source || "Manual default (unverified magnification)";
  const hasMarker =
    calSource.toLowerCase().includes("dicom") ||
    (calSource.toLowerCase().includes("marker") && !calSource.toLowerCase().includes("no "));
  const wlCon = wlWindow ? Math.max(0.4, wlWindow / 800) : 1.0;
  const wlBri = Math.max(0.4, 1 + (wlLevel || 0) / 500);
  const effectiveContrast = contrast ? wlCon * 1.35 : wlCon;
  const filterStr = compareOrig
    ? "none"
    : `contrast(${effectiveContrast.toFixed(2)}) brightness(${wlBri.toFixed(2)}) invert(${invert ? 1 : 0})`;

  const warnings = recon?.quality_warnings || [];
  const qcStatus = (recon?.quality_status || "").toLowerCase();
  const qualitySummaryLabel = warnings.length > 0 ? "Quality passed with warnings" : qcStatus.includes("pass") ? "Quality Passed" : recon?.quality_status || "Quality Reviewed";

  const activeViews = [
    radiographFocus !== "lat" && { viewType: "AP", title: "AP", file: apFile, zoom: apZoom, setZoom: setApZoom },
    radiographFocus !== "ap" && { viewType: "LATERAL", title: "Lateral", file: latFile, zoom: latZoom, setZoom: setLatZoom },
  ].filter(Boolean);

  return (
    <section className="card" aria-label="Radiograph Panel" style={{ display: "flex", flexDirection: "column", gap: 8, padding: 12, minWidth: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <h2 className="card-title" style={{ fontSize: 14 }}>1. Radiographs</h2>
        <div style={{ display: "inline-flex", gap: 3, background: "#f1f5f9", padding: 2, borderRadius: 8 }} role="tablist" aria-label="Radiograph View Mode">
          {[
            { id: "ap", label: "AP", action: "focus-radiograph-ap" },
            { id: "lat", label: "Lat", action: "focus-radiograph-lat" },
            { id: "both", label: "Side-by-side", action: "focus-radiograph-both" },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={radiographFocus === tab.id}
              className={`pill-toggle ${radiographFocus === tab.id ? "active" : ""}`}
              onClick={() => setRadiographFocus(tab.id)}
              data-action-id={tab.action}
              style={{ padding: "3px 7px", fontSize: 11 }}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Compact Radiograph Toolbar + More Menu */}
      <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", position: "relative" }}>
        <button type="button" className={`pill-toggle ${contrast ? "active" : ""}`} aria-pressed={contrast} onClick={() => setContrast((v) => !v)} data-action-id="radiograph-contrast" style={{ fontSize: 11 }}>
          <Contrast size={12} /> Contrast+
        </button>
        <button type="button" className={`pill-toggle ${invert ? "active" : ""}`} aria-pressed={invert} onClick={() => setInvert((v) => !v)} data-action-id="radiograph-invert" style={{ fontSize: 11 }}>
          Invert
        </button>
        <button type="button" className={`pill-toggle ${show2dLandmarks ? "active" : ""}`} aria-pressed={show2dLandmarks} onClick={() => setShow2dLandmarks((v) => !v)} data-action-id="radiograph-landmarks" style={{ fontSize: 11 }}>
          2D Landmarks
        </button>
        <button type="button" className={`pill-toggle ${showSegBoxes ? "active" : ""}`} aria-pressed={showSegBoxes} onClick={() => setShowSegBoxes((v) => !v)} data-action-id="radiograph-boxes" style={{ fontSize: 11 }}>
          Seg Boxes
        </button>
        <div className="toolbar-popover-wrap">
          <button type="button" className={`pill-toggle ${moreOpen ? "active" : ""}`} aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)} data-action-id="radiograph-more" style={{ fontSize: 11 }}>
            <MoreHorizontal size={12} /> More
          </button>
          {moreOpen && (
            <div className="toolbar-popover-menu align-right" style={{ minWidth: 205 }}>
              <button type="button" className={`pill-toggle ${compareOrig ? "active" : ""}`} onClick={() => setCompareOrig((v) => !v)} data-action-id="radiograph-compare-original">
                {compareOrig ? "Showing Original" : "Compare Original vs Adjusted"}
              </button>
              <button type="button" className={`pill-toggle ${syncZoom ? "active" : ""}`} onClick={() => setSyncZoom((v) => !v)} data-action-id="radiograph-sync-zoom">
                Sync Zoom ({syncZoom ? "On" : "Off"})
              </button>
              <button type="button" className={`pill-toggle ${showWlPanel ? "active" : ""}`} onClick={() => setShowWlPanel((v) => !v)}>
                <Sliders size={12} /> Window / Level Flag
              </button>
              <button type="button" className={`pill-toggle ${showDicomMeta ? "active" : ""}`} onClick={() => setShowDicomMeta((v) => !v)} data-action-id="radiograph-dicom-meta">
                DICOM Metadata ({recon?.dicom_metadata?.length || 0})
              </button>
              <button type="button" className="pill-toggle" onClick={() => { setMoreOpen(false); onOpenUpload?.(); }}>
                <Upload size={12} /> Upload New Study
              </button>
            </div>
          )}
        </div>
      </div>

      {showWlPanel && (
        <div style={{ padding: 8, background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8, fontSize: 11, color: "#92400e", display: "flex", flexDirection: "column", gap: 4 }}>
          <strong>CSS Display Flag Only (Original Pixel Data Preserved)</strong>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <label>W: <input type="range" min={100} max={2000} value={wlWindow} onChange={(e) => setWlWindow(Number(e.target.value))} style={{ width: 65 }} /></label>
            <label>L: <input type="range" min={-200} max={1000} value={wlLevel} onChange={(e) => setWlLevel(Number(e.target.value))} style={{ width: 65 }} /></label>
          </div>
        </div>
      )}

      {showDicomMeta && (
        <div style={{ padding: 8, background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8, fontSize: 11, display: "flex", flexDirection: "column", gap: 4 }}>
          <strong>De-Identified DICOM / Image Metadata</strong>
          {(recon?.dicom_metadata || []).map((m) => (
            <div key={m.file_id} style={{ color: "#334155" }}>
              <strong>{m.view_type}</strong> ({m.filename}) · {m.dimensions_px} · {Number(m.pixel_spacing_mm || 0.22).toFixed(2)} mm/px · SHA {m.sha256_prefix}
            </div>
          ))}
        </div>
      )}

      {/* Side-by-side (default) or focused AP/Lat images */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: radiographFocus === "both" ? "1fr 1fr" : "1fr",
          gap: 8,
        }}
      >
        {activeViews.map(({ viewType, title, file, zoom, setZoom }) => (
          <div key={viewType} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11 }}>
              <strong>{title} ({zoom.toFixed(1)}x)</strong>
              <div style={{ display: "inline-flex", gap: 3 }}>
                <button type="button" className="pill-toggle" aria-label={`Zoom out ${title}`} style={{ padding: "1px 5px" }} onClick={() => {
                  const nz = Math.max(0.7, +(zoom - 0.2).toFixed(1));
                  setZoom(nz);
                  if (syncZoom) { setApZoom(nz); setLatZoom(nz); }
                }}><ZoomOut size={11} /></button>
                <button type="button" className="pill-toggle" aria-label={`Zoom in ${title}`} style={{ padding: "1px 5px" }} onClick={() => {
                  const nz = Math.min(2.6, +(zoom + 0.2).toFixed(1));
                  setZoom(nz);
                  if (syncZoom) { setApZoom(nz); setLatZoom(nz); }
                }}><ZoomIn size={11} /></button>
              </div>
            </div>
            <div
              onClick={(e) => onRadiographClick?.(viewType, e)}
              style={{
                position: "relative",
                background: "#0b1120",
                borderRadius: 8,
                overflow: "hidden",
                height: radiographFocus === "both" ? 215 : 320,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: calibrationMode ? "crosshair" : "default",
                border: calibrationMode ? "1.5px solid #06b6d4" : "1px solid #1e293b",
              }}
            >
              <div
                style={{
                  position: "relative",
                  aspectRatio: "3 / 4",
                  height: "100%",
                  maxWidth: "100%",
                  margin: "0 auto",
                  transform: `scale(${zoom})`,
                  transformOrigin: "center",
                }}
              >
                {file?.url ? (
                  <img src={withMediaToken(file.url)} alt={`${title} knee radiograph`} style={{ width: "100%", height: "100%", objectFit: "fill", filter: filterStr }} />
                ) : (
                  <div style={{ color: "#94a3b8", fontSize: 11, textAlign: "center", paddingTop: 70 }}>No {title} image</div>
                )}
                <RadiographOverlaySvg
                  viewType={viewType}
                  keypoints={viewType === "AP" ? recon?.keypoints_2d?.ap : recon?.keypoints_2d?.lateral}
                  femurBox={viewType === "AP" ? recon?.segmentation_boxes?.ap_femur_bbox : recon?.segmentation_boxes?.lat_femur_bbox}
                  tibiaBox={viewType === "AP" ? recon?.segmentation_boxes?.ap_tibia_bbox : recon?.segmentation_boxes?.lat_tibia_bbox}
                  showLandmarks={show2dLandmarks && !hideAiOverlays}
                  showBoxes={showSegBoxes && !hideAiOverlays}
                  highlightedCode={hoveredLandmarkCode || selectedLandmarkCode}
                  activeMeasurementCode={activeMeasurementCode}
                  activeMeasurementValue={activeMeasurementFormatted}
                  calibrationPoints={calibrationView === viewType ? calibrationPoints : []}
                  crosshairPos={calibrationMode ? calibrationCrosshair : null}
                />
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Consolidated Quality Strip (replaces separate Passed + warning banner) */}
      <div
        data-testid="radiograph-quality-strip"
        style={{
          padding: "6px 9px",
          borderRadius: 8,
          background: warnings.length > 0 ? "#fffbeb" : "#f0fdf4",
          border: `1px solid ${warnings.length > 0 ? "#fde68a" : "#bbf7d0"}`,
          fontSize: 11.5,
          color: warnings.length > 0 ? "#92400e" : "#166534",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 600 }}>
            {warnings.length > 0 ? <AlertTriangle size={13} /> : <CheckCircle2 size={13} />}
            {qualitySummaryLabel}
          </span>
          {warnings.length > 0 && (
            <button type="button" className="pill-toggle" onClick={() => setQcExpanded((v) => !v)} aria-expanded={qcExpanded} style={{ fontSize: 10.5, padding: "2px 6px" }}>
              {qcExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              {warnings.length} note{warnings.length > 1 ? "s" : ""}
            </button>
          )}
        </div>
        {qcExpanded && warnings.length > 0 && (
          <ul style={{ margin: "6px 0 0 16px", padding: 0, fontSize: 11, lineHeight: 1.45 }}>
            {warnings.map((w, i) => (
              <li key={i}>
                {w} <span style={{ color: "#78350f" }}>(Raises 2D-to-3D projection & landmark localization uncertainty)</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Bottom Calibration Strip */}
      <div
        data-testid="radiograph-calibration-strip"
        style={{
          padding: "7px 9px",
          borderRadius: 8,
          background: "#f8fafc",
          border: "1px solid #e2e8f0",
          fontSize: 11,
          color: "#334155",
          display: "flex",
          flexDirection: "column",
          gap: 5,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span>
            <strong>Calibration:</strong> {calSource} · <strong>{Number(recon?.calibration_mm_per_px || 0.22).toFixed(2)} mm/px</strong>
          </span>
          <button
            type="button"
            className={`pill-toggle ${calibrationMode ? "active" : ""}`}
            aria-pressed={calibrationMode}
            onClick={() => {
              if (calibrationMode) {
                onClearCalibration?.();
                setCalibrationMode(false);
              } else {
                onClearCalibration?.();
                setCalibrationMode(true);
                onOpenCalibrateModal?.();
              }
            }}
            data-action-id="calibrate-two-point"
            style={{ fontSize: 11 }}
          >
            {calibrationMode ? <Crosshair size={12} /> : <Ruler size={12} />}
            {calibrationMode ? "Cancel 2-pt" : "Calibrate 2-pt"}
          </button>
        </div>
        {!hasMarker && (
          <div style={{ color: "#92400e", fontSize: 10.5 }}>
            {MAGNIFICATION_NOTICE}
          </div>
        )}
      </div>
    </section>
  );
}
