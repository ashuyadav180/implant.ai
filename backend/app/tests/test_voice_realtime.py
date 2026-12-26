"""OrthoVoice 2.0 backend tests: Realtime session minting, secret isolation, RBAC execution, & audit."""
import json
import os
from pathlib import Path
import secrets
import sys
import tempfile
from fastapi.testclient import TestClient

_TEST_DB_PATH = Path(tempfile.gettempdir()) / f"orthointel_voice_{secrets.token_hex(4)}.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ["APP_ENV"] = "test"

BACKEND_DIR = Path(__file__).resolve().parents[2]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.api import voice as voice_api
from app.config import settings
from app.database import Base, SessionLocal, engine
from app.main import app
from app.models import AuditLog
from app.services.seed import reset_and_seed


def _setup_client():
    pw = "VoiceTest_" + secrets.token_hex(6) + "A1!"
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        reset_and_seed(db, demo_passwords={"doctor": pw, "researcher": pw, "admin": pw})
    finally:
        db.close()
    return pw


def test_realtime_session_fallback_and_secret_isolation(monkeypatch):
    pw = _setup_client()
    with TestClient(app) as client:
        doc_login = client.post("/api/auth/login", json={"email": "dr.vance@orthointel.org", "password": pw})
        assert doc_login.status_code == 200
        doc_headers = {"Authorization": f"Bearer {doc_login.json()['access_token']}"}

        # 1. Without OPENAI_API_KEY or GEMINI_API_KEY configured, returns honest local_fallback
        monkeypatch.setattr(settings, "voice_provider", "auto")
        monkeypatch.setattr(settings, "gemini_api_key", "")
        monkeypatch.setattr(settings, "openai_api_key", "")
        res_fb = client.post(
            "/api/voice/realtime/session",
            json={"current_page": "xray3d", "knee_side": "left", "tools": [{"type": "function", "name": "camera_preset"}]},
            headers=doc_headers,
        )
        assert res_fb.status_code == 200
        fb_data = res_fb.json()
        assert fb_data["transport"] == "local_fallback"
        assert "not configured" in fb_data["fallback_reason"]
        assert "client_secret" not in fb_data

        # 1b. With GEMINI_API_KEY configured, returns gemini_direct without exposing key
        monkeypatch.setattr(settings, "gemini_api_key", "AQ.mock-secret-never-expose")
        monkeypatch.setattr(settings, "voice_provider", "gemini")
        res_gm = client.post(
            "/api/voice/realtime/session",
            json={"current_page": "xray3d", "knee_side": "left", "tools": []},
            headers=doc_headers,
        )
        assert res_gm.status_code == 200
        gm_data = res_gm.json()
        assert gm_data["transport"] == "gemini_direct"
        assert gm_data["provider"] == "gemini"
        assert "AQ.mock-secret" not in json.dumps(gm_data)

        # 1c. Test /api/voice/gemini/turn maps audio/text via mocked Gemini REST API to function_calls
        captured_gm = {}

        class _FakeGmResp:
            status_code = 200

            def json(self):
                return {
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {"functionCall": {"id": "call_1", "name": "set_view_preset", "args": {"preset": "lat"}}},
                                    {"functionCall": {"id": "call_2", "name": "set_bone_visibility", "args": {"bone": "fibula", "visible": False}}},
                                    {"functionCall": {"id": "call_bad", "name": "invent_a_diagnosis", "args": {}}},
                                    {"text": "Switched to lateral view and hid fibula."},
                                ]
                            }
                        }
                    ]
                }

        class _FakeGmClient:
            def __init__(self, timeout=18.0):
                self.timeout = timeout

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

            def post(self, url, headers=None, json=None):
                captured_gm["url"] = url
                captured_gm["headers"] = headers
                captured_gm["json"] = json
                return _FakeGmResp()

        monkeypatch.setattr(voice_api.httpx, "Client", _FakeGmClient)
        gm_turn = client.post(
            "/api/voice/gemini/turn",
            json={
                "session_id": "sess_gm_1",
                "text": "switch to lateral view and hide fibula",
                "context": {"subjectCode": "Subject #0142", "currentPage": "xray3d"},
                "tools": [
                    {"name": "set_view_preset", "description": "View", "parameters": {"type": "object", "properties": {}}},
                    {"name": "set_bone_visibility", "description": "Bone visibility", "parameters": {"type": "object", "properties": {}}},
                ],
            },
            headers=doc_headers,
        )
        assert gm_turn.status_code == 200
        turn_data = gm_turn.json()
        assert captured_gm["headers"]["x-goog-api-key"] == "AQ.mock-secret-never-expose"
        assert len(turn_data["function_calls"]) == 2
        assert turn_data["function_calls"][0]["name"] == "set_view_preset"
        assert all(call["name"] != "invent_a_diagnosis" for call in turn_data["function_calls"])
        assert "AQ.mock-secret" not in json.dumps(turn_data)

        # Reset provider to test OpenAI path cleanly
        monkeypatch.setattr(settings, "gemini_api_key", "")
        monkeypatch.setattr(settings, "voice_provider", "openai")

        # 2. With OPENAI_API_KEY configured, mints ephemeral secret server-side via client_secrets
        captured = {}

        class _FakeResp:
            status_code = 200

            def json(self):
                return {
                    "value": "ek_ephemeral_test_123",
                    "expires_at": 1893456000,
                    "session": {"id": "sess_ov2_test"},
                }

        class _FakeHttpxClient:
            def __init__(self, timeout=10.0):
                self.timeout = timeout

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

            def post(self, url, headers=None, json=None):
                captured["url"] = url
                captured["headers"] = headers
                captured["json"] = json
                return _FakeResp()

        monkeypatch.setattr(settings, "openai_api_key", "sk-permanent-secret-never-expose")
        monkeypatch.setattr(voice_api.httpx, "Client", _FakeHttpxClient)

        res_rt = client.post(
            "/api/voice/realtime/session",
            json={"current_page": "xray3d", "knee_side": "Left Knee", "tools": [{"type": "function", "name": "camera_preset"}]},
            headers=doc_headers,
        )
        assert res_rt.status_code == 200
        rt_data = res_rt.json()
        assert captured["url"] == "https://api.openai.com/v1/realtime/client_secrets"
        assert captured["headers"]["Authorization"] == "Bearer sk-permanent-secret-never-expose"
        assert captured["json"]["session"]["model"] == settings.openai_realtime_model
        assert rt_data["transport"] == "webrtc_realtime"
        assert rt_data["client_secret"] == "ek_ephemeral_test_123"
        assert "sk-permanent-secret-never-expose" not in json.dumps(rt_data)


