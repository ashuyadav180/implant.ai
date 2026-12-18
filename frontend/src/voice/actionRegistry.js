/**
 * Universal Application Function Registry & 17 Controller Groups for OrthoVoice 2.0.
 * Enforces permission checks (Class A/B/C), schema/bound validation, confirmation gates,
 * state verification, duplicate protection, undo history, and structured ActionResult payloads.
 */
import { ILLUSTRATIVE_PREVIEW_BOUNDS } from "../config/clinicalConfig";
import { api } from "../services/api";
import { latencyMonitor } from "./latencyMonitor";
import { workspaceContext } from "./workspaceContext";

function makeExecId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? `ov-${crypto.randomUUID().slice(0, 8)}`
    : `ov-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function makeResult({
  success,
  action,
  actionClass = "A",
  requestedState = null,
  actualState = null,
  message = "",
  executionId = makeExecId(),
  reversible = false,
  auditLogged = false,
  status = success ? "completed" : "failed",
  proposedChange = null,
  errorCode = null,
}) {
  return {
    success,
    status,
    action,
    action_class: actionClass,
    requested_state: requestedState,
    actual_state: actualState,
    message,
    execution_id: executionId,
    reversible,
    audit_logged: auditLogged,
    proposed_change: proposedChange,
    error_code: errorCode,
  };
}

class ActionRegistry {
  constructor() {
    this.actions = new Map();
    this.undoStack = [];
    this.history = [];
    this.recentCalls = new Map(); // duplicate command guard
    this.listeners = new Set();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit() {
    const payload = { history: this.history.slice(0, 30), undoCount: this.undoStack.length };
    this.listeners.forEach((fn) => fn(payload));
  }

  register(spec) {
    this.actions.set(spec.name, spec);
  }

  listActions() {
    return Array.from(this.actions.values());
  }

  /**
   * Compact, clean function tool definitions for OpenAI Realtime API `session.update` / `client_secrets`.
   */
  getRealtimeToolDefinitions() {
    return this.listActions().map((a) => ({
      type: "function",
      name: a.name,
      description: `${a.controller}: ${a.description}`,
      parameters: a.parametersSchema,
    }));
  }

  async execute(name, params = {}, opts = {}) {
    const executionId = opts.executionId || makeExecId();
    latencyMonitor.startTrace(executionId, opts.timingMarks);
    const spec = this.actions.get(name);
    if (!spec) {
      latencyMonitor.finishTrace(executionId, false);
      return makeResult({
        success: false,
        action: name,
        message: `Action '${name}' is not registered in OrthoVoice.`,
        executionId,
        errorCode: "UNREGISTERED_ACTION",
      });
    }

    // Duplicate command guard within 450ms window unless forced or confirmed
    const dedupKey = `${name}:${JSON.stringify(params || {})}`;
    const prevTs = this.recentCalls.get(dedupKey);
    const now = Date.now();
    if (!opts.force && !opts.confirmed && prevTs && now - prevTs < 450) {
      latencyMonitor.finishTrace(executionId, false);
      return makeResult({
        success: false,
        action: name,
        actionClass: spec.class,
        message: `Duplicate command '${name}' ignored within debounce window.`,
        executionId,
        errorCode: "DUPLICATE_COMMAND",
      });
    }
    this.recentCalls.set(dedupKey, now);

    // Role permission check
    const ctx = workspaceContext.getSnapshot();
    const userRole = opts.userRole || ctx.userRole || "researcher";
    if (spec.permissions?.length && !spec.permissions.includes(userRole) && !spec.permissions.includes("all")) {
      latencyMonitor.finishTrace(executionId, false);
      return makeResult({
        success: false,
        action: name,
        actionClass: spec.class,
        message: `Permission denied: '${name}' requires role ${spec.permissions.join(" or ")} (current: ${userRole}).`,
        executionId,
        errorCode: "PERMISSION_DENIED",
      });
    }

    // Validate parameters strictly
    if (spec.validate) {
      const valRes = spec.validate(params, ctx);
      if (valRes && valRes.valid === false) {
        latencyMonitor.finishTrace(executionId, false);
        return makeResult({
          success: false,
          action: name,
          actionClass: spec.class,
          requestedState: params,
          message: valRes.message || "Invalid parameters.",
          executionId,
          errorCode: "VALIDATION_ERROR",
        });
      }
    }
    latencyMonitor.mark(executionId, "validationDone");

    // Confirmation gate for Class B / Class C actions
    if (spec.requiresConfirmation && !opts.confirmed) {
      latencyMonitor.finishTrace(executionId, false);
      const summary = spec.describeConfirmation
        ? spec.describeConfirmation(params, ctx)
        : `Confirm ${spec.controller}.${name}`;
      return makeResult({
        success: false,
        status: "confirmation_required",
        action: name,
        actionClass: spec.class,
        requestedState: params,
        message: `${summary} Requires explicit action confirmation.`,
        executionId,
        proposedChange: { action: name, actionClass: spec.class, params, summary },
      });
    }

    // Execute handler
    latencyMonitor.mark(executionId, "execStart");
    let execOut;
    try {
      execOut = await spec.execute(params, { ctx, executionId, confirmed: Boolean(opts.confirmed), reason: opts.reason || "", transport: opts.transport || "local" });
    } catch (err) {
      latencyMonitor.finishTrace(executionId, false);
      const failRes = makeResult({
        success: false,
        action: name,
        actionClass: spec.class,
        requestedState: params,
        message: err?.message || `Failed executing '${name}'.`,
        executionId,
        errorCode: "EXECUTION_ERROR",
      });
      this._recordHistory(failRes);
      return failRes;
    }
    latencyMonitor.mark(executionId, "execDone");

    if (execOut?.success === false) {
      latencyMonitor.finishTrace(executionId, false);
      const res = makeResult({
        success: false,
        status: execOut.status || "failed",
        action: name,
        actionClass: spec.class,
        requestedState: params,
        actualState: execOut.actual_state ?? null,
        message: execOut.message || `Action '${name}' could not complete.`,
        executionId,
        errorCode: execOut.error_code || "HANDLER_REJECTED",
      });
      this._recordHistory(res);
      return res;
    }

    // Verify result state
    let actualState = execOut?.actual_state ?? params;
    let verified = true;
    if (spec.verify) {
      const v = spec.verify(params, execOut, workspaceContext.getSnapshot());
      verified = v?.ok !== false;
      if (v?.actualState !== undefined) actualState = v.actualState;
    }

    const finalRes = makeResult({
      success: verified,
      action: name,
      actionClass: spec.class,
      requestedState: params,
      actualState,
      message: execOut?.message || (verified ? `${name} completed.` : `${name} state verification mismatch.`),
      executionId,
      reversible: Boolean(spec.reversible && execOut?.undoData),
      auditLogged: Boolean(execOut?.audit_logged),
    });

    if (finalRes.success && spec.reversible && execOut?.undoData) {
      this.undoStack.push({ action: name, undo: spec.undo, undoData: execOut.undoData, executionId });
    }

    latencyMonitor.finishTrace(executionId, finalRes.success);
    this._recordHistory(finalRes);

    // Non-blocking telemetry audit log (no raw audio or PHI)
    if (opts.auditToBackend !== false && typeof window !== "undefined" && localStorage.getItem("orthointel_token")) {
      api
        .auditVoiceAction({
          execution_id: executionId,
          action: name,
          action_class: spec.class,
          success: finalRes.success,
          message: finalRes.message,
          latency_ms: latencyMonitor.getSummary().lastLatencyMs,
          transport: opts.transport || "local_fallback",
          session_id: opts.sessionId || "",
        })
        .catch(() => {});
    }

    return finalRes;
  }

  async executeBatch(steps = [], opts = {}) {
    const results = [];
    for (const step of steps) {
      const r = await this.execute(step.name, step.params || {}, opts);
      results.push(r);
      if (r.status === "confirmation_required") {
        // Stop remaining gated chain when explicit confirmation is pending
        break;
      }
    }
    const okCount = results.filter((r) => r.success).length;
    const failCount = results.filter((r) => !r.success).length;
    const status =
      okCount === steps.length
        ? "completed"
        : okCount > 0
        ? "partially_completed"
        : results.some((r) => r.status === "confirmation_required")
        ? "confirmation_required"
        : "failed";
    return {
      status,
      success: okCount === steps.length,
      succeeded_count: okCount,
      failed_count: failCount,
      total_count: steps.length,
      results,
      message:
        status === "completed"
          ? results.map((r) => r.message).join(" ")
          : status === "partially_completed"
          ? `Completed ${okCount} of ${steps.length} actions: ${results.map((r) => `${r.action}: ${r.success ? "OK" : r.message}`).join("; ")}`
          : results[results.length - 1]?.message || "Batch execution failed.",
    };
  }

  async undoLast() {
    const item = this.undoStack.pop();
    if (!item || !item.undo) {
      return makeResult({ success: false, action: "undo_last_action", message: "Nothing reversible to undo." });
    }
    const out = await item.undo(item.undoData);
    const res = makeResult({
      success: out?.success !== false,
      action: `undo:${item.action}`,
      message: out?.message || `Reverted ${item.action}.`,
    });
    this._recordHistory(res);
    this._emit();
    return res;
  }

  _recordHistory(res) {
    this.history = [{ ...res, timestamp: new Date().toISOString() }, ...this.history].slice(0, 40);
    this._emit();
  }
}

export const actionRegistry = new ActionRegistry();

// Helper to ensure an active handler group exists
function requireHandler(groupName, friendlyPage) {
  const h = workspaceContext.getHandler(groupName);
  if (!h) throw new Error(`Please open ${friendlyPage} first to use that control.`);
  return h;
}

/* =========================================================================
   REGISTER ALL 17 CONTROLLER GROUPS
   ========================================================================= */

// 1. NavigationController
actionRegistry.register({
  name: "navigate_page",
  controller: "NavigationController",
  class: "A",
  description: "Navigate to overview, xray3d, implants, movement, recovery, or governance.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: { tab: { type: "string", enum: ["overview", "xray3d", "implants", "movement", "recovery", "governance"] } },
    required: ["tab"],
  },
  execute: ({ tab }) => {
    const h = requireHandler("NavigationController", "Workspace");
    const prev = workspaceContext.getSnapshot().currentPage;
    h.setActiveTab(tab);
    workspaceContext.updateContext({ currentPage: tab });
    return { actual_state: tab, message: `Opened ${tab} workspace.`, undoData: { prev, setActiveTab: h.setActiveTab } };
  },
  undo: ({ prev, setActiveTab }) => {
    setActiveTab(prev);
    workspaceContext.updateContext({ currentPage: prev });
    return { message: `Returned to ${prev}.` };
  },
});

actionRegistry.register({
  name: "open_study",
  controller: "NavigationController",
  class: "A",
  description: "Switch active research subject or imaging study series.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: false,
  parametersSchema: {
    type: "object",
    properties: { subject_id: { type: "integer" }, reconstruction_id: { type: "integer" } },
  },
  execute: ({ subject_id, reconstruction_id }) => {
    const nav = requireHandler("NavigationController", "Workspace");
    if (subject_id) {
      nav.setActiveSubjectId(subject_id);
      return { actual_state: { subject_id }, message: `Switched active subject #${subject_id}.` };
    }
    const vh = workspaceContext.getHandler("XRay3D");
    if (reconstruction_id && vh?.loadData) {
      vh.loadData(reconstruction_id);
      return { actual_state: { reconstruction_id }, message: `Loaded study reconstruction #${reconstruction_id}.` };
    }
    return { success: false, message: "Specify a valid subject ID or study reconstruction ID." };
  },
});

