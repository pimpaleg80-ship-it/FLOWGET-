declare module 'archiver' {
  import type { Transform } from 'node:stream';

  export class Archiver extends Transform {
    append(source: unknown, data: { name: string }): this;
    finalize(): Promise<void>;
  }

  export class ZipArchive extends Archiver {
    constructor(options?: { store?: boolean; zlib?: Record<string, unknown>; comment?: string });
  }
}
