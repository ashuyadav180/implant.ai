# System Architecture Document

## Overview
OrthoIntelligence AI is structured as a modular monolith:
1. **Frontend (`frontend/`)**: React 19 + Vite + pure CSS design system + Three.js 3D viewport + Recharts longitudinal charts + MediaPipe Pose Landmarker browser integration.
2. **API Gateway (`backend/app/`)**: FastAPI REST service with JWT authentication, RBAC (`admin`, `doctor`, `researcher`), file validation, background `ProcessingJob` execution, SQLAlchemy ORM, and audit logging.
3. **AI Services (`ai_services/`)**: Independent Python packages for QC, preprocessing, 2D-to-3D SSM reconstruction, deterministic 3D geometry, implant matching, movement kinematics, and recovery forecasting.
4. **Database**: PostgreSQL 16 in Docker/production (`docker-compose.yml`), with SQLite local development fallback when PostgreSQL is not running.
