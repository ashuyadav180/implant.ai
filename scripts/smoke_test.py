"""Smoke test script: starts FastAPI + Vite dev/preview or checks running endpoints and visits every workspace route."""
import argparse
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request


def wait_for_url(url: str, timeout_sec: int = 30) -> bool:
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as resp:
                if resp.status < 500:
                    return True
        except Exception:
            time.sleep(0.5)
    return False


def main():
    parser = argparse.ArgumentParser(description="OrthoIntelligence AI stack smoke test")
    parser.add_argument("--backend-port", type=int, default=8011)
    parser.add_argument("--frontend-port", type=int, default=4173)
    args = parser.parse_args()

    root = Path(__file__).resolve().parents[1]
    backend_dir = root / "backend"
    frontend_dir = root / "frontend"
    python_exe = backend_dir / ".venv" / "Scripts" / "python.exe"
    if not python_exe.exists():
        python_exe = Path(sys.executable)

    tmp_db = Path(tempfile.gettempdir()) / f"orthointel_smoke_{secrets.token_hex(4)}.db"
    smoke_pw = "SmokeTest_" + secrets.token_hex(6) + "A1!"
    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite:///{tmp_db.as_posix()}"
    env["APP_ENV"] = "demo"
    env["SECRET_KEY"] = "smoke-test-secret-key-" + secrets.token_hex(12)
    env["DEMO_DOCTOR_PASSWORD"] = smoke_pw
    env["DEMO_RESEARCHER_PASSWORD"] = smoke_pw
    env["DEMO_ADMIN_PASSWORD"] = smoke_pw

    be_proc = None
    fe_proc = None
    try:
        be_proc = subprocess.Popen(
            [str(python_exe), "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(args.backend_port)],
            cwd=str(backend_dir),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        if not wait_for_url(f"http://127.0.0.1:{args.backend_port}/health", timeout_sec=35):
            raise RuntimeError("Backend did not become healthy in time.")

        # Verify key API endpoints
        import httpx
        client = httpx.Client(base_url=f"http://127.0.0.1:{args.backend_port}", timeout=10.0)
        assert client.get("/health").status_code == 200
        login = client.post("/api/auth/login", json={"email": "dr.vance@orthointel.org", "password": smoke_pw})
        assert login.status_code == 200, f"Login failed: {login.text}"
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
        for ep in [
            "/api/dashboard/summary",
            "/api/subjects",
            "/api/models",
            "/api/datasets",
            "/api/validation/runs",
            "/api/implants/catalogue",
        ]:
            r = client.get(ep, headers=headers)
            assert r.status_code == 200, f"Smoke GET {ep} failed: {r.status_code}"

        # Start built Vite preview and check index & SPA routes
        npm_cmd = "npm.cmd" if os.name == "nt" else "npm"
        fe_proc = subprocess.Popen(
            [npm_cmd, "run", "preview", "--", "--host", "127.0.0.1", "--port", str(args.frontend_port), "--strictPort"],
            cwd=str(frontend_dir),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        if not wait_for_url(f"http://127.0.0.1:{args.frontend_port}/", timeout_sec=25):
            raise RuntimeError("Frontend preview server did not start in time.")

        for route in ["/", "/xray-3d", "/implants", "/movement", "/recovery", "/models"]:
            with urllib.request.urlopen(f"http://127.0.0.1:{args.frontend_port}{route}", timeout=5) as resp:
                html = resp.read().decode("utf-8", errors="ignore")
                assert resp.status == 200
                assert "OrthoIntelligence" in html

        print("Smoke test passed: backend health, auth, API endpoints, and all frontend routes responded 200.")
    finally:
        for p in (fe_proc, be_proc):
            if p and p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    p.kill()
        if tmp_db.exists():
            try:
                tmp_db.unlink()
            except OSError:
                pass


if __name__ == "__main__":
    main()
