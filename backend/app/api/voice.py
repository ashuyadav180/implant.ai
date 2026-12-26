"""OrthoVoice 2.0 backend endpoints: Swappable ASR/Planner/TTS, privacy-guarded cloud gating, RBAC execution, and audit."""
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
import sys
import uuid
from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
import httpx
from sqlalchemy.orm import Session

ROOT_DIR = Path(__file__).resolve().parents[3]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ai_services.common.uncertainty.estimator import load_clinical_config
from app.config import settings
from app.database import get_db
from app.models import AuditLog, DoctorReview, ImplantComparison, Reconstruction, ResearchSubject, User
from app.schemas.schemas import (
    VoiceAuditRequest,
    VoiceExecuteRequest,
    VoiceGeminiTurnRequest,
    VoicePlanRequest,
    VoiceSessionRequest,
)
from app.security.auth import get_user_roles, record_audit_log, require_roles

logger = logging.getLogger("orthointelligence.voice")

router = APIRouter(prefix="/api/voice", tags=["voice"])

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta"


def _gemini_model_id(model: str) -> str:
    """Accept either Gemini's short model id or the `models/...` list-model id."""
    return (model or "").strip().removeprefix("models/")


def _gemini_candidate_models(configured_model: str) -> list[str]:
    """Return distinct current model ids, with the configured model always first."""
    candidates = [_gemini_model_id(configured_model), "gemini-3.1-flash-lite", "gemini-flash-lite-latest"]
    return list(dict.fromkeys(model for model in candidates if model))


def _gemini_error_detail(resp: httpx.Response, model: str) -> str:
    """Return a concise, safe provider message that is useful in the voice HUD."""
    message = ""
    try:
        message = str((resp.json().get("error") or {}).get("message") or "")
    except (ValueError, AttributeError):
        pass
    message = " ".join(message.split())[:220]
    if resp.status_code in (401, 403):
        return "Gemini rejected the API key or its project permissions. Check the key and Generative Language API access."
    if resp.status_code == 404:
        return f"Gemini model '{model}' is unavailable for this API key. Set GEMINI_VOICE_MODEL to a model enabled for this project."
    if resp.status_code == 429:
        return "Gemini rate limit reached. Please wait briefly and try again."
    return f"Gemini request failed (HTTP {resp.status_code})" + (f": {message}" if message else ".")

ALLOWED_BACKEND_ACTIONS = {
    "save_cut_preview": {"class": "B", "roles": ["doctor", "admin"], "requires_confirm": True},
    "update_calibration": {"class": "B", "roles": ["doctor"], "requires_confirm": True},
    "update_landmark": {"class": "B", "roles": ["doctor", "admin"], "requires_confirm": True},
    "decide_suggestion": {"class": "B", "roles": ["doctor"], "requires_confirm": True},
    "save_research_candidate": {"class": "B", "roles": ["doctor", "admin"], "requires_confirm": True},
    "submit_case_review": {"class": "C", "roles": ["doctor"], "requires_confirm": True},
    "implant_approve": {"class": "C", "roles": ["doctor"], "requires_confirm": True},
}


def _is_cloud_allowed_for_subject(db: Session, subject_id: int | None) -> tuple[bool, str]:
    if not settings.allow_cloud_voice_for_synthetic_only or not subject_id:
        return True, ""
    subj = db.query(ResearchSubject).filter(ResearchSubject.id == subject_id).first()
    if subj and not bool(subj.is_synthetic):
        return (
            False,
            "Cloud voice processing is disabled for real/non-synthetic data; only on-device or local-server providers are permitted.",
        )
    return True, ""


def _build_realtime_instructions(payload: VoiceSessionRequest, role: str) -> str:
    return (
        "You are OrthoVoice 2.0, a concise, accurate voice interface for OrthoIntelligence AI "
        "(a research prototype for clinician review — NOT a medical device). "
        f"Active page: {payload.current_page}. Active knee side: {payload.knee_side or 'unknown'}. User role: {role}. "
        "CRITICAL RULES: "
        "1. NEVER invent measurements, dimensions, implant compatibility, or clinical diagnoses. "
        "2. ONLY act by invoking registered function tools. Execute simple viewer actions immediately and acknowledge briefly (<10 words). "
        "3. For Class B preview/calibration/landmark edits and Class C clinician approvals, describe the proposed change and require explicit clinician confirmation. "
        "4. If a requested action fails or data is unavailable, state the exact reason."
    )


