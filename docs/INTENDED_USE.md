# OrthoIntelligence AI — Intended Use & Prohibited Uses

**Version:** `0.1.0-research`  
**Regulatory Status:** Research and Educational Prototype (**NOT a Medical Device**)

## 1. Intended Use
OrthoIntelligence AI is an integrated software research prototype intended solely for:
- **Research & Educational Exploration:** Demonstrating end-to-end orthopaedic engineering workflows combining 2D planar radiograph ingestion, statistical-shape 3D knee estimation, deterministic geometric measurement, traceable dimensional implant comparison, camera-based movement tracking, and longitudinal trend visualisation.
- **Clinician & Researcher Evaluation:** Allowing orthopaedic surgeons, physiotherapists, and biomedical researchers to inspect algorithm behaviour, review uncertainty tiers, compare AI-estimated vs. manually adjusted landmarks, and critique prototype decision-support interfaces under controlled laboratory/evaluation conditions.

## 2. Explicit Prohibited Uses
This software **MUST NOT** be used for:
- Clinical diagnosis, screening, triage, or therapeutic decision-making on real patients.
- Pre-operative surgical planning, implant sizing selection, or bone-cut guidance without independent, cleared medical-device workflows and qualified clinical judgement.
- Generating prognostic claims or outcome predictions for individual patients (longitudinal models in this prototype are fitted on synthetic demonstration cohorts only).
- Autonomous decision-making of any kind; every automated output requires qualified human review and carries `Research Prototype` labelling.
- Processing unconsented or un-de-identified Protected Health Information (PHI) in non-approved environments.

## 3. Required Human Controls & Transparency (R8)
- **Estimated Surface Model & SSM Limitation:** 3D bone surfaces are statistical-shape-model estimates; patient-specific pathology (such as osteophytes, severe deformity, or prior hardware) is not represented.
- **Calibration & Magnification:** Absolute millimetre measurements derived from planar radiographs depend on radiographic magnification unless a radiopaque calibration marker or verified DICOM `PixelSpacing` is present.
- **Human-in-the-Loop & Review-First Workflow:** Clinicians may inspect X-rays and landmarks in `"Review first"` mode before revealing AI suggestions or proposed coordinates. Suggestions are never auto-applied; dismissing or modifying requires a logged rationale.
- **Validation Status:** All AI models in `v0.1.0-research` are initialised or fitted on synthetic demonstration data and augmented single-subject CC0 radiographs and are **not validated on real patient cohorts**.
- **Movement Check:** Camera-based knee flexion estimates are 2D image-plane projections and **do not replace calibrated clinical goniometer or motion-capture measurement**.
