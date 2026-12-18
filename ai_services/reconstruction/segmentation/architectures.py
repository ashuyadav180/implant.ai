"""PyTorch 2D Bone Segmentation Models: ResNet34-UNet (OI-SEG-001) and U-Net++ Benchmark (OI-SEG-BENCH-001)."""
from pathlib import Path
import time
from typing import Any
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torchvision.models import ResNet34_Weights, resnet34

WEIGHTS_DIR = Path(__file__).resolve().parents[2] / "weights"
SEG_WEIGHTS_PATH = WEIGHTS_DIR / "oi_seg_resnet34_unet.pt"
SEG_BENCH_WEIGHTS_PATH = WEIGHTS_DIR / "oi_seg_unetpp.pt"


class _ConvBlock(nn.Module):
    def __init__(self, in_ch: int, out_ch: int):
        super().__init__()
        self.block = nn.Sequential(
            nn.Conv2d(in_ch, out_ch, kernel_size=3, padding=1, bias=False),
            nn.InstanceNorm2d(out_ch),
            nn.LeakyReLU(0.01, inplace=True),
            nn.Conv2d(out_ch, out_ch, kernel_size=3, padding=1, bias=False),
            nn.InstanceNorm2d(out_ch),
            nn.LeakyReLU(0.01, inplace=True),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.block(x)


class ResNet34UNet(nn.Module):
    """
    2D Knee Segmentation U-Net (OI-SEG-001) with ImageNet-pretrained ResNet-34 encoder
    and multi-scale skip-connected decoder predicting {0: background, 1: femur, 2: tibia}.
    """

    def __init__(self, num_classes: int = 3, pretrained_backbone: bool = False):
        super().__init__()
        weights = ResNet34_Weights.DEFAULT if pretrained_backbone else None
        backbone = resnet34(weights=weights)

        # Convert 3-channel RGB stem conv1 to 1-channel radiograph input by averaging weights
        orig_conv1 = backbone.conv1
        self.stem_conv = nn.Conv2d(1, 64, kernel_size=7, stride=2, padding=3, bias=False)
        if pretrained_backbone:
            with torch.no_grad():
                self.stem_conv.weight.copy_(orig_conv1.weight.mean(dim=1, keepdim=True))
        self.stem_bn = backbone.bn1
        self.stem_relu = backbone.relu
        self.maxpool = backbone.maxpool

        self.enc1 = backbone.layer1  # 64 ch, H/4
        self.enc2 = backbone.layer2  # 128 ch, H/8
        self.enc3 = backbone.layer3  # 256 ch, H/16
        self.enc4 = backbone.layer4  # 512 ch, H/32

        self.up4 = nn.ConvTranspose2d(512, 256, kernel_size=2, stride=2)
        self.dec4 = _ConvBlock(256 + 256, 256)
        self.up3 = nn.ConvTranspose2d(256, 128, kernel_size=2, stride=2)
        self.dec3 = _ConvBlock(128 + 128, 128)
        self.up2 = nn.ConvTranspose2d(128, 64, kernel_size=2, stride=2)
        self.dec2 = _ConvBlock(64 + 64, 64)
        self.up1 = nn.ConvTranspose2d(64, 64, kernel_size=2, stride=2)
        self.dec1 = _ConvBlock(64 + 64, 64)
        self.final_up = nn.ConvTranspose2d(64, 32, kernel_size=2, stride=2)
        self.dec0 = _ConvBlock(32, 32)
        self.head = nn.Conv2d(32, num_classes, kernel_size=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        s0 = self.stem_relu(self.stem_bn(self.stem_conv(x)))  # H/2, 64
        e1 = self.enc1(self.maxpool(s0))  # H/4, 64
        e2 = self.enc2(e1)  # H/8, 128
        e3 = self.enc3(e2)  # H/16, 256
        e4 = self.enc4(e3)  # H/32, 512

        d4 = self.dec4(torch.cat([F.interpolate(self.up4(e4), size=e3.shape[2:], mode="bilinear", align_corners=False), e3], dim=1))
        d3 = self.dec3(torch.cat([F.interpolate(self.up3(d4), size=e2.shape[2:], mode="bilinear", align_corners=False), e2], dim=1))
        d2 = self.dec2(torch.cat([F.interpolate(self.up2(d3), size=e1.shape[2:], mode="bilinear", align_corners=False), e1], dim=1))
        d1 = self.dec1(torch.cat([F.interpolate(self.up1(d2), size=s0.shape[2:], mode="bilinear", align_corners=False), s0], dim=1))
        d0 = self.dec0(F.interpolate(self.final_up(d1), size=x.shape[2:], mode="bilinear", align_corners=False))
        return self.head(d0)


class UNet2D(nn.Module):
    """Lightweight 2D U-Net baseline."""

    def __init__(self, in_channels: int = 1, num_classes: int = 3, base_ch: int = 16):
        super().__init__()
        self.enc1 = _ConvBlock(in_channels, base_ch)
        self.enc2 = _ConvBlock(base_ch, base_ch * 2)
        self.enc3 = _ConvBlock(base_ch * 2, base_ch * 4)
        self.bottleneck = _ConvBlock(base_ch * 4, base_ch * 8)

        self.up3 = nn.ConvTranspose2d(base_ch * 8, base_ch * 4, kernel_size=2, stride=2)
        self.dec3 = _ConvBlock(base_ch * 8, base_ch * 4)
        self.up2 = nn.ConvTranspose2d(base_ch * 4, base_ch * 2, kernel_size=2, stride=2)
        self.dec2 = _ConvBlock(base_ch * 4, base_ch * 2)
        self.up1 = nn.ConvTranspose2d(base_ch * 2, base_ch, kernel_size=2, stride=2)
        self.dec1 = _ConvBlock(base_ch * 2, base_ch)
        self.head = nn.Conv2d(base_ch, num_classes, kernel_size=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        e1 = self.enc1(x)
        e2 = self.enc2(F.max_pool2d(e1, 2))
        e3 = self.enc3(F.max_pool2d(e2, 2))
        b = self.bottleneck(F.max_pool2d(e3, 2))

        d3 = self.dec3(torch.cat([self.up3(b), e3], dim=1))
        d2 = self.dec2(torch.cat([self.up2(d3), e2], dim=1))
        d1 = self.dec1(torch.cat([self.up1(d2), e1], dim=1))
        return self.head(d1)


class UNetPlusPlus2D(nn.Module):
    """Nested U-Net++ segmentation benchmark architecture with dense skip pathways."""

    def __init__(self, in_channels: int = 1, num_classes: int = 3, base_ch: int = 16):
        super().__init__()
        c0, c1, c2 = base_ch, base_ch * 2, base_ch * 4
        self.x0_0 = _ConvBlock(in_channels, c0)
        self.x1_0 = _ConvBlock(c0, c1)
        self.x2_0 = _ConvBlock(c1, c2)

        self.x0_1 = _ConvBlock(c0 + c1, c0)
        self.x1_1 = _ConvBlock(c1 + c2, c1)
        self.x0_2 = _ConvBlock(c0 * 2 + c1, c0)
        self.head = nn.Conv2d(c0, num_classes, kernel_size=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x0_0 = self.x0_0(x)
        x1_0 = self.x1_0(F.max_pool2d(x0_0, 2))
        x2_0 = self.x2_0(F.max_pool2d(x1_0, 2))

        up_1_0 = F.interpolate(x1_0, size=x0_0.shape[2:], mode="bilinear", align_corners=False)
        x0_1 = self.x0_1(torch.cat([x0_0, up_1_0], dim=1))

        up_2_0 = F.interpolate(x2_0, size=x1_0.shape[2:], mode="bilinear", align_corners=False)
        x1_1 = self.x1_1(torch.cat([x1_0, up_2_0], dim=1))

        up_1_1 = F.interpolate(x1_1, size=x0_0.shape[2:], mode="bilinear", align_corners=False)
        x0_2 = self.x0_2(torch.cat([x0_0, x0_1, up_1_1], dim=1))
        return self.head(x0_2)


_SEG_CACHE: dict[str, tuple[nn.Module, bool]] = {}


def load_segmentation_model(kind: str = "resnet34_unet") -> tuple[nn.Module, bool]:
    """Load cached trained PyTorch segmentation model from weights directory."""
    if kind in _SEG_CACHE:
        return _SEG_CACHE[kind]

    if kind == "resnet34_unet":
        has_ckpt = SEG_WEIGHTS_PATH.exists()
        model = ResNet34UNet(num_classes=3, pretrained_backbone=not has_ckpt)
        if has_ckpt:
            state = torch.load(SEG_WEIGHTS_PATH, map_location="cpu", weights_only=True)
            model.load_state_dict(state)
        model.eval()
        _SEG_CACHE[kind] = (model, has_ckpt)
        return model, has_ckpt

    has_ckpt = SEG_BENCH_WEIGHTS_PATH.exists()
    model = UNetPlusPlus2D(in_channels=1, num_classes=3, base_ch=16)
    if has_ckpt:
        state = torch.load(SEG_BENCH_WEIGHTS_PATH, map_location="cpu", weights_only=True)
        model.load_state_dict(state)
    model.eval()
    _SEG_CACHE[kind] = (model, has_ckpt)
    return model, has_ckpt


def _foreground_dice(pred_fg: np.ndarray, ref_fg: np.ndarray) -> float:
    inter = float(np.logical_and(pred_fg, ref_fg).sum())
    denom = float(pred_fg.sum() + ref_fg.sum())
    return round((2.0 * inter / denom) if denom > 0 else 0.0, 4)


def benchmark_segmentation_architectures(image_norm: np.ndarray, ref_mask: np.ndarray) -> dict[str, Any]:
    """Run live forward benchmark comparing trained ResNet34-UNet vs U-Net++ parameter counts, latency, and mask agreement."""
    tensor_in = torch.from_numpy(image_norm).unsqueeze(0).unsqueeze(0).float()
    if tensor_in.shape[-2:] != (256, 256):
        tensor_in = F.interpolate(tensor_in, size=(256, 256), mode="bilinear", align_corners=False)

    ref_resized = F.interpolate(
        torch.from_numpy(ref_mask.astype(np.float32)).unsqueeze(0).unsqueeze(0),
        size=(256, 256),
        mode="nearest",
    ).squeeze().numpy() > 0.5

    resnet_unet, ckpt_main = load_segmentation_model("resnet34_unet")
    unetpp, ckpt_bench = load_segmentation_model("unetpp")

    results = {}
    for name, (model, has_ckpt) in (
        ("2D U-Net / nnU-Net", (resnet_unet, ckpt_main)),
        ("U-Net++", (unetpp, ckpt_bench)),
    ):
        t0 = time.perf_counter()
        with torch.no_grad():
            logits = model(tensor_in)
            pred_cls = torch.argmax(logits, dim=1).squeeze(0).numpy()
        ms = (time.perf_counter() - t0) * 1000.0
        params = sum(p.numel() for p in model.parameters())
        results[name] = {
            "parameters": int(params),
            "forward_latency_ms": round(ms, 2),
            "output_shape": list(logits.shape),
            "trained_weights_loaded": has_ckpt,
            "foreground_agreement_dice": _foreground_dice(pred_cls > 0, ref_resized),
        }

    return results
