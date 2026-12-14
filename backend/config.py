"""Application configuration loaded from project .env."""

from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent
# Load root .env first, then optional backend/.env without overriding existing process env
load_dotenv(PROJECT_ROOT / ".env", override=False)
load_dotenv(Path(__file__).resolve().parent / ".env", override=False)

DEEPSEEK_API_KEY: str = os.getenv("DEEPSEEK_API_KEY", "").strip()
DEEPSEEK_BASE_URL: str = os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com").strip() or "https://api.deepseek.com"
# Per HANDOFF.md contract, default to deepseek-flash on https://api.deepseek.com
DEEPSEEK_MODEL: str = os.getenv("DEEPSEEK_MODEL", "deepseek-flash").strip() or "deepseek-flash"
DEEPSEEK_TIMEOUT_SECONDS: float = float(os.getenv("DEEPSEEK_TIMEOUT_SECONDS", "60"))

BACKEND_HOST: str = os.getenv("BACKEND_HOST", "127.0.0.1")
BACKEND_PORT: int = int(os.getenv("BACKEND_PORT", "8000"))

_raw_cors = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
CORS_ORIGINS: list[str] = [
    origin.strip().rstrip("/")
    for origin in _raw_cors.split(",")
    if origin.strip().rstrip("/")
]

MAX_UPLOAD_SIZE_BYTES: int = 10 * 1024 * 1024  # 10 MB
ALLOWED_EXTENSIONS: set[str] = {".pdf", ".txt"}


def is_deepseek_configured() -> bool:
    """Return True when a non-placeholder DeepSeek API key is configured."""
    key = os.getenv("DEEPSEEK_API_KEY", DEEPSEEK_API_KEY).strip()
    return bool(key) and not key.lower().startswith("your-") and key != "sk-placeholder"
