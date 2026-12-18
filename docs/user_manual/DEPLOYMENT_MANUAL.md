# Deployment Manual

## Option A: Local Development (Python + Node)
1. Backend: `cd backend && .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000`
2. Frontend: `cd frontend && npm run dev`

## Option B: Docker Compose (PostgreSQL + Backend + Frontend)
1. Copy `.env.example` to `.env` and set a strong `SECRET_KEY`.
2. Run `docker compose up --build`.
3. Access frontend on `http://localhost:8080` and backend API on `http://localhost:8000/docs`.
