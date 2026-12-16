from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All configuration comes from environment variables / backend/.env."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "Loksha API"
    version: str = "0.1.0"
    debug: bool = True
    database_url: str = "sqlite:///./loksha.db"
    cors_origins: list[str] = ["http://localhost:5000", "http://127.0.0.1:5000"]
    jwt_secret: str = "dev-only-insecure-jwt-secret-change-in-prod"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 60 * 24 * 7
    otp_dev_mode: bool = True
    otp_dev_code: str = "123456"
    tau: float = 0.6
    delta: float = 0.15


settings = Settings()
