"""OI-SSM-001: Parametric Statistical Shape Model (SSM) of the human knee."""
from dataclasses import dataclass, asdict
from typing import Any
import numpy as np


MODEL_ID = "OI-SSM-001"
MODEL_VERSION = "1.0.0"

# Population mean & SD priors (mm) from adult knee morphometry literature baselines
MEAN_PARAMS = {
    "femoral_ml_width_mm": 74.8,
    "femoral_ap_depth_mm": 68.2,
    "tibial_ml_width_mm": 73.5,
    "tibial_ap_depth_mm": 51.0,
    "knee_alignment_deg": 176.4,
    "joint_space_mm": 4.4,
}


@dataclass
class KneeSSMParameters:
    femoral_ml_width_mm: float = 74.8
    femoral_ap_depth_mm: float = 68.2
    tibial_ml_width_mm: float = 73.5
    tibial_ap_depth_mm: float = 51.0
    knee_alignment_deg: float = 176.4
    joint_space_mm: float = 4.4
    shape_modes: list[float] | None = None

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["model_id"] = MODEL_ID
        d["model_version"] = MODEL_VERSION
        return d
