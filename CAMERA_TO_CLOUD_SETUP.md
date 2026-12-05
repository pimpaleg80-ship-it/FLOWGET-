# FLUXGET Camera-to-Cloud — Setup Guide & Compatibility Checklist

## 1. Quick Setup

1. **Apply Database Migration**: `migrations/postgres/007_camera_to_cloud.sql` runs automatically on server startup (or apply via Supabase SQL Editor).
2. **Start Local Camera Bridge** on the photographer's laptop (Node.js 22.12+):
   ```bash
   cd apps/camera-bridge
   FLUXGET_SERVER_URL=https://flowget.vercel.app npm start
   ```
3. **Open FLUXGET Studio → Camera-to-Cloud** (`/camera-to-cloud`):
   - Click **Connect a Camera**.
   - Select your brand & camera model, pick your Event, and click **Pair Bridge**.
   - Enter the displayed **LAN IP**, **FTP Port** (`2121`), **FTP Username**, and **FTP Password** into your camera's FTP menu, enable **Passive Mode**, and enable **Auto Transfer**.
4. **Shoot**: Photos stream over local LAN to the Bridge, queue durably on disk, upload in 3 MiB chunks to FLUXGET/Google Drive, and appear in the QR gallery automatically.

---

## 2. API Reference (`/api/v1/c2c`)

- `GET /api/v1/c2c/overview` — Photographer overview (bridges, camera profiles, transfer feed, counts).
- `POST /api/v1/c2c/bridges/pair-code` — Issue 10-minute pairing code (`C2C-XXXXXX`).
- `POST /api/v1/c2c/bridges/:bridgeId/revoke` — Revoke bridge device token.
- `POST /api/v1/c2c/cameras` — Register camera profile bound to an owned event; returns one-time FTP password.
- `POST /api/v1/c2c/cameras/:cameraId/rotate-credentials` — Rotate FTP password.
- `PATCH /api/v1/c2c/cameras/:cameraId` — Reassign event or pause/resume/disconnect camera.
- `DELETE /api/v1/c2c/cameras/:cameraId` — Remove camera profile.
- `POST /api/v1/c2c/bridge/pair` — Exchange pairing code for least-privilege `c2c_` device token.
- `POST /api/v1/c2c/bridge/heartbeat` — Bridge sync & active camera list (scrypt hashes only).
- `POST /api/v1/c2c/bridge/transfers` — Report live transfer status (`receiving` → `completed` / `failed` / `duplicate`).

---

## 3. Physical Camera Compatibility Checklist (All 22 Models)

> **Note:** Automated tests verify simulated FTP uploads and cloud ingestion. Physical camera testing is still required per body before live client events.

### Canon (7)
- [ ] **EOS R1** — Wi-Fi / Wired Ethernet / FTPS
- [ ] **EOS R3** — Wi-Fi / Wired Ethernet / FTPS
- [ ] **EOS R5** — Wi-Fi / FTPS
- [ ] **EOS R5 Mark II** — Wi-Fi / FTPS
- [ ] **EOS R6** — Wi-Fi / FTPS
- [ ] **EOS R6 Mark II** — Wi-Fi / FTPS
- [ ] **EOS-1D X Mark III** — Wired Ethernet / Wi-Fi / FTPS (**Requires Firmware 1.2.0+**)

### Sony (8)
- [ ] **Alpha 1** — Wi-Fi / Wired Ethernet / FTPS
- [ ] **Alpha 1 II** — Wi-Fi / Wired Ethernet / FTPS
- [ ] **Alpha 9 II** — Wi-Fi / Wired Ethernet / FTPS (Network1 menu)
- [ ] **Alpha 9 III** — Wi-Fi / Wired Ethernet / FTPS
- [ ] **Alpha 7 IV** — Wi-Fi / FTPS
- [ ] **Alpha 7R V** — Wi-Fi / FTPS
- [ ] **Alpha 7S III** — Wi-Fi / FTPS
- [ ] **Alpha 7C II** — Wi-Fi / FTPS

### Nikon (5)
- [ ] **Z9** — *Needs physical verification (Nikon internet/3rd-party FTP restrictions apply)*
- [ ] **Z8** — *Needs physical verification (Nikon internet/3rd-party FTP restrictions apply)*
- [ ] **Z6III** — *Needs physical verification (Nikon internet/3rd-party FTP restrictions apply)*
- [ ] **Z f** — *Needs physical verification*
- [ ] **D6** — *Needs physical verification*

### Fujifilm (2)
- [ ] **X-H2S** — **Requires FT-XH File Transmitter Grip** (Wired LAN / Wi-Fi / USB Tethering)
- [ ] **X-H2** — **Requires FT-XH File Transmitter Grip** (Wired LAN / Wi-Fi / USB Tethering)
