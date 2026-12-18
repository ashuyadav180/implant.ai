"""OI-QC-001: Input quality control and failure detection for knee radiographs."""
from pathlib import Path
from typing import Any
import cv2
import numpy as np


MODEL_ID = "OI-QC-001"
MODEL_VERSION = "1.0.0"


def assess_xray_quality(image_path: str | Path, expected_view: str = "AP") -> dict[str, Any]:
    """Assess radiograph resolution, contrast, exposure, and orientation."""
    path = Path(image_path)
    if not path.exists():
        return {
            "model_id": MODEL_ID,
            "model_version": MODEL_VERSION,
            "passed": False,
            "quality_status": "Failed",
            "quality_score": 0.0,
            "warnings": [f"Image file missing: {path.name}"],
            "metrics": {},
        }

    img = cv2.imread(str(path), cv2.IMREAD_GRAYSCALE)
    if img is None:
        return {
            "model_id": MODEL_ID,
            "model_version": MODEL_VERSION,
            "passed": False,
            "quality_status": "Failed",
            "quality_score": 0.0,
            "warnings": [f"Unreadable or unsupported image format: {path.name}"],
            "metrics": {},
        }

    h, w = img.shape
    warnings: list[str] = []

    # Check resolution
    if min(h, w) < 256:
        warnings.append(f"Low resolution ({w}x{h}px); minimum 256px recommended.")

    # Dynamic range and contrast
    p2, p98 = np.percentile(img, [2, 98])
    contrast_span = float(p98 - p2)
    rms_contrast = float(np.std(img) / 255.0)
    mean_intensity = float(np.mean(img) / 255.0)
    saturated_frac = float(np.mean(img >= 250))
    dark_frac = float(np.mean(img <= 5))

    if contrast_span < 45:
        warnings.append("Low radiographic contrast detected; bone edges may be indistinct.")
    if saturated_frac > 0.35:
        warnings.append("High over-exposed region detected.")
    if dark_frac > 0.78:
        warnings.append("Image predominantly dark; verify collimation and exposure.")

    aspect = h / max(w, 1)
    if aspect < 0.75:
        warnings.append(f"Landscape aspect ratio ({w}x{h}) unusual for {expected_view} knee view.")

    # Sharpness via Laplacian variance
    lap_var = float(cv2.Laplacian(img, cv2.CV_64F).var())
    if lap_var < 12.0:
        warnings.append("Low edge sharpness / potential motion blur detected.")

    # Pixel-level burned-in text heuristic on top/bottom 12% border bands
    band_h = max(16, int(h * 0.12))
    top_band = img[:band_h, :]
    bot_band = img[h - band_h :, :]
    for band_name, band in (("top", top_band), ("bottom", bot_band)):
        edges = cv2.Canny(band, 90, 220)
        # Look for dense high-frequency horizontal text-like strokes in dark margin corners
        dark_bg = float(np.mean(band < 45))
        edge_density = float(np.mean(edges > 0))
        if dark_bg > 0.55 and 0.015 < edge_density < 0.25:
            warnings.append(
                f"Possible burned-in annotation text detected in {band_name} margin; manual de-identification review required."
            )
            break

    score = 1.0
    if min(h, w) < 256:
        score -= 0.25
    if contrast_span < 45:
        score -= 0.25
    if saturated_frac > 0.35:
        score -= 0.15
    if aspect < 0.75:
        score -= 0.10
    if lap_var < 12.0:
        score -= 0.15
    score = round(max(0.0, min(1.0, score)), 3)

    if score >= 0.75:
        status = "Quality Passed"
        passed = True
    elif score >= 0.45:
        status = "Review Warning"
        passed = True
    else:
        status = "Failed"
        passed = False

    return {
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "passed": passed,
        "quality_status": status,
        "quality_score": score,
        "warnings": warnings,
        "metrics": {
            "width_px": int(w),
            "height_px": int(h),
            "contrast_span": round(contrast_span, 2),
            "rms_contrast": round(rms_contrast, 4),
            "mean_intensity": round(mean_intensity, 4),
            "laplacian_variance": round(lap_var, 2),
        },
    }
