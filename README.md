# OrthoIntelligence AI

> **Research Prototype · Not a Medical Device.** All anatomical reconstructions, measurements, implant comparisons, movement estimates, and longitudinal recovery curves are decision-support research prototypes fitted on synthetic demonstration data and require qualified clinician review.

Integrated orthopaedic knee research platform featuring a **React 19 + Vite + Three.js** frontend, a **FastAPI + SQLAlchemy + Alembic** backend, and modular `ai_services/` pipelines (2D-to-3D SSM reconstruction, deterministic vector geometry, weighted implant dimensional matching, webcam/video pose angle analysis, and longitudinal recovery analytics).

## Quick Start (Local Development / Demo)

### 1. Configure Environment
Copy `.env.example` to `.env` and set your own local `SECRET_KEY` and (for `development`/`demo` seeding) `DEMO_DOCTOR_PASSWORD`, `DEMO_RESEARCHER_PASSWORD`, and `DEMO_ADMIN_PASSWORD`:
```powershell
Copy-Item .env.example .env
```

### 2. Initialize Schema & Seed Demo Database
```powershell
cd d:\implant.ai\backend
.\.venv\Scripts\python.exe -m alembic upgrade head
cd d:\implant.ai
.\backend\.venv\Scripts\python.exe .\scripts\seed_db.py --reset
```
On `development` or `demo` startup, if `DEMO_*_PASSWORD` environment variables are set, accounts are seeded for:
- **Doctor / Clinician:** `dr.vance@orthointel.org`
- **Researcher:** `researcher@orthointel.org`
- **Admin:** `admin@orthointel.org`

If `DEMO_*_PASSWORD` is left blank, `seed_db.py` generates strong ephemeral passwords for local testing (or you may create an account via `/register`). Never commit real passwords or secrets to version control.

### 3. Start the FastAPI Backend
```powershell
cd d:\implant.ai\backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

### 4. Start the React + Vite Frontend
```powershell
cd d:\implant.ai\frontend
npm run dev
```
Open `http://localhost:5173` and sign in with your configured credentials or register a new account.

### 5. Docker Compose (PostgreSQL + Backend + Frontend)
```powershell
docker compose up --build
```
