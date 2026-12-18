# OrthoIntelligence AI — One-Page Validation Plan

**Status:** Draft protocol for clinician & ethics review — **no clinical validation results have been collected or filled in.**

## 1. Study Governance & Datasets
- **Ethics Approval:** `[REQUIRED PRIOR TO DATA COLLECTION — Institutional Ethics Committee / IRB Protocol ID: PENDING]`
- **Data Scope:** De-identified paired AP/lateral knee radiographs (with physical calibration marker or verified `ImagerPixelSpacing`), paired CT-derived 3D bone segmentations (where available), expert landmark annotations, manufacturer-verified implant sizing records, side-view goniometer/motion-capture movement pairs, and authorised longitudinal follow-up records.
- **Splitting Rule:** Strict **patient-level partitioning** (no subject or repeated study appears across training, validation, and held-out test partitions).

## 2. Evaluation Metrics & Reference Standards
| Module | Comparison Reference Standard | Primary Metrics | Acceptance Threshold (Clinician Sign-Off) |
|---|---|---|---|
| **Bone Segmentation (`OI-SEG-001`)** | Multi-annotator consensus masks | Dice Similarity Coefficient, IoU | `[TO BE AGREED WITH CLINICIANS]` |
| **3D Reconstruction (`OI-RECON-001`)** | CT-derived 3D femur/tibia meshes | Surface RMSE (mm), ASSD (mm), HD95 (mm) | `[TO BE AGREED WITH CLINICIANS]` |
| **Landmark Detection (`OI-LMK-001`)** | Expert orthopaedic annotations | Mean & 95th-percentile localisation error (mm) | `[TO BE AGREED WITH CLINICIANS]` |
| **Anatomical Measurements (`OI-GEO-001`)** | Expert-annotated axes & angles | Bland–Altman bias & 95% LoA, ICC | `[TO BE AGREED WITH CLINICIANS]` |
| **Implant Dimensional Match (`OI-IMPLANT-001`)** | Verified surgeon template / actual size | Exact agreement (%), within-one-size agreement (%) | `[TO BE AGREED WITH CLINICIANS]` |
| **Movement Analysis (`OI-POSE-001`)** | Calibrated goniometer / optical mocap | MAE (°), RMSE (°), Bland–Altman, ICC | `[TO BE AGREED WITH CLINICIANS]` |
| **Recovery Analytics (`OI-REC-001`)** | Independent longitudinal holdout | MAE (°), calibration error / Brier score, AUROC (if binary milestone) | `[TO BE AGREED WITH CLINICIANS]` |

## 3. Inter-Observer Variability Benchmark
- All automated landmark, angle, and sizing errors will be interpreted **relative to human inter-observer and intra-observer variability** measured across at least two independent orthopaedic evaluators on the held-out test set.
- Failure-case and subgroup analyses (implant family, knee side, radiographic quality/magnification, BMI/occlusion strata for movement) will be reported alongside 95% confidence intervals before any clinical pilot use.
