"""OI-POSE-001: Server-side video pose analysis using Google MediaPipe PoseLandmarker."""
from pathlib import Path
from typing import Any
import cv2
import mediapipe as mp
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision as mp_vision
import numpy as np

from ai_services.movement.angle_calculation.angles import analyze_angle_timeseries, compute_knee_angle_from_points

MODEL_ID = "OI-POSE-001"
MODEL_VERSION = "2.0.0-mediapipe"
POSE_TASK_PATH = Path(__file__).resolve().parents[2] / "weights" / "pose_landmarker_lite.task"


def _create_pose_landmarker() -> mp_vision.PoseLandmarker:
    if not POSE_TASK_PATH.exists():
        raise FileNotFoundError(
            f"MediaPipe pose model missing at {POSE_TASK_PATH}. Download pose_landmarker_lite.task before running video inference."
        )
    options = mp_vision.PoseLandmarkerOptions(
        base_options=mp_python.BaseOptions(model_asset_path=str(POSE_TASK_PATH)),
        running_mode=mp_vision.RunningMode.IMAGE,
        num_poses=1,
        min_pose_detection_confidence=0.45,
        min_pose_presence_confidence=0.45,
        min_tracking_confidence=0.45,
    )
    return mp_vision.PoseLandmarker.create_from_options(options)


def analyze_uploaded_video_motion(video_path: str | Path, max_frames: int = 180) -> dict[str, Any]:
    """Extract hip/knee/ankle landmarks and knee flexion angles from video via MediaPipe PoseLandmarker."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise ValueError(f"Unable to open video file: {video_path}")

    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    angles: list[float] = []
    timestamps: list[float] = []
    visibilities: list[float] = []
    detected_frames = 0

    with _create_pose_landmarker() as landmarker:
        idx = 0
        while idx < max_frames:
            ok, frame = cap.read()
            if not ok:
                break
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
            result = landmarker.detect(mp_img)

            if result.pose_landmarks:
                lm = result.pose_landmarks[0]
                # Choose right (24,26,28) or left (23,25,27) leg with higher mean landmark visibility
                r_vis = float(np.mean([lm[24].visibility, lm[26].visibility, lm[28].visibility]))
                l_vis = float(np.mean([lm[23].visibility, lm[25].visibility, lm[27].visibility]))
                h_i, k_i, a_i, vis = (24, 26, 28, r_vis) if r_vis >= l_vis else (23, 25, 27, l_vis)
                hip = [float(lm[h_i].x), float(lm[h_i].y)]
                knee = [float(lm[k_i].x), float(lm[k_i].y)]
                ankle = [float(lm[a_i].x), float(lm[a_i].y)]
                ang = compute_knee_angle_from_points(hip, knee, ankle)
                detected_frames += 1
            else:
                ang = angles[-1] if angles else 0.0
                vis = 0.0

            angles.append(ang)
            timestamps.append(round(idx / fps, 2))
            visibilities.append(round(vis, 3))
            idx += 1

    cap.release()
    summary = analyze_angle_timeseries(angles, timestamps, visibilities)
    if detected_frames == 0:
        summary["warnings"] = list(dict.fromkeys(summary.get("warnings", []) + [
            "MediaPipe PoseLandmarker did not detect a human leg in the video frames; ensure clear full-leg side view."
        ]))
    summary["pose_model_id"] = MODEL_ID
    summary["pose_model_version"] = MODEL_VERSION
    summary["inference_engine"] = "MediaPipe PoseLandmarker (BlazePose Lite)"
    summary["frame_count"] = idx
    summary["detected_frames"] = detected_frames
    return summary


def compute_movement_validation_metrics(pred_deg: list[float], ref_deg: list[float]) -> dict[str, float]:
    """Compute MAE, RMSE, and Bland-Altman bias/LoA against a reference goniometer/mocap series."""
    p = np.array(pred_deg, dtype=np.float64)
    r = np.array(ref_deg, dtype=np.float64)
    diff = p - r
    mae = float(np.mean(np.abs(diff)))
    rmse = float(np.sqrt(np.mean(diff ** 2)))
    bias = float(np.mean(diff))
    sd = float(np.std(diff, ddof=1)) if len(diff) > 1 else 0.0
    return {
        "mae_deg": round(mae, 2),
        "rmse_deg": round(rmse, 2),
        "bland_altman_bias_deg": round(bias, 2),
        "bland_altman_loa_upper_deg": round(bias + 1.96 * sd, 2),
        "bland_altman_loa_lower_deg": round(bias - 1.96 * sd, 2),
    }
