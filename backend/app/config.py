from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


ROOT_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    app_name: str = "OrthoIntelligence AI"
    app_version: str = "0.1.0-research"
    app_env: str = "development"  # development | demo | production
    research_prototype_mode: bool = True
    feature_interop: bool = False
    feature_dicom_viewer: bool = False
    log_level: str = "INFO"

    database_url: str = f"sqlite:///{(ROOT_DIR / 'orthointel_dev.db').as_posix()}"
    secret_key: str = "dev-only-insecure-change-via-env"
    access_token_expire_minutes: int = 60
    refresh_token_expire_minutes: int = 1440

    login_rate_limit_max: int = 10
    login_rate_limit_window_sec: int = 300
    account_lockout_threshold: int = 5
    account_lockout_minutes: int = 15

    # Demo seeding passwords must be supplied via environment variables (.env)
    demo_doctor_password: str = ""
    demo_researcher_password: str = ""
    demo_admin_password: str = ""

    storage_root: Path = ROOT_DIR / "storage"
    data_root: Path = ROOT_DIR / "data"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # OrthoVoice 2.0 Voice AI configuration (backend-only secrets)
    voice_provider: str = "auto"  # auto | gemini | openai | local
    asr_provider: str = "browser_local"  # browser_local | faster_whisper | moonshine | parakeet
    llm_planner_provider: str = "local"  # local | gemini | openai | anthropic
    tts_provider: str = "browser"  # browser | piper
    local_llm_base_url: str = "http://localhost:11434/v1"
    local_llm_model: str = "qwen2.5:7b-instruct"
    anthropic_api_key: str = ""
    anthropic_model: str = "claude-3-5-sonnet-latest"
    store_voice_audio: bool = False
    allow_cloud_voice_for_synthetic_only: bool = True
    gemini_api_key: str = ""
    # A fast model with text, audio input, and function-calling support.
    gemini_voice_model: str = "gemini-3.1-flash-lite"
    openai_api_key: str = ""
    openai_realtime_model: str = "gpt-realtime-2.1"
    openai_realtime_voice: str = "alloy"
    openai_realtime_vad_threshold: float = 0.5
    openai_realtime_silence_ms: int = 350
    openai_realtime_prefix_padding_ms: int = 250

    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def ensure_directories(self) -> None:
        for sub in ("uploads", "meshes", "reports"):
            (self.storage_root / sub).mkdir(parents=True, exist_ok=True)
        for sub in ("raw", "processed", "annotations", "synthetic"):
            (self.data_root / sub).mkdir(parents=True, exist_ok=True)

    def validate_production(self) -> None:
        if self.app_env == "production" and (
            not self.secret_key
            or self.secret_key.startswith("dev-only")
            or "replace-with" in self.secret_key
            or len(self.secret_key) < 24
        ):
            raise RuntimeError("Production mode requires a strong SECRET_KEY (>= 24 chars) via environment variable.")


settings = Settings()
settings.ensure_directories()
