import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { getFormatByFilename } from '../../../features/fluxget/camera-to-cloud/data/cameraRegistry.ts';

export type QueueItemStatus = 'received' | 'processing' | 'uploading' | 'completed' | 'failed' | 'duplicate';

export interface QueueItem {
  id: string;
  cameraProfileId: string;
  eventId: string;
  originalFilename: string;
  mimeType: string;
  stagingPath: string;
  byteSize: number;
  sha256Hash: string | null;
  status: QueueItemStatus;
  attempts: number;
  nextRetryAt: number;
  speedKbps: number | null;
  photoAssetId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface QueueManagerOptions {
  dataDir: string;
  stagingDir: string;
  maxStagingBytes: number;
  minFreeDiskBytes: number;
  getServerUrl: () => string;
  getDeviceToken: () => string | null;
  getCameraEventId: (cameraProfileId: string) => string | null;
  onItemStatusChange?: (item: QueueItem) => void;
}

const CHUNK_SIZE = 3 * 1024 * 1024; // 3 MiB matching FLUXGET resumable upload pipeline
const RETRY_DELAYS_MS = [2000, 5000, 15000, 30000, 60000];

export class UploadQueueManager {
  private opts: QueueManagerOptions;
  private queuePath: string;
  private items: QueueItem[] = [];
  private completedHashes = new Set<string>();
  private paused = false;
  private processing = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(opts: QueueManagerOptions) {
    this.opts = opts;
    this.queuePath = path.join(opts.dataDir, 'queue.json');
  }

  get isPaused(): boolean {
    return this.paused;
  }

  async init(): Promise<void> {
    await fsp.mkdir(this.opts.dataDir, { recursive: true });
    await fsp.mkdir(this.opts.stagingDir, { recursive: true });
    try {
      const raw = await fsp.readFile(this.queuePath, 'utf8');
      const parsed = JSON.parse(raw) as { items?: QueueItem[]; completedHashes?: string[] };
      this.items = (parsed.items ?? []).map((it) =>
        it.status === 'processing' || it.status === 'uploading'
          ? { ...it, status: 'received', nextRetryAt: Date.now() }
          : it,
      );
      for (const h of parsed.completedHashes ?? []) {
        this.completedHashes.add(h);
      }
    } catch {
      this.items = [];
    }
    await this.persist();
    this.timer = setInterval(() => void this.processNext(), 1000);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    void this.processNext();
  }

  getDiskHealth(): { freeBytes: number; stagingBytes: number; ok: boolean } {
    let freeBytes = Number.MAX_SAFE_INTEGER;
    try {
      const stat = fs.statfsSync(this.opts.stagingDir);
      freeBytes = Number(stat.bavail) * Number(stat.bsize);
    } catch {
      // Fallback if statfsSync unavailable.
    }
    const stagingBytes = this.items
      .filter((i) => i.status !== 'completed' && i.status !== 'duplicate')
      .reduce((acc, i) => acc + i.byteSize, 0);
    const ok = freeBytes >= this.opts.minFreeDiskBytes && stagingBytes < this.opts.maxStagingBytes;
    return { freeBytes, stagingBytes, ok };
  }

  canAcceptFile(filename: string): { ok: boolean; reason?: string } {
    const format = getFormatByFilename(filename);
    if (!format) {
      return { ok: false, reason: `Unsupported photo format: ${filename}` };
    }
    const disk = this.getDiskHealth();
    if (!disk.ok) {
      return { ok: false, reason: 'Local disk free space or staging limit reached' };
    }
    return { ok: true };
  }

  getSnapshot() {
    let uploaded = 0;
    let pending = 0;
    let failed = 0;
    for (const item of this.items) {
      if (item.status === 'completed' || item.status === 'duplicate') uploaded++;
      else if (item.status === 'failed') failed++;
      else pending++;
    }
    return {
      paused: this.paused,
      disk: this.getDiskHealth(),
      stats: { total: this.items.length, uploaded, pending, failed },
      items: this.items.slice(0, 50),
    };
  }

