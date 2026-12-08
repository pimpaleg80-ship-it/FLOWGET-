"""Security helpers: SSRF protection, admin auth, input sanitization, rate limiting."""

from __future__ import annotations

import hmac
import ipaddress
import re
import socket
import time
import uuid
from collections import defaultdict, deque
from threading import Lock
from urllib.parse import urlparse

import httpx
from fastapi import Header, HTTPException, status

from app.config import Settings

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_BLOCKED_HOSTNAMES = {
    "localhost",
    "localhost.localdomain",
    "metadata.google.internal",
    "metadata",
    "169.254.169.254",
    "0.0.0.0",
    "::1",
}


_NAT64_NET = ipaddress.IPv6Network("64:ff9b::/96")


def _is_forbidden_ip(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return True
    if isinstance(ip, ipaddress.IPv6Address) and ip in _NAT64_NET:
        embedded_v4 = ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
        return _is_forbidden_ip(str(embedded_v4))
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def validate_public_http_url(url: str, allowed_domains: list[str]) -> str:
    """Validate URL scheme, public DNS/IP resolution (SSRF protection), and domain allowlist."""
    candidate = (url or "").strip()
    if not candidate:
        raise ValueError("URL cannot be empty")

    parsed = urlparse(candidate)
    if parsed.scheme not in {"http", "https"}:
        raise ValueError("Only http and https URLs are allowed")
    if not parsed.netloc or not parsed.hostname:
        raise ValueError("Invalid URL host")
    if parsed.username or parsed.password:
        raise ValueError("URLs with embedded credentials are not allowed")

    hostname = parsed.hostname.lower().rstrip(".")
    if hostname in _BLOCKED_HOSTNAMES or hostname.endswith((".local", ".internal", ".localhost")):
        raise ValueError("Target host is not allowed")

    # Reject raw private/reserved IP literals immediately
    try:
        ipaddress.ip_address(hostname)
        if _is_forbidden_ip(hostname):
            raise ValueError("Private or reserved IP addresses are not allowed")
    except ValueError as exc:
        if "not allowed" in str(exc):
            raise

    # Domain allowlist check
    if allowed_domains:
        domain_ok = any(
            hostname == d or hostname.endswith(f".{d}") for d in allowed_domains
        )
        if not domain_ok:
            raise ValueError(f"Host '{hostname}' is outside the allowed crawl domains")

    # Resolve DNS and verify all A/AAAA records are public
    try:
        addr_info = socket.getaddrinfo(hostname, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror as exc:
        raise ValueError(f"Unable to resolve host '{hostname}'") from exc

    resolved_ips = {item[4][0] for item in addr_info if item and len(item) >= 5}
    if not resolved_ips:
        raise ValueError("No public IP addresses resolved for host")
    for ip_str in resolved_ips:
        if _is_forbidden_ip(ip_str):
            raise ValueError("Resolved IP address is private or reserved")

    # Normalize without fragment
    clean_path = parsed.path or "/"
    normalized = f"{parsed.scheme}://{parsed.netloc}{clean_path}"
    if parsed.query:
        normalized += f"?{parsed.query}"
    return normalized


def sanitize_user_text(text: str, max_length: int = 1000) -> str:
    """Clean and bound untrusted chat input."""
    cleaned = _CONTROL_CHARS_RE.sub("", text or "").strip()
    if not cleaned:
        raise ValueError("Message cannot be empty")
    if len(cleaned) > max_length:
        raise ValueError(f"Message must be {max_length} characters or less")
    return cleaned


def verify_admin_access(
    settings: Settings,
    authorization: str | None = Header(default=None),
    x_admin_key: str | None = Header(default=None),
) -> None:
    """Verify admin bearer token or X-Admin-Key header using constant-time comparison."""
    expected = (settings.admin_api_key or "").strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Admin endpoints are disabled until ADMIN_API_KEY is configured.",
        )

    provided = ""
    if authorization and authorization.lower().startswith("bearer "):
        provided = authorization[7:].strip()
    elif x_admin_key:
        provided = x_admin_key.strip()

    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing admin credentials.",
        )


class SlidingWindowRateLimiter:
    """Thread-safe sliding window rate limiter with optional Upstash Redis backing."""

    def __init__(
        self,
        max_requests: int,
        window_seconds: int = 60,
        upstash_url: str = "",
        upstash_token: str = "",
    ) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.upstash_url = (upstash_url or "").strip().rstrip("/")
        self.upstash_token = (upstash_token or "").strip()
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def check(self, client_key: str) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            q = self._hits[client_key]
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= self.max_requests:
                retry_after = max(1, int(self.window_seconds - (now - q[0])) + 1)
                return False, retry_after
            q.append(now)
            return True, 0

    async def check_distributed(self, client_key: str) -> tuple[bool, int]:
        if not self.upstash_url or not self.upstash_token:
            return self.check(client_key)

        now_ms = int(time.time() * 1000)
        window_ms = self.window_seconds * 1000
        cutoff_ms = now_ms - window_ms
        redis_key = f"rl:bot:{client_key}"
        member = f"{now_ms}:{uuid.uuid4()}"
        try:
            async with httpx.AsyncClient(timeout=2.5) as client:
                resp = await client.post(
                    f"{self.upstash_url}/pipeline",
                    headers={"Authorization": f"Bearer {self.upstash_token}"},
                    json=[
                        ["ZREMRANGEBYSCORE", redis_key, 0, cutoff_ms],
                        ["ZCARD", redis_key],
                        ["ZADD", redis_key, now_ms, member],
                        ["PEXPIRE", redis_key, window_ms],
                    ],
                )
            if resp.status_code != 200:
                return self.check(client_key)
            data = resp.json()
            count_before = int(data[1].get("result", 0))
            if count_before >= self.max_requests:
                return False, self.window_seconds
            return True, 0
        except Exception:
            return self.check(client_key)


def sanitize_public_error(exc: Exception) -> str:
    """Return a safe user-facing error string without internal details."""
    msg = str(exc).lower()
    if "quota" in msg or "429" in msg or "rate limit" in msg:
        return "Our AI assistant is temporarily busy. Please try again in a moment or chat with us on WhatsApp."
    if "timeout" in msg:
        return "The assistant took too long to respond. Please try again or reach out on WhatsApp."
    if "api key" in msg or "unauthorized" in msg or "permission" in msg:
        return "AI service configuration is currently unavailable. Please contact support on WhatsApp."
    return "Something went wrong while generating a reply. Please try again or contact us on WhatsApp."
