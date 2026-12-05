# FLUXGET Camera-to-Cloud — QA & Security Audit Report

## 1. Scope Audited
- **Frontend**: `web/App.tsx`, `web/index.css`, `features/fluxget/camera-to-cloud/` (`CameraToCloudPage.tsx`, `CameraHeroDemo.tsx`, `CameraGallerySection.tsx`, `CameraWizardModal.tsx`, `c2cService.ts`, `cameraRegistry.ts`, `c2cContent.ts`)
- **Backend API**: `src/app.ts`, `src/routes/c2c.ts`, `src/routes/albums.ts`, `src/services/c2c/c2c.service.ts`, `src/security/magic-bytes.ts`, `src/services/google/upload.service.ts`, `src/services/images/image-job.service.ts`
- **Camera Bridge**: `apps/camera-bridge/src/` (`index.ts`, `ftp-server.ts`, `queue-manager.ts`, `control-server.ts`, `network.ts`)
- **Database**: `migrations/postgres/007_camera_to_cloud.sql`, `migrations/sqlite/001_init.sql`

## 2. Issues Found & Fixed

| Severity | Component | Finding | Resolution |
|---|---|---|---|
| **High** | `CameraToCloudPage.tsx`, `c2c.service.ts`, `queue-manager.ts` | Clicking **Retry** on a failed upload sent the cloud DB UUID (`job.id`) to `/queue/:id/retry`, which expected the local bridge queue ID (`client_transfer_id`), causing a `404`. | Exposed `client_transfer_id` in `GET /api/v1/c2c/overview`, updated `CameraToCloudPage.tsx` to pass `job.client_transfer_id`, and normalized `c2c-` prefixes in `UploadQueueManager.retryItem()`. |
| **Medium** | `apps/camera-bridge/src/control-server.ts` | `POST /test-connection` checked local FTP loopback only without verifying FLUXGET cloud `/health` reachability. | Added `/health` reachability check so offline cloud/internet states report `failed` honestly. |
| **Medium** | `apps/camera-bridge/src/index.ts` | Missing `SIGINT`/`SIGTERM` handlers to stop the queue timer, FTP server, and control server cleanly. | Added graceful `shutdown()` handlers on `SIGINT` and `SIGTERM`. |
| **Low** | `src/routes/c2c.ts`, `src/services/c2c/c2c.service.ts` | `PATCH /api/v1/c2c/cameras/:cameraId` lacked `display_name` support for camera renaming. | Added validated `display_name` update support. |

## 3. Automated Verification Results
- `npm run typecheck` — **Passed** (0 errors)
- `npm run typecheck:web` — **Passed** (0 errors)
- `npm run lint` — **Passed** (0 errors)
- `npm run build:web` — **Passed** (`vite build`, 2303 modules)
- `npm test` — **11/11 tests across 6 suites passed** (0 failures, 0 skipped)
- `npm run demo:camera-cloud` — **Passed** (isolated API + real TCP PASV FTP + 3 MiB upload + SHA-256 dedup + gallery check)
- **Playwright (Edge headless, desktop `1440×900` & mobile `390×844`)** — All UI assertions passed (4 `.webp` assets loaded, 22 cards, brand tabs, search, details drawer, preselected wizard, zero horizontal overflow, zero `500` responses, zero `pageerror`). Expected `ERR_CONNECTION_REFUSED` logged to console when local Bridge (`127.0.0.1:47821`) is offline, plus one `401` on `/login` before test token injection.
- **Bundle Secret Scan** (`dist/assets/*.js`) — **0** occurrences of `SERVICE_ROLE`, `SUPABASE_SERVICE`, or `ftp_password_hash`.

## 4. Blocked / External Checks
- `npm audit --omit=dev --audit-level=high` failed due to npm registry network error (`socket hang up`).
- Live Google Drive OAuth & live Supabase PostgreSQL RLS were not executed in this local run (covered in mocked/SQLite suites; physical camera testing remains pending).
