# Research Limitations Report

1. **2D-to-3D Projection Ambiguity:** Two planar radiographs (AP and Lateral) do not uniquely constrain out-of-plane bone torsion or condylar asymmetry; the 3D mesh is a statistical shape estimate.
2. **Calibration Sensitivity:** Linear measurements (`mm`) scale directly with `calibration_mm_per_px`. Uncalibrated X-rays require explicit reference magnification markers.
3. **2D Camera Kinematics:** Monocular side-view pose angles measure projection in the camera plane; out-of-plane camera rotation (>20°) introduces cosine foreshortening error.
4. **Synthetic Demonstration Recovery Cohort:** Longitudinal recovery trajectories are synthetic and demonstrate software analytics workflow only.
5. **Mandatory Human Review:** Qualified orthopaedic professionals must review every reconstruction, landmark, implant match, and recovery projection.
