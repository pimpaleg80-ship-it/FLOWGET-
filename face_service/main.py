"""FastAPI local HTTP wrapper for PhotoAI face detection and event-scoped selfie search."""
import hmac
import json
import os
from typing import Any
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from pydantic import BaseModel, Field
from engine import DEFAULT_COSINE_THRESHOLD, LocalFaceEngine, ModelsNotReadyError

MAX_IMAGE_BYTES = 25 * 1024 * 1024
MAX_SELFIE_BYTES = 5 * 1024 * 1024
MAX_CANDIDATES_BYTES = 10 * 1024 * 1024
MAX_CANDIDATES_ITEMS = 5000
_CHUNK_SIZE = 256 * 1024

app = FastAPI(title="PhotoAI Local Face Service", version="0.1.0")
engine = LocalFaceEngine()


class CandidateRecord(BaseModel):
    photo_asset_id: str
    embedding: list[float]
    bbox: list[float] = Field(default_factory=list)


def _is_production_env() -> bool:
    env_val = (os.environ.get("ENV") or os.environ.get("NODE_ENV") or "").strip().lower()
    return env_val == "production" or os.environ.get("VERCEL") == "1"


def verify_face_service_secret(
    x_face_service_secret: str | None = Header(default=None, alias="X-Face-Service-Secret"),
) -> None:
    expected = (os.environ.get("FACE_SERVICE_SECRET") or "").strip()
    if not expected:
        if _is_production_env():
            raise HTTPException(status_code=503, detail="Face service secret is not configured")
        return
    provided = (x_face_service_secret or "").strip()
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=401, detail="Unauthorized")


async def _read_bounded(upload: UploadFile, max_bytes: int, label: str) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(_CHUNK_SIZE)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(status_code=413, detail=f"{label} exceeds size limit")
        chunks.append(chunk)
    raw = b"".join(chunks)
    if len(raw) == 0:
        raise HTTPException(status_code=400, detail=f"{label} payload is empty")
    return raw


@app.get("/health")
def health(warm: bool = False) -> dict[str, Any]:
    if warm and not engine.models_available():
        try:
            engine._ensure_loaded()
        except ModelsNotReadyError:
            pass
    return {
        "ok": True,
        "engine": "opencv_yunet_sface",
        "models_ready": engine.models_available(),
    }


@app.post("/v1/extract", dependencies=[Depends(verify_face_service_secret)])
async def extract_faces(
    image: UploadFile = File(...),
    max_faces: int = Form(20),
) -> dict[str, Any]:
    raw = await _read_bounded(image, MAX_IMAGE_BYTES, "Image")
    try:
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


@app.post("/v1/search", dependencies=[Depends(verify_face_service_secret)])
async def search_selfie(
    selfie: UploadFile = File(...),
    candidates_json: str = Form(...),
    threshold: float = Form(DEFAULT_COSINE_THRESHOLD),
    top_k: int = Form(50),
) -> dict[str, Any]:
    if len(candidates_json.encode("utf-8")) > MAX_CANDIDATES_BYTES:
        raise HTTPException(status_code=413, detail="Candidates payload exceeds 10 MB limit")

    raw = await _read_bounded(selfie, MAX_SELFIE_BYTES, "Selfie")
    try:
        try:
            parsed = json.loads(candidates_json)
            if not isinstance(parsed, list):
                raise ValueError("candidates_json must be a JSON array")
            if len(parsed) > MAX_CANDIDATES_ITEMS:
                raise HTTPException(status_code=413, detail="Too many candidates")
            candidates = [CandidateRecord.model_validate(c).model_dump() for c in parsed]
        except HTTPException:
            raise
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