// 2. CameraController
actionRegistry.register({
  name: "set_view_preset",
  controller: "CameraController",
  class: "A",
  description: "Set 3D knee view preset (ap, lat, iso, or previous).",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: { type: "object", properties: { preset: { type: "string", enum: ["ap", "lat", "iso", "previous"] } }, required: ["preset"] },
  execute: ({ preset }) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const snap = workspaceContext.getSnapshot();
    const target = preset === "previous" ? snap.previousCameraPreset || "iso" : preset;
    const prev = snap.cameraPreset;
    h.setViewPreset(target);
    workspaceContext.updateContext({ cameraPreset: target });
    const label = target === "ap" ? "AP view" : target === "lat" ? "Lateral view" : "3/4 view";
    return { actual_state: target, message: `${label} activated.`, undoData: { prev, setViewPreset: h.setViewPreset } };
  },
  undo: ({ prev, setViewPreset }) => {
    setViewPreset(prev);
    workspaceContext.updateContext({ cameraPreset: prev });
    return { message: `Restored ${prev} view.` };
  },
});

actionRegistry.register({
  name: "rotate_camera",
  controller: "CameraController",
  class: "A",
  description: "Orbit 3D knee camera left, right, up, or down by specified degrees.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: { direction: { type: "string", enum: ["left", "right", "up", "down"] }, degrees: { type: "number" } },
    required: ["direction"],
  },
  execute: ({ direction, degrees = 15 }) => {
    const cam = requireHandler("CameraController", "3D Knee Viewer");
    cam.rotateView(direction, degrees);
    const opp = { left: "right", right: "left", up: "down", down: "up" }[direction];
    return { actual_state: { direction, degrees }, message: `Rotated ${direction} ${degrees} degrees.`, undoData: { opp, degrees, rotateView: cam.rotateView } };
  },
  undo: ({ opp, degrees, rotateView }) => {
    rotateView(opp, degrees);
    return { message: `Rotated back ${opp} ${degrees} degrees.` };
  },
});

actionRegistry.register({
  name: "zoom_camera",
  controller: "CameraController",
  class: "A",
  description: "Zoom 3D knee camera in or out.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: { type: "object", properties: { direction: { type: "string", enum: ["in", "out"] } }, required: ["direction"] },
  execute: ({ direction }) => {
    const cam = requireHandler("CameraController", "3D Knee Viewer");
    cam.zoomView(direction);
    return { actual_state: direction, message: `Zoomed ${direction}.`, undoData: { opp: direction === "in" ? "out" : "in", zoomView: cam.zoomView } };
  },
  undo: ({ opp, zoomView }) => {
    zoomView(opp);
    return { message: `Zoomed ${opp}.` };
  },
});

actionRegistry.register({
  name: "reset_camera",
  controller: "CameraController",
  class: "A",
  description: "Auto-fit and reset the 3D knee camera.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: {} },
  execute: () => {
    const cam = requireHandler("CameraController", "3D Knee Viewer");
    cam.resetView();
    return { actual_state: "reset", message: "Camera reset and auto-fitted." };
  },
});

actionRegistry.register({
  name: "save_camera",
  controller: "CameraController",
  class: "A",
  description: "Save current 3D camera viewpoint.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: {} },
  execute: () => {
    const cam = requireHandler("CameraController", "3D Knee Viewer");
    const ok = cam.saveCamera();
    if (!ok) return { success: false, message: "Camera not initialized yet." };
    workspaceContext.getHandler("XRay3D")?.setHasSavedCamera?.(true);
    return { actual_state: "saved", message: "Saved current camera viewpoint." };
  },
});

actionRegistry.register({
  name: "restore_camera",
  controller: "CameraController",
  class: "A",
  description: "Restore previously saved 3D camera viewpoint.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: {} },
  execute: () => {
    const cam = requireHandler("CameraController", "3D Knee Viewer");
    const ok = cam.restoreCamera();
    if (!ok) return { success: false, message: "No saved camera position is stored yet." };
    return { actual_state: "restored", message: "Restored saved camera viewpoint." };
  },
});

actionRegistry.register({
  name: "set_fullscreen",
  controller: "CameraController",
  class: "A",
  description: "Open or exit 3D Knee Anatomy & Planning Viewer full screen.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: { type: "object", properties: { open: { type: "boolean" } }, required: ["open"] },
  execute: ({ open }) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    h.setIsFullscreen(Boolean(open));
    workspaceContext.updateContext({ viewerMode: open ? "fullscreen" : "normal" });
    return { actual_state: Boolean(open), message: open ? "3D viewer opened full screen." : "Exited full screen.", undoData: { open: !open, setIsFullscreen: h.setIsFullscreen } };
  },
  undo: ({ open, setIsFullscreen }) => {
    setIsFullscreen(open);
    return { message: open ? "Reopened full screen." : "Exited full screen." };
  },
});

// 3. BoneVisibilityController
actionRegistry.register({
  name: "set_bone_visibility",
  controller: "BoneVisibilityController",
  class: "A",
  description: "Show, hide, or toggle femur, tibia, patella, or fibula.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: { bone: { type: "string", enum: ["femur", "tibia", "patella", "fibula"] }, visible: { type: "boolean" } },
    required: ["bone"],
  },
  execute: ({ bone, visible }) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const snap = workspaceContext.getSnapshot();
    const prev = snap.visibleBones?.[bone] ?? true;
    const next = visible === undefined || visible === null ? !prev : Boolean(visible);
    h.setBoneVisibility(bone, next);
    workspaceContext.updateContext({
      selectedBone: bone,
      visibleBones: { ...snap.visibleBones, [bone]: next },
    });
    const cap = bone.charAt(0).toUpperCase() + bone.slice(1);
    return { actual_state: { bone, visible: next }, message: `${cap} ${next ? "shown" : "hidden"}.`, undoData: { bone, prev, setBoneVisibility: h.setBoneVisibility } };
  },
  undo: ({ bone, prev, setBoneVisibility }) => {
    setBoneVisibility(bone, prev);
    return { message: `${bone} restored.` };
  },
});

actionRegistry.register({
  name: "set_all_bones_visibility",
  controller: "BoneVisibilityController",
  class: "A",
  description: "Show or hide all four knee bone meshes.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: { type: "object", properties: { visible: { type: "boolean" } }, required: ["visible"] },
  execute: ({ visible }) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const prev = { ...workspaceContext.getSnapshot().visibleBones };
    const v = Boolean(visible);
    ["femur", "tibia", "patella", "fibula"].forEach((b) => h.setBoneVisibility(b, v));
    workspaceContext.updateContext({ visibleBones: { femur: v, tibia: v, patella: v, fibula: v } });
    return { actual_state: v, message: v ? "All bones shown." : "All bones hidden.", undoData: { prev, setBoneVisibility: h.setBoneVisibility } };
  },
  undo: ({ prev, setBoneVisibility }) => {
    Object.entries(prev).forEach(([b, val]) => setBoneVisibility(b, val));
    return { message: "Restored bone visibility." };
  },
});

