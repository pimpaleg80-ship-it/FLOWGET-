"""Download official OpenCV Zoo YuNet & SFace ONNX models for 100% local face search."""
from pathlib import Path
import urllib.request

MODELS_DIR = Path(__file__).resolve().parent / "models"
MODELS = {
    "face_detection_yunet_2023mar.onnx": (
        "https://github.com/opencv/opencv_zoo/raw/main/models/"
        "face_detection_yunet/face_detection_yunet_2023mar.onnx"
    ),
    "face_recognition_sface_2021dec.onnx": (
        "https://github.com/opencv/opencv_zoo/raw/main/models/"
        "face_recognition_sface/face_recognition_sface_2021dec.onnx"
    ),
}


def ensure_models(models_dir: Path = MODELS_DIR) -> dict[str, Path]:
    models_dir.mkdir(parents=True, exist_ok=True)
    paths: dict[str, Path] = {}
    for filename, url in MODELS.items():
        target = models_dir / filename
        if not target.exists() or target.stat().st_size == 0:
            tmp = target.with_suffix(".tmp")
            print(f"Downloading {filename}...")
            urllib.request.urlretrieve(url, tmp)
            tmp.replace(target)
        paths[filename] = target
    return paths


if __name__ == "__main__":
    result = ensure_models()
    for name, path in result.items():
        print(f"Ready: {name} ({path.stat().st_size} bytes)")
