import { handleStaticFallbackRequest } from "./staticFallback";

const TOKEN_KEY = "orthointel_token";
const REFRESH_KEY = "orthointel_refresh_token";
const USER_KEY = "orthointel_user";
const API_BASE = (import.meta.env?.VITE_API_BASE_URL || "").replace(/\/$/, "");
const DEMO_USER_FALLBACK = {
  id: 1,
  email: "dr.vance@orthointel.org",
  full_name: "Dr. Elena Vance",
  title: "Orthopaedic Researcher",
  initials: "EV",
  roles: ["doctor", "researcher"],
};

export function resolveApiUrl(path) {
  if (!path || !API_BASE) return path;
  return path.startsWith("/") ? `${API_BASE}${path}` : path;
}

export function getAuthToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthSession(token, user, refreshToken = "") {
  localStorage.setItem(TOKEN_KEY, token);
  if (refreshToken) {
    localStorage.setItem(REFRESH_KEY, refreshToken);
  }
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuthSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_KEY);
  localStorage.removeItem(USER_KEY);
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function getRefreshToken() {
  return localStorage.getItem(REFRESH_KEY);
}

export function withMediaToken(url) {
  if (!url) return url;
  const resolved = resolveApiUrl(url);
  const token = getAuthToken();
  if (!token) return resolved;
  const sep = resolved.includes("?") ? "&" : "?";
  return `${resolved}${sep}token=${encodeURIComponent(token)}`;
}

async function tryRefreshAccessToken() {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return null;
  try {
    const res = await fetch(resolveApiUrl("/api/auth/refresh"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.access_token && data?.user) {
      setAuthSession(data.access_token, data.user, data.refresh_token || refreshToken);
      return data.access_token;
    }
    return null;
  } catch {
    return null;
  }
}

export async function apiFetch(path, options = {}, _retried = false) {
  const token = getAuthToken();
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const isVitest = typeof import.meta !== "undefined" && Boolean(import.meta.env?.VITEST);
  let res;
  try {
    res = await fetch(resolveApiUrl(path), { ...options, headers });
  } catch (netErr) {
    if (!isVitest) {
      if (path === "/api/auth/workspace-session") {
        return { access_token: "static-demo-token", refresh_token: "", user: DEMO_USER_FALLBACK };
      }
      return handleStaticFallbackRequest(path);
    }
    throw netErr;
  }

  // In static/preview deployments without a backend (404/502/503/500 on GET/bootstrap/match), open directly in demo preview mode
  if (
    !isVitest &&
    !res.ok &&
    (res.status === 404 || res.status === 502 || res.status === 503 || (res.status >= 500 && !API_BASE))
  ) {
    if (path === "/api/auth/workspace-session") {
      return { access_token: "static-demo-token", refresh_token: "", user: DEMO_USER_FALLBACK };
    }
    const fallbackAllowedPaths =
      path.startsWith("/api/implants/match") ||
      path.startsWith("/api/reports/export") ||
      path.startsWith("/api/validation/run") ||
      path.startsWith("/api/recovery/");
    if ((options.method || "GET").toUpperCase() === "GET" || fallbackAllowedPaths) {
      return handleStaticFallbackRequest(path);
    }
  }
  if (
    res.status === 401 &&
    !_retried &&
    !path.startsWith("/api/auth/login") &&
    !path.startsWith("/api/auth/refresh")
  ) {
    const refreshed = await tryRefreshAccessToken();
    if (refreshed) {
      return apiFetch(path, options, true);
    }
    clearAuthSession();
  } else if (res.status === 401) {
    clearAuthSession();
  }

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    let detailMsg = data?.error?.message || data?.detail;
    if (Array.isArray(detailMsg)) {
      detailMsg = detailMsg
        .map((d) => `${Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : "field"}: ${d.msg}`)
        .join("; ");
    }
    const friendly =
      (typeof detailMsg === "string" && detailMsg) ||
      (res.status >= 500
        ? "Server encountered an internal error. Please try again."
        : `Request could not be completed (${res.status}).`);
    throw new Error(friendly);
  }
  return data;
}

