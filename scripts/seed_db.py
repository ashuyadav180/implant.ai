"""Deterministic database reset & demo seed CLI for OrthoIntelligence AI."""
import argparse
import os
from pathlib import Path
import sys

ROOT_DIR = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import settings
from app.database import Base, SessionLocal, engine
from app.services.seed import reset_and_seed, seed_database


def main():
    parser = argparse.ArgumentParser(description="Seed or reset the OrthoIntelligence AI database.")
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Drop and recreate schema (SQLite/PostgreSQL) or wipe rows cleanly, then seed deterministic synthetic demo data.",
    )
    args = parser.parse_args()

    if settings.app_env == "production":
        print("Refusing to seed synthetic demo data while APP_ENV=production.", file=sys.stderr)
        sys.exit(1)

    settings.ensure_directories()
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        if args.reset:
            reset_and_seed(db)
            print("Database reset and deterministic demo seed completed.")
        else:
            seed_database(db)
            print("Demo seed verified (existing rows preserved).")
        if not (os.getenv("DEMO_DOCTOR_PASSWORD") and os.getenv("DEMO_RESEARCHER_PASSWORD") and os.getenv("DEMO_ADMIN_PASSWORD")):
            print("Note: Set DEMO_DOCTOR_PASSWORD, DEMO_RESEARCHER_PASSWORD, DEMO_ADMIN_PASSWORD in .env for fixed local demo logins.")
    finally:
        db.close()


if __name__ == "__main__":
    main()
