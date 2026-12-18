# Model Development Report

1. **Reconstruction Pipeline (`OI-RECON-001`):** Built as a modular 7-stage pipeline (`OI-QC-001` -> `OI-IMG-001` CLAHE -> `OI-SEG-001` morphological cortical segmentation -> `OI-LMK-001` profile keypoint extraction -> `OI-REG-001` SciPy L-BFGS-B optimization against population SSM priors -> `OI-SSM-001` -> `OI-MESH-001` anatomical femur/tibia/fibula/patella surface generator).
2. **Anatomical Geometry (`OI-GEO-001`):** Pure deterministic 3D vector algebra (`arccos((A·B)/(||A|| ||B||))`) for reproducible angles (`Knee Alignment`, `LDFA`, `MPTA`).
3. **Implant Sizing (`OI-IMPLANT-001`):** Weighted normalized squared dimensional difference engine avoiding opaque neural sizing in v1.
4. **Movement Analysis (`OI-POSE-001`, `OI-ANGLE-001`):** Browser MediaPipe Pose Landmarker (with offline calibrated simulation fallback) + Savitzky-Golay smoothing + SciPy `find_peaks` repetition counter.
5. **Recovery Analytics (`OI-REC-001`):** `scikit-learn` Ridge regression on `log(week + 1)` anchored with synthetic cohort priors and residual-based prediction intervals.
