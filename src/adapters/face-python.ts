import type {
  ExtractedFace,
  FaceCandidateInput,
  FaceMatchResult,
  FaceSearchProvider,
} from '../ports/face-search.ts';

export class PythonFaceSearchClient implements FaceSearchProvider {
  readonly providerName = 'python_local';
  private baseUrl: string;
  private secret: string;

  constructor(baseUrl: string, secret = '') {
    const normalized = (baseUrl || 'http://127.0.0.1:8100').trim();
    this.baseUrl = normalized.endsWith('/') ? normalized : `${normalized}/`;
    this.secret = secret.trim();
  }

  private endpoint(pathname: string): URL {
    return new URL(pathname.replace(/^\/+/, ''), this.baseUrl);
  }

  private authHeaders(): Record<string, string> {
    return this.secret ? { 'x-face-service-secret': this.secret } : {};
  }

  async health(warm = false): Promise<{ ok: boolean; modelsReady: boolean }> {
    try {
      const target = this.endpoint('health');
      if (warm) target.searchParams.set('warm', '1');
      const res = await fetch(target, { signal: AbortSignal.timeout(warm ? 25_000 : 3000) });
      if (!res.ok) return { ok: false, modelsReady: false };
      const body = (await res.json()) as { ok?: boolean; models_ready?: boolean };
      return { ok: Boolean(body.ok), modelsReady: Boolean(body.models_ready) };
    } catch {
      return { ok: false, modelsReady: false };
    }
  }

  async extractFaces(imageBuffer: Buffer, filename = 'photo.jpg'): Promise<ExtractedFace[]> {
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(imageBuffer)], { type: 'image/jpeg' }), filename);
    const res = await fetch(this.endpoint('v1/extract'), {
      method: 'POST',
      headers: this.authHeaders(),
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      throw new Error(`Python face service /v1/extract failed (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      faces: Array<{ bbox: number[]; det_score: number; embedding: number[] }>;
    };
    return data.faces.map((f) => ({
      bbox: f.bbox,
      detScore: f.det_score,
      embedding: f.embedding,
    }));
  }

  async searchSelfie(
    selfieBuffer: Buffer,
    candidates: FaceCandidateInput[],
    threshold: number,
  ): Promise<{ selfieFacesDetected: number; matches: FaceMatchResult[] }> {
    const form = new FormData();
    form.append('selfie', new Blob([new Uint8Array(selfieBuffer)], { type: 'image/jpeg' }), 'selfie.jpg');
    form.append('candidates_json', JSON.stringify(candidates));
    form.append('threshold', String(threshold));

    const res = await fetch(this.endpoint('v1/search'), {
      method: 'POST',
      headers: this.authHeaders(),
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      throw new Error(`Python face service /v1/search failed (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      selfie_faces_detected: number;
      matches: FaceMatchResult[];
    };
    return {
      selfieFacesDetected: data.selfie_faces_detected,
      matches: data.matches,
    };
  }
}
