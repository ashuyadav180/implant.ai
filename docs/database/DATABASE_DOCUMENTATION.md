# Database Documentation

Schema defined in `backend/app/models/entities.py` using SQLAlchemy 2.0 ORM.

## Core Relationships
- `users` <-> `user_roles` <-> `roles` (`admin`, `doctor`, `researcher`)
- `research_subjects` -> `imaging_studies` -> (`imaging_files`, `image_annotations`, `reconstructions`)
- `reconstructions` -> (`mesh_assets`, `anatomical_landmarks`, `measurements`)
- `implant_manufacturers` -> `implant_catalogues` -> `implant_components` -> `implant_comparisons`
- `research_subjects` -> `movement_sessions` -> `movement_measurements`
- `research_subjects` -> (`recovery_observations`, `research_predictions`, `report_exports`)
- `model_registry` -> `model_evaluations`, plus `datasets` -> `dataset_versions`, `validation_runs`, `doctor_reviews`, `audit_logs`, `processing_jobs`.
