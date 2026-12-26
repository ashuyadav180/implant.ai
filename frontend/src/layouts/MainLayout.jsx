import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  Box,
  ClipboardCheck,
  Compass,
  Download,
  Home,
  Lock,
  Mic,
  MicOff,
  PanelLeftClose,
  PanelLeftOpen,
  Ruler,
  ScanLine,
  TrendingUp,
} from "lucide-react";
import ResearchDisclaimer from "../components/ResearchDisclaimer";
import { subscribeVoiceStatus } from "../voice/voiceBus";

const NAV_ITEMS = [
  { id: "overview", label: "Overview", icon: Home },
  { id: "xray3d", label: "X-Ray & 3D Knee", icon: Box },
  { id: "xray_intel", label: "X-Ray & OA Intel", icon: ScanLine },
  { id: "planning", label: "Digital Twin & Studio", icon: Compass },
  { id: "implants", label: "Implant Sizing", icon: Ruler },
  { id: "movement", label: "Movement Check", icon: Activity },
  { id: "recovery", label: "Recovery Trends", icon: TrendingUp },
];

function caseStatusBadge(status, isSynthetic) {
  const s = (status || "").toLowerCase();
  if (s === "reviewed") {
    return { cls: "badge-green", text: isSynthetic ? "Reviewed (demo)" : "Reviewed" };
  }
  if (s === "flagged") return { cls: "badge-red", text: "Flagged" };
  if (s.includes("ready")) return { cls: "badge-amber", text: "Ready for review" };
  if (s.includes("process") || s.includes("progress")) return { cls: "badge-blue", text: "Processing" };
  return { cls: "badge-slate", text: status || "Uploaded" };
}

