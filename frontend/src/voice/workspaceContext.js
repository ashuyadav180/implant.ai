/**
 * Compact Workspace Context Snapshot & Conversational Reference Resolver.
 * Holds references to active page handlers without duplicating state or Three.js scenes.
 */

class WorkspaceContextStore {
  constructor() {
    this.snapshot = {
      activeSubjectId: null,
      subjectCode: "",
      kneeSide: "",
      activeStudyId: null,
      currentPage: "overview",
      viewerMode: "normal",
      cameraPreset: "iso",
      previousCameraPreset: null,
      selectedBone: null,
      visibleBones: { femur: true, tibia: true, patella: true, fibula: true },
      selectedOverlay: null,
      selectedMeasurement: null,
      previousMeasurement: null,
      calibrationConfirmed: false,
      calibrationSource: "",
      calibrationMmPerPx: null,
      reconstructionId: null,
      resultVersion: 1,
      uncertaintyLevel: "Moderate",
      uncertaintyCauses: [],
      cutPreviewState: {
        active: false,
        femoralVisible: false,
        tibialVisible: false,
        selectedPlane: null,
        femoralCutMm: 9.0,
        femoralValgusDeg: 5.0,
        tibialCutMm: 8.0,
        tibialSlopeDeg: 3.0,
        opacity: 0.35,
      },
      reviewStatus: "Ready for review",
      userRole: "doctor",
      lastSpokenSummary: "",
      lastMeasurementPair: [],
    };
    this.handlers = new Map();
    this.listeners = new Set();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _notify() {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  updateContext(patch) {
    if (patch.cameraPreset && patch.cameraPreset !== this.snapshot.cameraPreset) {
      this.snapshot.previousCameraPreset = this.snapshot.cameraPreset;
    }
    if (patch.selectedMeasurement && patch.selectedMeasurement !== this.snapshot.selectedMeasurement) {
      this.snapshot.previousMeasurement = this.snapshot.selectedMeasurement;
      const pair = [this.snapshot.selectedMeasurement, patch.selectedMeasurement].filter(Boolean);
      this.snapshot.lastMeasurementPair = pair;
    }
    this.snapshot = { ...this.snapshot, ...patch };
    this._notify();
  }

  registerHandlers(groupName, handlerMap) {
    this.handlers.set(groupName, handlerMap);
    return () => {
      if (this.handlers.get(groupName) === handlerMap) {
        this.handlers.delete(groupName);
      }
    };
  }

  getHandler(groupName) {
    return this.handlers.get(groupName) || null;
  }

  getSnapshot() {
    return {
      ...this.snapshot,
      availableHandlers: Array.from(this.handlers.keys()),
    };
  }
}

export const workspaceContext = new WorkspaceContextStore();