// 4. DisplayController
actionRegistry.register({
  name: "set_display_setting",
  controller: "DisplayController",
  class: "A",
  description: "Toggle or adjust wireframe, axes, x-ray planes, background theme, shading, bone/x-ray opacity, or reset visuals.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: false,
  parametersSchema: {
    type: "object",
    properties: {
      wireframe: { type: "boolean" },
      axes: { type: "boolean" },
      xray_planes: { type: "boolean" },
      bg_theme: { type: "string", enum: ["dark", "light"] },
      shading: { type: "string", enum: ["standard", "high", "matte"] },
      bone_opacity: { type: "number" },
      xray_opacity: { type: "number" },
      reset_visuals: { type: "boolean" },
    },
  },
  validate: (p) => {
    if (p.bone_opacity !== undefined && (p.bone_opacity < 0.2 || p.bone_opacity > 1.0)) {
      return { valid: false, message: "Bone opacity must be between 0.2 and 1.0." };
    }
    if (p.xray_opacity !== undefined && (p.xray_opacity < 0.1 || p.xray_opacity > 0.9)) {
      return { valid: false, message: "X-ray plane opacity must be between 0.1 and 0.9." };
    }
    return { valid: true };
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const msgs = [];
    if (p.reset_visuals) {
      h.resetVisuals();
      return { actual_state: "reset", message: "Visual settings reset to defaults." };
    }
    if (p.wireframe !== undefined) { h.setShowWireframe(Boolean(p.wireframe)); msgs.push(`Wireframe ${p.wireframe ? "enabled" : "disabled"}.`); }
    if (p.axes !== undefined) { h.setShowAxes(Boolean(p.axes)); msgs.push(`Axes ${p.axes ? "displayed" : "hidden"}.`); }
    if (p.xray_planes !== undefined) { h.setShowXrayPlanes(Boolean(p.xray_planes)); msgs.push(`X-ray planes ${p.xray_planes ? "shown" : "hidden"}.`); }
    if (p.bg_theme) { h.setBgTheme(p.bg_theme); msgs.push(`${p.bg_theme} background active.`); }
    if (p.shading) { h.setShadingQuality(p.shading); msgs.push(`Shading set to ${p.shading}.`); }
    if (p.bone_opacity !== undefined) { h.setBoneOpacity(p.bone_opacity); msgs.push(`Bone opacity set to ${Math.round(p.bone_opacity * 100)}%.`); }
    if (p.xray_opacity !== undefined) { h.setXrayOpacity(p.xray_opacity); msgs.push(`X-ray opacity set to ${Math.round(p.xray_opacity * 100)}%.`); }
    return { actual_state: p, message: msgs.join(" ") || "Display updated." };
  },
});

// 5. OverlayController
actionRegistry.register({
  name: "set_planning_overlays",
  controller: "OverlayController",
  class: "A",
  description: "Show/hide landmarks, labels, uncertainty rings, or clear all overlays.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: {
    type: "object",
    properties: {
      landmarks: { type: "boolean" },
      labels: { type: "boolean" },
      uncertainty: { type: "boolean" },
      clear_all: { type: "boolean" },
    },
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    if (p.clear_all) {
      h.clearOverlays();
      return { actual_state: "cleared", message: "Cleared all overlays." };
    }
    const msgs = [];
    if (p.landmarks !== undefined) { h.setShowLandmarks(Boolean(p.landmarks)); msgs.push(`Landmarks ${p.landmarks ? "shown" : "hidden"}.`); }
    if (p.labels !== undefined) { h.setShowLandmarkLabels(Boolean(p.labels)); msgs.push(`Labels ${p.labels ? "shown" : "hidden"}.`); }
    if (p.uncertainty !== undefined) { h.setShowUncertaintyRings(Boolean(p.uncertainty)); msgs.push(`Uncertainty rings ${p.uncertainty ? "shown" : "hidden"}.`); }
    return { actual_state: p, message: msgs.join(" ") || "Overlays updated." };
  },
});

// 6. SectionPlaneController (Class B when adjusting geometry position, Class A for toggle)
actionRegistry.register({
  name: "set_section_plane",
  controller: "SectionPlaneController",
  class: "B",
  description: "Configure Standard RAS viewing section plane (show/hide, axis x/y/z, offset -90..90 mm, or reset).",
  permissions: ["all"],
  requiresConfirmation: false, // Reversible viewing slicer; audit logged when adjusted
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: { visible: { type: "boolean" }, axis: { type: "string", enum: ["x", "y", "z"] }, offset_mm: { type: "number" }, reset: { type: "boolean" } },
  },
  validate: (p) => {
    if (p.offset_mm !== undefined && (p.offset_mm < -90 || p.offset_mm > 90)) {
      return { valid: false, message: "Section plane offset must be between -90 and +90 mm in Standard RAS." };
    }
    return { valid: true };
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    if (p.reset) {
      h.setSectionAxis("z");
      h.setSectionOffsetMm(0);
      return { actual_state: { axis: "z", offset_mm: 0 }, message: "Section plane reset to Axial Z = 0 mm." };
    }
    if (p.visible !== undefined) h.setShowSectionPlane(Boolean(p.visible));
    if (p.axis) { h.setSectionAxis(p.axis); h.setShowSectionPlane(true); }
    if (p.offset_mm !== undefined) { h.setSectionOffsetMm(Number(p.offset_mm)); h.setShowSectionPlane(true); }
    return { actual_state: p, message: "Updated Standard RAS viewing section plane." };
  },
});

// 7. RadiographController
actionRegistry.register({
  name: "control_radiograph",
  controller: "RadiographController",
  class: "A",
  description: "Control 2D AP/Lateral radiographs: view focus, zoom, pan, reset, contrast, invert, compare original, 2D landmarks, seg boxes, DICOM metadata, or read calibration/QC.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: {
    type: "object",
    properties: {
      view: { type: "string", enum: ["AP", "LATERAL", "both"] },
      zoom_delta: { type: "number" },
      zoom_level: { type: "number" },
      zoom_reset: { type: "boolean" },
      pan_dx: { type: "number" },
      pan_dy: { type: "number" },
      contrast: { type: "boolean" },
      invert: { type: "boolean" },
      compare_original: { type: "boolean" },
      landmarks_2d: { type: "boolean" },
      seg_boxes: { type: "boolean" },
      dicom_meta: { type: "boolean" },
      read_calibration: { type: "boolean" },
      read_qc: { type: "boolean" },
    },
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const snap = workspaceContext.getSnapshot();
    const msgs = [];
    if (p.read_calibration) {
      const msg = snap.calibrationConfirmed
        ? `Calibration source is ${snap.calibrationSource}, scale ${Number(snap.calibrationMmPerPx).toFixed(2)} millimetres per pixel.`
        : `Calibration has not been confirmed (${snap.calibrationSource || "manual default"}). Absolute physical distances cannot be reliably interpreted without a calibration marker.`;
      return { actual_state: { calibrationConfirmed: snap.calibrationConfirmed }, message: msg };
    }
    if (p.read_qc) {
      const warns = h.getQualityWarnings?.() || [];
      return { actual_state: warns, message: warns.length ? `Image quality warnings: ${warns.join(" ")}` : "Radiograph quality passed with no warnings." };
    }
    if (p.view) { h.setFocusedXrayView(p.view); msgs.push(`Focused ${p.view} radiograph.`); }
    if (p.zoom_reset) { h.resetRadiographView(); msgs.push("Reset radiograph zoom and pan."); }
    if (p.zoom_level !== undefined && h.setRadiographZoomNumeric) { h.setRadiographZoomNumeric(p.view === "LATERAL" ? "lat" : "ap", Number(p.zoom_level)); msgs.push(`Set ${p.view || "AP"} zoom to ${Number(p.zoom_level).toFixed(1)}x.`); }
    if (p.zoom_delta !== undefined) { h.adjustRadiographZoom(p.view || "both", p.zoom_delta); msgs.push(`Adjusted radiograph zoom.`); }
    if (p.pan_dx !== undefined || p.pan_dy !== undefined) { h.panRadiograph(p.view || "AP", p.pan_dx || 0, p.pan_dy || 0); msgs.push("Panned radiograph."); }
    if (p.contrast !== undefined) { h.setXrayHighContrast(Boolean(p.contrast)); msgs.push(`Contrast enhancement ${p.contrast ? "on" : "off"}.`); }
    if (p.invert !== undefined) { h.setXrayInvert(Boolean(p.invert)); msgs.push(`Grayscale inversion ${p.invert ? "on" : "off"}.`); }
    if (p.compare_original !== undefined) { h.setCompareOriginal(Boolean(p.compare_original)); msgs.push(p.compare_original ? "Showing preserved original image." : "Showing adjusted image."); }
    if (p.landmarks_2d !== undefined) { h.setShow2dLandmarks(Boolean(p.landmarks_2d)); msgs.push(`2D landmarks ${p.landmarks_2d ? "shown" : "hidden"}.`); }
    if (p.seg_boxes !== undefined) { h.setShow2dSegBoxes(Boolean(p.seg_boxes)); msgs.push(`Segmentation boxes ${p.seg_boxes ? "shown" : "hidden"}.`); }
    if (p.dicom_meta !== undefined) { h.setShowDicomMeta(Boolean(p.dicom_meta)); msgs.push(`DICOM metadata ${p.dicom_meta ? "shown" : "hidden"}.`); }
    return { actual_state: p, message: msgs.join(" ") || "Radiograph view updated." };
  },
});

