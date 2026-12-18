import React, { useEffect, useState } from "react";
import { CheckCircle2, Cpu, Database, Download, Lock, Play, ShieldCheck } from "lucide-react";
import SyntheticDataBadge from "../components/SyntheticDataBadge";
import { api } from "../services/api";

export default function ModelsValidation({ user }) {
  const [tab, setTab] = useState("models");
  const [models, setModels] = useState([]);
  const [datasets, setDatasets] = useState([]);
  const [valRuns, setValRuns] = useState([]);
  const [users, setUsers] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [selectedModel, setSelectedModel] = useState(null);
  const [datasheet, setDatasheet] = useState(null);
  const [runningVal, setRunningVal] = useState(false);
  const [adminRestricted, setAdminRestricted] = useState(false);
  const isAdmin = Boolean(user?.roles?.includes("admin"));

  const loadDatasheet = async (modelId) => {
    try {
      const ds = await api.getModelDatasheet(modelId);
      setDatasheet(ds);
    } catch {
      setDatasheet(null);
    }
  };

  const loadAll = async () => {
    const [m, d, v] = await Promise.all([
      api.listModels(),
      api.listDatasets(),
      api.listValidationRuns(),
    ]);
    setModels(m);
    if (m[0]) {
      setSelectedModel(m[0]);
      loadDatasheet(m[0].model_id);
    }
    setDatasets(d);
    setValRuns(v);

    if (isAdmin) {
      try {
        const [u, a] = await Promise.all([api.listUsers(), api.listAuditLogs()]);
        setUsers(u);
        setAuditLogs(a);
        setAdminRestricted(false);
      } catch {
        setAdminRestricted(true);
      }
    } else {
      setAdminRestricted(true);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSelectModel = (m) => {
    setSelectedModel(m);
    loadDatasheet(m.model_id);
  };

  const handleExportDatasheet = () => {
    if (!datasheet) return;
    const s = datasheet.sections;
    const md = [
      `# Model Datasheet — ${datasheet.model_id}: ${datasheet.name} (v${datasheet.version})`,
      `\n## A. Identification\n- Owner: ${s.A_identification.owner}\n- Intended Use: ${s.A_identification.intended_use}\n- Prohibited Uses: ${s.A_identification.prohibited_uses}`,
      `\n## B. Architecture\n- Architecture: ${s.B_architecture.architecture}\n- Framework: ${s.B_architecture.framework}\n- Approval Status: ${s.B_architecture.approval_status}`,
      `\n## C. Dataset\n- Dataset Version: ${s.C_dataset.dataset_version}\n- Split Strategy: ${s.C_dataset.split_strategy}\n- Ground Truth: ${s.C_dataset.ground_truth}`,
      `\n## D. Training\n- Code Version: ${s.D_training.training_code_version}\n- Determinism: ${s.D_training.determinism}`,
      `\n## E. Evaluation\n- Reference Standard: ${s.E_evaluation.reference_standard}\n- Metrics: \`${JSON.stringify(s.E_evaluation.metrics)}\``,
      `\n## F. Limitations & Safety\n- Human Review: ${s.F_limitations_and_safety.human_review}\n- Limitations: ${s.F_limitations_and_safety.limitations}`,
      `\n## G. Deployment\n- Checksum: \`${s.G_deployment.checksum}\`\n- Last Evaluated: ${s.G_deployment.last_evaluated_at}`,
    ].join("\n");
    const blob = new Blob([md], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${datasheet.model_id}_datasheet.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRunValidation = async () => {
    setRunningVal(true);
    try {
      const updated = await api.runValidation("All");
      setValRuns(updated);
    } finally {
      setRunningVal(false);
    }
  };

  return (
    <>
      <section className="card" style={{ padding: "14px 20px" }}>
        <div className="tabs-bar" style={{ borderBottom: "none", paddingBottom: 0 }}>
          <button className={`tab-btn ${tab === "models" ? "active" : ""}`} onClick={() => setTab("models")}>
            <Cpu size={14} style={{ verticalAlign: "middle", marginRight: 5 }} />
            Model Registry & Datasheets ({models.length})
          </button>
          <button className={`tab-btn ${tab === "validation" ? "active" : ""}`} onClick={() => setTab("validation")}>
            <CheckCircle2 size={14} style={{ verticalAlign: "middle", marginRight: 5 }} />
            Validation Lab ({valRuns.length})
          </button>
          <button className={`tab-btn ${tab === "datasets" ? "active" : ""}`} onClick={() => setTab("datasets")}>
            <Database size={14} style={{ verticalAlign: "middle", marginRight: 5 }} />
            Dataset Provenance ({datasets.length})
          </button>
          <button className={`tab-btn ${tab === "admin" ? "active" : ""}`} onClick={() => setTab("admin")}>
            <ShieldCheck size={14} style={{ verticalAlign: "middle", marginRight: 5 }} />
            Admin & Audit Logs
          </button>
        </div>
      </section>

      {tab === "models" && (
        <div className="grid-asymmetric">
          <section className="card">
            <div className="card-header">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <h2 className="card-title">AI Model Inventory & Registry</h2>
                  <SyntheticDataBadge text="Research weights · Checksummed" />
                </div>
                <p className="card-subtitle">Click any model to inspect its structured 7-section (A–G) research datasheet</p>
              </div>
            </div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Model ID</th>
                    <th>Module</th>
                    <th>Version</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {models.map((m) => (
                    <tr
                      key={m.id}
                      className={`clickable-row ${selectedModel?.id === m.id ? "selected-row" : ""}`}
                      onClick={() => handleSelectModel(m)}
                    >
                      <td>
                        <div style={{ fontWeight: 700 }}>{m.model_id}</div>
                        <div style={{ fontSize: 12, color: "#64748b" }}>{m.name}</div>
                      </td>
                      <td>{m.module}</td>
                      <td>{m.version}</td>
                      <td>
                        <span className={`badge ${m.approval_status.includes("Verified") ? "badge-green" : "badge-amber"}`}>
                          {m.approval_status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            {datasheet ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div className="card-header" style={{ marginBottom: 4 }}>
                  <div>
                    <h3 className="card-title">{datasheet.model_id} Datasheet</h3>
                    <p className="card-subtitle">{datasheet.name} · v{datasheet.version}</p>
                  </div>
                  <button className="btn btn-secondary btn-sm" onClick={handleExportDatasheet}>
                    <Download size={13} /> Export .md
                  </button>
                </div>

                <div style={{ fontSize: 12.5, lineHeight: 1.55, color: "#334155", display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ background: "#f8fafc", padding: 10, borderRadius: 8, border: "1px solid #e2e8f0" }}>
                    <strong>A. Identification:</strong> {datasheet.sections.A_identification.intended_use} Prohibited: {datasheet.sections.A_identification.prohibited_uses}
                  </div>
                  <div style={{ background: "#f8fafc", padding: 10, borderRadius: 8, border: "1px solid #e2e8f0" }}>
                    <strong>B. Architecture:</strong> {datasheet.sections.B_architecture.architecture} ({datasheet.sections.B_architecture.framework})
                  </div>
                  <div style={{ background: "#f8fafc", padding: 10, borderRadius: 8, border: "1px solid #e2e8f0" }}>
                    <strong>C. Dataset & Split:</strong> {datasheet.sections.C_dataset.dataset_version} · {datasheet.sections.C_dataset.split_strategy}
                  </div>
                  <div style={{ background: "#f8fafc", padding: 10, borderRadius: 8, border: "1px solid #e2e8f0" }}>
                    <strong>D. Training / Calibration:</strong> {datasheet.sections.D_training.determinism} ({datasheet.sections.D_training.training_code_version})
                  </div>
                  <div style={{ background: "#f8fafc", padding: 10, borderRadius: 8, border: "1px solid #e2e8f0" }}>
                    <strong>E. Evaluation:</strong> {datasheet.sections.E_evaluation.reference_standard} — <code>{JSON.stringify(datasheet.sections.E_evaluation.metrics)}</code>
                  </div>
                  <div style={{ background: "#f8fafc", padding: 10, borderRadius: 8, border: "1px solid #e2e8f0" }}>
                    <strong>F. Limitations & Safety:</strong> Human Review: {datasheet.sections.F_limitations_and_safety.human_review}. {datasheet.sections.F_limitations_and_safety.limitations}
                  </div>
                  <div style={{ background: "#f8fafc", padding: 10, borderRadius: 8, border: "1px solid #e2e8f0" }}>
                    <strong>G. Deployment:</strong> <code>{datasheet.sections.G_deployment.checksum}</code> · Priority: {datasheet.sections.G_deployment.priority}
                  </div>
                </div>
              </div>
            ) : (
              <div>Select a model to inspect its datasheet.</div>
            )}
          </section>
        </div>
      )}

      {tab === "validation" && (
        <section className="card">
          <div className="card-header">
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <h2 className="card-title">Validation Runs & Benchmark Metrics</h2>
                <SyntheticDataBadge text="Synthetic validation harness" />
              </div>
              <p className="card-subtitle">
                Segmentation Dice/IoU · Reconstruction RMSE/ASSD/HD95 · Implant Agreement · Movement MAE/RMSE · Recovery Fit
              </p>
            </div>
            <button className="btn btn-primary btn-sm" onClick={handleRunValidation} disabled={runningVal}>
              <Play size={14} /> {runningVal ? "Running All Benchmarks..." : "Run All Module Benchmarks"}
            </button>
          </div>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Run UID</th>
                  <th>Module</th>
                  <th>Model</th>
                  <th>Reference Standard</th>
                  <th>Metrics</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {valRuns.map((r) => (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 600 }}>{r.run_uid}</td>
                    <td>{r.module}</td>
                    <td>{r.model_id}</td>
                    <td>{r.reference_standard}</td>
                    <td>
                      <code style={{ fontSize: 11.5 }}>{JSON.stringify(r.metrics)}</code>
                    </td>
                    <td>
                      <span className={`badge ${r.passed ? "badge-green" : "badge-red"}`}>
                        {r.passed ? "Passed" : "Review"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === "datasets" && (
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Dataset Provenance & Licensing Registry</h2>
              <p className="card-subtitle">De-identified research governance with patient-level split tracking</p>
            </div>
          </div>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Dataset</th>
                  <th>Module</th>
                  <th>Licence</th>
                  <th>Subjects / Records</th>
                  <th>Split Strategy</th>
                  <th>Limitations</th>
                </tr>
              </thead>
              <tbody>
                {datasets.map((d) => (
                  <tr key={d.id}>
                    <td style={{ fontWeight: 700 }}>{d.name}</td>
                    <td>{d.module}</td>
                    <td>{d.licence}</td>
                    <td>{d.subject_count} / {d.record_count}</td>
                    <td>{d.split_strategy}</td>
                    <td style={{ maxWidth: 280, fontSize: 12, color: "#475569" }}>{d.limitations}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === "admin" && (
        adminRestricted ? (
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title"><Lock size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />Admin Role Required</h2>
                <p className="card-subtitle">
                  User management and security audit logs are restricted to administrator accounts. Current roles: {(user?.roles || []).join(", ") || "none"}.
                </p>
              </div>
            </div>
          </section>
        ) : (
        <div className="grid-2">
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Users & Role-Based Access</h2>
                <p className="card-subtitle">Signed in as {user?.email}</p>
              </div>
            </div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Email</th>
                    <th>Roles</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td style={{ fontWeight: 600 }}>{u.full_name}</td>
                      <td>{u.email}</td>
                      <td>{u.roles.join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Security & Clinical Review Audit Log</h2>
                <p className="card-subtitle">Immutable action log without PHI exposure</p>
              </div>
            </div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Actor</th>
                    <th>Resource</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.slice(0, 12).map((l) => (
                    <tr key={l.id}>
                      <td style={{ fontWeight: 600, fontSize: 12 }}>{l.action}</td>
                      <td style={{ fontSize: 12 }}>{l.user_email}</td>
                      <td style={{ fontSize: 12 }}>{l.resource_type}#{l.resource_id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
        )
      )}
    </>
  );
}
