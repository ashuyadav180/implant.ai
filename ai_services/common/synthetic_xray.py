"""De-identified knee AP & Lateral radiograph provider using CC0 Public Domain clinical radiographs."""
from pathlib import Path
import cv2
import numpy as np


MASTER_AP_PATH = Path(__file__).resolve().parents[2] / "data" / "synthetic" / "master_ap.jpg"
MASTER_LAT_PATH = Path(__file__).resolve().parents[2] / "data" / "synthetic" / "master_lat.jpg"


def generate_synthetic_knee_xray(
    out_path: str | Path,
    view_type: str = "AP",
    femur_width_px: int = 224,
    tibia_width_px: int = 216,
    seed: int = 42,
    side: str = "Left Knee",
) -> Path:
    """
    Produce a de-identified knee radiograph (AP or Lateral).
    Uses CC0 Public Domain clinical human knee radiographs (master_ap.jpg / master_lat.jpg)
    with anatomically correct Left/Right orientation and subtle per-case calibration contrast.
    """
    rng = np.random.default_rng(seed)
    master = MASTER_AP_PATH if view_type.upper() == "AP" else MASTER_LAT_PATH

    if master.exists():
        img = cv2.imread(str(master), cv2.IMREAD_GRAYSCALE)
        if img is not None:
            # master_ap.jpg is a Right Knee (Dx) AP projection (fibula on viewer left).
            # Mirror horizontally for Left Knee so fibula sits anatomically on the lateral/right side.
            if "Left" in side and view_type.upper() == "AP":
                img = cv2.flip(img, 1)

            alpha = float(rng.uniform(0.96, 1.04))
            beta = float(rng.uniform(-3.0, 3.0))
            out_u8 = np.clip(img.astype(np.float32) * alpha + beta, 0, 255).astype(np.uint8)

            # Standardize height to 900px preserving aspect ratio
            h, w = out_u8.shape
            target_h = 900
            target_w = max(400, int(round(w * (target_h / h))))
            out_u8 = cv2.resize(out_u8, (target_w, target_h), interpolation=cv2.INTER_AREA)

            out = Path(out_path)
            out.parent.mkdir(parents=True, exist_ok=True)
            cv2.imwrite(str(out), out_u8)
            return out

    # Procedural fallback if master images are unavailable
    h, w = 800, 600
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    cx = w * 0.5
    img = np.full((h, w), 8.0, dtype=np.float32)
    img += 42.0 * np.exp(-(((xx - cx) / 192.0) ** 6))
    out_u8 = np.clip(img, 0, 255).astype(np.uint8)
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out), out_u8)
    return out
