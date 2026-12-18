"""Reconstruction and segmentation evaluation metrics (RMSE, ASSD, HD95, Dice, IoU)."""
import numpy as np
from scipy.spatial import cKDTree


def compute_mask_metrics(pred_mask: np.ndarray, ref_mask: np.ndarray) -> dict[str, float]:
    """Compute Dice similarity coefficient and IoU between two binary masks."""
    pred = pred_mask.astype(bool)
    ref = ref_mask.astype(bool)
    intersection = float(np.logical_and(pred, ref).sum())
    union = float(np.logical_or(pred, ref).sum())
    denom = float(pred.sum() + ref.sum())
    dice = (2.0 * intersection / denom) if denom > 0 else 1.0
    iou = (intersection / union) if union > 0 else 1.0
    return {"dice": round(dice, 4), "iou": round(iou, 4)}


def compute_surface_metrics(pred_verts: np.ndarray, ref_verts: np.ndarray) -> dict[str, float]:
    """Compute Surface RMSE, ASSD, and HD95 (in mm) between predicted and reference vertices."""
    tree_ref = cKDTree(ref_verts)
    tree_pred = cKDTree(pred_verts)

    d_pred_to_ref, _ = tree_ref.query(pred_verts)
    d_ref_to_pred, _ = tree_pred.query(ref_verts)

    all_dists = np.concatenate([d_pred_to_ref, d_ref_to_pred])
    rmse = float(np.sqrt(np.mean(all_dists ** 2)))
    assd = float(0.5 * (np.mean(d_pred_to_ref) + np.mean(d_ref_to_pred)))
    hd95 = float(np.percentile(all_dists, 95))

    return {
        "surface_rmse_mm": round(rmse, 3),
        "assd_mm": round(assd, 3),
        "hd95_mm": round(hd95, 3),
    }
