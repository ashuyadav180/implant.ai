import { describe, it, expect, vi, beforeEach } from "vitest";
import * as THREE from "three";
import { api } from "../../services/api";
import {
  applyDirectionalCutPlanes,
  buildBoneGroup,
  computeCutRemainingDimensions,
  computeMeshEnvelope,
  computePlaneOrientationQuaternion,
  disposeSceneResources,
  fitCameraToObject,
  rotateCameraOrbit,
  zoomCameraStep,
} from "../../components/viewer/KneeScene";
import { actionRegistry } from "../actionRegistry";
import { latencyMonitor } from "../latencyMonitor";
import { interpretNaturalUtterance, needsHighConfidenceRepeat, normalizeSpeech, OrthoVoice2Controller } from "../OrthoVoice";
import { workspaceContext } from "../workspaceContext";

describe("OrthoVoice 2.0 Architecture, 17 Controllers, Coreference, & Three.js Scene Integration", () => {
  beforeEach(() => {
    latencyMonitor.reset();
    actionRegistry.recentCalls.clear();
    workspaceContext.updateContext({
      activeStudyId: 1,
      reconstructionId: 10,
      subjectCode: "Subject #0142",
      kneeSide: "Left Knee",
      currentPage: "xray3d",
      cameraPreset: "iso",
      previousCameraPreset: "ap",
      selectedBone: null,
      selectedMeasurement: null,
      femurVisible: true,
      tibiaVisible: true,
      patellaVisible: true,
      fibulaVisible: true,
      cutPreview: { active: false, femoralCutMm: 9, femoralValgusDeg: 5, tibialCutMm: 8, tibialSlopeDeg: 3 },
      userRole: "doctor",
      calibrationConfirmed: false,
      calibrationSource: "Illustrative default (0.22 mm/px)",
      calibrationScale: 0.22,
      uncertaintyTier: "Moderate",
      uncertaintyCauses: ["No radiopaque calibration marker"],
      measurements: [
        { code: "KNEE_ALIGNMENT", name: "Knee Alignment", value: 177.7, unit: "°" },
        { code: "JOINT_SPACE", name: "Joint Space Estimate", value: 4.4, unit: "mm" },
      ],
      suggestions: [{ id: 1, severity: "warning", title: "Confirm magnification calibration", status: "new" }],
      implantCandidates: [{ component_id: 4, product_family: "Persona CR", size_label: "Size 4", fit_label: "Closest match", dimension_diffs: { ap_diff_mm: 0.2 } }],
    });
  });

  it("registers all 17 controller groups and exports OpenAI Realtime tool definitions", () => {
    const controllers = new Set(actionRegistry.listActions().map((a) => a.controller));
    const expected = [
      "NavigationController",
      "CameraController",
      "BoneVisibilityController",
      "DisplayController",
      "OverlayController",
      "SectionPlaneController",
      "RadiographController",
      "LandmarkController",
      "MeasurementController",
      "ReconstructionController",
      "CutPlanningPreviewController",
      "ImplantController",
      "SuggestionController",
      "ClinicianReviewController",
      "ReportController",
      "ExportController",
      "WorkspaceContextController",
    ];
    for (const c of expected) {
      expect(controllers.has(c)).toBe(true);
    }
    const defs = actionRegistry.getRealtimeToolDefinitions();
    expect(defs.length).toBeGreaterThanOrEqual(25);
    expect(defs.every((d) => d.type === "function" && d.name && d.parameters)).toBe(true);
  });

  it("executes multi-action commands, resolves conversational coreferences, and asks clarification when ambiguous", async () => {
    // Multi-action command
    const multi = interpretNaturalUtterance(
      "Switch to lateral view, hide the fibula, show the axes and display joint-space measurement"
    );
    expect(multi.steps.map((s) => s.name)).toEqual([
      "set_view_preset",
      "set_bone_visibility",
      "set_display_setting",
      "control_measurements",
    ]);

    const actions = [];
    workspaceContext.registerHandlers("Camera", {
      setViewPreset: (p) => actions.push(["preset", p]),
      rotate: (d) => actions.push(["rotate", d]),
      zoom: (d) => actions.push(["zoom", d]),
    });
    workspaceContext.registerHandlers("XRay3D", {
      setViewPreset: (p) => actions.push(["preset", p]),
      setBoneVisibility: (bone, v) => actions.push([bone, v]),
      setShowAxes: (v) => actions.push(["axes", v]),
      setActiveMeasurementCode: (c) => actions.push(["meas", c]),
      getMeasurements: () => workspaceContext.getSnapshot().measurements,
    });

    const batchRes = await actionRegistry.executeBatch(multi.steps);
    expect(batchRes.success).toBe(true);
    expect(batchRes.succeeded_count).toBe(4);
    expect(actions).toContainEqual(["preset", "lat"]);
    expect(actions).toContainEqual(["fibula", false]);
    expect(actions).toContainEqual(["axes", true]);
    expect(actions).toContainEqual(["meas", "JOINT_SPACE"]);

    // Ambiguous reference prompts clarification when no bone is selected
    workspaceContext.updateContext({ selectedBone: null, selectedMeasurement: null });
    const amb = interpretNaturalUtterance("hide that bone");
    expect(amb.clarification).toMatch(/Which bone/i);

    // Coreference resolves cleanly once selectedBone & selectedMeasurement are set
    workspaceContext.updateContext({ selectedBone: "femur", selectedMeasurement: "JOINT_SPACE" });
    const boneRes = interpretNaturalUtterance("hide that bone");
    expect(boneRes.steps[0]).toEqual({ name: "set_bone_visibility", params: { bone: "femur", visible: false } });
    expect(interpretNaturalUtterance("go back to the previous view").steps[0].params.preset).toBe("previous");
    expect(interpretNaturalUtterance("make it bigger").steps[0].params.direction).toBe("in");
    expect(interpretNaturalUtterance("read the value again").steps[0].params.code).toBe("JOINT_SPACE");
    expect(interpretNaturalUtterance("explain why it is uncertain").steps[0].params.mode).toBe("explain_uncertainty");
  });

  it("normalizes datasheet vocabulary and requires a clear transcript before mutating viewer state", () => {
    expect(normalizeSpeech("Doctor wants to show anterior posterior view")).toBe("show ap view");
    expect(normalizeSpeech("read lateral distal femoral angle")).toBe("read ldfa");
    expect(normalizeSpeech("hide the fibular bone")).toBe("hide the fibula");
    expect(interpretNaturalUtterance("please read medial proximal tibial angle").steps[0]).toEqual({
      name: "control_measurements", params: { mode: "read_one", code: "MPTA" },
    });
    expect(needsHighConfidenceRepeat("cut from bottom 3 centimetres", 0.4)).toBe(true);
    expect(needsHighConfidenceRepeat("show anterior posterior view", 0.4)).toBe(false);
    expect(needsHighConfidenceRepeat("cut from bottom 3 centimetres", 0.95)).toBe(false);
  });

  it("enforces role permissions, undo reversibility, duplicate protection, and partial batch reporting", async () => {
    workspaceContext.registerHandlers("XRay3D", {
      setViewPreset: () => workspaceContext.updateContext({ cameraPreset: "ap" }),
      setBoneVisibility: () => { throw new Error("Simulated mesh handler fault"); },
    });

    // Partial completion reporting
    const partial = await actionRegistry.executeBatch([
      { name: "set_view_preset", params: { preset: "ap" } },
      { name: "set_bone_visibility", params: { bone: "patella", visible: false } },
    ]);
    expect(partial.status).toBe("partially_completed");
    expect(partial.succeeded_count).toBe(1);
    expect(partial.failed_count).toBe(1);

    // Undo reverses reversible action
    const undoRes = await actionRegistry.undoLast();
    expect(undoRes.success).toBe(true);

    // Duplicate command guard blocks immediate double-fire
    workspaceContext.registerHandlers("XRay3D", { setShowWireframe: vi.fn() });
    const first = await actionRegistry.execute("set_display_setting", { wireframe: true });
    const dup = await actionRegistry.execute("set_display_setting", { wireframe: true });
    expect(first.success).toBe(true);
    expect(dup.error_code).toBe("DUPLICATE_COMMAND");

    // Researcher role is denied Class C review approval
    workspaceContext.updateContext({ userRole: "researcher" });
    const denied = await actionRegistry.execute("submit_case_review", { op: "signoff_reviewed" }, { confirmed: true });
    expect(denied.success).toBe(false);
    expect(denied.error_code).toBe("PERMISSION_DENIED");
  });

  it("drives real Three.js bone meshes and RAS camera transforms cleanly", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1.33, 0.1, 2000);
    const controls = { target: new THREE.Vector3(0, 0, 0), update: vi.fn(), dispose: vi.fn() };

    const simpleTri = {
      vertices: [0, 0, 0, 20, 0, 0, 0, 0, 30],
      indices: [0, 1, 2],
    };
    const bone = buildBoneGroup(simpleTri, 0xe8dec9, 0.92);
    expect(bone.group).toBeInstanceOf(THREE.Group);
    expect(bone.solidMesh).toBeInstanceOf(THREE.Mesh);
    expect(bone.wireMesh.visible).toBe(false);
    scene.add(bone.group);

    // Fit AP camera (+Y Anterior) -> verify camera.up is Standard RAS +Z
    fitCameraToObject(camera, controls, bone.group, "ap");
    expect(camera.up.z).toBe(1);
    const apPos = camera.position.clone();
    expect(apPos.y).toBeGreaterThan(controls.target.y);

    // Rotate camera 15 degrees -> coordinates must update in 3D space
    rotateCameraOrbit(camera, controls, "left", 15);
    expect(camera.position.distanceTo(apPos)).toBeGreaterThan(1);

    // Zoom in -> radial distance to target shrinks
    const beforeZoom = camera.position.distanceTo(controls.target);
    zoomCameraStep(camera, controls, "in");
    expect(camera.position.distanceTo(controls.target)).toBeLessThan(beforeZoom);

    // Verify telemetry tracks execution latency percentiles
    const t0 = performance.now();
    latencyMonitor.startTrace("tr_real", { speechEnd: t0 });
    latencyMonitor.mark("tr_real", "intentDone");
    latencyMonitor.finishTrace("tr_real", true);
    const stats = latencyMonitor.getSummary();
    expect(stats.toolCalls).toBe(1);
    expect(typeof stats.medianMs).toBe("number");

    disposeSceneResources(scene, controls, { dispose: vi.fn() });
  });

  it("handles missing measurement values honestly without inventing numbers", async () => {
    workspaceContext.updateContext({
      calibrationConfirmed: false,
      measurements: [],
    });
    const ctrl = new OrthoVoice2Controller();
    ctrl.speakFeedback = false;
    const res = await ctrl.executeText("read knee alignment");
    expect(res.results[0].message).toMatch(/not currently available/i);
  });

  it("connects via gemini_direct and executes natural conversational tool calls through actionRegistry", async () => {
    const spySess = vi.spyOn(api, "createVoiceRealtimeSession").mockResolvedValue({
      transport: "gemini_direct",
      provider: "gemini",
      session_id: "ov2-gm-test",
      model: "gemini-3.5-flash-lite",
    });
    const spyTurn = vi.spyOn(api, "sendGeminiVoiceTurn").mockResolvedValue({
      success: true,
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      function_calls: [
        { name: "set_view_preset", args: { preset: "lat" } },
        { name: "set_bone_visibility", args: { bone: "fibula", visible: false } },
      ],
      spoken_reply: "Switched to lateral view and hid fibula.",
    });
    const events = [];
    workspaceContext.registerHandlers("XRay3D", {
      setViewPreset: (p) => events.push(["preset", p]),
      setBoneVisibility: (b, v) => events.push([b, v]),
    });

    const ctrl = new OrthoVoice2Controller();
    ctrl.speakFeedback = false;
    await ctrl.startSession();
    expect(ctrl.transport).toBe("gemini_direct");

    await ctrl.executeText("please turn the model to the outer profile and remove that thin side bone");
    expect(spyTurn).toHaveBeenCalledTimes(1);
    expect(events).toContainEqual(["preset", "lat"]);
    expect(events).toContainEqual(["fibula", false]);

    spySess.mockRestore();
    spyTurn.mockRestore();
  });

  it("keeps recognized commands on the deterministic fast lane instead of asking Gemini to reinterpret them", async () => {
    const spyTurn = vi.spyOn(api, "sendGeminiVoiceTurn");
    const events = [];
    workspaceContext.registerHandlers("XRay3D", {
      setViewPreset: (preset) => events.push(preset),
    });
    const ctrl = new OrthoVoice2Controller();
    ctrl.transport = "gemini_direct";
    ctrl.speakFeedback = false;

    await ctrl.executeText("show AP view and explain something unrelated");

    expect(events).toContain("ap");
    expect(spyTurn).not.toHaveBeenCalled();
    spyTurn.mockRestore();
  });

  it("cuts 3D bone meshes from left/bottom cm directions and reports all dimensions in detail", async () => {
    const parsed = interpretNaturalUtterance("cut it from left from bottm 3 c m and in detail alll dimensuions and all");
    expect(parsed.unresolved).toEqual([]);
    expect(parsed.steps[0]).toEqual({ name: "createCutPlane", params: { direction: "left", offset_mm: 0 } });
    expect(parsed.steps[1]).toEqual({ direction: "bottom", offset_mm: 30 } ? { name: "createCutPlane", params: { direction: "bottom", offset_mm: 30 } } : {});
    expect(parsed.steps[2]).toEqual({ name: "getCutPlaneDimensions", params: {} });

    const env = computeMeshEnvelope({
      femur: { vertices: [-40, -30, 10, 40, 30, 110] },
      tibia: { vertices: [-38, -28, -100, 38, 28, 5] },
    });
    expect(env.widthMm).toBe(80);
    expect(env.depthMm).toBe(60);
    expect(env.heightMm).toBe(210);

    const planes = {
      left: new THREE.Plane(),
      right: new THREE.Plane(),
      bottom: new THREE.Plane(),
      top: new THREE.Plane(),
      front: new THREE.Plane(),
      back: new THREE.Plane(),
    };
    applyDirectionalCutPlanes(planes, env, { leftMm: 15, bottomMm: 30 });
    expect(planes.left.distanceToPoint(new THREE.Vector3(-35, 0, 0))).toBeLessThan(0);
    expect(planes.left.distanceToPoint(new THREE.Vector3(0, 0, 0))).toBeGreaterThan(0);
    expect(planes.bottom.distanceToPoint(new THREE.Vector3(0, 0, -90))).toBeLessThan(0);
    expect(planes.bottom.distanceToPoint(new THREE.Vector3(0, 0, 0))).toBeGreaterThan(0);

    const rem = computeCutRemainingDimensions(env, { leftMm: 15, bottomMm: 30 });
    expect(rem.remaining.widthMm).toBe(65);
    expect(rem.remaining.heightMm).toBe(180);
    expect(rem.remaining.heightCm).toBe(18);
  });

  it("supports arbitrary-angle oblique cuts, asks clarification on bare angles, and aligns guide quaternions accurately", async () => {
    const bareAngle = interpretNaturalUtterance("cut at 30 degrees");
    expect(bareAngle.clarification).toMatch(/Which reference axis/i);

    const obliqueParsed = interpretNaturalUtterance("make an oblique cut yaw 45 pitch 30");
    expect(obliqueParsed.steps[0].name).toBe("createCutPlane");
    expect(obliqueParsed.steps[0].params).toMatchObject({ direction: "oblique", yaw_deg: 45, pitch_deg: 30 });

    const angledLeft = interpretNaturalUtterance("cut from the left by 2 cm, tilted 15 degrees");
    expect(angledLeft.steps[0].params).toMatchObject({ direction: "left", offset_mm: 20, tilt_deg: 15 });

    const env = computeMeshEnvelope({ femur: { vertices: [-40, -30, -100, 40, 30, 100] } });
    const planes = {
      left: new THREE.Plane(),
      right: new THREE.Plane(),
      bottom: new THREE.Plane(),
      top: new THREE.Plane(),
      front: new THREE.Plane(),
      back: new THREE.Plane(),
      oblique: new THREE.Plane(),
    };
    const guides = applyDirectionalCutPlanes(planes, env, {
      leftMm: 20,
      coronalDeg: 15,
      obliqueActive: true,
      obliqueYawDeg: 35,
      obliquePitchDeg: 30,
      obliqueOffsetMm: 5,
    });
    expect(guides.length).toBe(2);
    guides.forEach((g) => {
      const q = computePlaneOrientationQuaternion(g.normal);
      const rotatedZ = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      expect(rotatedZ.distanceTo(g.normal)).toBeLessThan(1e-5);
    });
  });
});
