import React, { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { api } from "../../services/api";

export default function ModelFactsDrawer({ modelId = "OI-RECON-001" }) {
  const [facts, setFacts] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getModelDatasheet(modelId)
      .then((res) => {
        if (active) setFacts(res);
      })
      .catch(() => {
        if (active) setFacts(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [modelId]);

  if (loading) return <div style={{ fontSize: 12, color: "#64748b" }}>Loading model facts...</div>;
  if (!facts) return <div style={{ fontSize: 12, color: "#64748b" }}>Model registry entry unavailable.</div>;

  const mf = facts.model_facts || {};
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12, color: "#334155" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <strong>{facts.model_id} · {facts.name}</strong>
        <span className="badge badge-amber">v{mf.version || facts.version}</span>
      </div>
      <div style={{ background: "#fffbeb", border: "1px solid #fde68a", padding: 8, borderRadius: 8, color: "#92400e", display: "flex", gap: 6 }}>
        <ShieldAlert size={14} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>Status:</strong> {mf.performance_status || "Not validated on real clinical data"}
        </div>
      </div>
      <div><strong>Intended use:</strong> {mf.intended_use}</div>
      <div><strong>Intended users:</strong> {mf.intended_users}</div>
      <div><strong>Inputs:</strong> {mf.inputs}</div>
      <div><strong>Outputs:</strong> {mf.outputs}</div>
      <div><strong>Training data:</strong> {mf.training_data}</div>
      <div><strong>Human-AI workflow:</strong> {mf.human_in_the_loop_workflow}</div>
      <div>
        <strong>Known limitations & failure modes:</strong>
        <ul style={{ margin: "4px 0 0 18px", padding: 0 }}>
          {(mf.known_limitations || []).map((l, idx) => (
            <li key={idx}>{l}</li>
          ))}
        </ul>
      </div>
      <div>
        <strong>Uncertainty causes tracked:</strong>
        <ul style={{ margin: "4px 0 0 18px", padding: 0 }}>
          {(mf.uncertainty_causes || []).map((u, idx) => (
            <li key={idx}>{u}</li>
          ))}
        </ul>
      </div>
      <div><strong>Weight / Model Checksum:</strong> <code>{mf.checksum || facts.sections?.G_deployment?.checksum}</code></div>
    </div>
  );
}
