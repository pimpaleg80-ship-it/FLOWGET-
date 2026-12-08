"""Website ingestion crawler with SSRF protection, robots.txt compliance, and JS rendering."""

from __future__ import annotations

import logging
import re
from collections import deque
from dataclasses import dataclass
from typing import Callable
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

import httpx
from bs4 import BeautifulSoup

from app.security import validate_public_http_url
from app.storage import Storage

logger = logging.getLogger(__name__)

_SKIP_EXTENSIONS = (
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico",
    ".css", ".js", ".map", ".pdf", ".zip", ".woff", ".woff2", ".mp4", ".webm",
)
_USER_AGENT = "FluxGetSupportCrawler/1.0"


@dataclass
class CrawledPage:
    url: str
    title: str
    content: str
    headings: list[str]
    links: list[str]


def _extract_from_html(url: str, html: str) -> CrawledPage:
    soup = BeautifulSoup(html, "html.parser")
    title = (soup.title.string or "").strip() if soup.title and soup.title.string else url

    links: list[str] = []
    for a in soup.find_all("a", href=True):
        href = (a.get("href") or "").strip()
        if not href or href.startswith(("mailto:", "tel:", "javascript:", "#")):
            continue
        abs_url = urljoin(url, href).split("#")[0]
        parsed = urlparse(abs_url)
        if parsed.scheme in {"http", "https"} and not parsed.path.lower().endswith(_SKIP_EXTENSIONS):
            links.append(abs_url)

    for tag in soup(["script", "style", "noscript", "svg", "iframe"]):
        tag.decompose()

    headings = [
        re.sub(r"\s+", " ", h.get_text(" ", strip=True))
        for h in soup.find_all(["h1", "h2", "h3"])
        if h.get_text(strip=True)
    ]

    raw_text = soup.get_text("\n", strip=True)
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in raw_text.splitlines()]
    clean_lines = [ln for ln in lines if len(ln) > 1]
    content = "\n".join(clean_lines)

    return CrawledPage(
        url=url,
        title=title[:200],
        content=content[:20000],
        headings=headings[:40],
        links=list(dict.fromkeys(links)),
    )


async def _fetch_robots_parser(root_url: str) -> RobotFileParser:
    parsed = urlparse(root_url)
    robots_url = f"{parsed.scheme}://{parsed.netloc}/robots.txt"
    rp = RobotFileParser()
    rp.set_url(robots_url)
    try:
        async with httpx.AsyncClient(timeout=8.0, follow_redirects=False) as client:
            resp = await client.get(robots_url, headers={"User-Agent": _USER_AGENT})
            if resp.status_code == 200:
                rp.parse(resp.text.splitlines())
                return rp
    except Exception as exc:
        logger.debug("robots.txt fetch skipped for %s: %s", robots_url, exc)
    rp.allow_all = True
    return rp


async def _render_with_crawl4ai(url: str) -> CrawledPage | None:
    try:
        from crawl4ai import AsyncWebCrawler, BrowserConfig, CrawlerRunConfig  # type: ignore

        browser_cfg = BrowserConfig(headless=True, verbose=False)
        run_cfg = CrawlerRunConfig(wait_until="networkidle", page_timeout=20000)
        async with AsyncWebCrawler(config=browser_cfg) as crawler:
            result = await crawler.arun(url=url, config=run_cfg)
            if not getattr(result, "success", False):
                return None
            html = getattr(result, "html", "") or ""
            if html:
                page = _extract_from_html(url, html)
                md = getattr(result, "markdown", None)
                if md and len(str(md).strip()) > len(page.content):
                    page.content = str(md).strip()[:20000]
                return page
    except Exception as exc:
        logger.debug("Crawl4AI fallback triggered for %s: %s", url, exc)
    return None


async def _render_with_playwright(url: str) -> CrawledPage | None:
    try:
        from playwright.async_api import async_playwright

        async with async_playwright() as p:
            browser = await p.chromium.launch(headless=True)
            try:
                page = await browser.new_page(user_agent=_USER_AGENT)
                await page.goto(url, wait_until="networkidle", timeout=20000)
                await page.wait_for_timeout(800)
                html = await page.content()
                return _extract_from_html(url, html)
            finally:
                await browser.close()
    except Exception as exc:
        logger.debug("Playwright fallback triggered for %s: %s", url, exc)
    return None


