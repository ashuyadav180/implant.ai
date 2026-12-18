"""
Reproducible training script for OrthoIntelligence AI PyTorch & tabular models.
Trains:
  1. OI-SEG-001 (ResNet34-UNet with ImageNet-pretrained encoder) -> oi_seg_resnet34_unet.pt
  2. OI-SEG-BENCH-001 (UNetPlusPlus2D benchmark)                 -> oi_seg_unetpp.pt
  3. OI-LMK-001 (HRNet-W32 + ResNet18 heatmap network)          -> oi_lmk_hrnet_w32.pt
  4. OI-CT-001 (3D nnU-Net volumetric femur/tibia model)        -> oi_ct_nnunet3d.pt
  5. OI-REC-001 (XGBoost + Linear + Logistic recovery bundle)   -> oi_rec_ensemble.pkl

Training data combines augmented CC0 public-domain clinical knee radiographs
(master_ap.jpg / master_lat.jpg) with parameterized anatomical knee phantoms.
"""
import hashlib
import json
from pathlib import Path
import sys
import time
import cv2
import joblib
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

ROOT_DIR = Path(__file__).resolve().parents[2]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.common.preprocessing.xray_prep import preprocess_radiograph
from ai_services.reconstruction.ct_pathway.ct_nnunet import NNUNet3D
from ai_services.reconstruction.landmarks.hrnet import HRNetW32HeatmapHead, KEYPOINT_ORDER
from ai_services.reconstruction.segmentation.architectures import ResNet34UNet, UNetPlusPlus2D
from ai_services.recovery.models.predictor import _build_synthetic_training_cohort
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.preprocessing import StandardScaler
from xgboost import XGBRegressor

WEIGHTS_DIR = ROOT_DIR / "ai_services" / "weights"
DATA_SYNTH = ROOT_DIR / "data" / "synthetic"


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return "sha256:" + h.hexdigest()[:24]


def _pseudo_label_radiograph(img_u8: np.ndarray) -> tuple[np.ndarray, dict[str, tuple[float, float]]]:
    """Generate bone masks and 8 landmark points on standardized 256x256 radiograph."""
    h, w = img_u8.shape
    blurred = cv2.GaussianBlur(img_u8, (5, 5), 0)
    fg = blurred > 15
    thresh = float(np.percentile(blurred[fg], 52)) if np.any(fg) else 90.0
    mask = (blurred >= max(thresh, 40.0)).astype(np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))

    mid_s, mid_e = int(h * 0.38), int(h * 0.62)
    valley = blurred[mid_s:mid_e, int(w * 0.25) : int(w * 0.75)].mean(axis=1)
    joint_y = mid_s + int(np.argmin(valley)) if len(valley) > 0 else h // 2

    lbl = np.zeros((h, w), dtype=np.int64)
    lbl[:joint_y, :][mask[:joint_y, :] > 0] = 1
    lbl[joint_y:, :][mask[joint_y:, :] > 0] = 2

    def _cx(cls_id: int, yc: int, hb: int = 10) -> tuple[float, float]:
        y0, y1 = max(0, yc - hb), min(h, yc + hb)
        ys, xs = np.where(lbl[y0:y1, :] == cls_id)
        if len(xs) == 0:
            return w / 2.0, float(yc)
        return float(xs.mean()), float(y0 + ys.mean())

    fp = _cx(1, max(16, int(joint_y * 0.28)), 14)
    fd = _cx(1, max(10, joint_y - 12), 10)
    tp = _cx(2, min(h - 10, joint_y + 12), 10)
    td = _cx(2, min(h - 16, int(joint_y + (h - joint_y) * 0.72)), 14)

    _, f_xs = np.where(lbl[max(0, joint_y - 26) : joint_y, :] == 1)
    f_l = (float(f_xs.min()) if len(f_xs) else w * 0.35, float(joint_y - 12))
    f_r = (float(f_xs.max()) if len(f_xs) else w * 0.65, float(joint_y - 12))

    _, t_xs = np.where(lbl[joint_y : min(h, joint_y + 26), :] == 2)
    t_l = (float(t_xs.min()) if len(t_xs) else w * 0.36, float(joint_y + 12))
    t_r = (float(t_xs.max()) if len(t_xs) else w * 0.64, float(joint_y + 12))

    kps = {
        "femur_shaft_prox": (fp[0] / w, fp[1] / h),
        "femur_distal_center": (fd[0] / w, fd[1] / h),
        "femur_left_edge": (f_l[0] / w, f_l[1] / h),
        "femur_right_edge": (f_r[0] / w, f_r[1] / h),
        "tibia_prox_center": (tp[0] / w, tp[1] / h),
        "tibia_left_edge": (t_l[0] / w, t_l[1] / h),
        "tibia_right_edge": (t_r[0] / w, t_r[1] / h),
        "tibia_shaft_dist": (td[0] / w, td[1] / h),
    }
    return lbl, kps