export const api = {
  initWorkspaceSession: () =>
    apiFetch("/api/auth/workspace-session", { method: "POST" }),
  login: (email, password) =>
    apiFetch("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  register: (payload) =>
    apiFetch("/api/auth/register", { method: "POST", body: JSON.stringify(payload) }),
  me: () => apiFetch("/api/auth/me"),

  getDashboardSummary: () => apiFetch("/api/dashboard/summary"),
  listSubjects: () => apiFetch("/api/subjects"),
  createSubject: (payload) =>
    apiFetch("/api/subjects", { method: "POST", body: JSON.stringify(payload) }),

  uploadStudy: (formData) =>
    apiFetch("/api/imaging/upload", { method: "POST", body: formData }),
  startReconstruction: (studyId) =>
    apiFetch(`/api/reconstruction/${studyId}/run`, { method: "POST" }),
  getJobStatus: (jobId) => apiFetch(`/api/jobs/${jobId}`),
  getLatestReconstruction: (subjectId) =>
    apiFetch(`/api/reconstruction/subject/${subjectId}/latest`),
  getReconstruction: (reconId) =>
    apiFetch(`/api/reconstruction/${reconId}`),
  getQualityReport: (reconId) =>
    apiFetch(`/api/reconstruction/${reconId}/quality-report`),
  runCtValidation: (reconId) =>
    apiFetch(`/api/reconstruction/${reconId}/ct-validate`, { method: "POST" }),
  getMeshJson: (url) => apiFetch(url),
  getMeasurements: (reconId) => apiFetch(`/api/anatomy/${reconId}/measurements`),

  updateLandmark: (landmarkId, payload) =>
    apiFetch(`/api/anatomy/landmarks/${landmarkId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  getImplantCatalogue: (manufacturer = "", componentType = "") => {
    const params = new URLSearchParams();
    if (manufacturer) params.set("manufacturer", manufacturer);
    if (componentType) params.set("component_type", componentType);
    return apiFetch(`/api/implants/catalogue?${params.toString()}`);
  },
  matchImplants: (payload) =>
    apiFetch("/api/implants/match", { method: "POST", body: JSON.stringify(payload) }),
  recordImplantDecision: (payload) =>
    apiFetch("/api/implants/decision", { method: "POST", body: JSON.stringify(payload) }),
  addImplantCatalogueEntry: (payload) =>
    apiFetch("/api/implants/catalogue", { method: "POST", body: JSON.stringify(payload) }),
  getImplantHistory: (subjectId) => apiFetch(`/api/implants/history/${subjectId}`),

  getMovementSessions: (subjectId) => apiFetch(`/api/movement/${subjectId}`),
  analyseMovement: (payload) =>
    apiFetch("/api/movement/analyse", { method: "POST", body: JSON.stringify(payload) }),
  uploadMovementVideo: (formData) =>
    apiFetch("/api/movement/upload-video", { method: "POST", body: formData }),

  getRecoveryTrends: (subjectId) => apiFetch(`/api/recovery/${subjectId}/trends`),
  predictRecovery: (payload) =>
    apiFetch("/api/recovery/predict", { method: "POST", body: JSON.stringify(payload) }),
  addRecoveryObservation: (payload) =>
    apiFetch("/api/recovery/observations", { method: "POST", body: JSON.stringify(payload) }),

  listModels: () => apiFetch("/api/models"),
  getModelDatasheet: (modelId) => apiFetch(`/api/models/${encodeURIComponent(modelId)}/datasheet`),
  listDatasets: () => apiFetch("/api/datasets"),
  listValidationRuns: () => apiFetch("/api/validation/runs"),
  runValidation: (module = "All") =>
    apiFetch("/api/validation/run", { method: "POST", body: JSON.stringify({ module }) }),
  submitReview: (payload) =>
    apiFetch("/api/reviews", { method: "POST", body: JSON.stringify(payload) }),
  exportReport: (subjectId) =>
    apiFetch("/api/reports/export", {
      method: "POST",
      body: JSON.stringify({ subject_id: subjectId, report_format: "json" }),
    }),
  listUsers: () => apiFetch("/api/admin/users"),
  updateUserRole: (userId, payload) =>
    apiFetch(`/api/admin/users/${userId}/role`, { method: "PUT", body: JSON.stringify(payload) }),
  listAuditLogs: () => apiFetch("/api/admin/audit-logs"),

  getCaseSuggestions: (caseId, regenerate = false) =>
    apiFetch(`/api/cases/${caseId}/suggestions${regenerate ? "?regenerate=true" : ""}`),
  previewSuggestionWhatIf: (caseId, payload) =>
    apiFetch(`/api/cases/${caseId}/suggestions/preview`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  decideSuggestion: (suggestionId, payload) =>
    apiFetch(`/api/suggestions/${suggestionId}/decision`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  reverseSuggestion: (suggestionId, payload) =>
    apiFetch(`/api/suggestions/${suggestionId}/reverse`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  exportSuggestionsAudit: (caseId) =>
    apiFetch(`/api/cases/${caseId}/suggestions/export`),
  logReviewFirst: (caseId, payload) =>
    apiFetch(`/api/cases/${caseId}/review-first-log`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateCalibration: (reconId, payload) =>
    apiFetch(`/api/reconstruction/${reconId}/calibration`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  exportFhirBundle: (subjectId) => apiFetch(`/api/interop/fhir/subject/${subjectId}/bundle`),
  createVoiceRealtimeSession: (payload) =>
    apiFetch("/api/voice/realtime/session", { method: "POST", body: JSON.stringify(payload) }),
  sendGeminiVoiceTurn: (payload) =>
    apiFetch("/api/voice/gemini/turn", { method: "POST", body: JSON.stringify(payload) }),
  executeVoiceBackendAction: (payload) =>
    apiFetch("/api/voice/execute", { method: "POST", body: JSON.stringify(payload) }),
  planVoiceActions: (payload) =>
    apiFetch("/api/voice/plan", { method: "POST", body: JSON.stringify(payload) }),
  auditVoiceAction: (payload) =>
    apiFetch("/api/voice/audit", { method: "POST", body: JSON.stringify(payload) }),
  getVoiceDiagnostics: () => apiFetch("/api/voice/diagnostics"),

  // Phase 1 & 2: X-Ray & OA Intelligence
  classifyXray: (payload) =>
    apiFetch("/api/xray/classify", { method: "POST", body: JSON.stringify(payload) }),
  checkXrayQuality: (payload) =>
    apiFetch("/api/xray/quality-check", { method: "POST", body: JSON.stringify(payload) }),
  analyzeXrayIntelligence: (payload) =>
    apiFetch("/api/xray/analyze", { method: "POST", body: JSON.stringify(payload) }),
  getXrayExtendedMeasurements: (studyId, fullLength = false) =>
    apiFetch(`/api/xray/${studyId}/measurements?full_length_imaging=${fullLength ? "true" : "false"}`),
  compareXrays: (payload) =>
    apiFetch("/api/xray/compare", { method: "POST", body: JSON.stringify(payload) }),
  getOsteoarthritisResults: (studyId) =>
    apiFetch(`/api/osteoarthritis/${studyId}/results`),

  // Phase 3, 4 & 5: Digital Twin, Surgical Planning Studio, Registration & Follow-up
  simulateDigitalTwin: (payload) =>
    apiFetch("/api/digital-twin/simulate", { method: "POST", body: JSON.stringify(payload) }),
  compareKinematicSessions: (payload) =>
    apiFetch("/api/digital-twin/compare-sessions", { method: "POST", body: JSON.stringify(payload) }),
  simulateJointBalance: (payload) =>
    apiFetch("/api/planning/balance", { method: "POST", body: JSON.stringify(payload) }),
  computeStrategyPlan: (payload) =>
    apiFetch("/api/planning/strategy", { method: "POST", body: JSON.stringify(payload) }),
  listSubjectPlans: (subjectId) => apiFetch(`/api/planning/${subjectId}/plans`),
  reviewSurgicalPlan: (planId, payload) =>
    apiFetch(`/api/planning/plans/${planId}/review`, { method: "POST", body: JSON.stringify(payload) }),
  listSurgeonPreferences: () => apiFetch("/api/planning/preferences"),
  createSurgeonPreference: (payload) =>
    apiFetch("/api/planning/preferences", { method: "POST", body: JSON.stringify(payload) }),
  computeImplantCoverage: (payload) =>
    apiFetch("/api/implants/coverage", { method: "POST", body: JSON.stringify(payload) }),
  simulateRegistration: (payload) =>
    apiFetch("/api/registration/simulate", { method: "POST", body: JSON.stringify(payload) }),
  getFollowupTimeline: (subjectId) => apiFetch(`/api/followup/${subjectId}`),
  createFollowupVisit: (payload) =>
    apiFetch("/api/followup/visits", { method: "POST", body: JSON.stringify(payload) }),
  getStudySafetyCheck: (studyId) => apiFetch(`/api/xray/${studyId}/safety-check`),
  getDicomCapabilities: () => apiFetch("/api/xray/dicom-capabilities"),
};
