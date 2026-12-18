# Risk Management & Regulatory Planning

## 1. Risk Register

| Risk | Potential Consequence | Control Implemented |
|------|-----------------------|---------------------|
| Poor X-ray quality | Unreliable 3D estimation | `OI-QC-001` contrast/resolution/sharpness/aspect gate + warnings |
| Incorrect segmentation | Distorted femur/tibia mesh | Uncertainty indicator + human clinician approval gate |
| Inaccurate landmarks | Biased angles/widths | Interactive landmark table + manual coordinate correction (`PUT /api/anatomy/landmarks/{id}`) |
| Incorrect catalogue data | Wrong dimensional ranking | Versioned `implant_catalogues` with `source_document` & `verification_status` |
| Pose occlusion / obliquity | Noisy bend angle | Visibility score tracking (`Pose Tracking Quality %`) + Savitzky-Golay smoothing |
| Dataset leakage | Inflated metrics | Patient-level split policy documented in `datasets` registry |
| Model version mismatch | Irreproducible results | Exact `model_version` persisted on every reconstruction, measurement, comparison, and prediction |
| Unauthorised access | Data exposure | JWT auth + bcrypt hashing + RBAC guards + `audit_logs` |
| Overconfident interpretation | Misinterpretation as diagnosis | Persistent `Research Prototype · Review Required` badge and report disclaimers |

## 2. Standards & Regulatory Status

- **Studied Frameworks:** ISO 14971 (Risk Management), IEC 62304 (Software Lifecycle), ISO 13485 (QMS), IEC 62366-1 (Usability), DICOM, HL7 FHIR, CDSCO Medical Devices Rules 2017.
- **Adopted Engineering Practices:** Modular separation of AI inference from API/DB, versioned model registry, audit logging, deterministic geometry verification, documented model datasheets.
- **Not Established:** Clinical safety/efficacy certification, regulatory clearance (CDSCO / FDA / CE), or production hospital HIPAA/DICOM PACS accreditation. Obtain qualified regulatory assessment before any clinical deployment.
