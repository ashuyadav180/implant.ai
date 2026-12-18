# Physical & Doctor Demonstration Manual

> **Research Prototype Notice:** This software is a research and educational prototype. Outputs are illustrative decision-support estimates based on synthetic demonstration data and are not for diagnosis or surgical planning.

## Equipment Checklist
1. Workstation (laptop/desktop + monitor) running FastAPI backend (`:8000`) and Vite frontend (`:5173`).
2. HD Webcam on tripod positioned laterally (side view at knee height, even lighting) for knee flexion capture.
3. Physical anatomical knee model + optional 3D-printed knee model exported from `.obj` / `.stl` mesh.
4. Sample synthetic de-identified radiographs (`data/synthetic/subject_0142_ap.png` and `subject_0142_lat.png`).

## 5-Minute Walkthrough
1. **Sign In:** Log in with the demo clinician account (`dr.vance@orthointel.org`, password configured via `DEMO_DOCTOR_PASSWORD` in local `.env`) on the Research Prototype login screen.
2. **Overview:** Show KPI cards (marked *Synthetic demo data*), workspace shortcuts, case lifecycle badges, and Recent Cases (`Subject #0142 · Left Knee`).
3. **X-Ray & 3D Knee:** Inspect AP & Lateral views, `Quality Passed` badge, calibration source & magnification note, 2D landmark/segmentation overlays, conservative uncertainty tier (`Low`/`Moderate`/`High`) + reason, rotate the Three.js 3D knee, test Undo/Redo in the landmark editor, and click `Mark Reviewed & Check Implants`.
4. **Implant Sizing:** Filter by manufacturer and component (femoral AP × ML vs tibial dimensions), inspect signed millimetre differences and threshold tooltips, note catalogue source/verification status (`illustrative` unless backed by an authorised manufacturer document), enter reviewer notes, and click `Mark as reviewed` (or `Flag Issue` with a reason).
5. **Movement Check:** Review setup guidance and check the camera consent box before starting the camera (note: `"Demo preview (camera off)"` is shown beforehand; angles are estimates and do not replace goniometer measurement). Save a session.
6. **Recovery Trends:** Show longitudinal knee flexion (ROM) over weeks vs *Synthetic cohort range* and *Research forecast*, inspect the `"Fit on synthetic cohort"` tooltip, and click `Export Summary` in the top bar to open or print the PDF-ready research report.
7. **Models & Validation:** Open `Models & Validation` in the sidebar to inspect individual 7-section model datasheets, checksummed model versions, synthetic benchmark runs, dataset provenance, and (when signed in as admin) audit logs.
