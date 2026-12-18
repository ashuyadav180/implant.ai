# OrthoIntelligence AI — Documentation Index (18-Document Map)

Central one-page index mapping the 18 core technical, governance, and demonstration documents alongside summary governance files (`INTENDED_USE.md`, `EXECUTIVE_SUMMARY.md`, `VALIDATION_PLAN_ONE_PAGE.md`, `CHANGELOG.md`).

| No. | Document | Location | Primary Purpose |
|---:|---|---|---|
| 1 | Product Technical Datasheet | [`docs/product_requirements/PRODUCT_TECHNICAL_DATASHEET.md`](product_requirements/PRODUCT_TECHNICAL_DATASHEET.md) | System modules, hardware/software specs, prototype boundaries |
| 2 | Software Requirements Specification | [`docs/product_requirements/SRS.md`](product_requirements/SRS.md) | Functional & non-functional requirements across modules |
| 3 | System Architecture Document | [`docs/architecture/SYSTEM_ARCHITECTURE.md`](architecture/SYSTEM_ARCHITECTURE.md) | Frontend, FastAPI, AI engines, storage, security boundaries |
| 4 | AI Model Datasheets | [`docs/model_datasheets/MODEL_DATASHEETS.md`](model_datasheets/MODEL_DATASHEETS.md) | Individual Section A–G datasheets, data sources, limitations |
| 5 | Data Provenance Report | [`docs/data_provenance/DATA_PROVENANCE_REPORT.md`](data_provenance/DATA_PROVENANCE_REPORT.md) | Dataset origin, licences, synthetic demo scope, de-identification |
| 6 | Model Development Report | [`docs/model_datasheets/MODEL_DEVELOPMENT_REPORT.md`](model_datasheets/MODEL_DEVELOPMENT_REPORT.md) | Architecture choices, deterministic vs ML separation |
| 7 | Verification & Validation Plan | [`docs/validation/VERIFICATION_VALIDATION_PLAN.md`](validation/VERIFICATION_VALIDATION_PLAN.md) | Full V&V methodology & metrics (see also [`VALIDATION_PLAN_ONE_PAGE.md`](VALIDATION_PLAN_ONE_PAGE.md)) |
| 8 | Model Evaluation Report | [`docs/validation/MODEL_EVALUATION_REPORT.md`](validation/MODEL_EVALUATION_REPORT.md) | Current status (code tests only; clinical evaluation pending) |
| 9 | Risk Management File | [`docs/risk_management/RISK_REGISTER.md`](risk_management/RISK_REGISTER.md) | Hazards, failure modes, controls, residual risks |
| 10 | Software Test Report | [`docs/testing/SOFTWARE_TEST_REPORT.md`](testing/SOFTWARE_TEST_REPORT.md) | Automated unit, RBAC security, frontend & smoke test coverage |
| 11 | API Documentation | [`docs/api/API_DOCUMENTATION.md`](api/API_DOCUMENTATION.md) | REST endpoints, RBAC policies, schemas, error format |
| 12 | Database Documentation | [`docs/database/DATABASE_DOCUMENTATION.md`](database/DATABASE_DOCUMENTATION.md) | SQLAlchemy schema, Alembic migrations, audit trails |
| 13 | User Manual | [`docs/user_manual/USER_MANUAL.md`](user_manual/USER_MANUAL.md) | Workspace guide for researchers and evaluating clinicians |
| 14 | Research Limitations Report | [`docs/validation/RESEARCH_LIMITATIONS_REPORT.md`](validation/RESEARCH_LIMITATIONS_REPORT.md) | Projection ambiguity, calibration limits, dataset bias |
| 15 | Deployment Manual | [`docs/user_manual/DEPLOYMENT_MANUAL.md`](user_manual/DEPLOYMENT_MANUAL.md) | Environment separation, Docker, Alembic, seeding |
| 16 | Physical Demonstration Manual | [`docs/demo_manual/DEMO_MANUAL.md`](demo_manual/DEMO_MANUAL.md) | Workstation, webcam tripod, physical knee model walkthrough |
| 17 | Doctor Review Form | [`docs/user_manual/DOCTOR_REVIEW_FORM.md`](user_manual/DOCTOR_REVIEW_FORM.md) | Structured clinician evaluation & sign-off checklist |
| 18 | Maintenance & Versioning Plan | [`docs/architecture/MAINTENANCE_VERSIONING_PLAN.md`](architecture/MAINTENANCE_VERSIONING_PLAN.md) | Software, Alembic schema, and model-checksum versioning |

## Quick-Start Governance & Viewer Summaries
- [`docs/VIEWER_REQUIREMENTS.md`](VIEWER_REQUIREMENTS.md) — Requirements-to-file traceability across R1–R11 and Cornerstone3D trade-offs.
- [`docs/CHANGE_CONTROL_PROTOCOL.md`](CHANGE_CONTROL_PROTOCOL.md) — Predetermined change control protocol & versioning.
- [`docs/INTEROPERABILITY.md`](INTEROPERABILITY.md) — Feature-flagged DICOMweb (WADO-RS) & HL7 FHIR R4 mapping.
- [`docs/TRIPOD_AI_CHECKLIST.md`](TRIPOD_AI_CHECKLIST.md) — 27-item TRIPOD+AI reporting checklist.
- [`docs/GMLP_MAPPING.md`](GMLP_MAPPING.md) — 10 GMLP principles mapped to repo evidence and gaps.
- [`docs/REGULATORY_POSITIONING.md`](REGULATORY_POSITIONING.md) — Regulatory non-claims and open counsel questions (CDSCO, FDA, EU MDR).
- [`docs/INTENDED_USE.md`](INTENDED_USE.md) — Explicit scope and prohibited uses.
- [`docs/EXECUTIVE_SUMMARY.md`](EXECUTIVE_SUMMARY.md) — Two-page technical & clinical-research overview.
- [`docs/VALIDATION_PLAN_ONE_PAGE.md`](VALIDATION_PLAN_ONE_PAGE.md) — One-page prospective clinical validation protocol (placeholders only).
- [`CHANGELOG.md`](../CHANGELOG.md) — Release history starting at `v0.1.0-research`.
