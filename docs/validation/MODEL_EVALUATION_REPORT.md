# Model Evaluation Report (`v0.1.0-research`)

> **Status: Clinical Evaluation Pending.** No human patient datasets have been evaluated in this repository. All accuracy metrics against clinical ground truth remain **unestablished** until ethics-approved validation studies are executed per [`docs/VALIDATION_PLAN_ONE_PAGE.md`](../VALIDATION_PLAN_ONE_PAGE.md).

## 1. Automated Code & Synthetic Sanity Verification (Not Clinical Accuracy)
Automated checks executed in CI (`pytest` and `Vitest`) verify software correctness on deterministic mathematical fixtures and synthetic demonstration inputs only:
- **Deterministic Vector Geometry (`OI-GEO-001`):** Verified exact hand-computed angles (`90.0°`, `60.0°`, `180.0°`) and Euclidean landmark distances (`FEMUR_WIDTH`, `FEMUR_DEPTH`, `TIBIA_WIDTH`, `JOINT_SPACE`, `LDFA`, `MPTA`) in `backend/app/tests/test_ai_modules.py`.
- **Deterministic Implant Mismatch Engine (`OI-IMPLANT-001`):** Verified exact hand-computed weighted squared mismatch (`D_i`) for femoral (`AP × ML`) and tibial (`ML`) components without tibial-row leakage into femoral sizing.
- **Imaging QC, DICOM Parsing, & Pipeline Execution (`OI-IMG-001`, `OI-QC-001`, `OI-RECON-001`):** Verified DICOM tag/spacing reading, PNG conversion, mesh generation, and surface metric formulas on synthetic images/perturbations.
- **Movement & Recovery Baselines (`OI-ANGLE-001`, `OI-REC-001`, `OI-EXPLAIN-001`):** Verified sinusoidal flexion peak counting and synthetic cohort trajectory output structure.

## 2. Prospective Validation Benchmarks (Pending)
All live clinical metrics (`Dice`, `Surface RMSE`, `HD95`, `Bland–Altman`, `ICC`, `Exact / within-one-size implant agreement`, `Brier score`) are intentionally left unpopulated until real authorised data and clinician-agreed thresholds are available.
