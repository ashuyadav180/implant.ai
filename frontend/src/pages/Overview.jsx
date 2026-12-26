import React from "react";
import {
  Activity,
  ArrowRight,
  Box,
  Compass,
  Ruler,
  ScanLine,
  TrendingUp,
  Upload,
  Users,
} from "lucide-react";
import SyntheticDataBadge from "../components/SyntheticDataBadge";

function statusBadge(status, isSynthetic) {
  const s = (status || "").toLowerCase();
  if (s === "reviewed") {
    return { cls: "badge-green", text: isSynthetic ? "Reviewed (demo)" : "Reviewed" };
  }
  if (s === "flagged") return { cls: "badge-red", text: "Flagged" };
  if (s.includes("ready")) return { cls: "badge-amber", text: "Ready for review" };
  if (s.includes("process") || s.includes("progress")) return { cls: "badge-blue", text: "Processing" };
  return { cls: "badge-slate", text: status || "Uploaded" };
}

export default function Overview({
  user,
  summary,
  subjects,
  onSelectSubjectAndNavigate,
  onNavigate,
  onOpenUpload,
}) {
  const kpis = summary?.kpis || {
    research_subjects: subjects.length,
    active_this_week: subjects.length,
    completed_reconstructions: subjects.length,
    movement_sessions: subjects.length,
  };

  const lastName = user?.full_name?.split(" ").slice(-1)[0] || "Researcher";

  const workspaces = [
    {
      id: "xray3d",
      title: "X-Ray & 3D Knee",
      desc: "Inspect AP/lateral X-rays, estimated 3D knee geometry, and anatomical measurements.",
      icon: Box,
      iconBg: "#eaf2fe",
      iconColor: "#1a56b0",
    },
    {
      id: "xray_intel",
      title: "X-Ray & OA Intelligence",
      desc: "16-parameter LAMA alignment, CPAK phenotyping, and KOALA KL/OARSI osteoarthritis estimates.",
      icon: ScanLine,
      iconBg: "#e0f2fe",
      iconColor: "#0369a1",
    },
    {
      id: "planning",
      title: "Digital Twin & Studio",
      desc: "0–135° kinematic twin, Mako/ROSA gap balancing, and Kabsch+ICP 3D registration simulator.",
      icon: Compass,
      iconBg: "#ede9fe",
      iconColor: "#6d28d9",
    },
    {
      id: "implants",
      title: "Implant Sizing",
      desc: "Compare knee dimensions in millimetres against illustrative or source-linked implant catalogues.",
      icon: Ruler,
      iconBg: "#e6f6f0",
      iconColor: "#0f766e",
    },
    {
      id: "movement",
      title: "Movement Check",
      desc: "Estimate knee flexion angles and repetitions from camera or uploaded video.",
      icon: Activity,
      iconBg: "#dcfce7",
      iconColor: "#15803d",
    },
    {
      id: "recovery",
      title: "Recovery Trends",
      desc: "Track knee flexion over time and review research trend estimates.",
      icon: TrendingUp,
      iconBg: "#fef3c7",
      iconColor: "#b45309",
    },
  ];

  return (
    <>
      <section className="welcome-banner">
        <div>
          <h2 className="welcome-title">Welcome back, {user?.full_name || lastName}</h2>
          <p className="welcome-desc">
            Upload de-identified knee X-rays to generate an estimated 3D model, compare implant dimensions, or review movement sessions for clinician sign-off.
          </p>
        </div>
        <button className="btn btn-primary" onClick={onOpenUpload}>
          <Upload size={16} />
          <span>Upload Knee X-Rays</span>
        </button>
      </section>

      <section className="grid-3">
        <div className="kpi-card">
          <div className="kpi-top">
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span>Research Subjects</span>
              <SyntheticDataBadge />
            </div>
            <div className="kpi-icon-box" style={{ background: "#eaf2fe", color: "#1a56b0" }}>
              <Users size={18} />
            </div>
          </div>
          <div className="kpi-bottom">
            <span className="kpi-value">{kpis.research_subjects}</span>
            <span className="kpi-meta">{kpis.active_this_week} in demo cohort</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span>3D Knee Models</span>
              <SyntheticDataBadge />
            </div>
            <div className="kpi-icon-box" style={{ background: "#e0f2fe", color: "#0369a1" }}>
              <Box size={18} />
            </div>
          </div>
          <div className="kpi-bottom">
            <span className="kpi-value">{kpis.completed_reconstructions}</span>
            <span className="badge badge-green">Ready for review</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span>Movement Sessions</span>
              <SyntheticDataBadge />
            </div>
            <div className="kpi-icon-box" style={{ background: "#dcfce7", color: "#15803d" }}>
              <Activity size={18} />
            </div>
          </div>
          <div className="kpi-bottom">
            <span className="kpi-value">{kpis.movement_sessions}</span>
            <span className="kpi-meta">Camera pose & angles</span>
          </div>
        </div>
      </section>

      <section>
        <h3 className="card-title" style={{ marginBottom: 12 }}>Choose a Workspace</h3>
        <div className="grid-4">
          {workspaces.map((ws) => {
            const Icon = ws.icon;
            return (
              <div
                key={ws.id}
                className="workspace-card"
                onClick={() => onNavigate(ws.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && onNavigate(ws.id)}
              >
                <div>
                  <div
                    className="kpi-icon-box"
                    style={{ background: ws.iconBg, color: ws.iconColor, marginBottom: 12 }}
                  >
                    <Icon size={18} />
                  </div>
                  <h4>{ws.title}</h4>
                  <p>{ws.desc}</p>
                </div>
                <span className="workspace-link">
                  Open <ArrowRight size={14} />
                </span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Recent Cases</h3>
          </div>
          <span style={{ fontSize: 12.5, color: "#64748b" }}>
            Click any row to review X-rays and 3D results
          </span>
        </div>

        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Subject</th>
                <th>X-Ray Quality</th>
                <th>3D Model</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {subjects.map((s) => {
                const badge = statusBadge(s.status, s.is_synthetic);
                return (
                  <tr
                    key={s.id}
                    className="clickable-row"
                    onClick={() => onSelectSubjectAndNavigate(s.id, "xray3d")}
                  >
                    <td style={{ fontWeight: 600 }}>
                      {s.subject_code} · {s.knee_side}
                    </td>
                    <td>
                      <span className="badge badge-green">{s.xray_quality_label || "Clear"}</span>
                    </td>
                    <td>
                      {s.reconstruction_progress < 100 ? (
                        <span style={{ color: "#1a56b0", fontWeight: 600 }}>
                          Building 3D model ({s.reconstruction_progress}%)
                        </span>
                      ) : (
                        "Complete"
                      )}
                    </td>
                    <td>
                      <span className={`badge ${badge.cls}`}>{badge.text}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
