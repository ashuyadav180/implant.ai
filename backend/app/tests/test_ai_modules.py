"""Unit tests for modular AI services (QC, Reconstruction, Anatomy, Implant, Movement, Recovery)."""
from pathlib import Path
import sys
import numpy as np

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.anatomy.measurements.geometry import compute_knee_measurements, vector_angle_deg
from ai_services.common.quality_control.qc import assess_xray_quality
from ai_services.common.synthetic_xray import generate_synthetic_knee_xray
from ai_services.reconstruction.pipeline import run_reconstruction_pipeline
from ai_services.reconstruction.evaluation.metrics import compute_surface_metrics
from ai_services.reconstruction.mesh_generation.generator import (
    generate_femur_mesh,
    generate_fibula_mesh,
    generate_patella_mesh,
    generate_tibia_mesh,
    verify_watertight_manifold,
    write_mesh_files,
)
from ai_services.reconstruction.statistical_shape_model.ssm import KneeSSMParameters
from ai_services.implant_matching.matching.matcher import rank_implant_candidates
from ai_services.movement.angle_calculation.angles import analyze_angle_timeseries, compute_knee_angle_from_points
from ai_services.recovery.models.predictor import predict_recovery_trajectory
from ai_services.reconstruction.segmentation.architectures import benchmark_segmentation_architectures
from ai_services.reconstruction.segmentation.segmenter import segment_knee_bones
from ai_services.common.preprocessing.xray_prep import preprocess_radiograph
from ai_services.reconstruction.landmarks.hrnet import run_hrnet_heatmap_inference
from ai_services.reconstruction.ct_pathway.ct_nnunet import run_ct_nnunet_validation
from ai_services.movement.pose_estimation.analyzer import analyze_uploaded_video_motion
from ai_services.common.preprocessing.dicom_handler import process_dicom_radiograph


def test_synthetic_xray_qc_and_reconstruction(tmp_path: Path):
    ap = generate_synthetic_knee_xray(tmp_path / "ap.png", "AP", seed=101)
    lat = generate_synthetic_knee_xray(tmp_path / "lat.png", "LATERAL", seed=102)

    qc = assess_xray_quality(ap, "AP")
    assert qc["passed"] is True
    assert qc["quality_score"] >= 0.75

    out = run_reconstruction_pipeline(ap, lat, tmp_path / "meshes", side="Left Knee")
    assert out["meshes"]["femur"]["vertex_count"] > 500
    assert out["meshes"]["tibia"]["vertex_count"] > 500
    assert len(out["landmarks_3d"]) == 10
    assert len(out["measurements"]) == 7


def test_surface_evaluation_metrics():
    v1, _, _ = generate_femur_mesh(KneeSSMParameters())
    v2, _, _ = generate_femur_mesh(KneeSSMParameters(femoral_ml_width_mm=75.8))
    metrics = compute_surface_metrics(v2, v1)
    assert metrics["surface_rmse_mm"] > 0
    assert metrics["hd95_mm"] >= metrics["assd_mm"]


def test_all_knee_meshes_watertight_and_anatomical(tmp_path: Path):
    params = KneeSSMParameters()
    f_v, f_n, f_f = generate_femur_mesh(params, "Left Knee")
    t_v, t_n, t_f = generate_tibia_mesh(params, "Left Knee")
    fib_v, fib_n, fib_f = generate_fibula_mesh(params, "Left Knee")
    pat_v, pat_n, pat_f = generate_patella_mesh(params, "Left Knee")

    for name, v, n, f in (
        ("femur", f_v, f_n, f_f),
        ("tibia", t_v, t_n, t_f),
        ("fibula", fib_v, fib_n, fib_f),
        ("patella", pat_v, pat_n, pat_f),
    ):
        topo = verify_watertight_manifold(v, f)
        assert topo["watertight"] is True, f"{name} mesh not watertight: {topo}"
        assert topo["boundary_edges"] == 0
        assert topo["non_manifold_edges"] == 0
        assert topo["signed_volume_mm3"] > 0
        assert len(n) == len(v)

    # Separate fibula positioned anatomically beside lateral proximal tibia (Left Knee lateral -> -X in Standard RAS)
    assert fib_v[:, 0].min() < t_v[:, 0].min() + 5.0
    assert topo["topology_status"] == "Valid closed manifold"
    assert "anatomical_accuracy_status" in topo
    # Patella sits anterior to femoral trochlea (+Y in Standard RAS)
    assert pat_v[:, 1].mean() > f_v[:, 1].mean() + 10.0

    files = write_mesh_files(f_v, f_n, f_f, tmp_path, "femur")
    assert Path(files["json_path"]).exists()
    assert Path(files["obj_path"]).exists()
    assert Path(files["stl_path"]).exists()


