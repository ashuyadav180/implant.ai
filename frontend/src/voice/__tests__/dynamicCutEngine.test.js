import { describe, it, expect, beforeEach } from "vitest";
import * as THREE from "three";
import {
  buildDynamicCutPlane,
  buildPlaneDimensionReport,
  computeNormalFromYPR,
  computePlaneMeshIntersection,
  resolveDirectionSpec,
  transformPlaneWorldToLocal,
  updatePlaneTransform,
} from "../../geometry/cutPlaneEngine";
import { actionRegistry } from "../actionRegistry";
import { OrthoVoice2Controller } from "../OrthoVoice";
import { workspaceContext } from "../workspaceContext";

// Build a watertight indexed box mesh representing a simplified 80x60x160 mm femur
function makeBoxBoneMesh(w = 80, d = 60, h = 160) {
  const geom = new THREE.BoxGeometry(w, d, h);
  const pos = geom.attributes.position.array;
  const idx = geom.index.array;
  return { vertices: Array.from(pos), indices: Array.from(idx) };
}

function createSharedHarness(kneeSide = "Left Knee") {
  const femurMesh = makeBoxBoneMesh(80, 60, 160);
  const origVerts = [...femurMesh.vertices];
  const env = { min: { x: -40, y: -30, z: -80 }, max: { x: 40, y: 30, z: 80 }, widthMm: 80, depthMm: 60, heightMm: 160 };
  const landmarks = [
    { code: "FDC", name: "Femoral Distal Center", x: 0, y: 0, z: 0 },
    { code: "MFC", name: "Medial Condyle", x: 35, y: 0, z: 2 },
  ];

  let planes = [];
  let selectedId = null;
  let undoStack = [];
  let redoStack = [];
  let dimsShown = false;

  const commit = (nextPlanes, nextSel, recordUndo = true) => {
    if (recordUndo) {
      undoStack.push({ planes: planes.map((p) => ({ ...p, origin: [...p.origin], normal: [...p.normal] })), selectedId });
      redoStack = [];
    }
    planes = nextPlanes;
    selectedId = nextSel;
    workspaceContext.updateContext({ dynamicCutPlanes: planes, selectedCutPlaneId: selectedId });
  };

  const resolveRef = (ref) => {
    if (!planes.length) return null;
    if (typeof ref === "number" || /^\d+$/.test(String(ref || ""))) return planes[Number(ref) - 1] || null;
    if (ref === "first" || ref === "1") return planes[0] || null;
    if (ref === "second" || ref === "2") return planes[1] || null;
    if (ref) return planes.find((p) => p.id === ref) || null;
    return planes.find((p) => p.id === selectedId) || planes[0];
  };

  const handlers = {
    createDynamicPlane: (opts = {}) => {
      const pl = buildDynamicCutPlane({ index: planes.length, envelope: env, kneeSide, ...opts });
      if (pl.error || pl.clarification) return pl;
      commit([...planes, pl], pl.id, true);
      return { plane: pl, intersection: computePlaneMeshIntersection(pl, { femur: femurMesh }) };
    },
    updateDynamicPlane: (ref, patch = {}) => {
      const t = resolveRef(ref);
      if (!t) return { error: "Plane not found" };
      const u = updatePlaneTransform(t, patch, env, kneeSide);
      if (u.error || u.clarification) return u;
      commit(planes.map((p) => (p.id === t.id ? u : p)), u.id, true);
      return { plane: u, intersection: computePlaneMeshIntersection(u, { femur: femurMesh }) };
    },
    duplicateDynamicPlane: (ref, sep = 15) => {
      const src = resolveRef(ref);
      if (!src) return { error: "No source plane" };
      const nextOrigin = [src.origin[0] + src.normal[0] * sep, src.origin[1] + src.normal[1] * sep, src.origin[2] + src.normal[2] * sep];
      const dup = buildDynamicCutPlane({
        index: planes.length,
        direction: src.direction,
        origin: nextOrigin,
        offsetMm: src.offsetMm + sep,
        yawDeg: src.yawDeg,
        pitchDeg: src.pitchDeg,
        rollDeg: src.rollDeg,
        widthMm: src.widthMm,
        heightMm: src.heightMm,
        targetMesh: src.targetMesh,
        envelope: env,
        kneeSide,
      });
      commit([...planes, dup], dup.id, true);
      return { plane: dup, intersection: computePlaneMeshIntersection(dup, { femur: femurMesh }) };
    },
    removeDynamicPlane: (ref) => {
      const t = resolveRef(ref);
      if (!t) return { error: "Plane not found" };
      const next = planes.filter((p) => p.id !== t.id);
      commit(next, next[0]?.id || null, true);
      return { removedId: t.id, remainingCount: next.length };
    },
    resetDynamicPlanes: () => {
      commit([], null, true);
      dimsShown = false;
      return { reset: true, planeCount: 0 };
    },
    undoDynamicPlanes: () => {
      if (!undoStack.length) return false;
      const prev = undoStack.pop();
      redoStack.push({ planes, selectedId });
      commit(prev.planes, prev.selectedId, false);
      return true;
    },
    redoDynamicPlanes: () => {
      if (!redoStack.length) return false;
      const nxt = redoStack.pop();
      undoStack.push({ planes, selectedId });
      commit(nxt.planes, nxt.selectedId, false);
      return true;
    },
    selectDynamicPlane: (ref) => {
      const t = resolveRef(ref);
      if (!t) return null;
      commit(planes, t.id, false);
      return t;
    },
    getDynamicPlanes: () => planes,
    getPlaneDimensionReport: (ref) => {
      const t = resolveRef(ref);
      if (!t) return null;
      return buildPlaneDimensionReport(t, computePlaneMeshIntersection(t, { femur: femurMesh }), landmarks);
    },
    previewPlaneIntersection: (ref) => {
      const t = resolveRef(ref);
      return t ? computePlaneMeshIntersection(t, { femur: femurMesh }) : { intersecting: false };
    },
    setShowDetailedDimensions: (v) => { dimsShown = Boolean(v); },
    getDetailedDimensions: () => ({
      original: { widthMm: 80, depthMm: 60, heightMm: 160, widthCm: 8, depthCm: 6, heightCm: 16 },
      planes,
    }),
  };

  workspaceContext.registerHandlers("XRay3D", handlers);
  workspaceContext.updateContext({
    kneeSide,
    dynamicCutPlanes: [],
    selectedCutPlaneId: null,
    meshDimensions: { original: { widthMm: 80, depthMm: 60, heightMm: 160 } },
  });
  return { handlers, femurMesh, origVerts, env, isDimsShown: () => dimsShown };
}

