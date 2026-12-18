# Maintenance and Versioning Plan

1. **Model Versioning:** Every entry in `model_registry` uses `MODEL_ID` + semantic version + checksum. Previous reconstruction/prediction records retain the exact `model_version` string that produced them.
2. **Catalogue Versioning:** Implant updates create a new `ImplantCatalogue` version (`catalogue_version`) rather than overwriting historical sizing records.
3. **Database Migrations:** Schema changes are managed with SQLAlchemy/Alembic (`backend/alembic/`).
4. **Backup & Retention:** Back up PostgreSQL (`pg_dump`) and `storage/` volumes before upgrades; de-identified research records follow institutional retention policies.
