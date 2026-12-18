/**
 * Pure Three.js scene builder, resource manager, camera preset controller, and PNG screenshot exporter.
 * Bone meshes are built once per geometry update; toggles/opacity/section/theme update materials in-place
 * without rebuilding meshes, and all GPU resources are disposed cleanly on unmount.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export function buildBoneGroup(meshData, colorHex, opacity = 0.92, clipPlanes = null) {
  if (!meshData?.vertices?.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(meshData.vertices, 3));
  if (meshData.normals?.length) {
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(meshData.normals, 3));
  } else {
    geo.computeVertexNormals();
  }
  geo.setIndex(meshData.indices);
  const planes = Array.isArray(clipPlanes) ? clipPlanes : clipPlanes ? [clipPlanes] : [];

  const solidMat = new THREE.MeshPhysicalMaterial({
    color: colorHex,
    roughness: 0.42,
    metalness: 0.04,
    clearcoat: 0.14,
    clearcoatRoughness: 0.35,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    clippingPlanes: planes,
    clipShadows: true,
  });
  const solidMesh = new THREE.Mesh(geo, solidMat);

  const wireMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    wireframe: true,
    transparent: true,
    opacity: 0.18,
    clippingPlanes: planes,
  });
  const wireMesh = new THREE.Mesh(geo, wireMat);
  wireMesh.visible = false;

  const group = new THREE.Group();
  group.add(solidMesh);
  group.add(wireMesh);
  return { group, geo, solidMat, wireMat, solidMesh, wireMesh };
}

export function disposeSceneResources(scene, controls, renderer, textures = []) {
  scene?.traverse((obj) => {
    if (obj.geometry) {
      obj.geometry.dispose();
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        if (m.map) m.map.dispose();
        m.dispose();
      });
    }
  });
  textures.forEach((t) => t?.dispose?.());
  controls?.dispose?.();
  renderer?.dispose?.();
}

export function fitCameraToObject(camera, controls, rootGroup, preset = "iso") {
  if (!camera || !controls) return;
  // Standard RAS orientation: +Z Superior is Up, +Y is Anterior, +X is Patient Right
  camera.up.set(0, 0, 1);
  const box = new THREE.Box3();
  if (rootGroup) {
    box.setFromObject(rootGroup);
  }
  const center = new THREE.Vector3(0, 0, 0);
  const size = new THREE.Vector3(120, 120, 220);
  if (!box.isEmpty()) {
    box.getCenter(center);
    box.getSize(size);
  }
  const maxDim = Math.max(size.x, size.y, size.z, 140);
  const dist = maxDim * 1.45;

  if (preset === "ap") {
    // AP view looks posteriorly from +Y Anterior toward origin
    camera.position.set(center.x, center.y + dist, center.z + 4);
  } else if (preset === "lat") {
    // Lateral view looks from -X toward midline so +Y Anterior sits forward on profile
    camera.position.set(center.x - dist, center.y, center.z + 4);
  } else {
    // 3/4 oblique anterior-lateral perspective
    camera.position.set(center.x - dist * 0.25, center.y + dist * 0.92, center.z + dist * 0.14);
  }
  controls.target.copy(center);
  controls.update();
}

export function rotateCameraOrbit(camera, controls, direction = "left", degrees = 15) {
  if (!camera || !controls) return;
  const offset = camera.position.clone().sub(controls.target);
  const rad = THREE.MathUtils.degToRad(degrees);
  if (direction === "left" || direction === "right") {
    const angle = direction === "left" ? rad : -rad;
    // Rotate around Standard RAS +Z Superior axis
    offset.applyAxisAngle(new THREE.Vector3(0, 0, 1), angle);
  } else {
    const rightVec = new THREE.Vector3().crossVectors(
      controls.target.clone().sub(camera.position).normalize(),
      camera.up
    ).normalize();
    const angle = direction === "up" ? -rad : rad;
    offset.applyAxisAngle(rightVec, angle);
  }
  camera.position.copy(controls.target).add(offset);
  controls.update();
}

export function zoomCameraStep(camera, controls, direction = "in") {
  if (!camera || !controls) return;
  const offset = camera.position.clone().sub(controls.target);
  const factor = direction === "in" ? 0.84 : 1.18;
  const len = offset.length();
  const nextLen = Math.min(900, Math.max(85, len * factor));
  offset.setLength(nextLen);
  camera.position.copy(controls.target).add(offset);
  controls.update();
}

export function applySurfaceShadingQuality(obj, quality = "standard") {
  if (!obj?.solidMat) return;
  if (quality === "high") {
    obj.solidMat.roughness = 0.28;
    obj.solidMat.clearcoat = 0.35;
    obj.solidMat.clearcoatRoughness = 0.2;
  } else if (quality === "matte") {
    obj.solidMat.roughness = 0.82;
    obj.solidMat.clearcoat = 0.0;
    obj.solidMat.clearcoatRoughness = 0.9;
  } else {
    obj.solidMat.roughness = 0.42;
    obj.solidMat.clearcoat = 0.14;
    obj.solidMat.clearcoatRoughness = 0.35;
  }
  obj.solidMat.needsUpdate = true;
}

export function makeTextSprite(text, bgColor = "rgba(15,23,42,0.88)", textColor = "#f8fafc") {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 56;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect?.(4, 6, 152, 42, 10);
  if (!ctx.roundRect) ctx.rect(4, 6, 152, 42);
  ctx.fill();
  ctx.font = "bold 22px Inter, Arial, sans-serif";
  ctx.fillStyle = textColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 80, 28);

  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(20, 7, 1);
  return sprite;
}

export function exportBakedPngScreenshot(renderer, scene, camera, meta = {}) {
  if (!renderer || !scene || !camera) return;
  renderer.render(scene, camera);
  const glCanvas = renderer.domElement;
  const w = glCanvas.width;
  const h = glCanvas.height;
  const footerH = 74;

  const out = document.createElement("canvas");
  out.width = w;
  out.height = h + footerH;
  const ctx = out.getContext("2d");
  if (!ctx) return;

  ctx.fillStyle = meta.bgTheme === "light" ? "#eef2f6" : "#0b1322";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(glCanvas, 0, 0);

  ctx.fillStyle = "#0f172a";
  ctx.fillRect(0, h, w, footerH);
  ctx.fillStyle = "#f8fafc";
  ctx.font = "bold 13px Inter, Arial, sans-serif";
  ctx.fillText(
    `OrthoIntelligence AI · ${meta.subjectCode || "Research Subject"} (${meta.kneeSide || "Knee"}) · Estimated Surface Model · ${meta.modelVersion || "OI-RECON-001"}`,
    14,
    h + 22
  );
  ctx.fillStyle = "#cbd5e1";
  ctx.font = "12px Inter, Arial, sans-serif";
  ctx.fillText(
    `Uncertainty: ${meta.uncertaintyTier || "Moderate"} · Calibration: ${meta.calibrationSource || "Manual"} (${meta.calibrationScale || 0.22} mm/px) · ${new Date().toISOString().slice(0, 10)}`,
    14,
    h + 43
  );
  ctx.fillStyle = "#fbbf24";
  ctx.fillText(
    "Research prototype — decision support for clinician review only. Not a medical device.",
    14,
    h + 62
  );

  const link = document.createElement("a");
  link.download = `${(meta.subjectCode || "knee").replace(/[^a-z0-9]/gi, "_").toLowerCase()}_3d_viewer.png`;
  link.href = out.toDataURL("image/png");
  link.click();
}

export function computeMeshEnvelope(boneMeshes = {}) {
  const totalMin = [Infinity, Infinity, Infinity];
  const totalMax = [-Infinity, -Infinity, -Infinity];
  const perBone = {};

  for (const [name, mesh] of Object.entries(boneMeshes || {})) {
    const verts = mesh?.vertices;
    if (!verts?.length) continue;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < verts.length; i += 3) {
      const x = verts[i];
      const y = verts[i + 1];
      const z = verts[i + 2];
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
      if (z > max[2]) max[2] = z;
      if (x < totalMin[0]) totalMin[0] = x;
      if (y < totalMin[1]) totalMin[1] = y;
      if (z < totalMin[2]) totalMin[2] = z;
      if (x > totalMax[0]) totalMax[0] = x;
      if (y > totalMax[1]) totalMax[1] = y;
      if (z > totalMax[2]) totalMax[2] = z;
    }
    const w = max[0] - min[0];
    const d = max[1] - min[1];
    const h = max[2] - min[2];
    perBone[name] = {
      widthMm: Number(w.toFixed(1)),
      depthMm: Number(d.toFixed(1)),
      heightMm: Number(h.toFixed(1)),
      min: { x: min[0], y: min[1], z: min[2] },
      max: { x: max[0], y: max[1], z: max[2] },
    };
  }

  if (!Number.isFinite(totalMin[0])) {
    return {
      min: { x: -45, y: -40, z: -110 },
      max: { x: 45, y: 40, z: 110 },
      widthMm: 90,
      depthMm: 80,
      heightMm: 220,
      perBone,
    };
  }
  return {
    min: { x: totalMin[0], y: totalMin[1], z: totalMin[2] },
    max: { x: totalMax[0], y: totalMax[1], z: totalMax[2] },
    widthMm: Number((totalMax[0] - totalMin[0]).toFixed(1)),
    depthMm: Number((totalMax[1] - totalMin[1]).toFixed(1)),
    heightMm: Number((totalMax[2] - totalMin[2]).toFixed(1)),
    perBone,
  };
}

export function computePlaneOrientationQuaternion(normalVec) {
  const n = normalVec.clone().normalize();
  return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
}

function setAngledCutPlane(plane, baseNormalArr, anchorPointArr, coronalDeg = 0, sagittalDeg = 0, axialDeg = 0) {
  const n = new THREE.Vector3(...baseNormalArr);
  const euler = new THREE.Euler(
    THREE.MathUtils.degToRad(Number(sagittalDeg || 0)),
    THREE.MathUtils.degToRad(Number(coronalDeg || 0)),
    THREE.MathUtils.degToRad(Number(axialDeg || 0)),
    "XYZ"
  );
  n.applyEuler(euler).normalize();
  const pt = new THREE.Vector3(...anchorPointArr);
  plane.setFromNormalAndCoplanarPoint(n, pt);
  return { normal: n, point: pt };
}

export function applyDirectionalCutPlanes(dirPlanes, envelope, cuts = {}) {
  if (!dirPlanes || !envelope) return [];
  const resetPlane = (pl, nx, ny, nz) => {
    if (!pl) return;
    pl.normal.set(nx, ny, nz);
    pl.constant = 5000.0;
  };
  const midX = (envelope.min.x + envelope.max.x) / 2;
  const midY = (envelope.min.y + envelope.max.y) / 2;
  const midZ = (envelope.min.z + envelope.max.z) / 2;

  const coronalDeg = Number(cuts.coronalDeg || 0);
  const sagittalDeg = Number(cuts.sagittalDeg || 0);
  const axialDeg = Number(cuts.axialDeg || 0);

  const leftMm = Number(cuts.leftMm || 0);
  const rightMm = Number(cuts.rightMm || 0);
  const bottomMm = Number(cuts.bottomMm || 0);
  const topMm = Number(cuts.topMm || 0);
  const frontMm = Number(cuts.frontMm || 0);
  const backMm = Number(cuts.backMm || 0);

  const activeGuides = [];

  if (leftMm > 0 && dirPlanes.left) {
    const res = setAngledCutPlane(dirPlanes.left, [1, 0, 0], [envelope.min.x + leftMm, midY, midZ], coronalDeg, sagittalDeg, axialDeg);
    activeGuides.push({ key: "left", color: 0x38bdf8, ...res, w: envelope.depthMm + 30, h: envelope.heightMm + 30 });
  } else {
    resetPlane(dirPlanes.left, 1, 0, 0);
  }

  if (rightMm > 0 && dirPlanes.right) {
    const res = setAngledCutPlane(dirPlanes.right, [-1, 0, 0], [envelope.max.x - rightMm, midY, midZ], coronalDeg, sagittalDeg, axialDeg);
    activeGuides.push({ key: "right", color: 0x0ea5e9, ...res, w: envelope.depthMm + 30, h: envelope.heightMm + 30 });
  } else {
    resetPlane(dirPlanes.right, -1, 0, 0);
  }

  if (bottomMm > 0 && dirPlanes.bottom) {
    const res = setAngledCutPlane(dirPlanes.bottom, [0, 0, 1], [midX, midY, envelope.min.z + bottomMm], coronalDeg, sagittalDeg, axialDeg);
    activeGuides.push({ key: "bottom", color: 0x10b981, ...res, w: envelope.widthMm + 30, h: envelope.depthMm + 30 });
  } else {
    resetPlane(dirPlanes.bottom, 0, 0, 1);
  }

  if (topMm > 0 && dirPlanes.top) {
    const res = setAngledCutPlane(dirPlanes.top, [0, 0, -1], [midX, midY, envelope.max.z - topMm], coronalDeg, sagittalDeg, axialDeg);
    activeGuides.push({ key: "top", color: 0xf59e0b, ...res, w: envelope.widthMm + 30, h: envelope.depthMm + 30 });
  } else {
    resetPlane(dirPlanes.top, 0, 0, -1);
  }

  if (frontMm > 0 && dirPlanes.front) {
    const res = setAngledCutPlane(dirPlanes.front, [0, -1, 0], [midX, envelope.max.y - frontMm, midZ], coronalDeg, sagittalDeg, axialDeg);
    activeGuides.push({ key: "front", color: 0xa855f7, ...res, w: envelope.widthMm + 30, h: envelope.heightMm + 30 });
  } else {
    resetPlane(dirPlanes.front, 0, -1, 0);
  }

  if (backMm > 0 && dirPlanes.back) {
    const res = setAngledCutPlane(dirPlanes.back, [0, 1, 0], [midX, envelope.min.y + backMm, midZ], coronalDeg, sagittalDeg, axialDeg);
    activeGuides.push({ key: "back", color: 0xc084fc, ...res, w: envelope.widthMm + 30, h: envelope.heightMm + 30 });
  } else {
    resetPlane(dirPlanes.back, 0, 1, 0);
  }

  // Arbitrary 3D Oblique / Any-Angle Cut Plane (Yaw + Pitch + Offset in Standard RAS)
  if (cuts.obliqueActive && dirPlanes.oblique) {
    const yaw = THREE.MathUtils.degToRad(Number(cuts.obliqueYawDeg || 0));
    const pitch = THREE.MathUtils.degToRad(Number(cuts.obliquePitchDeg ?? 45));
    const n = new THREE.Vector3(
      Math.cos(pitch) * Math.cos(yaw),
      Math.cos(pitch) * Math.sin(yaw),
      Math.sin(pitch)
    ).normalize();
    const off = Number(cuts.obliqueOffsetMm || 0);
    const pt = new THREE.Vector3(midX, midY, midZ).addScaledVector(n, off);
    dirPlanes.oblique.setFromNormalAndCoplanarPoint(n, pt);
    activeGuides.push({ key: "oblique", color: 0xf43f5e, normal: n, point: pt, w: envelope.widthMm + 50, h: envelope.depthMm + 50 });
  } else {
    resetPlane(dirPlanes.oblique, 0, 0, 1);
  }

  return activeGuides;
}

export function computeCutRemainingDimensions(envelope, cuts = {}) {
  const leftMm = Number(cuts.leftMm || 0);
  const rightMm = Number(cuts.rightMm || 0);
  const bottomMm = Number(cuts.bottomMm || 0);
  const topMm = Number(cuts.topMm || 0);
  const frontMm = Number(cuts.frontMm || 0);
  const backMm = Number(cuts.backMm || 0);

  const remWidthMm = Math.max(0, Number((envelope.widthMm - leftMm - rightMm).toFixed(1)));
  const remDepthMm = Math.max(0, Number((envelope.depthMm - frontMm - backMm).toFixed(1)));
  const remHeightMm = Math.max(0, Number((envelope.heightMm - bottomMm - topMm).toFixed(1)));
  return {
    original: {
      widthMm: envelope.widthMm,
      widthCm: Number((envelope.widthMm / 10).toFixed(2)),
      depthMm: envelope.depthMm,
      depthCm: Number((envelope.depthMm / 10).toFixed(2)),
      heightMm: envelope.heightMm,
      heightCm: Number((envelope.heightMm / 10).toFixed(2)),
    },
    remaining: {
      widthMm: remWidthMm,
      widthCm: Number((remWidthMm / 10).toFixed(2)),
      depthMm: remDepthMm,
      depthCm: Number((remDepthMm / 10).toFixed(2)),
      heightMm: remHeightMm,
      heightCm: Number((remHeightMm / 10).toFixed(2)),
    },
    activeCuts: {
      leftMm,
      rightMm,
      bottomMm,
      topMm,
      frontMm,
      backMm,
      coronalDeg: Number(cuts.coronalDeg || 0),
      sagittalDeg: Number(cuts.sagittalDeg || 0),
      axialDeg: Number(cuts.axialDeg || 0),
      obliqueActive: Boolean(cuts.obliqueActive),
      obliqueYawDeg: Number(cuts.obliqueYawDeg || 0),
      obliquePitchDeg: Number(cuts.obliquePitchDeg ?? 45),
      obliqueOffsetMm: Number(cuts.obliqueOffsetMm || 0),
    },
    perBone: envelope.perBone || {},
  };
}
