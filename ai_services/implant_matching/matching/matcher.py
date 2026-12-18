"""OI-IMPLANT-001: Rule-based dimensional implant matching engine (signed mm diffs & plain labels)."""
from typing import Any


MODEL_ID = "OI-IMPLANT-001"
MODEL_VERSION = "1.1.0"

# Documented weights w_j and normalization scales s_j (mm)
DEFAULT_DIMENSIONS = {
    "femur_depth": {"weight": 0.50, "scale": 2.0},
    "femur_width": {"weight": 0.50, "scale": 2.2},
    "tibia_width": {"weight": 1.00, "scale": 2.5},
}

SIZE_DIFF_THRESHOLD_MM = 1.0


def rank_implant_candidates(
    anatomy: dict[str, float | None],
    candidates: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Compare anatomical measurements against implant catalogue candidates.
    Score D_i = sum_j w_j * ((x_j - c_ij) / s_j)^2 / sum_j w_j
    For femoral components, compares only femoral dimensions (AP Depth, ML Width).
    For tibial components, compares tibial ML Width.
    """
    ranked = []
    f_depth = anatomy.get("femur_depth")
    f_width = anatomy.get("femur_width")
    t_width = anatomy.get("tibia_width")

    for cand in candidates:
        comp_type = (cand.get("component_type") or "Femoral CR").lower()
        is_tibial = "tibia" in comp_type

        if is_tibial:
            pairs = [("tibia_width", "Tibia", t_width, cand.get("tibial_ml_width_mm"))]
        else:
            pairs = [
                ("femur_depth", "Depth", f_depth, cand.get("femoral_ap_depth_mm")),
                ("femur_width", "Width", f_width, cand.get("femoral_ml_width_mm")),
            ]

        missing_fields = []
        terms = []
        signed_diffs = {}
        total_w = 0.0

        for key, label, x_val, c_val in pairs:
            if x_val is None or c_val is None:
                missing_fields.append(label)
                continue
            cfg = DEFAULT_DIMENSIONS[key]
            diff = round(float(x_val - c_val), 1)
            signed_diffs[label] = {
                "knee": round(float(x_val), 1),
                "implant": round(float(c_val), 1),
                "diff": diff,
            }
            terms.append(cfg["weight"] * ((x_val - c_val) / cfg["scale"]) ** 2)
            total_w += cfg["weight"]

        mismatch_score = round(sum(terms) / total_w, 4) if total_w > 0 else 99.0

        diffs_list = [v["diff"] for v in signed_diffs.values()]
        max_abs_diff = max((abs(d) for d in diffs_list), default=99.0)
        mean_diff = (sum(diffs_list) / len(diffs_list)) if diffs_list else 0.0
        has_pos = any(d > 0.2 for d in diffs_list)
        has_neg = any(d < -0.2 for d in diffs_list)

        if max_abs_diff <= SIZE_DIFF_THRESHOLD_MM:
            plain_label = "Within 1 mm"
            fit_tier = "within_1mm"
        elif has_pos and has_neg:
            plain_label = "Between sizes"
            fit_tier = "between"
        elif mean_diff > SIZE_DIFF_THRESHOLD_MM:
            plain_label = "Slightly Small"
            fit_tier = "small"
        elif mean_diff < -SIZE_DIFF_THRESHOLD_MM:
            plain_label = "Slightly Large"
            fit_tier = "large"
        else:
            plain_label = "Within 1 mm"
            fit_tier = "within_1mm"

        has_source = bool((cand.get("source_document") or "").strip())
        is_verified = bool(cand.get("is_verified", False)) and has_source
        catalogue_status = "manufacturer document" if is_verified else "illustrative"

        ranked.append(
            {
                "component_id": cand["id"],
                "manufacturer": cand["manufacturer"],
                "product_family": cand["product_family"],
                "component_type": cand["component_type"],
                "side": cand["side"],
                "size_label": cand["size_label"],
                "femoral_ap_depth_mm": cand["femoral_ap_depth_mm"],
                "femoral_ml_width_mm": cand["femoral_ml_width_mm"],
                "tibial_ml_width_mm": cand["tibial_ml_width_mm"],
                "catalogue_version": cand["catalogue_version"],
                "source_document": cand.get("source_document") or "",
                "is_verified": is_verified,
                "verification_status": "Verified" if is_verified else "Illustrative",
                "catalogue_status": catalogue_status,
                "mismatch_score": mismatch_score,
                "max_abs_diff_mm": round(max_abs_diff, 1),
                "mean_diff_mm": round(mean_diff, 1),
                "fit_label": plain_label,
                "fit_tier": fit_tier,
                "dimension_diffs": signed_diffs,
                "missing_fields": missing_fields,
                "model_version": f"{MODEL_ID}@{MODEL_VERSION}",
            }
        )

    ranked.sort(key=lambda r: r["mismatch_score"])
    if ranked and ranked[0]["max_abs_diff_mm"] <= SIZE_DIFF_THRESHOLD_MM:
        ranked[0]["fit_label"] = "Closest match"
        ranked[0]["fit_tier"] = "closest"
    elif ranked:
        ranked[0]["fit_label"] = f"Closest match ({ranked[0]['fit_label']})"
        ranked[0]["fit_tier"] = "closest"
    return ranked