def test_implant_matching_ranking():
    anatomy = {"femur_depth": 68.2, "femur_width": 74.8, "tibia_width": 73.5}
    candidates = [
        {
            "id": 1,
            "manufacturer": "Zimmer Biomet",
            "product_family": "Persona CR",
            "component_type": "Femoral CR",
            "side": "Left/Right",
            "size_label": "Size 4",
            "femoral_ap_depth_mm": 68.0,
            "femoral_ml_width_mm": 75.0,
            "tibial_ml_width_mm": 73.0,
            "catalogue_version": "2025.2",
            "source_document": "Spec.pdf",
            "verification_status": "Verified",
        },
        {
            "id": 2,
            "manufacturer": "Zimmer Biomet",
            "product_family": "Persona CR",
            "component_type": "Femoral CR",
            "side": "Left/Right",
            "size_label": "Size 6",
            "femoral_ap_depth_mm": 73.0,
            "femoral_ml_width_mm": 80.0,
            "tibial_ml_width_mm": 79.0,
            "catalogue_version": "2025.2",
            "source_document": "Spec.pdf",
            "verification_status": "Verified",
        },
    ]
    ranked = rank_implant_candidates(anatomy, candidates)
    assert ranked[0]["size_label"] == "Size 4"
    assert ranked[0]["fit_label"] == "Closest match"
    assert ranked[0]["max_abs_diff_mm"] <= 1.0
    assert ranked[1]["fit_label"] == "Slightly Large"
    assert "Tibia" not in ranked[0]["dimension_diffs"]  # Femoral components show only femoral dims


def test_movement_angle_and_reps():
    # Right-angle flexion = 90 degrees
    flex = compute_knee_angle_from_points([0, 1], [0, 0], [1, 0])
    assert abs(flex - 90.0) < 0.2

    # 3 synthetic flexion cycles
    t = np.linspace(0, 12, 90)
    angles = (55 + 55 * np.sin(2 * np.pi * t / 4.0 - np.pi / 2)).tolist()
    res = analyze_angle_timeseries(angles, t.tolist(), [0.95] * len(angles))
    assert res["completed_reps"] >= 2
    assert res["max_knee_bend_deg"] >= 100.0


def test_recovery_prediction():
    obs = [
        {"follow_up_week": 1, "max_bend_deg": 74.0},
        {"follow_up_week": 4, "max_bend_deg": 101.0},
        {"follow_up_week": 6, "max_bend_deg": 112.0},
        {"follow_up_week": 8, "max_bend_deg": 118.0},
    ]
    pred = predict_recovery_trajectory(obs, target_week=12)
    assert 110.0 <= pred["predicted_rom_deg"] <= 140.0
    assert pred["confidence_low_deg"] < pred["predicted_rom_deg"] < pred["confidence_high_deg"]
    assert 0.0 <= pred["milestone_120_prob"] <= 1.0
    assert pred["shap_explanation"] is not None
    assert len(pred["shap_explanation"]["attributions"]) == 5


def test_pytorch_models_and_dicom(tmp_path: Path):
    import pydicom
    from pydicom.dataset import FileDataset, FileMetaDataset
    from pydicom.uid import ExplicitVRLittleEndian

    # Synthetic DICOM file test (pydicom + SimpleITK)
    dcm_path = tmp_path / "test_knee.dcm"
    file_meta = FileMetaDataset()
    file_meta.TransferSyntaxUID = ExplicitVRLittleEndian
    file_meta.MediaStorageSOPClassUID = pydicom.uid.DigitalXRayImageStorageForPresentation
    file_meta.MediaStorageSOPInstanceUID = pydicom.uid.generate_uid()
    ds = FileDataset(str(dcm_path), {}, file_meta=file_meta, preamble=b"\0" * 128)
    ds.PatientName = "SYNTHETIC"
    ds.Modality = "DX"
    ds.Rows, ds.Columns = 128, 128
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = "MONOCHROME2"
    ds.BitsAllocated = 16
    ds.BitsStored = 16
    ds.HighBit = 15
    ds.PixelRepresentation = 0
    ds.PixelSpacing = [0.21, 0.21]
    ds.PixelData = (np.ones((128, 128), dtype=np.uint16) * 500).tobytes()
    ds.save_as(str(dcm_path))

    dcm_out = process_dicom_radiograph(dcm_path, tmp_path / "dcm_preview.png")
    assert dcm_out["calibration_mm_per_px"] == 0.21
    assert Path(dcm_out["png_path"]).exists()

    # Trained PyTorch ResNet34-UNet, UNet++, HRNet-W32, 3D nnU-Net, and MediaPipe PoseLandmarker verification
    prep = preprocess_radiograph(Path(__file__).resolve().parents[3] / "data" / "synthetic" / "master_ap.jpg")
    seg_out = segment_knee_bones(prep, view_type="AP")
    assert seg_out["trained_weights_loaded"] is True
    assert seg_out["femur_mask"].sum() > 100 and seg_out["tibia_mask"].sum() > 100

    bench = benchmark_segmentation_architectures(prep["image_norm"], seg_out["femur_mask"] > 0)
    assert bench["2D U-Net / nnU-Net"]["trained_weights_loaded"] is True
    assert bench["U-Net++"]["trained_weights_loaded"] is True

    hrnet = run_hrnet_heatmap_inference(prep["image_norm"])
    assert hrnet["trained_weights_loaded"] is True
    assert hrnet["heatmap_shape"][1] == 8

    ct = run_ct_nnunet_validation({"femoral_ml_width_mm": 74.8})
    assert ct["trained_weights_loaded"] is True
    assert ct["ct_volumetric_dice"]["femur"] > 0.7
    assert ct["surface_registration_metrics"]["surface_rmse_mm"] > 0

    # Real MediaPipe PoseLandmarker runs on MP4/AVI video stream
    import cv2
    vid_path = tmp_path / "test_pose.avi"
    writer = cv2.VideoWriter(str(vid_path), cv2.VideoWriter_fourcc(*"MJPG"), 10.0, (160, 120))
    for _ in range(5):
        writer.write(np.zeros((120, 160, 3), dtype=np.uint8))
    writer.release()
    vid_res = analyze_uploaded_video_motion(vid_path, max_frames=5)
    assert vid_res["inference_engine"].startswith("MediaPipe PoseLandmarker")
    assert vid_res["frame_count"] == 5


