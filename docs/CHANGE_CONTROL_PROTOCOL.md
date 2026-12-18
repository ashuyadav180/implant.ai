# OrthoIntelligence AI — Predetermined Change Control Protocol (R9)

**Version:** `0.1.0-research` · **Status:** Research Prototype Governance Protocol

## 1. Purpose
Define a structured change-control protocol for future updates to AI models, deterministic geometric/matching engines, and clinical configuration thresholds without silent model replacement.

## 2. Planned Model Modifications
| Modification ID | Target Component | Planned Change Scope | Pre-Release Validation Gate |
|---|---|---|---|
| **PCCP-01** | `OI-SEG-001` (Bone Segmentation) | Fine-tune `ResNet34-UNet` on ethics-approved multi-center AP/Lateral radiographs | Held-out patient-level Dice, IoU, boundary HD95 vs. consensus masks + subgroup check (`ai_services/evaluation/harness.py`) |
| **PCCP-02** | `OI-LMK-001` (Landmark Detection) | Retrain `HRNet-W32` on expert-annotated radiographs | Mean & 95th-percentile localization error (mm) benchmarked against clinician inter-observer variability |
| **PCCP-03** | `OI-RECON-001` / `OI-SSM-001` | Expand Statistical Shape Model modes using CT-derived femur/tibia reference cohort | Surface RMSE, ASSD, HD95 vs. paired CT meshes (`OI-CT-001`) |
| **PCCP-04** | `OI-REC-001` (Recovery Trends) | Calibrate tabular baseline on ethics-approved longitudinal follow-up outcomes | Calibration curve, Brier score, AUROC/MAE on temporally/patient-separated test cohort |
| **PCCP-05** | `clinical_config.json` | Populate clinician-ratified reference ranges, angle conventions, uncertainty thresholds, and perturbation radius | Written clinician sign-off + version bump + unit test verification |

## 3. Versioning, Traceability & Re-Generation
- Every model entry in PostgreSQL/SQLite (`model_registry`) stores `model_id`, semantic `version`, `training_code_version`, `dataset_version`, and SHA-256 weight `checksum` (`ai_services/weights/manifest.json`).
- Every reconstruction stores `model_id`, `model_version`, and monotonic `result_version`.
- When a result is recomputed or calibration/landmarks change, `result_version` increments and prior `new` suggestions in `suggestions` are automatically marked `superseded`. Never silently overwrite historical `suggestion_decisions` or `doctor_reviews`.
- Every JSON export, printable PDF report, and PNG screenshot embeds `model_version`, `result_version`, `uncertainty_tier`, `calibration_source`, and weight checksums.

## 4. Clinician Notification & Rollback
- UI banners and Model Facts drawers (`ModelFactsDrawer.jsx`) display updated model version strings, validation status (`"Not validated on real clinical data"` until ratified), and updated release notes in `CHANGELOG.md`.
- Prior model checkpoints and checksums remain retained in `model_registry` so results can always be traced back to the exact checkpoint that produced them.
