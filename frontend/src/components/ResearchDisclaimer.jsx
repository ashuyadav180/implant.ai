import React from "react";
import { FlaskConical } from "lucide-react";
import { RESEARCH_DISCLAIMER } from "../config/clinicalConfig";

export default function ResearchDisclaimer({ compact = false }) {
  return (
    <span
      className="badge badge-amber"
      title={RESEARCH_DISCLAIMER}
      data-testid="research-disclaimer"
      style={{
        whiteSpace: compact ? "nowrap" : "normal",
        lineHeight: 1.3,
        maxWidth: compact ? "100%" : "none",
      }}
    >
      <FlaskConical size={12} style={{ flexShrink: 0 }} />
      <span>
        {compact
          ? "Research Prototype · Decision Support for Clinician Review"
          : RESEARCH_DISCLAIMER}
      </span>
    </span>
  );
}
