import React, { useEffect, useState } from "react";
import { Upload, X, AlertCircle, CheckCircle2 } from "lucide-react";
import { api } from "../services/api";

export default function UploadStudyModal({ isOpen, onClose, subjects, activeSubjectId, onCompleted }) {
  const [subjectId, setSubjectId] = useState(activeSubjectId || subjects[0]?.id || "");
  const [newSubjectCode, setNewSubjectCode] = useState("");
  const [kneeSide, setKneeSide] = useState("Left Knee");
  const [calibration, setCalibration] = useState("0.22");
  const [apFile, setApFile] = useState(null);
  const [latFile, setLatFile] = useState(null);
  const [statusMsg, setStatusMsg] = useState("");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSubjectId(activeSubjectId || subjects[0]?.id || "__new__");
      setError("");
      setStatusMsg("");
      setProgress(0);
    }
  }, [isOpen, activeSubjectId, subjects]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (!apFile || !latFile) {
      setError("Please select both an AP (Front) and Lateral (Side) knee X-ray image.");
      return;
    }

    setBusy(true);
    try {
      let targetSubjectId = subjectId || activeSubjectId || subjects[0]?.id || "";
      if (targetSubjectId === "__new__" || !targetSubjectId) {
        if (!newSubjectCode.trim()) {
          throw new Error("Select an existing Research Subject or enter a new Subject Code.");
        }
        setStatusMsg("Creating de-identified research subject...");
        const created = await api.createSubject({
          subject_code: newSubjectCode.trim(),
          knee_side: kneeSide,
        });
        targetSubjectId = created.id;
      }

      setStatusMsg("Uploading radiographs & running OI-QC-001 quality check...");
      setProgress(25);
      const fd = new FormData();
      fd.append("subject_id", String(targetSubjectId));
      fd.append("calibration_mm_per_px", calibration);
      fd.append("ap_file", apFile);
      fd.append("lateral_file", latFile);

      const uploadRes = await api.uploadStudy(fd);
      setStatusMsg(`Quality check: ${uploadRes.quality_status}. Starting 2D-to-3D pipeline...`);
      setProgress(45);

      const jobRes = await api.startReconstruction(uploadRes.study_id);
      const jobId = jobRes.job_id;

      // Poll job status
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 400));
        const job = await api.getJobStatus(jobId);
        setProgress(Math.max(45, job.progress || 50));
        setStatusMsg(job.stage || "Processing 3D reconstruction...");
        if (job.status === "completed") {
          setProgress(100);
          onCompleted?.(Number(targetSubjectId));
          onClose();
          return;
        }
        if (job.status === "failed") {
          throw new Error(job.error_message || "Reconstruction job failed.");
        }
      }
      onCompleted?.(Number(targetSubjectId));
      onClose();
    } catch (err) {
      setError(err.message || "Upload failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Upload Knee X-Rays (AP & Lateral)</h3>
            <p className="card-subtitle">
              De-identified research images only · Runs OI-QC-001 + OI-RECON-001
            </p>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={onClose} disabled={busy}>
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <label className="form-label">Research Subject</label>
            <select
              className="form-control"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              disabled={busy}
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.subject_code} · {s.knee_side}
                </option>
              ))}
              <option value="__new__">+ Create New De-identified Subject</option>
            </select>
          </div>

          {subjectId === "__new__" && (
            <div className="grid-2">
              <div>
                <label className="form-label">Subject Code</label>
                <input
                  className="form-control"
                  placeholder="Subject #0145"
                  value={newSubjectCode}
                  onChange={(e) => setNewSubjectCode(e.target.value)}
                />
              </div>
              <div>
                <label className="form-label">Knee Side</label>
                <select
                  className="form-control"
                  value={kneeSide}
                  onChange={(e) => setKneeSide(e.target.value)}
                >
                  <option>Left Knee</option>
                  <option>Right Knee</option>
                </select>
              </div>
            </div>
          )}

          <div className="grid-2">
            <div>
              <label className="form-label">Front (AP) X-Ray / DICOM</label>
              <input
                type="file"
                accept=".png,.jpg,.jpeg,.bmp,.webp,.dcm,.dicom"
                className="form-control"
                onChange={(e) => setApFile(e.target.files?.[0] || null)}
                disabled={busy}
              />
            </div>
            <div>
              <label className="form-label">Side (Lateral) X-Ray / DICOM</label>
              <input
                type="file"
                accept=".png,.jpg,.jpeg,.bmp,.webp,.dcm,.dicom"
                className="form-control"
                onChange={(e) => setLatFile(e.target.files?.[0] || null)}
                disabled={busy}
              />
            </div>
          </div>

          <div>
            <label className="form-label">Pixel Calibration (mm/px)</label>
            <input
              type="number"
              step="0.01"
              min="0.05"
              max="1.0"
              className="form-control"
              value={calibration}
              onChange={(e) => setCalibration(e.target.value)}
              disabled={busy}
            />
          </div>

          {statusMsg && (
            <div style={{ background: "#f8fafc", padding: 12, borderRadius: 10, border: "1px solid #e2e8f0" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600 }}>
                <CheckCircle2 size={15} color="#1a56b0" />
                <span>{statusMsg}</span>
              </div>
              <div className="progress-bar-track" style={{ marginTop: 8 }}>
                <div className="progress-bar-fill" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}

          {error && (
            <div className="badge badge-red" style={{ padding: "8px 12px", borderRadius: 9 }}>
              <AlertCircle size={14} /> {error}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 4 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <Upload size={15} /> {busy ? "Processing..." : "Upload & Reconstruct 3D"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