def test_voice_execute_rbac_confirmation_and_audit():
    pw = _setup_client()
    with TestClient(app) as client:
        doc_login = client.post("/api/auth/login", json={"email": "dr.vance@orthointel.org", "password": pw})
        res_login = client.post("/api/auth/login", json={"email": "researcher@orthointel.org", "password": pw})
        doc_headers = {"Authorization": f"Bearer {doc_login.json()['access_token']}"}
        res_headers = {"Authorization": f"Bearer {res_login.json()['access_token']}"}

        subjects = client.get("/api/subjects", headers=doc_headers).json()
        subj_id = subjects[0]["id"]
        recon = client.get(f"/api/reconstruction/subject/{subj_id}/latest", headers=doc_headers).json()

        # Researcher is blocked (403) from Class C & doctor-only Class B actions
        assert client.post(
            "/api/voice/execute",
            json={
                "execution_id": "exec_r_1",
                "action": "submit_case_review",
                "action_class": "C",
                "params": {"reconstruction_id": recon["id"], "decision": "Reviewed"},
                "confirmed": True,
                "reason": "attempt",
            },
            headers=res_headers,
        ).status_code == 403

        assert client.post(
            "/api/voice/execute",
            json={
                "execution_id": "exec_r_2",
                "action": "update_calibration",
                "action_class": "B",
                "params": {"mm_per_px": 0.2},
                "confirmed": True,
                "reason": "attempt",
            },
            headers=res_headers,
        ).status_code == 403

        # Doctor without explicit confirmation receives 400
        assert client.post(
            "/api/voice/execute",
            json={
                "execution_id": "exec_d_unconf",
                "action": "save_cut_preview",
                "action_class": "B",
                "params": {"reconstruction_id": recon["id"], "femoralCutMm": 9.5},
                "confirmed": False,
                "reason": "",
            },
            headers=doc_headers,
        ).status_code == 400

        # Doctor with confirmation saves illustrative cut preview and creates AuditLog
        save_res = client.post(
            "/api/voice/execute",
            json={
                "execution_id": "exec_d_save",
                "action": "save_cut_preview",
                "action_class": "B",
                "params": {"reconstruction_id": recon["id"], "femoralCutMm": 9.5, "tibialCutMm": 8.0},
                "confirmed": True,
                "reason": "Confirm illustrative depth update",
            },
            headers=doc_headers,
        )
        assert save_res.status_code == 200
        save_json = save_res.json()
        assert save_json["success"] is True
        assert save_json["actual_state"]["status"] == "ILLUSTRATIVE_RESEARCH_PREVIEW_ONLY"
        assert save_json["actual_state"]["femoralCutMm"] == 9.5

        # Doctor cannot flag case without written reason
        assert client.post(
            "/api/voice/execute",
            json={
                "execution_id": "exec_d_flag_noreason",
                "action": "submit_case_review",
                "action_class": "C",
                "params": {"reconstruction_id": recon["id"], "decision": "Flagged"},
                "confirmed": True,
                "reason": "",
            },
            headers=doc_headers,
        ).status_code == 400

        # Telemetry audit & diagnostics endpoints
        audit_res = client.post(
            "/api/voice/audit",
            json={
                "execution_id": "exec_tel_1",
                "action": "camera_preset",
                "action_class": "A",
                "success": True,
                "latency_ms": 42.5,
                "transport": "local_fallback",
                "session_id": "sess_local_1",
            },
            headers=doc_headers,
        )
        assert audit_res.status_code == 200
        assert audit_res.json()["logged"] is True

        diag_res = client.get("/api/voice/diagnostics", headers=doc_headers)
        assert diag_res.status_code == 200
        diag_json = diag_res.json()
        assert 42.5 in diag_json["sample_latencies_ms"]

        db = SessionLocal()
        try:
            audit_rows = db.query(AuditLog).filter(AuditLog.action == "VOICE_SAVE_CUT_PREVIEW").all()
            assert len(audit_rows) >= 1
        finally:
            db.close()


