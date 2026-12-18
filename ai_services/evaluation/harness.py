"""
Phase 10 Evaluation Harness (ai_services/evaluation/harness.py):
Evaluates clinical-reference CSV datasets strictly without pre-filled clinical claims.
Requires an inter-observer variability column (clinician-vs-clinician reference error)
so AI performance is always contextualized against human inter-observer agreement.

Expected CSV columns (per subject/study row):
  subject_id,
  landmark_error_mm,
  inter_observer_landmark_error_mm,
  seg_dice,
  pred_angle_deg,
  ref_angle_deg,
  inter_observer_angle_diff_deg,
  pred_implant_size_idx,
  ref_implant_size_idx
"""
import csv
from pathlib import Path
from typing import Any
import numpy as np


REQUIRED_COLUMNS = {
    "subject_id",
    "landmark_error_mm",
    "inter_observer_landmark_error_mm",
    "seg_dice",
    "pred_angle_deg",
    "ref_angle_deg",
    "inter_observer_angle_diff_deg",
    "pred_implant_size_idx",
    "ref_implant_size_idx",
}


def _mean_ci95(values: list[float]) -> dict[str, Any]:
    arr = np.array(values, dtype=np.float64)
    n = len(arr)
    if n == 0:
        return {"n": 0, "mean": None, "ci95_low": None, "ci95_high": None}
    mean = float(np.mean(arr))
    if n == 1:
        return {"n": 1, "mean": round(mean, 3), "ci95_low": round(mean, 3), "ci95_high": round(mean, 3)}
    se = float(np.std(arr, ddof=1) / np.sqrt(n))
    half = 1.96 * se
    return {"n": n, "mean": round(mean, 3), "ci95_low": round(mean - half, 3), "ci95_high": round(mean + half, 3)}


def _proportion_ci95(successes: int, total: int) -> dict[str, Any]:
    if total == 0:
        return {"n": 0, "proportion": None, "ci95_low": None, "ci95_high": None}
    p = successes / total
    # Wilson score 95% interval
    z = 1.96
    denom = 1.0 + z**2 / total
    center = (p + z**2 / (2.0 * total)) / denom
    half = (z * np.sqrt((p * (1.0 - p) + z**2 / (4.0 * total)) / total)) / denom
    return {
        "n": total,
        "proportion": round(p, 4),
        "ci95_low": round(max(0.0, float(center - half)), 4),
        "ci95_high": round(min(1.0, float(center + half)), 4),
    }


def _icc_two_way_agreement(pred: np.ndarray, ref: np.ndarray) -> float | None:
    """Two-way random absolute agreement ICC(2,1) between automated and reference angles."""
    n = len(pred)
    if n < 3:
        return None
    Y = np.column_stack([pred, ref])
    k = 2
    grand_mean = np.mean(Y)
    ss_total = float(np.sum((Y - grand_mean) ** 2))
    row_means = np.mean(Y, axis=1)
    col_means = np.mean(Y, axis=0)
    ss_rows = k * float(np.sum((row_means - grand_mean) ** 2))
    ss_cols = n * float(np.sum((col_means - grand_mean) ** 2))
    ss_err = max(0.0, ss_total - ss_rows - ss_cols)
    ms_rows = ss_rows / (n - 1)
    ms_cols = ss_cols / (k - 1)
    ms_err = ss_err / max(1, (n - 1) * (k - 1))
    denom = ms_rows + (k - 1) * ms_err + (k * (ms_cols - ms_err) / n)
    return round(float((ms_rows - ms_err) / denom), 4) if denom > 1e-9 else None


def evaluate_from_csv(csv_path: str | Path, dataset_type: str = "synthetic") -> dict[str, Any]:
    """
    Compute validation summary from a reference CSV file.
    `dataset_type` must strictly indicate 'synthetic' vs 'real_clinical' (TRIPOD+AI R10).
    """
    path = Path(csv_path)
    with open(path, "r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        cols = set(reader.fieldnames or [])
        missing = sorted(REQUIRED_COLUMNS - cols)
        if missing:
            raise ValueError(f"Missing required evaluation CSV columns (inter-observer variability is mandatory): {missing}")

        lmk_errs, inter_lmk_errs, dices = [], [], []
        pred_angles, ref_angles, inter_ang_diffs = [], [], []
        exact_hits, within_one_hits, total_implants = 0, 0, 0
        subjects_seen = set()

        for row in reader:
            subjects_seen.add(row["subject_id"])
            lmk_errs.append(float(row["landmark_error_mm"]))
            inter_lmk_errs.append(float(row["inter_observer_landmark_error_mm"]))
            dices.append(float(row["seg_dice"]))

            pa = float(row["pred_angle_deg"])
            ra = float(row["ref_angle_deg"])
            pred_angles.append(pa)
            ref_angles.append(ra)
            inter_ang_diffs.append(abs(float(row["inter_observer_angle_diff_deg"])))

            ps = int(row["pred_implant_size_idx"])
            rs = int(row["ref_implant_size_idx"])
            total_implants += 1
            if ps == rs:
                exact_hits += 1
            if abs(ps - rs) <= 1:
                within_one_hits += 1

    pa_arr = np.array(pred_angles, dtype=np.float64)
    ra_arr = np.array(ref_angles, dtype=np.float64)
    diff_arr = pa_arr - ra_arr
    abs_ang_err = np.abs(diff_arr).tolist()
    bias = float(np.mean(diff_arr)) if len(diff_arr) else 0.0
    sd = float(np.std(diff_arr, ddof=1)) if len(diff_arr) > 1 else 0.0

    return {
        "dataset_type": dataset_type,
        "sample_size_subjects": len(subjects_seen),
        "sample_size_records": total_implants,
        "landmark_error_mm": _mean_ci95(lmk_errs),
        "inter_observer_landmark_error_mm": _mean_ci95(inter_lmk_errs),
        "segmentation_dice": _mean_ci95(dices),
        "angle_agreement": {
            "mean_abs_error_deg": _mean_ci95(abs_ang_err),
            "inter_observer_abs_diff_deg": _mean_ci95(inter_ang_diffs),
            "bland_altman_bias_deg": round(bias, 3) if len(diff_arr) else None,
            "bland_altman_loa_lower_deg": round(bias - 1.96 * sd, 3) if len(diff_arr) else None,
            "bland_altman_loa_upper_deg": round(bias + 1.96 * sd, 3) if len(diff_arr) else None,
            "icc_2_1": _icc_two_way_agreement(pa_arr, ra_arr),
        },
        "implant_agreement": {
            "exact_size": _proportion_ci95(exact_hits, total_implants),
            "within_one_size": _proportion_ci95(within_one_hits, total_implants),
        },
    }