  async enqueue(input: {
    cameraProfileId: string;
    eventId: string;
    originalFilename: string;
    stagingPath: string;
    byteSize: number;
  }): Promise<QueueItem> {
    const format = getFormatByFilename(input.originalFilename);
    const now = new Date().toISOString();
    const item: QueueItem = {
      id: crypto.randomUUID(),
      cameraProfileId: input.cameraProfileId,
      eventId: input.eventId,
      originalFilename: input.originalFilename,
      mimeType: format?.mime ?? 'application/octet-stream',
      stagingPath: input.stagingPath,
      byteSize: input.byteSize,
      sha256Hash: null,
      status: 'received',
      attempts: 0,
      nextRetryAt: Date.now(),
      speedKbps: null,
      photoAssetId: null,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };
    this.items.unshift(item);
    if (this.items.length > 200) this.items = this.items.slice(0, 200);
    await this.persist();
    this.opts.onItemStatusChange?.(item);
    void this.processNext();
    return item;
  }

  async retryItem(itemId: string): Promise<boolean> {
    const normalizedId = itemId.startsWith('c2c-') ? itemId.slice(4) : itemId;
    const item = this.items.find((i) => i.id === normalizedId || i.id === itemId);
    if (!item || item.status !== 'failed') return false;
    item.status = 'received';
    item.nextRetryAt = Date.now();
    item.errorCode = null;
    item.errorMessage = null;
    item.updatedAt = new Date().toISOString();
    await this.persist();
    this.opts.onItemStatusChange?.(item);
    void this.processNext();
    return true;
  }

  private async persist(): Promise<void> {
    const payload = JSON.stringify({
      items: this.items,
      completedHashes: Array.from(this.completedHashes).slice(-1000),
    });
    await fsp.writeFile(this.queuePath, payload, 'utf8');
  }

  private async computeSha256(filePath: string): Promise<string> {
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(filePath)) {
      hash.update(chunk as Buffer);
    }
    return hash.digest('hex');
  }

  async processNext(): Promise<void> {
    if (this.paused || this.processing) return;
    const token = this.opts.getDeviceToken();
    if (!token) return;

    const nowMs = Date.now();
    const item = this.items.find((i) => i.status === 'received' && i.nextRetryAt <= nowMs);
    if (!item) return;

    this.processing = true;
    try {
      await this.uploadItem(item, token);
    } finally {
      this.processing = false;
    }
  }

