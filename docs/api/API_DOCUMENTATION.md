# API Documentation

Interactive OpenAPI/Swagger documentation is available at `http://127.0.0.1:8000/docs` when the FastAPI server is running.

- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`
- `GET /api/dashboard/summary`, `GET /api/subjects`, `POST /api/subjects`, `GET /api/subjects/{id}`
- `POST /api/imaging/upload`, `GET /api/imaging/{study_id}`, `GET /api/imaging/file/{file_id}`
- `POST /api/reconstruction/{study_id}/run`, `GET /api/jobs/{job_uid}`, `GET /api/reconstruction/{recon_id}`, `GET /api/reconstruction/subject/{subject_id}/latest`, `GET /api/reconstruction/{recon_id}/mesh/{bone_name}?format=json|obj|stl`
- `POST /api/anatomy/{recon_id}/analyse`, `GET /api/anatomy/{recon_id}/measurements`, `PUT /api/anatomy/landmarks/{landmark_id}`
- `GET /api/implants/catalogue`, `POST /api/implants/catalogue`, `POST /api/implants/match`, `POST /api/implants/decision`, `GET /api/implants/history/{subject_id}`
- `GET /api/movement/{subject_id}`, `POST /api/movement/analyse`, `POST /api/movement/upload-video`
- `GET /api/recovery/{subject_id}/trends`, `POST /api/recovery/observations`, `POST /api/recovery/predict`
- `GET /api/models`, `GET /api/models/{model_id}/datasheet`, `GET /api/datasets`, `GET /api/validation/runs`, `POST /api/validation/run`, `POST /api/reviews`, `POST /api/reports/export`, `GET /api/admin/users`, `GET /api/admin/audit-logs`
