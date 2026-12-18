"""OI-ANGLE-001: Joint-angle calculation, smoothing, and repetition detection."""
from typing import Any
import numpy as np
from scipy.signal import savgol_filter, find_peaks


MODEL_ID = "OI-ANGLE-001"
MODEL_VERSION = "1.0.0"


def compute_knee_angle_from_points(
    hip: tuple[float, float] | list[float],
    knee: tuple[float, float] | list[float],
    ankle: tuple[float, float] | list[float],
) -> float:
    """
    Calculate knee angle in image plane:
    theta = arccos(((H - K) . (A - K)) / (||H - K|| ||A - K||))
    Returns flexion angle in degrees (0 deg = straight leg, ~120+ deg = deep knee bend).
    """
    h = np.array(hip[:2], dtype=np.float64)
    k = np.array(knee[:2], dtype=np.float64)
    a = np.array(ankle[:2], dtype=np.float64)

    v1 = h - k
    v2 = a - k
    n1 = float(np.linalg.norm(v1))
    n2 = float(np.linalg.norm(v2))
    if n1 < 1e-6 or n2 < 1e-6:
        return 0.0

    cos_t = float(np.clip(np.dot(v1, v2) / (n1 * n2), -1.0, 1.0))
    internal_deg = float(np.degrees(np.arccos(cos_t)))
    # Convert internal joint angle (180 = straight) into clinical flexion angle (0 = straight, 120 = bent)
    flexion_deg = max(0.0, min(160.0, 180.0 - internal_deg))
    return round(flexion_deg, 1)


def analyze_angle_timeseries(
    angles_deg: list[float],
    timestamps_sec: list[float] | None = None,
    visibilities: list[float] | None = None,
) -> dict[str, Any]:
    """Smooth angle sequence, detect flexion repetitions, and evaluate smoothness."""
    if not angles_deg:
        return {
            "model_id": MODEL_ID,
            "model_version": MODEL_VERSION,
            "smoothed_angles": [],
            "max_knee_bend_deg": 0.0,
            "min_extension_deg": 0.0,
            "completed_reps": 0,
            "tracking_quality_pct": 0.0,
            "repetitions": [],
            "warnings": ["No movement frames provided."],
        }

    arr = np.array(angles_deg, dtype=np.float64)
    # Handle NaNs via linear interpolation
    warnings: list[str] = []
    nans = np.isnan(arr)
    if np.any(nans):
        missing_pct = float(np.mean(nans) * 100.0)
        warnings.append(f"{missing_pct:.1f}% frames had missing landmarks and were interpolated.")
        valid = np.where(~nans)[0]
        if len(valid) > 0:
            arr = np.interp(np.arange(len(arr)), valid, arr[valid])
        else:
            arr = np.zeros_like(arr)

    if len(arr) >= 15:
        win = min(9, max(5, (len(arr) // 4) | 1))
        smoothed = savgol_filter(arr, window_length=win, polyorder=2)
    elif len(arr) >= 9:
        smoothed = savgol_filter(arr, window_length=5, polyorder=2)
    else:
        smoothed = arr

    peaks, _ = find_peaks(smoothed, height=45.0, distance=max(3, len(smoothed) // 20), prominence=12.0)

    repetitions = []
    for idx, p_idx in enumerate(peaks, start=1):
        # Measure local jerk/smoothness around peak
        lo = max(0, p_idx - 3)
        hi = min(len(smoothed), p_idx + 4)
        local_seg = smoothed[lo:hi]
        second_diff = float(np.std(np.diff(local_seg, n=2))) if len(local_seg) >= 4 else 0.5
        if second_diff < 1.8:
            smooth_label = "Steady"
        elif second_diff < 3.5:
            smooth_label = "Slight Hesitation"
        else:
            smooth_label = "Guarded"

        ts = float(timestamps_sec[p_idx]) if timestamps_sec and p_idx < len(timestamps_sec) else float(p_idx)
        vis = float(visibilities[p_idx]) if visibilities and p_idx < len(visibilities) else 0.94
        repetitions.append(
            {
                "rep_number": idx,
                "peak_bend_deg": round(float(smoothed[p_idx]), 1),
                "smoothness_label": smooth_label,
                "visibility_score": round(vis, 3),
                "frame_timestamp_sec": round(ts, 2),
            }
        )

    avg_vis = float(np.mean(visibilities)) if visibilities else 0.94
    if avg_vis < 0.75:
        warnings.append("Low landmark visibility detected; check side-view camera placement and lighting.")

    return {
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "smoothed_angles": [round(float(x), 1) for x in smoothed],
        "max_knee_bend_deg": round(float(np.max(smoothed)), 1),
        "min_extension_deg": round(float(np.min(smoothed)), 1),
        "completed_reps": len(repetitions),
        "tracking_quality_pct": round(avg_vis * 100.0, 1),
        "repetitions": repetitions,
        "warnings": warnings,
    }