def test_voice_privacy_synthetic_guard_and_cross_page_version():
    pw = _setup_client()
    from app.models import ResearchSubject

    with TestClient(app) as client:
        doc_login = client.post("/api/auth/login", json={"email": "dr.vance@orthointel.org", "password": pw})
        doc_headers = {"Authorization": f"Bearer {doc_login.json()['access_token']}"}
        subjects = client.get("/api/subjects", headers=doc_headers).json()
        subj_id = subjects[0]["id"]

        # Verify implants/match carries identical result_version as reconstruction
        recon = client.get(f"/api/reconstruction/subject/{subj_id}/latest", headers=doc_headers).json()
        imp = client.post("/api/implants/match", json={"subject_id": subj_id}, headers=doc_headers)
        assert imp.status_code == 200
        assert imp.json()["result_version"] == recon["result_version"]

        # Verify STORE_VOICE_AUDIO defaults to False & vocab populated
        diag = client.get("/api/voice/diagnostics", headers=doc_headers).json()
        assert diag["store_voice_audio"] is False
        assert diag["orthopaedic_vocab_count"] >= 20

        # Non-synthetic subject must block cloud voice planner / Gemini turn
        db = SessionLocal()
        try:
            subj_row = db.query(ResearchSubject).filter(ResearchSubject.id == subj_id).first()
            orig_flag = subj_row.is_synthetic
            subj_row.is_synthetic = False
            db.commit()
        finally:
            db.close()

        try:
            plan_blocked = client.post(
                "/api/voice/plan",
                json={"transcript": "show ap view", "subject_id": subj_id, "provider": "gemini", "tools": []},
                headers=doc_headers,
            )
            assert plan_blocked.status_code == 403
            assert "Cloud voice processing is disabled" in plan_blocked.json()["detail"]
        finally:
            db = SessionLocal()
            try:
                subj_row = db.query(ResearchSubject).filter(ResearchSubject.id == subj_id).first()
                subj_row.is_synthetic = orig_flag
                db.commit()
            finally:
                db.close()
