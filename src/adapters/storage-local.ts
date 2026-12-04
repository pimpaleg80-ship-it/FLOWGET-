import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type {
  AlbumFolderStructure,
  ChunkUploadResult,
  ResumableUploadInit,
  StorageProvider,
  StreamObjectResult,
} from '../ports/storage.ts';

function sanitizeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file';
}

export class LocalDiskStorage implements StorageProvider {
  readonly providerName = 'local' as const;
  private baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  private resolveSafe(relPath: string): string {
    const resolved = path.resolve(this.baseDir, relPath);
    if (!resolved.startsWith(this.baseDir + path.sep) && resolved !== this.baseDir) {
      throw new Error('Path traversal blocked');
    }
    return resolved;
  }

  async ensurePhotographerReady(photographerId: string): Promise<{ rootFolderId: string; albumsFolderId: string }> {
    const rootRel = path.join('FLUXGET', sanitizeSegment(photographerId));
    const albumsRel = path.join(rootRel, 'Albums');
    await fsp.mkdir(this.resolveSafe(albumsRel), { recursive: true });
    return { rootFolderId: rootRel, albumsFolderId: albumsRel };
  }

  async ensureEventFolder(photographerId: string, eventId: string, eventName = 'album'): Promise<string> {
    const folders = await this.ensureAlbumFolders(photographerId, eventId, eventName);
    return folders.folderId;
  }

  async ensureAlbumFolders(
    photographerId: string,
    albumId: string,
    albumTitle: string,
  ): Promise<AlbumFolderStructure> {
    const baseRel = path.join(
      'FLUXGET',
      sanitizeSegment(photographerId),
      'Albums',
      `${sanitizeSegment(albumTitle)}_${sanitizeSegment(albumId).slice(0, 8)}`,
    );
    const photosRel = path.join(baseRel, 'Photos');
    const videosRel = path.join(baseRel, 'Videos');
    const otherRel = path.join(baseRel, 'Other_Media');
    await Promise.all([
      fsp.mkdir(this.resolveSafe(photosRel), { recursive: true }),
      fsp.mkdir(this.resolveSafe(videosRel), { recursive: true }),
      fsp.mkdir(this.resolveSafe(otherRel), { recursive: true }),
    ]);
    return {
      folderId: baseRel.replace(/\\/g, '/'),
      photosFolderId: photosRel.replace(/\\/g, '/'),
      videosFolderId: videosRel.replace(/\\/g, '/'),
      otherMediaFolderId: otherRel.replace(/\\/g, '/'),
    };
  }

  async initResumableUpload(input: ResumableUploadInit): Promise<{ sessionUri: string; tempKey: string }> {
    const tempKey = path.join('.uploads', `${sanitizeSegment(input.sessionId)}.part`);
    const absTemp = this.resolveSafe(tempKey);
    await fsp.mkdir(path.dirname(absTemp), { recursive: true });
    await fsp.writeFile(absTemp, Buffer.alloc(0));

    const finalRel = path.join(
      input.folderId,
      `${sanitizeSegment(input.sessionId)}-${sanitizeSegment(input.filename)}`,
    );
    await fsp.mkdir(path.dirname(this.resolveSafe(finalRel)), { recursive: true });
    return { sessionUri: finalRel, tempKey };
  }

  async uploadChunk(input: {
    photographerId: string;
    sessionUri: string;
    tempKey: string;
    chunk: Buffer;
    startByte: number;
    endByte: number;
    totalBytes: number;
  }): Promise<ChunkUploadResult> {
    const absTemp = this.resolveSafe(input.tempKey);
    const stat = await fsp.stat(absTemp);
    if (stat.size !== input.startByte) {
      throw new Error(`RANGE_MISMATCH: expected offset ${stat.size}, got ${input.startByte}`);
    }
    const fh = await fsp.open(absTemp, 'a');
    try {
      await fh.write(input.chunk, 0, input.chunk.length, input.startByte);
    } finally {
      await fh.close();
    }

    const uploadedBytes = input.endByte + 1;
    if (uploadedBytes < input.totalBytes) {
      return { completed: false, uploadedBytes };
    }

    const absFinal = this.resolveSafe(input.sessionUri);
    await fsp.rename(absTemp, absFinal);
    return {
      completed: true,
      uploadedBytes,
      storageObjectId: input.sessionUri.replace(/\\/g, '/'),
    };
  }

  async getObjectHead(_photographerId: string, storageObjectId: string, maxBytes = 64): Promise<Buffer> {
    const abs = this.resolveSafe(storageObjectId);
    const fh = await fsp.open(abs, 'r');
    try {
      const buf = Buffer.alloc(maxBytes);
      const { bytesRead } = await fh.read(buf, 0, maxBytes, 0);
      return buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  }

  async getObjectBuffer(_photographerId: string, storageObjectId: string): Promise<Buffer> {
    return fsp.readFile(this.resolveSafe(storageObjectId));
  }

  async getObjectStream(_photographerId: string, storageObjectId: string): Promise<Readable> {
    const abs = this.resolveSafe(storageObjectId);
    await fsp.access(abs);
    return fs.createReadStream(abs);
  }

  async streamObject(
    _photographerId: string,
    storageObjectId: string,
    rangeHeader?: string,
  ): Promise<StreamObjectResult> {
    const abs = this.resolveSafe(storageObjectId);
    const stat = await fsp.stat(abs);
    const total = stat.size;
    if (rangeHeader) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
      if (m) {
        const start = Number(m[1]);
        const requestedEnd = m[2] ? Number(m[2]) : total - 1;
        const end = Math.min(total - 1, Math.max(start, requestedEnd));
        const nodeStream = fs.createReadStream(abs, { start, end });
        return {
          status: 206,
          stream: Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>,
          contentType: 'application/octet-stream',
          contentLength: end - start + 1,
          contentRange: `bytes ${start}-${end}/${total}`,
          acceptRanges: 'bytes',
        };
      }
    }
    const nodeStream = fs.createReadStream(abs);
    return {
      status: 200,
      stream: Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>,
      contentType: 'application/octet-stream',
      contentLength: total,
      contentRange: null,
      acceptRanges: 'bytes',
    };
  }

  async deleteObject(_photographerId: string, storageObjectId: string): Promise<void> {
    const abs = this.resolveSafe(storageObjectId);
    await fsp.rm(abs, { force: true });
  }
}
