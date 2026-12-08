"""Unit tests for the local Python face engine and FastAPI endpoints."""
from io import BytesIO
import json
import numpy as np
import cv2
from fastapi.testclient import TestClient
import main
from engine import DetectedFace, LocalFaceEngine


def _dummy_jpeg_bytes() -> bytes:
    img = np.zeros((64, 64, 3), dtype=np.uint8)
    ok, encoded = cv2.imencode(".jpg", img)
    assert ok
    return encoded.tobytes()


def test_match_embeddings_dedupes_and_ranks():
    q = [1.0, 0.0, 0.0]
    candidates = [
        {"photo_asset_id": "p1", "embedding": [0.9, 0.1, 0.0], "bbox": [1, 2, 10, 10]},
        {"photo_asset_id": "p1", "embedding": [0.98, 0.02, 0.0], "bbox": [5, 6, 12, 12]},
        {"photo_asset_id": "p2", "embedding": [0.0, 1.0, 0.0], "bbox": [0, 0, 5, 5]},
        {"photo_asset_id": "p3", "embedding": [0.8, 0.4, 0.0], "bbox": [2, 2, 8, 8]},
    ]
    matches = LocalFaceEngine.match_embeddings(q, candidates, threshold=0.5, top_k=10)
    assert [m["photo_asset_id"] for m in matches] == ["p1", "p3"]
    assert matches[0]["confidence"] > matches[1]["confidence"]


def test_search_endpoint_ephemeral_and_ranked(monkeypatch):
    def fake_extract(self, image_bytes: bytes, max_faces: int = 20):
        return [DetectedFace(bbox=[10, 10, 40, 40], det_score=0.99, embedding=[1.0, 0.0, 0.0])]

    monkeypatch.setattr(LocalFaceEngine, "extract_embeddings", fake_extract)
    client = TestClient(main.app)

    candidates = [
        {"photo_asset_id": "photo-match", "embedding": [0.99, 0.01, 0.0], "bbox": [1, 1, 20, 20]},
        {"photo_asset_id": "photo-miss", "embedding": [0.0, 1.0, 0.0], "bbox": [1, 1, 20, 20]},
    ]
    res = client.post(
        "/v1/search",
        files={"selfie": ("selfie.jpg", BytesIO(_dummy_jpeg_bytes()), "image/jpeg")},
        data={"candidates_json": json.dumps(candidates), "threshold": "0.5"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["note"] == "candidate_matches_only"
    assert len(body["matches"]) == 1
    assert body["matches"][0]["photo_asset_id"] == "photo-match"


def test_search_rejects_oversized_selfie():
    client = TestClient(main.app)
    res = client.post(
        "/v1/search",
        files={"selfie": ("huge.jpg", BytesIO(b"x" * (5 * 1024 * 1024 + 1)), "image/jpeg")},
        data={"candidates_json": "[]"},
    )
    assert res.status_code == 413


def test_face_service_secret_and_bounds(monkeypatch):
    def fake_extract(self, image_bytes: bytes, max_faces: int = 20):
        return [DetectedFace(bbox=[10, 10, 40, 40], det_score=0.99, embedding=[1.0, 0.0, 0.0])]

    monkeypatch.setattr(LocalFaceEngine, "extract_embeddings", fake_extract)
    client = TestClient(main.app)

    monkeypatch.setenv("FACE_SERVICE_SECRET", "top-secret-face-key")
    no_hdr = client.post(
        "/v1/extract",
        files={"image": ("img.jpg", BytesIO(_dummy_jpeg_bytes()), "image/jpeg")},
    )
    assert no_hdr.status_code == 401

    bad_hdr = client.post(
        "/v1/extract",
        headers={"X-Face-Service-Secret": "wrong-key"},
        files={"image": ("img.jpg", BytesIO(_dummy_jpeg_bytes()), "image/jpeg")},
    )
    assert bad_hdr.status_code == 401

    ok_hdr = client.post(
        "/v1/extract",
        headers={"X-Face-Service-Secret": "top-secret-face-key"},
        files={"image": ("img.jpg", BytesIO(_dummy_jpeg_bytes()), "image/jpeg")},
    )
    assert ok_hdr.status_code == 200

    # Fail closed in production if FACE_SERVICE_SECRET is unset
    monkeypatch.delenv("FACE_SERVICE_SECRET", raising=False)
    monkeypatch.setenv("ENV", "production")
    prod_unset = client.post(
        "/v1/extract",
        files={"image": ("img.jpg", BytesIO(_dummy_jpeg_bytes()), "image/jpeg")},
    )
    assert prod_unset.status_code == 503
    monkeypatch.delenv("ENV", raising=False)

    too_many = [{"photo_asset_id": f"p{i}", "embedding": [0.1, 0.2]} for i in range(5001)]
    res_many = client.post(
        "/v1/search",
        files={"selfie": ("s.jpg", BytesIO(_dummy_jpeg_bytes()), "image/jpeg")},
        data={"candidates_json": json.dumps(too_many)},
    )
    assert res_many.status_code == 413


def test_real_yunet_sface_models_load_and_infer():
    real_engine = LocalFaceEngine()
    assert real_engine.models_available(), "Run download_models.py first"
    faces = real_engine.extract_embeddings(_dummy_jpeg_bytes())
    assert faces == []

