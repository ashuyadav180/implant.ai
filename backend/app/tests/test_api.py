"""API integration, RBAC security, and end-to-end workflow tests."""
import os
from pathlib import Path
import secrets
import sys
import tempfile
from fastapi.testclient import TestClient

_TEST_DB_PATH = Path(tempfile.gettempdir()) / f"orthointel_test_{secrets.token_hex(4)}.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ["APP_ENV"] = "test"

BACKEND_DIR = Path(__file__).resolve().parents[2]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import Base, SessionLocal, engine
from app.main import app
from app.services.seed import reset_and_seed


def test_full_api_workflow():
    ephemeral_pw = "TestRun_" + secrets.token_hex(6) + "A1!"
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        reset_and_seed(
            db,
            demo_passwords={
                "doctor": ephemeral_pw,
                "researcher": ephemeral_pw,
                "admin": ephemeral_pw,
            },
        )
    finally:
        db.close()

    with TestClient(app) as client:
        h = client.get("/api/health")
        assert h.status_code == 200
        assert h.json()["status"] == "ok"

        assert client.get("/api/subjects").status_code == 401

        login_res = client.post(
            "/api/auth/login",
            json={"email": "dr.vance@orthointel.org", "password": ephemeral_pw},
        )
        assert login_res.status_code == 200
        token = login_res.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        dash = client.get("/api/dashboard/summary", headers=headers)
        assert dash.status_code == 200
        subjects = client.get("/api/subjects", headers=headers).json()
        assert len(subjects) >= 3
        subj_id = subjects[0]["id"]

        recon = client.get(f"/api/reconstruction/subject/{subj_id}/latest", headers=headers)
        assert recon.status_code == 200
        recon_data = recon.json()
        assert len(recon_data["meshes"]) >= 3

        femur_mesh = client.get(f"/api/reconstruction/{recon_data['id']}/mesh/femur", headers=headers)
        assert femur_mesh.status_code == 200
        assert len(femur_mesh.json()["vertices"]) > 100

        patella_stl = client.get(f"/api/reconstruction/{recon_data['id']}/mesh/patella?format=stl", headers=headers)
        assert patella_stl.status_code == 200
        assert "solid patella" in patella_stl.text

        ct_val = client.post(f"/api/reconstruction/{recon_data['id']}/ct-validate", headers=headers)
        assert ct_val.status_code == 200
        assert "surface_rmse_mm" in ct_val.json()["surface_registration_metrics"]

        match = client.post("/api/implants/match", json={"subject_id": subj_id, "component_type": "Femoral CR"}, headers=headers)
        assert match.status_code == 200
        top = match.json()["candidates"][0]
        assert top["fit_label"] == "Closest match"
        assert "Tibia" not in top["dimension_diffs"]
        assert "Depth" in top["dimension_diffs"] and "Width" in top["dimension_diffs"]

        match_tib = client.post("/api/implants/match", json={"subject_id": subj_id, "component_type": "Tibial Baseplate"}, headers=headers)
        assert match_tib.status_code == 200
        top_tib = match_tib.json()["candidates"][0]
        assert "Tibia" in top_tib["dimension_diffs"]
        assert "Depth" not in top_tib["dimension_diffs"]

        dec = client.post(
            "/api/implants/decision",
            json={
                "subject_id": subj_id,
                "component_id": top["component_id"],
                "decision": "Reviewed",
                "reviewer_notes": "Clinician dimensional review recorded.",
            },
            headers=headers,
        )
        assert dec.status_code == 200
        assert dec.json()["reviewer_role"] == "doctor"

        mov = client.post(
            "/api/movement/analyse",
            json={
                "subject_id": subj_id,
                "session_label": "Pytest Flexion",
                "angles_deg": [10, 45, 95, 118, 90, 40, 8, 50, 102, 119, 85, 35, 6],
                "save_to_recovery": False,
            },
            headers=headers,
        )
        assert mov.status_code == 201
        assert mov.json()["analysis"]["completed_reps"] >= 2

        rec = client.post("/api/recovery/predict", json={"subject_id": subj_id, "target_week": 12}, headers=headers)
        assert rec.status_code == 200
        assert rec.json()["latest_prediction"]["predicted_rom_deg"] > 100.0

        assert client.get("/api/models", headers=headers).status_code == 200
        ds_res = client.get("/api/models/OI-RECON-001/datasheet", headers=headers)
        assert ds_res.status_code == 200
        assert "A_identification" in ds_res.json()["sections"]
        assert client.get("/api/datasets", headers=headers).status_code == 200
        assert client.post("/api/validation/run", json={"module": "All"}, headers=headers).status_code == 200
        assert client.get(f"/api/implants/history/{subj_id}", headers=headers).status_code == 200
        rep = client.post("/api/reports/export", json={"subject_id": subj_id}, headers=headers)
        assert rep.status_code == 200
        assert "disclaimer" in rep.json()["report"]

        # RBAC: doctor cannot update admin user roles
        rbac_res = client.put(
            "/api/admin/users/1/role",
            json={"role": "admin", "is_active": True},
            headers=headers,
        )
        assert rbac_res.status_code == 403
