import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { MEASUREMENT_DEFINITIONS, arePlanningParamsConfirmed } from "../config/clinicalConfig";
import { computePlaneMeshIntersection, transformPlaneWorldToLocal } from "../geometry/cutPlaneEngine";
import {
  applySurfaceShadingQuality,
  buildBoneGroup,
  computeMeshEnvelope,
  computePlaneOrientationQuaternion,
  disposeSceneResources,
  exportBakedPngScreenshot,
  fitCameraToObject,
  makeTextSprite,
  rotateCameraOrbit,
  zoomCameraStep,
} from "./viewer/KneeScene";
import ViewerOverlays from "./viewer/ViewerOverlays";
import { workspaceContext } from "../voice/workspaceContext";

const KneeThreeViewer = React.forwardRef(function KneeThreeViewer(
  {
    femurMesh,
    tibiaMesh,
    fibulaMesh,
    patellaMesh,
    landmarks = [],
    showFemur = true,
    showTibia = true,
    showPatella = true,
    showFibula = true,
    showWireframe = false,
    showAxes = false,
    showLandmarks = false,
    showLandmarkLabels = false,
    showUncertaintyRings = false,
    showPlanningOverlay = false,
    showXrayPlanes = false,
    showSectionPlane = false,
    sectionAxis = "z",
    sectionOffsetMm = 0,
    onChangeSectionAxis,
    onChangeSectionOffset,
    onResetSectionPlane,
    shadingQuality = "standard",
    boneOpacity = 0.92,
    xrayOpacity = 0.38,
    bgTheme = "dark",
    apXrayUrl = null,
    latXrayUrl = null,
    viewPreset = "iso",
    selectedLandmarkCode = null,
    hoveredLandmarkCode = null,
    activeMeasurementCode = null,
    planningParams = null,
    cutPreview = null,
    dynamicCutPlanes = [],
    selectedCutPlaneId = null,
    kneeSide = "Left Knee",
    subjectCode = "Subject",
    modelVersion = "OI-RECON-001",
    uncertaintyTier = "Moderate",
    calibrationSource = "Manual",
    calibrationScale = 0.22,
    reviewFirstActive = false,
    aiRevealed = true,
    height = "max(460px, 60vh)",
    isFullscreen = false,
    overlayToolbar = null,
    onPerfUpdate = null,
  },
  ref
) {
  const containerRef = useRef(null);
  const sceneRef = useRef({});
  const [webglLost, setWebglLost] = useState(false);
  const [perfInfo, setPerfInfo] = useState(null);
  const savedCameraRef = useRef(null);

  useEffect(() => {
    if (perfInfo && onPerfUpdate) onPerfUpdate(perfInfo);
  }, [perfInfo, onPerfUpdate]);

  const planningConfirmed = arePlanningParamsConfirmed(planningParams);

  useImperativeHandle(ref, () => ({
    resetView() {
      const { camera, controls, rootGroup } = sceneRef.current;
      fitCameraToObject(camera, controls, rootGroup, viewPreset);
    },
    rotateView(direction, degrees = 15) {
      const { camera, controls } = sceneRef.current;
      rotateCameraOrbit(camera, controls, direction, degrees);
    },
    zoomView(direction) {
      const { camera, controls } = sceneRef.current;
      zoomCameraStep(camera, controls, direction);
    },
    saveCamera() {
      const { camera, controls } = sceneRef.current;
      if (!camera || !controls) return false;
      savedCameraRef.current = {
        pos: camera.position.toArray(),
        target: controls.target.toArray(),
      };
      return true;
    },
    restoreCamera() {
      const { camera, controls } = sceneRef.current;
      if (!camera || !controls || !savedCameraRef.current) return false;
      camera.position.fromArray(savedCameraRef.current.pos);
      controls.target.fromArray(savedCameraRef.current.target);
      controls.update();
      return true;
    },
    exportScreenshot() {
      const { renderer, scene, camera } = sceneRef.current;
      exportBakedPngScreenshot(renderer, scene, camera, {
        bgTheme,
        subjectCode,
        kneeSide,
        modelVersion,
        uncertaintyTier,
        calibrationSource,
        calibrationScale,
      });
    },
  }));

  // 1. Build WebGL scene & bone geometries ONLY when mesh data or X-ray textures change
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 560;
    const heightPx = container.clientHeight || (typeof height === "number" ? height : 420);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, width / heightPx, 0.5, 2200);
    camera.up.set(0, 0, 1);

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    } catch {
      setWebglLost(true);
      return;
    }
    renderer.localClippingEnabled = true;
    renderer.setSize(width, heightPx);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const onLost = (e) => {
      e.preventDefault();
      setWebglLost(true);
    };
    const onRestored = () => setWebglLost(false);
    renderer.domElement.addEventListener("webglcontextlost", onLost);
    renderer.domElement.addEventListener("webglcontextrestored", onRestored);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;

    // Soft studio bone lighting oriented for Standard RAS Z-up (+X Right, +Y Anterior, +Z Superior)
    scene.add(new THREE.AmbientLight(0xf8fafc, 0.72));
    const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.35);
    keyLight.position.set(120, 190, 180);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    rimLight.position.set(-140, -140, -30);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0xe2e8f0, 0.45);
    fillLight.position.set(0, 110, -140);
    scene.add(fillLight);

    const clipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1000);
    const femoralClipPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 5000);
    const tibialClipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 5000);
    const makePool = () => Array.from({ length: 8 }, () => new THREE.Plane(new THREE.Vector3(0, 0, 1), 5000));
    const bonePools = {
      femur: makePool(),
      tibia: makePool(),
      fibula: makePool(),
      patella: makePool(),
    };
    const envelope = computeMeshEnvelope({ femur: femurMesh, tibia: tibiaMesh, fibula: fibulaMesh, patella: patellaMesh });
    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    // Warm ivory bone tones (MeshPhysicalMaterial) with per-bone dynamic 8-plane pool + resection plane
    const femurObj = buildBoneGroup(femurMesh, 0xe8dfd1, boneOpacity, [clipPlane, femoralClipPlane, ...bonePools.femur]);
    const tibiaObj = buildBoneGroup(tibiaMesh, 0xe2d8c8, boneOpacity, [clipPlane, tibialClipPlane, ...bonePools.tibia]);
    const fibulaObj = buildBoneGroup(fibulaMesh, 0xd8cdbc, boneOpacity, [clipPlane, tibialClipPlane, ...bonePools.fibula]);
    const patellaObj = buildBoneGroup(patellaMesh, 0xede5d8, boneOpacity, [clipPlane, ...bonePools.patella]);

    [femurObj, tibiaObj, fibulaObj, patellaObj].forEach((o) => o && rootGroup.add(o.group));

    // Overlay groups updated dynamically without touching bone meshes
    const axesGroup = new THREE.Group();
    const landmarksGroup = new THREE.Group();
    const labelsGroup = new THREE.Group();
    const uncertaintyGroup = new THREE.Group();
    const measureLineGroup = new THREE.Group();
    const planningGroup = new THREE.Group();
    const cutGuidesGroup = new THREE.Group();
    const xrayPlanesGroup = new THREE.Group();

    rootGroup.add(axesGroup, landmarksGroup, labelsGroup, uncertaintyGroup, measureLineGroup, planningGroup, cutGuidesGroup, xrayPlanesGroup);

    // Professional EOS-style bi-planar radiograph registration aligned to Standard RAS Z-up (+Z Sup, +Y Ant, +X Right)
    const texLoader = new THREE.TextureLoader();
    const loadedTextures = [];
    const envCenter = {
      x: Number.isFinite(envelope?.min?.x) ? (envelope.min.x + envelope.max.x) * 0.5 : 0,
      y: Number.isFinite(envelope?.min?.y) ? (envelope.min.y + envelope.max.y) * 0.5 : 0,
      z: Number.isFinite(envelope?.min?.z) ? (envelope.min.z + envelope.max.z) * 0.5 : 0,
    };
    const planeHeightMm = Math.max(210, Number(envelope?.heightMm || 220) * 1.08);
    const maxAniso = Math.min(8, renderer.capabilities?.getMaxAnisotropy?.() || 4);

    const buildClinicalXrayPlane = (url, tag, frameHex, rotationEuler, posVec) => {
      if (!url) return;
      const defaultW = planeHeightMm * 0.72;
      const geo = new THREE.PlaneGeometry(defaultW, planeHeightMm);
      const tex = texLoader.load(url, (loaded) => {
        const iw = loaded?.image?.width;
        const ih = loaded?.image?.height;
        if (iw && ih && mesh.geometry) {
          const aspect = Math.max(0.45, Math.min(1.4, iw / ih));
          const nextW = planeHeightMm * aspect;
          mesh.geometry.dispose();
          mesh.geometry = new THREE.PlaneGeometry(nextW, planeHeightMm);
          frameLines.geometry.dispose();
          frameLines.geometry = new THREE.EdgesGeometry(mesh.geometry);
          if (badgeSprite) badgeSprite.position.set(-nextW * 0.5 + 14, planeHeightMm * 0.5 - 10, 0.5);
        }
      });
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = maxAniso;
      loadedTextures.push(tex);

      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: xrayOpacity,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = -2;
      mesh.rotation.copy(rotationEuler);
      mesh.position.copy(posVec);

      const frameLines = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineBasicMaterial({ color: frameHex, transparent: true, opacity: 0.55 })
      );
      mesh.add(frameLines);

      const badgeSprite = makeTextSprite(
        tag,
        "rgba(15, 23, 42, 0.88)",
        frameHex === 0x38bdf8 ? "#38bdf8" : "#34d399"
      );
      if (badgeSprite) {
        badgeSprite.scale.set(16, 5.6, 1);
        badgeSprite.position.set(-defaultW * 0.5 + 14, planeHeightMm * 0.5 - 10, 0.5);
        mesh.add(badgeSprite);
      }

      xrayPlanesGroup.add(mesh);
    };

    const apOffsetY = Number.isFinite(envelope?.min?.y) ? envelope.min.y - 42 : -68;
    const latOffsetX = Number.isFinite(envelope?.max?.x) ? envelope.max.x + 42 : 68;

    buildClinicalXrayPlane(
      apXrayUrl,
      "AP",
      0x38bdf8,
      new THREE.Euler(Math.PI / 2, 0, 0, "XYZ"),
      new THREE.Vector3(envCenter.x, apOffsetY, envCenter.z)
    );
    buildClinicalXrayPlane(
      latXrayUrl,
      "LAT",
      0x34d399,
      // Euler XYZ (Rx=+90°, Ry=-90°, Rz=0°): height stays upright along +Z (Superior), anterior patella edge (+U=0) faces +Y (Anterior)
      new THREE.Euler(Math.PI / 2, -Math.PI / 2, 0, "XYZ"),
      new THREE.Vector3(latOffsetX, envCenter.y, envCenter.z)
    );

    fitCameraToObject(camera, controls, rootGroup, viewPreset);

    sceneRef.current = {
      scene,
      camera,
      controls,
      renderer,
      rootGroup,
      clipPlane,
      femoralClipPlane,
      tibialClipPlane,
      bonePools,
      envelope,
      femurObj,
      tibiaObj,
      fibulaObj,
      patellaObj,
      axesGroup,
      landmarksGroup,
      labelsGroup,
      uncertaintyGroup,
      measureLineGroup,
      planningGroup,
      cutGuidesGroup,
      xrayPlanesGroup,
    };

    let animId = 0;
    let frames = 0;
    let lastCheck = performance.now();
    const animate = () => {
      animId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
      frames += 1;
      const now = performance.now();
      if (now - lastCheck >= 1500) {
        setPerfInfo({
          fps: Math.round((frames * 1000) / (now - lastCheck)),
          triangles: renderer.info?.render?.triangles || 0,
        });
        frames = 0;
        lastCheck = now;
      }
    };
    animate();

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 560;
      const h = container.clientHeight || (typeof height === "number" ? height : 420);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", handleResize);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(handleResize) : null;
    if (ro) ro.observe(container);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", handleResize);
      if (ro) ro.disconnect();
      renderer.domElement.removeEventListener("webglcontextlost", onLost);
      renderer.domElement.removeEventListener("webglcontextrestored", onRestored);
      disposeSceneResources(scene, controls, renderer, loadedTextures);
    };
  }, [femurMesh, tibiaMesh, fibulaMesh, patellaMesh, apXrayUrl, latXrayUrl, isFullscreen]);

  // 2. Update overlay vectors, landmarks, labels, rings, planning planes, and directional cut guides in-place
  useEffect(() => {
    const {
      axesGroup,
      landmarksGroup,
      labelsGroup,
      uncertaintyGroup,
      measureLineGroup,
      planningGroup,
      cutGuidesGroup,
      envelope,
    } = sceneRef.current;
    if (!axesGroup) return;

    const clearGroup = (grp) => {
      if (!grp) return;
      while (grp.children.length > 0) {
        const ch = grp.children.pop();
        ch.geometry?.dispose?.();
        ch.material?.map?.dispose?.();
        ch.material?.dispose?.();
      }
    };

    clearGroup(axesGroup);
    clearGroup(landmarksGroup);
    clearGroup(labelsGroup);
    clearGroup(uncertaintyGroup);
    clearGroup(measureLineGroup);
    clearGroup(planningGroup);
    clearGroup(cutGuidesGroup);

    const byCode = {};
    landmarks.forEach((lm) => {
      byCode[lm.code] = lm;
      const isSelected = selectedLandmarkCode === lm.code || hoveredLandmarkCode === lm.code;
      const hideAiColor = reviewFirstActive && !aiRevealed && lm.source !== "Reviewer";
      const color = isSelected ? 0xfbbf24 : hideAiColor ? 0x94a3b8 : lm.source === "Reviewer" ? 0x10b981 : 0xec4899;

      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(isSelected ? 4.4 : 2.6, 14, 14),
        new THREE.MeshBasicMaterial({ color })
      );
      sphere.position.set(lm.x, lm.y, lm.z);
      landmarksGroup.add(sphere);

      if (showLandmarkLabels) {
        const sp = makeTextSprite(lm.code);
        if (sp) {
          sp.position.set(lm.x + 8, lm.y + 4, lm.z + 6);
          labelsGroup.add(sp);
        }
      }

      if (showUncertaintyRings) {
        const conf = Number(lm.confidence ?? 0.85);
        const radius = Math.max(3.5, (1.15 - conf) * 18.0);
        const ringColor = conf < 0.65 ? 0xef4444 : conf < 0.8 ? 0xf59e0b : 0x22c55e;
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(radius - 0.8, radius, 24),
          new THREE.MeshBasicMaterial({ color: ringColor, side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
        );
        ring.position.set(lm.x, lm.y, lm.z);
        uncertaintyGroup.add(ring);
      }
    });

    const addLine = (grp, c1, c2, color) => {
      if (!byCode[c1] || !byCode[c2]) return;
      const pts = [
        new THREE.Vector3(byCode[c1].x, byCode[c1].y, byCode[c1].z),
        new THREE.Vector3(byCode[c2].x, byCode[c2].y, byCode[c2].z),
      ];
      grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color })));
    };

    addLine(axesGroup, "FSP", "FDC", 0xfbbf24);
    addLine(axesGroup, "TPC", "TSD", 0x34d399);
    addLine(axesGroup, "MFC", "LFC", 0x38bdf8);
    addLine(axesGroup, "MTP", "LTP", 0x38bdf8);

    // Highlight active measurement lines
    if (activeMeasurementCode && MEASUREMENT_DEFINITIONS[activeMeasurementCode]?.lines) {
      MEASUREMENT_DEFINITIONS[activeMeasurementCode].lines.forEach(([c1, c2]) => {
        addLine(measureLineGroup, c1, c2, 0xf97316);
      });
    }

    // Cut planes drawn ONLY when clinician-confirmed planningParams OR explicit interactive illustrative cutPreview are active
    const previewActive = Boolean(cutPreview?.active && (cutPreview?.femoralVisible || cutPreview?.tibialVisible));
    if (planningConfirmed || previewActive) {
      const femDepth = previewActive ? Number(cutPreview.femoralCutMm ?? 9.0) : Number(planningParams.distal_femoral_resection_mm.value);
      const tibDepth = previewActive ? Number(cutPreview.tibialCutMm ?? 8.0) : Number(planningParams.proximal_tibial_resection_mm.value);
      const femValgusRad = previewActive ? THREE.MathUtils.degToRad(Number(cutPreview.femoralValgusDeg ?? 5.0)) : 0;
      const tibSlopeRad = previewActive ? THREE.MathUtils.degToRad(Number(cutPreview.tibialSlopeDeg ?? 3.0)) : 0;
      const cutOpacity = previewActive ? Number(cutPreview.opacity ?? 0.35) : 0.28;

      if (!previewActive || cutPreview?.femoralVisible) {
        const femCut = new THREE.Mesh(
          new THREE.PlaneGeometry(86, 72),
          new THREE.MeshBasicMaterial({
            color: cutPreview?.selectedPlane === "femoral" ? 0xfbbf24 : 0xf59e0b,
            transparent: true,
            opacity: cutOpacity,
            side: THREE.DoubleSide,
          })
        );
        femCut.rotation.y = femValgusRad * (kneeSide?.includes("Left") ? 1 : -1);
        femCut.position.set(0, -4, 4 + femDepth);
        planningGroup.add(femCut);
      }

      if (!previewActive || cutPreview?.tibialVisible) {
        const tibCut = new THREE.Mesh(
          new THREE.PlaneGeometry(82, 62),
          new THREE.MeshBasicMaterial({
            color: cutPreview?.selectedPlane === "tibial" ? 0x34d399 : 0x10b981,
            transparent: true,
            opacity: cutOpacity,
            side: THREE.DoubleSide,
          })
        );
        tibCut.rotation.x = -tibSlopeRad;
        tibCut.position.set(0, -2, -4 - tibDepth);
        planningGroup.add(tibCut);
      }
    }

    // Render every independent dynamic cutting plane (origin, normal, width, height) + exact mesh intersection contours
    if (cutGuidesGroup && Array.isArray(dynamicCutPlanes) && dynamicCutPlanes.length > 0) {
      const boneMeshMap = { femur: femurMesh, tibia: tibiaMesh, fibula: fibulaMesh, patella: patellaMesh };
      dynamicCutPlanes.forEach((pl) => {
        if (!pl?.visible) return;
        const nVec = new THREE.Vector3(...(pl.normal || [0, 0, 1])).normalize();
        const q = computePlaneOrientationQuaternion(nVec);
        const geo = new THREE.PlaneGeometry(Number(pl.widthMm || 110), Number(pl.heightMm || 110));
        const isSel = pl.id === selectedCutPlaneId;
        const mat = new THREE.MeshBasicMaterial({
          color: pl.color || 0x38bdf8,
          transparent: true,
          opacity: isSel ? 0.34 : 0.2,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const m = new THREE.Mesh(geo, mat);
        m.position.set(...(pl.origin || [0, 0, 0]));
        m.quaternion.copy(q);
        cutGuidesGroup.add(m);

        const edges = new THREE.EdgesGeometry(geo);
        const line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: isSel ? 0xfef08a : pl.color || 0x38bdf8 }));
        line.position.copy(m.position);
        line.quaternion.copy(q);
        cutGuidesGroup.add(line);

        // Actual 3D triangle-mesh intersection contour lines drawn directly on bone surfaces
        const inter = computePlaneMeshIntersection(pl, boneMeshMap);
        if (inter.intersecting && inter.positions.length >= 6) {
          const cGeo = new THREE.BufferGeometry();
          cGeo.setAttribute("position", new THREE.Float32BufferAttribute(inter.positions, 3));
          const cLines = new THREE.LineSegments(
            cGeo,
            new THREE.LineBasicMaterial({ color: isSel ? 0xfef08a : 0xffffff })
          );
          cutGuidesGroup.add(cLines);
        }
      });
    }
  }, [landmarks, selectedLandmarkCode, hoveredLandmarkCode, showLandmarkLabels, showUncertaintyRings, activeMeasurementCode, planningConfirmed, planningParams, cutPreview, dynamicCutPlanes, selectedCutPlaneId, femurMesh, tibiaMesh, fibulaMesh, patellaMesh, kneeSide, reviewFirstActive, aiRevealed]);

  // 3. Toggle visibility, opacity, clipping planes, and theme in-place
  useEffect(() => {
    const {
      femurObj,
      tibiaObj,
      fibulaObj,
      patellaObj,
      axesGroup,
      landmarksGroup,
      labelsGroup,
      uncertaintyGroup,
      planningGroup,
      cutGuidesGroup,
      xrayPlanesGroup,
      clipPlane,
      femoralClipPlane,
      tibialClipPlane,
      bonePools,
    } = sceneRef.current;

    const updateBone = (obj, vis) => {
      if (!obj) return;
      obj.group.visible = vis;
      obj.wireMesh.visible = showWireframe;
      obj.solidMat.opacity = boneOpacity;
      applySurfaceShadingQuality(obj, shadingQuality);
    };
    updateBone(femurObj, showFemur);
    updateBone(tibiaObj, showTibia);
    updateBone(fibulaObj, showFibula);
    updateBone(patellaObj, showPatella);

    if (axesGroup) axesGroup.visible = showAxes;
    if (landmarksGroup) landmarksGroup.visible = showLandmarks || Boolean(selectedLandmarkCode || hoveredLandmarkCode);
    if (labelsGroup) labelsGroup.visible = showLandmarkLabels;
    if (uncertaintyGroup) uncertaintyGroup.visible = showUncertaintyRings;
    if (planningGroup) {
      const previewVis = Boolean(cutPreview?.active && (cutPreview?.femoralVisible || cutPreview?.tibialVisible));
      planningGroup.visible = previewVis || (showPlanningOverlay && planningConfirmed);
    }
    if (xrayPlanesGroup) {
      xrayPlanesGroup.visible = showXrayPlanes;
      xrayPlanesGroup.children.forEach((p) => {
        if (p.material) p.material.opacity = xrayOpacity;
      });
    }
    if (clipPlane) {
      if (showSectionPlane) {
        if (sectionAxis === "x") clipPlane.normal.set(-1, 0, 0);
        else if (sectionAxis === "y") clipPlane.normal.set(0, -1, 0);
        else clipPlane.normal.set(0, 0, -1);
        clipPlane.constant = Number(sectionOffsetMm || 0);
      } else {
        clipPlane.normal.set(0, 0, -1);
        clipPlane.constant = 1000.0;
      }
    }
    if (bonePools) {
      const boneObjs = { femur: femurObj, tibia: tibiaObj, fibula: fibulaObj, patella: patellaObj };
      Object.entries(bonePools).forEach(([bName, pool]) => {
        pool.forEach((tp) => {
          tp.normal.set(0, 0, 1);
          tp.constant = 5000.0;
        });
        const meshObj = boneObjs[bName];
        meshObj?.group?.updateMatrixWorld?.(true);
        let slotIdx = 0;
        (dynamicCutPlanes || []).forEach((pl) => {
          if (slotIdx >= pool.length || !pl?.visible || !pl?.clipEnabled) return;
          if (pl.targetMesh !== "all" && pl.targetMesh !== bName) return;
          const localPl = transformPlaneWorldToLocal(pl, meshObj?.group?.matrixWorld || null);
          pool[slotIdx].copy(localPl);
          slotIdx += 1;
        });
      });
    }
    if (femoralClipPlane) {
      if (cutPreview?.active && cutPreview?.femoralVisible && cutPreview?.clipBones !== false) {
        const femDepth = Number(cutPreview.femoralCutMm ?? 9.0);
        const femValgusRad = THREE.MathUtils.degToRad(Number(cutPreview.femoralValgusDeg ?? 5.0)) * (kneeSide?.includes("Left") ? 1 : -1);
        const n = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, femValgusRad, 0)).normalize();
        femoralClipPlane.setFromNormalAndCoplanarPoint(n, new THREE.Vector3(0, -4, 4 + femDepth));
      } else {
        femoralClipPlane.normal.set(0, 0, 1);
        femoralClipPlane.constant = 5000.0;
      }
    }
    if (tibialClipPlane) {
      if (cutPreview?.active && cutPreview?.tibialVisible && cutPreview?.clipBones !== false) {
        const tibDepth = Number(cutPreview.tibialCutMm ?? 8.0);
        const tibSlopeRad = THREE.MathUtils.degToRad(Number(cutPreview.tibialSlopeDeg ?? 3.0));
        const n = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(-tibSlopeRad, 0, 0)).normalize();
        tibialClipPlane.setFromNormalAndCoplanarPoint(n, new THREE.Vector3(0, -2, -4 - tibDepth));
      } else {
        tibialClipPlane.normal.set(0, 0, -1);
        tibialClipPlane.constant = 5000.0;
      }
    }
    if (cutGuidesGroup) {
      cutGuidesGroup.visible = Boolean((dynamicCutPlanes || []).some((p) => p.visible));
    }
  }, [
    showFemur,
    showTibia,
    showFibula,
    showPatella,
    showWireframe,
    showAxes,
    showLandmarks,
    showLandmarkLabels,
    showUncertaintyRings,
    showPlanningOverlay,
    showXrayPlanes,
    showSectionPlane,
    sectionAxis,
    sectionOffsetMm,
    shadingQuality,
    boneOpacity,
    xrayOpacity,
    selectedLandmarkCode,
    hoveredLandmarkCode,
    planningConfirmed,
    cutPreview,
    dynamicCutPlanes,
    selectedCutPlaneId,
  ]);

  useEffect(() => {
    return workspaceContext.registerHandlers("CameraController", {
      resetView: () => fitCameraToObject(sceneRef.current.camera, sceneRef.current.controls, sceneRef.current.rootGroup, viewPreset),
      rotateView: (dir, deg) => rotateCameraOrbit(sceneRef.current.camera, sceneRef.current.controls, dir, deg),
      zoomView: (dir) => zoomCameraStep(sceneRef.current.camera, sceneRef.current.controls, dir),
      saveCamera: () => {
        const { camera, controls } = sceneRef.current;
        if (!camera || !controls) return false;
        savedCameraRef.current = { pos: camera.position.toArray(), target: controls.target.toArray() };
        return true;
      },
      restoreCamera: () => {
        const { camera, controls } = sceneRef.current;
        if (!camera || !controls || !savedCameraRef.current) return false;
        camera.position.fromArray(savedCameraRef.current.pos);
        controls.target.fromArray(savedCameraRef.current.target);
        controls.update();
        return true;
      },
      exportScreenshot: () => {
        const { renderer, scene, camera } = sceneRef.current;
        exportBakedPngScreenshot(renderer, scene, camera, {
          bgTheme, subjectCode, kneeSide, modelVersion, uncertaintyTier, calibrationSource, calibrationScale,
        });
      },
    });
  }, [viewPreset, bgTheme, subjectCode, kneeSide, modelVersion, uncertaintyTier, calibrationSource, calibrationScale]);

  // 4. Camera preset transitions
  useEffect(() => {
    const { camera, controls, rootGroup } = sceneRef.current;
    fitCameraToObject(camera, controls, rootGroup, viewPreset);
  }, [viewPreset]);

  return (
    <div style={{ display: "flex", flexDirection: "column", width: "100%", flexShrink: 0, gap: 6 }}>
      {overlayToolbar}
      <div style={{ position: "relative", width: "100%" }}>
        <div
          ref={containerRef}
          className="viewport-3d"
          style={{
            height: isFullscreen ? "max(540px, 66vh)" : height,
            minHeight: isFullscreen ? 540 : "60vh",
            background:
              bgTheme === "light"
                ? "radial-gradient(circle at 50% 45%, #f8fafc 0%, #dbe4ef 100%)"
                : "radial-gradient(circle at 50% 45%, #111f38 0%, #070d19 100%)",
          }}
          data-testid="knee-3d-viewport"
          aria-label="Interactive 3D estimated surface model"
        />
        <ViewerOverlays
          section="viewport"
          kneeSide={kneeSide}
          viewPreset={viewPreset}
          bgTheme={bgTheme}
          showPlanningOverlay={showPlanningOverlay}
          planningConfirmed={planningConfirmed}
          cutPreviewActive={Boolean(cutPreview?.active && (cutPreview?.femoralVisible || cutPreview?.tibialVisible))}
          calibrationSource={calibrationSource}
          calibrationScale={calibrationScale}
          showSectionPlane={showSectionPlane}
          sectionAxis={sectionAxis}
          sectionOffsetMm={sectionOffsetMm}
          onChangeSectionAxis={onChangeSectionAxis}
          onChangeSectionOffset={onChangeSectionOffset}
          onResetSectionPlane={onResetSectionPlane}
          webglLost={webglLost}
          perfInfo={perfInfo}
        />
      </div>
      <ViewerOverlays
        section="footer"
        kneeSide={kneeSide}
        calibrationSource={calibrationSource}
        calibrationScale={calibrationScale}
        perfInfo={perfInfo}
      />
    </div>
  );
});

export default KneeThreeViewer;
