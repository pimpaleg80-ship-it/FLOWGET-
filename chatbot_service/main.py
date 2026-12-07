"""Vercel FastAPI entrypoint exporting `app`."""

from app.main import app

__all__ = ["app"]
