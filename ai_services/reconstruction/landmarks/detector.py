"""OI-LMK-001: 2D radiographic anatomical keypoint localization driven by trained HRNet-W32 + ResNet18."""
from typing import Any
import numpy as np

from ai_services.reconstruction.landmarks.hrnet import run_hrnet_heatmap_inference

MODEL_ID = "OI-LMK-001"
MODEL_VERSION = "2.0.0-hrnet-w32"


def detect_radiograph_landmarks(seg_result: dict[str, Any]) -> dict[str, Any]:
    """Predict 8 femoral/tibial anatomical keypoints using HRNet-W32 spatial soft-argmax."""
    femur_mask = seg_result["femur_mask"]
    tibia_mask = seg_result["tibia_mask"]
    h, w = femur_mask.shape

    hrnet_meta = run_hrnet_heatmap_inference(seg_result["image_norm"])
    kps_norm = hrnet_meta["keypoints_norm"]

    keypoints_2d = {
        name: [round(float(np.clip(nx, 0.02, 0.98) * w), 2), round(float(np.clip(ny, 0.02, 0.98) * h), 2)]
        for name, (nx, ny) in kps_norm.items()
    }

    # Combine HRNet condylar edge predictions with segmented bone spans if needed for stability
    hrnet_f_w = abs(keypoints_2d["femur_right_edge"][0] - keypoints_2d["femur_left_edge"][0])
    hrnet_t_w = abs(keypoints_2d["tibia_right_edge"][0] - keypoints_2d["tibia_left_edge"][0])
    seg_f_w = float(seg_result.get("femur_span_px", hrnet_f_w))
    seg_t_w = float(seg_result.get("tibia_span_px", hrnet_t_w))

    femur_width_px = round(max(20.0, 0.65 * hrnet_f_w + 0.35 * seg_f_w), 2)
    tibia_width_px = round(max(20.0, 0.65 * hrnet_t_w + 0.35 * seg_t_w), 2)

    return {
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "view_type": seg_result["view_type"],
        "hrnet_meta": hrnet_meta,
        "hrnet_confidence": hrnet_meta["mean_confidence"],
        "keypoints_2d": keypoints_2d,
        "femur_width_px": femur_width_px,
        "tibia_width_px": tibia_width_px,
    }
