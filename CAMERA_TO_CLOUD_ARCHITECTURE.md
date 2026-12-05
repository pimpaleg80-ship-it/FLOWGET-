# FLUXGET Camera-to-Cloud (C2C) — Architecture & Integration

## 1. Existing Architecture Preserved

FLUXGET's core stack remains unchanged:

- **Frontend**: React + Vite (`web/App.tsx`, `features/fluxget/`)
- **Backend API**: Hono + Node.js (`src/app.ts`, `src/routes/`, `src/services/`)
- **Database**: Supabase PostgreSQL (`migrations/postgres/`) + SQLite test harness (`migrations/sqlite/`)
- **Auth**: Supabase Auth (`src/adapters/auth-supabase.ts`, `src/middleware/auth.ts`)
- **Storage**: Each photographer's connected Google Drive (`src/services/google/`)
- **Image Processing**: Sharp `0.34.2` (`src/services/images/sharp-processor.service.ts`)
- **Resumable Uploads**: 3 MiB chunked upload pipeline (`src/routes/albums.ts`, `src/services/google/upload.service.ts`)
- **Gallery**: QR event albums (`src/routes/public-albums.ts`, `features/fluxget/studio/pages/PublicAlbumPage.tsx`)

---

## 2. Why a Local Node.js Camera Bridge?

Vercel Serverless Functions cannot bind persistent TCP sockets or act as a stateful FTP server, and cameras on a venue Wi-Fi/hotspot/tethered LAN need a low-latency local FTP/FTPS target without router port-forwarding.

```text
[Camera (Canon/Sony/Nikon/Fujifilm)]
   │  FTP / FTPS (LAN, Passive Mode)
   ▼
[FLUXGET Camera Bridge — apps/camera-bridge/]  (Local Node.js process)
   │  1. Validates camera credentials (scrypt hash, no plaintext in cloud DB)
   │  2. Stages file to disk, checks disk space, computes SHA-256
   │  3. Persists durable queue (.json) for crash/restart recovery
   │  4. Uploads in 3 MiB chunks via HTTPS + Device Token
   ▼
[FLUXGET Hono API — /api/albums/:albumId/upload*]
   │  Validates bridge scope, event ownership, plan entitlements, magic bytes
   ▼
[Google Drive (Originals)] ──► [Sharp Worker (WebP Thumbnails/Previews)]
   │
   ▼
[QR Event Gallery + C2C Live Dashboard]
```

### Two Isolated Interfaces in the Camera Bridge

1. **Local Control API (`127.0.0.1:47821`)**:
   - Bound strictly to `localhost` (`127.0.0.1`).
   - CORS allowlisted to configured FLUXGET web origins only.
   - Used by `/camera-to-cloud` in the browser for pairing, status, queue pause/resume/retry, and connection testing.
   - Never exposes arbitrary filesystem access.
2. **Camera FTP Listener (`<LAN_IP>:<FTP_PORT>`, default `2121` or `21`)**:
   - Bound to the photographer's selected LAN interface.
   - Restricted passive port range (default `50000–50050`).
   - Authenticates per-camera credentials (`ftp_username` + scrypt-hashed `ftp_password_hash`).
   - Optional FTPS (`AUTH TLS`) when TLS cert/key are configured.

---

## 3. Module Layout

- `features/fluxget/camera-to-cloud/data/cameraRegistry.ts` — Single typed registry of all 22 supported camera models (Canon, Sony, Nikon, Fujifilm) + manufacturer instructions + format registry.
- `features/fluxget/camera-to-cloud/` — Frontend `/camera-to-cloud` page, 6-step connection wizard, live transfer dashboard, and bridge control client.
- `src/routes/c2c.ts` & `src/services/c2c/c2c.service.ts` — Hono API routes for pairing, camera profiles, credential rotation, transfer tracking, and scoped bridge upload auth.
- `apps/camera-bridge/` — Standalone Node.js + TypeScript local Camera Bridge (FTP/FTPS server, local control HTTP server, durable upload queue, 3 MiB chunked HTTPS uploader).
- `migrations/postgres/007_camera_to_cloud.sql` — Additive tables (`c2c_bridges`, `c2c_camera_profiles`, `c2c_transfer_jobs`) with strict RLS.

---

## 4. Upload & RAW Handling Integration

1. The bridge never writes directly to Google Drive or Supabase.
2. It uses `X-C2C-Bridge-Token` + `X-C2C-Camera-Id` against the existing `/api/albums/:albumId/upload` endpoints.
3. `src/security/magic-bytes.ts` is extended to recognize camera RAW headers (`CR2`, `CR3`, `NEF`, `NRW`, `ARW`, `RAF`, `DNG`) alongside JPEG and HEIF/HEIC.
4. `ImageJobService` preserves RAW originals in Google Drive and skips Sharp decoding for unsupported RAW formats, marking the asset `ready` with a clean preview-unavailable indicator in the gallery.
5. Local staging files are deleted **only** after the FLUXGET API confirms `completed` cloud storage.
