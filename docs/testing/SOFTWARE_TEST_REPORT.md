# Software Test Report

- **Backend Unit & AI Pipeline Suite (`backend/app/tests/test_ai_modules.py`):** Tests `OI-QC-001`, `OI-RECON-001`, surface RMSE/ASSD/HD95 metrics, `OI-IMPLANT-001` ranking, `OI-ANGLE-001` angle/rep extraction, and `OI-REC-001` forecasting.
- **API & RBAC Integration Suite (`backend/app/tests/test_api.py`):** Tests `/api/health`, unauthenticated `401` guard, JWT login, subject/reconstruction/mesh serving, implant matching + approval, movement session analysis, recovery forecasting, model/dataset/validation endpoints, report export, and RBAC `403` enforcement.
- **Frontend Suite (`frontend/src/App.test.jsx`):** Vitest + React Testing Library render verification and Vite production bundle check (`npm run build`).
