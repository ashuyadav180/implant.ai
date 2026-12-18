import React from "react";
import { Copy, Eye, EyeOff, Plus, RotateCcw, RotateCw, Trash2 } from "lucide-react";
import { buildPlaneDimensionReport, CUT_ENGINE_LIMITS } from "../../geometry/cutPlaneEngine";

const DIRECTIONS = [
  "horizontal",
  "vertical",
  "left",
  "right",
  "anterior",
  "posterior",
  "bottom",
  "top",
  "medial",
  "lateral",
  "proximal",
  "distal",
  "oblique",
];

export default function DynamicCutPlanePanel({
  cutPlanes = [],
  selectedPlaneId = null,
  onSelectPlane,
  onAddPlane,
  onDuplicatePlane,
  onRemovePlane,
  onUpdatePlane,
  onUndo,
  onRedo,
  undoCount = 0,
  redoCount = 0,
  onResetAll,
  intersectionsByPlane = {},
  landmarks = [],
  showDimensions = false,
  onToggleDimensions,
  meshDimensions = null,
}) {
  const selectedPlane = cutPlanes.find((p) => p.id === selectedPlaneId) || cutPlanes[0] || null;
  const activeInter = selectedPlane ? intersectionsByPlane[selectedPlane.id] : null;
  const report = selectedPlane ? buildPlaneDimensionReport(selectedPlane, activeInter, landmarks) : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {/* Multi-Plane Management & Manual Controls */}
      <div
        data-testid="dynamic-cut-panel"
        style={{
          padding: 10,
          borderRadius: 10,
          background: "#fffbeb",
          border: "1px solid #fde68a",
          fontSize: 11.5,
          color: "#78350f",
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          <strong>DYNAMIC 3D CUT-PLANE INTERSECTION PREVIEW — RESEARCH ONLY (ORIGINAL MESH PRESERVED)</strong>
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            <button type="button" className="pill-toggle" onClick={() => onAddPlane?.()} title="Add independent cutting plane">
              <Plus size={11} style={{ verticalAlign: "middle", marginRight: 2 }} /> Add Plane
            </button>
            <button
              type="button"
              className="pill-toggle"
              disabled={!selectedPlane}
              onClick={() => selectedPlane && onDuplicatePlane?.(selectedPlane.id, 15)}
              title="Duplicate selected plane (+15 mm offset)"
            >
              <Copy size={11} style={{ verticalAlign: "middle", marginRight: 2 }} /> Duplicate
            </button>
            <button
              type="button"
              className="pill-toggle"
              disabled={!selectedPlane}
              onClick={() => selectedPlane && onRemovePlane?.(selectedPlane.id)}
              title="Remove selected cutting plane"
            >
              <Trash2 size={11} style={{ verticalAlign: "middle", marginRight: 2 }} /> Remove
            </button>
            <button type="button" className="pill-toggle" disabled={undoCount === 0} onClick={onUndo}>
              <RotateCcw size={11} style={{ verticalAlign: "middle", marginRight: 2 }} /> Undo ({undoCount})
            </button>
            <button type="button" className="pill-toggle" disabled={redoCount === 0} onClick={onRedo}>
              <RotateCw size={11} style={{ verticalAlign: "middle", marginRight: 2 }} /> Redo ({redoCount})
            </button>
            <button type="button" className={`pill-toggle ${showDimensions ? "active" : ""}`} onClick={() => onToggleDimensions?.(!showDimensions)}>
              Dimensions
            </button>
            <button type="button" className="pill-toggle" onClick={onResetAll}>
              Reset All
            </button>
          </div>
        </div>

        {/* Plane Tabs with Independent Visibility Toggles */}
        {cutPlanes.length === 0 ? (
          <div style={{ fontSize: 11, color: "#92400e", padding: "4px 2px" }}>
            No active cutting planes. Click <strong>Add Plane</strong> or speak a command (e.g. <em>&quot;Cut from left 2 cm&quot;</em>, <em>&quot;Make an oblique cut yaw 45 pitch 30&quot;</em>).
          </div>
        ) : (
          <>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {cutPlanes.map((pl, idx) => {
                const active = pl.id === selectedPlane?.id;
                const inter = intersectionsByPlane[pl.id];
                return (
                  <div
                    key={pl.id}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      padding: "3px 7px",
                      borderRadius: 99,
                      background: active ? "#fef3c7" : "#fff",
                      border: `1.5px solid ${active ? "#d97706" : "#fcd34d"}`,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectPlane?.(pl.id)}
                      style={{ background: "transparent", border: "none", cursor: "pointer", fontWeight: active ? 700 : 500, fontSize: 11, color: "#78350f", padding: 0 }}
                    >
                      #{idx + 1} {pl.direction} {inter?.intersecting ? "●" : "○"}
                    </button>
                    <button
                      type="button"
                      aria-label={`Toggle visibility of plane ${idx + 1}`}
                      onClick={() => onUpdatePlane?.(pl.id, { visible: !pl.visible })}
                      style={{ background: "transparent", border: "none", cursor: "pointer", padding: 0, color: pl.visible ? "#0f766e" : "#94a3b8" }}
                      title={pl.visible ? "Hide plane" : "Show plane"}
                    >
                      {pl.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                    </button>
                  </div>
                );
              })}
            </div>

            {selectedPlane && (
              <div style={{ display: "flex", flexDirection: "column", gap: 7, borderTop: "1px dashed #fcd34d", paddingTop: 7 }}>
                {/* Direction, Target Mesh, Offset, Clip Mode */}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))", gap: 6 }}>
                  <label style={{ fontSize: 11 }}>
                    Direction
                    <select
                      aria-label="Cut plane direction"
                      value={selectedPlane.direction}
                      onChange={(e) => onUpdatePlane?.(selectedPlane.id, { direction: e.target.value })}
                      style={{ width: "100%", fontSize: 11, padding: "2px 4px", borderRadius: 4, border: "1px solid #fcd34d", background: "#fff" }}
                    >
                      {DIRECTIONS.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </label>
                  <label style={{ fontSize: 11 }}>
                    Target Mesh
                    <select
                      aria-label="Target bone mesh"
                      value={selectedPlane.targetMesh}
                      onChange={(e) => onUpdatePlane?.(selectedPlane.id, { targetMesh: e.target.value })}
                      style={{ width: "100%", fontSize: 11, padding: "2px 4px", borderRadius: 4, border: "1px solid #fcd34d", background: "#fff" }}
                    >
                      <option value="all">All Bones</option>
                      <option value="femur">Femur</option>
                      <option value="tibia">Tibia</option>
                      <option value="fibula">Fibula</option>
                      <option value="patella">Patella</option>
                    </select>
                  </label>
                  <label style={{ fontSize: 11 }}>
                    Offset ({selectedPlane.offsetMm} mm / {(selectedPlane.offsetMm / 10).toFixed(1)} cm)
                    <input
                      aria-label="Plane offset slider"
                      type="range"
                      min={-150}
                      max={150}
                      step={1}
                      value={selectedPlane.offsetMm}
                      onChange={(e) => onUpdatePlane?.(selectedPlane.id, { offsetMm: Number(e.target.value) })}
                      style={{ width: "100%" }}
                    />
                  </label>
                  <label style={{ fontSize: 11, display: "flex", alignItems: "center", gap: 5, paddingTop: 12 }}>
                    <input
                      type="checkbox"
                      checked={selectedPlane.clipEnabled}
                      onChange={(e) => onUpdatePlane?.(selectedPlane.id, { clipEnabled: e.target.checked })}
                    />
                    Clip Mesh Preview
                  </label>
                </div>

                {/* Position (X, Y, Z) & Dimensions (Width, Height) */}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(95px, 1fr))", gap: 6 }}>
                  {["X", "Y", "Z"].map((axis, idx) => (
                    <label key={axis} style={{ fontSize: 11 }}>
                      Origin {axis} (mm)
                      <input
                        aria-label={`Plane origin ${axis}`}
                        type="number"
                        step={1}
                        value={selectedPlane.origin[idx]}
                        onChange={(e) => {
                          const o = [...selectedPlane.origin];
                          o[idx] = Number(e.target.value);
                          onUpdatePlane?.(selectedPlane.id, { origin: o });
                        }}
                        style={{ width: "100%", fontSize: 11, padding: "2px 5px", borderRadius: 4, border: "1px solid #fcd34d" }}
                      />
                    </label>
                  ))}
                  <label style={{ fontSize: 11 }}>
                    Width (mm)
                    <input
                      aria-label="Plane width mm"
                      type="number"
                      min={CUT_ENGINE_LIMITS.minDimensionMm}
                      max={CUT_ENGINE_LIMITS.maxDimensionMm}
                      step={5}
                      value={selectedPlane.widthMm}
                      onChange={(e) => onUpdatePlane?.(selectedPlane.id, { widthMm: Number(e.target.value) })}
                      style={{ width: "100%", fontSize: 11, padding: "2px 5px", borderRadius: 4, border: "1px solid #fcd34d" }}
                    />
                  </label>
                  <label style={{ fontSize: 11 }}>
                    Height (mm)
                    <input
                      aria-label="Plane height mm"
                      type="number"
                      min={CUT_ENGINE_LIMITS.minDimensionMm}
                      max={CUT_ENGINE_LIMITS.maxDimensionMm}
                      step={5}
                      value={selectedPlane.heightMm}
                      onChange={(e) => onUpdatePlane?.(selectedPlane.id, { heightMm: Number(e.target.value) })}
                      style={{ width: "100%", fontSize: 11, padding: "2px 5px", borderRadius: 4, border: "1px solid #fcd34d" }}
                    />
                  </label>
                </div>

                {/* Orientation (Yaw, Pitch, Roll) */}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(125px, 1fr))", gap: 6 }}>
                  {[
                    ["yawDeg", "Yaw (°)", -180, 180],
                    ["pitchDeg", "Pitch (°)", -180, 180],
                    ["rollDeg", "Roll (°)", -180, 180],
                  ].map(([k, lbl, minV, maxV]) => (
                    <label key={k} style={{ fontSize: 11 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span>{lbl}</span>
                        <input
                          aria-label={`Plane ${k}`}
                          type="number"
                          min={minV}
                          max={maxV}
                          step={1}
                          value={selectedPlane[k]}
                          onChange={(e) => onUpdatePlane?.(selectedPlane.id, { [k]: Number(e.target.value) })}
                          style={{ width: 58, fontSize: 11, padding: "1px 4px", borderRadius: 4, border: "1px solid #fcd34d" }}
                        />
                      </div>
                      <input
                        type="range"
                        min={minV}
                        max={maxV}
                        step={1}
                        value={selectedPlane[k]}
                        onChange={(e) => onUpdatePlane?.(selectedPlane.id, { [k]: Number(e.target.value) })}
                        style={{ width: "100%" }}
                      />
                    </label>
                  ))}
                </div>

                {activeInter && !activeInter.intersecting && (
                  <div className="badge badge-amber" style={{ whiteSpace: "normal", fontSize: 11 }}>
                    {activeInter.reason}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Dynamic Dimension & Contour Panel */}
      {showDimensions && (
        <div
          data-testid="detailed-dimensions-panel"
          style={{
            padding: 10,
            borderRadius: 10,
            background: "#f0f9ff",
            border: "1px solid #bae6fd",
            fontSize: 11.5,
            color: "#0c4a6e",
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong>Dynamic Cut-Plane, Intersection & 3D Mesh Dimensions</strong>
            <button type="button" className="pill-toggle" onClick={() => onToggleDimensions?.(false)}>Hide</button>
          </div>
          {report ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))", gap: 6 }}>
              <div style={{ background: "#fff", padding: 7, borderRadius: 6, border: "1px solid #e0f2fe" }}>
                <strong>Plane: {report.planeId} ({report.targetMesh})</strong>
                <div>Status: {report.previewStatus}</div>
                <div>System: {report.coordinateSystem}</div>
                <div>Euler Order: {report.rotationOrder}</div>
              </div>
              <div style={{ background: "#fff", padding: 7, borderRadius: 6, border: "1px solid #e0f2fe" }}>
                <strong>Origin & Normal</strong>
                <div>Origin: ({report.originMm.join(", ")}) mm</div>
                <div>Origin (cm): ({report.originCm.join(", ")}) cm</div>
                <div>Normal: ({report.normal.join(", ")})</div>
              </div>
              <div style={{ background: "#fff", padding: 7, borderRadius: 6, border: "1px solid #e0f2fe" }}>
                <strong>Orientation, Offset & Size</strong>
                <div>Y / P / R: {report.yawDeg}° / {report.pitchDeg}° / {report.rollDeg}°</div>
                <div>Offset: {report.offsetMm} mm ({report.offsetCm} cm)</div>
                <div>Width × Height: {report.widthMm} × {report.heightMm} mm ({report.widthCm} × {report.heightCm} cm)</div>
              </div>
              <div style={{ background: "#fff", padding: 7, borderRadius: 6, border: "1px solid #e0f2fe" }}>
                <strong>Intersection Contour</strong>
                {report.contourDims ? (
                  <>
                    <div>Span (X×Y×Z): {report.contourDims.spanXMm} × {report.contourDims.spanYMm} × {report.contourDims.spanZMm} mm</div>
                    <div>Span (cm): {report.contourDims.spanXCm} × {report.contourDims.spanYCm} × {report.contourDims.spanZCm} cm</div>
                    <div>Perimeter: {report.contourDims.perimeterMm} mm ({report.contourDims.perimeterCm} cm)</div>
                  </>
                ) : (
                  <div>Not available (empty intersection)</div>
                )}
              </div>
              {report.landmarkDistances.length > 0 && (
                <div style={{ background: "#fff", padding: 7, borderRadius: 6, border: "1px solid #e0f2fe", gridColumn: "1 / -1" }}>
                  <strong>Distance to Anatomical Landmarks:</strong>{" "}
                  {report.landmarkDistances.slice(0, 6).map((ld) => `${ld.code}: ${ld.signedDistanceMm} mm (${ld.absDistanceCm} cm)`).join(" · ")}
                </div>
              )}
            </div>
          ) : (
            <div style={{ fontSize: 11 }}>No cutting plane selected — showing overall 3D bone dimensions below.</div>
          )}

          {meshDimensions && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 6 }}>
              <div style={{ background: "#fff", padding: 6, borderRadius: 6, border: "1px solid #e0f2fe" }}>
                <strong>Total Knee Envelope</strong>
                <div>Width (ML): {meshDimensions.original.widthMm} mm ({meshDimensions.original.widthCm} cm)</div>
                <div>Depth (AP): {meshDimensions.original.depthMm} mm ({meshDimensions.original.depthCm} cm)</div>
                <div>Height (SI): {meshDimensions.original.heightMm} mm ({meshDimensions.original.heightCm} cm)</div>
              </div>
              {Object.entries(meshDimensions.perBone || {}).map(([bName, dims]) => (
                <div key={bName} style={{ background: "#fff", padding: 6, borderRadius: 6, border: "1px solid #e0f2fe" }}>
                  <strong style={{ textTransform: "capitalize" }}>{bName} Mesh</strong>
                  <div>{dims.widthMm} × {dims.depthMm} × {dims.heightMm} mm</div>
                  <div>({(dims.widthMm / 10).toFixed(1)} × {(dims.depthMm / 10).toFixed(1)} × {(dims.heightMm / 10).toFixed(1)} cm)</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
