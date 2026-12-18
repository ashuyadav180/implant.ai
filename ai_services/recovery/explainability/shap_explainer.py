"""OI-EXPLAIN-001: SHAP explainability for tabular recovery models (XGBoost & Linear Regression)."""
from typing import Any
import numpy as np
import shap


MODEL_ID = "OI-EXPLAIN-001"
MODEL_VERSION = "1.0.0-shap"

FEATURE_LABELS = [
    ("latest_rom_deg", "Latest Observed ROM (°)"),
    ("follow_up_week", "Follow-Up Week"),
    ("rom_velocity_deg_per_wk", "ROM Velocity (°/wk)"),
    ("baseline_rom_deg", "Baseline Week-1 ROM (°)"),
    ("prom_score", "PROM Mobility Score"),
]


def explain_recovery_prediction(xgb_model: Any, X_sample: np.ndarray, X_background: np.ndarray) -> dict[str, Any]:
    """Compute exact SHAP feature attributions using TreeExplainer on the trained XGBoost model."""
    explainer = shap.TreeExplainer(xgb_model, data=X_background)
    shap_vals = explainer.shap_values(X_sample)
    vals = np.asarray(shap_vals).reshape(-1)
    base_val = float(np.asarray(explainer.expected_value).reshape(-1)[0])

    attributions = []
    for idx, (key, label) in enumerate(FEATURE_LABELS):
        sv = float(vals[idx])
        fv = float(X_sample[0, idx])
        attributions.append(
            {
                "feature": key,
                "label": label,
                "feature_value": round(fv, 2),
                "shap_value_deg": round(sv, 2),
                "direction": "positive" if sv >= 0 else "negative",
            }
        )

    attributions.sort(key=lambda a: abs(a["shap_value_deg"]), reverse=True)
    return {
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "explainer": "shap.TreeExplainer (XGBoost)",
        "base_value_deg": round(base_val, 2),
        "attributions": attributions,
    }
