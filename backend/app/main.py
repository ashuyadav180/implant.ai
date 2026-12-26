"""OrthoIntelligence AI FastAPI application entry point."""
from contextlib import asynccontextmanager
import logging
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import anatomy, auth, governance, imaging, implants, interop, movement, reconstruction, recovery, subjects, suggestions, surgical_studio, voice, xray_intelligence
from app.config import settings
from app.database import Base, SessionLocal, engine, sync_sqlite_missing_columns
from app.services.seed import seed_database

logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("orthointelligence")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings.validate_production()
    settings.ensure_directories()
    Base.metadata.create_all(bind=engine)
    sync_sqlite_missing_columns()
    db = SessionLocal()
    try:
        if settings.app_env in {"development", "demo"}:
            seed_database(db)
    finally:
        db.close()
    logger.info("OrthoIntelligence API started (env=%s)", settings.app_env)
    yield


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description="OrthoIntelligence AI — Research-grade orthopaedic AI platform (Prototype · Clinician review required).",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": {"code": exc.status_code, "message": exc.detail},
            "detail": exc.detail,
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={
            "error": {"code": 500, "message": "An unexpected internal server error occurred."},
            "detail": "An unexpected internal server error occurred.",
        },
    )


app.include_router(auth.router)
app.include_router(subjects.router)
app.include_router(imaging.router)
app.include_router(reconstruction.router)
app.include_router(anatomy.router)
app.include_router(implants.router)
app.include_router(movement.router)
app.include_router(recovery.router)
app.include_router(governance.router)
app.include_router(suggestions.router)
app.include_router(interop.router)
app.include_router(voice.router)
app.include_router(xray_intelligence.router)
app.include_router(surgical_studio.router)


def _health_payload():
    return {
        "status": "ok",
        "app": settings.app_name,
        "version": settings.app_version,
        "env": settings.app_env,
        "research_prototype_mode": settings.research_prototype_mode,
        "database_backend": "postgresql" if "postgresql" in settings.database_url else "sqlite",
    }


@app.get("/health")
def root_health_check():
    return _health_payload()


@app.get("/api/health")
def health_check():
    return _health_payload()
