"""PocketFlow orchestration for FLUXGET support retrieval and response generation."""

from __future__ import annotations

import asyncio
from typing import Any

from pocketflow import Flow, Node

from app.config import Settings
from app.gemini_service import GeminiService
from app.storage import Storage

_WHATSAPP_TRIGGER_WORDS = (
    "price", "pricing", "plan", "cost", "rupees", "inr", "discount", "custom",
    "buy", "purchase", "subscribe", "subscription", "activate", "activation",
    "payment", "pay", "whatsapp", "contact", "support", "demo", "book", "studio",
    "khareed", "paisa", "kitna", "rate", "charge", "baat", "madad",
)


def should_show_whatsapp_cta(query: str, reply: str) -> bool:
    combined = f"{query} {reply}".lower()
    return any(word in combined for word in _WHATSAPP_TRIGGER_WORDS)


class RetrieveKnowledgeNode(Node):
    """PocketFlow Node: retrieves session history and ranked knowledge from SQLite FTS5."""

    def __init__(self, storage: Storage, gemini: GeminiService) -> None:
        super().__init__()
        self.storage = storage
        self.gemini = gemini

    def prep(self, shared: dict[str, Any]) -> tuple[str, str]:
        return shared["session_id"], shared["query"]

    def exec(self, inputs: tuple[str, str]) -> dict[str, Any]:
        session_id, query = inputs
        history = self.storage.get_session_history(session_id, limit=8)
        knowledge = self.storage.search_knowledge(query, limit=6)
        return {"history": history, "knowledge": knowledge}

    def post(
        self,
        shared: dict[str, Any],
        prep_res: Any,
        exec_res: dict[str, Any],
    ) -> str:
        shared["history"] = exec_res["history"]
        shared["knowledge_chunks"] = exec_res["knowledge"]
        return "default"


class GenerateSupportReplyNode(Node):
    """PocketFlow Node: generates Gemini support answer and persists chat turns."""

    def __init__(
        self,
        storage: Storage,
        gemini: GeminiService,
        settings: Settings,
    ) -> None:
        super().__init__()
        self.storage = storage
        self.gemini = gemini
        self.settings = settings

    def prep(self, shared: dict[str, Any]) -> dict[str, Any]:
        return {
            "session_id": shared["session_id"],
            "query": shared["query"],
            "history": shared.get("history", []),
            "knowledge_chunks": shared.get("knowledge_chunks", []),
        }

    def exec(self, payload: dict[str, Any]) -> dict[str, Any]:
        reply, tokens = asyncio.run(
            self.gemini.generate_reply(
                query=payload["query"],
                knowledge_chunks=payload["knowledge_chunks"],
                history=payload["history"],
            )
        )
        return {"reply": reply, "tokens_used": tokens}

    def post(
        self,
        shared: dict[str, Any],
        prep_res: Any,
        exec_res: dict[str, Any],
    ) -> str:
        session_id = shared["session_id"]
        query = shared["query"]
        reply = exec_res["reply"]
        tokens_used = exec_res["tokens_used"]

        self.storage.append_message(session_id=session_id, role="user", content=query)
        self.storage.append_message(
            session_id=session_id,
            role="assistant",
            content=reply,
            tokens_used=tokens_used,
        )

        shared["reply"] = reply
        shared["tokens_used"] = tokens_used
        shared["show_whatsapp_cta"] = should_show_whatsapp_cta(query, reply)
        shared["whatsapp_url"] = f"https://wa.me/{self.settings.whatsapp_number}"
        shared["sources"] = [
            {"title": c["title"], "url": c["url"]}
            for c in shared.get("knowledge_chunks", [])[:3]
        ]
        return "done"


def run_support_flow(
    *,
    storage: Storage,
    gemini: GeminiService,
    settings: Settings,
    session_id: str,
    query: str,
) -> dict[str, Any]:
    """Execute the PocketFlow retrieval -> Gemini reply pipeline."""
    retrieve = RetrieveKnowledgeNode(storage, gemini)
    generate = GenerateSupportReplyNode(storage, gemini, settings)
    retrieve >> generate

    flow = Flow(start=retrieve)
    shared: dict[str, Any] = {
        "session_id": session_id,
        "query": query,
    }
    flow.run(shared)
    return shared