// 8. LandmarkController
actionRegistry.register({
  name: "control_landmarks",
  controller: "LandmarkController",
  class: "A",
  description: "Read landmark coordinates, compare AI vs reviewer values, open editor for a code, or undo/redo landmark edits.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: {
    type: "object",
    properties: {
      mode: { type: "string", enum: ["read", "compare_ai_reviewer", "open_editor", "undo", "redo"] },
      landmark_code: { type: "string" },
    },
    required: ["mode"],
  },
  execute: async ({ mode, landmark_code }) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const lms = h.getLandmarks?.() || [];
    if (mode === "undo") { await h.undoLandmark(); return { actual_state: "undone", message: "Undid last landmark modification." }; }
    if (mode === "redo") { await h.redoLandmark(); return { actual_state: "redone", message: "Redid landmark modification." }; }
    const target = landmark_code ? lms.find((l) => l.code.toUpperCase() === landmark_code.toUpperCase()) : lms[0];
    if (!target) return { success: false, message: `Landmark ${landmark_code || ""} is not available for this study.` };
    if (mode === "open_editor") {
      h.selectLandmark(target);
      return { actual_state: target.code, message: `Opened landmark editor for ${target.code}.` };
    }
    if (mode === "compare_ai_reviewer") {
      const diffs = lms.filter((l) => l.source === "Reviewer").map((l) => `${l.code}: reviewer adjusted`);
      return { actual_state: diffs, message: diffs.length ? diffs.join("; ") : "No clinician landmark modifications yet; active coordinates match AI baseline." };
    }
    return {
      actual_state: target,
      message: `${target.code} (${target.name}) is at (${Number(target.x).toFixed(1)}, ${Number(target.y).toFixed(1)}, ${Number(target.z).toFixed(1)}) mm in Standard RAS.`,
    };
  },
});

// 9. MeasurementController
actionRegistry.register({
  name: "control_measurements",
  controller: "MeasurementController",
  class: "A",
  description: "Read all or specific anatomical measurements, explain a measurement, compare two measurements, toggle measurement lines, or explain uncertainty.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: {
    type: "object",
    properties: {
      mode: { type: "string", enum: ["read_all", "read_all_detailed", "read_one", "explain", "highlight", "hide_lines", "compare", "explain_uncertainty"] },
      code: { type: "string" },
      second_code: { type: "string" },
    },
    required: ["mode"],
  },
  execute: ({ mode, code, second_code }) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const snap = workspaceContext.getSnapshot();
    const ms = h.getMeasurements?.() || [];

    if (mode === "hide_lines") {
      h.setActiveMeasurementCode(null);
      return { actual_state: null, message: "Hidden measurement vector lines." };
    }
    if (mode === "explain_uncertainty") {
      const causes = (snap.uncertaintyCauses || []).slice(0, 3).map((c) => `${c.label}: ${c.value}`);
      const msg = causes.length
        ? `Uncertainty is ${snap.uncertaintyLevel}. Main causes: ${causes.join("; ")}.`
        : `Uncertainty tier is ${snap.uncertaintyLevel}; detailed causes are listed in the Details tab.`;
      return { actual_state: snap.uncertaintyLevel, message: msg };
    }
    if (mode === "read_all_detailed") {
      h.setShowDetailedDimensions?.(true);
      const dims = h.getDetailedDimensions?.() || snap.meshDimensions;
      const allMs = ms.map((m) => `${m.name}: ${Number(m.value).toFixed(1)} ${m.unit === "°" ? "deg" : "mm"}`).join("; ");
      const orig = dims?.original
        ? `Total 3D Knee Envelope: Width ${dims.original.widthMm} mm (${dims.original.widthCm} cm), Depth ${dims.original.depthMm} mm (${dims.original.depthCm} cm), Height ${dims.original.heightMm} mm (${dims.original.heightCm} cm). `
        : "";
      const rem = dims?.remaining
        ? `Post-Cut Remaining: Width ${dims.remaining.widthMm} mm (${dims.remaining.widthCm} cm), Depth ${dims.remaining.depthMm} mm (${dims.remaining.depthCm} cm), Height ${dims.remaining.heightMm} mm (${dims.remaining.heightCm} cm). `
        : "";
      const bones = dims?.perBone
        ? Object.entries(dims.perBone)
            .map(([b, d]) => `${b} ${d.widthMm}x${d.depthMm}x${d.heightMm} mm`)
            .join(", ")
        : "";
      const calNote = snap.calibrationConfirmed ? "Calibration confirmed." : "Note: calibration unconfirmed; mm values depend on magnification.";
      return {
        actual_state: { dims, measurements: ms },
        message: `${orig}${rem}${bones ? `Bones: ${bones}. ` : ""}${allMs ? `Anatomical metrics: ${allMs}. ` : ""}${calNote}`,
      };
    }
    if (mode === "read_all") {
      if (!ms.length) return { success: false, message: "No measurements are available for this study." };
      const summary = ms.slice(0, 5).map((m) => `${m.name} ${Number(m.value).toFixed(1)} ${m.unit === "°" ? "degrees" : "mm"}`).join(", ");
      const calNote = snap.calibrationConfirmed ? "" : " Calibration has not been confirmed, so linear millimetre values depend on magnification.";
      return { actual_state: ms, message: `${summary}.${calNote}` };
    }

    const targetCode = code || snap.selectedMeasurement || "KNEE_ALIGNMENT";
    const m = ms.find((x) => x.code === targetCode);
    if (!m) return { success: false, message: "That measurement is not currently available for this study." };

    workspaceContext.updateContext({ selectedMeasurement: m.code });
    if (mode === "highlight") {
      h.setActiveMeasurementCode(m.code);
    }
    if (mode === "explain") {
      const defs = h.getMeasurementDefinitions?.() || {};
      const def = defs[m.code];
      return { actual_state: m, message: `${m.name} is ${Number(m.value).toFixed(1)} ${m.unit}. ${def?.definition || ""}` };
    }
    if (mode === "compare") {
      const m2 = ms.find((x) => x.code === (second_code || snap.previousMeasurement));
      if (!m2) return { success: false, message: "Select or name a second measurement to compare." };
      return { actual_state: [m, m2], message: `${m.name} is ${Number(m.value).toFixed(1)} ${m.unit}; ${m2.name} is ${Number(m2.value).toFixed(1)} ${m2.unit}.` };
    }
    const calWarn = m.unit === "mm" && !snap.calibrationConfirmed ? " Note: calibration is unconfirmed." : "";
    return { actual_state: m, message: `${m.name} is ${Number(m.value).toFixed(1)} ${m.unit === "°" ? "degrees" : "millimetres"} in the active case.${calWarn}` };
  },
});

// 10. ReconstructionController
actionRegistry.register({
  name: "control_reconstruction",
  controller: "ReconstructionController",
  class: "A",
  description: "Read reconstruction status/residual or open Model Facts drawer.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: { action: { type: "string", enum: ["status", "open_model_facts"] } }, required: ["action"] },
  execute: ({ action }) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const snap = workspaceContext.getSnapshot();
    if (action === "open_model_facts") {
      workspaceContext.getHandler("SuggestionsPanel")?.setPanelTab?.("details");
      return { actual_state: "details", message: "Opened Details tab showing Model Facts and uncertainty causes." };
    }
    const err = h.getReprojectionError?.();
    return {
      actual_state: { status: snap.reviewStatus, version: snap.resultVersion, reprojection_error_mm: err },
      message: `Estimated surface model result v${snap.resultVersion}, status ${snap.reviewStatus}, reprojection residual ${err != null ? `${err.toFixed(2)} mm` : "unavailable"}.`,
    };
  },
});

// 11. CutPlanningPreviewController (Mandatory — Class B for preview mutations)
actionRegistry.register({
  name: "control_cut_planning",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Open/close cut planning panel, show/hide femoral or tibial illustrative planes, select plane, compare, read parameters, or clear overlays.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: {
    type: "object",
    properties: {
      op: { type: "string", enum: ["open", "close", "show_both", "hide_both", "show_femoral", "hide_femoral", "show_tibial", "hide_tibial", "select_femoral", "select_tibial", "read", "compare", "clear"] },
    },
    required: ["op"],
  },
  execute: ({ op }) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const cur = workspaceContext.getSnapshot().cutPreviewState;
    if (op === "read") {
      return {
        actual_state: cur,
        message: `Illustrative preview (not an approved surgical plan): Femoral depth ${cur.femoralCutMm.toFixed(1)} mm, valgus ${cur.femoralValgusDeg.toFixed(1)} degrees; Tibial depth ${cur.tibialCutMm.toFixed(1)} mm, slope ${cur.tibialSlopeDeg.toFixed(1)} degrees.`,
      };
    }
    h.applyCutPlanningOp(op);
    return { actual_state: op, message: `Illustrative cut-planning preview updated (${op.replace("_", " ")}). Not a clinically approved surgical plan.` };
  },
});

