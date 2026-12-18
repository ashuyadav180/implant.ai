# OrthoIntelligence AI — TRIPOD+AI Checklist (27 Items)

**Scope:** Research prototype (`v0.1.0-research`). All models are initialised/fitted on synthetic demonstration data and augmented single-subject CC0 radiographs; **synthetic and real clinical evaluation remain strictly separated (R10)**.

| # | TRIPOD+AI Item | Status | Evidence / Notes |
|---:|---|---|---|
| 1 | Title identifies study as prediction/AI model development or evaluation | **done** | Prototype clearly titled research prototype across docs and UI. |
| 2 | Abstract / Executive Summary covers objectives, data, methods, limitations | **done** | `docs/EXECUTIVE_SUMMARY.md`, `docs/INTENDED_USE.md`. |
| 3 | Background & clinical context explaining intended decision-support role | **done** | `docs/VIEWER_REQUIREMENTS.md` (R1–R11). |
| 4 | Objectives specified (research feasibility, clinician evaluation, no clinical claim) | **done** | `docs/INTENDED_USE.md`. |
| 5 | Study design & data sources described (synthetic vs real separation) | **done** | `docs/data_provenance/DATA_PROVENANCE_REPORT.md`, `MODEL_DATASHEETS.md`. |
| 6 | Eligibility / inclusion & exclusion criteria for clinical validation | **partly** | Criteria outlined in `VALIDATION_PLAN_ONE_PAGE.md`; pending clinical protocol. |
| 7 | Outcomes / target measurements clearly defined with conventions | **partly** | `clinicalConfig.js` / `clinical_config.json`; clinical conventions marked `to be confirmed`. |
| 8 | Predictors / inputs & calibration dependencies documented | **done** | `OI-IMG-001`, `OI-QC-001`, calibration source + magnification notice in UI. |
| 9 | Sample size calculation for real prospective validation | **not done** | Pending clinician & biostatistician statistical power plan. |
| 10 | Handling of missing data & missing landmarks specified | **done** | Missing-field warnings in `matcher.py`, `estimator.py`, `qc.py`. |
| 11 | Statistical / ML model architectures & deterministic rules described | **done** | `MODEL_DATASHEETS.md`, `MODEL_DEVELOPMENT_REPORT.md`. |
| 12 | Data preprocessing, image quality checks, & de-identification documented | **done** | `xray_prep.py`, `dicom_handler.py`, `qc.py`. |
| 13 | Patient-level data splitting & leakage controls defined | **done** | Enforced in `VALIDATION_PLAN_ONE_PAGE.md` (patient-level split rule); synthetic demo noted separately. |
| 14 | Calibration / uncertainty quantification methods explained | **done** | `estimator.py` self-explaining uncertainty + perturbation `± range` (`geometry.py`). |
| 15 | Model-updating / change control protocol defined | **done** | `docs/CHANGE_CONTROL_PROTOCOL.md`. |
| 16 | Participant flow / clinical dataset characteristics | **not applicable** | No real patient study conducted in this prototype. |
| 17 | Baseline demographics & imaging characteristics | **not applicable** | Seeded subjects are explicitly marked `is_synthetic: true`. |
| 18 | Model specification, hyperparameters & weight checksums published | **done** | `ai_services/weights/manifest.json`, `model_registry`. |
| 19 | Performance metrics (RMSE, Dice, Bland-Altman, ICC, exact/±1 size agreement) implemented | **done** | Evaluation harness implemented in `ai_services/evaluation/harness.py`. |
| 20 | Real clinical validation results with confidence intervals | **not done** | Intentionally unpopulated pending ethics-approved clinical data. |
| 21 | Inter-observer variability comparison | **partly** | Required input column enforced in `harness.py`; real measurements pending. |
| 22 | Subgroup & failure-case analysis | **not done** | Planned in `VALIDATION_PLAN_ONE_PAGE.md`; pending clinical cohort. |
| 23 | Human-AI interaction & appropriate-reliance workflow evaluated | **partly** | `Review first` mode, logged decisions, and human-AI metrics implemented; clinician study pending. |
| 24 | Study limitations (SSM pathology, magnification, synthetic training) discussed | **done** | Displayed in UI (`ViewerOverlays.jsx`), `ModelFactsDrawer.jsx`, and `RESEARCH_LIMITATIONS_REPORT.md`. |
| 25 | Interpretation guarded against clinical overclaiming | **done** | Research Prototype disclaimer across all screens, exports, and docs. |
| 26 | Code, reproducibility, & documentation availability | **done** | `ai_services/scripts/train_models.py`, Alembic migrations, CI workflow. |
| 27 | Ethics approval, funding & regulatory positioning | **partly** | Open questions documented in `docs/REGULATORY_POSITIONING.md`; IRB approval pending. |
