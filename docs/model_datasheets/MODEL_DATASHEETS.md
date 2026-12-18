# OrthoIntelligence AI — Individual Model Datasheets

> **Honesty Notice:** Every model and algorithmic engine in `v0.1.0-research` is configured or fitted strictly on **synthetic demonstration data**. No clinical validation accuracy is claimed here. Every registered model maintains Sections A–G in PostgreSQL/SQLite (`model_registry`) with a SHA-256 code/weight checksum.

---

## 1. Imaging, QC, Segmentation & 3D Reconstruction (`OI-IMG-001`, `OI-QC-001`, `OI-SEG-001`, `OI-SEG-BENCH-001`, `OI-LMK-001`, `OI-SSM-001`, `OI-REG-001`, `OI-MESH-001`, `OI-RECON-001`, `OI-CT-001`)
- **A. Identification & Status:** Version `2.0.0` (research prototype). **Status:** Research prototype — *not clinically validated*. **Intended use:** Educational/research 2D radiograph preprocessing, automated quality warnings, and illustrative 3D knee geometry estimation. **Prohibited uses:** Clinical diagnosis or surgical planning without cleared clinical workflows.
- **B. Architecture:** OpenCV + SimpleITK + pydicom DICOM handler (`OI-IMG-001`), contrast/aspect/burned-in-text QC (`OI-QC-001`), **PyTorch ResNet34-UNet (`OI-SEG-001`, `oi_seg_resnet34_unet.pt`)** using an **ImageNet-1K pretrained `ResNet-34` encoder**, **UNet++ (`OI-SEG-BENCH-001`, `oi_seg_unetpp.pt`)** benchmark, **HRNet-W32 + ImageNet ResNet-18 heatmap regression (`OI-LMK-001`, `oi_lmk_hrnet_w32.pt`)**, PCA Statistical Shape Model (`OI-SSM-001`) + SciPy 2D/3D registration (`OI-REG-001`) + mesh export (`OI-MESH-001`), and **3D nnU-Net (`OI-CT-001`, `oi_ct_nnunet3d.pt`)**.
- **C. Data Used:** ImageNet-1K pretrained encoder weights (`ResNet-34` / `ResNet-18`) fine-tuned on augmented CC0 public-domain single-subject radiographs (`data/synthetic/master_ap.jpg`, `master_lat.jpg`) combined with parameterized synthetic knee phantoms (`ai_services/scripts/train_models.py`). **No multi-patient ethics-approved clinical radiograph/CT dataset was used.**
- **D–E. Evaluation:** Synthetic code-sanity checks only (`pytest`); **clinical accuracy on real radiographs/CT is unestablished and pending ethics-approved validation**.
- **F. Limitations & Safety:** Two planar views cannot uniquely resolve out-of-plane 3D anatomy; mm scale depends on magnification unless a calibration marker is present. Reports `reprojection_error_mm` and conservative uncertainty tier (`Low`/`Moderate`/`High`); high-error fits are labelled *"Illustrative estimate"*. Human review required.

---

## 2. Deterministic Geometric Measurement Engine (`OI-GEO-001`)
- **A. Identification & Status:** `OI-GEO-001@1.0.0`. **Status:** Research prototype — deterministic calculation engine. **Intended use:** Exact vector-geometry calculation (`θ = arccos((A·B)/(||A|| ||B||))` and Euclidean distances) from 3D landmarks. **Prohibited uses:** Unreviewed clinical measurement.
- **B. Architecture:** Deterministic NumPy linear algebra (`ai_services/anatomy/measurements/geometry.py`).
- **C. Data Used:** Hand-computed synthetic vector geometry test fixtures (`backend/app/tests/test_ai_modules.py`); runtime inputs come from `OI-LMK-001` or clinician-edited landmarks.
- **D–E. Evaluation:** Verified mathematically against hand-computed right-angle, collinear, and orthogonal landmark geometries in unit tests; upstream accuracy depends entirely on landmark & calibration accuracy.
- **F. Limitations & Safety:** Reference ranges are marked `"to be confirmed by clinician"` until ratified. Post-review edits require a logged amendment reason.

