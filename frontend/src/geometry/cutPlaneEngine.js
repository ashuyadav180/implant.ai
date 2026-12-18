/**
 * Dynamic 3D Cut-Plane Mathematics, Coordinate Resolution, & Real Triangle-Mesh Intersection Engine.
 * Standard RAS Coordinate Convention:
 *   +X = Patient Right  |  -X = Patient Left
 *   +Y = Anterior       |  -Y = Posterior
 *   +Z = Superior (Top) |  -Z = Inferior (Bottom)
 *
 * Rotation Convention (ZYX Euler applied to reference normal [0, 0, 1]):
 *   1. Pitch (X-axis, deg): Anterior/Posterior tilt
 *   2. Roll  (Y-axis, deg): Medial/Lateral (Coronal) tilt
 *   3. Yaw   (Z-axis, deg): Axial rotation around Superior (+Z)
 *
 * Plane Equation: n . (p - p0) = 0, where ||n|| = 1 and p0 = (x, y, z) is the plane origin.
 * Original mesh vertices are NEVER mutated; intersections are computed non-destructively.
 */
import * as THREE from "three";

export const CUT_ENGINE_LIMITS = {
  maxPlanes: 8,
  minDimensionMm: 10,
  maxDimensionMm: 300,
  minOffsetMm: -250,
  maxOffsetMm: 250,
  minAngleDeg: -360,
  maxAngleDeg: 360,
  coordinateSystem: "Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)",
  rotationOrder: "ZYX",
};

const PLANE_PALETTE = [0x38bdf8, 0x10b981, 0xf59e0b, 0xa855f7, 0xf43f5e, 0x06b6d4, 0xec4899, 0x84cc16];

export function normalizeAngleDeg(deg) {
  let d = Number(deg);
  if (!Number.isFinite(d)) return NaN;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return Number(d.toFixed(2));
}

export function computeNormalFromYPR(yawDeg = 0, pitchDeg = 0, rollDeg = 0) {
  const rx = THREE.MathUtils.degToRad(Number(pitchDeg || 0));
  const ry = THREE.MathUtils.degToRad(Number(rollDeg || 0));
  const rz = THREE.MathUtils.degToRad(Number(yawDeg || 0));
  const euler = new THREE.Euler(rx, ry, rz, "ZYX");
  const n = new THREE.Vector3(0, 0, 1).applyEuler(euler).normalize();
  return [Number(n.x.toFixed(6)), Number(n.y.toFixed(6)), Number(n.z.toFixed(6))];
}

