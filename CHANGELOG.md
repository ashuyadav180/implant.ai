# Changelog

All notable changes to **OrthoIntelligence AI** are documented in this file.

## [`v0.1.0-research`] — Research & Clinical-Evaluation Prototype
### Added
- **Clinical Display & Honesty Controls:**
  - Reusable `<ResearchDisclaimer />` across all screens and printable reports, plus `<SyntheticDataBadge />` on synthetic KPIs, cohort bands, validation harnesses, and demo previews.
  - Shared `frontend/src/config/clinicalConfig.js` defining measurement definitions (axis & varus/valgus sign convention), `REFERENCE_RANGES` (`status: "to be confirmed by clinician"`), conservative uncertainty tiers (`Low`/`Moderate`/`High` with reasons), smoothness tooltips, and case lifecycle statuses.
  - 2D radiograph landmark and segmentation-box overlays with toggles, `reprojection_error_mm`, `"Illustrative estimate"` callout for misaligned fits, calibration source & magnification note, landmark Undo/Redo, and AI-vs-clinician comparison.
- **Workflow, Lifecycle & Reporting:**
  - 5-stage case lifecycle (`Uploaded`, `Processing`, `Ready for review`, `Reviewed`, `Flagged`) and post-review locking with audited amendments (`DoctorReview` + `AuditLog`).
  - Printable PDF-ready Export Summary modal including study details, de-identified subject code, measurements, model IDs/versions, uncertainty label, implant candidates with signed mm differences, sign-off metadata, software version, institution placeholder, and disclaimer.
- **Security, RBAC & Operations:**
  - Server-side `require_roles` and `require_roles_media` across all API and file/mesh endpoints.
  - Refresh tokens, password complexity policy, login rate limiting, account lockout, restricted CORS, strict upload extension/MIME/PIL/pydicom verification, and burned-in margin text screening warning.
  - Environment-driven configuration (`.env.example`), `/health` & `/api/health`, structured logging, clean JSON error responses, Alembic initial migration (`0001_initial_schema`), deterministic `scripts/seed_db.py --reset`, and pinned `backend/requirements.txt`.
- **Testing, CI & Governance Docs:**
  - Hand-computed unit tests (`geometry.py`, `matcher.py`), RBAC/security/lock/upload tests (`test_security_rbac.py`), Vitest page tests (`App.test.jsx`), GitHub Actions CI (`.github/workflows/ci.yml`), and `scripts/smoke_test.py`.
  - Governance docs: `docs/INTENDED_USE.md`, `docs/INDEX.md`, `docs/EXECUTIVE_SUMMARY.md`, `docs/VALIDATION_PLAN_ONE_PAGE.md`, cleaned `MODEL_DATASHEETS.md` and `MODEL_EVALUATION_REPORT.md`.

### Changed
- Replaced commercial/clinical overclaims (`"99% Fit"`, `"Approve Size"`, `"Verified in automated test"`, `"Approved"`, unexplained `R²`) with honest research-prototype terminology, plain fit labels, signed mm diffs, and separated femoral (`AP × ML`) vs tibial comparisons.
- Removed hardcoded demo passwords and quick-fill demo login buttons from committed code and documentation.