export default function MainLayout({
  activeTab,
  onSelectTab,
  pageTitle,
  subjects,
  activeSubjectId,
  onSelectSubject,
  onExportSummary,
  exporting,
  user,
  voiceEnabled = false,
  children,
}) {
  const activeSubj = subjects.find((s) => s.id === activeSubjectId);
  const badge = activeSubj ? caseStatusBadge(activeSubj.status, activeSubj.is_synthetic) : null;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem("orthointel_sidebar_collapsed") === "true";
    } catch {
      return false;
    }
  });
  const [voiceStatus, setVoiceStatus] = useState({
    connectionState: "Off",
    hudState: "Off",
    micActive: false,
    speaking: false,
    listening: false,
    muted: false,
    processing: false,
    error: false,
    transportMode: "idle",
  });

  useEffect(() => {
    return subscribeVoiceStatus((patch) => {
      setVoiceStatus((prev) => ({ ...prev, ...patch }));
    });
  }, []);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("orthointel_sidebar_collapsed", String(next));
      } catch { }
      return next;
    });
  };

  const resolvedVoiceLabel = (() => {
    if (voiceStatus.error || voiceStatus.connectionState === "Failed") return { label: "Voice: Error", cls: "badge-red", icon: "error" };
    if (voiceStatus.muted || voiceStatus.connectionState === "Paused") return { label: "Voice: Muted", cls: "badge-amber", icon: "off" };
    if (voiceStatus.speaking) return { label: "Voice: Speaking", cls: "badge-blue", icon: "on" };
    if (voiceStatus.processing || voiceStatus.connectionState === "Understanding..." || voiceStatus.connectionState === "Validating..." || voiceStatus.connectionState === "Executing...") {
      return { label: "Voice: Processing", cls: "badge-blue", icon: "on" };
    }
    if (voiceStatus.connectionState === "Confirmation Required") return { label: "Voice: Confirm", cls: "badge-amber", icon: "on" };
    if (voiceStatus.listening || voiceStatus.micActive) return { label: "Voice: Listening", cls: "badge-green", icon: "on" };
    return { label: "Voice: Off", cls: "badge-slate", icon: "off" };
  })();

  const isWideWorkspace = activeTab === "xray3d";

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarCollapsed ? "collapsed" : ""}`} aria-label="Workspace sidebar">
        <div>
          <div className="brand-header" style={{ justifyContent: sidebarCollapsed ? "center" : "space-between", padding: sidebarCollapsed ? "4px 0 16px" : "4px 6px 18px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
              <div className="brand-logo" title="OrthoIntelligence AI">OI</div>
              {!sidebarCollapsed && (
                <div>
                  <div className="brand-title">OrthoIntelligence</div>
                  <div className="brand-sub">Research Workspace</div>
                </div>
              )}
            </div>
            <button
              type="button"
              className="btn-icon-ghost"
              onClick={toggleSidebar}
              aria-label={sidebarCollapsed ? "Expand navigation sidebar" : "Collapse navigation sidebar"}
              title={sidebarCollapsed ? "Expand navigation" : "Collapse to icons"}
              data-action-id="toggle-sidebar"
            >
              {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            </button>
          </div>

          <nav className="nav-list" aria-label="Primary Workspace Navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  className={`nav-item ${isActive ? "active" : ""}`}
                  onClick={() => onSelectTab(item.id)}
                  title={item.label}
                  aria-label={item.label}
                  style={{ justifyContent: sidebarCollapsed ? "center" : "flex-start" }}
                >
                  <Icon size={17} />
                  {!sidebarCollapsed && <span>{item.label}</span>}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="sidebar-footer">
          <button
            className={`nav-item ${activeTab === "governance" ? "active" : ""}`}
            onClick={() => onSelectTab("governance")}
            title="Models & Validation"
            aria-label="Models & Validation"
            style={{ justifyContent: sidebarCollapsed ? "center" : "flex-start" }}
          >
            <ClipboardCheck size={17} />
            {!sidebarCollapsed && <span>Models & Validation</span>}
          </button>

          <div className="user-chip" title={`${user?.full_name || "Clinician"} — ${user?.title || "Orthopaedic Researcher"} (${(user?.roles || []).join(", ")})`}>
            <div className="user-chip-left" style={{ justifyContent: sidebarCollapsed ? "center" : "flex-start", width: "100%" }}>
              <div className="avatar-circle">{user?.initials || "OR"}</div>
              {!sidebarCollapsed && (
                <div style={{ minWidth: 0 }}>
                  <div className="user-name">{user?.full_name || "Research User"}</div>
                  <div className="user-role">{user?.title || "Orthopaedic Researcher"}</div>
                </div>
              )}
            </div>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left" style={{ flexWrap: "wrap" }}>
            <h1 className="page-title">{pageTitle}</h1>
            <ResearchDisclaimer compact />
            {badge && (
              <span className={`badge ${badge.cls}`} data-testid="header-case-status">
                {activeSubj?.is_locked && <Lock size={11} />}
                {badge.text}
              </span>
            )}
          </div>

          <div className="topbar-right">
            {voiceEnabled && (
              <span
                className={`badge ${resolvedVoiceLabel.cls}`}
                data-testid="navbar-voice-status"
                title={`OrthoVoice status (${voiceStatus.transportMode || "on-device"})`}
                style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                {resolvedVoiceLabel.icon === "error" ? (
                  <AlertCircle size={12} />
                ) : resolvedVoiceLabel.icon === "off" ? (
                  <MicOff size={12} />
                ) : (
                  <Mic size={12} />
                )}
                {resolvedVoiceLabel.label}
              </span>
            )}
            <select
              className="subject-select-pill"
              aria-label="Active Research Subject"
              value={activeSubjectId || ""}
              onChange={(e) => onSelectSubject(Number(e.target.value))}
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.subject_code} · {s.knee_side}
                </option>
              ))}
            </select>

            <button
              className="btn btn-secondary"
              onClick={onExportSummary}
              disabled={exporting || !activeSubjectId}
            >
              <Download size={15} />
              <span>{exporting ? "Exporting..." : "Export Summary"}</span>
            </button>
          </div>
        </header>

        <main className={`page-content ${isWideWorkspace ? "page-content-wide" : ""}`}>{children}</main>
      </div>
    </div>
  );
}
