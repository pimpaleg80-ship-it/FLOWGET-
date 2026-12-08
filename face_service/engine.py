"""Local OpenCV YuNet + SFace face detection and embedding engine (no 3rd-party APIs)."""
from dataclasses import dataclass
from pathlib import Path
import os
import threading
import cv2
import numpy as np


from download_models import ensure_models

DEFAULT_MODELS_DIR = Path(__file__).resolve().parent / "models"
TMP_MODELS_DIR = Path("/tmp/face_models")
YUNET_FILE = "face_detection_yunet_2023mar.onnx"
SFACE_FILE = "face_recognition_sface_2021dec.onnx"
# Official OpenCV SFace cosine threshold is 0.363; configurable via env.
DEFAULT_COSINE_THRESHOLD = float(os.getenv("FACE_MATCH_THRESHOLD", "0.363"))
MAX_INFER_DIM = 1600


@dataclass
class DetectedFace:
    bbox: list[float]
    det_score: float
    embedding: list[float]


class ModelsNotReadyError(RuntimeError):
    """Raised when local ONNX model weights have not been downloaded yet."""


class LocalFaceEngine:
    def __init__(self, models_dir: Path | None = None) -> None:
        self.models_dir = models_dir or Path(os.getenv("FACE_MODELS_DIR", str(DEFAULT_MODELS_DIR)))
        self._lock = threading.Lock()
        self._detector = None
        self._recognizer = None

    def _has_weights(self, directory: Path) -> bool:
        return (directory / YUNET_FILE).is_file() and (directory / SFACE_FILE).is_file()

    def _active_models_dir(self) -> Path | None:
        if self._has_weights(self.models_dir):
            return self.models_dir
        if self._has_weights(TMP_MODELS_DIR):
            return TMP_MODELS_DIR
        return None

    def models_available(self) -> bool:
        return self._active_models_dir() is not None

    def _ensure_loaded(self) -> None:
        if self._detector is not None and self._recognizer is not None:
            return
        with self._lock:
            if self._detector is not None and self._recognizer is not None:
                return
            active_dir = self._active_models_dir()
            if active_dir is None:
                target_dir = TMP_MODELS_DIR if os.getenv("VERCEL") == "1" else self.models_dir
                try:
                    ensure_models(target_dir)
                    active_dir = target_dir
                except Exception as exc:
                    raise ModelsNotReadyError(
                        f"Missing ONNX models in {target_dir} and auto-download failed: {exc}"
                    ) from exc

            yunet_path = active_dir / YUNET_FILE
            sface_path = active_dir / SFACE_FILE
            if not yunet_path.is_file() or not sface_path.is_file():
                raise ModelsNotReadyError(
                    f"Missing ONNX models in {active_dir}. Run `python download_models.py` first."
                )
            self._detector = cv2.FaceDetectorYN.create(str(yunet_path), "", (320, 320), 0.65, 0.3, 5000)
            self._recognizer = cv2.FaceRecognizerSF.create(str(sface_path), "")

    def extract_embeddings(self, image_bytes: bytes, max_faces: int = 20) -> list[DetectedFace]:
        self._ensure_loaded()
        buf = np.frombuffer(image_bytes, dtype=np.uint8)
        img = cv2.imdecode(buf, cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError("Invalid or unsupported image bytes")

        try:
            h, w = img.shape[:2]
            scale = 1.0
            work_img = img
            if max(h, w) > MAX_INFER_DIM:
                scale = MAX_INFER_DIM / float(max(h, w))
                work_img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)

            wh, ww = work_img.shape[:2]
            with self._lock:
                assert self._detector is not None and self._recognizer is not None
                self._detector.setInputSize((ww, wh))
                _, raw_faces = self._detector.detect(work_img)
                if raw_faces is None or len(raw_faces) == 0:
                    return []

                results: list[DetectedFace] = []
                # Sort by detection confidence descending and cap max faces per image.
                sorted_faces = sorted(raw_faces, key=lambda r: float(r[14]), reverse=True)[:max_faces]
                for face in sorted_faces:
                    aligned = self._recognizer.alignCrop(work_img, face)
                    feat = self._recognizer.feature(aligned)
                    vec = feat.flatten().astype(np.float32)
                    norm = float(np.linalg.norm(vec))
                    if norm > 0:
                        vec = vec / norm
                    inv = 1.0 / scale
                    bbox = [
                        round(float(face[0]) * inv, 2),
                        round(float(face[1]) * inv, 2),
                        round(float(face[2]) * inv, 2),
                        round(float(face[3]) * inv, 2),
                    ]
                    results.append(
                        DetectedFace(
                            bbox=bbox,
                            det_score=round(float(face[14]), 4),
                            embedding=[round(float(v), 6) for v in vec.tolist()],
                        )
                    )
                return results
        finally:
            del buf, img

    @staticmethod
    def match_embeddings(
        query_embedding: list[float],
        candidates: list[dict],
        threshold: float = DEFAULT_COSINE_THRESHOLD,
        top_k: int = 50,
    ) -> list[dict]:
        if not candidates:
            return []

        q = np.asarray(query_embedding, dtype=np.float32)
        q_norm = float(np.linalg.norm(q))
        if q_norm == 0:
            return []
        q = q / q_norm

        best_by_photo: dict[str, dict] = {}
        for cand in candidates:
            vec = np.asarray(cand["embedding"], dtype=np.float32)
            v_norm = float(np.linalg.norm(vec))
            if v_norm == 0 or vec.shape != q.shape:
                continue
            score = float(np.dot(q, vec / v_norm))
            if score < threshold:
                continue
            pid = str(cand["photo_asset_id"])
            prev = best_by_photo.get(pid)
            if prev is None or score > prev["confidence"]:
                best_by_photo[pid] = {
                    "photo_asset_id": pid,
                    "confidence": round(score, 4),
                    "bbox": cand.get("bbox", []),
                }

        ranked = sorted(best_by_photo.values(), key=lambda x: x["confidence"], reverse=True)
        return ranked[:top_k]
