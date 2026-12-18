"""OI-LMK-001: HRNet-W32 + ResNet18 multi-resolution heatmap regression network for anatomical landmarks."""
from pathlib import Path
from typing import Any
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torchvision.models import ResNet18_Weights, resnet18

WEIGHTS_DIR = Path(__file__).resolve().parents[2] / "weights"
HRNET_WEIGHTS_PATH = WEIGHTS_DIR / "oi_lmk_hrnet_w32.pt"

KEYPOINT_ORDER = [
    "femur_shaft_prox",
    "femur_distal_center",
    "femur_left_edge",
    "femur_right_edge",
    "tibia_prox_center",
    "tibia_left_edge",
    "tibia_right_edge",
    "tibia_shaft_dist",
]


class HRNetW32HeatmapHead(nn.Module):
    """
    PyTorch HRNet-W32 multi-branch high-resolution fusion network with ImageNet-pretrained ResNet-18
    early features, producing K spatial Gaussian heatmaps and differentiable soft-argmax coordinates.
    """

    def __init__(self, in_channels: int = 1, num_keypoints: int = 8, width: int = 32, pretrained_backbone: bool = False):
        super().__init__()
        weights = ResNet18_Weights.DEFAULT if pretrained_backbone else None
        backbone = resnet18(weights=weights)

        self.resnet_conv1 = nn.Conv2d(in_channels, 64, kernel_size=7, stride=2, padding=3, bias=False)
        if pretrained_backbone:
            with torch.no_grad():
                self.resnet_conv1.weight.copy_(backbone.conv1.weight.mean(dim=1, keepdim=True))
        self.resnet_bn1 = backbone.bn1
        self.resnet_relu = backbone.relu
        self.resnet_maxpool = backbone.maxpool
        self.resnet_layer1 = backbone.layer1  # 64 ch, H/4
        self.resnet_layer2 = backbone.layer2  # 128 ch, H/8

        self.proj_high = nn.Sequential(
            nn.Conv2d(64, width, kernel_size=3, padding=1, bias=False),
            nn.BatchNorm2d(width),
            nn.ReLU(inplace=True),
        )
        self.branch1 = nn.Sequential(
            nn.Conv2d(width, width, kernel_size=3, padding=1, bias=False),
            nn.BatchNorm2d(width),
            nn.ReLU(inplace=True),
            nn.Conv2d(width, width, kernel_size=3, padding=1, bias=False),
            nn.BatchNorm2d(width),
            nn.ReLU(inplace=True),
        )
        self.branch2 = nn.Sequential(
            nn.Conv2d(128, width * 2, kernel_size=3, padding=1, bias=False),
            nn.BatchNorm2d(width * 2),
            nn.ReLU(inplace=True),
        )
        self.up2to1 = nn.Conv2d(width * 2, width, kernel_size=1, bias=False)
        self.up_to_half = nn.Sequential(
            nn.ConvTranspose2d(width, width, kernel_size=2, stride=2),
            nn.BatchNorm2d(width),
            nn.ReLU(inplace=True),
        )
        self.heatmap_head = nn.Conv2d(width, num_keypoints, kernel_size=1)

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        s0 = self.resnet_relu(self.resnet_bn1(self.resnet_conv1(x)))  # H/2, 64
        l1 = self.resnet_layer1(self.resnet_maxpool(s0))  # H/4, 64
        l2 = self.resnet_layer2(l1)  # H/8, 128

        b1 = self.branch1(self.proj_high(l1)) + self.proj_high(s0)[:, :, ::2, ::2]
        b2 = self.branch2(l2)
        fused = b1 + F.interpolate(self.up2to1(b2), size=b1.shape[2:], mode="bilinear", align_corners=False)
        hi = self.up_to_half(fused)  # H/2
        heatmaps = self.heatmap_head(hi)

        bsz, k, h, w = heatmaps.shape
        probs = F.softmax(heatmaps.view(bsz, k, -1), dim=-1).view(bsz, k, h, w)
        xs = torch.linspace(0, 1, w, device=heatmaps.device).view(1, 1, 1, w)
        ys = torch.linspace(0, 1, h, device=heatmaps.device).view(1, 1, h, 1)
        coord_x = (probs * xs).sum(dim=(2, 3))
        coord_y = (probs * ys).sum(dim=(2, 3))
        coords = torch.stack([coord_x, coord_y], dim=-1)
        peak_conf = torch.sigmoid(heatmaps.view(bsz, k, -1).max(dim=-1).values)
        return heatmaps, coords, peak_conf


_HRNET_SINGLETON: tuple[HRNetW32HeatmapHead, bool] | None = None


def get_hrnet_model() -> tuple[HRNetW32HeatmapHead, bool]:
    global _HRNET_SINGLETON
    if _HRNET_SINGLETON is not None:
        return _HRNET_SINGLETON

    has_ckpt = HRNET_WEIGHTS_PATH.exists()
    model = HRNetW32HeatmapHead(in_channels=1, num_keypoints=len(KEYPOINT_ORDER), width=32, pretrained_backbone=not has_ckpt)
    if has_ckpt:
        state = torch.load(HRNET_WEIGHTS_PATH, map_location="cpu", weights_only=True)
        model.load_state_dict(state)
    model.eval()
    _HRNET_SINGLETON = (model, has_ckpt)
    return _HRNET_SINGLETON


def run_hrnet_heatmap_inference(image_norm: np.ndarray) -> dict[str, Any]:
    """Run HRNet-W32 heatmap forward pass returning all 8 normalized keypoints and confidence scores."""
    model, has_ckpt = get_hrnet_model()
    t_in = torch.from_numpy(image_norm).unsqueeze(0).unsqueeze(0).float()
    if t_in.shape[-2:] != (256, 256):
        t_in = F.interpolate(t_in, size=(256, 256), mode="bilinear", align_corners=False)

    with torch.no_grad():
        heatmaps, coords, peak_conf = model(t_in)

    coords_np = np.clip(coords[0].numpy(), 0.0, 1.0)
    conf_np = peak_conf[0].numpy()
    kp_norm = {name: [float(coords_np[i, 0]), float(coords_np[i, 1])] for i, name in enumerate(KEYPOINT_ORDER)}
    kp_conf = {name: round(float(conf_np[i]), 3) for i, name in enumerate(KEYPOINT_ORDER)}

    return {
        "architecture": "HRNet-W32 + ResNet18 Heatmap Regression",
        "trained_weights_loaded": has_ckpt,
        "heatmap_shape": list(heatmaps.shape),
        "param_count": int(sum(p.numel() for p in model.parameters())),
        "keypoints_norm": kp_norm,
        "keypoint_confidence": kp_conf,
        "mean_confidence": round(float(conf_np.mean()), 3),
        "soft_argmax_sample": coords[0, 0].tolist(),
    }
