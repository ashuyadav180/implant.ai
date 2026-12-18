# OrthoIntelligence AI — Regulatory Positioning & Open Adviser Questions

> **Non-Claim Statement:** OrthoIntelligence AI (`v0.1.0-research`) is an **early-stage research and educational software prototype** designed solely for technical evaluation and human-factors research. **It holds NO regulatory clearance, approval, registration, or conformity mark in any jurisdiction**, and no device classification is claimed or asserted herein.

## 1. Intended Research Scope vs. Excluded Clinical Uses
- **Current Intent:** Laboratory demonstration, clinician UI/human-factors feedback (`Review first` workflow, self-explaining uncertainty), and engineering prototyping on synthetic demonstration data.
- **Explicitly Excluded:** Patient diagnosis, clinical screening, pre-operative surgical planning, implant selection for real surgeries, or prognosis prediction.

## 2. Frameworks Studied & Open Questions for Qualified Regulatory Counsel
Before any transition from laboratory research prototype to clinical investigation or commercial distribution, qualified regulatory advisers must assess:

1. **India — CDSCO Medical Devices Rules, 2017 (and Software as a Medical Device / SaMD Guidance):**
   - *Open Question:* Given an intended clinical decision-support role where qualified orthopaedic surgeons review and manually verify every landmark and implant candidate, under what risk class (e.g., Class B vs. Class C depending on surgical-planning claims) would CDSCO classify this software?
   - *Open Question:* What clinical investigation / performance evaluation requirements apply in India for AI-assisted radiographic templating prototypes?

2. **United States — FDA (21st Century Cures Act CDS Criteria / SaMD 510(k) / De Novo):**
   - *Open Question:* Because the prototype processes medical images (radiographs/DICOMs) and outputs 3D surfaces/measurements, it generally falls outside non-device CDS exemptions; what predicate pathways (e.g., orthopedic templating/imaging software) and PCCP expectations (`CHANGE_CONTROL_PROTOCOL.md`) apply?

3. **European Union — EU MDR (Regulation (EU) 2017/745, Rule 11) & EU AI Act:**
   - *Open Question:* Under MDR Annex VIII Rule 11, how would automated landmarking, 3D estimation, and implant dimensional comparison be classified (e.g., Class IIa vs. IIb depending on impact on therapeutic/surgical decisions), and what EU AI Act high-risk obligations apply?

4. **Quality, Risk & Lifecycle Standards Referenced During Prototyping:**
   - Concepts from **ISO 14971** (risk register), **IEC 62304** (traceable software architecture, CI, versioning), **ISO 13485**, and **IEC 62366-1** (usability/accessibility) informed engineering design, **without implying certified compliance**.