describe("Dynamic 3D Cutting Engine (Mathematics, Intersections, Validation & All 14 Commands)", () => {
  beforeEach(() => {
    actionRegistry.recentCalls.clear();
    actionRegistry.undoStack = [];
  });

  it("computes normalized ZYX normals, resolves laterality-aware directions, transforms world-to-local, and detects empty/valid intersections", () => {
    const n = computeNormalFromYPR(45, 30, -20);
    const len = Math.hypot(n[0], n[1], n[2]);
    expect(len).toBeCloseTo(1.0, 5);

    const env = { min: { x: -40, y: -30, z: -80 }, max: { x: 40, y: 30, z: 80 }, widthMm: 80, depthMm: 60, heightMm: 160 };
    // Laterality resolution: Left Knee medial is +X (Right), Right Knee medial is -X (Left)
    expect(resolveDirectionSpec("medial", env, "Left Knee").canonical).toBe("right");
    expect(resolveDirectionSpec("medial", env, "Right Knee").canonical).toBe("left");
    expect(resolveDirectionSpec("medial", env, "").clarification).toMatch(/laterality/i);

    // Non-finite and out-of-range checks reject without silent clamping
    const badNum = buildDynamicCutPlane({ origin: [NaN, 0, 0], envelope: env });
    expect(badNum.error).toMatch(/non-finite/i);
    const badWidth = buildDynamicCutPlane({ widthMm: 999, envelope: env });
    expect(badWidth.error).toMatch(/must be within/i);
    const badMesh = buildDynamicCutPlane({ targetMesh: "clavicle", envelope: env });
    expect(badMesh.error).toMatch(/Invalid target mesh/i);

    // Plane intersecting a rotated/translated bone mesh
    const mesh = makeBoxBoneMesh(80, 60, 160);
    const mat = new THREE.Matrix4().makeTranslation(0, 0, 20);
    const plHit = buildDynamicCutPlane({ direction: "horizontal", origin: [0, 0, 20], envelope: env });
    const hitRes = computePlaneMeshIntersection(plHit, { femur: mesh }, { femur: mat });
    expect(hitRes.intersecting).toBe(true);
    expect(hitRes.segmentCount).toBeGreaterThanOrEqual(8);
    expect(hitRes.contourDims.spanXMm).toBeCloseTo(80, 1);
    expect(hitRes.contourDims.spanYMm).toBeCloseTo(60, 1);

    // Empty intersection outside mesh bounds reports honestly
    const plMiss = buildDynamicCutPlane({ direction: "horizontal", origin: [0, 0, 240], envelope: env });
    const missRes = computePlaneMeshIntersection(plMiss, { femur: mesh });
    expect(missRes.intersecting).toBe(false);
    expect(missRes.reason).toMatch(/does not intersect/i);

    // Local transform check
    const localPl = transformPlaneWorldToLocal(plHit, mat);
    expect(localPl.distanceToPoint(new THREE.Vector3(0, 0, 0))).toBeCloseTo(0, 4);
  });

  it("executes all 14 dynamic voice commands independently, preserving other planes & original mesh", async () => {
    const h = createSharedHarness("Left Knee");
    const ctrl = new OrthoVoice2Controller();
    ctrl.speakFeedback = false;

    // 1. Cut from left 20 mm
    await ctrl.executeText("Cut from left 20 mm.");
    let planes = h.handlers.getDynamicPlanes();
    expect(planes.length).toBe(1);
    expect(planes[0].origin[0]).toBeCloseTo(-20, 1); // min.x(-40) + 20 = -20
    expect(h.handlers.previewPlaneIntersection(planes[0].id).intersecting).toBe(true);

    // 2. Cut from right 35 mm (adds 2nd independent plane without mutating 1st)
    await ctrl.executeText("Cut from right 35 mm.");
    planes = h.handlers.getDynamicPlanes();
    expect(planes.length).toBe(2);
    expect(planes[0].origin[0]).toBeCloseTo(-20, 1);
    expect(planes[1].origin[0]).toBeCloseTo(5, 1); // max.x(40) - 35 = 5

    // 3. Cut from bottom 30 mm
    await ctrl.executeText("Cut from bottom 30 mm.");
    planes = h.handlers.getDynamicPlanes();
    expect(planes.length).toBe(3);
    expect(planes[2].origin[2]).toBeCloseTo(-50, 1); // min.z(-80) + 30 = -50

    // 4. Horizontal cut
    await ctrl.executeText("Make a horizontal cut.");
    planes = h.handlers.getDynamicPlanes();
    expect(planes[3].normal).toEqual([0, 0, 1]);

    // 5. Vertical cut
    await ctrl.executeText("Make a vertical cut.");
    planes = h.handlers.getDynamicPlanes();
    expect(Math.abs(planes[4].normal[0])).toBeCloseTo(1, 5);

    // 6. Oblique cut yaw 45 pitch 30
    await ctrl.executeText("Make an oblique cut yaw 45 pitch 30.");
    planes = h.handlers.getDynamicPlanes();
    const obliqueIdx = planes.length - 1;
    expect(planes[obliqueIdx].yawDeg).toBe(45);
    expect(planes[obliqueIdx].pitchDeg).toBe(30);
    expect(planes[obliqueIdx].normal).toEqual(computeNormalFromYPR(45, 30, 0));

    // 7. Rotate existing plane roll 20 degrees (preserves position!)
    const posBeforeRot = [...planes[obliqueIdx].origin];
    await ctrl.executeText("Rotate the existing plane roll 20 degrees.");
    planes = h.handlers.getDynamicPlanes();
    expect(planes[obliqueIdx].rollDeg).toBe(20);
    expect(planes[obliqueIdx].origin).toEqual(posBeforeRot);

    // 8. Move plane 10 mm anteriorly (preserves orientation!)
    const yBeforeMove = planes[obliqueIdx].origin[1];
    await ctrl.executeText("Move the plane 10 mm anteriorly.");
    planes = h.handlers.getDynamicPlanes();
    expect(planes[obliqueIdx].origin[1]).toBeCloseTo(yBeforeMove + 10, 1);
    expect(planes[obliqueIdx].rollDeg).toBe(20);

    // 9. Increase plane width to 80 mm
    await ctrl.executeText("Increase plane width to 80 mm.");
    planes = h.handlers.getDynamicPlanes();
    expect(planes[obliqueIdx].widthMm).toBe(80);

    // 10. Create another plane 15 mm away
    const beforeDup = planes.length;
    await ctrl.executeText("Create another plane 15 mm away.");
    planes = h.handlers.getDynamicPlanes();
    expect(planes.length).toBe(beforeDup + 1);

    // 11. Show all plane dimensions
    const dimRes = await ctrl.executeText("Show all plane dimensions.");
    expect(dimRes.success).toBe(true);
    expect(h.isDimsShown()).toBe(true);

    // 12. Hide the second plane (leaves 1st and others untouched)
    await ctrl.executeText("Hide the second plane.");
    planes = h.handlers.getDynamicPlanes();
    expect(planes[1].visible).toBe(false);
    expect(planes[0].visible).toBe(true);

    // 13. Remove the first plane
    const firstId = planes[0].id;
    await ctrl.executeText("Remove the first plane.");
    planes = h.handlers.getDynamicPlanes();
    expect(planes.some((p) => p.id === firstId)).toBe(false);

    // 14. Reset all cuts restores zero planes and hides dimension panel; original mesh intact
    await ctrl.executeText("Reset all cuts.");
    expect(h.handlers.getDynamicPlanes().length).toBe(0);
    expect(h.isDimsShown()).toBe(false);
    expect(h.femurMesh.vertices).toEqual(h.origVerts);
  });

  it("handles parallel planes, negative angles, undo/redo, and repeated commands cleanly", async () => {
    const h = createSharedHarness("Right Knee");
    const ctrl = new OrthoVoice2Controller();
    ctrl.speakFeedback = false;

    await ctrl.executeText("Create two parallel cutting planes separated by 10 mm.");
    let planes = h.handlers.getDynamicPlanes();
    expect(planes.length).toBe(2);
    expect(Math.abs(planes[1].origin[2] - planes[0].origin[2])).toBeCloseTo(10, 1);

    // Negative rotation + undo/redo
    await ctrl.executeText("Rotate the existing plane roll -25 degrees.");
    expect(h.handlers.getDynamicPlanes()[1].rollDeg).toBe(-25);

    expect(h.handlers.undoDynamicPlanes()).toBe(true);
    expect(h.handlers.getDynamicPlanes()[1].rollDeg).toBe(0);

    expect(h.handlers.redoDynamicPlanes()).toBe(true);
    expect(h.handlers.getDynamicPlanes()[1].rollDeg).toBe(-25);
  });
});
