import React, { useEffect, useRef, useState } from "react";
import { Check, CheckCircle2, Flag, Upload } from "lucide-react";
import KneeThreeViewer from "../components/KneeThreeViewer";
import { computeCutRemainingDimensions, computeMeshEnvelope } from "../components/viewer/KneeScene";
import DynamicCutPlanePanel from "../components/viewer/DynamicCutPlanePanel";
import LandmarkTable from "../components/viewer/LandmarkTable";
import RadiographPanel from "../components/viewer/RadiographPanel";
import ReliabilitySummaryCard from "../components/viewer/ReliabilitySummaryCard";
import SyntheticDataBadge from "../components/SyntheticDataBadge";
import MeasurementTools from "../components/viewer/MeasurementTools";
import SuggestionsPanel from "../components/viewer/SuggestionsPanel";
import ViewerToolbar from "../components/viewer/ViewerToolbar";
import {
  buildDynamicCutPlane,
  buildPlaneDimensionReport,
  computePlaneMeshIntersection,
  updatePlaneTransform,
} from "../geometry/cutPlaneEngine";
import {
  FEATURE_FLAGS,
  MEASUREMENT_DEFINITIONS,
  PLANNING_PARAMETERS,
  arePlanningParamsConfirmed,
} from "../config/clinicalConfig";
import { api, withMediaToken } from "../services/api";
import { workspaceContext } from "../voice/workspaceContext";

const REVIEW_FIRST_KEY = "orthointel_review_first_pref";
const LAYOUT_PREF_KEY = "orthointel_viewer_layout_v1";

