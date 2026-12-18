# OrthoIntelligence AI — Executive Summary (`v0.1.0-research`)

## 1. Platform Purpose & Architecture
OrthoIntelligence AI is a modular monolith **research and educational prototype** built to support clinician evaluation of end-to-end orthopaedic knee workflows:

1. **X-Ray Ingestion, QC & 2D-to-3D Estimation (`OI-IMG-001`, `OI-QC-001`, `OI-RECON-001`):** Accepts paired AP and lateral radiographs (PNG/JPEG/TIFF/DICOM), verifies format/MIME integrity and residual DICOM PHI tags, warns when burned-in margin text may be present, applies statistical-shape-model (SSM) estimation to render an interactive 3D femur/tibia/patella viewer, displays conservative uncertainty tiers (`Low` / `Moderate` / `High`) with reprojection error in mm, and falls back to *"Illustrative estimate"* prominence when alignment error is high.
2. **Deterministic Anatomical Measurement (`OI-LMK-001`, `OI-GEO-001`):** Separates landmark identification from exact 3D vector geometry (`θ = arccos((A·B)/(||A|| ||B||))` and Euclidean distances). Includes full Undo/Redo, AI-vs-clinician coordinate comparison, tooltip definitions synced across UI/reports, and unconfirmed reference-range placeholders (`"range to be confirmed"`) until clinicians ratify exact institutional ranges.
3. **Traceable Implant Dimensional Comparison (`OI-IMPLANT-001`):** Uses an auditable weighted squared mismatch formula (`D_i = Σ w_j ((x_j - c_ij)/s_j)^2`) rather than a black-box classifier. Separates femoral dimensions (`AP × ML mm`) from tibial plateau width, labels non-manufacturer records strictly as `Illustrative`, displays signed millimetre differences with explicit threshold tooltips, and enforces doctor review/flagging with locked post-review amendments.
4. **Camera-Based Movement Check (`OI-POSE-001`, `OI-ANGLE-001`):** Records seated/supervised flexion repetitions from a side-view webcam or uploaded clip after setup guidance and explicit user consent, displaying skeleton overlays, smoothness tooltips, and clear goniometer non-equivalence disclaimers.
5. **Longitudinal Recovery Analytics (`OI-REC-001`, `OI-EXPLAIN-001`):** Visualises weekly flexion trajectories against a labelled *Synthetic cohort range* and *Research forecast*, displaying `"Fit on synthetic cohort"`, `"Limited evidence (< 6 check-ins)"` warnings, and SHAP feature attributions.

---

## 2. Safety, Governance, & Security Controls Built In
- **Honesty & Uncertainty Communication:** Every page and printable PDF-ready Export Summary displays a uniform *Research Prototype* disclaimer, `"Synthetic demo data"` badges wherever synthetic cohorts/demos apply, and exact model IDs, versions, and SHA-256 checksums.
- **Case Lifecycle & Post-Review Lock:** Cases track `Uploaded → Processing → Ready for review → Reviewed / Flagged`. After `Reviewed` sign-off, measurements and sizing records lock; subsequent changes require a logged amendment reason (`DoctorReview` + `AuditLog`).
- **Role-Based Access Control (RBAC):** Server-side dependency enforcement separates `researcher`, `doctor`, and `admin` privileges across all REST and media endpoints (`GET /api/imaging/file/*`, `GET /api/reconstruction/*/mesh/*`).
- **Authentication & Upload Hardening:** Short-lived JWT access tokens + refresh tokens, sliding-window login rate limiting, temporary account lockout after repeated failures, password complexity enforcement, restricted CORS, strict upload extension/MIME/PIL/pydicom verification, and zero hardcoded credentials in source files.
- **Reproducible Engineering:** Alembic schema migrations (`0001_initial_schema`), deterministic CLI seeding (`scripts/seed_db.py --reset`), pinned Python requirements, automated unit/API/RBAC/frontend tests, GitHub Actions CI, and a full-stack smoke test script.

## 3. What Remains Before Any Clinical Research Study
All seeded numbers, implant tables without verified manufacturer PDFs, and recovery models are **synthetic demonstration artefacts**. Before prospective human evaluation, clinical investigators must supply:
1. Clinician-confirmed reference ranges (`frontend/src/config/clinicalConfig.js`).
2. Manufacturer-authorised implant specification sheets and verified dimension records.
3. Institutional ethics approval, calibrated real radiograph/CT ground-truth cohorts, and independent validation against inter-observer variability.