actionRegistry.register({
  name: "update_cut_preview_param",
  controller: "CutPlanningPreviewController",
  class: "B",
  description: "Request a validated change to illustrative femoral/tibial depth, angle, slope, plane position/opacity, undo/redo/reset/save/restore.",
  permissions: ["doctor", "admin"],
  requiresConfirmation: true,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: {
      op: { type: "string", enum: ["set_param", "undo", "redo", "reset", "save", "restore"] },
      field: { type: "string", enum: ["femoralCutMm", "tibialCutMm", "femoralValgusDeg", "tibialSlopeDeg", "opacity"] },
      value: { type: "number" },
    },
    required: ["op"],
  },
  validate: (p) => {
    if (p.op !== "set_param") return { valid: true };
    const map = {
      femoralCutMm: ILLUSTRATIVE_PREVIEW_BOUNDS.femoral_depth_mm,
      tibialCutMm: ILLUSTRATIVE_PREVIEW_BOUNDS.tibial_depth_mm,
      femoralValgusDeg: ILLUSTRATIVE_PREVIEW_BOUNDS.femoral_valgus_deg,
      tibialSlopeDeg: ILLUSTRATIVE_PREVIEW_BOUNDS.tibial_slope_deg,
      opacity: ILLUSTRATIVE_PREVIEW_BOUNDS.preview_opacity,
    };
    const b = map[p.field];
    if (!b) return { valid: false, message: `Unknown preview parameter '${p.field}'.` };
    if (typeof p.value !== "number" || Number.isNaN(p.value) || p.value < b.min || p.value > b.max) {
      return {
        valid: false,
        message: `Your requested preview change (${p.value} ${b.unit}) is outside the configured software preview range (${b.min}–${b.max} ${b.unit}).`,
      };
    }
    return { valid: true };
  },
  describeConfirmation: (p) => {
    if (p.op === "set_param") return `Change illustrative preview ${p.field} to ${p.value} (illustrative research preview only)?`;
    return `Run '${p.op}' on illustrative cut-planning preview?`;
  },
  execute: async (p, { executionId, confirmed }) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    if (p.op === "save") {
      const reconId = workspaceContext.getSnapshot().reconstructionId;
      const cur = workspaceContext.getSnapshot().cutPreviewState;
      const res = await api.executeVoiceBackendAction({
        execution_id: executionId,
        action: "save_cut_preview",
        action_class: "B",
        params: { reconstruction_id: reconId, ...cur },
        confirmed,
        reason: "Clinician confirmed illustrative cut preview save via OrthoVoice 2.0",
      });
      return { actual_state: res.actual_state, message: res.message, audit_logged: true };
    }
    const prev = { ...workspaceContext.getSnapshot().cutPreviewState };
    h.mutateCutPreview(p);
    return {
      actual_state: workspaceContext.getSnapshot().cutPreviewState,
      message: `Updated illustrative preview (${p.op === "set_param" ? `${p.field} = ${p.value}` : p.op}).`,
      undoData: { prev, setCutPreviewDirect: h.setCutPreviewDirect },
    };
  },
  undo: ({ prev, setCutPreviewDirect }) => {
    setCutPreviewDirect(prev);
    return { message: "Reverted illustrative cut preview." };
  },
});

// --- 13 Dynamic 3D Cutting-Plane Functions (Section 6) ---

function wrapDynamicCutRes(res, h, okVerb) {
  if (!res) return { success: false, message: "No active cutting plane available." };
  if (res.clarification) return { success: false, status: "clarification", message: res.clarification };
  if (res.error) return { success: false, message: res.error, error_code: "CUT_PLANE_ERROR" };
  const pl = res.plane;
  const inter = res.intersection;
  const interMsg = inter?.intersecting
    ? `Intersecting (${inter.segmentCount} segments on ${inter.hitBones.join(", ")}).`
    : inter?.reason || "Preview plane placed (no intersection).";
  return {
    actual_state: { plane: pl, intersection: inter },
    message: `${okVerb} ${pl.name} [origin (${pl.origin.join(", ")}) mm, YPR (${pl.yawDeg}°, ${pl.pitchDeg}°, ${pl.rollDeg}°), ${pl.widthMm}×${pl.heightMm} mm]. ${interMsg}`,
    undoData: { undoFn: () => h.undoDynamicPlanes?.() },
  };
}

actionRegistry.register({
  name: "createCutPlane",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Create a new dynamic 3D cutting plane by direction, position (x,y,z), offset (mm/cm), orientation (yaw, pitch, roll), width/height, and target mesh (supports parallel second plane).",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: {
      direction: { type: "string" },
      offset_mm: { type: "number" },
      offset_cm: { type: "number" },
      origin: { type: "array", items: { type: "number" } },
      yaw_deg: { type: "number" },
      pitch_deg: { type: "number" },
      roll_deg: { type: "number" },
      tilt_deg: { type: "number" },
      width_mm: { type: "number" },
      height_mm: { type: "number" },
      target_mesh: { type: "string", enum: ["all", "femur", "tibia", "fibula", "patella"] },
      parallel_count: { type: "integer" },
      separation_mm: { type: "number" },
    },
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const offMm = p.offset_cm !== undefined ? Number(p.offset_cm) * 10 : p.offset_mm ?? 0;
    const res = h.createDynamicPlane?.({
      direction: p.direction || (p.yaw_deg !== undefined || p.pitch_deg !== undefined || p.roll_deg !== undefined ? "oblique" : "horizontal"),
      offsetMm: offMm,
      origin: p.origin,
      yawDeg: p.yaw_deg,
      pitchDeg: p.pitch_deg,
      rollDeg: p.roll_deg,
      tiltDeg: p.tilt_deg || 0,
      widthMm: p.width_mm,
      heightMm: p.height_mm,
      targetMesh: p.target_mesh || "all",
    });
    if (res?.clarification || res?.error) return wrapDynamicCutRes(res, h, "Create");
    if (p.parallel_count && Number(p.parallel_count) >= 2 && res?.plane) {
      const sep = Number(p.separation_mm ?? 10);
      const res2 = h.duplicateDynamicPlane?.(res.plane.id, sep);
      return wrapDynamicCutRes(res2, h, `Created 2 parallel planes (${sep} mm apart); active`);
    }
    return wrapDynamicCutRes(res, h, "Created");
  },
  undo: ({ undoFn }) => {
    undoFn?.();
    return { message: "Reverted created cutting plane." };
  },
});

actionRegistry.register({
  name: "updateCutPlanePosition",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Translate an active cutting plane along a direction/vector or set its (x, y, z) origin in mm.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: {
      plane_id: { type: "string" },
      origin: { type: "array", items: { type: "number" } },
      dx: { type: "number" },
      dy: { type: "number" },
      dz: { type: "number" },
      toward_direction: { type: "string" },
      distance_mm: { type: "number" },
    },
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const snap = workspaceContext.getSnapshot();
    let patch = {};
    if (p.origin) {
      patch.origin = p.origin;
    } else if (p.toward_direction && p.distance_mm !== undefined) {
      const d = Number(p.distance_mm);
      const dir = String(p.toward_direction).toLowerCase();
      const sL = (snap.kneeSide || "").toLowerCase();
      let delta = [0, 0, 0];
      if (dir === "left") delta = [-d, 0, 0];
      else if (dir === "right") delta = [d, 0, 0];
      else if (dir === "anterior" || dir === "front") delta = [0, d, 0];
      else if (dir === "posterior" || dir === "back") delta = [0, -d, 0];
      else if (dir === "top" || dir === "superior" || dir === "up" || dir === "proximal") delta = [0, 0, d];
      else if (dir === "bottom" || dir === "inferior" || dir === "down" || dir === "distal") delta = [0, 0, -d];
      else if (dir === "medial" || dir === "lateral") {
        if (!sL.includes("left") && !sL.includes("right")) {
          return { success: false, status: "clarification", message: "Knee laterality is not set to resolve medial/lateral translation." };
        }
        const sign = (dir === "medial" ? (sL.includes("left") ? 1 : -1) : (sL.includes("left") ? -1 : 1));
        delta = [sign * d, 0, 0];
      } else {
        return { success: false, message: `Unknown translation direction '${p.toward_direction}'.` };
      }
      patch.translateDelta = delta;
    } else {
      patch.translateDelta = [Number(p.dx || 0), Number(p.dy || 0), Number(p.dz || 0)];
    }
    const res = h.updateDynamicPlane?.(p.plane_id || null, patch);
    return wrapDynamicCutRes(res, h, "Repositioned");
  },
  undo: ({ undoFn }) => {
    undoFn?.();
    return { message: "Reverted cutting-plane position." };
  },
});

actionRegistry.register({
  name: "updateCutPlaneRotation",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Set or increment Yaw, Pitch, and/or Roll (degrees) on the active cutting plane.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: {
      plane_id: { type: "string" },
      yaw_deg: { type: "number" },
      pitch_deg: { type: "number" },
      roll_deg: { type: "number" },
      delta_yaw_deg: { type: "number" },
      delta_pitch_deg: { type: "number" },
      delta_roll_deg: { type: "number" },
    },
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const patch = {
      ...(p.yaw_deg !== undefined ? { yawDeg: p.yaw_deg } : {}),
      ...(p.pitch_deg !== undefined ? { pitchDeg: p.pitch_deg } : {}),
      ...(p.roll_deg !== undefined ? { rollDeg: p.roll_deg } : {}),
      ...(p.delta_yaw_deg !== undefined ? { deltaYawDeg: p.delta_yaw_deg } : {}),
      ...(p.delta_pitch_deg !== undefined ? { deltaPitchDeg: p.delta_pitch_deg } : {}),
      ...(p.delta_roll_deg !== undefined ? { deltaRollDeg: p.delta_roll_deg } : {}),
    };
    const res = h.updateDynamicPlane?.(p.plane_id || null, patch);
    return wrapDynamicCutRes(res, h, "Rotated");
  },
  undo: ({ undoFn }) => {
    undoFn?.();
    return { message: "Reverted cutting-plane rotation." };
  },
});

