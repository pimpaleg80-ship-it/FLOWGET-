export interface ExtractedFace {
  bbox: number[];
  detScore: number;
  embedding: number[];
}

export interface FaceCandidateInput {
  photo_asset_id: string;
  embedding: number[];
  bbox: number[];
}

export interface FaceMatchResult {
  photo_asset_id: string;
  confidence: number;
  bbox: number[];
}

export interface FaceSearchProvider {
  readonly providerName: string;
  health(warm?: boolean): Promise<{ ok: boolean; modelsReady: boolean }>;
  extractFaces(imageBuffer: Buffer, filename?: string): Promise<ExtractedFace[]>;
  searchSelfie(
    selfieBuffer: Buffer,
    candidates: FaceCandidateInput[],
    threshold: number,
  ): Promise<{ selfieFacesDetected: number; matches: FaceMatchResult[] }>;
}
