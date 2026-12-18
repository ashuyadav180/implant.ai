# OrthoIntelligence AI — Interoperability Specification (R11)

**Feature Flag:** `FEATURE_INTEROP` (`backend/app/config.py`, default `false`)  
**Modules:** `ai_services/interop/fhir_dicomweb.py`, `backend/app/api/interop.py`

## 1. Purpose
Provide standards-aligned study retrieval and measurement/report exchange behind an explicit `interop` feature flag without exposing raw pixel payloads inside FHIR resources.

## 2. DICOMweb Import Adapter (`POST /api/interop/dicomweb/import`)
- Queries a DICOMweb QIDO-RS/WADO-RS endpoint (`/studies/{StudyInstanceUID}/metadata`) expecting `application/dicom+json`.
- Extracts per-instance metadata:
  - `SOPInstanceUID` (`00080018`)
  - `Modality` (`00080060`)
  - `ViewPosition` (`00185101`)
  - `PixelSpacing` (`00280030`) / `ImagerPixelSpacing` (`00181164`)
  - Direct WADO-RS instance reference URL (`/studies/{uid}/instances/{sopUid}`).
- De-identification helper (`parse_wado_dicom_bytes`) strips patient-identifying tags when parsing retrieved DICOM objects.

## 3. HL7 FHIR R4 Bundle Mapping (`GET /api/interop/fhir/subject/{subject_id}/bundle`)
Returns a `Bundle` (`type: "collection"`) containing:
1. **`Patient` (De-identified research record):**
   - `identifier`: de-identified `subject_code` (`urn:orthointelligence:deidentified-subject`).
2. **`ImagingStudy` (Reference only — no pixel data):**
   - `identifier`: `urn:dicom:uid` (`urn:oid:{study_uid}`)
   - `subject`: de-identified `Patient/{subject_code}`
   - `endpoint`: optional WADO-RS study endpoint reference
   - `note`: explicit statement that pixel data is omitted.
3. **`Observation` (One per measurement):**
   - `status`: `"preliminary"` (research prototype)
   - `code.text`: Measurement name and code (`KNEE_ALIGNMENT`, `FEMUR_WIDTH`, etc.)
   - `valueQuantity`: `{ value, unit }`
   - `method.text`: `calculation_method` (`OI-GEO-001@1.1.0-ras`)
   - `note`: states research prototype status, configured/unconfigured uncertainty `±` range, and reference-range status.
4. **`DiagnosticReport`:**
   - `status`: `"preliminary"`
   - `imagingStudy`: reference to `ImagingStudy`
   - `result`: array of `Observation` references
   - `conclusion`: Research Prototype disclaimer, reviewer status, and uncertainty tier.
5. **`Provenance`:**
   - Links `DiagnosticReport` to the generating model ID and version (`OI-RECON-001`).

## 4. DICOM Structured Report JSON (`GET /api/interop/dicom-sr/subject/{subject_id}`)
- Emits a structured `BasicTextSRStorage` JSON payload (`UNVERIFIED_RESEARCH_PROTOTYPE`, `Standard RAS` frame, numeric `CONTAINS` measurement items) without embedding raw pixel arrays.

## 5. Testing
- Tested offline using `httpx.MockTransport` in `backend/app/tests/test_viewer_and_suggestions.py`.
