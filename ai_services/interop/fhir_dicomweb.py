"""
Phase 9 Interoperability Adapter (behind 'interop' feature flag):
- DICOMweb (WADO-RS) study metadata & instance importer (mockable via httpx).
- HL7 FHIR R4 exporter mapping:
  * Study reference -> ImagingStudy (reference only; no pixel data)
  * Measurements -> Observation
  * Summary report -> DiagnosticReport
"""
from datetime import datetime, timezone
from io import BytesIO
from typing import Any
import uuid
import httpx
import pydicom


def import_dicomweb_study(
    wado_base_url: str,
    study_instance_uid: str,
    headers: dict[str, str] | None = None,
    transport: httpx.BaseTransport | None = None,
) -> dict[str, Any]:
    """Fetch study metadata via DICOMweb QIDO-RS/WADO-RS and parse pixel spacing if instances are retrieved."""
    base = wado_base_url.rstrip("/")
    req_headers = {"Accept": "application/dicom+json", **(headers or {})}
    with httpx.Client(timeout=15.0, transport=transport) as client:
        meta_url = f"{base}/studies/{study_instance_uid}/metadata"
        resp = client.get(meta_url, headers=req_headers)
        resp.raise_for_status()
        instances = resp.json()

    parsed = []
    for inst in (instances if isinstance(instances, list) else []):
        sop_uid = _dicom_json_val(inst, "00080018") or str(uuid.uuid4())
        modality = _dicom_json_val(inst, "00080060") or "DX"
        view = _dicom_json_val(inst, "00185101") or "UNKNOWN"
        spacing = inst.get("00280030", {}).get("Value") or inst.get("00181164", {}).get("Value")
        mm_per_px = float(spacing[0]) if spacing else None
        parsed.append({
            "sop_instance_uid": sop_uid,
            "modality": modality,
            "view_position": view,
            "calibration_mm_per_px": mm_per_px,
            "wado_instance_url": f"{base}/studies/{study_instance_uid}/instances/{sop_uid}",
        })

    return {
        "study_instance_uid": study_instance_uid,
        "source_wado_url": base,
        "instance_count": len(parsed),
        "instances": parsed,
    }


def _dicom_json_val(ds_json: dict[str, Any], tag: str) -> Any:
    entry = ds_json.get(tag, {})
    vals = entry.get("Value")
    if not vals:
        return None
    v0 = vals[0]
    if isinstance(v0, dict) and "Alphabetic" in v0:
        return v0["Alphabetic"]
    return v0


def parse_wado_dicom_bytes(raw_bytes: bytes) -> dict[str, Any]:
    """Extract safe calibration and orientation metadata from retrieved WADO-RS DICOM bytes without PHI."""
    ds = pydicom.dcmread(BytesIO(raw_bytes), force=True)
    ps = getattr(ds, "ImagerPixelSpacing", None) or getattr(ds, "PixelSpacing", None)
    return {
        "modality": str(getattr(ds, "Modality", "DX")),
        "view_position": str(getattr(ds, "ViewPosition", "UNKNOWN")),
        "calibration_mm_per_px": float(ps[0]) if ps else None,
        "rows": int(getattr(ds, "Rows", 0)),
        "columns": int(getattr(ds, "Columns", 0)),
    }


