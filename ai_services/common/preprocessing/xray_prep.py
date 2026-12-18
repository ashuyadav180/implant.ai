"""OI-IMG-001: Radiograph preprocessing using SimpleITK + OpenCV."""
from pathlib import Path
from typing import Any
import cv2
import numpy as np
import SimpleITK as sitk


MODEL_ID = "OI-IMG-001"
MODEL_VERSION = "1.1.0-sitk-cv2"


def preprocess_radiograph(image_path: str | Path, target_size: int = 512) -> dict[str, Any]:
    """Load, SimpleITK normalize + OpenCV CLAHE enhance, pad-to-square, and standardize a knee radiograph."""
    img = cv2.imread(str(image_path), cv2.IMREAD_GRAYSCALE)
    if img is None:
        raise ValueError(f"Unable to read image at {image_path}")

    orig_h, orig_w = img.shape

    # SimpleITK intensity standardization prior to CLAHE
    sitk_img = sitk.GetImageFromArray(img.astype(np.float32))
    sitk_rescaled = sitk.RescaleIntensity(sitk_img, 0.0, 255.0)
    std_img = sitk.GetArrayFromImage(sitk_rescaled).astype(np.uint8)

    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))
    enhanced = clahe.apply(std_img)

    scale = target_size / max(orig_h, orig_w)
    new_w = max(1, int(round(orig_w * scale)))
    new_h = max(1, int(round(orig_h * scale)))
    resized = cv2.resize(enhanced, (new_w, new_h), interpolation=cv2.INTER_AREA)

    canvas = np.zeros((target_size, target_size), dtype=np.uint8)
    y_off = (target_size - new_h) // 2
    x_off = (target_size - new_w) // 2
    canvas[y_off : y_off + new_h, x_off : x_off + new_w] = resized

    norm = canvas.astype(np.float32) / 255.0
    return {
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "image_norm": norm,
        "image_uint8": canvas,
        "original_shape": (int(orig_h), int(orig_w)),
        "scale": float(scale),
        "offset_xy": (int(x_off), int(y_off)),
    }
