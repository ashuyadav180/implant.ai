"""OI-SEG-001: Femur and tibia segmentation using trained PyTorch ResNet34-UNet."""
from typing import Any
import cv2
import numpy as np
import torch
import torch.nn.functional as F

from ai_services.reconstruction.segmentation.architectures import load_segmentation_model

MODEL_ID = "OI-SEG-001"
MODEL_VERSION = "2.0.0-resnet34-unet"


def _largest_component(mask: np.ndarray) -> np.ndarray:
    num_lbl, labels, stats, _ = cv2.connectedComponentsWithStats(mask.astype(np.uint8), connectivity=8)
    if num_lbl <= 1:
        return mask.astype(np.uint8)
    areas = stats[1:, cv2.CC_STAT_AREA]
    best = 1 + int(np.argmax(areas))
    return (labels == best).astype(np.uint8)


def segment_knee_bones(prep_result: dict[str, Any], view_type: str = "AP") -> dict[str, Any]:
    """Segment femur (class 1) and tibia (class 2) from a normalized radiograph via ResNet34-UNet."""
    img_norm = prep_result.get("image_norm")
    if img_norm is None:
        img_norm = prep_result["image_uint8"].astype(np.float32) / 255.0
    h, w = img_norm.shape

    model, has_ckpt = load_segmentation_model("resnet34_unet")
    tensor_in = torch.from_numpy(img_norm).unsqueeze(0).unsqueeze(0).float()
    if tensor_in.shape[-2:] != (256, 256):
        tensor_in = F.interpolate(tensor_in, size=(256, 256), mode="bilinear", align_corners=False)

    with torch.no_grad():
        logits = model(tensor_in)
        probs = F.softmax(logits, dim=1)
        probs_up = F.interpolate(probs, size=(h, w), mode="bilinear", align_corners=False).squeeze(0).numpy()

    cls_map = np.argmax(probs_up, axis=0)
    femur_mask = _largest_component((cls_map == 1).astype(np.uint8))
    tibia_mask = _largest_component((cls_map == 2).astype(np.uint8))

    # Mean foreground softmax probability as segmentation confidence
    fg = (femur_mask > 0) | (tibia_mask > 0)
    mean_conf = float(np.max(probs_up[1:, :, :], axis=0)[fg].mean()) if np.any(fg) else 0.35

    f_ys = np.where(femur_mask > 0)[0]
    t_ys = np.where(tibia_mask > 0)[0]
    if len(f_ys) > 0 and len(t_ys) > 0:
        joint_y = int(round(0.5 * (int(f_ys.max()) + int(t_ys.min()))))
    else:
        joint_y = h // 2

    def _bbox_and_width(mask: np.ndarray, y_slice: slice) -> tuple[list[int], float]:
        ys, xs = np.where(mask > 0)
        if len(xs) == 0:
            return [int(w * 0.3), int(h * 0.2), int(w * 0.7), int(h * 0.5)], float(w * 0.35)
        _, sub_xs = np.where(mask[y_slice, :] > 0)
        span_px = float(sub_xs.max() - sub_xs.min()) if len(sub_xs) > 0 else float(xs.max() - xs.min())
        return [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())], span_px

    femur_bbox, femur_condyle_px = _bbox_and_width(femur_mask, slice(max(0, joint_y - 45), joint_y))
    tibia_bbox, tibia_plateau_px = _bbox_and_width(tibia_mask, slice(joint_y, min(h, joint_y + 45)))

    return {
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "inference_engine": "PyTorch ResNet34-UNet" + (" (trained checkpoint)" if has_ckpt else " (untrained backbone)"),
        "trained_weights_loaded": has_ckpt,
        "segmentation_confidence": round(mean_conf, 3),
        "view_type": view_type,
        "image_norm": img_norm,
        "joint_line_y": int(joint_y),
        "femur_mask": femur_mask,
        "tibia_mask": tibia_mask,
        "femur_bbox": femur_bbox,
        "tibia_bbox": tibia_bbox,
        "femur_span_px": round(femur_condyle_px, 2),
        "tibia_span_px": round(tibia_plateau_px, 2),
        "bone_area_ratio": round(float(fg.mean()), 4),
    }
