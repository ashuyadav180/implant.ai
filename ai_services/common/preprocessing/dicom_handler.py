"""OI-DICOM-001: DICOM ingestion, metadata extraction, de-identification check, and SimpleITK/OpenCV normalization."""
from pathlib import Path
from typing import Any
import cv2
import numpy as np
import pydicom
import SimpleITK as sitk


MODEL_ID = "OI-DICOM-001"
MODEL_VERSION = "1.0.0"

PHI_TAGS = ("PatientName", "PatientID", "PatientBirthDate", "PatientAddress")


def process_dicom_radiograph(dcm_path: str | Path, output_png_path: str | Path) -> dict[str, Any]:
    """
    Parse a DICOM (.dcm) radiograph via pydicom & SimpleITK:
    - Extract calibration (ImagerPixelSpacing / PixelSpacing in mm/px)
    - Audit de-identification status (flag residual PHI tags)
    - Apply Window/Level or min-max intensity normalization via SimpleITK
    - Export standardized 8-bit PNG for downstream segmentation & UI preview
    """
    src = Path(dcm_path)
    ds = pydicom.dcmread(str(src), force=True)

    phi_warnings: list[str] = []
    for tag in PHI_TAGS:
        val = getattr(ds, tag, None)
        if val is not None and str(val).strip() not in ("", "ANONYMIZED", "DEIDENTIFIED", "SYNTHETIC"):
            phi_warnings.append(f"Residual DICOM tag '{tag}' detected; verify de-identification.")

    # Extract pixel spacing (mm/px)
    calib_mm_per_px = 0.22
    spacing = getattr(ds, "ImagerPixelSpacing", None) or getattr(ds, "PixelSpacing", None)
    if spacing and len(spacing) >= 2:
        try:
            calib_mm_per_px = round(float(spacing[0]), 4)
        except Exception:
            pass

    # Load pixel data via SimpleITK when possible, falling back to pydicom array
    try:
        sitk_img = sitk.ReadImage(str(src))
        arr = sitk.GetArrayFromImage(sitk_img).astype(np.float32)
        if arr.ndim == 3:
            arr = arr[0]
    except Exception:
        arr = ds.pixel_array.astype(np.float32)

    # Apply RescaleSlope / RescaleIntercept if present
    slope = float(getattr(ds, "RescaleSlope", 1.0) or 1.0)
    intercept = float(getattr(ds, "RescaleIntercept", 0.0) or 0.0)
    arr = arr * slope + intercept

    if str(getattr(ds, "PhotometricInterpretation", "")).upper() == "MONOCHROME1":
        arr = arr.max() - arr

    # Robust 1st-99th percentile normalization via SimpleITK RescaleIntensity
    p1, p99 = np.percentile(arr, [1, 99])
    clipped = np.clip(arr, p1, max(p99, p1 + 1e-3))
    sitk_norm = sitk.RescaleIntensity(sitk.GetImageFromArray(clipped), 0.0, 255.0)
    out_u8 = sitk.GetArrayFromImage(sitk_norm).astype(np.uint8)

    out_png = Path(output_png_path)
    out_png.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_png), out_u8)

    return {
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "png_path": str(out_png),
        "calibration_mm_per_px": calib_mm_per_px,
        "modality": str(getattr(ds, "Modality", "DX")),
        "laterality": str(getattr(ds, "ImageLaterality", getattr(ds, "Laterality", "Unknown"))),
        "rows": int(out_u8.shape[0]),
        "cols": int(out_u8.shape[1]),
        "phi_warnings": phi_warnings,
    }