function loadLayoutPref() {
  try {
    const raw = localStorage.getItem(LAYOUT_PREF_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore malformed pref
  }
  return { leftWidth: 300, rightWidth: 350, leftCollapsed: false, rightCollapsed: false };
}

export default function XRay3DKnee({
  subjectId,
  userRole = "doctor",
  onOpenUpload,
  onProceedToImplants,
  onRefreshSubjects,
}) {
  const [recon, setRecon] = useState(null);
  const [femurMesh, setFemurMesh] = useState(null);
  const [tibiaMesh, setTibiaMesh] = useState(null);
  const [fibulaMesh, setFibulaMesh] = useState(null);
  const [patellaMesh, setPatellaMesh] = useState(null);

  // Viewer toolbar state (solid bone-tone default, cut planes & wireframe OFF by default)
  const [showFemur, setShowFemur] = useState(true);
  const [showTibia, setShowTibia] = useState(true);
  const [showPatella, setShowPatella] = useState(true);
  const [showFibula, setShowFibula] = useState(true);
  const [showWireframe, setShowWireframe] = useState(false);
  const [showAxes, setShowAxes] = useState(false);
  const [showLandmarks, setShowLandmarks] = useState(false);
  const [showLandmarkLabels, setShowLandmarkLabels] = useState(false);
  const [showUncertaintyRings, setShowUncertaintyRings] = useState(false);
  const [showPlanning, setShowPlanning] = useState(false);
  const [showXrayPlanes, setShowXrayPlanes] = useState(false);
  const [showSectionPlane, setShowSectionPlane] = useState(false);
  const [boneOpacity, setBoneOpacity] = useState(0.92);
  const [xrayOpacity, setXrayOpacity] = useState(0.38);
  const [shadingQuality, setShadingQuality] = useState("standard");
  const [sectionAxis, setSectionAxis] = useState("z");
  const [sectionOffsetMm, setSectionOffsetMm] = useState(0);
  const [hasSavedCamera, setHasSavedCamera] = useState(false);
  const [bgTheme, setBgTheme] = useState("dark");
  const [viewPreset, setViewPreset] = useState("iso");

  // Workspace adaptive & saved layout state
  const initLayout = loadLayoutPref();
  const [leftWidth, setLeftWidth] = useState(initLayout.leftWidth || 300);
  const [rightWidth, setRightWidth] = useState(initLayout.rightWidth || 350);
  const [leftCollapsed, setLeftCollapsed] = useState(Boolean(initLayout.leftCollapsed));
  const [rightCollapsed, setRightCollapsed] = useState(Boolean(initLayout.rightCollapsed));
  const [mobileTab, setMobileTab] = useState("3d"); // radiographs | 3d | review
  const [isSmallScreen, setIsSmallScreen] = useState(() => (typeof window !== "undefined" ? window.innerWidth <= 820 : false));

  // 2D Radiograph & Optional Cornerstone-style W/L (dicom_viewer feature flag) state
  const [show2dLandmarks, setShow2dLandmarks] = useState(true);
  const [show2dSegBoxes, setShow2dSegBoxes] = useState(false);
  const [xrayInvert, setXrayInvert] = useState(false);
  const [xrayHighContrast, setXrayHighContrast] = useState(false);
  const [compareOriginal, setCompareOriginal] = useState(false);
  const [apZoom, setApZoom] = useState(1.0);
  const [latZoom, setLatZoom] = useState(1.0);
  const [apPan, setApPan] = useState({ x: 0, y: 0 });
  const [latPan, setLatPan] = useState({ x: 0, y: 0 });
  const [focusedXrayView, setFocusedXrayView] = useState("both");
  const [syncZoom, setSyncZoom] = useState(false);
  const [showDicomMeta, setShowDicomMeta] = useState(false);
  const [dicomViewerFlag, setDicomViewerFlag] = useState(FEATURE_FLAGS.dicom_viewer);
  const [wlContrast, setWlContrast] = useState(1.0);
  const [wlBrightness, setWlBrightness] = useState(1.0);

  // Linked highlighting & Calibration state
  const [hoveredLandmarkCode, setHoveredLandmarkCode] = useState(null);
  const [selectedLandmark, setSelectedLandmark] = useState(null);
  const [activeMeasurementCode, setActiveMeasurementCode] = useState(null);
  const [calibrationMode, setCalibrationMode] = useState(false);
  const [calibrationPoints, setCalibrationPoints] = useState([]);
  const [calibrationView, setCalibrationView] = useState(null);

  // Landmark Edit & Undo/Redo state
  const [editCoords, setEditCoords] = useState({ x: 0, y: 0, z: 0 });
  const [amendmentReason, setAmendmentReason] = useState("");
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [editHistory, setEditHistory] = useState([]);

  // Suggestions & Review-first workflow state
  const [suggestionsData, setSuggestionsData] = useState(null);
  const [loadingSug, setLoadingSug] = useState(false);
  const [errorSug, setErrorSug] = useState("");
  const [reviewFirstEnabled, setReviewFirstEnabled] = useState(
    () => localStorage.getItem(REVIEW_FIRST_KEY) === "true"
  );
  const [aiRevealed, setAiRevealed] = useState(
    () => localStorage.getItem(REVIEW_FIRST_KEY) !== "true"
  );

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [dockTab, setDockTab] = useState("measurements"); // measurements | landmarks | details
  const [perfInfo, setPerfInfo] = useState(null);
  const [knownMmInput, setKnownMmInput] = useState("25");
  const [calibrationCrosshair, setCalibrationCrosshair] = useState({ x: 256, y: 256 });
  const [workflowSteps, setWorkflowSteps] = useState({
    images: false,
    landmarks: false,
    measurements: false,
  });
  const viewerRef = useRef(null);
  const [cutPlanningOpen, setCutPlanningOpen] = useState(false);
  const [cutPreview, setCutPreview] = useState({
    active: false,
    femoralVisible: false,
    tibialVisible: false,
    selectedPlane: null,
    femoralCutMm: 9.0,
    femoralValgusDeg: 5.0,
    tibialCutMm: 8.0,
    tibialSlopeDeg: 3.0,
    opacity: 0.35,
    compareMode: false,
    clipBones: true,
  });
  const [cutUndoStack, setCutUndoStack] = useState([]);
  const [cutRedoStack, setCutRedoStack] = useState([]);
  const [savedCutSnapshot, setSavedCutSnapshot] = useState(null);
  const DEFAULT_DIR_CUTS = {
    leftMm: 0,
    rightMm: 0,
    bottomMm: 0,
    topMm: 0,
    frontMm: 0,
    backMm: 0,
    coronalDeg: 0,
    sagittalDeg: 0,
    axialDeg: 0,
    obliqueActive: false,
    obliqueYawDeg: 0,
    obliquePitchDeg: 45,
    obliqueOffsetMm: 0,
  };
  const [directionalCuts, setDirectionalCuts] = useState(DEFAULT_DIR_CUTS);
  const [dynamicCutPlanes, setDynamicCutPlanes] = useState([]);
  const [selectedPlaneId, setSelectedPlaneId] = useState(null);
  const [planeUndoStack, setPlaneUndoStack] = useState([]);
  const [planeRedoStack, setPlaneRedoStack] = useState([]);
  const dynamicPlanesRef = useRef({ planes: [], selectedId: null });
  const [showDetailedDimensions, setShowDetailedDimensions] = useState(false);

  const meshEnvelope = React.useMemo(
    () =>
      computeMeshEnvelope({
        femur: femurMesh,
        tibia: tibiaMesh,
        fibula: fibulaMesh,
        patella: patellaMesh,
      }),
    [femurMesh, tibiaMesh, fibulaMesh, patellaMesh]
  );

  const meshDimensions = React.useMemo(
    () => computeCutRemainingDimensions(meshEnvelope, directionalCuts),
    [meshEnvelope, directionalCuts]
  );

  const intersectionsByPlane = React.useMemo(() => {
    const boneMeshMap = { femur: femurMesh, tibia: tibiaMesh, fibula: fibulaMesh, patella: patellaMesh };
    const out = {};
    dynamicCutPlanes.forEach((pl) => {
      out[pl.id] = computePlaneMeshIntersection(pl, boneMeshMap);
    });
    return out;
  }, [dynamicCutPlanes, femurMesh, tibiaMesh, fibulaMesh, patellaMesh]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [bannerMsg, setBannerMsg] = useState("");
  const [safetyReport, setSafetyReport] = useState(null);

  const loadSuggestions = async (caseId) => {
    if (!caseId) return;
    setLoadingSug(true);
    setErrorSug("");
    try {
      const sRes = await api.getCaseSuggestions(caseId);
      setSuggestionsData(sRes);
    } catch (err) {
      setErrorSug(err.message || "Unable to load suggestions.");
    } finally {
      setLoadingSug(false);
    }
  };

  const loadData = async (specificReconId = null) => {
    if (!subjectId && !specificReconId) return;
    setLoading(true);
    setError("");
    try {
      const data = specificReconId
        ? await api.getReconstruction(specificReconId)
        : await api.getLatestReconstruction(subjectId);
      setRecon(data);
      if (data?.study_id) {
        try {
          const sCheck = await api.getStudySafetyCheck(data.study_id);
          setSafetyReport(sCheck);
        } catch {
          setSafetyReport(null);
        }
      }
      try {
        const anat = await api.getMeasurements(data.id);
        setEditHistory(anat.edit_history || []);
      } catch {
        setEditHistory([]);
      }
      await loadSuggestions(data.id);

      const meshPromises = (data.meshes || []).map(async (m) => {
        const json = await api.getMeshJson(m.url);
        return [m.bone_name, json];
      });
      const loaded = Object.fromEntries(await Promise.all(meshPromises));
      setFemurMesh(loaded.femur || null);
      setTibiaMesh(loaded.tibia || null);
      setFibulaMesh(loaded.fibula || null);
      setPatellaMesh(loaded.patella || null);
    } catch (err) {
      setError(err.message || "Unable to load X-Ray & 3D reconstruction.");
      setRecon(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    setUndoStack([]);
    setRedoStack([]);
    setSelectedLandmark(null);
    setActiveMeasurementCode(null);
    setAiRevealed(!reviewFirstEnabled);
  }, [subjectId]);

  useEffect(() => {
    const onResize = () => setIsSmallScreen(window.innerWidth <= 820);
    const onEsc = (e) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onEsc);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        LAYOUT_PREF_KEY,
        JSON.stringify({ leftWidth, rightWidth, leftCollapsed, rightCollapsed })
      );
    } catch {
      // non-fatal
    }
  }, [leftWidth, rightWidth, leftCollapsed, rightCollapsed]);

  const hasUnsavedWork = undoStack.length > 0 || amendmentReason.trim().length > 0 || Boolean(selectedLandmark);
  useEffect(() => {
    const onBeforeUnload = (e) => {
      if (!hasUnsavedWork) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsavedWork]);

  const startDragResize = (side, e) => {
    e.preventDefault();
    const startX = e.clientX;
    const initW = side === "left" ? leftWidth : rightWidth;
    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const nextW = side === "left" ? Math.min(440, Math.max(220, initW + dx)) : Math.min(460, Math.max(260, initW - dx));
      if (side === "left") setLeftWidth(nextW);
      else setRightWidth(nextW);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && isFullscreen) setIsFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen]);

  const handleToggleReviewFirst = async (enabled) => {
    setReviewFirstEnabled(enabled);
    setAiRevealed(!enabled);
    if (recon?.id) {
      try {
        await api.logReviewFirst(recon.id, { review_first_enabled: enabled, revealed_ai: !enabled });
      } catch {
        // non-blocking log
      }
    }
  };

  const handleRevealAi = async () => {
    setAiRevealed(true);
    if (recon?.id) {
      try {
        await api.logReviewFirst(recon.id, { review_first_enabled: true, revealed_ai: true });
      } catch {
        // non-blocking log
      }
    }
  };

  const handleSelectLandmark = (lm) => {
    if (!lm) {
      setSelectedLandmark(null);
      return;
    }
    setSelectedLandmark(lm);
    setEditCoords({ x: lm.x, y: lm.y, z: lm.z });
    setShowLandmarks(true);
  };

  const applyLandmarkUpdate = async (landmarkId, coords, reason = "", pushUndo = true) => {
    setSaving(true);
    setError("");
    try {
      const currentLm = recon?.landmarks?.find((l) => l.id === landmarkId);
      if (pushUndo && currentLm) {
        setUndoStack((s) => [
          ...s,
          { landmarkId, prev: { x: currentLm.x, y: currentLm.y, z: currentLm.z }, next: coords },
        ]);
        setRedoStack([]);
      }
      const updated = await api.updateLandmark(landmarkId, {
        x: Number(coords.x),
        y: Number(coords.y),
        z: Number(coords.z),
        reviewer_status: "Corrected",
        amendment_reason: reason,
      });
      setRecon((prev) => ({
        ...prev,
        landmarks: updated.landmarks,
        measurements: updated.measurements,
      }));
      setEditHistory(updated.edit_history || []);
      await loadSuggestions(recon.id);
      setBannerMsg("Updated landmark coordinates and recomputed deterministic measurements.");
    } catch (err) {
      setError(err.message || "Failed to update landmark.");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveLandmark = async (lmOrEvent) => {
    if (lmOrEvent?.preventDefault) lmOrEvent.preventDefault();
    const target = lmOrEvent?.id ? lmOrEvent : selectedLandmark;
    if (!target) return;
    await applyLandmarkUpdate(target.id, editCoords, amendmentReason, true);
    setWorkflowSteps((s) => ({ ...s, landmarks: true }));
    setSelectedLandmark(null);
    setAmendmentReason("");
  };

  const handleQuickSaveCoords = async (lm, coords, reason = "") => {
    if (!lm) return;
    await applyLandmarkUpdate(lm.id, coords, reason, true);
    setWorkflowSteps((s) => ({ ...s, landmarks: true }));
  };

  const handleUndo = async () => {
    if (!undoStack.length) return;
    const last = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, last]);
    await applyLandmarkUpdate(last.landmarkId, last.prev, "Undo landmark edit", false);
  };

  const handleRedo = async () => {
    if (!redoStack.length) return;
    const item = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, item]);
    await applyLandmarkUpdate(item.landmarkId, item.next, "Redo landmark edit", false);
  };

  const handleRadiographClick = (viewType, e) => {
    if (!calibrationMode) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 512;
    const y = ((e.clientY - rect.top) / rect.height) * 512;
    if (calibrationView && calibrationView !== viewType) {
      setCalibrationPoints([{ x, y }]);
      setCalibrationView(viewType);
    } else {
      setCalibrationView(viewType);
      setCalibrationPoints((pts) => (pts.length >= 2 ? [{ x, y }] : [...pts, { x, y }]));
    }
  };

  const handleApplyManualCalibration = async (knownMm, pxDist) => {
    if (!recon) return;
    if (!Number.isFinite(knownMm) || knownMm <= 0 || !Number.isFinite(pxDist) || pxDist < 2) {
      setError("Mark two distinct points (>= 2 px apart) on one radiograph and enter a positive length in mm.");
      return;
    }
    const scaleMmPerPx = Number((knownMm / pxDist).toFixed(4));
    setSaving(true);
    setError("");
    try {
      const updated = await api.updateCalibration(recon.id, {
        calibration_mm_per_px: scaleMmPerPx,
        calibration_source: "Manual two-point calibration (verify magnification)",
        known_length_mm: knownMm,
        pixel_distance: pxDist,
        selected_points: calibrationPoints,
      });
      setRecon(updated);
      try {
        const sCheck = await api.getStudySafetyCheck(updated.study_id || recon.study_id);
        setSafetyReport(sCheck);
      } catch {
        // non-blocking
      }
      await loadSuggestions(recon.id);
      setCalibrationMode(false);
      setCalibrationPoints([]);
      setBannerMsg(`Updated calibration to ${scaleMmPerPx} mm/px (manual two-point).`);
    } catch (err) {
      setError(err.message || "Failed to update calibration.");
    } finally {
      setSaving(false);
    }
  };

  const handleReviewDecision = async (decision) => {
    if (!recon) return;
    if (decision === "Flagged" && !amendmentReason.trim()) {
      setError("Please enter a short reason in the Review / Flag Note field before flagging.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api.submitReview({
        target_type: "reconstruction",
        target_id: recon.id,
        decision,
        comments:
          amendmentReason.trim() ||
          (decision === "Reviewed" ? "3D anatomy and measurements reviewed by clinician." : "Flagged for re-inspection."),
        is_amendment: Boolean(recon.is_locked),
      });
      await onRefreshSubjects?.();
      await loadData();
      if (decision === "Reviewed") {
        onProceedToImplants?.();
      } else {
        setBannerMsg("Case flagged for researcher re-inspection.");
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const apFile = recon?.xrays?.find((x) => x.view_type === "AP");
  const latFile = recon?.xrays?.find((x) => x.view_type === "LATERAL");
  const femurAsset = recon?.meshes?.find((m) => m.bone_name === "femur");

  const uncertaintyDetail = recon?.uncertainty_detail || {};
  const uncertaintyLevel = uncertaintyDetail.level || "Moderate";
  const uncertaintyCauses = uncertaintyDetail.causes || [];
  const reprojErr = recon?.reprojection_error_mm ?? 1.4;
  const reprojMaxCfg = recon?.clinical_config?.uncertainty_thresholds?.reprojection_error_max_mm;
  const reprojThresholdConfigured =
    reprojMaxCfg?.status === "confirmed" && reprojMaxCfg?.value != null;
  const poorlyAligned =
    (reprojThresholdConfigured && reprojErr > Number(reprojMaxCfg.value)) ||
    uncertaintyLevel === "High";
  const planningConfirmed = arePlanningParamsConfirmed(
    recon?.clinical_config?.planning_parameters || PLANNING_PARAMETERS
  );

  const activeMeasObj = activeMeasurementCode ? recon?.measurements?.find((m) => m.code === activeMeasurementCode) : null;
  const activeMeasLabel = activeMeasObj ? `${Number(activeMeasObj.value).toFixed(1)} ${activeMeasObj.unit}` : null;

  const xrayFilterStyle = compareOriginal
    ? { filter: "none" }
    : {
        filter: `${xrayInvert ? "invert(1) " : ""}${
          xrayHighContrast ? "contrast(1.35) brightness(1.06)" : `contrast(${wlContrast}) brightness(${wlBrightness})`
        }`.trim(),
      };

  const handleDownloadJson = (obj, suffix) => {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(recon?.subject_code || "case").replace(/[^a-z0-9]/gi, "_")}_${suffix}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportMetadata = () => {
    handleDownloadJson(
      {
        subject_code: recon?.subject_code,
        knee_side: recon?.knee_side,
        model_id: recon?.model_id,
        model_version: recon?.model_version,
        coordinate_frame: "Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)",
        topology_reports: recon?.topology_reports || {},
        meshes: recon?.meshes || [],
      },
      "mesh_metadata"
    );
  };

  const handleExportQualityReport = async () => {
    if (!recon?.id) return;
    try {
      const qr = await api.getQualityReport(recon.id);
      handleDownloadJson(qr, "quality_report");
    } catch (err) {
      setError(err.message || "Failed to export quality report.");
    }
  };

  useEffect(() => {
    const srcL = (recon?.calibration_source || "").toLowerCase();
    const calConfirmed =
      srcL.includes("dicom") ||
      srcL.includes("radiopaque") ||
      srcL.includes("two-point") ||
      (srcL.includes("marker") && !srcL.includes("no ") && !srcL.includes("without"));
    workspaceContext.updateContext({
      activeStudyId: recon?.study_id || null,
      reconstructionId: recon?.id || null,
      resultVersion: recon?.result_version || 1,
      kneeSide: recon?.knee_side || "",
      subjectCode: recon?.subject_code || "",
      viewerMode: isFullscreen ? "fullscreen" : "normal",
      cameraPreset: viewPreset,
      visibleBones: { femur: showFemur, tibia: showTibia, patella: showPatella, fibula: showFibula },
      calibrationConfirmed: Boolean(calConfirmed),
      calibrationSource: recon?.calibration_source || "",
      calibrationMmPerPx: recon?.calibration_mm_per_px || null,
      uncertaintyLevel: recon?.uncertainty_detail?.level || "Moderate",
      uncertaintyCauses: recon?.uncertainty_detail?.causes || [],
      cutPreviewState: cutPreview,
      directionalCuts,
      dynamicCutPlanes,
      selectedCutPlaneId: selectedPlaneId,
      meshDimensions,
      reviewStatus: recon?.reviewer_status || "Ready for review",
    });
  }, [recon, isFullscreen, viewPreset, showFemur, showTibia, showPatella, showFibula, cutPreview, directionalCuts, dynamicCutPlanes, selectedPlaneId, meshDimensions]);

  const commitDynamicPlanes = (nextPlanes, nextSelectedId, recordUndo = true) => {
    if (recordUndo) {
      const snapPrev = {
        planes: dynamicPlanesRef.current.planes.map((p) => ({ ...p, origin: [...p.origin], normal: [...p.normal] })),
        selectedId: dynamicPlanesRef.current.selectedId,
      };
      setPlaneUndoStack((s) => [...s.slice(-24), snapPrev]);
      setPlaneRedoStack([]);
    }
    dynamicPlanesRef.current = { planes: nextPlanes, selectedId: nextSelectedId };
    setDynamicCutPlanes(nextPlanes);
    setSelectedPlaneId(nextSelectedId);
    workspaceContext.updateContext({
      dynamicCutPlanes: nextPlanes,
      selectedCutPlaneId: nextSelectedId,
    });
  };

  const resolvePlaneByRef = (ref) => {
    const list = dynamicPlanesRef.current.planes;
    if (!list.length) return null;
    if (typeof ref === "number" || /^\d+$/.test(String(ref || ""))) {
      const idx = Math.max(0, Number(ref) - 1);
      return list[idx] || null;
    }
    if (ref === "first" || ref === "1") return list[0] || null;
    if (ref === "second" || ref === "2") return list[1] || null;
    if (ref === "third" || ref === "3") return list[2] || null;
    if (ref === "last") return list[list.length - 1] || null;
    if (ref) return list.find((p) => p.id === ref) || null;
    return list.find((p) => p.id === dynamicPlanesRef.current.selectedId) || list[0];
  };

  const createDynamicPlane = (opts = {}) => {
    const cur = dynamicPlanesRef.current.planes;
    const plane = buildDynamicCutPlane({
      index: cur.length,
      envelope: meshEnvelope,
      kneeSide: recon?.knee_side || "",
      ...opts,
    });
    if (plane.error || plane.clarification) return plane;
    const next = [...cur, plane];
    setCutPlanningOpen(true);
    commitDynamicPlanes(next, plane.id, true);
    const inter = computePlaneMeshIntersection(plane, { femur: femurMesh, tibia: tibiaMesh, fibula: fibulaMesh, patella: patellaMesh });
    return { plane, intersection: inter };
  };

  const updateDynamicPlane = (planeRef, patch = {}) => {
    const target = resolvePlaneByRef(planeRef);
    if (!target) return { error: "No active cutting plane found to update. Create a plane first." };
    const updated = updatePlaneTransform(target, patch, meshEnvelope, recon?.knee_side || "");
    if (updated.error || updated.clarification) return updated;
    const next = dynamicPlanesRef.current.planes.map((p) => (p.id === target.id ? updated : p));
    setCutPlanningOpen(true);
    commitDynamicPlanes(next, updated.id, true);
    const inter = computePlaneMeshIntersection(updated, { femur: femurMesh, tibia: tibiaMesh, fibula: fibulaMesh, patella: patellaMesh });
    return { plane: updated, intersection: inter };
  };

  const duplicateDynamicPlane = (planeRef, separationMm = 15) => {
    const src = resolvePlaneByRef(planeRef);
    if (!src) return { error: "No active cutting plane to duplicate." };
    const cur = dynamicPlanesRef.current.planes;
    const d = Number(separationMm);
    const nextOrigin = [
      Number((src.origin[0] + src.normal[0] * d).toFixed(2)),
      Number((src.origin[1] + src.normal[1] * d).toFixed(2)),
      Number((src.origin[2] + src.normal[2] * d).toFixed(2)),
    ];
    const dup = buildDynamicCutPlane({
      index: cur.length,
      name: `${src.name} (+${d} mm)`,
      direction: src.direction,
      origin: nextOrigin,
      offsetMm: Number(src.offsetMm || 0) + d,
      yawDeg: src.yawDeg,
      pitchDeg: src.pitchDeg,
      rollDeg: src.rollDeg,
      widthMm: src.widthMm,
      heightMm: src.heightMm,
      targetMesh: src.targetMesh,
      visible: true,
      clipEnabled: src.clipEnabled,
      envelope: meshEnvelope,
      kneeSide: recon?.knee_side || "",
    });
    if (dup.error) return dup;
    const next = [...cur, dup];
    setCutPlanningOpen(true);
    commitDynamicPlanes(next, dup.id, true);
    const inter = computePlaneMeshIntersection(dup, { femur: femurMesh, tibia: tibiaMesh, fibula: fibulaMesh, patella: patellaMesh });
    return { plane: dup, intersection: inter };
  };

  const removeDynamicPlane = (planeRef) => {
    const target = resolvePlaneByRef(planeRef);
    if (!target) return { error: "Specified cutting plane does not exist." };
    const next = dynamicPlanesRef.current.planes.filter((p) => p.id !== target.id);
    const nextSel = next[0]?.id || null;
    commitDynamicPlanes(next, nextSel, true);
    return { removedId: target.id, remainingCount: next.length };
  };

  const resetDynamicPlanes = () => {
    commitDynamicPlanes([], null, true);
    setShowDetailedDimensions(false);
    setShowPlanning(false);
    mutateCutPreview({ op: "reset" });
    setDirectionalCuts({ ...DEFAULT_DIR_CUTS });
    return { reset: true, planeCount: 0 };
  };

  const undoDynamicPlanes = () => {
    if (!planeUndoStack.length) return false;
    const prev = planeUndoStack[planeUndoStack.length - 1];
    setPlaneUndoStack((s) => s.slice(0, -1));
    setPlaneRedoStack((s) => [
      ...s,
      { planes: dynamicPlanesRef.current.planes, selectedId: dynamicPlanesRef.current.selectedId },
    ]);
    commitDynamicPlanes(prev.planes, prev.selectedId, false);
    return true;
  };

  const redoDynamicPlanes = () => {
    if (!planeRedoStack.length) return false;
    const nxt = planeRedoStack[planeRedoStack.length - 1];
    setPlaneRedoStack((s) => s.slice(0, -1));
    setPlaneUndoStack((s) => [
      ...s,
      { planes: dynamicPlanesRef.current.planes, selectedId: dynamicPlanesRef.current.selectedId },
    ]);
    commitDynamicPlanes(nxt.planes, nxt.selectedId, false);
    return true;
  };

  const applyCutPlanningOp = (op) => {
    if (op === "open") {
      setCutPlanningOpen(true);
      setShowPlanning(true);
      setCutPreview((p) => ({ ...p, active: true, femoralVisible: true, tibialVisible: true }));
    } else if (op === "close") {
      setCutPlanningOpen(false);
    } else if (op === "show_both") {
      setShowPlanning(true);
      setCutPlanningOpen(true);
      setCutPreview((p) => ({ ...p, active: true, femoralVisible: true, tibialVisible: true }));
    } else if (op === "hide_both" || op === "clear") {
      setShowPlanning(false);
      setCutPreview((p) => ({ ...p, active: false, femoralVisible: false, tibialVisible: false }));
      commitDynamicPlanes([], null, true);
      setDirectionalCuts({ ...DEFAULT_DIR_CUTS });
    } else if (op === "show_femoral") {
      setShowPlanning(true);
      setCutPlanningOpen(true);
      setCutPreview((p) => ({ ...p, active: true, femoralVisible: true }));
    } else if (op === "hide_femoral") {
      setCutPreview((p) => ({ ...p, femoralVisible: false }));
    } else if (op === "show_tibial") {
      setShowPlanning(true);
      setCutPlanningOpen(true);
      setCutPreview((p) => ({ ...p, active: true, tibialVisible: true }));
    } else if (op === "hide_tibial") {
      setCutPreview((p) => ({ ...p, tibialVisible: false }));
    } else if (op === "select_femoral") {
      setCutPreview((p) => ({ ...p, active: true, femoralVisible: true, selectedPlane: "femoral" }));
    } else if (op === "select_tibial") {
      setCutPreview((p) => ({ ...p, active: true, tibialVisible: true, selectedPlane: "tibial" }));
    } else if (op === "compare") {
      setCutPreview((p) => ({ ...p, compareMode: !p.compareMode }));
    }
  };

  const mutateCutPreview = (p) => {
    if (p.op === "undo") {
      if (!cutUndoStack.length) return;
      const prev = cutUndoStack[cutUndoStack.length - 1];
      setCutUndoStack((s) => s.slice(0, -1));
      setCutRedoStack((s) => [...s, cutPreview]);
      setCutPreview(prev);
      return;
    }
    if (p.op === "redo") {
      if (!cutRedoStack.length) return;
      const nxt = cutRedoStack[cutRedoStack.length - 1];
      setCutRedoStack((s) => s.slice(0, -1));
      setCutUndoStack((s) => [...s, cutPreview]);
      setCutPreview(nxt);
      return;
    }
    if (p.op === "reset") {
      setCutUndoStack((s) => [...s, cutPreview]);
      setCutPreview({
        active: false,
        femoralVisible: false,
        tibialVisible: false,
        selectedPlane: null,
        femoralCutMm: 9.0,
        femoralValgusDeg: 5.0,
        tibialCutMm: 8.0,
        tibialSlopeDeg: 3.0,
        opacity: 0.35,
        compareMode: false,
      });
      return;
    }
    if (p.op === "restore" && savedCutSnapshot) {
      setCutPreview(savedCutSnapshot);
      return;
    }
    if (p.op === "set_param") {
      setCutUndoStack((s) => [...s, cutPreview]);
      setCutRedoStack([]);
      setCutPlanningOpen(true);
      setShowPlanning(true);
      setCutPreview((prev) => ({
        ...prev,
        active: true,
        femoralVisible: prev.femoralVisible || prev.tibialVisible ? prev.femoralVisible : true,
        tibialVisible: prev.femoralVisible || prev.tibialVisible ? prev.tibialVisible : true,
        [p.field]: Number(p.value),
      }));
    }
  };

  useEffect(() => {
    return workspaceContext.registerHandlers("XRay3D", {
      loadData,
      setViewPreset,
      setIsFullscreen,
      setBoneVisibility: (bone, vis) => {
        if (bone === "femur") setShowFemur(vis);
        else if (bone === "tibia") setShowTibia(vis);
        else if (bone === "patella") setShowPatella(vis);
        else if (bone === "fibula") setShowFibula(vis);
      },
      setShowWireframe,
      setShowAxes,
      setShowXrayPlanes,
      setBgTheme,
      setShadingQuality,
      setBoneOpacity,
      setXrayOpacity,
      setShowLandmarks,
      setShowLandmarkLabels,
      setShowUncertaintyRings,
      setShowSectionPlane,
      setSectionAxis,
      setSectionOffsetMm,
      setHasSavedCamera,
      setFocusedXrayView,
      adjustRadiographZoom: (view, delta) => setZoomForView(view === "both" ? "AP" : view, (view === "LATERAL" ? latZoom : apZoom) + delta),
      panRadiograph: (view, dx, dy) => {
        if (view === "LATERAL") setLatPan((p) => ({ x: p.x + dx, y: p.y + dy }));
        else setApPan((p) => ({ x: p.x + dx, y: p.y + dy }));
      },
      resetRadiographView: () => {
        setApZoom(1.0);
        setLatZoom(1.0);
        setApPan({ x: 0, y: 0 });
        setLatPan({ x: 0, y: 0 });
        setXrayHighContrast(false);
        setXrayInvert(false);
        setCompareOriginal(false);
      },
      setXrayHighContrast,
      setXrayInvert,
      setCompareOriginal,
      setShow2dLandmarks,
      setShow2dSegBoxes,
      setShowDicomMeta,
      getQualityWarnings: () => recon?.quality_warnings || [],
      getLandmarks: () => recon?.landmarks || [],
      selectLandmark: handleSelectLandmark,
      undoLandmark: handleUndo,
      redoLandmark: handleRedo,
      getMeasurements: () => recon?.measurements || [],
      setActiveMeasurementCode,
      getMeasurementDefinitions: () => recon?.clinical_config?.measurement_definitions || MEASUREMENT_DEFINITIONS,
      getReprojectionError: () => recon?.reprojection_error_mm ?? null,
      applyCutPlanningOp,
      mutateCutPreview,
      setCutPreviewDirect: setCutPreview,
      applyDirectionalCut: ({ cuts = [], reset = false, coronal_deg, sagittal_deg, axial_deg, oblique } = {}) => {
        if (reset) return resetDynamicPlanes();
        if (oblique || coronal_deg !== undefined || sagittal_deg !== undefined || axial_deg !== undefined) {
          return createDynamicPlane({
            direction: cuts?.[0]?.side || "oblique",
            offsetMm: cuts?.[0]?.amount_mm ?? oblique?.offset_mm ?? 0,
            yawDeg: oblique?.yaw_deg,
            pitchDeg: oblique?.pitch_deg ?? coronal_deg,
            rollDeg: sagittal_deg ?? axial_deg,
          });
        }
        let lastRes = null;
        (cuts || []).forEach((c) => {
          lastRes = createDynamicPlane({ direction: c.side, offsetMm: c.amount_mm ?? 15, tiltDeg: c.coronal_deg || c.angle_deg || 0 });
        });
        return lastRes;
      },
      setDirectionalCutsDirect: setDirectionalCuts,
      createDynamicPlane,
      updateDynamicPlane,
      duplicateDynamicPlane,
      removeDynamicPlane,
      resetDynamicPlanes,
      undoDynamicPlanes,
      redoDynamicPlanes,
      getDynamicPlanes: () => dynamicPlanesRef.current.planes,
      getSelectedPlaneId: () => dynamicPlanesRef.current.selectedId,
      selectDynamicPlane: (planeRef) => {
        const t = resolvePlaneByRef(planeRef);
        if (!t) return null;
        commitDynamicPlanes(dynamicPlanesRef.current.planes, t.id, false);
        return t;
      },
      getPlaneDimensionReport: (planeRef) => {
        const target = resolvePlaneByRef(planeRef);
        if (!target) return null;
        const inter = computePlaneMeshIntersection(target, { femur: femurMesh, tibia: tibiaMesh, fibula: fibulaMesh, patella: patellaMesh });
        return buildPlaneDimensionReport(target, inter, recon?.landmarks || []);
      },
      previewPlaneIntersection: (planeRef) => {
        const target = resolvePlaneByRef(planeRef);
        if (!target) return { intersecting: false, segmentCount: 0, reason: "No active cutting plane." };
        return computePlaneMeshIntersection(target, { femur: femurMesh, tibia: tibiaMesh, fibula: fibulaMesh, patella: patellaMesh });
      },
      getDetailedDimensions: () => ({ ...meshDimensions, planes: dynamicPlanesRef.current.planes, measurements: recon?.measurements || [] }),
      setShowDetailedDimensions,
      toggleReviewFirst: () => handleToggleReviewFirst(!reviewFirstEnabled),
      revealAi: handleRevealAi,
      exportMetadata: handleExportMetadata,
      exportQualityReport: handleExportQualityReport,
      setFocusMode,
      setDockTab,
      selectLandmarkByCode: (code) => {
        const lm = recon?.landmarks?.find((l) => l.code === String(code).toUpperCase());
        if (!lm) return null;
        handleSelectLandmark(lm);
        setDockTab("landmarks");
        return lm;
      },
      nudgeLandmark: async (code, axis, deltaMm) => {
        const targetCode = code ? String(code).toUpperCase() : selectedLandmark?.code;
        const lm = recon?.landmarks?.find((l) => l.code === targetCode);
        if (!lm) return null;
        const ax = String(axis || "z").toLowerCase();
        const next = { x: Number(lm.x), y: Number(lm.y), z: Number(lm.z), [ax]: +(Number(lm[ax]) + Number(deltaMm)).toFixed(1) };
        await handleQuickSaveCoords(lm, next, `Voice ${ax.toUpperCase()} ${deltaMm} mm`);
        return next;
      },
      setRadiographZoomNumeric: (view, zoomVal) => setZoomForView(view === "lat" ? "LATERAL" : "AP", zoomVal),
      moveCalibrationCrosshair: (dx, dy) => {
        setCalibrationMode(true);
        setCalibrationCrosshair((p) => ({
          x: Math.max(0, Math.min(512, p.x + Number(dx || 0))),
          y: Math.max(0, Math.min(512, p.y + Number(dy || 0))),
        }));
        return true;
      },
      markCalibrationPoint: () => {
        setCalibrationMode(true);
        setCalibrationView((v) => v || "AP");
        setCalibrationPoints((pts) => (pts.length >= 2 ? [{ ...calibrationCrosshair }] : [...pts, { ...calibrationCrosshair }]));
        return true;
      },
      completeCalibration: (knownMm) => {
        if (calibrationPoints.length < 2) return false;
        const dx = calibrationPoints[1].x - calibrationPoints[0].x;
        const dy = calibrationPoints[1].y - calibrationPoints[0].y;
        const pxDist = Math.hypot(dx, dy);
        handleApplyManualCalibration(Number(knownMm || knownMmInput || 25), pxDist);
        return true;
      },
      setReviewNote: (text) => setAmendmentReason(String(text || "")),
      markStepDone: (step) => setWorkflowSteps((prev) => ({ ...prev, [step]: true })),
      triggerFlag: (reason) => {
        if (reason) setAmendmentReason(reason);
        handleReviewDecision("Flagged");
      },
      triggerMarkReviewed: () => handleReviewDecision("Reviewed"),
      resetVisuals: () => {
        setShowFemur(true);
        setShowTibia(true);
        setShowPatella(true);
        setShowFibula(true);
        setShowWireframe(false);
        setShadingQuality("standard");
        setBoneOpacity(0.92);
        setXrayOpacity(0.38);
        setBgTheme("dark");
      },
      clearOverlays: () => {
        setShowPlanning(false);
        setCutPreview((p) => ({ ...p, active: false, femoralVisible: false, tibialVisible: false }));
        setShowSectionPlane(false);
        setShowAxes(false);
        setShowLandmarkLabels(false);
        setShowUncertaintyRings(false);
        setActiveMeasurementCode(null);
      },
    });
  }, [recon, reviewFirstEnabled, apZoom, latZoom, cutUndoStack, cutRedoStack, cutPreview, savedCutSnapshot]);

  const setZoomForView = (viewType, val) => {
    const clamped = Math.min(2.5, Math.max(1.0, Number(val)));
    if (syncZoom) {
      setApZoom(clamped);
      setLatZoom(clamped);
    } else if (viewType === "AP") {
      setApZoom(clamped);
    } else {
      setLatZoom(clamped);
    }
  };

  const activeTransforms = [
    !compareOriginal && xrayHighContrast ? "Contrast+" : null,
    !compareOriginal && xrayInvert ? "Invert" : null,
    !compareOriginal && (wlContrast !== 1 || wlBrightness !== 1) ? `W/L ${wlContrast.toFixed(1)}×/${wlBrightness.toFixed(1)}×` : null,
    apZoom > 1 ? `AP ${apZoom.toFixed(1)}×` : null,
    latZoom > 1 ? `Lat ${latZoom.toFixed(1)}×` : null,
  ].filter(Boolean);

  if (loading) {
    return <div className="card">Loading radiographs, estimated 3D surface model, and suggestions...</div>;
  }

  if (error && !recon) {
    return (
      <div className="card">
        <p style={{ margin: 0, color: "#991b1b" }}>{error}</p>
        <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={onOpenUpload}>
          <Upload size={15} /> Upload Knee X-Rays
        </button>
      </div>
    );
  }

  const showLeftPanel = isSmallScreen ? mobileTab === "radiographs" : !leftCollapsed;
  const showCenterPanel = isSmallScreen ? mobileTab === "3d" : true;
  const showRightPanel = isSmallScreen ? mobileTab === "review" : !rightCollapsed;

  const gridStyle = isSmallScreen
    ? undefined
    : {
        "--left-col": leftCollapsed ? "44px" : `${leftWidth}px`,
        "--right-col": rightCollapsed ? "44px" : `${rightWidth}px`,
      };

  const overlayToolbarNode = (
    <ViewerToolbar
      showFemur={showFemur}
      setShowFemur={setShowFemur}
      showTibia={showTibia}
      setShowTibia={setShowTibia}
      showPatella={showPatella}
      setShowPatella={setShowPatella}
      showFibula={showFibula}
      setShowFibula={setShowFibula}
      showWireframe={showWireframe}
      setShowWireframe={setShowWireframe}
      showAxes={showAxes}
      setShowAxes={setShowAxes}
      showXrayPlanes={showXrayPlanes}
      setShowXrayPlanes={setShowXrayPlanes}
      showSectionPlane={showSectionPlane}
      setShowSectionPlane={setShowSectionPlane}
      boneOpacity={boneOpacity}
      setBoneOpacity={setBoneOpacity}
      xrayOpacity={xrayOpacity}
      setXrayOpacity={setXrayOpacity}
      shadingQuality={shadingQuality}
      setShadingQuality={setShadingQuality}
      bgTheme={bgTheme}
      setBgTheme={setBgTheme}
      showLandmarks={showLandmarks}
      setShowLandmarks={setShowLandmarks}
      showLandmarkLabels={showLandmarkLabels}
      setShowLandmarkLabels={setShowLandmarkLabels}
      showUncertaintyRings={showUncertaintyRings}
      setShowUncertaintyRings={setShowUncertaintyRings}
      showPlanningOverlay={showPlanning}
      setShowPlanningOverlay={setShowPlanning}
      planningConfirmed={planningConfirmed}
      onShowHideAll={(vis) => {
        const nextAll = typeof vis === "boolean" ? vis : !(showFemur && showTibia && showPatella && showFibula);
        setShowFemur(nextAll);
        setShowTibia(nextAll);
        setShowPatella(nextAll);
        setShowFibula(nextAll);
      }}
      onResetVisuals={() => {
        setShowFemur(true);
        setShowTibia(true);
        setShowPatella(true);
        setShowFibula(true);
        setShowWireframe(false);
        setShadingQuality("standard");
        setBoneOpacity(0.92);
        setXrayOpacity(0.38);
        setBgTheme("dark");
      }}
      onClearOverlays={() => {
        setShowPlanning(false);
        setShowSectionPlane(false);
        setShowAxes(false);
        setShowLandmarkLabels(false);
        setShowUncertaintyRings(false);
        setActiveMeasurementCode(null);
        setSelectedLandmark(null);
        setHoveredLandmarkCode(null);
        resetDynamicPlanes();
      }}
      onSaveCamera={() => {
        if (viewerRef.current?.saveCamera?.()) {
          setHasSavedCamera(true);
          setBannerMsg("Saved 3D camera viewpoint for quick restore.");
        }
      }}
      onRestoreCamera={() => viewerRef.current?.restoreCamera?.()}
      hasSavedCamera={hasSavedCamera}
      onExportMetadata={handleExportMetadata}
      onExportQualityReport={handleExportQualityReport}
      viewPreset={viewPreset}
      setViewPreset={setViewPreset}
      onResetView={() => viewerRef.current?.resetView?.()}
      onExportPng={() => viewerRef.current?.exportScreenshot?.()}
      stlUrl={femurAsset?.stl_url ? withMediaToken(femurAsset.stl_url) : null}
      objUrl={femurAsset?.obj_url ? withMediaToken(femurAsset.obj_url) : null}
      focusMode={focusMode}
      onToggleFocusMode={() => setFocusMode((f) => !f)}
      isFullscreen={isFullscreen}
      onEnterFullscreen={() => setIsFullscreen(true)}
      onExitFullscreen={() => setIsFullscreen(false)}
    />
  );

  const renderThreeViewport = (
    <KneeThreeViewer
      ref={viewerRef}
      femurMesh={femurMesh}
      tibiaMesh={tibiaMesh}
      fibulaMesh={fibulaMesh}
      patellaMesh={patellaMesh}
      landmarks={recon?.landmarks || []}
      showFemur={showFemur}
      showTibia={showTibia}
      showPatella={showPatella}
      showFibula={showFibula}
      showWireframe={showWireframe}
      showAxes={showAxes}
      showLandmarks={showLandmarks}
      showLandmarkLabels={showLandmarkLabels}
      showUncertaintyRings={showUncertaintyRings}
      showPlanningOverlay={showPlanning}
      showXrayPlanes={showXrayPlanes}
      showSectionPlane={showSectionPlane}
      sectionAxis={sectionAxis}
      sectionOffsetMm={sectionOffsetMm}
      onChangeSectionAxis={setSectionAxis}
      onChangeSectionOffset={setSectionOffsetMm}
      onResetSectionPlane={() => {
        setSectionAxis("z");
        setSectionOffsetMm(0);
      }}
      shadingQuality={shadingQuality}
      boneOpacity={boneOpacity}
      xrayOpacity={xrayOpacity}
      bgTheme={bgTheme}
      apXrayUrl={withMediaToken(apFile?.url)}
      latXrayUrl={withMediaToken(latFile?.url)}
      viewPreset={viewPreset}
      selectedLandmarkCode={selectedLandmark?.code}
      hoveredLandmarkCode={hoveredLandmarkCode}
      activeMeasurementCode={activeMeasurementCode}
      planningParams={recon?.clinical_config?.planning_parameters || PLANNING_PARAMETERS}
      cutPreview={cutPreview}
      dynamicCutPlanes={dynamicCutPlanes}
      selectedCutPlaneId={selectedPlaneId}
      kneeSide={recon?.knee_side || "Left Knee"}
      subjectCode={recon?.subject_code || "Subject"}
      modelVersion={`${recon?.model_id}@${recon?.model_version}`}
      uncertaintyTier={uncertaintyLevel}
      calibrationSource={recon?.calibration_source || "Manual"}
      calibrationScale={recon?.calibration_mm_per_px || 0.22}
      reviewFirstActive={reviewFirstEnabled}
      aiRevealed={aiRevealed}
      height={isFullscreen ? "66vh" : "max(460px, 60vh)"}
      isFullscreen={isFullscreen}
      onPerfUpdate={setPerfInfo}
    />
  );

  const allPrereqDone = workflowSteps.images && workflowSteps.landmarks && workflowSteps.measurements;
  const calPxDist =
    calibrationPoints.length === 2
      ? Math.hypot(calibrationPoints[1].x - calibrationPoints[0].x, calibrationPoints[1].y - calibrationPoints[0].y)
      : 0;
  const normalizedFocusTab =
    focusedXrayView === "AP" ? "ap" : focusedXrayView === "LATERAL" ? "lat" : "both";

  const viewerContent = (
    <div className="xray-page-shell">
      {/* 6-Stage Clinical Workstation Pipeline */}
      <nav className="workflow-stepper" aria-label="Case Review Workflow Steps">
        {[
          { key: "images", num: 1, stageTag: "Patient & Imaging", label: "Review images", action: () => { setWorkflowSteps((s) => ({ ...s, images: true })); if (isSmallScreen) setMobileTab("radiographs"); } },
          { key: "landmarks", num: 2, stageTag: "Anatomy & 3D", label: "Review landmarks", action: () => { setWorkflowSteps((s) => ({ ...s, landmarks: true })); setDockTab("landmarks"); } },
          { key: "measurements", num: 3, stageTag: "Measurements", label: "Check measurements", action: () => { setWorkflowSteps((s) => ({ ...s, measurements: true })); setDockTab("measurements"); } },
        ].map((st) => {
          const done = workflowSteps[st.key];
          return (
            <button
              key={st.key}
              type="button"
              className={`workflow-step-btn ${done ? "done" : ""}`}
              onClick={st.action}
              aria-pressed={done}
              data-action-id={`step-${st.key}`}
              title={`Stage ${st.num}: ${st.stageTag}`}
            >
              <span className="workflow-step-num">{done ? <Check size={11} /> : st.num}</span>
              <span>{st.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          className={`workflow-step-btn ${cutPlanningOpen ? "done" : ""}`}
          onClick={() => { setDockTab("details"); setCutPlanningOpen(true); }}
          title="Stage 4: Implant & Cut Planning"
        >
          <span className="workflow-step-num">4</span>
          <span>Implant &amp; Cut Plan</span>
        </button>
        <button
          type="button"
          className="workflow-step-btn"
          onClick={() => {
            setRightCollapsed(false);
            setFocusMode(false);
            if (isSmallScreen) setMobileTab("review");
          }}
          title="Stage 5: Plan Review & Evidence"
        >
          <span className="workflow-step-num">5</span>
          <span>Plan Review</span>
        </button>
        <span className={`workflow-step-btn ${recon?.reviewer_status === "Reviewed" ? "done" : ""}`} style={{ cursor: "default" }} title="Stage 6: Approval & Reporting">
          <span className="workflow-step-num">6</span>
          <span>Mark reviewed</span>
        </span>

        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 11.5, color: "#475569" }}>
          {recon?.studies_for_subject?.length > 1 && (
            <select
              aria-label="DICOM study and series selector"
              value={recon?.id}
              onChange={(e) => loadData(Number(e.target.value))}
              style={{ fontSize: 11, padding: "2px 6px", borderRadius: 6, border: "1px solid #cbd5e1" }}
            >
              {recon.studies_for_subject.map((st) => (
                <option key={st.study_id} value={st.reconstruction_id || ""}>
                  {st.study_uid}
                </option>
              ))}
            </select>
          )}
          {!isSmallScreen && (
            <>
              <button type="button" className="pill-toggle" onClick={() => setLeftCollapsed((v) => !v)} style={{ fontSize: 11 }}>
                {leftCollapsed ? "Show Radiographs" : "Hide Radiographs"}
              </button>
              <button type="button" className="pill-toggle" onClick={() => setRightCollapsed((v) => !v)} style={{ fontSize: 11 }}>
                {rightCollapsed ? "Show Review Panel" : "Hide Review Panel"}
              </button>
            </>
          )}
        </div>
      </nav>

      {isSmallScreen && (
        <div className="tabs-bar" role="tablist" aria-label="Workspace Sections">
          <button type="button" role="tab" aria-selected={mobileTab === "radiographs"} className={`tab-btn ${mobileTab === "radiographs" ? "active" : ""}`} onClick={() => setMobileTab("radiographs")}>
            1. Radiographs
          </button>
          <button type="button" role="tab" aria-selected={mobileTab === "3d"} className={`tab-btn ${mobileTab === "3d" ? "active" : ""}`} onClick={() => setMobileTab("3d")}>
            2. 3D &amp; Dock
          </button>
          <button type="button" role="tab" aria-selected={mobileTab === "review"} className={`tab-btn ${mobileTab === "review" ? "active" : ""}`} onClick={() => setMobileTab("review")}>
            3. Clinician Review
          </button>
        </div>
      )}

      {/* Three-Area Responsive Workspace: Radiographs (30%) | 3D Canvas (45%) | Review Panel (25%) */}
      <div
        className={`xray-three-col ${focusMode ? "focus-mode" : ""}`}
        style={{
          "--xray-left-col": leftCollapsed && !isSmallScreen ? "0px" : "30%",
          "--xray-right-col": (rightCollapsed || focusMode) && !isSmallScreen ? "0px" : "25%",
        }}
      >
        {/* AREA 1: RADIOGRAPHS */}
        {showLeftPanel && (
          <div style={{ minWidth: 0 }} onClick={() => setWorkflowSteps((s) => ({ ...s, images: true }))}>
            {safetyReport && (
              <div
                style={{
                  marginBottom: 8,
                  padding: "7px 10px",
                  borderRadius: 9,
                  fontSize: 11.5,
                  border: `1px solid ${
                    safetyReport.safety_verification?.status === "blocked" || safetyReport.hardware_screening?.hardware_suspected
                      ? "#fca5a5"
                      : "#bae6fd"
                  }`,
                  background:
                    safetyReport.safety_verification?.status === "blocked" || safetyReport.hardware_screening?.hardware_suspected
                      ? "#fef2f2"
                      : "#f0f9ff",
                  color:
                    safetyReport.safety_verification?.status === "blocked" || safetyReport.hardware_screening?.hardware_suspected
                      ? "#991b1b"
                      : "#0369a1",
                }}
              >
                <div>
                  <strong>Laterality Gate (OI-SAFETY-001):</strong> {recon?.knee_side || "—"} · Status:{" "}
                  <strong>{safetyReport.safety_verification?.status || "warning"}</strong>
                </div>
                <div style={{ marginTop: 2 }}>
                  <strong>Hardware Screen (OI-HARDWARE-001):</strong>{" "}
                  {safetyReport.hardware_screening?.hardware_suspected
                    ? "Suspected metal/prosthesis — reconstruction reliability limited"
                    : "No hardware suspected"}
                </div>
              </div>
            )}
            <RadiographPanel
              recon={recon}
              apFile={apFile}
              latFile={latFile}
              radiographFocus={normalizedFocusTab}
              setRadiographFocus={(t) => setFocusedXrayView(t === "ap" ? "AP" : t === "lat" ? "LATERAL" : "both")}
              contrast={xrayHighContrast}
              setContrast={setXrayHighContrast}
              invert={xrayInvert}
              setInvert={setXrayInvert}
              compareOrig={compareOriginal}
              setCompareOrig={setCompareOriginal}
              show2dLandmarks={show2dLandmarks}
              setShow2dLandmarks={setShow2dLandmarks}
              showSegBoxes={show2dSegBoxes}
              setShowSegBoxes={setShow2dSegBoxes}
              syncZoom={syncZoom}
              setSyncZoom={setSyncZoom}
              apZoom={apZoom}
              setApZoom={setApZoom}
              latZoom={latZoom}
              setLatZoom={setLatZoom}
              wlWindow={Math.round(wlContrast * 800)}
              setWlWindow={(v) => setWlContrast(Math.max(0.5, Number(v) / 800))}
              wlLevel={Math.round((wlBrightness - 1) * 500)}
              setWlLevel={(v) => setWlBrightness(1 + Number(v) / 500)}
              calibrationMode={calibrationMode}
              setCalibrationMode={setCalibrationMode}
              calibrationPoints={calibrationPoints}
              calibrationView={calibrationView}
              calibrationCrosshair={calibrationCrosshair}
              onClearCalibration={() => {
                setCalibrationPoints([]);
                setCalibrationView(null);
              }}
              onRadiographClick={handleRadiographClick}
              hoveredLandmarkCode={hoveredLandmarkCode}
              selectedLandmarkCode={selectedLandmark?.code}
              activeMeasurementCode={activeMeasurementCode}
              activeMeasurementFormatted={activeMeasLabel}
              hideAiOverlays={reviewFirstEnabled && !aiRevealed}
              onOpenUpload={onOpenUpload}
            />
            {calibrationMode && (
              <div className="card" style={{ marginTop: 8, padding: 8, display: "flex", flexDirection: "column", gap: 6, background: "#f0f9ff", borderColor: "#bae6fd" }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#0369a1" }}>
                  Manual 2-Point Calibration ({calibrationPoints.length}/2 pts marked{calPxDist ? ` · ${calPxDist.toFixed(1)} px` : ""})
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input
                    type="number"
                    min="1"
                    step="0.5"
                    aria-label="Known length in millimeters"
                    className="form-control"
                    style={{ padding: "4px 6px", fontSize: 11.5 }}
                    value={knownMmInput}
                    onChange={(e) => setKnownMmInput(e.target.value)}
                  />
                  <span style={{ fontSize: 11 }}>mm</span>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={calibrationPoints.length < 2 || saving}
                    onClick={() => handleApplyManualCalibration(Number(knownMmInput), calPxDist)}
                  >
                    Apply Scale
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* AREA 2: SINGLE RELIABILITY SUMMARY + 3D CANVAS (min 60vh) */}
        {showCenterPanel && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
            <ReliabilitySummaryCard recon={recon} />

            <section className="card xray-canvas-card" aria-label="3D Estimated Surface Model">
              {overlayToolbarNode}
              {dockTab !== "details" && (cutPreview.active || cutPlanningOpen || dynamicCutPlanes.length > 0 || showDetailedDimensions) && (
                <DynamicCutPlanePanel
                  cutPlanes={dynamicCutPlanes}
                  selectedPlaneId={selectedPlaneId}
                  onSelectPlane={(id) => commitDynamicPlanes(dynamicCutPlanes, id, false)}
                  onAddPlane={() => createDynamicPlane({ direction: "horizontal", offsetMm: 0 })}
                  onDuplicatePlane={(id, off) => duplicateDynamicPlane(id, off)}
                  onRemovePlane={(id) => removeDynamicPlane(id)}
                  onUpdatePlane={(id, patch) => updateDynamicPlane(id, patch)}
                  onUndo={undoDynamicPlanes}
                  onRedo={redoDynamicPlanes}
                  undoCount={planeUndoStack.length}
                  redoCount={planeRedoStack.length}
                  onResetAll={resetDynamicPlanes}
                  intersectionsByPlane={intersectionsByPlane}
                  landmarks={recon?.landmarks || []}
                  showDimensions={showDetailedDimensions}
                  onToggleDimensions={setShowDetailedDimensions}
                  meshDimensions={meshDimensions}
                />
              )}
              {renderThreeViewport}
            </section>
          </div>
        )}

        {/* AREA 3: STICKY CONTENT-FIT CLINICIAN REVIEW PANEL */}
        {showRightPanel && !focusMode && (
          <div className="xray-review-col" style={{ minWidth: 0 }}>
            <SuggestionsPanel
              recon={recon}
              suggestionsData={suggestionsData}
              loadingSuggestions={loadingSug}
              errorSuggestions={errorSug}
              reviewFirstEnabled={reviewFirstEnabled}
              onToggleReviewFirst={handleToggleReviewFirst}
              aiRevealed={aiRevealed}
              onRevealAi={handleRevealAi}
              onHoverSuggestion={(s) => setHoveredLandmarkCode(s?.proposed_change?.landmark_code || null)}
              onDecided={loadData}
              userRole={userRole}
              perfInfo={perfInfo}
            />
          </div>
        )}
      </div>

      {/* BOTTOM DOCK: MEASUREMENTS | LANDMARKS | DETAILS */}
      <section className="xray-bottom-dock" aria-label="Measurements, Landmarks and Details Dock">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
          <div className="tabs-bar" role="tablist" aria-label="Bottom Dock Tabs">
            <button
              type="button"
              role="tab"
              aria-selected={dockTab === "measurements"}
              className={`tab-btn ${dockTab === "measurements" ? "active" : ""}`}
              onClick={() => {
                setDockTab("measurements");
                setWorkflowSteps((s) => ({ ...s, measurements: true }));
              }}
              data-action-id="dock-measurements"
            >
              Measurements ({recon?.measurements?.length || 0})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={dockTab === "landmarks"}
              className={`tab-btn ${dockTab === "landmarks" ? "active" : ""}`}
              onClick={() => {
                setDockTab("landmarks");
                setWorkflowSteps((s) => ({ ...s, landmarks: true }));
              }}
              data-action-id="dock-landmarks"
            >
              Landmarks ({recon?.landmarks?.length || 0})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={dockTab === "details"}
              className={`tab-btn ${dockTab === "details" ? "active" : ""}`}
              onClick={() => setDockTab("details")}
              data-action-id="dock-details"
            >
              Details &amp; Cut Planning
            </button>
          </div>
        </div>

        {dockTab === "measurements" && (
          <MeasurementTools
            recon={recon}
            activeMeasurementCode={activeMeasurementCode}
            onSelectMeasurement={(code) => {
              setActiveMeasurementCode(code);
              setWorkflowSteps((s) => ({ ...s, measurements: true }));
            }}
            poorlyAligned={poorlyAligned}
          />
        )}

        {dockTab === "landmarks" && (
          <LandmarkTable
            recon={recon}
            hoveredLandmarkCode={hoveredLandmarkCode}
            selectedLandmarkCode={selectedLandmark?.code}
            onHoverLandmark={setHoveredLandmarkCode}
            onSelectLandmark={handleSelectLandmark}
            editCoords={editCoords}
            setEditCoords={setEditCoords}
            amendmentReason={amendmentReason}
            setAmendmentReason={setAmendmentReason}
            onSaveLandmark={handleSaveLandmark}
            onQuickSaveCoords={handleQuickSaveCoords}
            onUndo={handleUndo}
            onRedo={handleRedo}
            undoCount={undoStack.length}
            redoCount={redoStack.length}
            saving={saving}
            editHistory={editHistory}
            reviewFirstActive={reviewFirstEnabled}
            aiRevealed={aiRevealed}
            poorlyAligned={poorlyAligned}
          />
        )}

        {dockTab === "details" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <DynamicCutPlanePanel
              cutPlanes={dynamicCutPlanes}
              selectedPlaneId={selectedPlaneId}
              onSelectPlane={(id) => commitDynamicPlanes(dynamicCutPlanes, id, false)}
              onAddPlane={() => createDynamicPlane({ direction: "horizontal", offsetMm: 0 })}
              onDuplicatePlane={(id, off) => duplicateDynamicPlane(id, off)}
              onRemovePlane={(id) => removeDynamicPlane(id)}
              onUpdatePlane={(id, patch) => updateDynamicPlane(id, patch)}
              onUndo={undoDynamicPlanes}
              onRedo={redoDynamicPlanes}
              undoCount={planeUndoStack.length}
              redoCount={planeRedoStack.length}
              onResetAll={resetDynamicPlanes}
              intersectionsByPlane={intersectionsByPlane}
              landmarks={recon?.landmarks || []}
              showDimensions={showDetailedDimensions}
              onToggleDimensions={setShowDetailedDimensions}
              meshDimensions={meshDimensions}
            />
            <div style={{ fontSize: 12, color: "#475569", display: "flex", gap: 16, flexWrap: "wrap" }}>
              <span><strong>Render Performance:</strong> {perfInfo ? `${perfInfo.fps} FPS (${perfInfo.triangles?.toLocaleString?.() || perfInfo.triangles} triangles)` : "Initializing WebGL"}</span>
              <span><strong>Model:</strong> {recon?.model_id}@{recon?.model_version} (Result v{recon?.result_version || 1})</span>
              <span><strong>Calibration History Entries:</strong> {recon?.calibration_history?.length || 0}</span>
            </div>
          </div>
        )}
      </section>

      {/* STICKY BOTTOM WORKSPACE ACTION BAR */}
      <footer className="sticky-workspace-bar" aria-label="Case Sign-Off Action Bar">
        <input
          className="form-control"
          style={{ flex: 1, minWidth: 220 }}
          aria-label="Clinician review or flag note"
          placeholder={recon?.is_locked ? "Amendment or flag reason..." : "Review note (required when flagging)..."}
          value={amendmentReason}
          onChange={(e) => setAmendmentReason(e.target.value)}
        />
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button
            type="button"
            className="btn btn-danger-outline btn-sm"
            disabled={saving || userRole !== "doctor"}
            onClick={() => handleReviewDecision("Flagged")}
            data-action-id="flag-case"
          >
            <Flag size={13} /> Flag
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!allPrereqDone || saving || userRole !== "doctor"}
            title={
              userRole !== "doctor"
                ? "Doctor role required to mark case reviewed."
                : !allPrereqDone
                ? "Complete Steps 1–3 (Review images, Review landmarks, Check measurements) before marking reviewed."
                : "Mark case reviewed and proceed to Implant Sizing"
            }
            onClick={() => handleReviewDecision("Reviewed")}
            data-action-id="mark-reviewed-proceed"
          >
            {saving ? "Saving..." : "Mark Reviewed & Check Implants"}
          </button>
        </div>
      </footer>
    </div>
  );

  return (
    <>
      {bannerMsg && (
        <div className="badge badge-green" style={{ padding: "8px 14px", borderRadius: 10, alignSelf: "flex-start" }}>
          <CheckCircle2 size={14} /> {bannerMsg}
        </div>
      )}
      {error && (
        <div className="badge badge-red" style={{ padding: "8px 14px", borderRadius: 10, alignSelf: "flex-start" }}>
          {error}
        </div>
      )}

      {isFullscreen ? (
        <div
          className="fullscreen-overlay"
          role="dialog"
          aria-label="Full Screen 3D Knee Anatomy & Planning Viewer"
          style={{
            padding: 16,
            display: "flex",
            flexDirection: "column",
            gap: 10,
            height: "100vh",
            overflowY: "auto",
            overflowX: "hidden",
            boxSizing: "border-box",
            background: "#f1f5f9",
            color: "#0f172a",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <strong style={{ fontSize: 15.5 }}>3D Knee Anatomy &amp; Planning Viewer</strong>
              <span className="badge badge-blue">{recon?.subject_code || "Subject"} · {recon?.knee_side || "Knee"}</span>
              <SyntheticDataBadge text="Estimated surface model" />
            </div>
            <span style={{ fontSize: 12, color: "#475569" }}>
              {recon?.model_id}@{recon?.model_version} · Result v{recon?.result_version || 1}
            </span>
          </div>

          <div style={{ flexShrink: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            {overlayToolbarNode}
            {renderThreeViewport}
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", flexShrink: 0, paddingBottom: 14 }}>
            {(recon?.measurements || []).slice(0, 7).map((m) => (
              <button
                key={m.code}
                type="button"
                className={`pill-toggle ${activeMeasurementCode === m.code ? "active" : ""}`}
                onClick={() => setActiveMeasurementCode(activeMeasurementCode === m.code ? null : m.code)}
                style={{ fontSize: 11.5 }}
              >
                {m.name}: <strong>{Number(m.value).toFixed(1)} {m.unit}</strong>
              </button>
            ))}
          </div>
        </div>
      ) : (
        viewerContent
      )}
    </>
  );
}
