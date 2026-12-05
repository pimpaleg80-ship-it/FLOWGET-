import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { serve } from '@hono/node-server';
import { CameraFtpServer } from '../apps/camera-bridge/src/ftp-server.ts';
import { UploadQueueManager } from '../apps/camera-bridge/src/queue-manager.ts';
import { CAMERA_REGISTRY } from '../features/fluxget/camera-to-cloud/data/cameraRegistry.ts';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import type { AppContext } from '../src/context.ts';
import { verifyFtpPassword } from '../src/services/c2c/c2c.service.ts';
import { ImageJobService } from '../src/services/images/image-job.service.ts';

async function runRealFtpUpload(opts: {
  host: string;
  port: number;
  username: string;
  password: string;
  filename: string;
  payload: Buffer;
}): Promise<{ code: number; message: string }> {
  return new Promise((resolve, reject) => {
    const ctrl = net.createConnection({ host: opts.host, port: opts.port });
    let buf = '';
    let step = 0;

    const send = (cmd: string) => ctrl.write(`${cmd}\r\n`);

    const onLine = (line: string) => {
      const code = Number(line.slice(0, 3));
      if (line.startsWith('220 ') && step === 0) {
        step = 1;
        send(`USER ${opts.username}`);
      } else if (code === 331 && step === 1) {
        step = 2;
        send(`PASS ${opts.password}`);
      } else if (code === 530) {
        ctrl.end();
        resolve({ code, message: line });
      } else if (code === 230 && step === 2) {
        step = 3;
        send('TYPE I');
      } else if (code === 200 && step === 3) {
        step = 4;
        send('PASV');
      } else if (code === 227 && step === 4) {
        const m = /\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/.exec(line);
        if (!m) return reject(new Error(`Bad PASV response: ${line}`));
        const dataHost = `${m[1]}.${m[2]}.${m[3]}.${m[4]}`;
        const dataPort = Number(m[5]) * 256 + Number(m[6]);
        step = 5;
        const dataSock = net.createConnection({ host: dataHost, port: dataPort }, () => {
          send(`STOR ${opts.filename}`);
        });
        (ctrl as unknown as { _dataSock?: net.Socket })._dataSock = dataSock;
      } else if (code === 150 && step === 5) {
        const dataSock = (ctrl as unknown as { _dataSock?: net.Socket })._dataSock!;
        dataSock.end(opts.payload);
      } else if ((code === 226 || code >= 500) && step >= 4) {
        ctrl.end();
        resolve({ code, message: line });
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

describe('FLUXGET Camera-to-Cloud (C2C) Module', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let app: Awaited<ReturnType<typeof createApp>>['app'];
  let server: http.Server;
  let baseUrl: string;
  let photographerToken: string;
  let otherPhotographerToken: string;
  let eventId: string;
  let otherEventId: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxget-c2c-'));
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AUTH_MODE: 'local',
      DB_DRIVER: 'sqlite',
      STORAGE_MODE: 'local',
      SQLITE_PATH: path.join(tmpDir, 'c2c.db'),
      LOCAL_STORAGE_DIR: path.join(tmpDir, 'storage'),
      LOCAL_STAGING_DIR: path.join(tmpDir, 'staging'),
      LOCAL_PREVIEW_DIR: path.join(tmpDir, 'previews'),
      ENCRYPTION_KEY: 'test-encryption-key-for-c2c-32-bytes!',
      JWT_SECRET: 'test-jwt-secret-c2c-32-bytes!!',
      ADMIN_EMAIL: 'admin-c2c@fluxget.test',
      ADMIN_PASSWORD: 'AdminPassword123!',
    });

    const created = await createApp(cfg);
    app = created.app;
    ctx = created.ctx;

    await new Promise<void>((resolve) => {
      server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, (info) => {
        baseUrl = `http://127.0.0.1:${info.port}`;
        resolve();
      }) as unknown as http.Server;
    });

    // Register two separate photographers via admin invite + login for tenant isolation tests.
    const adminLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: ctx.config.localAdminEmail, password: ctx.config.localAdminPassword }),
    });
    const adminJwt = ((await adminLogin.json()) as { data: { access_token: string } }).data.access_token;

    await app.request('/api/v1/admin/photographers/invite', {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'photo-a@fluxget.test', full_name: 'Studio A', password: 'Password123!', activate_immediately: true }),
    });
    await app.request('/api/v1/admin/photographers/invite', {
      method: 'POST',
      headers: { authorization: `Bearer ${adminJwt}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'photo-b@fluxget.test', full_name: 'Studio B', password: 'Password123!', activate_immediately: true }),
    });

    photographerToken = ((await (await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'photo-a@fluxget.test', password: 'Password123!' }),
    })).json()) as { data: { access_token: string } }).data.access_token;

    otherPhotographerToken = ((await (await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'photo-b@fluxget.test', password: 'Password123!' }),
    })).json()) as { data: { access_token: string } }).data.access_token;

    const evARes = await app.request('/api/albums', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${photographerToken}` },
      body: JSON.stringify({ name: 'Royal Wedding A', event_date: '2026-12-10' }),
    });
    assert.equal(evARes.status, 201);
    eventId = ((await evARes.json()) as { data: { album: { id: string } } }).data.album.id;

    const evBRes = await app.request('/api/albums', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${otherPhotographerToken}` },
      body: JSON.stringify({ name: 'Private Event B', event_date: '2026-12-10' }),
    });
    assert.equal(evBRes.status, 201);
    otherEventId = ((await evBRes.json()) as { data: { album: { id: string } } }).data.album.id;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('contains exact 22 camera models with accurate manufacturer constraints and none pre-marked tested', () => {
    assert.equal(CAMERA_REGISTRY.length, 22);
    assert.equal(CAMERA_REGISTRY.filter((c) => c.brand === 'Canon').length, 7);
    assert.equal(CAMERA_REGISTRY.filter((c) => c.brand === 'Sony').length, 8);
    assert.equal(CAMERA_REGISTRY.filter((c) => c.brand === 'Nikon').length, 5);
    assert.equal(CAMERA_REGISTRY.filter((c) => c.brand === 'Fujifilm').length, 2);
    assert.equal(CAMERA_REGISTRY.filter((c) => c.compatibilityStatus === 'tested').length, 0);

    const dx3 = CAMERA_REGISTRY.find((c) => c.modelName === 'EOS-1D X Mark III');
    assert.ok(dx3?.firmwareRequirement?.includes('1.2.0'));

    const fujis = CAMERA_REGISTRY.filter((c) => c.brand === 'Fujifilm');
    assert.ok(fujis.every((f) => f.requiredAccessories.some((a) => a.includes('FT-XH'))));

    const nikonFlags = CAMERA_REGISTRY.filter((c) => ['Z9', 'Z8', 'Z6III'].includes(c.modelName));
    assert.ok(nikonFlags.every((n) => n.compatibilityStatus === 'needs_verification'));
  });

  it('enforces pairing, scrypt hashing, tenant event isolation, real FTP upload, dedup, RAW preservation, and queue recovery', async () => {
    // 1. Tenant isolation: Studio A cannot bind camera to Studio B event
    const forbiddenCam = await app.request('/api/v1/c2c/cameras', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${photographerToken}` },
      body: JSON.stringify({ model_id: 'canon-eos-r5', event_id: otherEventId }),
    });
    assert.equal(forbiddenCam.status, 404);

    // 2. Pair Bridge via pairing code
    const pairCodeRes = await app.request('/api/v1/c2c/bridges/pair-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${photographerToken}` },
      body: JSON.stringify({ device_name: 'MacBook Pro Test' }),
    });
    assert.equal(pairCodeRes.status, 201);
    const { bridge_id, pairing_code } = ((await pairCodeRes.json()) as { data: { bridge_id: string; pairing_code: string } }).data;

    const bridgePairRes = await app.request('/api/v1/c2c/bridge/pair', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pairing_code, lan_ip: '127.0.0.1', ftp_port: 2121 }),
    });
    assert.equal(bridgePairRes.status, 200);
    const { device_token } = ((await bridgePairRes.json()) as { data: { device_token: string } }).data;
    assert.ok(device_token.startsWith('c2c_'));

    // 3. Create camera profile for Studio A event
    const camRes = await app.request('/api/v1/c2c/cameras', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${photographerToken}` },
      body: JSON.stringify({ model_id: 'canon-eos-r5', event_id: eventId, bridge_id, sub_event_label: 'Reception' }),
    });
    assert.equal(camRes.status, 201);
    const { camera, ftp_password } = ((await camRes.json()) as {
      data: { camera: { id: string; ftp_username: string }; ftp_password: string };
    }).data;

    // Verify password is stored hashed (never plaintext)
    const dbCam = await ctx.db.get<{ ftp_password_hash: string }>(
      `SELECT ftp_password_hash FROM c2c_camera_profiles WHERE id = $1`,
      [camera.id],
    );
    assert.ok(dbCam && dbCam.ftp_password_hash.startsWith('scrypt$'));
    assert.ok(!dbCam.ftp_password_hash.includes(ftp_password));
    assert.equal(verifyFtpPassword(ftp_password, dbCam.ftp_password_hash), true);

    // 4. Bridge heartbeat returns synced camera
    const hbRes = await app.request('/api/v1/c2c/bridge/heartbeat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-c2c-bridge-token': device_token },
      body: JSON.stringify({ lan_ip: '127.0.0.1', ftp_port: 2121 }),
    });
    assert.equal(hbRes.status, 200);
    const syncedCameras = ((await hbRes.json()) as { data: { cameras: Array<{ id: string; event_id: string; ftp_username: string; ftp_password_hash: string; display_name: string; status: string }> } }).data.cameras;
    assert.equal(syncedCameras.length, 1);

    // 5. Start real local FTP server + QueueManager
    const bridgeDataDir = path.join(tmpDir, 'bridge-data');
    const bridgeStagingDir = path.join(bridgeDataDir, 'staging');
    const queue = new UploadQueueManager({
      dataDir: bridgeDataDir,
      stagingDir: bridgeStagingDir,
      maxStagingBytes: 100 * 1024 * 1024,
      minFreeDiskBytes: 10 * 1024 * 1024,
      getServerUrl: () => baseUrl,
      getDeviceToken: () => device_token,
      getCameraEventId: () => eventId,
    });
    await queue.init();

    const ftpPort = 21210 + Math.floor(Math.random() * 1000);
    const ftpServer = new CameraFtpServer({
      bindHost: '127.0.0.1',
      advertisedIp: '127.0.0.1',
      controlPort: ftpPort,
      passiveMinPort: 51000,
      passiveMaxPort: 51020,
      stagingDir: bridgeStagingDir,
      lookupCamera: (u) => syncedCameras.find((c) => c.ftp_username === u),
      canAcceptFile: (filename) => queue.canAcceptFile(filename),
      onFileReceived: (file) => {
        void queue.enqueue({
          cameraProfileId: file.cameraProfileId,
          eventId,
          originalFilename: file.originalFilename,
          stagingPath: file.stagingPath,
          byteSize: file.byteSize,
        });
      },
    });
    await ftpServer.start();

    try {
      // Bad password rejected
      const badLogin = await runRealFtpUpload({
        host: '127.0.0.1',
        port: ftpPort,
        username: camera.ftp_username,
        password: 'wrong-password',
        filename: 'bad.jpg',
        payload: Buffer.from([0xff, 0xd8, 0xff]),
      });
      assert.equal(badLogin.code, 530);

      // Unsupported extension rejected
      const badExt = await runRealFtpUpload({
        host: '127.0.0.1',
        port: ftpPort,
        username: camera.ftp_username,
        password: ftp_password,
        filename: 'malware.exe',
        payload: Buffer.from('MZ'),
      });
      assert.equal(badExt.code, 553);

      // Real JPEG upload via FTP PASV
      const fakeJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 0x11)]);
      const goodJpg = await runRealFtpUpload({
        host: '127.0.0.1',
        port: ftpPort,
        username: camera.ftp_username,
        password: ftp_password,
        filename: 'IMG_0001.jpg',
        payload: fakeJpeg,
      });
      assert.equal(goodJpg.code, 226);

      // Wait for UploadQueueManager to finish 3 MiB chunked upload
      for (let i = 0; i < 40; i++) {
        if (queue.getSnapshot().stats.uploaded >= 1) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      const snap1 = queue.getSnapshot();
      assert.equal(snap1.stats.uploaded, 1);
      assert.equal(snap1.items[0].status, 'completed');
      // Staging file deleted after cloud confirmation
      assert.equal(fs.existsSync(snap1.items[0].stagingPath), false);

      // Duplicate JPEG rejected via SHA-256 deduplication
      const dupJpg = await runRealFtpUpload({
        host: '127.0.0.1',
        port: ftpPort,
        username: camera.ftp_username,
        password: ftp_password,
        filename: 'IMG_0001_COPY.jpg',
        payload: fakeJpeg,
      });
      assert.equal(dupJpg.code, 226);
      for (let i = 0; i < 30; i++) {
        if (queue.getSnapshot().items.some((it) => it.originalFilename === 'IMG_0001_COPY.jpg' && it.status === 'duplicate')) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.equal(
        queue.getSnapshot().items.find((it) => it.originalFilename === 'IMG_0001_COPY.jpg')?.status,
        'duplicate',
      );

      // Real CR3 RAW upload preserved without Sharp failure
      const fakeCr3 = Buffer.concat([
        Buffer.from([0x00, 0x00, 0x00, 0x18]),
        Buffer.from('ftypcrx ', 'ascii'),
        Buffer.alloc(160, 0x22),
      ]);
      const rawUp = await runRealFtpUpload({
        host: '127.0.0.1',
        port: ftpPort,
        username: camera.ftp_username,
        password: ftp_password,
        filename: 'IMG_0002.cr3',
        payload: fakeCr3,
      });
      assert.equal(rawUp.code, 226);
      for (let i = 0; i < 40; i++) {
        if (queue.getSnapshot().items.some((it) => it.originalFilename === 'IMG_0002.cr3' && it.status === 'completed')) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      const rawItem = queue.getSnapshot().items.find((it) => it.originalFilename === 'IMG_0002.cr3');
      assert.equal(rawItem?.status, 'completed');
      assert.ok(rawItem?.photoAssetId);

      // ImageJobService marks RAW asset 'ready' instead of failing Sharp decode
      const jobSvc = new ImageJobService(ctx);
      await jobSvc.processPendingBatch(10);
      const rawAsset = await ctx.db.get<{ status: string }>(
        `SELECT status FROM photo_assets WHERE id = $1`,
        [rawItem!.photoAssetId],
      );
      assert.equal(rawAsset?.status, 'ready');
    } finally {
      queue.stop();
      await ftpServer.stop();
    }

    // 6. Queue persistence & recovery after restart
    const recoveryStaging = path.join(bridgeStagingDir, 'recovered.jpg');
    const recoveryPayload = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), Buffer.alloc(128, 0x33)]);
    fs.writeFileSync(recoveryStaging, recoveryPayload);
    const queueFile = JSON.parse(fs.readFileSync(path.join(bridgeDataDir, 'queue.json'), 'utf8')) as {
      items: unknown[];
      completedHashes: string[];
    };
    queueFile.items.unshift({
      id: 'recover-1',
      cameraProfileId: camera.id,
      eventId,
      originalFilename: 'recovered.jpg',
      mimeType: 'image/jpeg',
      stagingPath: recoveryStaging,
      byteSize: recoveryPayload.length,
      sha256Hash: null,
      status: 'uploading', // Simulates crash mid-upload
      attempts: 1,
      nextRetryAt: Date.now(),
      speedKbps: null,
      photoAssetId: null,
      errorCode: null,
      errorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    fs.writeFileSync(path.join(bridgeDataDir, 'queue.json'), JSON.stringify(queueFile));

    const recoveredQueue = new UploadQueueManager({
      dataDir: bridgeDataDir,
      stagingDir: bridgeStagingDir,
      maxStagingBytes: 100 * 1024 * 1024,
      minFreeDiskBytes: 10 * 1024 * 1024,
      getServerUrl: () => baseUrl,
      getDeviceToken: () => device_token,
      getCameraEventId: () => eventId,
    });
    await recoveredQueue.init();
    for (let i = 0; i < 40; i++) {
      if (recoveredQueue.getSnapshot().items.find((it) => it.id === 'recover-1')?.status === 'completed') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(recoveredQueue.getSnapshot().items.find((it) => it.id === 'recover-1')?.status, 'completed');
    recoveredQueue.stop();
  });
});
