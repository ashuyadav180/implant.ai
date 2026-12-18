# Verification & Validation Plan

| Module | Primary Metrics | Reference Standard | Acceptance Target (Prototype) |
|--------|-----------------|--------------------|-------------------------------|
| Segmentation (`OI-SEG-001`) | Dice, IoU | Synthetic phantom masks & perturbation stability | Dice >= 0.85 |
| 3D Reconstruction (`OI-RECON-001`) | Surface RMSE, ASSD, HD95 | Reference 3D template meshes | Surface RMSE < 3.0 mm |
| Anatomy (`OI-GEO-001`) | Angle error (°), Distance error (mm) | Exact 3D vector benchmark | Angle error < 0.2° |
| Implant Matching (`OI-IMPLANT-001`) | Exact & Within-1-size agreement | Verified catalogue benchmark | Exact = 100% on noiseless reference |
| Movement (`OI-ANGLE-001`) | MAE, RMSE, Bland-Altman LoA | Synthetic goniometer waveform | MAE < 4.0° |
| Recovery (`OI-REC-001`) | Holdout error (°), R², 95% PI coverage | Synthetic longitudinal holdout | Abs error <= 8.0° |
