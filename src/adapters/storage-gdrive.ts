import type { Readable } from 'node:stream';
import type { AppConfig } from '../config.ts';
import type { DbClient } from '../db/types.ts';
import type {
  AlbumFolderStructure,
  ChunkUploadResult,
  ResumableUploadInit,
  StorageProvider,
  StreamObjectResult,
} from '../ports/storage.ts';
import { GoogleAccountService } from '../services/google/account.service.ts';
import { GoogleDriveService } from '../services/google/drive.service.ts';
import { GoogleOAuthService } from '../services/google/oauth.service.ts';
import { GoogleTokenService } from '../services/google/token.service.ts';

export class GoogleDriveStorage implements StorageProvider {
  readonly providerName = 'gdrive' as const;
  readonly tokens: GoogleTokenService;
  readonly oauth: GoogleOAuthService;
  readonly drive: GoogleDriveService;
  readonly account: GoogleAccountService;

  constructor(db: DbClient, config: AppConfig) {
    this.tokens = new GoogleTokenService(db, config);
    this.oauth = new GoogleOAuthService(db, config);
    this.drive = new GoogleDriveService(db, this.tokens);
    this.account = new GoogleAccountService(db, config, this.oauth, this.tokens, this.drive);
  }

  buildOAuthConsentUrl(state: string): string {
    return this.oauth.buildRawConsentUrl(state);
  }

  async completeOAuthCallback(
    photographerId: string,
    code: string,
  ): Promise<{ email: string; googleAccountId: string | null; rootFolderId: string; albumsFolderId: string }> {
    return this.account.completeConnection(photographerId, code);
  }

  async disconnect(photographerId: string): Promise<void> {
    return this.account.disconnect(photographerId);
  }

  async healthCheck(photographerId: string): Promise<{ status: string; email?: string | null; error?: string | null }> {
    const res = await this.account.getStatus(photographerId, true);
    return { status: res.status, email: res.email ?? null, error: res.error ?? null };
  }

  async ensurePhotographerReady(photographerId: string): Promise<{ rootFolderId: string; albumsFolderId?: string }> {
    return this.drive.ensurePhotographerReady(photographerId);
  }

  async ensureEventFolder(photographerId: string, eventId: string, eventName: string): Promise<string> {
    const folders = await this.drive.ensureAlbumFolders(photographerId, eventId, eventName);
    return folders.folderId;
  }

  async ensureAlbumFolders(
    photographerId: string,
    albumId: string,
    albumTitle: string,
  ): Promise<AlbumFolderStructure> {
    return this.drive.ensureAlbumFolders(photographerId, albumId, albumTitle);
  }

  async initResumableUpload(input: ResumableUploadInit): Promise<{ sessionUri: string; tempKey: string }> {
    return this.drive.initResumableUpload({
      photographerId: input.photographerId,
      folderId: input.folderId,
      filename: input.filename,
      mimeType: input.mimeType,
      totalBytes: input.totalBytes,
      origin: input.origin,
    });
  }

  async uploadChunk(input: {
    photographerId: string;
    sessionUri: string;
    tempKey: string;
    chunk: Buffer;
    startByte: number;
    endByte: number;
    totalBytes: number;
    mimeType: string;
  }): Promise<ChunkUploadResult> {
    return this.drive.uploadChunk({
      sessionUri: input.sessionUri,
      chunk: input.chunk,
      startByte: input.startByte,
      endByte: input.endByte,
      totalBytes: input.totalBytes,
      mimeType: input.mimeType,
    });
  }

  async getObjectHead(photographerId: string, storageObjectId: string, maxBytes = 64): Promise<Buffer> {
    return this.drive.fetchFileHeadBytes(photographerId, storageObjectId, maxBytes);
  }

  async getObjectBuffer(photographerId: string, storageObjectId: string): Promise<Buffer> {
    return this.drive.getObjectBuffer(photographerId, storageObjectId);
  }

  async getObjectStream(photographerId: string, storageObjectId: string): Promise<Readable> {
    return this.drive.getObjectStream(photographerId, storageObjectId);
  }

  async streamObject(
    photographerId: string,
    storageObjectId: string,
    rangeHeader?: string,
  ): Promise<StreamObjectResult> {
    const res = await this.drive.streamFileContent(photographerId, storageObjectId, rangeHeader);
    return {
      status: res.status,
      stream: res.body,
      contentType: res.contentType,
      contentLength: res.contentLength,
      contentRange: res.contentRange,
      acceptRanges: res.acceptRanges,
    };
  }

  async deleteObject(photographerId: string, storageObjectId: string): Promise<void> {
    return this.drive.deleteFile(photographerId, storageObjectId);
  }
}