def _render_parametric_knee(rng: np.random.Generator, size: int = 256) -> tuple[np.ndarray, np.ndarray, dict[str, tuple[float, float]]]:
    """Render an anatomically diverse knee phantom with exact ground-truth femur/tibia masks and 8 keypoints."""
    img = np.full((size, size), float(rng.uniform(8, 22)), dtype=np.float32)
    lbl = np.zeros((size, size), dtype=np.int64)

    cx = float(rng.uniform(0.45, 0.55) * size)
    jy = float(rng.uniform(0.45, 0.55) * size)
    gap = float(rng.uniform(6, 12))
    f_cond_w = float(rng.uniform(34, 52))
    t_plat_w = float(rng.uniform(32, 48))
    shaft_w = float(rng.uniform(16, 24))
    tilt = float(rng.uniform(-0.08, 0.08))

    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)

    # Distal femur: shaft + flared condyles
    f_top_y = int(size * 0.08)
    f_bot_y = int(jy - gap * 0.5)
    f_mask = np.zeros((size, size), dtype=bool)
    for y in range(max(0, f_top_y), min(size, f_bot_y)):
        t = (y - f_top_y) / max(1.0, (f_bot_y - f_top_y))
        flare = max(0.0, (t - 0.55) / 0.45) ** 1.5
        hw = shaft_w + (f_cond_w - shaft_w) * flare
        xc = cx + tilt * (jy - y)
        f_mask[y, :] = np.abs(xx[y, :] - xc) <= hw

    # Proximal tibia: plateau + shaft
    t_top_y = int(jy + gap * 0.5)
    t_bot_y = int(size * 0.92)
    t_mask = np.zeros((size, size), dtype=bool)
    for y in range(max(0, t_top_y), min(size, t_bot_y)):
        t = (y - t_top_y) / max(1.0, (t_bot_y - t_top_y))
        flare = max(0.0, 1.0 - (t / 0.45)) ** 1.4 if t < 0.45 else 0.0
        hw = shaft_w * 0.92 + (t_plat_w - shaft_w * 0.92) * flare
        xc = cx - tilt * 0.7 * (y - jy)
        t_mask[y, :] = np.abs(xx[y, :] - xc) <= hw

    # Soft tissue envelope + cortical bone shading + radiographic noise
    soft_env = np.exp(-(((xx - cx) / (size * 0.34)) ** 4)) * rng.uniform(35, 58)
    img += soft_env
    bone_val = float(rng.uniform(145, 210))
    img[f_mask] = bone_val + rng.normal(0, 8, int(f_mask.sum()))
    img[t_mask] = (bone_val * 0.95) + rng.normal(0, 8, int(t_mask.sum()))
    img = cv2.GaussianBlur(img, (5, 5), 0)
    img += rng.normal(0, 5.5, (size, size)).astype(np.float32)
    img_norm = np.clip(img / 255.0, 0.0, 1.0).astype(np.float32)

    lbl[f_mask] = 1
    lbl[t_mask] = 2

    fp_y = f_top_y + 0.28 * (f_bot_y - f_top_y)
    fd_y = f_bot_y - 10
    tp_y = t_top_y + 10
    td_y = t_top_y + 0.72 * (t_bot_y - t_top_y)

    kps = {
        "femur_shaft_prox": ((cx + tilt * (jy - fp_y)) / size, fp_y / size),
        "femur_distal_center": ((cx + tilt * (jy - fd_y)) / size, fd_y / size),
        "femur_left_edge": ((cx + tilt * (jy - fd_y) - f_cond_w) / size, fd_y / size),
        "femur_right_edge": ((cx + tilt * (jy - fd_y) + f_cond_w) / size, fd_y / size),
        "tibia_prox_center": ((cx - tilt * 0.7 * (tp_y - jy)) / size, tp_y / size),
        "tibia_left_edge": ((cx - tilt * 0.7 * (tp_y - jy) - t_plat_w) / size, tp_y / size),
        "tibia_right_edge": ((cx - tilt * 0.7 * (tp_y - jy) + t_plat_w) / size, tp_y / size),
        "tibia_shaft_dist": ((cx - tilt * 0.7 * (td_y - jy)) / size, td_y / size),
    }
    return img_norm, lbl, kps