actionRegistry.register({
  name: "updateCutPlaneDimensions",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Update width and/or height (mm) of a cutting plane.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: {
      plane_id: { type: "string" },
      width_mm: { type: "number" },
      height_mm: { type: "number" },
    },
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const patch = {
      ...(p.width_mm !== undefined ? { widthMm: p.width_mm } : {}),
      ...(p.height_mm !== undefined ? { heightMm: p.height_mm } : {}),
    };
    const res = h.updateDynamicPlane?.(p.plane_id || null, patch);
    return wrapDynamicCutRes(res, h, "Resized");
  },
  undo: ({ undoFn }) => {
    undoFn?.();
    return { message: "Reverted cutting-plane dimensions." };
  },
});

actionRegistry.register({
  name: "setCutPlaneDirection",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Align an existing cutting plane to an anatomical or cardinal direction.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: { plane_id: { type: "string" }, direction: { type: "string" } },
    required: ["direction"],
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const res = h.updateDynamicPlane?.(p.plane_id || null, { direction: p.direction });
    return wrapDynamicCutRes(res, h, "Reoriented");
  },
  undo: ({ undoFn }) => {
    undoFn?.();
    return { message: "Reverted plane direction." };
  },
});

actionRegistry.register({
  name: "setCutPlaneOffset",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Set scalar offset (mm) of a cutting plane along its axis.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: { plane_id: { type: "string" }, offset_mm: { type: "number" } },
    required: ["offset_mm"],
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const res = h.updateDynamicPlane?.(p.plane_id || null, { offsetMm: p.offset_mm });
    return wrapDynamicCutRes(res, h, "Offset");
  },
  undo: ({ undoFn }) => {
    undoFn?.();
    return { message: "Reverted plane offset." };
  },
});

actionRegistry.register({
  name: "selectCutTarget",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Select a specific cutting plane (by ID or index), toggle visibility, or bind target bone mesh.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: {
      plane_ref: { type: "string" },
      visible: { type: "boolean" },
      target_mesh: { type: "string", enum: ["all", "femur", "tibia", "fibula", "patella"] },
    },
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    if (p.visible !== undefined || p.target_mesh !== undefined) {
      const patch = {
        ...(p.visible !== undefined ? { visible: p.visible } : {}),
        ...(p.target_mesh !== undefined ? { targetMesh: p.target_mesh } : {}),
      };
      const res = h.updateDynamicPlane?.(p.plane_ref || null, patch);
      return wrapDynamicCutRes(res, h, p.visible === false ? "Hid" : p.visible === true ? "Shown" : "Retargeted");
    }
    const sel = h.selectDynamicPlane?.(p.plane_ref);
    if (!sel) return { success: false, message: `Cutting plane '${p.plane_ref}' not found.` };
    return { actual_state: sel, message: `Selected ${sel.name}.` };
  },
  undo: ({ undoFn }) => {
    undoFn?.();
    return { message: "Reverted target change." };
  },
});

actionRegistry.register({
  name: "duplicateCutPlane",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Duplicate an existing cutting plane parallel at a given separation distance in mm.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: { plane_id: { type: "string" }, separation_mm: { type: "number" } },
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const res = h.duplicateDynamicPlane?.(p.plane_id || null, p.separation_mm ?? 15);
    return wrapDynamicCutRes(res, h, "Duplicated parallel");
  },
  undo: ({ undoFn }) => {
    undoFn?.();
    return { message: "Removed duplicated cutting plane." };
  },
});

actionRegistry.register({
  name: "removeCutPlane",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Remove a cutting plane by ID or position index (e.g. 'first', 'second', '1', '2').",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: { plane_ref: { type: "string" } },
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const out = h.removeDynamicPlane?.(p.plane_ref || null);
    if (!out || out.error) return { success: false, message: out?.error || "Cutting plane not found." };
    return {
      actual_state: out,
      message: `Removed cutting plane ${out.removedId}. Remaining planes: ${out.remainingCount}.`,
      undoData: { undoFn: () => h.undoDynamicPlanes?.() },
    };
  },
  undo: ({ undoFn }) => {
    undoFn?.();
    return { message: "Restored removed cutting plane." };
  },
});

actionRegistry.register({
  name: "resetAllCutPlanes",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Remove all active cutting planes, clear intersection geometry, restore original unmodified mesh view, and clear dimension overlays.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: { type: "object", properties: {} },
  execute: () => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const res = h.resetDynamicPlanes?.();
    return {
      actual_state: res,
      message: "Reset all cutting planes; restored original unmodified 3D bone meshes.",
      undoData: { undoFn: () => h.undoDynamicPlanes?.() },
    };
  },
  undo: ({ undoFn }) => {
    undoFn?.();
    return { message: "Restored previous cutting planes." };
  },
});

actionRegistry.register({
  name: "getCutPlaneParameters",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Read current parameters (origin, normal, yaw/pitch/roll, width/height, visibility) of active cutting plane(s).",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: { plane_ref: { type: "string" } } },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const planes = h.getDynamicPlanes?.() || [];
    if (!planes.length) return { actual_state: [], message: "No active cutting planes configured." };
    const rep = h.getPlaneDimensionReport?.(p.plane_ref || null);
    if (!rep) return { success: false, message: "Requested plane not found." };
    return {
      actual_state: rep,
      message: `${rep.planeName}: origin (${rep.originMm.join(", ")}) mm, normal (${rep.normal.join(", ")}), YPR (${rep.yawDeg}°, ${rep.pitchDeg}°, ${rep.rollDeg}°), size ${rep.widthMm}×${rep.heightMm} mm.`,
    };
  },
});

actionRegistry.register({
  name: "getCutPlaneDimensions",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Open the dynamic dimension panel and return full plane origin, normal, YPR, offset, width/height, intersection contour spans, and landmark distances in mm and cm.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: { plane_ref: { type: "string" } } },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    h.setShowDetailedDimensions?.(true);
    const rep = h.getPlaneDimensionReport?.(p.plane_ref || null);
    const dims = h.getDetailedDimensions?.();
    if (!rep) {
      return {
        actual_state: dims,
        message: `Opened Detailed Dimensions panel. Total 3D Knee Envelope: ${dims?.original?.widthMm ?? "N/A"}×${dims?.original?.depthMm ?? "N/A"}×${dims?.original?.heightMm ?? "N/A"} mm (no active cut plane).`,
      };
    }
    const cStr = rep.contourDims
      ? `Contour span: ${rep.contourDims.spanXMm}×${rep.contourDims.spanYMm}×${rep.contourDims.spanZMm} mm (${rep.contourDims.spanXCm}×${rep.contourDims.spanYCm}×${rep.contourDims.spanZCm} cm), perimeter ${rep.contourDims.perimeterMm} mm.`
      : "Contour span: Not available (plane does not intersect mesh).";
    return {
      actual_state: { planeReport: rep, meshDimensions: dims },
      message: `${rep.planeId} (${rep.targetMesh}, ${rep.coordinateSystem}): Origin (${rep.originMm.join(", ")}) mm, YPR (${rep.yawDeg}°, ${rep.pitchDeg}°, ${rep.rollDeg}°), Size ${rep.widthMm}×${rep.heightMm} mm. ${cStr}`,
    };
  },
});

actionRegistry.register({
  name: "previewMeshIntersection",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Recompute non-destructive triangle-mesh intersection contours for the active cutting plane.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: { plane_ref: { type: "string" } } },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    const inter = h.previewPlaneIntersection?.(p.plane_ref || null);
    return {
      actual_state: inter,
      message: inter?.intersecting
        ? `Intersection active: ${inter.segmentCount} contour segments across ${inter.hitBones.join(", ")} (perimeter ${inter.contourDims?.perimeterMm} mm).`
        : inter?.reason || "No intersection.",
    };
  },
});

// Keep apply_directional_cut forwarding seamlessly to the dynamic plane engine
actionRegistry.register({
  name: "apply_directional_cut",
  controller: "CutPlanningPreviewController",
  class: "A",
  description: "Create dynamic cutting plane(s) from directional/oblique commands or reset all cuts.",
  permissions: ["all"],
  requiresConfirmation: false,
  reversible: true,
  parametersSchema: {
    type: "object",
    properties: {
      cuts: { type: "array", items: { type: "object" } },
      side: { type: "string" },
      amount_mm: { type: "number" },
      amount_cm: { type: "number" },
      yaw_deg: { type: "number" },
      pitch_deg: { type: "number" },
      roll_deg: { type: "number" },
      angle_deg: { type: "number" },
      reset: { type: "boolean" },
    },
  },
  execute: (p) => {
    const h = requireHandler("XRay3D", "X-Ray & 3D Knee");
    if (p.reset) {
      const r = h.resetDynamicPlanes?.();
      return { actual_state: r, message: "Reset all cutting planes; original mesh preserved.", undoData: { undoFn: () => h.undoDynamicPlanes?.() } };
    }
    const list = p.cuts?.length ? p.cuts : [{ side: p.side || "oblique", amount_mm: p.amount_mm, amount_cm: p.amount_cm, yaw_deg: p.yaw_deg, pitch_deg: p.pitch_deg, roll_deg: p.roll_deg, angle_deg: p.angle_deg }];
    let last = null;
    for (const c of list) {
      const offMm = c.amount_cm !== undefined ? Number(c.amount_cm) * 10 : c.amount_mm ?? 0;
      last = h.createDynamicPlane?.({
        direction: c.side || "oblique",
        offsetMm: offMm,
        yawDeg: c.yaw_deg ?? p.yaw_deg,
        pitchDeg: c.pitch_deg ?? p.pitch_deg,
        rollDeg: c.roll_deg ?? p.roll_deg,
        tiltDeg: c.coronal_deg ?? c.angle_deg ?? 0,
      });
      if (last?.clarification || last?.error) return wrapDynamicCutRes(last, h, "Cut");
    }
    return wrapDynamicCutRes(last, h, "Applied cut");
  },
  undo: ({ undoFn }) => {
    undoFn?.();
    return { message: "Reverted cutting plane." };
  },
});

