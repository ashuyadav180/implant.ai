import React from "react";
import { SYNTHETIC_DATA_LABEL } from "../config/clinicalConfig";

export default function SyntheticDataBadge({ label = SYNTHETIC_DATA_LABEL, tooltip }) {
  return (
    <span
      className="badge badge-slate"
      title={tooltip || "Generated from synthetic demonstration records; not validated on real patient cohorts."}
      data-testid="synthetic-data-badge"
      style={{ fontSize: 11, padding: "2px 8px" }}
    >
      {label}
    </span>
  );
}
