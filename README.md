# FLUXGET — Google Drive-Powered Photo & Video Storage, Gallery & QR Sharing

FLUXGET uses each photographer's own Google Drive as the primary storage system for original photographs and videos while managing authentication, album metadata, resumable uploads, secure thumbnail/range streaming proxies, public guest galleries (`/album/:shareToken`), and QR passes via Hono + React + TypeScript + Supabase PostgreSQL.

## Architecture Overview

- **Media Source of Truth:** Original photos (`JPEG`, `PNG`, `WebP`, `HEIC/HEIF`, `GIF`) and videos (`MP4`, `MOV`, `WebM`) live strictly in the photographer's Google Drive under:
  ```text
  FLUXGET/
  └── Albums/
      └── <Album_Title>/
          ├── Photos/
          ├── Videos/
          └── Other_Media/
  ```
- **Metadata Database (Supabase PostgreSQL / SQLite for tests):** Stores user profiles, album metadata, Drive folder IDs, encrypted OAuth refresh tokens (`AES-256-GCM`), single-use CSRF `oauth_states`, upload sessions, and `SHA-256` hashes of guest share tokens. No image or video binaries are stored in PostgreSQL.
- **Zero Client Token Exposure:** Google OAuth tokens, refresh tokens, client secrets, and raw Google Drive folder/file IDs are never exposed to guest browsers or client JavaScript. Studio sessions use `HttpOnly; SameSite=Lax` cookies (plus Bearer header support for API clients).
- **Serverless & Streaming Delivery:** Designed for Vercel Serverless Functions (`api/index.ts` + `vercel.json`) as well as local Node (`src/server.ts`). Media endpoints proxy Drive `thumbnailLink` metadata safely, stream original downloads without buffering videos in memory, and forward HTTP `Range` requests (`206 Partial Content`) for video seeking.

## Key Backend Modules

- `src/services/google/oauth.service.ts` (`GoogleOAuthService`) — Authorization Code OAuth 2.0 (`offline`, `prompt=consent`, `drive.file` least-privilege scope) + DB-backed single-use CSRF state validation.
- `src/services/google/token.service.ts` (`GoogleTokenService`) — Encrypted refresh token decryption, short-lived access token cache, automatic refresh, and `invalid_grant` reconnect detection.
- `src/services/google/drive.service.ts` (`GoogleDriveService`) — Idempotent `FLUXGET/Albums` folder hierarchy, Drive API backoff retries, resumable chunked uploads, lightweight metadata lookup, thumbnail proxy, and HTTP Range streaming.
- `src/services/google/account.service.ts` (`GoogleAccountService`) — Connect, status health checks, and upstream token revocation/disconnect.
- `src/services/google/upload.service.ts` & `media.service.ts` — Multi-format magic-byte validation, metadata & SHA-256 deduplication, paginated/searchable gallery queries, batch delete, and streaming ZIP exports.
- `src/services/albums/album.service.ts` & `album-access.service.ts` — Album lifecycle (`draft`, `active`/`published`, `archived`, `expired`), PIN/OTP/Public access enforcement, and download permission checks.
- `src/services/qr/qr.service.ts` — Cryptographic share tokens (`SHA-256` hashed in DB) plus PNG/SVG QR generation (`qrcode`).

## Environment Variables

Copy `.env.example` to `.env` and fill your credentials (never commit `.env`):

| Variable | Description |
| --- | --- |
| `APP_BASE_URL` | Canonical public URL of the app (e.g. `https://your-app.vercel.app`) |
| `PUBLIC_GALLERY_BASE_URL` | Base URL for QR passes (defaults to `${APP_BASE_URL}/album`) |
| `AUTH_MODE` / `DB_DRIVER` / `STORAGE_MODE` | Set `supabase` / `postgres` / `gdrive` for production |
| `DATABASE_URL` | Supabase PostgreSQL connection string (session pooler recommended) |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_ANON_KEY` | Supabase `sb_publishable_...` / anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase `sb_secret_...` / service key (server-side only) |
| `TOKEN_ENCRYPTION_KEY` | 64 hex chars (or 32-byte base64) key for encrypting OAuth refresh tokens |
| `JWT_SECRET` / `GUEST_JWT_SECRET` | Strong random secrets for app & guest sessions |
| `GOOGLE_CLIENT_ID` | Google Cloud OAuth 2.0 Web Client ID |
| `GOOGLE_CLIENT_SECRET` | Google Cloud OAuth 2.0 Web Client Secret |
| `GOOGLE_REDIRECT_URI` | Exact callback URL (e.g. `https://your-app.vercel.app/api/google/callback`) |
| `GOOGLE_API_KEY` / `GOOGLE_PICKER_APP_ID` | Optional credentials when Google Picker is enabled |

## Google Cloud Console Setup

1. Create or select a Google Cloud project and enable **Google Drive API**.
2. Configure the **OAuth consent screen** (External or Internal), add app name `FLUXGET`, and add the scope `https://www.googleapis.com/auth/drive.file` (plus `userinfo.email` and `userinfo.profile`). While in Testing mode, add your photographer Google accounts as Test Users.
3. Under **Credentials -> Create Credentials -> OAuth client ID**, choose **Web application**.
4. Add Authorized JavaScript origins:
   - Local dev: `http://localhost:5173` and `http://localhost:3000`
   - Production: `https://YOUR-VERCEL-DOMAIN.vercel.app`
5. Add Authorized redirect URIs:
   - Local dev: `http://localhost:5173/api/google/callback` (and `http://localhost:3000/api/google/callback`)
   - Production: `https://YOUR-VERCEL-DOMAIN.vercel.app/api/google/callback`
6. Copy the generated Client ID & Client Secret into `.env` (locally) and Vercel Project Environment Variables.

## Database Migrations & Vercel Deployment

1. Apply PostgreSQL migrations (`001_init_supabase.sql` + `002_google_drive_system.sql`) to Supabase:
   ```powershell
   npm run db:push
   ```
2. Deploy to Vercel:
   - Framework Preset: **Vite** (`vercel.json` builds `dist/` via `npm run build` and routes `/api/*` and `/health` to `api/index.ts`).
   - Configure all server environment variables in Vercel Project Settings -> Environment Variables.

## Local Development & Verification

```powershell
npm install
npm run dev           # Vite (:5173) + Node API (:3000) + optional local Python face service (:8100)
npm run typecheck     # Backend + api/ serverless TypeScript check
npm run typecheck:web # Frontend TypeScript check
npm run lint          # ESLint (web + features)
npm test              # Backend & Drive/Security integration suite
npm run build         # Production Vite bundle
```
