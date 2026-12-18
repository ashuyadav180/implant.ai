import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  Camera,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  Focus,
  Layers,
  Maximize2,
  Minimize2,
  Moon,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Sun,
} from "lucide-react";

function PopToggle({ pressed, onClick, icon: Icon, label, title, actionId }) {
  return (
    <button
      type="button"
      className={`pill-toggle ${pressed ? "active" : ""}`}
      aria-pressed={pressed}
      onClick={onClick}
      title={title || label}
      data-action-id={actionId}
      style={{ display: "inline-flex", alignItems: "center", gap: 5, fontWeight: pressed ? 700 : 500 }}
    >
      <Icon size={13} strokeWidth={pressed ? 2.4 : 1.75} />
      <span>{label}</span>
    </button>
  );
}

/**
 * Compact Overlay Toolbar (Phase 2): replaces six stacked rows with one single strip of
 * Views segmented control, Layers popover, Planning popover, Camera menu, ONE Export menu,
 * Focus Mode toggle, and Full Screen icon button. Every control exposes aria-pressed and data-action-id.
 */
export default function ViewerToolbar({
  showFemur,
  setShowFemur,
  showTibia,
  setShowTibia,
  showPatella,
  setShowPatella,
  showFibula,
  setShowFibula,
  showWireframe,
  setShowWireframe,
  showAxes,
  setShowAxes,
  showXrayPlanes,
  setShowXrayPlanes,
  showSectionPlane,
  setShowSectionPlane,
  boneOpacity,
  setBoneOpacity,
  xrayOpacity,
  setXrayOpacity,
  bgTheme,
  setBgTheme,
  showLandmarks,
  setShowLandmarks,
  showLandmarkLabels,
  setShowLandmarkLabels,
  showUncertaintyRings,
  setShowUncertaintyRings,
  showPlanningOverlay,
  setShowPlanningOverlay,
  planningConfirmed = false,
  shadingQuality = "standard",
  setShadingQuality,
  onShowHideAll,
  onResetVisuals,
  onClearOverlays,
  onSaveCamera,
  onRestoreCamera,
  hasSavedCamera = false,
  onExportMetadata,
  onExportQualityReport,
  viewPreset,
  setViewPreset,
  onResetView,
  onExportPng,
  stlUrl,
  objUrl,
  focusMode = false,
  onToggleFocusMode,
  isFullscreen = false,
  onEnterFullscreen,
  onExitFullscreen,
}) {
  const [openMenu, setOpenMenu] = useState(null); // null | "layers" | "planning" | "camera" | "export"
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!openMenu) return undefined;
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpenMenu(null);
    };
    const onEsc = (e) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onEsc);
    };
  }, [openMenu]);

  const toggleMenu = (m) => setOpenMenu((prev) => (prev === m ? null : m));
  const allShown = showFemur && showTibia && showPatella && showFibula;

  return (
    <div ref={wrapRef} className="xray-overlay-toolbar" role="toolbar" aria-label="3D Knee Viewer Controls">
      {/* Views Segmented Control */}
      <div style={{ display: "inline-flex", alignItems: "center", gap: 3, background: "#f1f5f9", padding: 2, borderRadius: 8 }} role="group" aria-label="Camera View Presets">
        {[
          { id: "ap", label: "AP", action: "view-ap" },
          { id: "lat", label: "Lat", action: "view-lat" },
          { id: "iso", label: "3/4", action: "view-three-quarter" },
        ].map((v) => (
          <button
            key={v.id}
            type="button"
            className={`pill-toggle ${viewPreset === v.id ? "active" : ""}`}
            aria-pressed={viewPreset === v.id}
            onClick={() => setViewPreset(v.id)}
            title={`Switch to ${v.label} camera preset`}
            data-action-id={v.action}
            style={{ padding: "3px 8px", fontSize: 11.5 }}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
        {/* Layers Popover */}
        <div className="toolbar-popover-wrap">
          <button
            type="button"
            className={`pill-toggle ${openMenu === "layers" ? "active" : ""}`}
            aria-expanded={openMenu === "layers"}
            onClick={() => toggleMenu("layers")}
            title="Bones, Wireframe, Axes, Opacity & Shading"
            data-action-id="menu-layers"
            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5 }}
          >
            <Layers size={13} /> Layers <ChevronDown size={12} />
          </button>
          {openMenu === "layers" && (
            <div className="toolbar-popover-menu" role="dialog" aria-label="3D Layers and Display">
              <div style={{ fontSize: 11, fontWeight: 700, color: "#64748b", textTransform: "uppercase" }}>Bones Visibility</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                <PopToggle pressed={showFemur} onClick={() => setShowFemur((v) => !v)} icon={showFemur ? Eye : EyeOff} label="Femur" actionId="toggle-femur" />
                <PopToggle pressed={showTibia} onClick={() => setShowTibia((v) => !v)} icon={showTibia ? Eye : EyeOff} label="Tibia" actionId="toggle-tibia" />
                <PopToggle pressed={showPatella} onClick={() => setShowPatella((v) => !v)} icon={showPatella ? Eye : EyeOff} label="Patella" actionId="toggle-patella" />
                <PopToggle pressed={showFibula} onClick={() => setShowFibula((v) => !v)} icon={showFibula ? Eye : EyeOff} label="Fibula" actionId="toggle-fibula" />
                <button type="button" className="pill-toggle" onClick={onShowHideAll} data-action-id="toggle-all-bones">
                  {allShown ? "Hide All" : "Show All"}
                </button>
              </div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#64748b", textTransform: "uppercase", marginTop: 2 }}>Display</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                <PopToggle pressed={showWireframe} onClick={() => setShowWireframe((v) => !v)} icon={SlidersHorizontal} label="Wireframe" actionId="toggle-wireframe" />
                <PopToggle pressed={showAxes} onClick={() => setShowAxes((v) => !v)} icon={Activity} label="Axes" actionId="toggle-axes" />
                <PopToggle pressed={showXrayPlanes} onClick={() => setShowXrayPlanes((v) => !v)} icon={Layers} label="X-Ray Planes" actionId="toggle-xray-planes" />
                <PopToggle pressed={showSectionPlane} onClick={() => setShowSectionPlane((v) => !v)} icon={Scissors} label="Section" actionId="toggle-section-plane" />
                <PopToggle
                  pressed={bgTheme === "light"}
                  onClick={() => setBgTheme((t) => (t === "light" ? "dark" : "light"))}
                  icon={bgTheme === "light" ? Sun : Moon}
                  label={bgTheme === "light" ? "Light bg" : "Dark bg"}
                  actionId="toggle-background"
                />
              </div>
              <label style={{ fontSize: 11, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <span>Bone opacity ({Math.round(boneOpacity * 100)}%)</span>
                <input type="range" min={0.15} max={1} step={0.05} value={boneOpacity} onChange={(e) => setBoneOpacity(Number(e.target.value))} style={{ width: 95 }} />
              </label>
              <label style={{ fontSize: 11, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <span>X-Ray opacity ({Math.round(xrayOpacity * 100)}%)</span>
                <input type="range" min={0.05} max={0.95} step={0.05} value={xrayOpacity} onChange={(e) => setXrayOpacity(Number(e.target.value))} style={{ width: 95 }} />
              </label>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                <select aria-label="Surface shading quality" value={shadingQuality} onChange={(e) => setShadingQuality?.(e.target.value)} style={{ fontSize: 11, padding: "3px 6px", borderRadius: 6, border: "1px solid #cbd5e1" }}>
                  <option value="standard">Shading: Standard</option>
                  <option value="matte">Shading: Matte</option>
                  <option value="high">Shading: Studio Specular</option>
                </select>
                <button type="button" className="pill-toggle" onClick={onResetVisuals} data-action-id="reset-visuals">
                  Reset Visuals
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Planning Popover */}
        <div className="toolbar-popover-wrap">
          <button
            type="button"
            className={`pill-toggle ${openMenu === "planning" || showPlanningOverlay ? "active" : ""}`}
            aria-expanded={openMenu === "planning"}
            onClick={() => toggleMenu("planning")}
            title="Landmarks, Labels, Uncertainty Rings & Cut Planes"
            data-action-id="menu-planning"
            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5 }}
          >
            <Scissors size={13} /> Planning <ChevronDown size={12} />
          </button>
          {openMenu === "planning" && (
            <div className="toolbar-popover-menu" role="dialog" aria-label="Planning Overlays">
              <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                <PopToggle pressed={showLandmarks} onClick={() => setShowLandmarks((v) => !v)} icon={Activity} label="Landmarks" actionId="toggle-landmarks" />
                <PopToggle pressed={showLandmarkLabels} onClick={() => setShowLandmarkLabels((v) => !v)} icon={Activity} label="Labels" actionId="toggle-labels" />
                <PopToggle pressed={showUncertaintyRings} onClick={() => setShowUncertaintyRings((v) => !v)} icon={Activity} label="Uncertainty" actionId="toggle-uncertainty" />
                <PopToggle
                  pressed={showPlanningOverlay}
                  onClick={() => setShowPlanningOverlay((v) => !v)}
                  icon={Scissors}
                  label="Cut Planes"
                  actionId="toggle-cut-planes"
                />
                <button type="button" className="pill-toggle" onClick={onClearOverlays} data-action-id="clear-overlays">
                  Clear Overlays
                </button>
              </div>
              <div style={{ fontSize: 10.5, color: "#64748b" }}>
                Planning parameters: <strong>{planningConfirmed ? "Confirmed" : "Not set"}</strong>
              </div>
            </div>
          )}
        </div>

        {/* Camera Menu */}
        <div className="toolbar-popover-wrap">
          <button
            type="button"
            className={`pill-toggle ${openMenu === "camera" ? "active" : ""}`}
            aria-expanded={openMenu === "camera"}
            onClick={() => toggleMenu("camera")}
            title="Default Cam, Save Cam, Restore Cam & Reset View"
            data-action-id="menu-camera"
            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5 }}
          >
            <Camera size={13} /> Camera <ChevronDown size={12} />
          </button>
          {openMenu === "camera" && (
            <div className="toolbar-popover-menu align-right" style={{ minWidth: 170 }} role="menu" aria-label="Camera Actions">
              <button type="button" className="pill-toggle" onClick={() => { onResetView?.(); setOpenMenu(null); }} data-action-id="reset-camera">
                <RotateCcw size={12} /> Default Cam / Reset
              </button>
              <button type="button" className="pill-toggle" onClick={() => { onSaveCamera?.(); setOpenMenu(null); }} data-action-id="save-camera">
                Save Cam
              </button>
              <button type="button" className="pill-toggle" disabled={!hasSavedCamera} onClick={() => { onRestoreCamera?.(); setOpenMenu(null); }} data-action-id="restore-camera">
                Restore Cam
              </button>
            </div>
          )}
        </div>

        {/* Single Consolidated Export Menu */}
        <div className="toolbar-popover-wrap">
          <button
            type="button"
            className={`pill-toggle ${openMenu === "export" ? "active" : ""}`}
            aria-expanded={openMenu === "export"}
            onClick={() => toggleMenu("export")}
            title="Export PNG Snapshot, STL, OBJ, Metadata JSON or QC Report"
            data-action-id="menu-export"
            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5 }}
          >
            <Download size={13} /> Export <ChevronDown size={12} />
          </button>
          {openMenu === "export" && (
            <div className="toolbar-popover-menu align-right" style={{ minWidth: 185 }} role="menu" aria-label="Export Formats">
              <button type="button" className="pill-toggle" onClick={() => { onExportPng?.(); setOpenMenu(null); }} data-action-id="export-png">
                PNG Snapshot (Stamped)
              </button>
              {stlUrl && (
                <a href={stlUrl} download="femur_estimate.stl" className="pill-toggle" style={{ textDecoration: "none" }} data-action-id="export-stl">
                  Download .STL Mesh
                </a>
              )}
              {objUrl && (
                <a href={objUrl} download="femur_estimate.obj" className="pill-toggle" style={{ textDecoration: "none" }} data-action-id="export-obj">
                  Download .OBJ Mesh
                </a>
              )}
              <button type="button" className="pill-toggle" onClick={() => { onExportMetadata?.(); setOpenMenu(null); }} data-action-id="export-metadata">
                Metadata JSON
              </button>
              <button type="button" className="pill-toggle" onClick={() => { onExportQualityReport?.(); setOpenMenu(null); }} data-action-id="export-qc">
                Reconstruction QC Report
              </button>
            </div>
          )}
        </div>

        {/* Focus Mode Toggle */}
        <button
          type="button"
          className={`pill-toggle ${focusMode ? "active" : ""}`}
          aria-pressed={focusMode}
          onClick={onToggleFocusMode}
          title="Focus Mode (maximize radiographs + 3D canvas)"
          data-action-id="toggle-focus-mode"
          style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5 }}
        >
          <Focus size={13} /> Focus
        </button>

        {/* Single Full Screen Icon Button */}
        {isFullscreen ? (
          <button
            type="button"
            className="pill-toggle active"
            aria-pressed={true}
            onClick={onExitFullscreen}
            title="Exit full screen (Esc)"
            aria-label="Exit full screen (Esc)"
            data-action-id="toggle-fullscreen"
          >
            <Minimize2 size={14} />
          </button>
        ) : (
          <button
            type="button"
            className="pill-toggle"
            aria-pressed={false}
            onClick={onEnterFullscreen}
            title="Full screen 3D workspace"
            aria-label="Full screen 3D workspace"
            data-action-id="toggle-fullscreen"
          >
            <Maximize2 size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
