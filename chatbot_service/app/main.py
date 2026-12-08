"""FastAPI production server for the FLUXGET AI Customer Support Chatbot."""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.agent import run_support_flow, should_show_whatsapp_cta
from app.config import Settings, get_settings
from app.crawler import crawl_website
from app.gemini_service import GeminiService
from app.security import (
    SlidingWindowRateLimiter,
    sanitize_public_error,
    sanitize_user_text,
    validate_public_http_url,
    verify_admin_access,
)
from app.storage import Storage

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

_STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=4000)
    session_id: str | None = Field(default=None, max_length=120)


class CrawlRequest(BaseModel):
    url: str | None = Field(default=None, max_length=500)
    max_pages: int | None = Field(default=None, ge=1, le=100)


class AppContainer:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.storage = Storage(settings.resolved_db_path())
        self.gemini = GeminiService(settings)
        self.limiter = SlidingWindowRateLimiter(
            max_requests=settings.rate_limit_per_minute,
            window_seconds=60,
            upstash_url=settings.upstash_redis_rest_url,
            upstash_token=settings.upstash_redis_rest_token,
        )
        self.storage.seed_from_markdown(settings.knowledge_seed_path)


def create_app(custom_settings: Settings | None = None) -> FastAPI:
    settings = custom_settings or get_settings()
    container = AppContainer(settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.container = container
        yield

    app = FastAPI(
        title="FLUXGET AI Customer Support Chatbot",
        version="1.0.0",
        lifespan=lifespan,
    )
    app.state.container = container

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list(),
        allow_credentials=False,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "X-Admin-Key"],
    )

    if _STATIC_DIR.exists():
        app.mount("/static", StaticFiles(directory=str(_STATIC_DIR)), name="static")

    @app.middleware("http")
    async def strip_chatbot_prefix(request: Request, call_next):
        path = request.scope.get("path", "")
        if path == "/chatbot-api" or path.startswith("/chatbot-api/"):
            stripped = path[len("/chatbot-api"):] or "/"
            request.scope["path"] = stripped
            if "raw_path" in request.scope:
                request.scope["raw_path"] = stripped.encode("utf-8")
        return await call_next(request)

    def _client_ip(request: Request) -> str:
        vercel_fwd = request.headers.get("x-vercel-forwarded-for")
        if vercel_fwd:
            ip = vercel_fwd.split(",")[0].strip()
            if ip:
                return ip
        real_ip = (request.headers.get("x-real-ip") or "").strip()
        if real_ip:
            return real_ip
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            parts = [p.strip() for p in forwarded.split(",") if p.strip()]
            if parts:
                return parts[-1]
        return request.client.host if request.client else "unknown"

    async def _enforce_rate_limit(request: Request) -> None:
        allowed, retry_after = await container.limiter.check_distributed(_client_ip(request))
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many requests. Please wait a moment before sending another message.",
                headers={"Retry-After": str(retry_after)},
            )

    def _admin_guard(
        authorization: str | None = Header(default=None),
        x_admin_key: str | None = Header(default=None),
    ) -> None:
        verify_admin_access(settings, authorization=authorization, x_admin_key=x_admin_key)

    @app.get("/api/health")
    async def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "gemini_configured": container.gemini.is_configured,
            "model": settings.gemini_model,
            "knowledge_entries": container.storage.count_knowledge(),
            "latest_crawl": container.storage.get_latest_crawl_job(),
        }

    @app.post("/api/chat")
    async def chat(payload: ChatRequest, request: Request) -> JSONResponse:
        await _enforce_rate_limit(request)
        try:
            clean_message = sanitize_user_text(payload.message, settings.max_message_length)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        session_id = (payload.session_id or "").strip() or str(uuid.uuid4())
        try:
            result = await asyncio.to_thread(
                run_support_flow,
                storage=container.storage,
                gemini=container.gemini,
                settings=settings,
                session_id=session_id,
                query=clean_message,
            )
        except Exception as exc:
            logger.exception("Chat failure")
            return JSONResponse(
                status_code=502,
                content={
                    "error": sanitize_public_error(exc),
                    "whatsapp_url": f"https://wa.me/{settings.whatsapp_number}",
                },
            )

        return JSONResponse(
            content={
                "session_id": session_id,
                "reply": result["reply"],
                "tokens_used": result["tokens_used"],
                "show_whatsapp_cta": result["show_whatsapp_cta"],
                "whatsapp_url": result["whatsapp_url"],
                "sources": result["sources"],
            }
        )

    @app.post("/api/chat/stream")
    async def chat_stream(payload: ChatRequest, request: Request) -> StreamingResponse:
        await _enforce_rate_limit(request)
        try:
            clean_message = sanitize_user_text(payload.message, settings.max_message_length)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        session_id = (payload.session_id or "").strip() or str(uuid.uuid4())
        history = container.storage.get_session_history(session_id, limit=8)
        knowledge_chunks = container.storage.search_knowledge(clean_message, limit=6)

        async def event_stream():
            full_parts: list[str] = []
            total_tokens = 0
            try:
                async for piece, tokens in container.gemini.generate_reply_stream(
                    query=clean_message,
                    knowledge_chunks=knowledge_chunks,
                    history=history,
                ):
                    if tokens:
                        total_tokens = tokens
                    if piece:
                        full_parts.append(piece)
                        yield f"data: {json.dumps({'type': 'chunk', 'text': piece})}\n\n"

                full_reply = "".join(full_parts).strip()
                if not full_reply:
                    raise RuntimeError("Empty stream response")

                container.storage.append_message(session_id=session_id, role="user", content=clean_message)
                container.storage.append_message(
                    session_id=session_id,
                    role="assistant",
                    content=full_reply,
                    tokens_used=total_tokens,
                )
                done_payload = {
                    "type": "done",
                    "session_id": session_id,
                    "tokens_used": total_tokens,
                    "show_whatsapp_cta": should_show_whatsapp_cta(clean_message, full_reply),
                    "whatsapp_url": f"https://wa.me/{settings.whatsapp_number}",
                    "sources": [{"title": c["title"], "url": c["url"]} for c in knowledge_chunks[:3]],
                }
                yield f"data: {json.dumps(done_payload)}\n\n"
            except Exception as exc:
                logger.exception("Stream failure")
                err_payload = {
                    "type": "error",
                    "error": sanitize_public_error(exc),
                    "whatsapp_url": f"https://wa.me/{settings.whatsapp_number}",
                }
                yield f"data: {json.dumps(err_payload)}\n\n"

        return StreamingResponse(event_stream(), media_type="text/event-stream")

    @app.post("/api/admin/crawl", dependencies=[Depends(_admin_guard)])
    async def trigger_crawl(
        payload: CrawlRequest,
        background_tasks: BackgroundTasks,
    ) -> dict[str, Any]:
        target_url = (payload.url or settings.root_website_url).strip()
        try:
            validated_url = validate_public_http_url(target_url, settings.allowed_domain_list())
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        max_pages = payload.max_pages or settings.max_crawl_pages

        async def _run_crawl() -> None:
            try:
                await crawl_website(
                    root_url=validated_url,
                    allowed_domains=settings.allowed_domain_list(),
                    storage=container.storage,
                    max_pages=max_pages,
                    embed_fn=container.gemini.embed_text_sync if container.gemini.is_configured else None,
                )
            except Exception:
                logger.exception("Background crawl failed for %s", validated_url)

        background_tasks.add_task(_run_crawl)
        return {
            "status": "queued",
            "root_url": validated_url,
            "max_pages": max_pages,
        }

    @app.get("/api/admin/crawl/status", dependencies=[Depends(_admin_guard)])
    async def crawl_status() -> dict[str, Any]:
        return {
            "latest_crawl": container.storage.get_latest_crawl_job(),
            "knowledge_entries": container.storage.count_knowledge(),
        }

    @app.get("/api/admin/knowledge", dependencies=[Depends(_admin_guard)])
    async def list_knowledge() -> dict[str, Any]:
        items = container.storage.list_knowledge()
        return {"count": len(items), "items": items}

    @app.delete("/api/admin/knowledge/{item_id}", dependencies=[Depends(_admin_guard)])
    async def delete_knowledge(item_id: int) -> dict[str, Any]:
        deleted = container.storage.delete_knowledge(item_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="Knowledge entry not found")
        return {"deleted": True, "id": item_id}

    return app


app = create_app()
