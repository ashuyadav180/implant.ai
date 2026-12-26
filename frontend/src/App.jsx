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
import XRayIntelligence from "./pages/XRayIntelligence";
import SurgicalPlanningStudio from "./pages/SurgicalPlanningStudio";
import ImplantSizing from "./pages/ImplantSizing";
import MovementCheck from "./pages/MovementCheck";
import RecoveryTrends from "./pages/RecoveryTrends";
import ModelsValidation from "./pages/ModelsValidation";
import { api, clearAuthSession, getAuthToken, getStoredUser, setAuthSession } from "./services/api";

const PAGE_TITLES = {
  overview: "Overview",
  xray3d: "X-Ray & 3D Knee",
  xray_intel: "X-Ray & OA Intelligence",
  planning: "Digital Twin & Surgical Studio",
  implants: "Implant Sizing",
  movement: "Movement Check",
  recovery: "Recovery Trends",
  governance: "Models & Validation",
};

const DEFAULT_WORKSPACE_USER = {
  id: 1,
  email: "dr.vance@orthointel.org",
  full_name: "Dr. Elena Vance",
  title: "Orthopaedic Researcher",
  initials: "EV",
  roles: ["doctor", "researcher"],
};

export default function App() {
  const [user, setUser] = useState(() => (getAuthToken() ? getStoredUser() : DEFAULT_WORKSPACE_USER));
  const [offlinePreview, setOfflinePreview] = useState(false);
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

  const bootstrapSession = async () => {
    try {
      const res = await api.initWorkspaceSession();
      setAuthSession(res.access_token, res.user, res.refresh_token);
      setUser(res.user);
      setOfflinePreview(res.access_token === "static-demo-token");
    } catch {
      // Never block opening the workspace with a full-screen error card
      setOfflinePreview(true);
      setUser((prev) => prev || DEFAULT_WORKSPACE_USER);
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
    if (!getAuthToken()) {
      bootstrapSession().then(() => loadWorkspaceData());
    } else {
      loadWorkspaceData();
    }
  }, []);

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
      voiceEnabled={activeTab === "xray3d"}
    >
      {offlinePreview && (
        <div className="badge badge-amber" style={{ padding: "7px 12px", borderRadius: 10, alignSelf: "flex-start" }}>
          Standalone static preview mode (synthetic demo data). Connect FastAPI backend via VITE_API_BASE_URL for live AI inference &amp; uploads.
        </div>
      )}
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

      {activeTab === "xray_intel" && (
        <XRayIntelligence
          subjects={subjects}
          activeSubjectId={activeSubjectId}
          onSelectSubject={setActiveSubjectId}
        />
      )}

      {activeTab === "planning" && (
        <SurgicalPlanningStudio
          subjects={subjects}
          activeSubjectId={activeSubjectId}
          onSelectSubject={setActiveSubjectId}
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
      {activeTab === "xray3d" && <VoiceAssistant />}
    </MainLayout>
  );
}
