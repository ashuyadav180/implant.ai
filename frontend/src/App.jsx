import React, { useEffect, useState } from "react";
import MainLayout from "./layouts/MainLayout";
import ReportModal from "./components/ReportModal";
import UploadStudyModal from "./components/UploadStudyModal";
import ResearchDisclaimer from "./components/ResearchDisclaimer";
import VoiceAssistant from "./components/VoiceAssistant";
import { subscribeVoiceCommands } from "./voice/voiceBus";
import { workspaceContext } from "./voice/workspaceContext";
import Overview from "./pages/Overview";
import XRay3DKnee from "./pages/XRay3DKnee";
import ImplantSizing from "./pages/ImplantSizing";
import MovementCheck from "./pages/MovementCheck";
import RecoveryTrends from "./pages/RecoveryTrends";
import ModelsValidation from "./pages/ModelsValidation";
import { api, clearAuthSession, getAuthToken, getStoredUser, setAuthSession } from "./services/api";

const PAGE_TITLES = {
  overview: "Overview",
  xray3d: "X-Ray & 3D Knee",
  implants: "Implant Sizing",
  movement: "Movement Check",
  recovery: "Recovery Trends",
  governance: "Models & Validation",
};

export default function App() {
  const [user, setUser] = useState(() => (getAuthToken() ? getStoredUser() : null));
  const [sessionError, setSessionError] = useState("");
  const [bootStatus, setBootStatus] = useState("Initializing research workspace...");
  const [activeTab, setActiveTab] = useState(() => {
    if (typeof window !== "undefined") {
      const p = new URLSearchParams(window.location.search).get("tab");
      if (p && PAGE_TITLES[p]) return p;
    }
    return "overview";
  });
  const [subjects, setSubjects] = useState([]);
  const [activeSubjectId, setActiveSubjectId] = useState(null);
  const [summary, setSummary] = useState(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [reportModalData, setReportModalData] = useState(null);
  const [reconRefreshKey, setReconRefreshKey] = useState(0);
  const [toast, setToast] = useState("");

  const bootstrapSession = async (attempt = 0) => {
    setSessionError("");
    try {
      const res = await api.initWorkspaceSession();
      setAuthSession(res.access_token, res.user, res.refresh_token);
      setUser(res.user);
    } catch (err) {
      const isVitest = typeof import.meta !== "undefined" && Boolean(import.meta.env?.VITEST);
      if (!isVitest && attempt < 5) {
        setBootStatus(`Waiting for backend server to initialize (retry ${attempt + 1}/5)...`);
        setTimeout(() => bootstrapSession(attempt + 1), 1500);
        return;
      }
      setSessionError(err.message || "Unable to connect to research workspace backend.");
    }
  };

  const loadWorkspaceData = async () => {
    try {
      const [sumRes, subjList] = await Promise.all([
        api.getDashboardSummary(),
        api.listSubjects(),
      ]);
      setSummary(sumRes);
      setSubjects(subjList);
      if (!activeSubjectId && subjList.length > 0) {
        setActiveSubjectId(subjList[0].id);
      }
    } catch {
      clearAuthSession();
      await bootstrapSession();
    }
  };

  useEffect(() => {
    if (!user) {
      bootstrapSession();
    } else {
      loadWorkspaceData();
    }
  }, [user]);

  useEffect(() => {
    const activeSubj = subjects.find((s) => s.id === activeSubjectId);
    workspaceContext.updateContext({
      activeSubjectId,
      subjectCode: activeSubj?.subject_code || "",
      kneeSide: activeSubj?.knee_side || "",
      currentPage: activeTab,
      userRole: user?.roles?.includes("doctor") ? "doctor" : user?.roles?.[0] || "researcher",
    });
  }, [activeSubjectId, subjects, activeTab, user]);

  useEffect(() => {
    return workspaceContext.registerHandlers("NavigationController", {
      setActiveTab,
      setActiveSubjectId,
      exportSummary: handleExportSummary,
    });
  }, [activeSubjectId]);

  useEffect(() => {
    return subscribeVoiceCommands(({ intent, params }) => {
      if (intent === "nav.go" && params?.tab) {
        setActiveTab(params.tab);
      } else if (intent === "report.export") {
        handleExportSummary();
      }
    });
  }, [activeSubjectId]);

  const handleExportSummary = async () => {
    if (!activeSubjectId) return;
    setExporting(true);
    try {
      const res = await api.exportReport(activeSubjectId);
      setReportModalData(res.report);
      setToast("Generated de-identified research summary report.");
      setTimeout(() => setToast(""), 3500);
    } finally {
      setExporting(false);
    }
  };

  if (!user) {
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24, background: "#f8fafc" }}>
        <div className="card" style={{ maxWidth: 480, width: "100%", textAlign: "center", display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ fontWeight: 800, fontSize: 20, color: "#0f172a" }}>OrthoIntelligence AI</div>
          <ResearchDisclaimer />
          {sessionError ? (
            <>
              <div className="badge badge-red" style={{ whiteSpace: "normal", padding: "8px 12px" }}>{sessionError}</div>
              <button className="btn btn-primary" onClick={() => bootstrapSession(0)}>Retry Workspace Connection</button>
            </>
          ) : (
            <div style={{ fontSize: 13.5, color: "#475569" }}>{bootStatus}</div>
          )}
        </div>
      </div>
    );
  }

  return (
    <MainLayout
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      pageTitle={PAGE_TITLES[activeTab] || "Overview"}
      subjects={subjects}
      activeSubjectId={activeSubjectId}
      onSelectSubject={setActiveSubjectId}
      onExportSummary={handleExportSummary}
      exporting={exporting}
      user={user}
    >
      {toast && (
        <div className="badge badge-green" style={{ padding: "8px 14px", borderRadius: 10, alignSelf: "flex-start" }}>
          {toast}
        </div>
      )}

      {activeTab === "overview" && (
        <Overview
          user={user}
          summary={summary}
          subjects={subjects}
          onNavigate={setActiveTab}
          onSelectSubjectAndNavigate={(id, tab) => {
            setActiveSubjectId(id);
            setActiveTab(tab);
          }}
          onOpenUpload={() => setUploadOpen(true)}
        />
      )}

      {activeTab === "xray3d" && (
        <XRay3DKnee
          key={`xray-${activeSubjectId}-${reconRefreshKey}`}
          subjectId={activeSubjectId}
          userRole={user?.roles?.includes("doctor") ? "doctor" : user?.roles?.[0] || "researcher"}
          onOpenUpload={() => setUploadOpen(true)}
          onProceedToImplants={() => setActiveTab("implants")}
          onRefreshSubjects={loadWorkspaceData}
        />
      )}

      {activeTab === "implants" && (
        <ImplantSizing
          subjectId={activeSubjectId}
          onRefreshSubjects={loadWorkspaceData}
        />
      )}

      {activeTab === "movement" && <MovementCheck subjectId={activeSubjectId} />}

      {activeTab === "recovery" && (
        <RecoveryTrends
          subjectId={activeSubjectId}
          subjectMeta={subjects.find((s) => s.id === activeSubjectId)}
        />
      )}

      {activeTab === "governance" && <ModelsValidation user={user} />}

      <ReportModal report={reportModalData} onClose={() => setReportModalData(null)} />

      <UploadStudyModal
        isOpen={uploadOpen}
        onClose={() => setUploadOpen(false)}
        subjects={subjects}
        activeSubjectId={activeSubjectId}
        onCompleted={async (newSubjId) => {
          await loadWorkspaceData();
          if (newSubjId) setActiveSubjectId(newSubjId);
          setReconRefreshKey((k) => k + 1);
          setActiveTab("xray3d");
        }}
      />
      <VoiceAssistant />
    </MainLayout>
  );
}
