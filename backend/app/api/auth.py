"""Authentication, registration, refresh token, rate limiting, and user profile endpoints."""
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import Role, User, UserRole
from app.schemas.schemas import LoginRequest, RefreshRequest, RegisterRequest, TokenResponse, UserOut
from app.security.auth import (
    check_login_rate_limit,
    create_access_token,
    create_refresh_token,
    decode_token,
    get_current_user,
    get_user_roles,
    hash_password,
    record_audit_log,
    validate_password_policy,
    verify_password,
)


router = APIRouter(prefix="/api/auth", tags=["auth"])


def _user_out(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        title=user.title,
        initials=user.initials,
        roles=get_user_roles(user),
        is_active=user.is_active,
    )


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, db: Session = Depends(get_db)):
    validate_password_policy(payload.password)
    existing = db.query(User).filter(User.email == payload.email.lower()).first()
    if existing:
        raise HTTPException(status_code=400, detail="Email is already registered.")

    allowed_self_roles = {"researcher", "doctor"}
    role_name = payload.role.lower() if payload.role.lower() in allowed_self_roles else "researcher"
    role = db.query(Role).filter(Role.name == role_name).first()
    if not role:
        role = Role(name=role_name, description="Auto-created role")
        db.add(role)
        db.flush()

    parts = [p for p in payload.full_name.strip().split() if p]
    initials = "".join(p[0].upper() for p in parts[:2]) or "OI"

    user = User(
        email=payload.email.lower(),
        full_name=payload.full_name.strip(),
        title=payload.title.strip() or "Orthopaedic Researcher",
        initials=initials,
        hashed_password=hash_password(payload.password),
        is_active=True,
    )
    db.add(user)
    db.flush()
    db.add(UserRole(user_id=user.id, role_id=role.id))
    db.commit()
    db.refresh(user)

    roles = get_user_roles(user)
    access_token = create_access_token(user.id, user.email, roles)
    refresh_token = create_refresh_token(user.id, user.email)
    record_audit_log(db, user, "USER_REGISTER", "user", user.id, {"role": role_name})
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=settings.access_token_expire_minutes * 60,
        user=_user_out(user),
    )


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    client_ip = request.client.host if request.client else "unknown"
    email_key = payload.email.strip().lower()
    check_login_rate_limit(f"{client_ip}:{email_key}")

    user = db.query(User).filter(User.email == email_key).first()
    now = datetime.now(timezone.utc)

    if user and user.locked_until:
        locked_until = user.locked_until
        if locked_until.tzinfo is None:
            locked_until = locked_until.replace(tzinfo=timezone.utc)
        if locked_until > now:
            raise HTTPException(
                status_code=423,
                detail="Account temporarily locked due to repeated failed login attempts. Try again later.",
            )

    if not user or not verify_password(payload.password, user.hashed_password):
        if user:
            user.failed_login_attempts = (user.failed_login_attempts or 0) + 1
            if user.failed_login_attempts >= settings.account_lockout_threshold:
                user.locked_until = now + timedelta(minutes=settings.account_lockout_minutes)
            db.commit()
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account is disabled.")

    user.failed_login_attempts = 0
    user.locked_until = None
    db.commit()

    roles = get_user_roles(user)
    access_token = create_access_token(user.id, user.email, roles)
    refresh_token = create_refresh_token(user.id, user.email)
    record_audit_log(db, user, "USER_LOGIN", "user", user.id)
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=settings.access_token_expire_minutes * 60,
        user=_user_out(user),
    )


@router.post("/refresh", response_model=TokenResponse)
def refresh_tokens(payload: RefreshRequest, db: Session = Depends(get_db)):
    decoded = decode_token(payload.refresh_token, expected_type="refresh")
    user_id = int(decoded.get("sub"))
    user = db.query(User).filter(User.id == user_id, User.is_active.is_(True)).first()
    if not user:
        raise HTTPException(status_code=401, detail="User account inactive or missing.")

    roles = get_user_roles(user)
    access_token = create_access_token(user.id, user.email, roles)
    refresh_token = create_refresh_token(user.id, user.email)
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=settings.access_token_expire_minutes * 60,
        user=_user_out(user),
    )


@router.post("/workspace-session", response_model=TokenResponse)
def init_workspace_session(db: Session = Depends(get_db)):
    """Passwordless local research workspace session bootstrap (disabled in production)."""
    if settings.app_env not in {"development", "demo", "test"}:
        raise HTTPException(
            status_code=403,
            detail="Automatic workspace session is disabled outside development/demo environments.",
        )

    user = (
        db.query(User).filter(User.email == "dr.vance@orthointel.org", User.is_active.is_(True)).first()
        or db.query(User).filter(User.is_active.is_(True)).order_by(User.id.asc()).first()
    )
    if not user:
        raise HTTPException(status_code=404, detail="No active workspace user available.")

    roles = get_user_roles(user)
    access_token = create_access_token(user.id, user.email, roles)
    refresh_token = create_refresh_token(user.id, user.email)
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=settings.access_token_expire_minutes * 60,
        user=_user_out(user),
    )


@router.get("/me", response_model=UserOut)
def me(current_user: User = Depends(get_current_user)):
    return _user_out(current_user)