def export_fhir_bundle(
    *,
    subject_code: str,
    knee_side: str,
    study_uid: str,
    wado_endpoint: str | None,
    measurements: list[dict[str, Any]],
    report_summary: dict[str, Any],
) -> dict[str, Any]:
    """
    Build a de-identified HL7 FHIR R4 transaction/collection Bundle containing:
    - ImagingStudy (reference only; zero pixel data embedded)
    - Observation (one per geometric measurement with units & uncertainty)
    - DiagnosticReport (research prototype disclaimer, model versions, clinician decisions)
    """
    now_iso = datetime.now(timezone.utc).isoformat()
    subj_ref = f"Patient/{subject_code.replace('#', '').replace(' ', '-')}"
    img_study_id = f"imagingstudy-{study_uid}"

    imaging_study = {
        "resourceType": "ImagingStudy",
        "id": img_study_id,
        "status": "available",
        "subject": {"reference": subj_ref, "display": subject_code},
        "identifier": [{"system": "urn:dicom:uid", "value": f"urn:oid:{study_uid}"}],
        "note": [{"text": f"Reference only — no pixel data embedded. Side: {knee_side}."}],
    }
    if wado_endpoint:
        imaging_study["endpoint"] = [{"reference": wado_endpoint}]

    obs_resources = []
    obs_refs = []
    for idx, m in enumerate(measurements, start=1):
        obs_id = f"obs-{study_uid}-{idx}"
        unit = m.get("unit", "")
        obs = {
            "resourceType": "Observation",
            "id": obs_id,
            "status": "preliminary",
            "code": {"text": f"{m.get('name')} ({m.get('code')})"},
            "subject": {"reference": subj_ref},
            "effectiveDateTime": now_iso,
            "valueQuantity": {"value": float(m.get("value", 0.0)), "unit": unit},
            "method": {"text": m.get("calculation_method", "OI-GEO-001")},
            "note": [
                {
                    "text": (
                        f"Research prototype estimate (uncertainty: {m.get('uncertainty') if m.get('uncertainty') is not None else 'not configured'}; "
                        f"reference range: {m.get('reference_range', 'Range not configured')})."
                    )
                }
            ],
        }
        obs_resources.append(obs)
        obs_refs.append({"reference": f"Observation/{obs_id}"})

    diag_report = {
        "resourceType": "DiagnosticReport",
        "id": f"diagreport-{study_uid}",
        "status": "preliminary",
        "code": {"text": "OrthoIntelligence AI Research Knee Planning Summary"},
        "subject": {"reference": subj_ref},
        "imagingStudy": [{"reference": f"ImagingStudy/{img_study_id}"}],
        "result": obs_refs,
        "issued": now_iso,
        "conclusion": (
            f"RESEARCH PROTOTYPE ONLY (NOT A MEDICAL DEVICE). "
            f"Reviewer status: {report_summary.get('reviewer_status', 'Ready for review')}. "
            f"Uncertainty tier: {report_summary.get('uncertainty_tier', 'Moderate')}."
        ),
    }

    patient_resource = {
        "resourceType": "Patient",
        "id": subj_ref.split("/", 1)[1],
        "identifier": [{"system": "urn:orthointelligence:deidentified-subject", "value": subject_code}],
        "active": True,
    }
    provenance_resource = {
        "resourceType": "Provenance",
        "id": f"prov-{study_uid}",
        "target": [{"reference": f"DiagnosticReport/diagreport-{study_uid}"}],
        "recorded": now_iso,
        "activity": {"text": "Research-only semi-automated landmark & measurement synthesis"},
        "agent": [{"who": {"display": report_summary.get("model_version", "OI-RECON-001@1.0.0-ssm-reg")}}],
    }

    return {
        "resourceType": "Bundle",
        "type": "collection",
        "timestamp": now_iso,
        "entry": (
            [{"resource": patient_resource}, {"resource": imaging_study}]
            + [{"resource": o} for o in obs_resources]
            + [{"resource": diag_report}, {"resource": provenance_resource}]
        ),
    }


def export_dicom_sr_payload(
    *,
    subject_code: str,
    knee_side: str,
    study_uid: str,
    measurements: list[dict[str, Any]],
    uncertainty_tier: str = "Moderate",
    model_version: str = "OI-RECON-001@1.0.0-ssm-reg",
) -> dict[str, Any]:
    """Generate a DICOM Structured Report (SR TID-style) JSON representation without embedded pixel data."""
    return {
        "sopClass": "BasicTextSRStorage",
        "modality": "SR",
        "studyInstanceUID": study_uid,
        "patientID": subject_code,
        "laterality": knee_side,
        "verificationFlag": "UNVERIFIED_RESEARCH_PROTOTYPE",
        "completionFlag": "PARTIAL",
        "manufacturerModelName": model_version,
        "coordinateFrame": "Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)",
        "uncertaintyTier": uncertainty_tier,
        "contentSequence": [
            {
                "relationshipType": "CONTAINS",
                "valueType": "NUM",
                "conceptName": m.get("name"),
                "conceptCode": m.get("code"),
                "numericValue": float(m.get("value", 0.0)),
                "unit": m.get("unit"),
                "method": m.get("calculation_method", "OI-GEO-001"),
            }
            for m in measurements
        ],
    }
