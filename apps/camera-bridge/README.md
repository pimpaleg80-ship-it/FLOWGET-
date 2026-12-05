# FLUXGET Camera Bridge

Lightweight local Node.js companion service that receives camera photos via FTP/FTPS on your private LAN and forwards them securely in 3 MiB chunks to FLUXGET (`Google Drive` + `Sharp` + `QR Gallery`).

## Quick Start

Requires **Node.js 22.12+** (native TypeScript execution).

```bash
cd apps/camera-bridge
npm start
```

Or pair immediately from CLI using a pairing code generated on `/camera-to-cloud`:

```bash
node src/index.ts --pair C2C-XXXXXX
```

## Configuration (Environment Variables)

| Variable | Default | Purpose |
|---|---|---|
| `FLUXGET_SERVER_URL` | `https://flowget.vercel.app` | Target FLUXGET API base URL (`http://localhost:3000` for local dev) |
| `FLUXGET_FTP_PORT` | `2121` | Local FTP control port (`21` if camera requires standard port) |
| `FLUXGET_PASSIVE_RANGE` | `50000-50050` | Restricted passive data port range |
| `FLUXGET_CONTROL_PORT` | `47821` | Localhost-only control API port for the FLUXGET web app |
| `FLUXGET_LAN_IP` | Auto-detected | Override advertised LAN IPv4 address |
| `FLUXGET_TLS_CERT` / `FLUXGET_TLS_KEY` | Unset | Optional PEM certificate + key to enable FTPS (`AUTH TLS`) |
| `FLUXGET_BRIDGE_DATA_DIR` | `~/.fluxget-c2c` | Queue state & temporary staging directory |

## Windows Firewall Note

- Allow Node.js on **Private Networks only** (never Public Networks) when Windows Defender Firewall prompts.
- If using port `21` on Windows, run from an elevated terminal or use the default `2121` where camera firmware permits custom ports.
- Never forward FTP ports on your router or expose the bridge to the public internet.