---

## 3. Dimensional Implant Matching Engine (`OI-IMPLANT-001`)
- **A. Identification & Status:** `OI-IMPLANT-001@1.1.0`. **Status:** Deterministic rule-based engine — *catalogue verification pending manufacturer source documents*. **Intended use:** Transparent dimensional comparison between anatomical dimensions and catalogue entries. **Prohibited uses:** Recommending or approving a clinical implant size.
- **B. Architecture:** Weighted squared normalized mismatch `D_i = Σ w_j ((x_j - c_ij) / s_j)^2` (`ai_services/implant_matching/matching/matcher.py`). Femoral components evaluate `Femur Depth` (AP) and `Femur Width` (ML) only; tibial components evaluate `Tibia Width` (ML) only.
- **C. Data Used:** **Illustrative** demonstration catalogue parameters (`source_document` empty unless a verified manufacturer PDF is supplied).
- **D–E. Evaluation:** Hand-computed mismatch math verified in unit tests; clinical agreement rates on real cases have **not** been measured.
- **F. Limitations & Safety:** Outputs plain labels (`Closest match`, `Within 1 mm`, `Between sizes`, `Slightly Small`, `Slightly Large`) and signed mm differences. Non-verified catalogues are labelled `Illustrative`.

---

## 4. Camera-Based Movement Analysis (`OI-POSE-001`, `OI-ANGLE-001`)
- **A. Identification & Status:** `OI-POSE-001@2.0.0-mediapipe` + `OI-ANGLE-001@1.0.0`. **Status:** Research prototype — *not clinically validated against motion capture or clinical goniometry*. **Intended use:** Supervised side-view knee flexion estimation in a controlled demonstration setting. **Prohibited uses:** Replacing goniometer measurement or clinical functional assessment.
- **B. Architecture:** **Google MediaPipe PoseLandmarker (`pose_landmarker_lite.task`, BlazePose Lite)** running both in browser WASM (`MovementCheck.jsx`, served locally from `/mediapipe-wasm` and `/models/pose_landmarker_lite.task`) and server-side Python (`ai_services/movement/pose_estimation/analyzer.py`) + Savitzky–Golay smoothing + peak-detection repetition counter.
- **C. Data Used:** Pretrained Google MediaPipe PoseLandmarker weights; **synthetic** flexion angle sequences (`test_ai_modules.py`) for unit checks.
- **D–E. Evaluation:** Synthetic sinusoidal angle-counting check only; human accuracy vs. reference goniometry/mocap is pending prospective study.
- **F. Limitations & Safety:** 2D image-plane projection degrades rapidly with oblique camera angles, occlusion, clothing, or dim lighting.

---

## 5. Longitudinal Recovery Analytics & SHAP Explainability (`OI-REC-001`, `OI-EXPLAIN-001`)
- **A. Identification & Status:** `OI-REC-001@1.1.0-xgb-logreg-linreg` + `OI-EXPLAIN-001@1.0.0-shap`. **Status:** Research prototype — **fitted solely on synthetic demonstration data**. **Intended use:** Demonstrating longitudinal ROM trend visualisation and interpretable baseline tabular modelling. **Prohibited uses:** Predicting real patient recovery or outcomes.
- **B. Architecture:** Ridge Linear Regression + XGBoost Regressor + Logistic Regression milestone baseline + SHAP `TreeExplainer`.
- **C. Data Used:** **Synthetic** longitudinal cohort curve (`SYNTH-RECOVERY-COHORT-v1`). No real patient outcome records were used.
- **D–E. Evaluation:** Code sanity tests on synthetic data only; clinical AUROC, calibration (Brier score), and MAE on patient data have **not** been evaluated.
- **F. Limitations & Safety:** Displays `"Synthetic demo data"`, `"Fit on synthetic cohort"`, and `"Limited evidence"` warnings when fewer than 6 check-ins exist.
