"""FastAPI local HTTP wrapper for PhotoAI face detection and event-scoped selfie search."""
import json
from typing import Any
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from engine import DEFAULT_COSINE_THRESHOLD, LocalFaceEngine, ModelsNotReadyError

MAX_IMAGE_BYTES = 25 * 1024 * 1024
MAX_SELFIE_BYTES = 5 * 1024 * 1024

app = FastAPI(title="PhotoAI Local Face Service", version="0.1.0")
engine = LocalFaceEngine()


class CandidateRecord(BaseModel):
    photo_asset_id: str
    embedding: list[float]
    bbox: list[float] = Field(default_factory=list)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "engine": "opencv_yunet_sface",
        "models_ready": engine.models_available(),
    }


@app.post("/v1/extract")
async def extract_faces(
    image: UploadFile = File(...),
    max_faces: int = Form(20),
) -> dict[str, Any]:
    raw = await image.read()
    try:
        if len(raw) == 0 or len(raw) > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=400, detail="Image empty or exceeds 25 MB limit")
        faces = engine.extract_embeddings(raw, max_faces=max(1, min(max_faces, 50)))
        return {
            "faces": [
                {"bbox": f.bbox, "det_score": f.det_score, "embedding": f.embedding}
                for f in faces
            ]
        }
    except ModelsNotReadyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        # Discard raw photo buffer immediately; service is strictly stateless.
        del raw


@app.post("/v1/search")
async def search_selfie(
    selfie: UploadFile = File(...),
    candidates_json: str = Form(...),
    threshold: float = Form(DEFAULT_COSINE_THRESHOLD),
    top_k: int = Form(50),
) -> dict[str, Any]:
    raw = await selfie.read()
    try:
        if len(raw) == 0 or len(raw) > MAX_SELFIE_BYTES:
            raise HTTPException(status_code=400, detail="Selfie empty or exceeds 5 MB limit")

        try:
            parsed = json.loads(candidates_json)
            candidates = [CandidateRecord.model_validate(c).model_dump() for c in parsed]
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid candidates payload: {exc}") from exc

        faces = engine.extract_embeddings(raw, max_faces=5)
        if not faces:
            return {"selfie_faces_detected": 0, "matches": [], "note": "candidate_matches_only"}

        # Pick largest face by bounding box area so background bystanders in selfie are ignored.
        primary = max(faces, key=lambda f: f.bbox[2] * f.bbox[3])
        matches = engine.match_embeddings(
            primary.embedding,
            candidates,
            threshold=max(0.1, min(threshold, 0.99)),
            top_k=max(1, min(top_k, 200)),
        )
        return {
            "selfie_faces_detected": len(faces),
            "matches": matches,
            "note": "candidate_matches_only",
        }
    except ModelsNotReadyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        # Explicit ephemeral guarantee: selfie bytes are never stored on disk.
        del raw
