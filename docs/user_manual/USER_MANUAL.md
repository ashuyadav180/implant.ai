# User Manual — OrthoIntelligence AI

> **Research Prototype Notice:** OrthoIntelligence AI is a clinical-research prototype for clinician and researcher evaluation only. Outputs require qualified review.

1. **Sign In:** Open `http://localhost:5173/` and sign in with your researcher/doctor/admin credentials configured in `.env`.
2. **Overview:** Inspect KPI totals (tagged *Synthetic demo data*), check case lifecycle badges, click any workspace card, or click a subject row in `Recent Cases` (or switch subjects in the top-right dropdown).
3. **X-Ray & 3D Knee:** Inspect AP/Lateral radiographs (`Contrast+` / `Invert` / `2D Landmarks` / `Seg Boxes`), note calibration source & magnification advisory, rotate/zoom the 3D knee, toggle `Show Femur` / `Show Tibia` / `Patella` / `Axes` / `Planning Cut Planes`, switch `AP` / `Lat` / `3/4` presets, inspect conservative uncertainty (`Low`/`Moderate`/`High`) and `reprojection_error_mm`, edit landmarks with Undo/Redo, and click `Mark Reviewed & Check Implants` or `Flag`.
4. **Implant Sizing:** Filter by manufacturer or component type, inspect side-by-side signed millimetre differences (`AP × ML (mm)` for femoral components; `ML (mm)` for tibial), check catalogue verification status (`Illustrative` vs `manufacturer document`), enter optional notes (reason required when flagging), and click `Mark as reviewed` or `Flag Issue`.
5. **Movement Check:** Review setup guidance and confirm camera consent before clicking `Start Camera` (or `Upload Video`), monitor live knee flexion angle & waveform (noting camera angles are estimates and do not replace goniometry), and click `Save Session`.
6. **Recovery Trends:** Inspect knee flexion (ROM) over weeks vs *Synthetic cohort range* and *Research forecast*, inspect the `"Fit on synthetic cohort"` tooltip and `"Limited evidence"` note if fewer than 6 check-ins exist, log follow-up check-ins, or recompute forecast.
7. **Models & Validation / Export Summary:** Click `Export Summary` in the top bar for a printable PDF-ready research report, or open `Models & Validation` to review A–G datasheets, run synthetic validation benchmarks, and (for admins) inspect users & audit logs.
