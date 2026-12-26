"""Clinical Calibration, Laterality Safety Verification (OI-SAFETY-001) & Hardware Detection (OI-HARDWARE-001).

Never silently guesses laterality or magnification calibration. Flags conflicts and suspected
metallic hardware/cement so downstream 3D reconstruction limitations remain explicit.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np

try:
    import cv2
except ImportError:  # pragma: no cover
    cv2 = None

from ai_services.common.constants import RESEARCH_DISCLAIMER

MODEL_ID_SAFETY = "OI-SAFETY-001"
MODEL_ID_HARDWARE = "OI-HARDWARE-001"


def _normalize_side(val: Optional[str]) -> Optional[str]:
    s = (val or "").strip().lower()
    if not s or s in ("unknown", "none", "n/a", "unspecified"):
        return None
    if s.startswith("l") or "left" in s:
        return "Left"
    if s.startswith("r") or "right" in s:
        return "Right"
    if s.startswith("b") or "bilateral" in s:
        return "Bilateral"
    return None


def verify_laterality_and_calibration(
    subject_knee_side: str,
    dicom_laterality: Optional[str] = None,
    visible_marker_side: Optional[str] = None,
    pixel_spacing_mm: Optional[float] = None,
    imager_pixel_spacing_mm: Optional[float] = None,
    calibration_source: str = "uncalibrated",
    calibration_marker_confirmed: bool = False,
    full_length_imaging: bool = False,
    requested_measurement: str = "short_knee",
) -> Dict[str, Any]:
    """Verify Left/Right laterality consistency, spacing provenance, and imaging suitability."""
    subj_side = _normalize_side(subject_knee_side)
    dcm_side = _normalize_side(dicom_laterality)
    vis_side = _normalize_side(visible_marker_side)

    conflicts: List[str] = []
    warnings: List[str] = []
    blocked_workflows: List[str] = []

    if subj_side is None:
        conflicts.append("Subject laterality (Left/Right) is unspecified; blocking automated planning.")
        blocked_workflows.extend(["3d_reconstruction", "implant_matching", "virtual_resection"])
    if dcm_side and subj_side and dcm_side != subj_side and subj_side != "Bilateral":
        conflicts.append(
            f"Laterality conflict: Subject record states '{subj_side}' knee, while DICOM tag states '{dcm_side}'."
        )
        blocked_workflows.extend(["3d_reconstruction", "implant_matching", "virtual_resection"])
    if vis_side and subj_side and vis_side != subj_side and subj_side != "Bilateral":
        conflicts.append(
            f"Marker conflict: Subject record states '{subj_side}', while visible radiographic marker states '{vis_side}'."
        )
        blocked_workflows.extend(["3d_reconstruction", "implant_matching", "virtual_resection"])

    if not dcm_side and not vis_side:
        warnings.append("DICOM laterality tag and radiographic L/R lead marker check not confirmed.")

    if pixel_spacing_mm is None or pixel_spacing_mm <= 0:
        conflicts.append("Missing valid pixel spacing (mm/px); millimetre measurements blocked.")
        blocked_workflows.append("linear_mm_measurements")
    elif not calibration_marker_confirmed and "marker" not in (calibration_source or "").lower():
        warnings.append(
            f"Spatial scale ({pixel_spacing_mm:.3f} mm/px via '{calibration_source}') lacks physical calibration marker confirmation; magnification variance applies."
        )

    if pixel_spacing_mm and imager_pixel_spacing_mm:
        if abs(pixel_spacing_mm - imager_pixel_spacing_mm) > 0.02:
            warnings.append(
                f"PixelSpacing ({pixel_spacing_mm:.3f}) differs from ImagerPixelSpacing ({imager_pixel_spacing_mm:.3f}); verify SID magnification factor."
            )

    if requested_measurement == "full_leg_hka" and not full_length_imaging:
        blocked_workflows.append("full_leg_mechanical_hka")
        warnings.append("Full-leg mechanical HKA requires standing hip-to-ankle radiograph (short-knee film uploaded).")

    status = "blocked" if conflicts else ("warning" if warnings else "verified")
    return {
        "model_id": MODEL_ID_SAFETY,
        "model_version": "1.0.0-safety-gate",
        "status": status,
        "laterality_resolved": subj_side or "Unresolved",
        "dicom_laterality": dcm_side or "Missing/Unverified",
        "visible_marker_side": vis_side or "Not checked",
        "laterality_match": len([c for c in conflicts if "conflict" in c.lower()]) == 0 and subj_side is not None,
        "calibration_mm_per_px": pixel_spacing_mm,
        "imager_pixel_spacing_mm": imager_pixel_spacing_mm,
        "calibration_marker_confirmed": calibration_marker_confirmed,
        "blocked_workflows": list(dict.fromkeys(blocked_workflows)),
        "conflicts": conflicts,
        "warnings": warnings,
        "disclaimer": RESEARCH_DISCLAIMER,
    }


def _read_gray(path: Optional[Path]) -> Optional[np.ndarray]:
    if not path:
        return None
    p = Path(path)
    if not p.exists() or p.is_dir():
        return None
    if cv2 is not None:
        img = cv2.imread(str(p), cv2.IMREAD_GRAYSCALE)
        if img is not None:
            return img
    try:
        from PIL import Image

        with Image.open(p) as im:
            return np.asarray(im.convert("L"))
    except Exception:
        return None


def detect_hardware_and_artifacts(
    ap_path: Optional[Path] = None,
    lat_path: Optional[Path] = None,
    study_notes: str = "",
) -> Dict[str, Any]:
    """Suspected metallic hardware, cement, and severe artifact screener (OI-HARDWARE-001).

    Flags suspected screws, plates, wires, cement, or prior arthroplasty components so
    unreliable automated reconstructions are explicitly surfaced for clinician inspection.
    """
    suspected_items: List[Dict[str, Any]] = []
    notes_lower = (study_notes or "").lower()

    keyword_categories = [
        ("screws", ("screw", "fixation", "interfer")),
        ("plates", ("plate", "buttress", "osteotomy plate")),
        ("wires", ("wire", "cerclage", "k-wire", "pin")),
        ("cement", ("cement", "pmma", "spacer")),
        ("partial_knee_replacement", ("uka", "unicompartmental", "partial knee", "patellofemoral")),
        ("total_knee_replacement", ("tka", "total knee", "prosthesis", "implant in situ")),
    ]
    for category, kws in keyword_categories:
        if any(k in notes_lower for k in kws):
            suspected_items.append(
                {
                    "category": category,
                    "source": "study_metadata_notes",
                    "confidence": 0.78,
                    "note": f"Study notes mention possible '{category.replace('_', ' ')}'.",
                }
            )

    pixel_metrics: Dict[str, Any] = {}
    for label, p in [("AP", ap_path), ("Lateral", lat_path)]:
        img = _read_gray(p)
        if img is None or img.size == 0:
            pixel_metrics[label] = {"inspected": False}
            continue

        # Inspect central joint ROI for sharp ultra-bright metallic attenuation plateaus
        h, w = img.shape[:2]
        roi = img[int(h * 0.15) : int(h * 0.85), int(w * 0.15) : int(w * 0.85)]
        ultra_bright_frac = float(np.mean(roi >= 248))
        bright_cluster_frac = float(np.mean(roi >= 235))
        pixel_metrics[label] = {
            "inspected": True,
            "ultra_bright_fraction": round(ultra_bright_frac, 4),
            "bright_fraction": round(bright_cluster_frac, 4),
        }
        # Only raise image-based metal suspicion if substantial dense plateau exists (>3.5% saturated ROI)
        if ultra_bright_frac > 0.035:
            suspected_items.append(
                {
                    "category": "suspected_radiopaque_hardware_or_artifact",
                    "source": f"{label}_pixel_intensity",
                    "confidence": round(min(0.9, 0.55 + ultra_bright_frac * 3.0), 2),
                    "note": f"{label} ROI contains {ultra_bright_frac * 100:.1f}% saturated high-intensity pixels (>=248/255); rule out metal implant or shielding.",
                }
            )

    hardware_detected = len(suspected_items) > 0
    return {
        "model_id": MODEL_ID_HARDWARE,
        "model_version": "1.0.0-metal-screener",
        "hardware_suspected": hardware_detected,
        "suspected_items": suspected_items,
        "reconstruction_impact": (
            "Suspected hardware or severe artifact may invalidate statistical shape fitting and bone segmentation."
            if hardware_detected
            else "No metallic hardware or radiopaque prosthesis suspected on screening."
        ),
        "pixel_inspection": pixel_metrics,
        "disclaimer": RESEARCH_DISCLAIMER,
    }