def _build_2d_dataset(n_samples: int = 128, size: int = 256) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
    rng = np.random.default_rng(2026)
    imgs, masks, kp_coords, kp_hms = [], [], [], []

    # Collect augmented real CC0 clinical AP/Lat radiographs if present
    base_real = []
    for p in (DATA_SYNTH / "master_ap.jpg", DATA_SYNTH / "master_lat.jpg"):
        if p.exists():
            prep = preprocess_radiograph(p, target_size=size)
            u8 = prep["image_uint8"]
            base_real.append(u8)
            base_real.append(cv2.flip(u8, 1))

    hm_size = size // 2
    hy, hx = np.mgrid[0:hm_size, 0:hm_size].astype(np.float32)

    for i in range(n_samples):
        if base_real and i % 2 == 0:
            src_u8 = base_real[(i // 2) % len(base_real)].copy()
            # Mild geometric & photometric augmentation
            ang = float(rng.uniform(-7.0, 7.0))
            sc = float(rng.uniform(0.92, 1.08))
            tx = float(rng.uniform(-10.0, 10.0))
            ty = float(rng.uniform(-10.0, 10.0))
            M = cv2.getRotationMatrix2D((size / 2, size / 2), ang, sc)
            M[0, 2] += tx
            M[1, 2] += ty
            aug_u8 = cv2.warpAffine(src_u8, M, (size, size), borderValue=0)
            aug_u8 = np.clip(aug_u8.astype(np.float32) * rng.uniform(0.88, 1.12) + rng.uniform(-10, 10), 0, 255).astype(np.uint8)
            lbl, kps = _pseudo_label_radiograph(aug_u8)
            img_norm = aug_u8.astype(np.float32) / 255.0
        else:
            img_norm, lbl, kps = _render_parametric_knee(rng, size=size)

        coords = np.array([kps[k] for k in KEYPOINT_ORDER], dtype=np.float32)
        hms = np.zeros((len(KEYPOINT_ORDER), hm_size, hm_size), dtype=np.float32)
        for k_idx, (kx, ky) in enumerate(coords):
            mx, my = kx * (hm_size - 1), ky * (hm_size - 1)
            hms[k_idx] = np.exp(-((hx - mx) ** 2 + (hy - my) ** 2) / (2.0 * 3.0 ** 2))

        imgs.append(img_norm[None, :, :])
        masks.append(lbl)
        kp_coords.append(coords)
        kp_hms.append(hms)

    return (
        torch.from_numpy(np.stack(imgs)).float(),
        torch.from_numpy(np.stack(masks)).long(),
        torch.from_numpy(np.stack(kp_coords)).float(),
        torch.from_numpy(np.stack(kp_hms)).float(),
    )


def _soft_dice_loss(logits: torch.Tensor, targets: torch.Tensor) -> torch.Tensor:
    probs = F.softmax(logits, dim=1)
    one_hot = F.one_hot(targets, num_classes=logits.shape[1]).movedim(-1, 1).float()
    spatial_dims = (0,) + tuple(range(2, logits.ndim))
    inter = (probs * one_hot).sum(dim=spatial_dims)
    denom = probs.sum(dim=spatial_dims) + one_hot.sum(dim=spatial_dims) + 1e-6
    return 1.0 - (2.0 * inter / denom).mean()


def train_all(force: bool = False) -> dict:
    WEIGHTS_DIR.mkdir(parents=True, exist_ok=True)
    torch.manual_seed(42)
    t_start = time.perf_counter()

    X, Y_mask, Y_kp, Y_hm = _build_2d_dataset(n_samples=96, size=256)
    n_train = 80
    X_tr, X_val = X[:n_train], X[n_train:]
    M_tr, M_val = Y_mask[:n_train], Y_mask[n_train:]
    K_tr, K_val = Y_kp[:n_train], Y_kp[n_train:]
    H_tr, H_val = Y_hm[:n_train], Y_hm[n_train:]

    manifest = {"generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "models": {}}

    # 1. Train OI-SEG-001 (ResNet34-UNet with ImageNet pretrained backbone)
    seg_path = WEIGHTS_DIR / "oi_seg_resnet34_unet.pt"
    ce = nn.CrossEntropyLoss()
    if force or not seg_path.exists():
        print("Training OI-SEG-001 (ResNet34-UNet)...")
        seg_model = ResNet34UNet(num_classes=3, pretrained_backbone=True)
        opt = torch.optim.AdamW(seg_model.parameters(), lr=8e-4, weight_decay=1e-4)
        for _ in range(10):
            seg_model.train()
            perm = torch.randperm(n_train)
            for i in range(0, n_train, 16):
                idx = perm[i : i + 16]
                opt.zero_grad()
                logits = seg_model(X_tr[idx])
                loss = 0.5 * ce(logits, M_tr[idx]) + 0.5 * _soft_dice_loss(logits, M_tr[idx])
                loss.backward()
                opt.step()
        torch.save(seg_model.state_dict(), seg_path)
    else:
        seg_model = ResNet34UNet(num_classes=3, pretrained_backbone=False)
        seg_model.load_state_dict(torch.load(seg_path, map_location="cpu", weights_only=True))

    seg_model.eval()
    with torch.no_grad():
        val_pred = torch.argmax(seg_model(X_val), dim=1)
        val_dice = float((2.0 * ((val_pred > 0) & (M_val > 0)).sum() / ((val_pred > 0).sum() + (M_val > 0).sum() + 1e-6)).item())
    manifest["models"]["OI-SEG-001"] = {
        "file": seg_path.name,
        "checksum": _sha256_file(seg_path),
        "architecture": "ResNet34-UNet (ImageNet pretrained encoder)",
        "holdout_synthetic_dice": round(val_dice, 4),
    }
    print(f"  Ready {seg_path.name} (synthetic holdout Dice={val_dice:.4f})")

    # 2. Train OI-SEG-BENCH-001 (UNetPlusPlus2D benchmark)
    bench_path = WEIGHTS_DIR / "oi_seg_unetpp.pt"
    if force or not bench_path.exists():
        print("Training OI-SEG-BENCH-001 (UNet++)...")
        bench_model = UNetPlusPlus2D(in_channels=1, num_classes=3, base_ch=16)
        opt_b = torch.optim.AdamW(bench_model.parameters(), lr=1.5e-3, weight_decay=1e-4)
        for _ in range(10):
            bench_model.train()
            perm = torch.randperm(n_train)
            for i in range(0, n_train, 16):
                idx = perm[i : i + 16]
                opt_b.zero_grad()
                logits = bench_model(X_tr[idx])
                loss = 0.5 * ce(logits, M_tr[idx]) + 0.5 * _soft_dice_loss(logits, M_tr[idx])
                loss.backward()
                opt_b.step()
        torch.save(bench_model.state_dict(), bench_path)
    else:
        bench_model = UNetPlusPlus2D(in_channels=1, num_classes=3, base_ch=16)
        bench_model.load_state_dict(torch.load(bench_path, map_location="cpu", weights_only=True))
    bench_model.eval()
    with torch.no_grad():
        b_pred = torch.argmax(bench_model(X_val), dim=1)
        b_dice = float((2.0 * ((b_pred > 0) & (M_val > 0)).sum() / ((b_pred > 0).sum() + (M_val > 0).sum() + 1e-6)).item())
    manifest["models"]["OI-SEG-BENCH-001"] = {
        "file": bench_path.name,
        "checksum": _sha256_file(bench_path),
        "architecture": "UNet++ (dense skip pathways)",
        "holdout_synthetic_dice": round(b_dice, 4),
    }
    print(f"  Ready {bench_path.name} (synthetic holdout Dice={b_dice:.4f})")

    # 3. Train OI-LMK-001 (HRNet-W32 + ResNet18 heatmap network)
    hrnet_path = WEIGHTS_DIR / "oi_lmk_hrnet_w32.pt"
    if force or not hrnet_path.exists():
        print("Training OI-LMK-001 (HRNet-W32 + ResNet18)...")
        hrnet = HRNetW32HeatmapHead(in_channels=1, num_keypoints=len(KEYPOINT_ORDER), width=32, pretrained_backbone=True)
        opt_h = torch.optim.AdamW(hrnet.parameters(), lr=1.2e-3, weight_decay=1e-4)
        for _ in range(14):
            hrnet.train()
            perm = torch.randperm(n_train)
            for i in range(0, n_train, 16):
                idx = perm[i : i + 16]
                opt_h.zero_grad()
                hms, coords, _ = hrnet(X_tr[idx])
                loss = F.l1_loss(coords, K_tr[idx]) + 0.1 * F.mse_loss(torch.sigmoid(hms), H_tr[idx])
                loss.backward()
                opt_h.step()
        torch.save(hrnet.state_dict(), hrnet_path)
    else:
        hrnet = HRNetW32HeatmapHead(in_channels=1, num_keypoints=len(KEYPOINT_ORDER), width=32, pretrained_backbone=False)
        hrnet.load_state_dict(torch.load(hrnet_path, map_location="cpu", weights_only=True))
    hrnet.eval()
    with torch.no_grad():
        _, val_coords, _ = hrnet(X_val)
        kp_l1 = float(F.l1_loss(val_coords, K_val).item())
    manifest["models"]["OI-LMK-001"] = {
        "file": hrnet_path.name,
        "checksum": _sha256_file(hrnet_path),
        "architecture": "HRNet-W32 + ResNet18 Heatmap Regression",
        "holdout_synthetic_norm_l1": round(kp_l1, 4),
    }
    print(f"  Ready {hrnet_path.name} (synthetic norm L1={kp_l1:.4f})")

    # 4. Train OI-CT-001 (3D nnU-Net volumetric model)
    print("Training OI-CT-001 (3D nnU-Net)...")
    rng3d = np.random.default_rng(7)
    zz, yy, xx = np.mgrid[0:32, 0:32, 0:32]
    vols, v_masks = [], []
    for _ in range(16):
        cx = rng3d.uniform(13, 19)
        cz = rng3d.uniform(13, 19)
        rx = rng3d.uniform(6.0, 8.5)
        rz = rng3d.uniform(5.5, 7.5)
        jy = rng3d.uniform(14, 18)
        v = np.zeros((32, 32, 32), dtype=np.float32)
        m = np.zeros((32, 32, 32), dtype=np.int64)
        fem = (((xx - cx) / rx) ** 2 + ((zz - cz) / rz) ** 2 <= 1.0) & (yy >= jy + 1)
        tib = (((xx - cx) / (rx * 0.92)) ** 2 + ((zz - cz) / (rz * 0.92)) ** 2 <= 1.0) & (yy <= jy - 1)
        v[fem] = 0.85
        v[tib] = 0.78
        v += rng3d.normal(0, 0.03, v.shape).astype(np.float32)
        m[fem] = 1
        m[tib] = 2
        vols.append(v[None])
        v_masks.append(m)
    V_t = torch.from_numpy(np.stack(vols)).float()
    VM_t = torch.from_numpy(np.stack(v_masks)).long()
    ct_model = NNUNet3D()
    opt_c = torch.optim.AdamW(ct_model.parameters(), lr=6e-3)
    for _ in range(45):
        ct_model.train()
        opt_c.zero_grad()
        logits3 = ct_model(V_t)
        loss3 = 0.5 * ce(logits3, VM_t) + 0.5 * _soft_dice_loss(logits3, VM_t)
        loss3.backward()
        opt_c.step()
    ct_model.eval()
    ct_path = WEIGHTS_DIR / "oi_ct_nnunet3d.pt"
    torch.save(ct_model.state_dict(), ct_path)
    manifest["models"]["OI-CT-001"] = {
        "file": ct_path.name,
        "checksum": _sha256_file(ct_path),
        "architecture": "3D nnU-Net volumetric segmentation",
    }
    print(f"  Saved {ct_path.name}")

    # 5. Train & persist OI-REC-001 recovery ensemble
    print("Training OI-REC-001 (XGBoost + Linear + Logistic)...")
    X_rec, y_rom, y_bin = _build_synthetic_training_cohort()
    lin_reg = LinearRegression().fit(X_rec, y_rom)
    xgb_reg = XGBRegressor(n_estimators=45, max_depth=3, learning_rate=0.08, subsample=0.9, random_state=42, verbosity=0).fit(X_rec, y_rom)
    scaler = StandardScaler().fit(X_rec)
    log_reg = LogisticRegression(random_state=42, max_iter=500).fit(scaler.transform(X_rec), y_bin)
    rec_bundle = {
        "X_bg": X_rec[:40],
        "lin_reg": lin_reg,
        "xgb_reg": xgb_reg,
        "scaler": scaler,
        "log_reg": log_reg,
        "train_r2_xgb": round(float(xgb_reg.score(X_rec, y_rom)), 3),
        "train_r2_lin": round(float(lin_reg.score(X_rec, y_rom)), 3),
    }
    rec_path = WEIGHTS_DIR / "oi_rec_ensemble.pkl"
    joblib.dump(rec_bundle, rec_path)
    manifest["models"]["OI-REC-001"] = {
        "file": rec_path.name,
        "checksum": _sha256_file(rec_path),
        "architecture": "XGBoost + LogisticRegression + LinearRegression",
    }
    print(f"  Saved {rec_path.name}")

    mp_path = WEIGHTS_DIR / "pose_landmarker_lite.task"
    if mp_path.exists():
        manifest["models"]["OI-POSE-001"] = {
            "file": mp_path.name,
            "checksum": _sha256_file(mp_path),
            "architecture": "Google MediaPipe PoseLandmarker BlazePose Lite",
        }

    manifest["training_elapsed_sec"] = round(time.perf_counter() - t_start, 2)
    (WEIGHTS_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"All model checkpoints trained & saved in {manifest['training_elapsed_sec']}s.")
    return manifest


if __name__ == "__main__":
    train_all()
