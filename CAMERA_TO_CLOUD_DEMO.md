# FLUXGET Camera-to-Cloud — Reproducible Demo Guide

## 1. One-Command Automated E2E Demo (Isolated)

Run the isolated end-to-end demo (spins up a temporary SQLite DB, local storage, FLUXGET Hono API, Camera Bridge FTP server, generates a test JPEG with Sharp, uploads via real TCP `PASV` FTP, verifies 3 MiB chunked upload + SHA-256 deduplication + gallery media record, and cleans up automatically):

```bash
npm run demo:camera-cloud
```

> **Note:** This demo uses a simulated TCP FTP client in an isolated temporary directory. It never touches production events, customer galleries, or Google Drive, and does not constitute physical camera hardware verification.

## 2. Interactive Local UI + Bridge Demo

1. **Start FLUXGET API + Web**:
   ```bash
   npm run build:web
   npm run dev
   ```
2. **Start Local Camera Bridge**:
   ```bash
   cd apps/camera-bridge
   FLUXGET_SERVER_URL=http://localhost:3000 npm start
   ```
3. **Connect & Test in Browser**:
   - Sign in at `/login` and create a test event in `/studio`.
   - Open `/camera-to-cloud`.
   - Use the **Interactive Visual Demo** (`See how it works` / `Replay`) in the hero — 100% frontend-only.
   - Click **Connect Camera** (or pick a camera from the 22-card gallery → `View Details` → `Connect This Camera`).
   - Pair your Bridge, copy the LAN IP / Port / Username / Password into your FTP test client (e.g. FileZilla or `curl -T test.jpg ftp://127.0.0.1:2121/ --user cam_xxx:pass`), and watch the photo appear in the live gallery.
4. **Failure & Recovery Test**:
   - Stop the internet/API or pause the Bridge queue, upload a photo via FTP, verify it queues on disk (`~/.fluxget-c2c/queue.json`), restart the Bridge, and confirm automatic recovery without duplicate gallery entries.
5. **Cleanup**:
   - Remove the test camera profile from **Advanced Settings → Remove Camera Profile** and delete `~/.fluxget-c2c` if desired.
