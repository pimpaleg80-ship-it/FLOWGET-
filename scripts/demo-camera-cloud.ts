import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { serve } from '@hono/node-server';
import sharp from 'sharp';
import { createControlServer } from '../apps/camera-bridge/src/control-server.ts';
import { CameraFtpServer, type BridgeCameraAuthRecord } from '../apps/camera-bridge/src/ftp-server.ts';
import { UploadQueueManager } from '../apps/camera-bridge/src/queue-manager.ts';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';

async function ftpUpload(host: string, port: number, user: string, pass: string, filename: string, payload: Buffer) {
  return new Promise<{ code: number; line: string }>((resolve, reject) => {
    const ctrl = net.createConnection({ host, port });
    let buf = '';
    let step = 0;
    let dataSock: net.Socket | null = null;
    const send = (c: string) => ctrl.write(`${c}\r\n`);

    const onLine = (line: string) => {
      const code = Number(line.slice(0, 3));
      if (line.startsWith('220 ') && step === 0) { step = 1; send(`USER ${user}`); }
      else if (code === 331 && step === 1) { step = 2; send(`PASS ${pass}`); }
      else if (code === 230 && step === 2) { step = 3; send('TYPE I'); }
      else if (code === 200 && step === 3) { step = 4; send('PASV'); }
      else if (code === 227 && step === 4) {
        const m = /\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/.exec(line);
        if (!m) return reject(new Error(`Bad PASV: ${line}`));
        step = 5;
        dataSock = net.createConnection({ host: `${m[1]}.${m[2]}.${m[3]}.${m[4]}`, port: Number(m[5]) * 256 + Number(m[6]) }, () => {
          send(`STOR ${filename}`);
        });
      } else if (code === 150 && step === 5) {
        dataSock?.end(payload);
      } else if ((code === 226 || code >= 500) && step >= 4) {
        ctrl.end();
        resolve({ code, line });
      }
    };

    ctrl.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      let idx: number;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).replace(/\r$/, '');
        buf = buf.slice(idx + 1);
        onLine(line);
      }
    });
    ctrl.on('error', reject);
  });
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-c2c-demo-'));
  console.log(`[DEMO] Isolated workspace: ${tmpDir}`);

  const cfg = loadConfig({
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    DB_DRIVER: 'sqlite',
    STORAGE_MODE: 'local',
    SQLITE_PATH: path.join(tmpDir, 'demo.db'),
    LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
    LOCAL_STAGING_DIR: path.join(tmpDir, 'staging'),
    LOCAL_PREVIEW_DIR: path.join(tmpDir, 'previews'),
    ENCRYPTION_KEY: 'demo-encryption-key-for-c2c-32-bytes!',
    JWT_SECRET: 'demo-jwt-secret-c2c-32-bytes!!',
    ADMIN_EMAIL: 'demo-admin@fluxget.test',
    ADMIN_PASSWORD: 'DemoAdminPassword123!',
  });

  const { app, ctx } = await createApp(cfg);
  let baseUrl = '';
  const server = await new Promise<http.Server>((resolve) => {
    const s = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, (info) => {
      baseUrl = `http://127.0.0.1:${info.port}`;
      resolve(s as unknown as http.Server);
    });
  });
  console.log(`[DEMO] Isolated FLUXGET API listening on ${baseUrl}`);

  const adminToken = ((await (await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: cfg.localAdminEmail, password: cfg.localAdminPassword }),
  })).json()) as { data: { access_token: string } }).data.access_token;

  await fetch(`${baseUrl}/api/v1/admin/photographers/invite`, {
    method: 'POST',
    headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'demo-studio@fluxget.test', full_name: 'Demo Studio', password: 'DemoPassword123!', activate_immediately: true }),
  });

  const token = ((await (await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'demo-studio@fluxget.test', password: 'DemoPassword123!' }),
  })).json()) as { data: { access_token: string } }).data.access_token;

  const ev = ((await (await fetch(`${baseUrl}/api/albums`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Demo Wedding Reception', event_date: '2026-12-15' }),
  })).json()) as { data: { album: { id: string } } }).data.album;

  const pairCode = ((await (await fetch(`${baseUrl}/api/v1/c2c/bridges/pair-code`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ device_name: 'Demo Laptop Bridge' }),
  })).json()) as { data: { pairing_code: string } }).data.pairing_code;

  const pairRes = ((await (await fetch(`${baseUrl}/api/v1/c2c/bridge/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pairing_code: pairCode, lan_ip: '127.0.0.1', ftp_port: 21215 }),
  })).json()) as { data: { bridge_id: string; device_token: string } }).data;

  const cam = ((await (await fetch(`${baseUrl}/api/v1/c2c/cameras`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model_id: 'sony-a7-iv', event_id: ev.id, bridge_id: pairRes.bridge_id, sub_event_label: 'Cocktail Hour' }),
  })).json()) as { data: { camera: { id: string; ftp_username: string }; ftp_password: string } }).data;

  const hb = ((await (await fetch(`${baseUrl}/api/v1/c2c/bridge/heartbeat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-c2c-bridge-token': pairRes.device_token },
    body: JSON.stringify({ lan_ip: '127.0.0.1', ftp_port: 21215 }),
  })).json()) as { data: { cameras: BridgeCameraAuthRecord[] } }).data.cameras;

  const bridgeData = path.join(tmpDir, 'bridge');
  const queue = new UploadQueueManager({
    dataDir: bridgeData,
    stagingDir: path.join(bridgeData, 'staging'),
    maxStagingBytes: 50 * 1024 * 1024,
    minFreeDiskBytes: 5 * 1024 * 1024,
    getServerUrl: () => baseUrl,
    getDeviceToken: () => pairRes.device_token,
    getCameraEventId: () => ev.id,
  });
  await queue.init();

  const ftpPort = 21215;
  const ftp = new CameraFtpServer({
    bindHost: '127.0.0.1',
    advertisedIp: '127.0.0.1',
    controlPort: ftpPort,
    passiveMinPort: 51500,
    passiveMaxPort: 51520,
    stagingDir: path.join(bridgeData, 'staging'),
    lookupCamera: (u) => hb.find((c) => c.ftp_username === u),
    canAcceptFile: (f) => queue.canAcceptFile(f),
    onFileReceived: (f) => {
      void queue.enqueue({
        cameraProfileId: f.cameraProfileId,
        eventId: ev.id,
        originalFilename: f.originalFilename,
        stagingPath: f.stagingPath,
        byteSize: f.byteSize,
      });
    },
  });
  await ftp.start();

  const control = createControlServer({
    port: 0,
    allowedOrigins: [baseUrl],
    getState: () => ({
      paired: true,
      bridgeId: pairRes.bridge_id,
      deviceName: 'Demo Laptop Bridge',
      serverUrl: baseUrl,
      ftpRunning: ftp.isRunning,
      ftpPort,
      passivePortRange: '51500-51520',
      lanIp: '127.0.0.1',
      camerasCount: hb.length,
    }),
    queue,
    onPair: async () => ({ ok: true }),
    onStartFtp: () => ftp.start(),
    onStopFtp: () => ftp.stop(),
    onSyncNow: async () => {},
  });

  // Generate a real 800x600 test JPEG using Sharp
  const testJpeg = await sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 122, g: 12, b: 46 } },
  })
    .jpeg({ quality: 88 })
    .toBuffer();

  console.log(`[DEMO] Sending test JPEG (${testJpeg.length} bytes) via real TCP PASV FTP...`);
  const up1 = await ftpUpload('127.0.0.1', ftpPort, cam.camera.ftp_username, cam.ftp_password, 'DSC0001.jpg', testJpeg);
  console.log(`[DEMO] FTP response: ${up1.line}`);

  for (let i = 0; i < 40; i++) {
    if (queue.getSnapshot().stats.uploaded >= 1) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  console.log('[DEMO] Queue snapshot after upload:', JSON.stringify(queue.getSnapshot().stats));

  // Verify duplicate detection
  await ftpUpload('127.0.0.1', ftpPort, cam.camera.ftp_username, cam.ftp_password, 'DSC0001_DUP.jpg', testJpeg);
  for (let i = 0; i < 30; i++) {
    if (queue.getSnapshot().items.some((x) => x.status === 'duplicate')) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  console.log('[DEMO] Duplicate check:', queue.getSnapshot().items.find((x) => x.originalFilename === 'DSC0001_DUP.jpg')?.status);

  const mediaRes = (await (await fetch(`${baseUrl}/api/albums/${ev.id}/media`, {
    headers: { authorization: `Bearer ${token}` },
  })).json()) as { data: { items: Array<{ id: string; original_filename: string }> } };
  console.log(`[DEMO] Event gallery media count: ${mediaRes.data.items.length}`, mediaRes.data.items.map((m) => m.original_filename));

  queue.stop();
  await ftp.stop();
  control.close();
  await new Promise<void>((r) => server.close(() => r()));
  await ctx.db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log('[DEMO] Completed and cleaned up.');
}

main().catch((err) => {
  console.error('[DEMO] Failed:', err);
  process.exit(1);
});
