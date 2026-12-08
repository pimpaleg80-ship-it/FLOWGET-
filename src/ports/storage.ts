import type { Readable } from 'node:stream';

export interface ResumableUploadInit {
  photographerId: string;
  eventId: string;
  sessionId: string;
  folderId: string;
  filename: string;
  mimeType: string;
  totalBytes: number;
  origin?: string;
}

export interface ChunkUploadResult {
  completed: boolean;
  uploadedBytes: number;
  storageObjectId?: string;
}

export interface AlbumFolderStructure {
  folderId: string;
  photosFolderId: string;
  videosFolderId: string;
  otherMediaFolderId: string;
  thumbnailFolderId?: string;
  previewFolderId?: string;
  largePreviewFolderId?: string;
}

export interface StreamObjectResult {
  status: number;
  stream: ReadableStream<Uint8Array>;
  contentType: string;
  contentLength: number | null;
  contentRange: string | null;
  acceptRanges: string;
}

export interface StorageProvider {
  readonly providerName: 'local' | 'gdrive';
  ensurePhotographerReady(photographerId: string): Promise<{ rootFolderId: string; albumsFolderId?: string }>;
  ensureEventFolder(photographerId: string, eventId: string, eventName: string): Promise<string>;
  ensureAlbumFolders?(photographerId: string, albumId: string, albumTitle: string): Promise<AlbumFolderStructure>;
  initResumableUpload(input: ResumableUploadInit): Promise<{ sessionUri: string; tempKey: string }>;
  uploadChunk(input: {
    photographerId: string;
    sessionUri: string;
    tempKey: string;
    chunk: Buffer;
    startByte: number;
    endByte: number;
    totalBytes: number;
    mimeType: string;
  }): Promise<ChunkUploadResult>;
  getObjectHead?(photographerId: string, storageObjectId: string, maxBytes?: number): Promise<Buffer>;
  getObjectBuffer(photographerId: string, storageObjectId: string): Promise<Buffer>;
  getObjectStream(photographerId: string, storageObjectId: string): Promise<Readable>;
  streamObject?(photographerId: string, storageObjectId: string, rangeHeader?: string): Promise<StreamObjectResult>;
  deleteObject(photographerId: string, storageObjectId: string): Promise<void>;
}
