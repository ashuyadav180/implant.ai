# OrthoIntelligence AI — Integrated Clinical Platform Roadmap

**Positioning:** Research-prototype orthopaedic imaging, 3D reconstruction, and preoperative planning workstation assisting qualified clinicians in analysing anatomy, evaluating implant geometry, exploring planning alternatives, and documenting signed decisions. **Not a cleared medical device.**

---

## 1. Four Shared Intelligence Layers

| Layer | Core Modules | Shared Record Scope |
|---|---|---|
| **Imaging Intelligence** | `OI-DICOM-001`, `OI-IMG-001`, `OI-VIEW-001`, `OI-QC-001`, `OI-SAFETY-001`, `OI-HARDWARE-001`, `OI-OA-001`, `OI-GEO+` | Patient ID, Study UID, Calibration, Laterality Gate, Hardware Screening, 16-param Alignment, KL/OARSI |
| **Reconstruction Intelligence** | `OI-SEG-001`, `OI-LMK-001`, `OI-SSM+`, `OI-RECON-001`, `OI-MESH-001`, `OI-CT-001` | Watertight Standard RAS 3D Meshes, Landmarks, Reprojection & Registration Uncertainty |
| **Surgical Planning Intelligence** | `OI-IMPLANT+`, `OI-BALANCE-001`, `OI-PLANNER-001`, `OI-REGSIM-001`, `cutPlaneEngine` | Verified/Illustrative Catalogues, Overhang/Coverage, Multi-Plan (`Plan A / B / C`) Strategy & Virtual Resections |
| **Recovery Intelligence** | `OI-POSE-001`, `OI-ANGLE-001`, `OI-REC-001`, `OI-EXPLAIN-001`, `OI-FOLLOWUP-001` | Camera ROM Pose, Longitudinal Implant Component Angles (`α/β/γ/δ`), Proxy Migration/Wear, KOOS/OKS PROMs |

---

## 2. Reorganized 6-Stage `X-Ray & 3D Knee` Clinician Workflow

1. **Stage 1 — Patient & Imaging:** Study/DICOM series selector, Laterality Conflict Gate (`OI-SAFETY-001`), Suspected Hardware Screener (`OI-HARDWARE-001`), Calibration verification, Quality Control strip.
2. **Stage 2 — Anatomy Intelligence:** AP & Lateral radiographs, segmentation boxes, 2D landmarks, measurement overlays, OI-GEO+ metrics.
3. **Stage 3 — 3D Reconstruction:** Solid ivory Standard RAS (`+X R, +Y Ant, +Z Sup`) Femur, Tibia, Fibula, Patella viewer, editable landmarks with `±0.5 mm` nudges, self-explaining uncertainty causes.
4. **Stage 4 — Implant Planning:** Dynamic cutting planes, 3D overhang/coverage metrics, `Plan A / Plan B / Plan C` alignment strategy comparison.
5. **Stage 5 — Plan Review:** Review-first gating, structured suggestions, evidence (`Why?`), clinician notes, What-If sensitivity previews.
6. **Stage 6 — Approval & Reporting:** Role-gated review checklist, electronic sign-off, immutable amendments, JSON/Print-PDF reports explicitly distinguishing **AI-Generated Findings** from **Clinician-Confirmed Findings**.

---

## 3. Fifteen Prioritized Platform Milestones & Status

| Priority | Capability | Importance | Current Engineering Status |
|---|---|---|---|
| **1** | Native DICOM 12/16-bit LUT, `PixelSpacing`/`ImagerPixelSpacing`, Cornerstone3D / OHIF evaluation, DICOMweb (`QIDO/WADO/STOW-RS`) | Critical | `OI-DICOM-001` 12/16-bit LUT + spacing extraction implemented; PACS endpoints await institutional credentials; `dicom_viewer` flag behind prototype guard |
| **2** | Clinical Calibration & Laterality Verification Gate (`OI-SAFETY-001`) | Critical | Conflict/short-knee workflow gate & safety banner implemented |
| **3** | Real Clinical AI Training Dataset & Multi-Site Hospital Collaboration | Critical | Pending institutional IRB/ethics data acquisition |
| **4** | Hardware & Artifact Screening (`OI-HARDWARE-001`) + Pathology-aware `OI-SEG-001` | High | `OI-HARDWARE-001` pixel + note screener implemented; clinical retraining pending real dataset |
| **5** | Standing Long-Leg Full-Limb Alignment (`HKA, MAD, mLPFA, mLDTA, LLD`) | High | `OI-GEO+` 16-parameter framework & short-knee gating implemented |
| **6** | Osteoarthritis Intelligence (`OI-OA-001`: KL 0–4 proxy, OARSI 0–3, JSW) | High | Research analyzer + UI workspace implemented; clinical ground-truth validation pending |
| **7** | Patient-Specific 2D-to-3D Reconstruction Validation (`Surface RMSE, ASSD, HD95`) | Critical | Synthetic/CT pathway metrics harness ready; paired clinical CT validation pending |
| **8** | Controlled Manufacturer-Authorized 3D Implant Geometry Library | High | Catalogue schema tracks `source_document`, `catalogue_version`, `is_verified`; manufacturer CAD files pending licensing |
| **9** | 3D Implant Positioning, Coverage & Overhang Analysis (`OI-IMPLANT+`) | High | Rotational coverage & overhang calculator integrated; full 3D CAD trial collision pending licensed STLs |
| **10** | True CSG Virtual Bone Resection | High | Dynamic multi-axis plane intersections & reversible clipping implemented; watertight CSG boolean volume removal queued in Milestone B |
| **11** | Multiple Alignment Strategies (`Mechanical / Kinematic / Functional`) | High | `OI-PLANNER-001` strategy profiles & surgeon preferences implemented |
| **12** | Surgical Plan Comparison (`Plan A / Plan B / Plan C`) | High | Side-by-side plan versioning, parameters & sign-off comparison implemented |
| **13** | Professional Reports (`AI-Generated` vs `Clinician-Confirmed`) | High | Implemented in `/api/reports/export` and `ReportModal.jsx` |
| **14** | Safe `OrthoVoice 2.0` with Two-Step Clinical Confirmation | Medium | Deterministic + Realtime action registry with risk-tiered confirmation & audit logging implemented |
| **15** | Production Security, Regulatory & Traceability (`ISO 13485, ISO 14971, IEC 62304, IEC 62366-1, CDSCO MDR 2017`) | Critical | Workspace auto-login must be replaced by SSO/MFA; encrypted storage & PostgreSQL required before clinical evaluation |

---

## 4. Three-Level Validation Framework & Reproducibility

1. **Level 1 — Technical Validation:** Controlled deterministic verification (`pytest`, `Vitest`, hand-computed geometry, Kabsch+ICP noiseless recovery `< 0.05 mm`).
2. **Level 2 — Retrospective Clinical Validation:** Pre-specified acceptance criteria reviewed by clinicians using ethics-approved de-identified imaging and CT ground truth (`Dice/IoU`, `Landmark mm error`, `Surface RMSE/ASSD/HD95`, `Bland-Altman`).
3. **Level 3 — Prospective Clinical Evaluation:** Usability (`IEC 62366-1`) and controlled hospital workflow assessment under institutional oversight.

Every AI execution tracks: **Subject/Case ID, Study UID, Model ID & Version, Configuration, Timestamp, Output, Uncertainty, Validation Status, and Audit Trail**.

### Explicitly Postponed Scope
- Autonomous robotic surgical control or hardware actuation
- Autonomous implant recommendations without clinician review
- Unvalidated soft-tissue ligament force claims presented as biomechanically proven
- Automated recovery treatment prescriptions
