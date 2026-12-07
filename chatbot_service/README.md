# FLUXGET AI Customer Support Chatbot

Self-hosted FastAPI + PocketFlow + Google Gemini (`google-genai`) + SQLite FTS5 customer support backend and embeddable widget for **FLUXGET by FLUXORA** (`https://flowget.vercel.app/`).

## Quick Start (Local)

```powershell
cd f:\fluxget\chatbot_service
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
playwright install chromium
Copy-Item .env.example .env
# Edit .env and set GEMINI_API_KEY and ADMIN_API_KEY
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

## Docker Deployment

```bash
cd chatbot_service
cp .env.example .env
# Set GEMINI_API_KEY and ADMIN_API_KEY in .env
docker compose up -d --build
```

## Endpoints

- `GET /api/health` — Service status, model, knowledge count, latest crawl status.
- `POST /api/chat` — Synchronous chat (`{ "message": "...", "session_id": "..." }`).
- `POST /api/chat/stream` — Server-Sent Events (`text/event-stream`) streaming chat.
- `POST /api/admin/crawl` — Admin-protected website ingestion (`Authorization: Bearer <ADMIN_API_KEY>`).
- `GET /api/admin/crawl/status` — Admin-protected crawl status.
- `GET /api/admin/knowledge` — Admin-protected knowledge index listing.
- `DELETE /api/admin/knowledge/{id}` — Admin-protected knowledge item removal.
- `GET /static/widget.js` — Embeddable floating chat widget.

## Frontend Integration

Set `VITE_CHATBOT_API_URL` (e.g. `https://chat.yourdomain.com` or `http://localhost:8000`) in the Vite environment so [web/App.tsx](../web/App.tsx) loads `${VITE_CHATBOT_API_URL}/static/widget.js`.
