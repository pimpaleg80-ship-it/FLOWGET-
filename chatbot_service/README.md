# FLUXGET AI Customer Support Chatbot

FastAPI + PocketFlow + Google Gemini (`google-genai`) + SQLite FTS5 customer support backend and embeddable widget for **FLUXGET by FLUXORA** (`https://flowget.vercel.app/`), deployed directly via **Vercel Services** (no Docker required).

## Vercel Deployment

1. `vercel.json` defines `chatbot_service` (`framework: "fastapi"`, `entrypoint: "main:app"`) and routes `/chatbot-api/*` directly to it on the same origin.
2. In your Vercel Project Settings -> Environment Variables, set:
   - `GEMINI_API_KEY` (required)
   - `ADMIN_API_KEY` (required for `/chatbot-api/api/admin/*`)
   - `GEMINI_MODEL` (optional, defaults to `gemini-3.5-flash-lite`)
3. Push to `main` or run `vercel --prod`. The widget loads automatically from `/chatbot-api/static/widget.js` in [web/App.tsx](../web/App.tsx).

## Local Development

```powershell
cd f:\fluxget\chatbot_service
.\.venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000
```

## Endpoints

- `GET /api/health` (or `/chatbot-api/api/health`) — Service status, model, knowledge count.
- `POST /api/chat` — Synchronous chat (`{ "message": "...", "session_id": "..." }`).
- `POST /api/chat/stream` — Server-Sent Events (`text/event-stream`) streaming chat.
- `POST /api/admin/crawl` — Admin-protected website ingestion (`Authorization: Bearer <ADMIN_API_KEY>`).
- `GET /api/admin/crawl/status` — Admin-protected crawl status.
- `GET /api/admin/knowledge` — Admin-protected knowledge index listing.
- `DELETE /api/admin/knowledge/{id}` — Admin-protected knowledge item removal.
- `GET /static/widget.js` — Embeddable floating chat widget.
