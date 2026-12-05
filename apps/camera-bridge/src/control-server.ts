import http from 'node:http';
import net from 'node:net';
import { detectLanInterfaces, pickPrimaryLanIp } from './network.ts';
import type { UploadQueueManager } from './queue-manager.ts';

export interface ControlServerDeps {
  port: number;
  allowedOrigins: string[];
  getState: () => {
    paired: boolean;
    bridgeId: string | null;
    deviceName: string;
    serverUrl: string;
    ftpRunning: boolean;
    ftpPort: number;
    passivePortRange: string;
    lanIp: string;
    camerasCount: number;
  };
  queue: UploadQueueManager;
  onPair: (input: { pairingCode: string; serverUrl?: string }) => Promise<{ ok: boolean; error?: string }>;
  onStartFtp: () => Promise<void>;
  onStopFtp: () => Promise<void>;
  onSyncNow: () => Promise<void>;
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString('utf8');
      if (raw.length > 64_000) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve((JSON.parse(raw || '{}') as Record<string, unknown>) ?? {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

async function checkTcpLoopback(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port }, () => {
      sock.end();
      resolve(true);
    });
    sock.setTimeout(2000, () => {
      sock.destroy();
      resolve(false);
    });
    sock.on('error', () => resolve(false));
  });
}

export function createControlServer(deps: ControlServerDeps): http.Server {
  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin ?? '';
    if (origin && deps.allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    const urlPath = (req.url ?? '/').split('?')[0];

    if (req.method === 'GET' && (urlPath === '/health' || urlPath === '/status')) {
      const state = deps.getState();
      return send(200, {
        ok: true,
        data: {
          ...state,
          lanInterfaces: detectLanInterfaces(),
          primaryLanIp: pickPrimaryLanIp(state.lanIp),
          queue: deps.queue.getSnapshot(),
        },
      });
    }

    if (req.method === 'POST' && urlPath === '/pair') {
      const body = await readJsonBody(req);
      const code = typeof body.pairing_code === 'string' ? body.pairing_code.trim() : '';
      const serverUrl = typeof body.server_url === 'string' ? body.server_url.trim() : undefined;
      if (!code) return send(400, { ok: false, error: 'pairing_code is required' });
      const result = await deps.onPair({ pairingCode: code, serverUrl });
      return send(result.ok ? 200 : 400, result);
    }

    if (req.method === 'POST' && urlPath === '/ftp/start') {
      await deps.onStartFtp();
      return send(200, { ok: true, data: { ftpRunning: true } });
    }

    if (req.method === 'POST' && urlPath === '/ftp/stop') {
      await deps.onStopFtp();
      return send(200, { ok: true, data: { ftpRunning: false } });
    }

    if (req.method === 'POST' && urlPath === '/queue/pause') {
      deps.queue.pause();
      return send(200, { ok: true, data: { paused: true } });
    }

    if (req.method === 'POST' && urlPath === '/queue/resume') {
      deps.queue.resume();
      return send(200, { ok: true, data: { paused: false } });
    }

    if (req.method === 'POST' && urlPath.startsWith('/queue/') && urlPath.endsWith('/retry')) {
      const id = urlPath.slice('/queue/'.length, -'/retry'.length);
      const retried = await deps.queue.retryItem(id);
      return send(retried ? 200 : 404, { ok: retried });
    }

    if (req.method === 'POST' && urlPath === '/test-connection') {
      const state = deps.getState();
      if (!state.paired) {
        return send(200, { ok: true, data: { status: 'requires_attention', message: 'Bridge is not paired with FLUXGET yet.' } });
      }
      if (!state.ftpRunning) {
        return send(200, { ok: true, data: { status: 'failed', message: 'Local FTP server is stopped.' } });
      }
      await deps.onSyncNow().catch(() => null);
      const ftpReachable = await checkTcpLoopback('127.0.0.1', state.ftpPort);
      if (!ftpReachable) {
        return send(200, {
          ok: true,
          data: { status: 'failed', message: `FTP port ${state.ftpPort} is not reachable locally. Check Windows Firewall.` },
        });
      }
      const cloudReachable = await fetch(`${state.serverUrl.replace(/\/$/, '')}/health`, {
        signal: AbortSignal.timeout(3000),
      })
        .then((r) => r.ok)
        .catch(() => false);
      if (!cloudReachable) {
        return send(200, {
          ok: true,
          data: { status: 'failed', message: 'Cannot reach FLUXGET cloud server. Check your internet connection.' },
        });
      }
      return send(200, {
        ok: true,
        data: {
          status: 'waiting',
          message: `Bridge is listening on ${state.lanIp}:${state.ftpPort}. Ready for camera test transfer.`,
        },
      });
    }

    send(404, { ok: false, error: 'Not found' });
  });

  return server;
}