def test_geometry_hand_computed_angles_and_distances():
    # Hand-computed orthogonal vectors -> 90.0 deg; 60 deg triangle -> 60.0 deg
    assert abs(vector_angle_deg(np.array([3.0, 0.0, 0.0]), np.array([0.0, 4.0, 0.0])) - 90.0) < 1e-6
    assert abs(vector_angle_deg(np.array([1.0, 0.0, 0.0]), np.array([0.5, np.sqrt(3) / 2.0, 0.0])) - 60.0) < 1e-4

    # Hand-computed collinear alignment in Standard RAS (+X Right, +Y Anterior, +Z Superior)
    landmarks = [
        {"code": "FSP", "x": 0.0, "y": 0.0, "z": 100.0},
        {"code": "FDC", "x": 0.0, "y": 0.0, "z": 0.0},
        {"code": "TPC", "x": 0.0, "y": 0.0, "z": -5.0},
        {"code": "TSD", "x": 0.0, "y": 0.0, "z": -105.0},
        {"code": "MFC", "x": 37.5, "y": 0.0, "z": 0.0},
        {"code": "LFC", "x": -37.5, "y": 0.0, "z": 0.0},
        {"code": "AFC", "x": 0.0, "y": 34.0, "z": 0.0},
        {"code": "PMC", "x": 0.0, "y": -34.0, "z": 0.0},
        {"code": "MTP", "x": 36.0, "y": 0.0, "z": -5.0},
        {"code": "LTP", "x": -36.0, "y": 0.0, "z": -5.0},
    ]
    meas = {m["code"]: m["value"] for m in compute_knee_measurements(landmarks)}
    assert meas["KNEE_ALIGNMENT"] == 180.0
    assert meas["FEMUR_WIDTH"] == 75.0
    assert meas["FEMUR_DEPTH"] == 68.0
    assert meas["TIBIA_WIDTH"] == 72.0
    assert meas["JOINT_SPACE"] == 5.0
    assert meas["LDFA"] == 90.0
    assert meas["MPTA"] == 90.0


def test_matcher_hand_computed_weighted_mismatch():
    # D_i = 0.5 * ((68 - 70) / 2.0)^2 + 0.5 * ((75 - 77) / 2.2)^2 = 0.5 * 1.0 + 0.5 * (4 / 4.84) = 0.9132
    anatomy = {"femur_depth": 68.0, "femur_width": 75.0, "tibia_width": 74.0}
    candidates = [
        {
            "id": 10,
            "manufacturer": "Test",
            "product_family": "Fam",
            "component_type": "Femoral CR",
            "side": "Left",
            "size_label": "Exact",
            "femoral_ap_depth_mm": 68.0,
            "femoral_ml_width_mm": 75.0,
            "tibial_ml_width_mm": 74.0,
            "catalogue_version": "1.0",
            "source_document": "Spec.pdf",
            "verification_status": "Verified",
        },
        {
            "id": 11,
            "manufacturer": "Test",
            "product_family": "Fam",
            "component_type": "Femoral CR",
            "side": "Left",
            "size_label": "Larger",
            "femoral_ap_depth_mm": 70.0,
            "femoral_ml_width_mm": 77.0,
            "tibial_ml_width_mm": 76.0,
            "catalogue_version": "1.0",
            "source_document": "",
            "verification_status": "Illustrative",
        },
    ]
    ranked = rank_implant_candidates(anatomy, candidates)
    assert ranked[0]["mismatch_score"] == 0.0
    assert ranked[1]["mismatch_score"] == 0.9132
    assert ranked[1]["dimension_diffs"]["Depth"]["diff"] == -2.0
    assert ranked[1]["dimension_diffs"]["Width"]["diff"] == -2.0

    # Tibial Baseplate uses weight 1.0 and scale 2.5: ((74 - 71.5) / 2.5)^2 = 1.0
    tib_ranked = rank_implant_candidates(
        anatomy,
        [{**candidates[0], "component_type": "Tibial Baseplate", "tibial_ml_width_mm": 71.5}],
    )
    assert tib_ranked[0]["mismatch_score"] == 1.0
    assert "Tibia" in tib_ranked[0]["dimension_diffs"]
    assert "Depth" not in tib_ranked[0]["dimension_diffs"]
