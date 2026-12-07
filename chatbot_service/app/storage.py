"""SQLite persistent storage with FTS5 full-text search, deduplication, and chat memory."""

from __future__ import annotations

import hashlib
import json
import math
import re
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_FTS_TOKEN_RE = re.compile(r"[A-Za-z0-9_]+")
_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "for",
    "from", "hai", "he", "how", "i", "in", "is", "it", "ka", "ke", "ki",
    "kya", "me", "my", "of", "on", "or", "se", "the", "this", "to", "what",
    "where", "which", "who", "with", "you", "your",
}


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def normalize_content_hash(text: str) -> str:
    normalized = re.sub(r"\s+", " ", (text or "").strip().lower())
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


class Storage:
    """SQLite knowledge base, session memory, and crawl audit store."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS knowledge_pages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    url TEXT NOT NULL UNIQUE,
                    title TEXT NOT NULL,
                    content TEXT NOT NULL,
                    headings_json TEXT NOT NULL DEFAULT '[]',
                    content_hash TEXT NOT NULL,
                    source_type TEXT NOT NULL DEFAULT 'crawl',
                    embedding_json TEXT DEFAULT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_knowledge_hash
                    ON knowledge_pages(content_hash);

                CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
                    title,
                    content,
                    url,
                    content='knowledge_pages',
                    content_rowid='id',
                    tokenize='porter unicode61'
                );

                CREATE TRIGGER IF NOT EXISTS knowledge_ai AFTER INSERT ON knowledge_pages BEGIN
                    INSERT INTO knowledge_fts(rowid, title, content, url)
                    VALUES (new.id, new.title, new.content, new.url);
                END;

                CREATE TRIGGER IF NOT EXISTS knowledge_ad AFTER DELETE ON knowledge_pages BEGIN
                    INSERT INTO knowledge_fts(knowledge_fts, rowid, title, content, url)
                    VALUES ('delete', old.id, old.title, old.content, old.url);
                END;

                CREATE TRIGGER IF NOT EXISTS knowledge_au AFTER UPDATE ON knowledge_pages BEGIN
                    INSERT INTO knowledge_fts(knowledge_fts, rowid, title, content, url)
                    VALUES ('delete', old.id, old.title, old.content, old.url);
                    INSERT INTO knowledge_fts(rowid, title, content, url)
                    VALUES (new.id, new.title, new.content, new.url);
                END;

                CREATE TABLE IF NOT EXISTS chat_sessions (
                    session_id TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS chat_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL,
                    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
                    content TEXT NOT NULL,
                    tokens_used INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (session_id) REFERENCES chat_sessions(session_id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_chat_messages_session
                    ON chat_messages(session_id, id);

                CREATE TABLE IF NOT EXISTS crawl_jobs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    root_url TEXT NOT NULL,
                    status TEXT NOT NULL,
                    pages_discovered INTEGER NOT NULL DEFAULT 0,
                    pages_indexed INTEGER NOT NULL DEFAULT 0,
                    pages_skipped_duplicate INTEGER NOT NULL DEFAULT 0,
                    error_message TEXT DEFAULT NULL,
                    started_at TEXT NOT NULL,
                    finished_at TEXT DEFAULT NULL
                );
                """
            )

    def upsert_knowledge_page(
        self,
        *,
        url: str,
        title: str,
        content: str,
        headings: list[str] | None = None,
        source_type: str = "crawl",
        embedding: list[float] | None = None,
    ) -> str:
        """Insert or update knowledge page; skip identical content hashes across URLs."""
        clean_content = re.sub(r"\n{3,}", "\n\n", (content or "").strip())
        if not clean_content:
            return "skipped_empty"

        content_hash = normalize_content_hash(clean_content)
        now = _utc_now()
        headings_json = json.dumps(headings or [], ensure_ascii=False)
        embedding_json = json.dumps(embedding) if embedding else None

        with self._connect() as conn:
            existing_by_url = conn.execute(
                "SELECT id, content_hash FROM knowledge_pages WHERE url = ?",
                (url,),
            ).fetchone()

            if existing_by_url:
                if existing_by_url["content_hash"] == content_hash:
                    return "skipped_duplicate"
                conn.execute(
                    """
                    UPDATE knowledge_pages
                    SET title = ?, content = ?, headings_json = ?, content_hash = ?,
                        source_type = ?, embedding_json = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        title.strip() or url,
                        clean_content,
                        headings_json,
                        content_hash,
                        source_type,
                        embedding_json,
                        now,
                        existing_by_url["id"],
                    ),
                )
                return "updated"

            dup_other_url = conn.execute(
                "SELECT id FROM knowledge_pages WHERE content_hash = ? LIMIT 1",
                (content_hash,),
            ).fetchone()
            if dup_other_url:
                return "skipped_duplicate"

            conn.execute(
                """
                INSERT INTO knowledge_pages
                (url, title, content, headings_json, content_hash, source_type, embedding_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    url,
                    title.strip() or url,
                    clean_content,
                    headings_json,
                    content_hash,
                    source_type,
                    embedding_json,
                    now,
                    now,
                ),
            )
            return "inserted"

    def seed_from_markdown(self, md_path: str | Path) -> int:
        """Seed verified FLUXGET product knowledge from FLUXGET_CHATBOT_KNOWLEDGE.md."""
        path = Path(md_path)
        if not path.exists() or not path.is_file():
            return 0

        raw = path.read_text(encoding="utf-8")
        sections = re.split(r"\n(?=##\s+)", raw)
        inserted_or_updated = 0

        for idx, section in enumerate(sections):
            block = section.strip()
            if not block:
                continue
            lines = block.splitlines()
            heading = lines[0].lstrip("#").strip() if lines else f"Overview {idx + 1}"
            slug = re.sub(r"[^a-z0-9]+", "-", heading.lower()).strip("-") or f"section-{idx + 1}"
            url = f"seed://fluxget-knowledge/{slug}"
            sub_headings = [
                ln.lstrip("#").strip() for ln in lines if ln.startswith("#")
            ]
            res = self.upsert_knowledge_page(
                url=url,
                title=f"FLUXGET Knowledge — {heading}",
                content=block,
                headings=sub_headings,
                source_type="seed",
            )
            if res in {"inserted", "updated"}:
                inserted_or_updated += 1

        return inserted_or_updated

    def search_knowledge(
        self,
        query: str,
        limit: int = 6,
        query_embedding: list[float] | None = None,
    ) -> list[dict[str, Any]]:
        """Retrieve relevant knowledge entries via FTS5 BM25 + optional vector similarity."""
        tokens = [
            t.lower()
            for t in _FTS_TOKEN_RE.findall(query or "")
            if len(t) >= 2 and t.lower() not in _STOPWORDS
        ]

        rows: list[sqlite3.Row] = []
        with self._connect() as conn:
            if tokens:
                fts_query = " OR ".join(tokens[:12])
                try:
                    rows = conn.execute(
                        """
                        SELECT kp.id, kp.url, kp.title, kp.content, kp.source_type,
                               kp.embedding_json, kp.updated_at,
                               bm25(knowledge_fts, 3.0, 1.0, 0.5) AS rank_score
                        FROM knowledge_fts
                        JOIN knowledge_pages kp ON kp.id = knowledge_fts.rowid
                        WHERE knowledge_fts MATCH ?
                        ORDER BY rank_score ASC
                        LIMIT ?
                        """,
                        (fts_query, max(limit * 2, 10)),
                    ).fetchall()
                except sqlite3.OperationalError:
                    rows = []

            if not rows:
                rows = conn.execute(
                    """
                    SELECT id, url, title, content, source_type, embedding_json, updated_at, 0.0 AS rank_score
                    FROM knowledge_pages
                    ORDER BY CASE WHEN source_type = 'crawl' THEN 0 ELSE 1 END, id ASC
                    LIMIT ?
                    """,
                    (limit,),
                ).fetchall()

        results: list[dict[str, Any]] = []
        for row in rows:
            score = -float(row["rank_score"] or 0.0)
            if query_embedding and row["embedding_json"]:
                try:
                    emb = json.loads(row["embedding_json"])
                    score += _cosine_similarity(query_embedding, emb) * 5.0
                except Exception:
                    pass
            results.append(
                {
                    "id": row["id"],
                    "url": row["url"],
                    "title": row["title"],
                    "content": row["content"],
                    "source_type": row["source_type"],
                    "updated_at": row["updated_at"],
                    "score": round(score, 4),
                }
            )

        results.sort(key=lambda item: item["score"], reverse=True)
        return results[:limit]

    def list_knowledge(self, limit: int = 100) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, url, title, length(content) AS content_length, source_type, created_at, updated_at
                FROM knowledge_pages
                ORDER BY updated_at DESC, id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [dict(r) for r in rows]

    def count_knowledge(self) -> int:
        with self._connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM knowledge_pages").fetchone()
            return int(row["cnt"]) if row else 0

    def delete_knowledge(self, item_id: int) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM knowledge_pages WHERE id = ?", (item_id,))
            return cur.rowcount > 0

    def ensure_session(self, session_id: str) -> None:
        now = _utc_now()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO chat_sessions (session_id, created_at, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(session_id) DO UPDATE SET updated_at = excluded.updated_at
                """,
                (session_id, now, now),
            )

    def append_message(
        self,
        *,
        session_id: str,
        role: str,
        content: str,
        tokens_used: int = 0,
    ) -> None:
        self.ensure_session(session_id)
        now = _utc_now()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO chat_messages (session_id, role, content, tokens_used, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (session_id, role, content, max(0, int(tokens_used)), now),
            )

    def get_session_history(self, session_id: str, limit: int = 10) -> list[dict[str, str]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT role, content
                FROM chat_messages
                WHERE session_id = ?
                ORDER BY id DESC
                LIMIT ?
                """,
                (session_id, limit),
            ).fetchall()
        return [{"role": r["role"], "content": r["content"]} for r in reversed(rows)]

    def create_crawl_job(self, root_url: str) -> int:
        now = _utc_now()
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO crawl_jobs (root_url, status, started_at)
                VALUES (?, 'running', ?)
                """,
                (root_url, now),
            )
            return int(cur.lastrowid)

    def finish_crawl_job(
        self,
        job_id: int,
        *,
        status: str,
        pages_discovered: int,
        pages_indexed: int,
        pages_skipped_duplicate: int,
        error_message: str | None = None,
    ) -> None:
        now = _utc_now()
        with self._connect() as conn:
            conn.execute(
                """
                UPDATE crawl_jobs
                SET status = ?, pages_discovered = ?, pages_indexed = ?,
                    pages_skipped_duplicate = ?, error_message = ?, finished_at = ?
                WHERE id = ?
                """,
                (
                    status,
                    pages_discovered,
                    pages_indexed,
                    pages_skipped_duplicate,
                    error_message,
                    now,
                    job_id,
                ),
            )

    def get_latest_crawl_job(self) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM crawl_jobs ORDER BY id DESC LIMIT 1"
            ).fetchone()
            return dict(row) if row else None