async def _fetch_static_html(
    url: str,
    allowed_domains: list[str] | None = None,
    max_redirects: int = 3,
) -> CrawledPage:
    domains = allowed_domains if allowed_domains is not None else [urlparse(url).hostname or ""]
    current = validate_public_http_url(url, [d for d in domains if d])

    async with httpx.AsyncClient(timeout=12.0, follow_redirects=False) as client:
        for _ in range(max_redirects + 1):
            resp = await client.get(current, headers={"User-Agent": _USER_AGENT})
            if resp.status_code in {301, 302, 303, 307, 308}:
                location = resp.headers.get("location")
                if not location:
                    break
                next_url = urljoin(current, location)
                current = validate_public_http_url(next_url, [d for d in domains if d])
                continue
            resp.raise_for_status()
            return _extract_from_html(str(resp.url), resp.text)

    raise ValueError("Too many redirects")


async def fetch_rendered_page(url: str, allowed_domains: list[str] | None = None) -> CrawledPage:
    """Render JS-heavy pages via Crawl4AI -> Playwright -> httpx fallback."""
    page = await _render_with_crawl4ai(url)
    if page and len(page.content) >= 120:
        return page

    pw_page = await _render_with_playwright(url)
    if pw_page and len(pw_page.content) >= 80:
        return pw_page

    return await _fetch_static_html(url, allowed_domains=allowed_domains)


async def crawl_website(
    *,
    root_url: str,
    allowed_domains: list[str],
    storage: Storage,
    max_pages: int = 25,
    embed_fn: Callable[[str], list[float] | None] | None = None,
) -> dict[str, int | str]:
    """Crawl internal pages starting from root_url and index unique text in SQLite."""
    normalized_root = validate_public_http_url(root_url, allowed_domains)
    job_id = storage.create_crawl_job(normalized_root)

    discovered = 0
    indexed = 0
    skipped_dup = 0

    try:
        robots = await _fetch_robots_parser(normalized_root)
        queue: deque[str] = deque([normalized_root])
        seen: set[str] = {normalized_root}

        # Include standard legal SPA routes on root origin in case client nav hides links pre-hydration
        parsed_root = urlparse(normalized_root)
        base_origin = f"{parsed_root.scheme}://{parsed_root.netloc}"
        for spa_path in ("/privacy", "/terms"):
            candidate = f"{base_origin}{spa_path}"
            if candidate not in seen:
                seen.add(candidate)
                queue.append(candidate)

        while queue and (indexed + skipped_dup) < max_pages:
            current_url = queue.popleft()
            try:
                safe_url = validate_public_http_url(current_url, allowed_domains)
            except ValueError:
                continue

            if not robots.can_fetch(_USER_AGENT, safe_url):
                logger.info("Blocked by robots.txt: %s", safe_url)
                continue

            discovered += 1
            try:
                page = await fetch_rendered_page(safe_url, allowed_domains=allowed_domains)
            except Exception as exc:
                logger.warning("Failed to crawl %s: %s", safe_url, exc)
                continue

            embedding = embed_fn(f"{page.title}\n{page.content[:3000]}") if embed_fn else None
            outcome = storage.upsert_knowledge_page(
                url=safe_url,
                title=page.title,
                content=page.content,
                headings=page.headings,
                source_type="crawl",
                embedding=embedding,
            )
            if outcome in {"inserted", "updated"}:
                indexed += 1
            elif outcome == "skipped_duplicate":
                skipped_dup += 1

            for link in page.links:
                if len(seen) >= max_pages * 3:
                    break
                try:
                    valid_link = validate_public_http_url(link, allowed_domains)
                except ValueError:
                    continue
                if valid_link not in seen:
                    seen.add(valid_link)
                    queue.append(valid_link)

        storage.finish_crawl_job(
            job_id,
            status="completed",
            pages_discovered=discovered,
            pages_indexed=indexed,
            pages_skipped_duplicate=skipped_dup,
        )
        return {
            "job_id": job_id,
            "status": "completed",
            "pages_discovered": discovered,
            "pages_indexed": indexed,
            "pages_skipped_duplicate": skipped_dup,
        }
    except Exception as exc:
        storage.finish_crawl_job(
            job_id,
            status="failed",
            pages_discovered=discovered,
            pages_indexed=indexed,
            pages_skipped_duplicate=skipped_dup,
            error_message=str(exc)[:400],
        )
        raise
