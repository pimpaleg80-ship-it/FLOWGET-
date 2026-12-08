"""Application configuration loaded from environment variables."""

import os
from functools import lru_cache
from pathlib import Path
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

_BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Runtime settings for the FLUXGET chatbot service."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    gemini_embedding_model: str = "text-embedding-004"
    gemini_timeout_seconds: float = 25.0

    admin_api_key: str = ""
    upstash_redis_rest_url: str = ""
    upstash_redis_rest_token: str = ""

    root_website_url: str = "https://flowget.vercel.app/"
    allowed_crawl_domains: str = "flowget.vercel.app"
    whatsapp_number: str = "919322616210"
    support_email: str = "hqfluxora@gmail.com"

    cors_origins: str = (
        "https://flowget.vercel.app,"
        "http://localhost:5173,"
        "http://127.0.0.1:5173,"
        "http://localhost:3000"
    )

    db_path: str = "data/chatbot.db"
    knowledge_seed_path: str = str(_BASE_DIR / "knowledge.md")
    max_crawl_pages: int = Field(default=25, ge=1, le=100)
    max_message_length: int = Field(default=1000, ge=100, le=4000)
    rate_limit_per_minute: int = Field(default=30, ge=1, le=600)

    def cors_origin_list(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]

    def allowed_domain_list(self) -> list[str]:
        return [d.strip().lower() for d in self.allowed_crawl_domains.split(",") if d.strip()]

    def resolved_db_path(self) -> Path:
        if os.environ.get("VERCEL") and self.db_path == "data/chatbot.db":
            return Path("/tmp/chatbot.db")
        p = Path(self.db_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        return p


@lru_cache
def get_settings() -> Settings:
    return Settings()
