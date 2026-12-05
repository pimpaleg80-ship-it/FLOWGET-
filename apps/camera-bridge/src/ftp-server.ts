import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';

export interface BridgeCameraAuthRecord {
  id: string;
  event_id: string;
  display_name: string;
  ftp_username: string;
  ftp_password_hash: string;
  status: string;
}

export interface FtpReceivedFile {
  cameraProfileId: string;
  originalFilename: string;
  stagingPath: string;
  byteSize: number;
  receivedAt: string;
  durationMs: number;
}

export interface FtpServerOptions {
  bindHost: string;
  advertisedIp: string;
  controlPort: number;
  passiveMinPort: number;
  passiveMaxPort: number;
  stagingDir: string;
  tlsOptions?: { cert: Buffer; key: Buffer };
  lookupCamera: (username: string) => BridgeCameraAuthRecord | undefined;
  canAcceptFile: (filename: string) => { ok: boolean; reason?: string };
  onFileReceiving?: (cameraId: string, filename: string) => void;
  onFileReceived: (file: FtpReceivedFile) => void;
  onAuthFailure?: (username: string, remoteIp: string) => void;
}

function verifyScryptHash(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  const derived = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(hex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function sanitizeFilename(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, '/').trim();
  if (!normalized || normalized.includes('..')) return null;
  const base = path.posix.basename(normalized);
  if (!base || base === '.' || base === '..') return null;
  return base.replace(/[\0<>:"|?*]/g, '_');
}

export class CameraFtpServer {
  private opts: FtpServerOptions;
  private server: net.Server | null = null;
  private nextPassivePort: number;
  private activeSockets = new Set<net.Socket>();

  constructor(opts: FtpServerOptions) {
    this.opts = opts;
    this.nextPassivePort = opts.passiveMinPort;
  }

  get isRunning(): boolean {
    return Boolean(this.server?.listening);
  }

  private allocatePassivePort(): number {
    const port = this.nextPassivePort;
    this.nextPassivePort++;
    if (this.nextPassivePort > this.opts.passiveMaxPort) {
      this.nextPassivePort = this.opts.passiveMinPort;
    }
    return port;
  }

  async start(): Promise<void> {
    if (this.server?.listening) return;
    await fsp.mkdir(this.opts.stagingDir, { recursive: true });

    this.server = net.createServer((rawSocket) => this.handleConnection(rawSocket));
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.opts.controlPort, this.opts.bindHost, () => {
        this.server!.removeListener('error', reject);
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    for (const sock of this.activeSockets) {
      sock.destroy();
    }
    this.activeSockets.clear();
    if (!this.server) return;
    await new Promise<void>((resolve) => {
      this.server!.close(() => resolve());
    });
    this.server = null;
  }

  private handleConnection(initialSocket: net.Socket): void {
    let socket: net.Socket = initialSocket;
    this.activeSockets.add(socket);

    let pendingUsername: string | null = null;
    let authedCamera: BridgeCameraAuthRecord | null = null;
    let cwd = '/';
    let transferType: 'I' | 'A' = 'I';
    let passiveServer: net.Server | null = null;
    let pendingDataSocket: net.Socket | null = null;
    let dataSocketWaiters: Array<(sock: net.Socket) => void> = [];
    let buffer = '';

    const writeLine = (line: string) => {
      if (!socket.destroyed) socket.write(`${line}\r\n`);
    };

    const closePassive = () => {
      if (pendingDataSocket && !pendingDataSocket.destroyed) pendingDataSocket.destroy();
      pendingDataSocket = null;
      dataSocketWaiters = [];
      if (passiveServer) {
        passiveServer.close();
        passiveServer = null;
      }
    };

    const openPassiveListener = async (): Promise<number> => {
      closePassive();
      const maxTries = Math.max(1, this.opts.passiveMaxPort - this.opts.passiveMinPort + 1);
      for (let i = 0; i < maxTries; i++) {
        const port = this.allocatePassivePort();
        const ps = net.createServer((dataSock) => {
          if (dataSocketWaiters.length > 0) {
            const waiter = dataSocketWaiters.shift()!;
            waiter(dataSock);
          } else {
            pendingDataSocket = dataSock;
          }
        });
        const bound = await new Promise<boolean>((resolve) => {
          ps.once('error', () => resolve(false));
          ps.listen(port, this.opts.bindHost, () => resolve(true));
        });
        if (bound) {
          passiveServer = ps;
          return port;
        }
      }
      throw new Error('No passive data ports available');
    };

    const acquireDataSocket = (): Promise<net.Socket> => {
      if (pendingDataSocket && !pendingDataSocket.destroyed) {
        const s = pendingDataSocket;
        pendingDataSocket = null;
        return Promise.resolve(s);
      }
      return new Promise<net.Socket>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Passive data connection timeout')), 15_000);
        dataSocketWaiters.push((sock) => {
          clearTimeout(timer);
          resolve(sock);
        });
      });
    };

    const processCommand = async (rawLine: string) => {
      const line = rawLine.trim();
      if (!line) return;
      const spaceIdx = line.indexOf(' ');
      const cmd = (spaceIdx === -1 ? line : line.slice(0, spaceIdx)).toUpperCase();
      const arg = spaceIdx === -1 ? '' : line.slice(spaceIdx + 1).trim();

      if (cmd === 'QUIT') {
        writeLine('221 Goodbye');
        closePassive();
        socket.end();
        return;
      }
      if (cmd === 'NOOP') {
        writeLine('200 OK');
        return;
      }
      if (cmd === 'SYST') {
        writeLine('215 UNIX Type: L8');
        return;
      }
      if (cmd === 'FEAT') {
        writeLine('211-Features:');
        writeLine(' UTF8');
        writeLine(' PASV');
        writeLine(' EPSV');
        writeLine(' SIZE');
        if (this.opts.tlsOptions) writeLine(' AUTH TLS');
        writeLine('211 End');
        return;
      }
      if (cmd === 'OPTS') {
        writeLine('200 OK');
        return;
      }
      if (cmd === 'AUTH' && arg.toUpperCase() === 'TLS' && this.opts.tlsOptions) {
        writeLine('234 AUTH TLS OK');
        const tlsSock = new tls.TLSSocket(socket, {
          isServer: true,
          cert: this.opts.tlsOptions.cert,
          key: this.opts.tlsOptions.key,
        });
        this.activeSockets.delete(socket);
        socket = tlsSock;
        this.activeSockets.add(socket);
        bindSocketHandlers(socket);
        return;
      }
      if (cmd === 'PBSZ' || cmd === 'PROT') {
        writeLine('200 OK');
        return;
      }
      if (cmd === 'USER') {
        pendingUsername = arg;
        authedCamera = null;
        writeLine('331 Password required');
        return;
      }
      if (cmd === 'PASS') {
        if (!pendingUsername) {
          writeLine('503 Login with USER first');
          return;
        }
        const cam = this.opts.lookupCamera(pendingUsername);
        if (!cam || !verifyScryptHash(arg, cam.ftp_password_hash)) {
          this.opts.onAuthFailure?.(pendingUsername, socket.remoteAddress ?? 'unknown');
          writeLine('530 Login incorrect');
          return;
        }
        authedCamera = cam;
        writeLine('230 Camera logged in');
        return;
      }

      if (!authedCamera) {
        writeLine('530 Please login with USER and PASS');
        return;
      }

      if (cmd === 'TYPE') {
        transferType = arg.toUpperCase().startsWith('A') ? 'A' : 'I';
        writeLine(`200 Type set to ${transferType}`);
        return;
      }
      if (cmd === 'PWD' || cmd === 'XPWD') {
        writeLine(`257 "${cwd}" is current directory`);
        return;
      }
      if (cmd === 'CWD' || cmd === 'XCWD') {
        if (arg.includes('..')) {
          writeLine('550 Invalid directory');
          return;
        }
        cwd = arg.startsWith('/') ? arg : `/${arg}`;
        writeLine(`250 Directory changed to ${cwd}`);
        return;
      }
      if (cmd === 'CDUP') {
        cwd = '/';
        writeLine('250 OK');
        return;
      }
      if (cmd === 'MKD' || cmd === 'XMKD') {
        if (arg.includes('..')) {
          writeLine('550 Invalid directory');
          return;
        }
        writeLine(`257 "${arg || '/'}" created`);
        return;
      }
      if (cmd === 'SIZE') {
        writeLine('550 Not found');
        return;
      }
      if (cmd === 'PASV') {
        try {
          const port = await openPassiveListener();
          const ipParts = this.opts.advertisedIp.split('.');
          if (ipParts.length !== 4) {
            writeLine('425 Invalid advertised IPv4 address');
            return;
          }
          const p1 = Math.floor(port / 256);
          const p2 = port % 256;
          writeLine(`227 Entering Passive Mode (${ipParts.join(',')},${p1},${p2})`);
        } catch {
          writeLine('425 Cannot open passive connection');
        }
        return;
      }
      if (cmd === 'EPSV') {
        try {
          const port = await openPassiveListener();
          writeLine(`229 Entering Extended Passive Mode (|||${port}|)`);
        } catch {
          writeLine('425 Cannot open passive connection');
        }
        return;
      }
      if (cmd === 'STOR') {
        const filename = sanitizeFilename(arg);
        if (!filename) {
          writeLine('553 Invalid filename');
          return;
        }
        const check = this.opts.canAcceptFile(filename);
        if (!check.ok) {
          writeLine(`553 ${check.reason ?? 'File type or disk limit rejected'}`);
          return;
        }
        if (!passiveServer) {
          writeLine('425 Use PASV or EPSV first');
          return;
        }

        const startedAt = Date.now();
        const tempPath = path.join(this.opts.stagingDir, `${crypto.randomUUID()}-${filename}.part`);
        this.opts.onFileReceiving?.(authedCamera.id, filename);
        writeLine('150 Opening data connection');

        try {
          const dataSock = await acquireDataSocket();
          const out = fs.createWriteStream(tempPath);
          let byteSize = 0;

          await new Promise<void>((resolve, reject) => {
            dataSock.on('data', (chunk: Buffer) => {
              byteSize += chunk.length;
            });
            dataSock.on('error', reject);
            out.on('error', reject);
            out.on('finish', resolve);
            dataSock.pipe(out);
          });

          const finalPath = tempPath.replace(/\.part$/, '');
          await fsp.rename(tempPath, finalPath);
          closePassive();
          writeLine('226 Transfer complete');

          this.opts.onFileReceived({
            cameraProfileId: authedCamera.id,
            originalFilename: filename,
            stagingPath: finalPath,
            byteSize,
            receivedAt: new Date().toISOString(),
            durationMs: Math.max(1, Date.now() - startedAt),
          });
        } catch {
          await fsp.rm(tempPath, { force: true }).catch(() => null);
          closePassive();
          writeLine('426 Connection closed; transfer aborted');
        }
        return;
      }

      writeLine(`502 Command ${cmd} not implemented`);
    };

    let cmdQueue = Promise.resolve();
    const bindSocketHandlers = (sock: net.Socket) => {
      sock.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        let idx: number;
        while ((idx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 1);
          cmdQueue = cmdQueue.then(() => processCommand(line)).catch(() => undefined);
        }
      });
      sock.on('close', () => {
        this.activeSockets.delete(sock);
        closePassive();
      });
      sock.on('error', () => {
        this.activeSockets.delete(sock);
        closePassive();
      });
    };

    bindSocketHandlers(socket);
    writeLine('220 FLUXGET Camera Bridge FTP Ready');
  }
}
