import type { StudioSession } from '../../shared/types/studio.ts';

export interface C2cBridgeRecord {
  id: string;
  device_name: string;
  device_token_prefix: string | null;
  lan_ip: string | null;
  ftp_port: number;
  passive_port_range: string;
  status: 'pending_pair' | 'online' | 'offline' | 'revoked';
  last_seen_at: string | null;
}

export interface C2cCameraProfile {
  id: string;
  bridge_id: string | null;
  event_id: string;
  event_name: string;
  sub_event_label: string | null;
  destination_gallery: string;
  brand: 'Canon' | 'Sony' | 'Nikon' | 'Fujifilm';
  model_id: string;
  model_name: string;
  display_name: string;
  ftp_username: string;
  ftp_port: number;
  passive_port_range: string;
  status: 'waiting' | 'connected' | 'paused' | 'error' | 'disconnected';
  last_test_status: string | null;
  last_test_message: string | null;
  last_connected_at: string | null;
  last_transfer_at: string | null;
}

export interface C2cTransferJob {
  id: string;
  camera_profile_id: string;
  event_id: string;
  sub_event_label: string | null;
  photo_asset_id: string | null;
  client_transfer_id: string;
  original_filename: string;
  mime_type: string;
  byte_size: number;
  status: 'receiving' | 'received' | 'processing' | 'uploading' | 'completed' | 'failed' | 'duplicate';
  speed_kbps: number | null;
  attempts: number;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface C2cOverview {
  bridges: C2cBridgeRecord[];
  cameras: C2cCameraProfile[];
  transfers: C2cTransferJob[];
  stats: {
    total_received: number;
    uploaded: number;
    pending: number;
    failed: number;
  };
}

export interface LocalBridgeStatus {
  paired: boolean;
  bridgeId: string | null;
  deviceName: string;
  serverUrl: string;
  ftpRunning: boolean;
  ftpPort: number;
  passivePortRange: string;
  lanIp: string;
  camerasCount: number;
  queue: {
    paused: boolean;
    disk: { freeBytes: number; stagingBytes: number; ok: boolean };
    stats: { total: number; uploaded: number; pending: number; failed: number };
    items: Array<{
      id: string;
      cameraProfileId: string;
      originalFilename: string;
      byteSize: number;
      status: string;
      speedKbps: number | null;
      errorMessage: string | null;
    }>;
  };
}

const LOCAL_BRIDGE_URL = 'http://127.0.0.1:47821';

function authHeaders(session: StudioSession): Record<string, string> {
  return session.token && session.token !== 'cookie-session'
    ? { authorization: `Bearer ${session.token}` }
    : {};
}

async function apiJson<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', ...init });
  const json = (await res.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { message?: string } } | null;
  if (!res.ok || !json?.ok) {
    throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
  }
  return json.data as T;
}

export const c2cService = {
  getOverview(session: StudioSession): Promise<C2cOverview> {
    return apiJson<C2cOverview>('/api/v1/c2c/overview', {
      headers: authHeaders(session),
    });
  },

  createPairingCode(session: StudioSession, deviceName: string) {
    return apiJson<{ bridge_id: string; pairing_code: string; expires_at: string }>('/api/v1/c2c/bridges/pair-code', {
      method: 'POST',
      headers: { ...authHeaders(session), 'content-type': 'application/json' },
      body: JSON.stringify({ device_name: deviceName }),
    });
  },

  revokeBridge(session: StudioSession, bridgeId: string) {
    return apiJson<{ revoked: boolean }>(`/api/v1/c2c/bridges/${bridgeId}/revoke`, {
      method: 'POST',
      headers: authHeaders(session),
    });
  },

  createCamera(
    session: StudioSession,
    input: {
      model_id: string;
      event_id: string;
      bridge_id?: string | null;
      sub_event_label?: string | null;
      destination_gallery?: string;
      display_name?: string;
      ftp_port?: number;
    },
  ) {
    return apiJson<{ camera: C2cCameraProfile; ftp_password: string }>('/api/v1/c2c/cameras', {
      method: 'POST',
      headers: { ...authHeaders(session), 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  },

  updateCamera(
    session: StudioSession,
    cameraId: string,
    patch: { event_id?: string; sub_event_label?: string | null; destination_gallery?: string; display_name?: string; status?: C2cCameraProfile['status'] },
  ) {
    return apiJson<{ updated: boolean }>(`/api/v1/c2c/cameras/${cameraId}`, {
      method: 'PATCH',
      headers: { ...authHeaders(session), 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    });
  },

  rotateCameraCredentials(session: StudioSession, cameraId: string) {
    return apiJson<{ ftp_password: string }>(`/api/v1/c2c/cameras/${cameraId}/rotate-credentials`, {
      method: 'POST',
      headers: authHeaders(session),
    });
  },

  deleteCamera(session: StudioSession, cameraId: string) {
    return apiJson<{ deleted: boolean }>(`/api/v1/c2c/cameras/${cameraId}`, {
      method: 'DELETE',
      headers: authHeaders(session),
    });
  },

  // Local Camera Bridge Control API (127.0.0.1 only)
  async getLocalBridgeStatus(): Promise<LocalBridgeStatus | null> {
    try {
      const res = await fetch(`${LOCAL_BRIDGE_URL}/status`, { signal: AbortSignal.timeout(1500) });
      if (!res.ok) return null;
      const json = (await res.json()) as { ok?: boolean; data?: LocalBridgeStatus };
      return json.ok && json.data ? json.data : null;
    } catch {
      return null;
    }
  },

  async pairLocalBridge(pairingCode: string, serverUrl: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(`${LOCAL_BRIDGE_URL}/pair`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pairing_code: pairingCode, server_url: serverUrl }),
      });
      return (await res.json()) as { ok: boolean; error?: string };
    } catch {
      return { ok: false, error: 'Camera Bridge is not running on this computer (127.0.0.1:47821).' };
    }
  },

  async testLocalConnection(): Promise<{ status: 'connected' | 'waiting' | 'failed' | 'requires_attention'; message: string }> {
    try {
      const res = await fetch(`${LOCAL_BRIDGE_URL}/test-connection`, { method: 'POST' });
      const json = (await res.json()) as { ok?: boolean; data?: { status: 'connected' | 'waiting' | 'failed' | 'requires_attention'; message: string } };
      if (json.ok && json.data) return json.data;
      return { status: 'failed', message: 'Bridge returned an unexpected response.' };
    } catch {
      return { status: 'failed', message: 'Local Camera Bridge is offline. Start apps/camera-bridge and retry.' };
    }
  },

  async controlLocalQueue(action: 'pause' | 'resume' | 'retry', itemId?: string): Promise<boolean> {
    const endpoint =
      action === 'retry' && itemId ? `${LOCAL_BRIDGE_URL}/queue/${itemId}/retry` : `${LOCAL_BRIDGE_URL}/queue/${action}`;
    try {
      const res = await fetch(endpoint, { method: 'POST' });
      return res.ok;
    } catch {
      return false;
    }
  },
};