  private async uploadItem(item: QueueItem, deviceToken: string): Promise<void> {
    const updateStatus = async (status: QueueItemStatus, extra: Partial<QueueItem> = {}) => {
      Object.assign(item, extra, { status, updatedAt: new Date().toISOString() });
      await this.persist();
      this.opts.onItemStatusChange?.(item);
    };

    try {
      await fsp.access(item.stagingPath);
    } catch {
      await updateStatus('failed', {
        errorCode: 'STAGING_MISSING',
        errorMessage: 'Local staging file missing; cannot recover upload.',
      });
      return;
    }

    await updateStatus('processing');
    if (!item.sha256Hash) {
      item.sha256Hash = await this.computeSha256(item.stagingPath);
    }

    const eventId = this.opts.getCameraEventId(item.cameraProfileId) ?? item.eventId;
    item.eventId = eventId;
    const dedupKey = `${eventId}:${item.sha256Hash}`;
    if (this.completedHashes.has(dedupKey)) {
      await fsp.rm(item.stagingPath, { force: true }).catch(() => null);
      await updateStatus('duplicate', { errorMessage: 'Skipped duplicate photo (matching SHA-256).' });
      return;
    }

    const serverUrl = this.opts.getServerUrl().replace(/\/$/, '');
    const commonHeaders = {
      'x-c2c-bridge-token': deviceToken,
      'x-c2c-camera-id': item.cameraProfileId,
    };

    try {
      await updateStatus('uploading', { attempts: item.attempts + 1 });
      const initRes = await fetch(`${serverUrl}/api/albums/${eventId}/upload`, {
        method: 'POST',
        headers: { ...commonHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          client_upload_id: `c2c-${item.id}`,
          filename: item.originalFilename,
          mime_type: item.mimeType,
          byte_size: item.byteSize,
          sha256_hash: item.sha256Hash,
        }),
      });
      const initJson = (await initRes.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: { id: string; uploaded_bytes?: number };
        error?: { code?: string; message?: string };
        existing_photo_id?: string;
      };

      if (initRes.status === 409 && initJson.error?.code === 'DUPLICATE_PHOTO') {
        this.completedHashes.add(dedupKey);
        await fsp.rm(item.stagingPath, { force: true }).catch(() => null);
        await updateStatus('duplicate', {
          photoAssetId: initJson.existing_photo_id ?? null,
          errorMessage: 'Already in event gallery (SHA-256 match).',
        });
        return;
      }

      if (!initRes.ok || !initJson.data?.id) {
        throw new Error(initJson.error?.message ?? `Upload init failed (${initRes.status})`);
      }

      const sessionId = initJson.data.id;
      let offset = Number(initJson.data.uploaded_bytes ?? 0);
      const startedAt = Date.now();
      const fh = await fsp.open(item.stagingPath, 'r');

      try {
        while (offset < item.byteSize) {
          const len = Math.min(CHUNK_SIZE, item.byteSize - offset);
          const buf = Buffer.allocUnsafe(len);
          const { bytesRead } = await fh.read(buf, 0, len, offset);
          const slice = bytesRead === len ? buf : buf.subarray(0, bytesRead);
          const endByte = offset + slice.length - 1;

          const chunkRes = await fetch(`${serverUrl}/api/albums/${eventId}/uploads/${sessionId}/chunk`, {
            method: 'PUT',
            headers: {
              ...commonHeaders,
              'content-type': 'application/octet-stream',
              'content-range': `bytes ${offset}-${endByte}/${item.byteSize}`,
            },
            body: new Uint8Array(slice),
          });
          if (!chunkRes.ok) {
            const cJson = (await chunkRes.json().catch(() => ({}))) as { error?: { message?: string } };
            throw new Error(cJson.error?.message ?? `Chunk upload failed (${chunkRes.status})`);
          }
          offset += slice.length;
        }
      } finally {
        await fh.close();
      }

      const compRes = await fetch(`${serverUrl}/api/albums/${eventId}/uploads/${sessionId}/complete`, {
        method: 'POST',
        headers: commonHeaders,
      });
      const compJson = (await compRes.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: { photo_asset_id?: string };
        error?: { message?: string };
      };
      if (!compRes.ok) {
        throw new Error(compJson.error?.message ?? `Upload finalize failed (${compRes.status})`);
      }

      const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
      const speedKbps = Math.round((item.byteSize * 8) / 1000 / elapsedSec);

      this.completedHashes.add(dedupKey);
      // Only delete local staging copy after cloud confirmation.
      await fsp.rm(item.stagingPath, { force: true }).catch(() => null);
      await updateStatus('completed', {
        photoAssetId: compJson.data?.photo_asset_id ?? null,
        speedKbps,
        errorCode: null,
        errorMessage: null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      const delay = RETRY_DELAYS_MS[Math.min(item.attempts - 1, RETRY_DELAYS_MS.length - 1)];
      if (item.attempts < 5) {
        await updateStatus('received', {
          nextRetryAt: Date.now() + delay,
          errorCode: 'RETRY_SCHEDULED',
          errorMessage: `${msg} (retrying in ${Math.round(delay / 1000)}s)`,
        });
      } else {
        await updateStatus('failed', {
          errorCode: 'UPLOAD_FAILED',
          errorMessage: msg,
        });
      }
    }
  }
}