export function resolveDirectionSpec(direction, envelope, kneeSide = "") {
  const dir = String(direction || "").trim().toLowerCase();
  if (!dir) return { error: "Direction cannot be empty." };

  const sideL = String(kneeSide || "").toLowerCase();
  const hasLaterality = sideL.includes("left") || sideL.includes("right");
  const midX = (envelope.min.x + envelope.max.x) / 2;
  const midY = (envelope.min.y + envelope.max.y) / 2;
  const midZ = (envelope.min.z + envelope.max.z) / 2;

  if ((dir === "medial" || dir === "lateral") && !hasLaterality) {
    return {
      clarification: `Knee laterality (Left/Right) is not set for the active model, so '${dir}' cannot be resolved unambiguously in Standard RAS. Please specify Left/Right or confirm knee side.`,
    };
  }

  let canonical = dir;
  if (dir === "medial") canonical = sideL.includes("left") ? "right" : "left";
  if (dir === "lateral") canonical = sideL.includes("left") ? "left" : "right";
  if (dir === "lower" || dir === "inferior" || dir === "distal") canonical = "bottom";
  if (dir === "upper" || dir === "superior" || dir === "proximal") canonical = "top";
  if (dir === "front") canonical = "anterior";
  if (dir === "back") canonical = "posterior";

  const specs = {
    left: { yawDeg: 0, pitchDeg: 0, rollDeg: 90, baseOrigin: [envelope.min.x, midY, midZ], inwardSign: 1, defaultW: envelope.depthMm + 30, defaultH: envelope.heightMm + 30, label: "Left (-X)" },
    right: { yawDeg: 0, pitchDeg: 0, rollDeg: -90, baseOrigin: [envelope.max.x, midY, midZ], inwardSign: -1, defaultW: envelope.depthMm + 30, defaultH: envelope.heightMm + 30, label: "Right (+X)" },
    bottom: { yawDeg: 0, pitchDeg: 0, rollDeg: 0, baseOrigin: [midX, midY, envelope.min.z], inwardSign: 1, defaultW: envelope.widthMm + 30, defaultH: envelope.depthMm + 30, label: "Bottom (-Z)" },
    top: { yawDeg: 0, pitchDeg: 180, rollDeg: 0, baseOrigin: [midX, midY, envelope.max.z], inwardSign: -1, defaultW: envelope.widthMm + 30, defaultH: envelope.depthMm + 30, label: "Top (+Z)" },
    anterior: { yawDeg: 0, pitchDeg: 90, rollDeg: 0, baseOrigin: [midX, envelope.max.y, midZ], inwardSign: -1, defaultW: envelope.widthMm + 30, defaultH: envelope.heightMm + 30, label: "Anterior (+Y)" },
    posterior: { yawDeg: 0, pitchDeg: -90, rollDeg: 0, baseOrigin: [midX, envelope.min.y, midZ], inwardSign: 1, defaultW: envelope.widthMm + 30, defaultH: envelope.heightMm + 30, label: "Posterior (-Y)" },
    horizontal: { yawDeg: 0, pitchDeg: 0, rollDeg: 0, baseOrigin: [midX, midY, midZ], inwardSign: 1, defaultW: envelope.widthMm + 40, defaultH: envelope.depthMm + 40, label: "Horizontal (Axial)" },
    vertical: { yawDeg: 0, pitchDeg: 0, rollDeg: 90, baseOrigin: [midX, midY, midZ], inwardSign: 1, defaultW: envelope.depthMm + 40, defaultH: envelope.heightMm + 40, label: "Vertical (Sagittal)" },
    oblique: { yawDeg: 0, pitchDeg: 0, rollDeg: 0, baseOrigin: [midX, midY, midZ], inwardSign: 1, defaultW: envelope.widthMm + 45, defaultH: envelope.depthMm + 45, label: "Oblique" },
  };

  const spec = specs[canonical];
  if (!spec) {
    return { error: `Unknown anatomical direction '${direction}'.` };
  }
  return { ...spec, canonical };
}

export function validateFiniteNumber(val, name) {
  const num = Number(val);
  if (val === null || val === undefined || val === "" || !Number.isFinite(num)) {
    return { valid: false, message: `Invalid non-finite numeric value for ${name}.` };
  }
  return { valid: true, value: num };
}

export function validateCutPlaneParams(params = {}) {
  for (const field of ["widthMm", "heightMm"]) {
    if (params[field] !== undefined) {
      const chk = validateFiniteNumber(params[field], field);
      if (!chk.valid) return chk;
      if (chk.value < CUT_ENGINE_LIMITS.minDimensionMm || chk.value > CUT_ENGINE_LIMITS.maxDimensionMm) {
        return {
          valid: false,
          message: `${field} (${chk.value} mm) must be within ${CUT_ENGINE_LIMITS.minDimensionMm}–${CUT_ENGINE_LIMITS.maxDimensionMm} mm.`,
        };
      }
    }
  }
  for (const field of ["offsetMm"]) {
    if (params[field] !== undefined) {
      const chk = validateFiniteNumber(params[field], field);
      if (!chk.valid) return chk;
      if (chk.value < CUT_ENGINE_LIMITS.minOffsetMm || chk.value > CUT_ENGINE_LIMITS.maxOffsetMm) {
        return {
          valid: false,
          message: `Offset (${chk.value} mm) is outside configured preview bounds (${CUT_ENGINE_LIMITS.minOffsetMm} to ${CUT_ENGINE_LIMITS.maxOffsetMm} mm).`,
        };
      }
    }
  }
  for (const field of ["yawDeg", "pitchDeg", "rollDeg"]) {
    if (params[field] !== undefined) {
      const chk = validateFiniteNumber(params[field], field);
      if (!chk.valid) return chk;
      if (chk.value < CUT_ENGINE_LIMITS.minAngleDeg || chk.value > CUT_ENGINE_LIMITS.maxAngleDeg) {
        return {
          valid: false,
          message: `${field} (${chk.value}°) exceeds configured angle bounds (${CUT_ENGINE_LIMITS.minAngleDeg}° to ${CUT_ENGINE_LIMITS.maxAngleDeg}°).`,
        };
      }
    }
  }
  if (params.origin) {
    for (let i = 0; i < 3; i += 1) {
      const chk = validateFiniteNumber(params.origin[i], `origin[${i}]`);
      if (!chk.valid) return chk;
    }
  }
  return { valid: true };
}

