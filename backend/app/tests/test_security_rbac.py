"""Phase 4 & 5 security, RBAC, upload validation, review lock/amendment, and auth policy tests."""
import io
import os
from pathlib import Path
import secrets
import sys
import tempfile
from fastapi.testclient import TestClient

_TEST_DB_PATH = Path(tempfile.gettempdir()) / f"orthointel_sec_{secrets.token_hex(4)}.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ["APP_ENV"] = "test"

BACKEND_DIR = Path(__file__).resolve().parents[2]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import Base, SessionLocal, engine
from app.main import app
from app.services.seed import reset_and_seed


def _setup_client_and_passwords():
    pw = "SecTest_" + secrets.token_hex(6) + "A1!"
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        reset_and_seed(db, demo_passwords={"doctor": pw, "researcher": pw, "admin": pw})
    finally:
        db.close()
    return pw


def test_rbac_upload_validation_review_lock_and_auth_policies():
    pw = _setup_client_and_passwords()
    with TestClient(app) as client:
        # 1. Password policy rejects weak password on register
        weak_reg = client.post(
            "/api/auth/register",
            json={
                "email": "weak@orthointel.org",
                "full_name": "Weak User",
                "password": "short",
                "role": "researcher",
            },
        )
        assert weak_reg.status_code in (400, 422)

        # 2. Login as doctor and obtain access + refresh tokens
        doc_login = client.post("/api/auth/login", json={"email": "dr.vance@orthointel.org", "password": pw})
        assert doc_login.status_code == 200
        doc_tokens = doc_login.json()
        assert doc_tokens.get("refresh_token")
        doc_headers = {"Authorization": f"Bearer {doc_tokens['access_token']}"}

        # 3. Refresh token flow returns fresh access token
        ref_res = client.post("/api/auth/refresh", json={"refresh_token": doc_tokens["refresh_token"]})
        assert ref_res.status_code == 200
        assert ref_res.json().get("access_token")

        # 4. Login as researcher and verify 403 on doctor-only & admin-only routes
        res_login = client.post("/api/auth/login", json={"email": "researcher@orthointel.org", "password": pw})
        assert res_login.status_code == 200
        res_headers = {"Authorization": f"Bearer {res_login.json()['access_token']}"}

        subjects = client.get("/api/subjects", headers=res_headers).json()
        subj_id = subjects[0]["id"]
        recon = client.get(f"/api/reconstruction/subject/{subj_id}/latest", headers=res_headers).json()
        lm = recon["landmarks"][0]

        # Researcher cannot invoke doctor-only routes
        assert client.post(
            "/api/reviews",
            json={"target_type": "reconstruction", "target_id": recon["id"], "decision": "Reviewed", "comments": "Attempt"},
            headers=res_headers,
        ).status_code == 403
        assert client.post(
            "/api/implants/decision",
            json={"subject_id": subj_id, "component_id": 1, "decision": "Reviewed", "reviewer_notes": "Attempt"},
            headers=res_headers,
        ).status_code == 403
        assert client.put(
            f"/api/anatomy/landmarks/{lm['id']}",
            json={"x": lm["x"], "y": lm["y"], "z": lm["z"]},
            headers=res_headers,
        ).status_code == 403

        # Researcher cannot invoke admin-only routes
        assert client.get("/api/admin/users", headers=res_headers).status_code == 403
        assert client.get("/api/admin/audit-logs", headers=res_headers).status_code == 403
        assert client.put(
            "/api/admin/users/1/role",
            json={"role": "admin", "is_active": True},
            headers=res_headers,
        ).status_code == 403

        # 5. Strict upload validation rejects disallowed extension and corrupted image content
        bad_ext = client.post(
            "/api/imaging/upload",
            data={"subject_id": str(subj_id)},
            files={
                "ap_file": ("bad.exe", io.BytesIO(b"MZ123"), "application/octet-stream"),
                "lateral_file": ("lat.png", io.BytesIO(b"not-a-png"), "image/png"),
            },
            headers=doc_headers,
        )
        assert bad_ext.status_code == 400

        bad_content = client.post(
            "/api/imaging/upload",
            data={"subject_id": str(subj_id)},
            files={
                "ap_file": ("fake.png", io.BytesIO(b"this is not valid png bytes"), "image/png"),
                "lateral_file": ("fake2.png", io.BytesIO(b"also invalid"), "image/png"),
            },
            headers=doc_headers,
        )
        assert bad_content.status_code == 400

        # 6. Review lock & audited amendment flow
        rev_res = client.post(
            "/api/reviews",
            json={"target_type": "reconstruction", "target_id": recon["id"], "decision": "Reviewed", "comments": "Initial sign-off"},
            headers=doc_headers,
        )
        assert rev_res.status_code in (200, 201)
        recon_after = client.get(f"/api/reconstruction/{recon['id']}", headers=doc_headers).json()
        assert recon_after["is_locked"] is True

        # Editing locked landmark without amendment_reason is rejected (400)
        locked_fail = client.put(
            f"/api/anatomy/landmarks/{lm['id']}",
            json={"x": lm["x"] + 1.0, "y": lm["y"], "z": lm["z"]},
            headers=doc_headers,
        )
        assert locked_fail.status_code == 400

        # Editing locked landmark WITH amendment_reason succeeds and logs amendment
        locked_ok = client.put(
            f"/api/anatomy/landmarks/{lm['id']}",
            json={
                "x": lm["x"] + 1.0,
                "y": lm["y"],
                "z": lm["z"],
                "amendment_reason": "Clinician refined condyle point after second look",
            },
            headers=doc_headers,
        )
        assert locked_ok.status_code == 200
        updated_lm = next(x for x in locked_ok.json()["landmarks"] if x["id"] == lm["id"])
        assert updated_lm["reviewer_status"] == "Corrected"
        assert abs(updated_lm["x"] - (lm["x"] + 1.0)) < 1e-3

        adm_login = client.post("/api/auth/login", json={"email": "admin@orthointel.org", "password": pw})
        assert adm_login.status_code == 200
        adm_headers = {"Authorization": f"Bearer {adm_login.json()['access_token']}"}
        audit_logs = client.get("/api/admin/audit-logs", headers=adm_headers).json()
        assert any(
            l["action"] == "AMEND_LANDMARK" and l.get("details", {}).get("reason") == "Clinician refined condyle point after second look"
            for l in audit_logs
        )

        # 7. Account lockout after repeated failed logins
        for _ in range(5):
            r = client.post("/api/auth/login", json={"email": "researcher@orthointel.org", "password": "WrongPassword!99"})
            assert r.status_code in (401, 423, 429)
        locked_resp = client.post("/api/auth/login", json={"email": "researcher@orthointel.org", "password": pw})
        assert locked_resp.status_code in (423, 429)
