# Software Requirements Specification (SRS)

## Functional Requirements
- **FR-01 Authentication & RBAC:** Users authenticate via bcrypt-hashed passwords and JWT tokens with `admin`, `doctor`, and `researcher` roles.
- **FR-02 Radiograph Upload & QC:** Accept paired AP/Lateral knee images, validate file types/sizes, and run `OI-QC-001` before reconstruction.
- **FR-03 Background 3D Reconstruction:** Execute `OI-RECON-001` asynchronously via `ProcessingJob` and return 3D femur, tibia, fibula, and patella meshes (JSON, OBJ, STL).
- **FR-04 Anatomical Landmarks & Measurements:** Compute `Knee Alignment`, `LDFA`, `MPTA`, `Femur Depth`, `Femur Width`, `Tibia Width`, and `Joint Space` deterministically (`OI-GEO-001`), supporting manual landmark corrections.
- **FR-05 Implant Matching:** Rank verified manufacturer catalogue components deterministically (`OI-IMPLANT-001`) with clinician approval/flagging and audit trail.
- **FR-06 Camera Movement Analysis:** Capture webcam/video pose landmarks, compute knee flexion angles, count repetitions, and save sessions.
- **FR-07 Recovery Analytics:** Display longitudinal range-of-motion observations, cohort bounds, and Ridge research forecasts (`OI-REC-001`).
- **FR-08 Governance & Reports:** Maintain 15-model registry, datasheets, dataset provenance, live validation runs, audit logs, and exportable research summaries.

## Non-Functional Requirements
- **NFR-01 Traceability:** Every AI output persists its `model_version` and reviewer status.
- **NFR-02 Privacy:** Store de-identified subject codes only; never log PHI in `audit_logs`.
- **NFR-03 Separation of Concerns:** AI inference (`ai_services/`) is decoupled from FastAPI routes and SQLAlchemy ORM.
