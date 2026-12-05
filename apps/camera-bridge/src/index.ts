import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createControlServer } from './control-server.ts';
import { CameraFtpServer, type BridgeCameraAuthRecord } from './ftp-server.ts';
import { pickPrimaryLanIp } from './network.ts';
import { UploadQueueManager, type QueueItem } from './queue-manager.ts';

interface BridgeStateFile {
  bridgeId: string | null;
  deviceToken: string | null;
  serverUrl: string;
  deviceName: string;
}

const DATA_DIR = path.resolve(process.env.FLUXGET_BRIDGE_DATA_DIR || path.join(os.homedir(), '.fluxget-c2c'));
const STAGING_DIR = path.join(DATA_DIR, 'staging');
const STATE_PATH = path.join(DATA_DIR, 'bridge-state.json');

const FTP_PORT = Number(process.env.FLUXGET_FTP_PORT || 2121);
const CONTROL_PORT = Number(process.env.FLUXGET_CONTROL_PORT || 47821);
const PASSIVE_RANGE = process.env.FLUXGET_PASSIVE_RANGE || '50000-50050';
const [PASSIVE_MIN, PASSIVE_MAX] = PASSIVE_RANGE.split('-').map((n) => Number(n.trim()) || 50000);
const DEFAULT_SERVER_URL = process.env.FLUXGET_SERVER_URL || 'https://flowget.vercel.app';
const ALLOWED_ORIGINS = (
  process.env.FLUXGET_ALLOWED_ORIGINS ||
  'http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,https://flowget.vercel.app'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

async function loadState(): Promise<BridgeStateFile> {
  try {
    const raw = await fsp.readFile(STATE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<BridgeStateFile>;
    return {
      bridgeId: parsed.bridgeId ?? null,
      deviceToken: parsed.deviceToken ?? null,
      serverUrl: parsed.serverUrl || DEFAULT_SERVER_URL,
      deviceName: parsed.deviceName || `${os.hostname()} Bridge`,
    };
  } catch {
    return {
      bridgeId: null,
      deviceToken: null,
      serverUrl: DEFAULT_SERVER_URL,
      deviceName: `${os.hostname()} Bridge`,
    };
  }
}

async function saveState(state: BridgeStateFile): Promise<void> {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.writeFile(STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
}

async function main() {
  const state = await loadState();
  const camerasByUsername = new Map<string, BridgeCameraAuthRecord>();
  const camerasById = new Map<string, BridgeCameraAuthRecord>();

  const lanIp = pickPrimaryLanIp(process.env.FLUXGET_LAN_IP);
  const tlsCertPath = process.env.FLUXGET_TLS_CERT;
  const tlsKeyPath = process.env.FLUXGET_TLS_KEY;
  const tlsOptions =
    tlsCertPath && tlsKeyPath && fs.existsSync(tlsCertPath) && fs.existsSync(tlsKeyPath)
      ? { cert: fs.readFileSync(tlsCertPath), key: fs.readFileSync(tlsKeyPath) }
      : undefined;

  const reportTransfer = async (
    cameraProfileId: string,
    payload: {
      client_transfer_id: string;
      original_filename: string;
      mime_type: string;
      byte_size: number;
      sha256_hash?: string | null;
      status: string;
      photo_asset_id?: string | null;
      speed_kbps?: number | null;
      attempts?: number;
      error_code?: string | null;
      error_message?: string | null;
    },
  ) => {
    if (!state.deviceToken) return;
    await fetch(`${state.serverUrl.replace(/\/$/, '')}/api/v1/c2c/bridge/transfers`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-c2c-bridge-token': state.deviceToken,
      },
      body: JSON.stringify({ camera_profile_id: cameraProfileId, ...payload }),
    }).catch(() => null);
  };

  const queue = new UploadQueueManager({
    dataDir: DATA_DIR,
    stagingDir: STAGING_DIR,
    maxStagingBytes: Number(process.env.FLUXGET_MAX_STAGING_BYTES || 5 * 1024 * 1024 * 1024),
    minFreeDiskBytes: Number(process.env.FLUXGET_MIN_FREE_DISK_BYTES || 500 * 1024 * 1024),
    getServerUrl: () => state.serverUrl,
    getDeviceToken: () => state.deviceToken,
    getCameraEventId: (camId) => camerasById.get(camId)?.event_id ?? null,
    onItemStatusChange: (item: QueueItem) => {
      void reportTransfer(item.cameraProfileId, {
        client_transfer_id: `c2c-${item.id}`,
        original_filename: item.originalFilename,
        mime_type: item.mimeType,
        byte_size: item.byteSize,
        sha256_hash: item.sha256Hash,
        status: item.status,
        photo_asset_id: item.photoAssetId,
        speed_kbps: item.speedKbps,
        attempts: item.attempts,
        error_code: item.errorCode,
        error_message: item.errorMessage,
      });
    },
  });

  await queue.init();

  const ftpServer = new CameraFtpServer({
    bindHost: process.env.FLUXGET_FTP_BIND_HOST || '0.0.0.0',
    advertisedIp: lanIp,
    controlPort: FTP_PORT,
    passiveMinPort: PASSIVE_MIN,
    passiveMaxPort: Math.max(PASSIVE_MIN + 10, PASSIVE_MAX),
    stagingDir: STAGING_DIR,
    tlsOptions,
    lookupCamera: (username) => camerasByUsername.get(username),
    canAcceptFile: (filename) => queue.canAcceptFile(filename),
    onFileReceiving: (cameraId, filename) => {
      console.log(`[C2C FTP] Receiving ${filename} from camera ${cameraId}`);
    },
    onFileReceived: (file) => {
      const cam = camerasById.get(file.cameraProfileId);
      if (!cam) return;
      console.log(`[C2C FTP] Received ${file.originalFilename} (${file.byteSize} bytes) -> queuing for event ${cam.event_id}`);
      void queue.enqueue({
        cameraProfileId: file.cameraProfileId,
        eventId: cam.event_id,
        originalFilename: file.originalFilename,
        stagingPath: file.stagingPath,
        byteSize: file.byteSize,
      });
    },
    onAuthFailure: (username, remoteIp) => {
      console.warn(`[C2C FTP] Rejected login for "${username}" from ${remoteIp}`);
    },
  });

  const syncWithCloud = async () => {
    if (!state.deviceToken) return;
    const res = await fetch(`${state.serverUrl.replace(/\/$/, '')}/api/v1/c2c/bridge/heartbeat`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-c2c-bridge-token': state.deviceToken,
      },
      body: JSON.stringify({
        lan_ip: pickPrimaryLanIp(process.env.FLUXGET_LAN_IP),
        ftp_port: FTP_PORT,
        passive_port_range: `${PASSIVE_MIN}-${Math.max(PASSIVE_MIN + 10, PASSIVE_MAX)}`,
      }),
    }).catch(() => null);
    if (!res || !res.ok) return;
    const json = (await res.json().catch(() => null)) as {
      data?: { cameras?: BridgeCameraAuthRecord[] };
    } | null;
    if (!json?.data?.cameras) return;

    camerasByUsername.clear();
    camerasById.clear();
    for (const cam of json.data.cameras) {
      camerasByUsername.set(cam.ftp_username, cam);
      camerasById.set(cam.id, cam);
    }
  };

  const pairWithCode = async (input: { pairingCode: string; serverUrl?: string }) => {
    const targetUrl = (input.serverUrl || state.serverUrl).replace(/\/$/, '');
    const res = await fetch(`${targetUrl}/api/v1/c2c/bridge/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        pairing_code: input.pairingCode,
        device_name: state.deviceName,
        lan_ip: pickPrimaryLanIp(process.env.FLUXGET_LAN_IP),
        ftp_port: FTP_PORT,
        passive_port_range: `${PASSIVE_MIN}-${Math.max(PASSIVE_MIN + 10, PASSIVE_MAX)}`,
      }),
    });
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      data?: { bridge_id: string; device_token: string };
      error?: { message?: string };
    } | null;

    if (!res.ok || !json?.data?.device_token) {
      return { ok: false, error: json?.error?.message ?? 'Pairing failed' };
    }

    state.bridgeId = json.data.bridge_id;
    state.deviceToken = json.data.device_token;
    state.serverUrl = targetUrl;
    await saveState(state);
    await syncWithCloud();
    return { ok: true };
  };

  const pairArgIdx = process.argv.indexOf('--pair');
  if (pairArgIdx !== -1 && process.argv[pairArgIdx + 1]) {
    const res = await pairWithCode({ pairingCode: process.argv[pairArgIdx + 1] });
    console.log(res.ok ? '[C2C] Paired successfully!' : `[C2C] Pairing failed: ${res.error}`);
  }

  await ftpServer.start();
  await syncWithCloud();

  const controlServer = createControlServer({
    port: CONTROL_PORT,
    allowedOrigins: ALLOWED_ORIGINS,
    getState: () => ({
      paired: Boolean(state.deviceToken),
      bridgeId: state.bridgeId,
      deviceName: state.deviceName,
      serverUrl: state.serverUrl,
      ftpRunning: ftpServer.isRunning,
      ftpPort: FTP_PORT,
      passivePortRange: `${PASSIVE_MIN}-${Math.max(PASSIVE_MIN + 10, PASSIVE_MAX)}`,
      lanIp: pickPrimaryLanIp(process.env.FLUXGET_LAN_IP),
      camerasCount: camerasById.size,
    }),
    queue,
    onPair: pairWithCode,
    onStartFtp: () => ftpServer.start(),
    onStopFtp: () => ftpServer.stop(),
    onSyncNow: syncWithCloud,
  });

  controlServer.listen(CONTROL_PORT, '127.0.0.1', () => {
    console.log(`[FLUXGET Camera Bridge] Control API: http://127.0.0.1:${CONTROL_PORT}`);
    console.log(`[FLUXGET Camera Bridge] Camera FTP:  ftp://${lanIp}:${FTP_PORT} (PASV ${PASSIVE_MIN}-${Math.max(PASSIVE_MIN + 10, PASSIVE_MAX)})`);
  });

  const syncTimer = setInterval(() => void syncWithCloud(), 5000);

  const shutdown = async () => {
    clearInterval(syncTimer);
    queue.stop();
    await ftpServer.stop();
    controlServer.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[FLUXGET Camera Bridge] Fatal error:', err);
  process.exit(1);
});
