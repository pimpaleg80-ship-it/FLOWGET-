"""Automated tests for FLUXGET AI Customer Support Chatbot."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.security import validate_public_http_url
from app.storage import Storage


def _test_settings(tmp_path: Path, **overrides) -> Settings:
    defaults = {
        "gemini_api_key": "test-key",
        "admin_api_key": "super-secret-admin-token",
        "db_path": str(tmp_path / "test_chatbot.db"),
        "knowledge_seed_path": str(Path(__file__).resolve().parents[2] / "FLUXGET_CHATBOT_KNOWLEDGE.md"),
        "allowed_crawl_domains": "flowget.vercel.app",
        "rate_limit_per_minute": 10,
    }
    defaults.update(overrides)
    return Settings(**defaults)


def test_ssrf_url_validation():
    allowed = ["flowget.vercel.app"]
    assert validate_public_http_url("https://flowget.vercel.app/privacy", allowed) == "https://flowget.vercel.app/privacy"

    for bad in (
        "http://127.0.0.1:8000/admin",
        "http://localhost/secret",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.1/",
        "file:///etc/passwd",
        "https://evil.example.com/",
        "https://user:pass@flowget.vercel.app/",
    ):
        with pytest.raises(ValueError):
            validate_public_http_url(bad, allowed)


def test_storage_deduplication_and_fts5_search(tmp_path: Path):
    storage = Storage(tmp_path / "kb.db")
    r1 = storage.upsert_knowledge_page(
        url="https://flowget.vercel.app/",
        title="FLUXGET Home",
        content="FLUXGET lets photographers deliver event albums using QR codes and AI face search.",
        headings=["QR Delivery", "AI Face Search"],
    )
    r2 = storage.upsert_knowledge_page(
        url="https://flowget.vercel.app/duplicate",
        title="FLUXGET Duplicate",
        content="FLUXGET lets photographers deliver event albums using QR codes and AI face search.",
    )
    assert r1 == "inserted"
    assert r2 == "skipped_duplicate"

    hits = storage.search_knowledge("AI face search QR delivery")
    assert len(hits) == 1
    assert hits[0]["url"] == "https://flowget.vercel.app/"


def test_admin_auth_and_ssrf_endpoint_rejection(tmp_path: Path):
    app = create_app(_test_settings(tmp_path))
    client = TestClient(app)

    assert client.get("/api/admin/knowledge").status_code == 401
    assert client.post("/api/admin/crawl", json={"url": "https://flowget.vercel.app/"}).status_code == 401

    headers = {"Authorization": "Bearer super-secret-admin-token"}
    bad_crawl = client.post(
        "/api/admin/crawl",
        headers=headers,
        json={"url": "http://169.254.169.254/latest/meta-data/"},
    )
    assert bad_crawl.status_code == 400

    kb_resp = client.get("/api/admin/knowledge", headers=headers)
    assert kb_resp.status_code == 200
    assert kb_resp.json()["count"] >= 1


def test_chat_memory_hinglish_whatsapp_cta_and_restart_persistence(tmp_path: Path):
    settings = _test_settings(tmp_path)

    async def fake_generate_reply(self, *, query, knowledge_chunks, history):
        if "pricing" in query.lower() or "plan" in query.lower():
            return (
                "Haan bilkul! FLUXGET par aap WhatsApp par team se baat karke customized plan aur pricing le sakte hain.",
                42,
            )
        prev = " | ".join(h["content"] for h in history) if history else "none"
        return (f"Continuing from your previous message ({prev}), FLUXGET uses QR + Google Drive sync.", 30)

    with patch("app.gemini_service.GeminiService.generate_reply", new=fake_generate_reply):
        app1 = create_app(settings)
        client1 = TestClient(app1)

        r1 = client1.post("/api/chat", json={"message": "Pricing aur plan activation kaise hota hai?"})
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["show_whatsapp_cta"] is True
        assert "919322616210" in d1["whatsapp_url"]
        sid = d1["session_id"]

        # Simulate server restart by creating a new app instance pointing to the same SQLite DB
        app2 = create_app(settings)
        client2 = TestClient(app2)
        r2 = client2.post("/api/chat", json={"session_id": sid, "message": "And how does Drive sync work?"})
        assert r2.status_code == 200
        d2 = r2.json()
        assert "Pricing aur plan activation" in d2["reply"]


def test_rate_limit_and_widget_serving(tmp_path: Path):
    app = create_app(_test_settings(tmp_path, rate_limit_per_minute=2))
    client = TestClient(app)

    widget_resp = client.get("/static/widget.js")
    assert widget_resp.status_code == 200
    assert "Fluxio" in widget_resp.text

    prefixed_health = client.get("/chatbot-api/api/health")
    assert prefixed_health.status_code == 200
    assert prefixed_health.json()["status"] == "ok"

    prefixed_widget = client.get("/chatbot-api/static/widget.js")
    assert prefixed_widget.status_code == 200
    assert "Fluxio" in prefixed_widget.text

    async def fake_reply(self, *, query, knowledge_chunks, history):
        return ("FLUXGET is ready.", 10)

    with patch("app.gemini_service.GeminiService.generate_reply", new=fake_reply):
        assert client.post("/api/chat", json={"message": "hi 1"}).status_code == 200
        assert client.post("/api/chat", json={"message": "hi 2"}).status_code == 200
        assert client.post("/api/chat", json={"message": "hi 3"}).status_code == 429


def test_crawler_blocks_ssrf_redirects():
    import asyncio
    from unittest.mock import AsyncMock
    import httpx
    from app.crawler import _fetch_static_html

    req = httpx.Request("GET", "https://flowget.vercel.app/start")
    redirect_to_metadata = httpx.Response(
        302,
        headers={"location": "http://169.254.169.254/latest/meta-data/"},
        request=req,
    )
    redirect_to_evil = httpx.Response(
        302,
        headers={"location": "https://evil.example.com/phish"},
        request=req,
    )

    with patch("httpx.AsyncClient.get", new=AsyncMock(return_value=redirect_to_metadata)):
        with pytest.raises(ValueError):
            asyncio.run(_fetch_static_html("https://flowget.vercel.app/start", ["flowget.vercel.app"]))

    with patch("httpx.AsyncClient.get", new=AsyncMock(return_value=redirect_to_evil)):
        with pytest.raises(ValueError):
            asyncio.run(_fetch_static_html("https://flowget.vercel.app/start", ["flowget.vercel.app"]))