// 12. ImplantController
actionRegistry.register({
  name: "control_implants",
  controller: "ImplantController",
  class: "A",
  description: "Read ranked implant candidates, manufacturer, catalogue version/provenance, compatibility warnings, or focus a candidate.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: {
    type: "object",
    properties: { mode: { type: "string", enum: ["read_candidates", "read_provenance", "read_warnings", "select_candidate"] }, index: { type: "integer" } },
    required: ["mode"],
  },
  execute: ({ mode, index = 0 }) => {
    const h = requireHandler("ImplantSizing", "Implant Sizing");
    const cands = h.getCandidates?.() || [];
    if (!cands.length) return { success: false, message: "No implant candidates are loaded for this subject." };
    const c = cands[Math.min(cands.length - 1, Math.max(0, index))];
    if (mode === "select_candidate") {
      h.selectCandidate(c);
      return { actual_state: c.size_label, message: `Selected ${c.product_family} ${c.size_label} (${c.manufacturer}) for clinician inspection.` };
    }
    if (mode === "read_provenance") {
      return {
        actual_state: { catalogue_version: c.catalogue_version, source_document: c.source_document },
        message: `${c.product_family} catalogue v${c.catalogue_version || "unverified"}, status ${c.verification_status || "Illustrative"}.`,
      };
    }
    if (mode === "read_warnings") {
      const miss = (c.missing_fields || []).join(", ");
      return { actual_state: miss, message: miss ? `Missing catalogue dimensions: ${miss}.` : "No missing fields on top candidate; verify fit against manufacturer IFU." };
    }
    const diffs = Object.entries(c.dimension_diffs || {}).map(([k, d]) => `${k} ${d.diff >= 0 ? "+" : ""}${Number(d.diff).toFixed(1)} mm`).join(", ");
    return { actual_state: c, message: `Top dimensional candidate: ${c.product_family} ${c.size_label} (${c.fit_label}, ${diffs}). Requires clinician review.` };
  },
});

actionRegistry.register({
  name: "save_research_candidate",
  controller: "ImplantController",
  class: "C",
  description: "Record clinician approval of the selected research implant candidate (Doctor role + explicit confirmation).",
  permissions: ["doctor"],
  requiresConfirmation: true,
  parametersSchema: { type: "object", properties: { reason: { type: "string" } } },
  describeConfirmation: () => "Mark the selected implant candidate as Clinician Reviewed in the permanent research record?",
  execute: async ({ reason = "" }, { executionId, confirmed }) => {
    const h = requireHandler("ImplantSizing", "Implant Sizing");
    const c = h.getSelected?.() || h.getCandidates?.()?.[0];
    const snap = workspaceContext.getSnapshot();
    if (!c) return { success: false, message: "No implant candidate selected." };
    const out = await api.executeVoiceBackendAction({
      execution_id: executionId,
      action: "implant_approve",
      action_class: "C",
      params: { subject_id: snap.activeSubjectId, component_id: c.component_id },
      confirmed,
      reason: reason || "Clinician confirmed candidate via OrthoVoice 2.0",
    });
    await h.refreshAfterVoice?.();
    return { actual_state: out.actual_state, message: out.message, audit_logged: true };
  },
});

// 13. SuggestionController
actionRegistry.register({
  name: "control_suggestions",
  controller: "SuggestionController",
  class: "A",
  description: "Open Suggestions/Details/Decision log tabs, filter by severity, explain active item, toggle review-first, or reveal AI.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: {
    type: "object",
    properties: {
      op: { type: "string", enum: ["tab", "filter", "read_unresolved", "explain", "toggle_review_first", "reveal_ai"] },
      tab: { type: "string", enum: ["suggestions", "details", "log"] },
      severity: { type: "string", enum: ["all", "warning", "attention", "info"] },
    },
    required: ["op"],
  },
  execute: async ({ op, tab = "suggestions", severity = "all" }) => {
    const sp = requireHandler("SuggestionsPanel", "Clinician Review Panel");
    const xh = workspaceContext.getHandler("XRay3D");
    if (op === "tab") { sp.setPanelTab(tab); return { actual_state: tab, message: `Opened ${tab} tab.` }; }
    if (op === "filter") { sp.setSevFilter(severity); sp.setPanelTab("suggestions"); return { actual_state: severity, message: `Filtered suggestions to ${severity}.` }; }
    if (op === "toggle_review_first") { await xh?.toggleReviewFirst?.(); return { actual_state: "toggled", message: "Toggled review-first mode." }; }
    if (op === "reveal_ai") { await xh?.revealAi?.(); return { actual_state: "revealed", message: "Revealed AI suggestions after clinician review step." }; }
    const sugs = sp.getSuggestions?.() || [];
    const unresolved = sugs.filter((s) => s.status === "new");
    if (op === "explain") {
      const first = unresolved[0] || sugs[0];
      if (!first) return { success: false, message: "No suggestions available." };
      sp.expandFirstWhy?.(first.id);
      return { actual_state: first, message: `${first.title} (${first.source?.model_id}@${first.source?.model_version}): ${first.message}` };
    }
    return { actual_state: unresolved.length, message: `${unresolved.length} unresolved suggestions awaiting clinician review.` };
  },
});

// 14. ClinicianReviewController (Class C)
actionRegistry.register({
  name: "submit_case_review",
  controller: "ClinicianReviewController",
  class: "C",
  description: "Read review status/audit or submit final clinician case review decision (Doctor role + confirmation).",
  permissions: ["all"],
  requiresConfirmation: true,
  parametersSchema: { type: "object", properties: { op: { type: "string", enum: ["read_status", "signoff_reviewed", "flag_case"] }, reason: { type: "string" } }, required: ["op"] },
  describeConfirmation: ({ op }) => op === "flag_case" ? "Flag this case for researcher re-inspection?" : "Mark this case Reviewed and lock results?",
  execute: async ({ op, reason = "" }, { ctx, executionId, confirmed }) => {
    if (op === "read_status") {
      return { actual_state: ctx.reviewStatus, message: `Current case status is '${ctx.reviewStatus}'.` };
    }
    if (ctx.userRole !== "doctor") {
      return { success: false, error_code: "PERMISSION_DENIED", message: "Only an authenticated doctor can finalize or flag a case review." };
    }
    const decision = op === "flag_case" ? "Flagged" : "Reviewed";
    const out = await api.executeVoiceBackendAction({
      execution_id: executionId,
      action: "submit_case_review",
      action_class: "C",
      params: { reconstruction_id: ctx.reconstructionId, decision },
      confirmed,
      reason,
    });
    await workspaceContext.getHandler("XRay3D")?.loadData?.();
    return { actual_state: out.actual_state, message: out.message, audit_logged: true };
  },
});

// 15. ReportController
actionRegistry.register({
  name: "open_summary_report",
  controller: "ReportController",
  class: "A",
  description: "Generate and open the printable de-identified research summary report modal.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: {} },
  execute: async () => {
    const nav = requireHandler("NavigationController", "Workspace");
    await nav.exportSummary();
    return { actual_state: "opened", message: "Opened printable research summary report." };
  },
});

// 16. ExportController
actionRegistry.register({
  name: "export_artifact",
  controller: "ExportController",
  class: "A",
  description: "Export PNG screenshot, mesh metadata JSON, reconstruction quality report, or suggestion audit JSON.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: { format: { type: "string", enum: ["png", "metadata", "quality_report", "suggestions_audit"] } }, required: ["format"] },
  execute: async ({ format }) => {
    const xh = workspaceContext.getHandler("XRay3D");
    const cam = workspaceContext.getHandler("CameraController");
    if (format === "png" && cam?.exportScreenshot) { cam.exportScreenshot(); return { actual_state: "png", message: "Exported PNG screenshot with baked metadata." }; }
    if (format === "metadata" && xh?.exportMetadata) { xh.exportMetadata(); return { actual_state: "metadata", message: "Exported mesh metadata JSON." }; }
    if (format === "quality_report" && xh?.exportQualityReport) { await xh.exportQualityReport(); return { actual_state: "quality_report", message: "Exported reconstruction quality report." }; }
    if (format === "suggestions_audit") { await workspaceContext.getHandler("SuggestionsPanel")?.exportAudit?.(); return { actual_state: "suggestions_audit", message: "Exported suggestion audit JSON." }; }
    return { success: false, message: `Export format '${format}' is unavailable on the current page.` };
  },
});

