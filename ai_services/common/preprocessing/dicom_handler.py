"""OI-DICOM-001: DICOM ingestion, metadata extraction, de-identification check, and SimpleITK/OpenCV normalization."""
from pathlib import Path
from typing import Any
import cv2
import numpy as np
import pydicom
import SimpleITK as sitk


MODEL_ID = "OI-DICOM-001"
MODEL_VERSION = "1.2.0-lut16"

PHI_TAGS = ("PatientName", "PatientID", "PatientBirthDate", "PatientAddress")


def _first_float(val: Any) -> float | None:
    if val is None:
        return None
    if isinstance(val, (list, tuple)) or hasattr(val, "__len__") and not isinstance(val, (str, bytes)):
        try:
            return float(val[0])
        except Exception:
            return None
    try:
        return float(val)
    except Exception:
        return None


def process_dicom_radiograph(dcm_path: str | Path, output_png_path: str | Path) -> dict[str, Any]:
    """
    Parse a DICOM (.dcm) radiograph via pydicom & SimpleITK:
    - Preserve 12-bit / 16-bit metadata (BitsAllocated / BitsStored / NumberOfFrames)
    - Extract PixelSpacing & ImagerPixelSpacing separately (flag magnification ambiguity)
    - Apply Modality LUT (RescaleSlope/Intercept) and VOI LUT WindowCenter/WindowWidth when provided
    - Audit de-identification status (flag residual PHI tags)
    - Export standardized 8-bit PNG for downstream segmentation & preview while retaining original DICOM
    """
    src = Path(dcm_path)
    ds = pydicom.dcmread(str(src), force=True)

    phi_warnings: list[str] = []
    for tag in PHI_TAGS:
        val = getattr(ds, tag, None)
        if val is not None and str(val).strip() not in ("", "ANONYMIZED", "DEIDENTIFIED", "SYNTHETIC"):
            phi_warnings.append(f"Residual DICOM tag '{tag}' detected; verify de-identification.")

    pixel_spacing_raw = getattr(ds, "PixelSpacing", None)
    imager_spacing_raw = getattr(ds, "ImagerPixelSpacing", None)
    pixel_spacing_mm = round(float(pixel_spacing_raw[0]), 4) if pixel_spacing_raw and len(pixel_spacing_raw) >= 2 else None
    imager_spacing_mm = round(float(imager_spacing_raw[0]), 4) if imager_spacing_raw and len(imager_spacing_raw) >= 2 else None
    calib_mm_per_px = pixel_spacing_mm or imager_spacing_mm or 0.22

    # Load pixel data via SimpleITK when possible, falling back to pydicom array
    try:
        sitk_img = sitk.ReadImage(str(src))
        arr = sitk.GetArrayFromImage(sitk_img).astype(np.float32)
        if arr.ndim == 3:
            arr = arr[0]
    except Exception:
        arr = ds.pixel_array.astype(np.float32)
        if arr.ndim == 3:
            arr = arr[0]

    # Modality LUT: RescaleSlope / RescaleIntercept
    slope = float(getattr(ds, "RescaleSlope", 1.0) or 1.0)
    intercept = float(getattr(ds, "RescaleIntercept", 0.0) or 0.0)
    arr = arr * slope + intercept

    # VOI LUT Window Center / Window Width when valid
    wc = _first_float(getattr(ds, "WindowCenter", None))
    ww = _first_float(getattr(ds, "WindowWidth", None))
    voi_applied = False
    if wc is not None and ww is not None and ww > 1.0:
        low_v = wc - ww / 2.0
        high_v = wc + ww / 2.0
        clipped = np.clip(arr, low_v, high_v)
        voi_applied = True
    else:
        p1, p99 = np.percentile(arr, [1, 99])
        clipped = np.clip(arr, p1, max(p99, p1 + 1e-3))

    if str(getattr(ds, "PhotometricInterpretation", "")).upper() == "MONOCHROME1":
        clipped = clipped.max() - clipped

    sitk_norm = sitk.RescaleIntensity(sitk.GetImageFromArray(clipped), 0.0, 255.0)
    out_u8 = sitk.GetArrayFromImage(sitk_norm).astype(np.uint8)

    out_png = Path(output_png_path)
    out_png.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_png), out_u8)

    return {
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "png_path": str(out_png),
        "original_dicom_path": str(src),
        "calibration_mm_per_px": calib_mm_per_px,
        "pixel_spacing_mm": pixel_spacing_mm,
        "imager_pixel_spacing_mm": imager_spacing_mm,
        "modality": str(getattr(ds, "Modality", "DX")),
        "laterality": str(getattr(ds, "ImageLaterality", getattr(ds, "Laterality", "Unknown"))),
        "bits_allocated": int(getattr(ds, "BitsAllocated", 8) or 8),
        "bits_stored": int(getattr(ds, "BitsStored", 8) or 8),
        "number_of_frames": int(getattr(ds, "NumberOfFrames", 1) or 1),
        "window_center": wc,
        "window_width": ww,
        "voi_lut_applied": voi_applied,
        "photometric_interpretation": str(getattr(ds, "PhotometricInterpretation", "MONOCHROME2")),
        "rows": int(out_u8.shape[0]),
        "cols": int(out_u8.shape[1]),
        "phi_warnings": phi_warnings,
    }
