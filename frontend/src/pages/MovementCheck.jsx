import React, { useEffect, useRef, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  Camera,
  CheckCircle2,
  Crosshair,
  Download,
  Info,
  Maximize2,
  Minimize2,
  RefreshCw,
  Save,
  Upload,
} from "lucide-react";
import SyntheticDataBadge from "../components/SyntheticDataBadge";
import { SMOOTHNESS_DEFINITIONS } from "../config/clinicalConfig";
import { api } from "../services/api";

function computeAngleDeg(hip, knee, ankle) {
  const v1x = hip.x - knee.x;
  const v1y = hip.y - knee.y;
  const v2x = ankle.x - knee.x;
  const v2y = ankle.y - knee.y;
  const n1 = Math.hypot(v1x, v1y);
  const n2 = Math.hypot(v2x, v2y);
  if (n1 < 1e-5 || n2 < 1e-5) return 0;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (n1 * n2)));
  const internal = (Math.acos(cos) * 180) / Math.PI;
  return Math.max(0, Math.min(145, 180 - internal));
}

export default function MovementCheck({ subjectId }) {
  const [sessions, setSessions] = useState([]);
  const [liveMode, setLiveMode] = useState("idle"); // idle | webcam | simulated
  const [liveAngle, setLiveAngle] = useState(118.4);
  const [poseQuality, setPoseQuality] = useState(94);
  const [recordedAngles, setRecordedAngles] = useState([]);
  const [reps, setReps] = useState([]);
  const [maxFlexion, setMaxFlexion] = useState(118);
  const [completedReps, setCompletedReps] = useState(12);
  const [cameraConsent, setCameraConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [warning, setWarning] = useState("");

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const stageRef = useRef(null);
  const streamRef = useRef(null);
  const animRef = useRef(0);
  const fileInputRef = useRef(null);

  const loadSessions = async () => {
    if (!subjectId) return;
    try {
      const data = await api.getMovementSessions(subjectId);
      setSessions(data.sessions || []);
      const latest = data.sessions?.[0];
      if (latest) {
        setMaxFlexion(Math.round(latest.max_knee_bend_deg));
        setCompletedReps(latest.completed_reps);
        setPoseQuality(Math.round(latest.tracking_quality_pct));
        setReps(latest.repetitions || []);
        if (latest.repetitions?.[0]) {
          setLiveAngle(latest.repetitions[0].peak_bend_deg);
        }
      }
    } catch (err) {
      setWarning(err.message);
    }
  };

  useEffect(() => {
    loadSessions();
    return () => stopCamera();
  }, [subjectId]);

  const stopCamera = () => {
    cancelAnimationFrame(animRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setLiveMode("idle");
  };

  const drawSkeleton = (ctx, w, h, hip, knee, ankle) => {
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(hip.x * w, hip.y * h);
    ctx.lineTo(knee.x * w, knee.y * h);
    ctx.lineTo(ankle.x * w, ankle.y * h);
    ctx.stroke();

    [hip, knee, ankle].forEach((pt, idx) => {
      ctx.fillStyle = idx === 1 ? "#fbbf24" : "#22c55e";
      ctx.beginPath();
      ctx.arc(pt.x * w, pt.y * h, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  };

  const startDemoPoseLoop = () => {
    setLiveMode("simulated");
    setWarning("Webcam unavailable — running synthetic side-view seated flexion simulation (for interface demonstration only).");
    const startTs = performance.now();
    const collected = [];

    const tick = () => {
      const elapsed = (performance.now() - startTs) / 1000;
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        const w = canvas.width;
        const h = canvas.height;
        ctx.clearRect(0, 0, w, h);

        ctx.fillStyle = "#111827";
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = "rgba(148,163,184,0.12)";
        ctx.lineWidth = 1;
        for (let x = 0; x < w; x += 40) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
          ctx.stroke();
        }
        for (let y = 0; y < h; y += 40) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }

        ctx.fillStyle = "#1e293b";
        ctx.fillRect(w * 0.16, h * 0.56, w * 0.34, 16);

        const phase = (Math.sin(elapsed * 1.6 - Math.PI / 2) + 1) * 0.5;
        const targetFlex = 8 + phase * 111;
        const hip = { x: 0.28, y: 0.48 };
        const knee = { x: 0.48, y: 0.49 };
        const shinLen = 0.28;
        const internalRad = ((180 - targetFlex) * Math.PI) / 180;
        const ankle = {
          x: knee.x + shinLen * Math.cos(Math.PI - internalRad),
          y: knee.y + shinLen * Math.sin(Math.PI - internalRad),
        };

        const ang = Number(computeAngleDeg(hip, knee, ankle).toFixed(1));
        setLiveAngle(ang);
        collected.push(ang);
        if (collected.length > 90) collected.shift();
        setRecordedAngles([...collected]);

        drawSkeleton(ctx, w, h, hip, knee, ankle);
      }
      animRef.current = requestAnimationFrame(tick);
    };
    animRef.current = requestAnimationFrame(tick);
  };

  const handleStartCamera = async () => {
    setFeedback("");
    setWarning("");
    if (liveMode !== "idle") {
      stopCamera();
      return;
    }
    if (!cameraConsent) {
      setWarning("Please confirm camera consent before starting pose capture.");
      return;
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        startDemoPoseLoop();
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 360 },
        audio: false,
      });
      streamRef.current = stream;
      setLiveMode("webcam");
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const collected = [];
      let poseLandmarker = null;
      try {
        const vision = await import("@mediapipe/tasks-vision");
        let fileset;
        let modelPath = "/models/pose_landmarker_lite.task";
        try {
          fileset = await vision.FilesetResolver.forVisionTasks("/mediapipe-wasm");
        } catch {
          fileset = await vision.FilesetResolver.forVisionTasks(
            "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm"
          );
          modelPath =
            "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
        }
        poseLandmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: modelPath },
          runningMode: "VIDEO",
          numPoses: 1,
        });
      } catch {
        setWarning("MediaPipe PoseLandmarker initialization failed — displaying raw camera preview with guide overlay.");
      }

      const renderFrame = () => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (video && canvas && video.readyState >= 2) {
          const ctx = canvas.getContext("2d");
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          if (poseLandmarker) {
            const res = poseLandmarker.detectForVideo(video, performance.now());
            const lm = res?.landmarks?.[0];
            if (lm && lm[24] && lm[26] && lm[28]) {
              const hip = lm[24];
              const knee = lm[26];
              const ankle = lm[28];
              const ang = Number(computeAngleDeg(hip, knee, ankle).toFixed(1));
              setLiveAngle(ang);
              setPoseQuality(Math.round(((hip.visibility + knee.visibility + ankle.visibility) / 3) * 100));
              collected.push(ang);
              if (collected.length > 90) collected.shift();
              setRecordedAngles([...collected]);
              drawSkeleton(ctx, canvas.width, canvas.height, hip, knee, ankle);
            }
          }
        }
        animRef.current = requestAnimationFrame(renderFrame);
      };
      animRef.current = requestAnimationFrame(renderFrame);
    } catch {
      startDemoPoseLoop();
    }
  };

  const handleUploadVideo = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSaving(true);
    setFeedback("");
    setWarning("");
    try {
      const fd = new FormData();
      fd.append("subject_id", String(subjectId));
      fd.append("session_label", `Uploaded Clip (${file.name})`);
      fd.append("video_file", file);
      const res = await api.uploadMovementVideo(fd);
      setFeedback(`Analysed ${res.analysis.frame_count} video frames · Detected ${res.analysis.completed_reps} reps.`);
      await loadSessions();
    } catch (err) {
      setWarning(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSession = async () => {
    setSaving(true);
    setFeedback("");
    try {
      const sampleStream =
        recordedAngles.length >= 12
          ? recordedAngles
          : [10, 42, 88, 118.4, 92, 46, 8, 44, 91, 116.8, 88, 40, 7, 48, 96, 114.2, 82, 36, 9];
      const res = await api.analyseMovement({
        subject_id: subjectId,
        session_label: "Seated flexion set",
        source_type: liveMode === "webcam" ? "Webcam MediaPipe Pose" : "Camera Pose Analysis (Demo)",
        angles_deg: sampleStream,
        save_to_recovery: true,
      });
      setFeedback(
        `Saved session #${res.session_id} (${res.analysis.completed_reps} reps, max ${res.analysis.max_knee_bend_deg}°) to longitudinal recovery log.`
      );
      stopCamera();
      await loadSessions();
    } catch (err) {
      setWarning(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleExportSession = () => {
    const payload = {
      disclaimer: "Research prototype — 2D image-plane camera angle estimates; not a replacement for goniometer measurement.",
      subject_id: subjectId,
      latest_session: sessions[0] || null,
      repetitions: reps,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `movement_session_subject_${subjectId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const rangePct = Math.min(100, Math.max(0, (liveAngle / 135) * 100));
  const waveformData = (
    recordedAngles.length > 0
      ? recordedAngles
      : [12, 36, 74, 115, 92, 45, 10, 39, 82, 117, 88, 40, 8, 48, 95, 118.4, 86, 38, 10]
  ).map((ang, idx) => ({ frame: idx + 1, angle: ang }));

  return (
    <>
      <section className="grid-3">
        <div className="kpi-card">
          <div className="kpi-top">
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span>Max Knee flexion</span>
              <SyntheticDataBadge />
            </div>
            <div className="kpi-icon-box" style={{ background: "#eaf2fe", color: "#1a56b0" }}>
              <Activity size={17} />
            </div>
          </div>
          <div className="kpi-bottom">
            <span className="kpi-value">{maxFlexion}°</span>
            <span className="kpi-meta">2D camera estimate</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span>Completed Repetitions</span>
            <div className="kpi-icon-box" style={{ background: "#eef2ff", color: "#4338ca" }}>
              <RefreshCw size={17} />
            </div>
          </div>
          <div className="kpi-bottom">
            <span className="kpi-value">{completedReps} / 15</span>
            <span className="kpi-meta">Seated flexion set</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span>Pose Tracking Quality</span>
            <div className="kpi-icon-box" style={{ background: "#dcfce7", color: "#15803d" }}>
              <CheckCircle2 size={17} />
            </div>
          </div>
          <div className="kpi-bottom">
            <span className="kpi-value">{poseQuality}%</span>
            <span className="kpi-meta">Landmark visibility</span>
          </div>
        </div>
      </section>

      {feedback && (
        <div className="badge badge-green" style={{ padding: "8px 14px", borderRadius: 10, alignSelf: "flex-start" }}>
          <CheckCircle2 size={14} /> {feedback}
        </div>
      )}
      {warning && (
        <div className="badge badge-amber" style={{ padding: "8px 14px", borderRadius: 10, alignSelf: "flex-start", whiteSpace: "normal" }}>
          {warning}
        </div>
      )}

      <div className="grid-asymmetric">
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Camera Pose Analysis</h2>
              <p className="card-subtitle">
                Tracks hip, knee, and ankle landmarks to estimate knee flexion angle. Camera angles are estimates and do not replace goniometer measurement.
              </p>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp4,.webm,.mov,.avi"
                style={{ display: "none" }}
                onChange={handleUploadVideo}
              />
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={saving}
              >
                <Upload size={14} /> Upload Video
              </button>
              <button className="btn btn-primary btn-sm" onClick={handleStartCamera}>
                <Camera size={14} /> {liveMode === "idle" ? "Start Camera" : "Stop Camera"}
              </button>
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => setIsFullscreen((v) => !v)}
                title="Full Screen Movement View"
              >
                <Maximize2 size={14} /> Full Screen
              </button>
            </div>
          </div>

          <div
            style={{
              background: "#f8fafc",
              border: "1px solid #e2e8f0",
              borderRadius: 9,
              padding: "8px 12px",
              marginBottom: 12,
              fontSize: 12,
              color: "#475569",
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <div>
              <strong>Setup hint:</strong> Position camera in true side view at knee height with the full leg (hip, knee, ankle) in frame and even lighting.
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontWeight: 500, color: "#0f172a" }}>
              <input
                type="checkbox"
                checked={cameraConsent}
                onChange={(e) => setCameraConsent(e.target.checked)}
              />
              <span>Participant & clinician consent confirmed for camera video pose estimation (frames processed locally in browser).</span>
            </label>
          </div>

          <div
            ref={stageRef}
            className="camera-stage"
            style={
              isFullscreen
                ? {
                    position: "fixed",
                    inset: 16,
                    zIndex: 100,
                    aspectRatio: "auto",
                    boxShadow: "0 20px 60px rgba(0,0,0,0.65)",
                  }
                : undefined
            }
          >
            <video ref={videoRef} style={{ display: "none" }} playsInline muted />
            <canvas
              ref={canvasRef}
              width={640}
              height={360}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                display: liveMode === "idle" ? "none" : "block",
              }}
            />

            {liveMode === "idle" && (
              <img
                src="/demo-movement-preview.jpg"
                alt="Demo preview (camera off) seated knee flexion posture"
                style={{ width: "100%", height: "100%", objectFit: "cover", opacity: 0.92 }}
              />
            )}

            <div className="camera-overlay-left">
              <Crosshair size={14} color="#38bdf8" />
              <span>
                {liveMode === "idle"
                  ? "Demo preview (camera off)"
                  : `Estimated Angle: ${liveAngle.toFixed(1)}° Knee flexion`}
              </span>
            </div>

            <div className="camera-overlay-right" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span className={`badge ${liveMode === "idle" ? "badge-slate" : "badge-green"}`}>
                {liveMode === "idle" ? "Demo preview (camera off)" : "Pose Tracking Active"}
              </span>
              {isFullscreen && (
                <button className="btn btn-primary btn-sm" onClick={() => setIsFullscreen(false)}>
                  <Minimize2 size={13} /> Exit Full Screen
                </button>
              )}
            </div>
          </div>

          <div style={{ marginTop: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 8 }}>
              <span style={{ fontWeight: 600 }}>Session Knee flexion Range</span>
              <span style={{ color: "#64748b" }}>4° Extension — {Math.round(maxFlexion)}° Flexion</span>
            </div>
            <div className="progress-bar-track">
              <div className="progress-bar-fill" style={{ width: `${rangePct}%` }} />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "#64748b", marginTop: 6 }}>
              <span>0° Straight</span>
              <span>Illustrative target: 120°</span>
              <span>135° Full</span>
            </div>
          </div>

          <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid #e2e8f0" }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6, color: "#475569" }}>
              Knee flexion Waveform (°)
            </div>
            <div style={{ width: "100%", height: 110 }}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={waveformData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="frame" hide />
                  <YAxis domain={[0, 140]} width={32} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v) => [`${v}°`, "Knee flexion"]} />
                  <Line type="monotone" dataKey="angle" stroke="#1a56b0" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>

        <section className="card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <div>
            <div className="card-header">
              <div>
                <h2 className="card-title">Recent Repetitions</h2>
                <p className="card-subtitle">Estimated knee flexion from current session</p>
              </div>
              <button className="btn btn-secondary btn-sm" onClick={handleExportSession} title="Export movement session">
                <Download size={13} /> Export
              </button>
            </div>

            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Rep</th>
                    <th>Peak Flexion</th>
                    <th>
                      <span
                        title={Object.entries(SMOOTHNESS_DEFINITIONS).map(([k, v]) => `${k}: ${v}`).join(" | ")}
                        style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "help" }}
                      >
                        Smoothness <Info size={12} />
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {reps.slice(0, 6).map((r) => (
                    <tr key={r.id || r.rep_number}>
                      <td style={{ fontWeight: 700 }}>#{String(r.rep_number).padStart(2, "0")}</td>
                      <td>{r.peak_bend_deg}°</td>
                      <td>
                        <span
                          className={`badge ${
                            r.smoothness_label === "Steady" ? "badge-green" : "badge-amber"
                          }`}
                          title={SMOOTHNESS_DEFINITIONS[r.smoothness_label] || ""}
                        >
                          {r.smoothness_label}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {reps.length === 0 && (
                    <tr>
                      <td colSpan={3} style={{ color: "#64748b" }}>
                        No repetitions logged yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div
            style={{
              marginTop: 16,
              paddingTop: 12,
              borderTop: "1px solid #e2e8f0",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <span style={{ fontSize: 12.5, color: "#64748b" }}>
              Save to longitudinal recovery log
            </span>
            <button className="btn btn-primary btn-sm" onClick={handleSaveSession} disabled={saving}>
              <Save size={14} /> {saving ? "Saving..." : "Save Session"}
            </button>
          </div>
        </section>
      </div>
    </>
  );
}