// 17. WorkspaceContextController
actionRegistry.register({
  name: "get_workspace_snapshot",
  controller: "WorkspaceContextController",
  class: "A",
  description: "Inspect compact verified state of the active study, viewer, measurements, calibration, and cut preview.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: {} },
  execute: () => {
    const s = workspaceContext.getSnapshot();
    return { actual_state: s, message: `${s.subjectCode || "No subject"} (${s.kneeSide || "knee"}), page ${s.currentPage}, view ${s.cameraPreset}, calibration ${s.calibrationConfirmed ? "confirmed" : "unconfirmed"}.` };
  },
});

actionRegistry.register({
  name: "undo_last_action",
  controller: "WorkspaceContextController",
  class: "A",
  description: "Undo the most recent reversible OrthoVoice action.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: {} },
  execute: async () => actionRegistry.undoLast(),
});

// Pointerless X-Ray & 3D Knee Controls (Phase 8.1)
actionRegistry.register({
  name: "toggle_focus_mode",
  controller: "NavigationController",
  class: "A",
  description: "Toggle Focus Mode maximizing radiographs and 3D canvas.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: { enabled: { type: "boolean" } } },
  execute: ({ enabled }) => {
    const xh = workspaceContext.getHandler("XRay3D");
    if (!xh?.setFocusMode) return { success: false, message: "Focus Mode is available on X-Ray & 3D Knee." };
    xh.setFocusMode((prev) => (typeof enabled === "boolean" ? enabled : !prev));
    return { actual_state: enabled ?? "toggled", message: enabled === false ? "Exited Focus Mode." : "Toggled Focus Mode." };
  },
});

actionRegistry.register({
  name: "switch_dock_tab",
  controller: "NavigationController",
  class: "A",
  description: "Switch bottom dock tab between measurements, landmarks, and details.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: { tab: { type: "string", enum: ["measurements", "landmarks", "details"] } }, required: ["tab"] },
  execute: ({ tab }) => {
    const xh = workspaceContext.getHandler("XRay3D");
    if (!xh?.setDockTab) return { success: false, message: "Dock tabs are only on X-Ray & 3D Knee." };
    xh.setDockTab(tab);
    return { actual_state: tab, message: `Opened ${tab} dock tab.` };
  },
});

actionRegistry.register({
  name: "select_landmark",
  controller: "LandmarkController",
  class: "A",
  description: "Select a knee landmark by 3-letter code.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: { code: { type: "string", enum: ["FSP", "FDC", "MFC", "LFC", "AFC", "PMC", "TPC", "MTP", "LTP", "TSD"] } }, required: ["code"] },
  execute: ({ code }) => {
    const xh = workspaceContext.getHandler("XRay3D");
    const lm = xh?.selectLandmarkByCode?.(code);
    if (!lm) return { success: false, message: `Landmark ${code} not found.` };
    return { actual_state: code, message: `Selected landmark ${code} at (${lm.x}, ${lm.y}, ${lm.z}) mm.` };
  },
});

actionRegistry.register({
  name: "nudge_landmark",
  controller: "LandmarkController",
  class: "B",
  description: "Nudge a landmark coordinate by delta mm along X, Y, or Z.",
  permissions: ["doctor", "admin"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: { code: { type: "string" }, axis: { type: "string", enum: ["x", "y", "z"] }, delta_mm: { type: "number" } }, required: ["axis", "delta_mm"] },
  execute: async ({ code, axis, delta_mm }) => {
    const xh = workspaceContext.getHandler("XRay3D");
    if (!xh?.nudgeLandmark) return { success: false, message: "Open X-Ray & 3D Knee first." };
    const next = await xh.nudgeLandmark(code, axis, delta_mm);
    if (!next) return { success: false, message: "Select a landmark before nudging." };
    return {
      actual_state: next,
      message: `Nudged ${code || "selected landmark"} ${axis.toUpperCase()} by ${delta_mm > 0 ? "+" : ""}${delta_mm} mm.`,
      undo: () => xh.undoLandmark?.(),
    };
  },
});

actionRegistry.register({
  name: "move_calibration_crosshair",
  controller: "RadiographController",
  class: "A",
  description: "Move pointerless 2-point calibration crosshair on radiographs.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: { direction: { type: "string", enum: ["left", "right", "up", "down"] }, pixels: { type: "number" } }, required: ["direction", "pixels"] },
  execute: ({ direction, pixels = 10 }) => {
    const xh = workspaceContext.getHandler("XRay3D");
    if (!xh?.moveCalibrationCrosshair) return { success: false, message: "Open X-Ray & 3D Knee first." };
    const dx = direction === "left" ? -pixels : direction === "right" ? pixels : 0;
    const dy = direction === "up" ? -pixels : direction === "down" ? pixels : 0;
    xh.moveCalibrationCrosshair(dx, dy);
    return { actual_state: { dx, dy }, message: `Moved calibration crosshair ${direction} ${pixels} px.` };
  },
});

actionRegistry.register({
  name: "mark_calibration_point",
  controller: "RadiographController",
  class: "B",
  description: "Mark current crosshair position as manual 2-point calibration point.",
  permissions: ["doctor", "admin"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: {} },
  execute: () => {
    const xh = workspaceContext.getHandler("XRay3D");
    if (!xh?.markCalibrationPoint) return { success: false, message: "Open X-Ray & 3D Knee first." };
    xh.markCalibrationPoint();
    return { actual_state: "marked", message: "Marked calibration crosshair point." };
  },
});

actionRegistry.register({
  name: "complete_calibration",
  controller: "RadiographController",
  class: "C",
  description: "Apply 2-point calibration using a clinician-specified reference length in mm.",
  permissions: ["doctor", "admin"],
  requiresConfirmation: true,
  describeConfirmation: ({ known_mm }) => `Apply 2-point manual calibration scale using reference length ${known_mm} mm?`,
  parametersSchema: { type: "object", properties: { known_mm: { type: "number" } }, required: ["known_mm"] },
  execute: ({ known_mm }, { confirmed }) => {
    const xh = workspaceContext.getHandler("XRay3D");
    if (!xh?.completeCalibration) return { success: false, message: "Open X-Ray & 3D Knee first." };
    const ok = xh.completeCalibration(known_mm);
    if (!ok) return { success: false, message: "Mark 2 points on the radiograph before applying calibration." };
    return { actual_state: { known_mm, confirmed }, message: `Applied 2-point calibration (${known_mm} mm).`, audit_logged: true };
  },
});

actionRegistry.register({
  name: "dictate_review_note",
  controller: "ClinicianReviewController",
  class: "B",
  description: "Write dictated note into the review/flag note field.",
  permissions: ["all"],
  requiresConfirmation: false,
  parametersSchema: { type: "object", properties: { note: { type: "string" } }, required: ["note"] },
  execute: ({ note }) => {
    const xh = workspaceContext.getHandler("XRay3D");
    if (!xh?.setReviewNote) return { success: false, message: "Open X-Ray & 3D Knee first." };
    xh.setReviewNote(note);
    return { actual_state: note, message: `Updated review note: "${note}".` };
  },
});

actionRegistry.register({
  name: "reveal_ai",
  controller: "SuggestionController",
  class: "C",
  description: "Reveal AI baseline and suggestions after independent clinician review.",
  permissions: ["all"],
  requiresConfirmation: true,
  describeConfirmation: () => "Confirm independent landmark review is complete and reveal AI baseline & suggestions?",
  parametersSchema: { type: "object", properties: {} },
  execute: async () => {
    const xh = workspaceContext.getHandler("XRay3D");
    if (!xh?.revealAi) return { success: false, message: "Open X-Ray & 3D Knee first." };
    await xh.revealAi();
    return { actual_state: "revealed", message: "AI baseline and suggestions revealed and logged.", audit_logged: true };
  },
});

actionRegistry.register({
  name: "flag_case",
  controller: "ClinicianReviewController",
  class: "C",
  description: "Flag the current case with a written reason.",
  permissions: ["doctor"],
  requiresConfirmation: true,
  describeConfirmation: ({ reason }) => `Flag case for re-inspection with reason: "${reason}"?`,
  parametersSchema: { type: "object", properties: { reason: { type: "string" } }, required: ["reason"] },
  execute: async ({ reason }) => {
    const xh = workspaceContext.getHandler("XRay3D");
    if (!xh?.triggerFlag) return { success: false, message: "Open X-Ray & 3D Knee first." };
    xh.triggerFlag(reason);
    return { actual_state: "Flagged", message: `Case flagged: "${reason}".`, audit_logged: true };
  },
});

actionRegistry.register({
  name: "mark_case_reviewed",
  controller: "ClinicianReviewController",
  class: "C",
  description: "Mark case reviewed and proceed to Implant Sizing.",
  permissions: ["doctor"],
  requiresConfirmation: true,
  describeConfirmation: () => "Mark this case as reviewed and proceed to Implant Sizing?",
  parametersSchema: { type: "object", properties: {} },
  execute: async () => {
    const xh = workspaceContext.getHandler("XRay3D");
    if (!xh?.triggerMarkReviewed) return { success: false, message: "Open X-Ray & 3D Knee first." };
    xh.triggerMarkReviewed();
    return { actual_state: "Reviewed", message: "Case marked reviewed.", audit_logged: true };
  },
});