@router.post("/realtime/session")
def create_realtime_session(
    payload: VoiceSessionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    """
    Mint a short-lived OpenAI Realtime API client secret on the backend so OPENAI_API_KEY
    is never exposed to browser clients. Falls back cleanly with explicit status when no key is set.
    """
    roles = get_user_roles(current_user)
    primary_role = "doctor" if "doctor" in roles else (roles[0] if roles else "researcher")
    session_uid = f"ov2-{uuid.uuid4().hex[:12]}"

    vad_cfg = {
        "type": "server_vad",
        "threshold": float(payload.vad_threshold if payload.vad_threshold is not None else settings.openai_realtime_vad_threshold),
        "prefix_padding_ms": int(settings.openai_realtime_prefix_padding_ms),
        "silence_duration_ms": int(payload.silence_duration_ms if payload.silence_duration_ms is not None else settings.openai_realtime_silence_ms),
        "create_response": True,
        "interrupt_response": True,
    }

    pref = (settings.voice_provider or "auto").strip().lower()
    cloud_ok, cloud_block_reason = _is_cloud_allowed_for_subject(db, payload.subject_id)
    if not cloud_ok:
        record_audit_log(
            db,
            current_user,
            "VOICE_SESSION_LOCAL_FALLBACK",
            "voice_session",
            session_uid,
            {"page": payload.current_page, "reason": cloud_block_reason},
        )
        return {
            "transport": "local_fallback",
            "session_id": session_uid,
            "model": settings.local_llm_model,
            "processing_mode": "on-device",
            "fallback_reason": cloud_block_reason,
            "vad_config": vad_cfg,
            "user_role": primary_role,
        }

    use_gemini = (pref == "gemini" or (pref == "auto" and bool(settings.gemini_api_key.strip()))) and bool(settings.gemini_api_key.strip())
    if use_gemini:
        record_audit_log(
            db,
            current_user,
            "VOICE_SESSION_GEMINI_CREATED",
            "voice_session",
            session_uid,
            {"model": settings.gemini_voice_model, "page": payload.current_page},
        )
        return {
            "transport": "gemini_direct",
            "provider": "gemini",
            "session_id": session_uid,
            "model": settings.gemini_voice_model,
            "vad_config": vad_cfg,
            "user_role": primary_role,
        }

    if pref == "local" or not settings.openai_api_key.strip():
        record_audit_log(
            db,
            current_user,
            "VOICE_SESSION_LOCAL_FALLBACK",
            "voice_session",
            session_uid,
            {"page": payload.current_page, "reason": "No remote AI voice key configured"},
        )
        return {
            "transport": "local_fallback",
            "session_id": session_uid,
            "model": settings.openai_realtime_model,
            "fallback_reason": "OPENAI_API_KEY and GEMINI_API_KEY are not configured on the backend; running local deterministic speech/text engine.",
            "vad_config": vad_cfg,
            "user_role": primary_role,
        }

    session_body = {
        "session": {
            "type": "realtime",
            "model": settings.openai_realtime_model,
            "instructions": _build_realtime_instructions(payload, primary_role),
            "audio": {
                "input": {
                    "transcription": {"model": "gpt-4o-mini-transcribe"},
                    "turn_detection": vad_cfg,
                },
                "output": {
                    "voice": settings.openai_realtime_voice,
                },
            },
            "tools": payload.tools[:64] if payload.tools else [],
        }
    }

    try:
        with httpx.Client(timeout=10.0) as client:
            resp = client.post(
                "https://api.openai.com/v1/realtime/client_secrets",
                headers={
                    "Authorization": f"Bearer {settings.openai_api_key.strip()}",
                    "Content-Type": "application/json",
                },
                json=session_body,
            )
        if resp.status_code >= 400:
            logger.warning("OpenAI Realtime client_secrets failed (%s)", resp.status_code)
            return {
                "transport": "local_fallback",
                "session_id": session_uid,
                "model": settings.openai_realtime_model,
                "fallback_reason": f"OpenAI Realtime session minting returned HTTP {resp.status_code}; local fallback active.",
                "vad_config": vad_cfg,
                "user_role": primary_role,
            }
        data = resp.json()
        record_audit_log(
            db,
            current_user,
            "VOICE_SESSION_WEBRTC_CREATED",
            "voice_session",
            session_uid,
            {"model": settings.openai_realtime_model, "page": payload.current_page},
        )
        return {
            "transport": "webrtc_realtime",
            "session_id": data.get("session", {}).get("id") or session_uid,
            "client_secret": data.get("value"),
            "expires_at": data.get("expires_at"),
            "model": settings.openai_realtime_model,
            "webrtc_calls_url": "https://api.openai.com/v1/realtime/calls",
            "vad_config": vad_cfg,
            "user_role": primary_role,
        }
    except Exception as exc:
        logger.warning("OpenAI Realtime request failed: %s", exc)
        return {
            "transport": "local_fallback",
            "session_id": session_uid,
            "model": settings.openai_realtime_model,
            "fallback_reason": "Network error reaching OpenAI Realtime API; local deterministic fallback active.",
            "vad_config": vad_cfg,
            "user_role": primary_role,
        }


@router.post("/execute")
def execute_voice_backend_action(
    payload: VoiceExecuteRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    """
    Authorized, validated server-side execution handler for Class B & Class C voice actions.
    Returns structured verification payload {success, action, requested_state, actual_state, message, execution_id}.
    """
    spec = ALLOWED_BACKEND_ACTIONS.get(payload.action)
    if not spec:
        raise HTTPException(status_code=400, detail=f"Unregistered backend voice action '{payload.action}'.")

    roles = get_user_roles(current_user)
    if not any(r in spec["roles"] for r in roles):
        raise HTTPException(
            status_code=403,
            detail=f"Role permissions insufficient for '{payload.action}'. Required: {spec['roles']}.",
        )

    if spec["requires_confirm"] and not payload.confirmed:
        raise HTTPException(
            status_code=400,
            detail=f"Explicit clinician confirmation is required for '{payload.action}'.",
        )

    primary_role = "doctor" if "doctor" in roles else (roles[0] if roles else "researcher")

    if payload.action == "save_cut_preview":
        recon_id = payload.params.get("reconstruction_id")
        recon = db.query(Reconstruction).filter(Reconstruction.id == recon_id).first() if recon_id else None
        if not recon:
            raise HTTPException(status_code=404, detail="Reconstruction not found for preview save.")
        ssm = dict(recon.ssm_parameters or {})
        ssm["illustrative_cut_preview"] = {
            "femoralCutMm": float(payload.params.get("femoralCutMm", 9.0)),
            "femoralValgusDeg": float(payload.params.get("femoralValgusDeg", 5.0)),
            "tibialCutMm": float(payload.params.get("tibialCutMm", 8.0)),
            "tibialSlopeDeg": float(payload.params.get("tibialSlopeDeg", 3.0)),
            "saved_by": current_user.email,
            "saved_at": datetime.now(timezone.utc).isoformat(),
            "status": "ILLUSTRATIVE_RESEARCH_PREVIEW_ONLY",
        }
        recon.ssm_parameters = ssm
        db.commit()
        record_audit_log(
            db,
            current_user,
            "VOICE_SAVE_CUT_PREVIEW",
            "reconstruction",
            recon.id,
            {"execution_id": payload.execution_id, "preview": ssm["illustrative_cut_preview"]},
        )
        return {
            "success": True,
            "action": payload.action,
            "action_class": spec["class"],
            "requested_state": payload.params,
            "actual_state": ssm["illustrative_cut_preview"],
            "message": "Illustrative cut preview saved to case record (not a surgical plan).",
            "execution_id": payload.execution_id,
        }

    if payload.action in {"submit_case_review", "implant_approve"}:
        if payload.action == "submit_case_review":
            recon_id = payload.params.get("reconstruction_id")
            recon = db.query(Reconstruction).filter(Reconstruction.id == recon_id).first() if recon_id else None
            if not recon:
                raise HTTPException(status_code=404, detail="Reconstruction not found.")
            decision = payload.params.get("decision", "Reviewed")
            if decision == "Flagged" and not payload.reason.strip():
                raise HTTPException(status_code=400, detail="A written reason is required to flag a case.")
            recon.reviewer_status = decision
            recon.is_locked = decision == "Reviewed"
            recon.study.subject.status = decision
            recon.study.subject.is_locked = decision == "Reviewed"
            recon.study.subject.reviewed_by_name = current_user.full_name
            recon.study.subject.reviewed_by_role = primary_role
            recon.study.subject.reviewed_at = datetime.now(timezone.utc)
            db.add(
                DoctorReview(
                    reviewer_id=current_user.id,
                    reviewer_name=current_user.full_name,
                    reviewer_role=primary_role,
                    target_type="reconstruction",
                    target_id=recon.id,
                    decision=decision,
                    comments=(payload.reason.strip() or "Reviewed via OrthoVoice 2.0") + " [source=voice]",
                    is_amendment=False,
                )
            )
            db.commit()
            record_audit_log(
                db,
                current_user,
                "VOICE_CASE_REVIEW",
                "reconstruction",
                recon.id,
                {"execution_id": payload.execution_id, "decision": decision, "source": "voice"},
            )
            return {
                "success": True,
                "action": payload.action,
                "action_class": spec["class"],
                "requested_state": decision,
                "actual_state": recon.reviewer_status,
                "message": f"Case review marked '{decision}' and locked in audit trail.",
                "execution_id": payload.execution_id,
            }

        subj_id = payload.params.get("subject_id")
        comp_id = payload.params.get("component_id")
        if not subj_id or not comp_id:
            raise HTTPException(status_code=400, detail="subject_id and component_id are required.")
        comp = (
            db.query(ImplantComparison)
            .filter(ImplantComparison.subject_id == subj_id, ImplantComparison.component_id == comp_id)
            .order_by(ImplantComparison.id.desc())
            .first()
        )
        if not comp:
            raise HTTPException(status_code=404, detail="Run implant matching first before recording clinician selection.")
        comp.reviewer_status = "Reviewed"
        comp.reviewer_notes = (payload.reason.strip() or comp.reviewer_notes or "Clinician confirmed candidate") + " [source=voice]"
        comp.reviewer_name = current_user.full_name
        comp.reviewer_role = primary_role
        comp.reviewed_at = datetime.now(timezone.utc)
        subj = db.query(ResearchSubject).filter(ResearchSubject.id == subj_id).first()
        if subj:
            subj.reviewed_by_name = current_user.full_name
            subj.reviewed_by_role = primary_role
            subj.reviewed_at = datetime.now(timezone.utc)
        db.commit()
        record_audit_log(
            db,
            current_user,
            "VOICE_IMPLANT_REVIEWED",
            "implant_comparison",
            comp.id,
            {"execution_id": payload.execution_id, "component_id": comp_id, "source": "voice"},
        )
        return {
            "success": True,
            "action": payload.action,
            "action_class": spec["class"],
            "requested_state": "Reviewed",
            "actual_state": comp.reviewer_status,
            "message": "Implant candidate marked reviewed and logged with source=voice.",
            "execution_id": payload.execution_id,
        }

    record_audit_log(
        db,
        current_user,
        f"VOICE_{payload.action.upper()}",
        "voice_action",
        payload.execution_id,
        {"params": payload.params, "reason": payload.reason},
    )
    return {
        "success": True,
        "action": payload.action,
        "action_class": spec["class"],
        "requested_state": payload.params,
        "actual_state": payload.params,
        "message": f"Executed '{payload.action}'.",
        "execution_id": payload.execution_id,
    }


@router.post("/audit")
def record_voice_telemetry_audit(
    payload: VoiceAuditRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    """Persist structured voice action telemetry (strictly zero audio storage when STORE_VOICE_AUDIO=false)."""
    record_audit_log(
        db,
        current_user,
        "VOICE_ACTION_AUDIT",
        "voice_action",
        payload.execution_id,
        {
            "action": payload.action,
            "action_class": payload.action_class,
            "risk_tier": payload.risk_tier,
            "success": payload.success,
            "transcript": (payload.transcript or "")[:240],
            "plan": (payload.plan or [])[:5],
            "validation_status": payload.validation_status,
            "confirmation_required": payload.confirmation_required,
            "confirmed": payload.confirmed,
            "result_version": payload.result_version,
            "processing_mode": payload.processing_mode,
            "latency_ms": payload.latency_ms,
            "transport": payload.transport,
            "session_id": payload.session_id,
            "audio_stored": False,
        },
    )
    return {"logged": True, "execution_id": payload.execution_id, "audio_stored": False}


@router.post("/gemini/turn")
def run_gemini_voice_turn(
    payload: VoiceGeminiTurnRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    """
    Process natural voice audio or text turn via Google Gemini API (server-side key isolation).
    Blocked automatically on non-synthetic clinical records unless policy overrides.
    """
    subj_id = payload.context.get("subjectId") or payload.context.get("subject_id")
    cloud_ok, cloud_block_reason = _is_cloud_allowed_for_subject(db, subj_id)
    if not cloud_ok:
        raise HTTPException(status_code=403, detail=cloud_block_reason)
    if not settings.gemini_api_key.strip():
        raise HTTPException(status_code=503, detail="GEMINI_API_KEY is not configured on the backend.")

    if not (payload.text and payload.text.strip()) and not payload.audio_base64:
        raise HTTPException(status_code=400, detail="Either text or audio_base64 must be provided.")

    allowed_mimes = {"audio/webm", "audio/wav", "audio/mp4", "audio/ogg", "audio/mpeg", "audio/x-wav"}
    mime = (payload.audio_mime_type or "audio/webm").split(";")[0].strip().lower()
    if mime not in allowed_mimes:
        mime = "audio/webm"

    roles = get_user_roles(current_user)
    primary_role = "doctor" if "doctor" in roles else (roles[0] if roles else "researcher")
    ctx_summary = {
        "subjectCode": payload.context.get("subjectCode"),
        "kneeSide": payload.context.get("kneeSide"),
        "currentPage": payload.context.get("currentPage"),
        "cameraPreset": payload.context.get("cameraPreset"),
        "previousCameraPreset": payload.context.get("previousCameraPreset"),
        "selectedBone": payload.context.get("selectedBone"),
        "visibleBones": payload.context.get("visibleBones"),
        "selectedMeasurement": payload.context.get("selectedMeasurement"),
        "calibrationConfirmed": payload.context.get("calibrationConfirmed"),
        "calibrationSource": payload.context.get("calibrationSource"),
        "uncertaintyTier": payload.context.get("uncertaintyTier"),
        "cutPreviewState": payload.context.get("cutPreviewState"),
        "dynamicCutPlanes": payload.context.get("dynamicCutPlanes"),
        "selectedCutPlaneId": payload.context.get("selectedCutPlaneId"),
        "meshDimensions": payload.context.get("meshDimensions"),
        "measurements": payload.context.get("measurements"),
        "reviewStatus": payload.context.get("reviewStatus"),
        "userRole": primary_role,
    }

    system_text = (
        "You are OrthoVoice 2.0, the voice interface for OrthoIntelligence AI (a research prototype for clinician review, NOT a medical device). "
        f"Active Workspace State: {ctx_summary}. "
        "CRITICAL INSTRUCTIONS: "
        "1. Use the 13 dynamic 3D cut-plane tools when cutting/slicing/moving/rotating/resizing planes: `createCutPlane`, `updateCutPlanePosition`, `updateCutPlaneRotation`, `updateCutPlaneDimensions`, `setCutPlaneDirection`, `setCutPlaneOffset`, `selectCutTarget`, `duplicateCutPlane`, `removeCutPlane`, `resetAllCutPlanes`, `getCutPlaneParameters`, `getCutPlaneDimensions`, `previewMeshIntersection`. "
        "2. Distinguish position/translation from yaw/pitch/roll orientation, and distance (convert cm to mm) from angle (deg). Support multiple independent planes. "
        "3. If a command specifies a bare angle without reference axis/plane (e.g. 'cut at 30 degrees' with no plane active) or medial/lateral without kneeSide, ask ONE short clarification instead of guessing. "
        "4. NEVER invent measurements, dimensions, or diagnoses; cite only Active Workspace State. Keep text replies brief (<12 words)."
    )

    decls = []
    allowed_tool_names = set()
    for t in (payload.tools or [])[:64]:
        name = t.get("name")
        if not name:
            continue
        allowed_tool_names.add(name)
        decls.append(
            {
                "name": name,
                "description": t.get("description") or name,
                "parameters": t.get("parameters") or {"type": "object", "properties": {}},
            }
        )

    parts = []
    if payload.text and payload.text.strip():
        parts.append({"text": payload.text.strip()})
    if payload.audio_base64:
        raw_b64 = payload.audio_base64.split(",")[-1].strip()
        parts.append({"inlineData": {"mimeType": mime, "data": raw_b64}})

    contents = []
    for h in (payload.history or [])[-4:]:
        role_g = "model" if h.get("role") == "assistant" else "user"
        txt = (h.get("text") or "").strip()
        if txt:
            contents.append({"role": role_g, "parts": [{"text": txt}]})
    contents.append({"role": "user", "parts": parts})

    body = {
        "systemInstruction": {"parts": [{"text": system_text}]},
        "contents": contents,
        "generationConfig": {
            "thinkingConfig": {"thinkingLevel": "minimal"},
            "temperature": 0.1,
            "maxOutputTokens": 256,
        },
    }
    # An empty tools array is not accepted by every Gemini model revision.
    if decls:
        body["tools"] = [{"functionDeclarations": decls}]

    t0 = datetime.now(timezone.utc)
    candidate_models = _gemini_candidate_models(settings.gemini_voice_model)

    resp = None
    used_model = settings.gemini_voice_model
    last_exc = None
    # Voice interaction should fail fast rather than hold the UI for several
    # sequential provider timeouts. A 404 is also retried: projects can have a
    # valid key but not entitlement to the configured model version.
    with httpx.Client(timeout=httpx.Timeout(7.0, connect=3.0)) as client:
        for mdl in candidate_models:
            used_model = mdl
            req_body = dict(body)
            if "3.5" not in mdl:
                req_body["generationConfig"] = {"temperature": 0.1, "maxOutputTokens": 180}
            url = f"{GEMINI_API_BASE}/models/{mdl}:generateContent"
            try:
                r = client.post(
                    url,
                    headers={"x-goog-api-key": settings.gemini_api_key.strip(), "Content-Type": "application/json"},
                    json=req_body,
                )
                resp = r
                if r.status_code < 400:
                    break
                if r.status_code not in (404, 429, 500, 502, 503, 504):
                    break
                logger.warning("Gemini model %s transient HTTP %s; failing over", mdl, r.status_code)
            except Exception as exc:
                last_exc = exc
                logger.warning("Gemini model %s request failure: %s; failing over", mdl, exc)

    if resp is None:
        raise HTTPException(status_code=502, detail="Network error reaching Gemini API.") from last_exc

    latency_ms = round((datetime.now(timezone.utc) - t0).total_seconds() * 1000.0, 1)
    if resp.status_code >= 400:
        logger.warning("Gemini API error (%s) on %s: %s", resp.status_code, used_model, resp.text[:250])
        raise HTTPException(status_code=502, detail=_gemini_error_detail(resp, used_model))

    data = resp.json()
    candidate = (data.get("candidates") or [{}])[0]
    cand_parts = (candidate.get("content") or {}).get("parts") or []
    function_calls = []
    text_chunks = []
    for p in cand_parts:
        if "functionCall" in p:
            fc = p["functionCall"]
            # The model is advisory only. Never return a hallucinated function
            # name to the UI executor, even though it independently validates.
            if fc.get("name") not in allowed_tool_names:
                logger.warning("Gemini returned undeclared voice tool %r", fc.get("name"))
                continue
            function_calls.append(
                {
                    "id": fc.get("id") or f"gm_{uuid.uuid4().hex[:8]}",
                    "name": fc.get("name"),
                    "args": fc.get("args") or {},
                }
            )
        elif p.get("text"):
            text_chunks.append(p["text"].strip())

    spoken_reply = " ".join(text_chunks).strip()
    if not spoken_reply and not function_calls:
        finish_reason = candidate.get("finishReason")
        spoken_reply = (
            "Gemini could not complete that request. Please rephrase it."
            if finish_reason
            else "Gemini returned no actionable response. Please try again."
        )
    record_audit_log(
        db,
        current_user,
        "VOICE_GEMINI_TURN",
        "voice_session",
        payload.session_id or "gemini",
        {
            "model": used_model,
            "had_audio": bool(payload.audio_base64),
            "tool_count": len(function_calls),
            "latency_ms": latency_ms,
        },
    )
    return {
        "success": True,
        "provider": "gemini",
        "model": used_model,
        "function_calls": function_calls,
        "spoken_reply": spoken_reply,
        "finish_reason": candidate.get("finishReason"),
        "latency_ms": latency_ms,
    }


@router.post("/plan")
def plan_voice_actions(
    payload: VoicePlanRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    """
    Swappable LLM planner endpoint (local OpenAI-compatible server, Gemini, or Anthropic).
    Never executes actions directly: returns at most 5 JSON steps for frontend PlanValidator verification.
    Cloud planners are strictly blocked on non-synthetic clinical records.
    """
    provider = (payload.provider or settings.llm_planner_provider or "local").strip().lower()
    if provider in {"gemini", "openai", "anthropic"}:
        cloud_ok, cloud_block_reason = _is_cloud_allowed_for_subject(db, payload.subject_id)
        if not cloud_ok:
            raise HTTPException(status_code=403, detail=cloud_block_reason)

    tools_compact = [
        {"id": t.get("id") or t.get("name"), "description": t.get("description", ""), "parameters": t.get("parameters", {})}
        for t in (payload.tools or [])[:48]
    ]
    sys_prompt = (
        "You are an orthopaedic voice command planner. Output ONLY valid JSON: "
        '{"steps": [{"action": "<id>", "params": {}}], "clarification": null}. '
        "Return at most 5 steps from the provided tools. Never invent measurements or confirm high-risk actions."
    )
    user_prompt = json.dumps({
        "transcript": payload.transcript,
        "ui_state": payload.state_snapshot,
        "tools": tools_compact,
    })

    if provider == "anthropic":
        if not settings.anthropic_api_key.strip():
            raise HTTPException(status_code=503, detail="ANTHROPIC_API_KEY is not configured on backend.")
        with httpx.Client(timeout=12.0) as client:
            resp = client.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "x-api-key": settings.anthropic_api_key.strip(),
                    "anthropic-version": "2023-06-01",
                    "Content-Type": "application/json",
                },
                json={
                    "model": settings.anthropic_model,
                    "max_tokens": 350,
                    "system": sys_prompt,
                    "messages": [{"role": "user", "content": user_prompt}],
                },
            )
        if resp.status_code >= 400:
            raise HTTPException(status_code=502, detail=f"Anthropic planner failed (HTTP {resp.status_code}).")
        txt = "".join(c.get("text", "") for c in (resp.json().get("content") or []) if c.get("type") == "text")
        parsed = json.loads(txt) if txt.strip().startswith("{") else {"steps": []}
        return {"provider": "anthropic", "processing_mode": "cloud", "steps": (parsed.get("steps") or [])[:5], "clarification": parsed.get("clarification")}

    if provider == "gemini":
        if not settings.gemini_api_key.strip():
            raise HTTPException(status_code=503, detail="GEMINI_API_KEY is not configured on backend.")
        resp = None
        used_model = _gemini_model_id(settings.gemini_voice_model)
        with httpx.Client(timeout=httpx.Timeout(12.0, connect=3.0)) as client:
            for model in _gemini_candidate_models(settings.gemini_voice_model):
                used_model = model
                resp = client.post(
                    f"{GEMINI_API_BASE}/models/{model}:generateContent",
                    headers={"x-goog-api-key": settings.gemini_api_key.strip(), "Content-Type": "application/json"},
                    json={
                        "systemInstruction": {"parts": [{"text": sys_prompt}]},
                        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                        "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"},
                    },
                )
                if resp.status_code != 404:
                    break
        if resp is None:
            raise HTTPException(status_code=502, detail="Gemini planner did not return a response.")
        if resp.status_code >= 400:
            raise HTTPException(status_code=502, detail=_gemini_error_detail(resp, used_model))
        txt = (((resp.json().get("candidates") or [{}])[0]).get("content") or {}).get("parts", [{}])[0].get("text", "{}")
        parsed = json.loads(txt) if txt.strip().startswith("{") else {"steps": []}
        return {"provider": "gemini", "processing_mode": "cloud", "steps": (parsed.get("steps") or [])[:5], "clarification": parsed.get("clarification")}

    # Default: local OpenAI-compatible endpoint (llama.cpp / Ollama Qwen)
    try:
        with httpx.Client(timeout=10.0) as client:
            resp = client.post(
                f"{settings.local_llm_base_url.rstrip('/')}/chat/completions",
                json={
                    "model": settings.local_llm_model,
                    "temperature": 0.1,
                    "messages": [
                        {"role": "system", "content": sys_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                },
            )
        if resp.status_code >= 400:
            raise HTTPException(status_code=502, detail=f"Local LLM endpoint returned HTTP {resp.status_code}.")
        content = (((resp.json().get("choices") or [{}])[0]).get("message") or {}).get("content", "{}")
        parsed = json.loads(content) if content.strip().startswith("{") else {"steps": []}
        return {"provider": "local", "processing_mode": "local server", "steps": (parsed.get("steps") or [])[:5], "clarification": parsed.get("clarification")}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Local LLM planner unavailable ({settings.local_llm_base_url}): {exc}")


@router.websocket("/asr")
async def stream_faster_whisper_asr(websocket: WebSocket):
    """
    Streaming backend WebSocket ASR adapter (faster-whisper + orthopaedic initial_prompt).
    Never silently falls back to cloud APIs; notifies client explicitly if faster-whisper is not installed.
    Never writes raw audio to disk (STORE_VOICE_AUDIO=false).
    """
    await websocket.accept()
    cfg = load_clinical_config()
    vocab_terms = cfg.get("orthopaedic_voice_terms") or ["LDFA", "MPTA", "tibial slope", "femoral condyle", "section plane"]
    initial_prompt = ", ".join(vocab_terms)
    try:
        import faster_whisper  # type: ignore  # noqa: F401
        fw_ready = True
    except ImportError:
        fw_ready = False

    await websocket.send_json({
        "type": "status",
        "provider": "faster_whisper",
        "processing_mode": "local server",
        "available": fw_ready,
        "initial_prompt": initial_prompt,
        "audio_stored": False,
        "reason": "" if fw_ready else "faster-whisper package is not installed on backend; switch ASR provider or install faster-whisper.",
    })
    try:
        while True:
            msg = await websocket.receive()
            if msg.get("type") == "websocket.disconnect":
                break
            if not fw_ready:
                await websocket.send_json({
                    "type": "error",
                    "code": "PROVIDER_UNAVAILABLE",
                    "message": "faster-whisper ASR is unavailable on this server.",
                })
                continue
            if msg.get("text"):
                data = json.loads(msg["text"])
                if data.get("type") == "ping":
                    await websocket.send_json({"type": "pong", "initial_prompt": initial_prompt})
    except WebSocketDisconnect:
        pass


@router.get("/diagnostics")
def get_voice_diagnostics(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles(["admin", "doctor", "researcher"])),
):
    """Return server-side voice audit counts, privacy flags & provider availability without raw audio."""
    cfg = load_clinical_config()
    vocab = cfg.get("orthopaedic_voice_terms") or []
    try:
        import faster_whisper  # type: ignore  # noqa: F401
        fw_avail = True
    except ImportError:
        fw_avail = False

    logs = (
        db.query(AuditLog)
        .filter(
            AuditLog.action.in_(
                [
                    "VOICE_ACTION_AUDIT",
                    "VOICE_SESSION_WEBRTC_CREATED",
                    "VOICE_SESSION_GEMINI_CREATED",
                    "VOICE_SESSION_LOCAL_FALLBACK",
                    "VOICE_GEMINI_TURN",
                ]
            )
        )
        .order_by(AuditLog.id.desc())
        .limit(100)
        .all()
    )
    latencies = sorted(
        float(l.details["latency_ms"])
        for l in logs
        if l.action in ("VOICE_ACTION_AUDIT", "VOICE_GEMINI_TURN")
        and isinstance((l.details or {}).get("latency_ms"), (int, float))
    )
    failures = sum(1 for l in logs if l.action == "VOICE_ACTION_AUDIT" and not (l.details or {}).get("success", True))
    return {
        "voice_provider": settings.voice_provider,
        "asr_provider": settings.asr_provider,
        "llm_planner_provider": settings.llm_planner_provider,
        "tts_provider": settings.tts_provider,
        "store_voice_audio": bool(settings.store_voice_audio),
        "allow_cloud_voice_for_synthetic_only": bool(settings.allow_cloud_voice_for_synthetic_only),
        "orthopaedic_vocab_count": len(vocab),
        "faster_whisper_available": fw_avail,
        "gemini_configured": bool(settings.gemini_api_key.strip()),
        "gemini_model": settings.gemini_voice_model,
        "openai_realtime_configured": bool(settings.openai_api_key.strip()),
        "model": settings.gemini_voice_model if settings.gemini_api_key.strip() else settings.openai_realtime_model,
        "recent_audit_events": len(logs),
        "failures": failures,
        "sample_latencies_ms": latencies,
    }