export function buildDynamicCutPlane({
  id,
  name,
  index = 0,
  direction = "oblique",
  offsetMm = 0,
  origin = null,
  yawDeg,
  pitchDeg,
  rollDeg,
  tiltDeg = 0,
  widthMm,
  heightMm,
  targetMesh = "all",
  visible = true,
  clipEnabled = true,
  envelope,
  kneeSide = "",
}) {
  const validTargets = new Set(["all", "femur", "tibia", "fibula", "patella"]);
  if (!validTargets.has(String(targetMesh).toLowerCase())) {
    return { error: `Invalid target mesh '${targetMesh}'. Expected one of: all, femur, tibia, fibula, patella.` };
  }

  const resolved = resolveDirectionSpec(direction, envelope, kneeSide);
  if (resolved.error || resolved.clarification) return resolved;

  const finalYaw = yawDeg !== undefined ? Number(yawDeg) : resolved.yawDeg;
  const finalPitch = pitchDeg !== undefined ? Number(pitchDeg) : resolved.pitchDeg;
  let finalRoll = rollDeg !== undefined ? Number(rollDeg) : resolved.rollDeg;
  if (tiltDeg) {
    // Apply natural tilt along secondary axis without clamping
    if (resolved.canonical === "left") finalRoll -= Number(tiltDeg);
    else if (resolved.canonical === "right") finalRoll += Number(tiltDeg);
    else finalRoll += Number(tiltDeg);
  }

  const vCheck = validateCutPlaneParams({
    yawDeg: finalYaw,
    pitchDeg: finalPitch,
    rollDeg: finalRoll,
    offsetMm,
    widthMm: widthMm ?? resolved.defaultW,
    heightMm: heightMm ?? resolved.defaultH,
    origin,
  });
  if (!vCheck.valid) return { error: vCheck.message };

  const normal = computeNormalFromYPR(finalYaw, finalPitch, finalRoll);
  let planeOrigin;
  if (origin && origin.length === 3) {
    planeOrigin = [Number(origin[0]), Number(origin[1]), Number(origin[2])];
  } else {
    // Translate along the resolved axis from reference point by offsetMm
    const baseN = computeNormalFromYPR(resolved.yawDeg, resolved.pitchDeg, resolved.rollDeg);
    planeOrigin = [
      Number((resolved.baseOrigin[0] + baseN[0] * Number(offsetMm || 0)).toFixed(2)),
      Number((resolved.baseOrigin[1] + baseN[1] * Number(offsetMm || 0)).toFixed(2)),
      Number((resolved.baseOrigin[2] + baseN[2] * Number(offsetMm || 0)).toFixed(2)),
    ];
  }

  const planeId = id || `cut-${index + 1}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id: planeId,
    name: name || `Plane ${index + 1} (${resolved.label})`,
    direction: resolved.canonical,
    coordinateSystem: CUT_ENGINE_LIMITS.coordinateSystem,
    rotationOrder: CUT_ENGINE_LIMITS.rotationOrder,
    origin: planeOrigin,
    normal,
    yawDeg: Number(finalYaw.toFixed(2)),
    pitchDeg: Number(finalPitch.toFixed(2)),
    rollDeg: Number(finalRoll.toFixed(2)),
    offsetMm: Number(Number(offsetMm || 0).toFixed(2)),
    widthMm: Number(Number(widthMm ?? Math.min(300, Math.max(40, resolved.defaultW))).toFixed(1)),
    heightMm: Number(Number(heightMm ?? Math.min(300, Math.max(40, resolved.defaultH))).toFixed(1)),
    targetMesh: String(targetMesh).toLowerCase(),
    visible: Boolean(visible),
    clipEnabled: Boolean(clipEnabled),
    color: PLANE_PALETTE[index % PLANE_PALETTE.length],
  };
}

export function updatePlaneTransform(plane, patch = {}, envelope, kneeSide = "") {
  const next = { ...plane };
  if (patch.direction) {
    const resolved = resolveDirectionSpec(patch.direction, envelope, kneeSide);
    if (resolved.error || resolved.clarification) return resolved;
    next.direction = resolved.canonical;
    next.yawDeg = resolved.yawDeg;
    next.pitchDeg = resolved.pitchDeg;
    next.rollDeg = resolved.rollDeg;
    const baseN = computeNormalFromYPR(resolved.yawDeg, resolved.pitchDeg, resolved.rollDeg);
    const off = patch.offsetMm !== undefined ? Number(patch.offsetMm) : next.offsetMm;
    next.offsetMm = Number(off.toFixed(2));
    next.origin = [
      Number((resolved.baseOrigin[0] + baseN[0] * off).toFixed(2)),
      Number((resolved.baseOrigin[1] + baseN[1] * off).toFixed(2)),
      Number((resolved.baseOrigin[2] + baseN[2] * off).toFixed(2)),
    ];
  } else if (patch.offsetMm !== undefined) {
    const chk = validateCutPlaneParams({ offsetMm: patch.offsetMm });
    if (!chk.valid) return { error: chk.message };
    const delta = Number(patch.offsetMm) - Number(next.offsetMm || 0);
    next.offsetMm = Number(Number(patch.offsetMm).toFixed(2));
    next.origin = [
      Number((next.origin[0] + next.normal[0] * delta).toFixed(2)),
      Number((next.origin[1] + next.normal[1] * delta).toFixed(2)),
      Number((next.origin[2] + next.normal[2] * delta).toFixed(2)),
    ];
  }

  if (patch.translateDelta) {
    const [dx, dy, dz] = patch.translateDelta;
    for (const v of [dx, dy, dz]) {
      const c = validateFiniteNumber(v, "translation delta");
      if (!c.valid) return { error: c.message };
    }
    next.origin = [
      Number((next.origin[0] + Number(dx)).toFixed(2)),
      Number((next.origin[1] + Number(dy)).toFixed(2)),
      Number((next.origin[2] + Number(dz)).toFixed(2)),
    ];
    const projDelta = dx * next.normal[0] + dy * next.normal[1] + dz * next.normal[2];
    next.offsetMm = Number((Number(next.offsetMm || 0) + projDelta).toFixed(2));
  }

  if (patch.origin) {
    const chk = validateCutPlaneParams({ origin: patch.origin });
    if (!chk.valid) return { error: chk.message };
    next.origin = [Number(patch.origin[0]), Number(patch.origin[1]), Number(patch.origin[2])];
  }

  const y = patch.yawDeg !== undefined ? Number(patch.yawDeg) : patch.deltaYawDeg !== undefined ? next.yawDeg + Number(patch.deltaYawDeg) : next.yawDeg;
  const p = patch.pitchDeg !== undefined ? Number(patch.pitchDeg) : patch.deltaPitchDeg !== undefined ? next.pitchDeg + Number(patch.deltaPitchDeg) : next.pitchDeg;
  const r = patch.rollDeg !== undefined ? Number(patch.rollDeg) : patch.deltaRollDeg !== undefined ? next.rollDeg + Number(patch.deltaRollDeg) : next.rollDeg;

  const chkAll = validateCutPlaneParams({
    yawDeg: y,
    pitchDeg: p,
    rollDeg: r,
    widthMm: patch.widthMm ?? next.widthMm,
    heightMm: patch.heightMm ?? next.heightMm,
  });
  if (!chkAll.valid) return { error: chkAll.message };

  next.yawDeg = Number(y.toFixed(2));
  next.pitchDeg = Number(p.toFixed(2));
  next.rollDeg = Number(r.toFixed(2));
  next.normal = computeNormalFromYPR(next.yawDeg, next.pitchDeg, next.rollDeg);

  if (patch.widthMm !== undefined) next.widthMm = Number(Number(patch.widthMm).toFixed(1));
  if (patch.heightMm !== undefined) next.heightMm = Number(Number(patch.heightMm).toFixed(1));
  if (patch.visible !== undefined) next.visible = Boolean(patch.visible);
  if (patch.clipEnabled !== undefined) next.clipEnabled = Boolean(patch.clipEnabled);
  if (patch.targetMesh !== undefined) {
    const tm = String(patch.targetMesh).toLowerCase();
    if (!["all", "femur", "tibia", "fibula", "patella"].includes(tm)) {
      return { error: `Invalid target mesh '${patch.targetMesh}'.` };
    }
    next.targetMesh = tm;
  }
  return next;
}

/**
 * Transform a world-space plane (n . (p - p0) = 0) into a target mesh's local space using inverse WorldMatrix.
 */
export function transformPlaneWorldToLocal(planeData, meshMatrixWorld = null) {
  const n = new THREE.Vector3(...planeData.normal).normalize();
  const p0 = new THREE.Vector3(...planeData.origin);
  const threePlane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, p0);
  if (meshMatrixWorld) {
    const inv = new THREE.Matrix4().copy(meshMatrixWorld).invert();
    threePlane.applyMatrix4(inv);
  }
  return threePlane;
}

/**
 * Exact triangle-plane intersection contour extraction:
 * Evaluates n . (v - p0) on all triangles of the selected bone mesh(es), collects segment crossings,
 * returns flat segment coordinates [x1,y1,z1, x2,y2,z2, ...] and real geometric contour dimensions.
 */
export function computePlaneMeshIntersection(planeData, boneMeshes = {}, meshMatrices = {}) {
  if (!planeData || !planeData.origin || !planeData.normal) {
    return { intersecting: false, segmentCount: 0, positions: [], contourDims: null, reason: "Invalid plane definition." };
  }
  const target = planeData.targetMesh || "all";
  const targets = target === "all" ? Object.keys(boneMeshes || {}) : [target];

  const segments = [];
  const cMin = [Infinity, Infinity, Infinity];
  const cMax = [-Infinity, -Infinity, -Infinity];
  const hitBones = [];
  let perimeterMm = 0;

  const p0World = new THREE.Vector3(...planeData.origin);
  const nWorld = new THREE.Vector3(...planeData.normal).normalize();
  const worldPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(nWorld, p0World);

  const trackPt = (p) => {
    if (p.x < cMin[0]) cMin[0] = p.x;
    if (p.y < cMin[1]) cMin[1] = p.y;
    if (p.z < cMin[2]) cMin[2] = p.z;
    if (p.x > cMax[0]) cMax[0] = p.x;
    if (p.y > cMax[1]) cMax[1] = p.y;
    if (p.z > cMax[2]) cMax[2] = p.z;
  };

  for (const boneName of targets) {
    const mesh = boneMeshes?.[boneName];
    if (!mesh?.vertices?.length || !mesh?.indices?.length) continue;

    // Transform plane into mesh local space if a mesh matrix is supplied
    const matWorld = meshMatrices?.[boneName] || null;
    const localPlane = matWorld ? transformPlaneWorldToLocal(planeData, matWorld) : worldPlane;
    const verts = mesh.vertices;
    const idx = mesh.indices;
    let boneHits = 0;

    for (let i = 0; i < idx.length; i += 3) {
      const ia = idx[i] * 3;
      const ib = idx[i + 1] * 3;
      const ic = idx[i + 2] * 3;
      const ax = verts[ia], ay = verts[ia + 1], az = verts[ia + 2];
      const bx = verts[ib], by = verts[ib + 1], bz = verts[ib + 2];
      const cx = verts[ic], cy = verts[ic + 1], cz = verts[ic + 2];

      const da = localPlane.normal.x * ax + localPlane.normal.y * ay + localPlane.normal.z * az + localPlane.constant;
      const db = localPlane.normal.x * bx + localPlane.normal.y * by + localPlane.normal.z * bz + localPlane.constant;
      const dc = localPlane.normal.x * cx + localPlane.normal.y * cy + localPlane.normal.z * cz + localPlane.constant;

      const crossings = [];
      const checkEdge = (x1, y1, z1, d1, x2, y2, z2, d2) => {
        if ((d1 >= 0 && d2 < 0) || (d1 < 0 && d2 >= 0)) {
          const denom = d1 - d2;
          const t = Math.abs(denom) > 1e-8 ? d1 / denom : 0.5;
          const pt = new THREE.Vector3(x1 + t * (x2 - x1), y1 + t * (y2 - y1), z1 + t * (z2 - z1));
          if (matWorld) pt.applyMatrix4(matWorld);
          crossings.push(pt);
        }
      };
      checkEdge(ax, ay, az, da, bx, by, bz, db);
      checkEdge(bx, by, bz, db, cx, cy, cz, dc);
      checkEdge(cx, cy, cz, dc, ax, ay, az, da);

      if (crossings.length >= 2) {
        const p1 = crossings[0];
        const p2 = crossings[1];
        const segLen = p1.distanceTo(p2);
        if (segLen > 1e-4) {
          segments.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
          trackPt(p1);
          trackPt(p2);
          perimeterMm += segLen;
          boneHits += 1;
        }
      }
    }
    if (boneHits > 0) hitBones.push(boneName);
  }

  const segCount = segments.length / 6;
  if (segCount === 0 || !Number.isFinite(cMin[0])) {
    return {
      intersecting: false,
      segmentCount: 0,
      positions: [],
      hitBones: [],
      contourDims: null,
      reason: "Plane does not intersect the target mesh geometry at its current position and orientation (no cut made).",
    };
  }

  const cw = Number((cMax[0] - cMin[0]).toFixed(1));
  const cd = Number((cMax[1] - cMin[1]).toFixed(1));
  const ch = Number((cMax[2] - cMin[2]).toFixed(1));
  return {
    intersecting: true,
    segmentCount: segCount,
    positions: segments,
    hitBones,
    contourDims: {
      spanXMm: cw,
      spanYMm: cd,
      spanZMm: ch,
      spanXCm: Number((cw / 10).toFixed(2)),
      spanYCm: Number((cd / 10).toFixed(2)),
      spanZCm: Number((ch / 10).toFixed(2)),
      perimeterMm: Number(perimeterMm.toFixed(1)),
      perimeterCm: Number((perimeterMm / 10).toFixed(2)),
    },
    reason: null,
  };
}

export function computePlaneLandmarkDistances(planeData, landmarks = []) {
  if (!planeData || !landmarks?.length) return [];
  const p0 = new THREE.Vector3(...planeData.origin);
  const n = new THREE.Vector3(...planeData.normal).normalize();
  return landmarks.map((lm) => {
    const dMm = n.dot(new THREE.Vector3(lm.x, lm.y, lm.z).sub(p0));
    return {
      code: lm.code,
      name: lm.name,
      signedDistanceMm: Number(dMm.toFixed(1)),
      absDistanceMm: Number(Math.abs(dMm).toFixed(1)),
      absDistanceCm: Number((Math.abs(dMm) / 10).toFixed(2)),
    };
  });
}

export function buildPlaneDimensionReport(planeData, intersection, landmarks = []) {
  if (!planeData) return null;
  const lmDists = computePlaneLandmarkDistances(planeData, landmarks);
  return {
    planeId: planeData.id,
    planeName: planeData.name,
    targetMesh: planeData.targetMesh,
    coordinateSystem: planeData.coordinateSystem,
    rotationOrder: planeData.rotationOrder,
    previewStatus: intersection?.intersecting
      ? `Intersecting (${intersection.segmentCount} segments on ${intersection.hitBones.join(", ")}) — Illustrative preview only`
      : "No intersection with target mesh (preview plane only)",
    originMm: planeData.origin,
    originCm: planeData.origin.map((v) => Number((v / 10).toFixed(2))),
    normal: planeData.normal,
    yawDeg: planeData.yawDeg,
    pitchDeg: planeData.pitchDeg,
    rollDeg: planeData.rollDeg,
    offsetMm: planeData.offsetMm,
    offsetCm: Number((planeData.offsetMm / 10).toFixed(2)),
    widthMm: planeData.widthMm,
    widthCm: Number((planeData.widthMm / 10).toFixed(2)),
    heightMm: planeData.heightMm,
    heightCm: Number((planeData.heightMm / 10).toFixed(2)),
    contourDims: intersection?.contourDims || null,
    landmarkDistances: lmDists,
  };
}
