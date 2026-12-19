"""Frame Quality Gate + YOLOX-Nano ONNX detector for forward pedestrian hazard awareness."""

from __future__ import annotations

import io
import time
from pathlib import Path
from typing import Any

import numpy as np
import onnxruntime as ort
from PIL import Image

COCO_ROAD_CLASSES: dict[int, str] = {
    0: "person",
    1: "bicycle",
    2: "car",
    3: "motorcycle",
    5: "bus",
    7: "truck",
    15: "cat",
    16: "dog",
    17: "horse",
    18: "sheep",
    19: "cow",
}

VEHICLE_CLASSES = {"bicycle", "car", "motorcycle", "bus", "truck"}
ANIMAL_CLASSES = {"cat", "dog", "horse", "sheep", "cow"}
INPUT_SIZE = 416


def assess_frame_quality(rgb: np.ndarray) -> dict[str, Any]:
    """Compute mean luminance, glare ratio, and Laplacian variance (blur) on RGB uint8 image."""
    f = rgb.astype(np.float32)
    gray = 0.299 * f[:, :, 0] + 0.587 * f[:, :, 1] + 0.114 * f[:, :, 2]

    mean_luma = float(np.mean(gray))
    glare_ratio = float(np.mean(gray >= 245.0))

    # Downsample slightly for fast consistent Laplacian variance across resolutions
    h, w = gray.shape
    step = max(1, min(h, w) // 240)
    g_ds = gray[::step, ::step]
    if g_ds.shape[0] >= 3 and g_ds.shape[1] >= 3:
        lap = (
            -4.0 * g_ds[1:-1, 1:-1]
            + g_ds[:-2, 1:-1]
            + g_ds[2:, 1:-1]
            + g_ds[1:-1, :-2]
            + g_ds[1:-1, 2:]
        )
        blur_var = float(np.var(lap))
    else:
        blur_var = 0.0

    degraded = False
    reason: str | None = None
    if mean_luma < 12.0:
        degraded = True
        reason = "pocket_or_blocked"
    elif mean_luma < 38.0:
        degraded = True
        reason = "too_dark"
    elif glare_ratio > 0.25:
        degraded = True
        reason = "headlight_glare"
    elif blur_var < 28.0:
        degraded = True
        reason = "rain_or_motion_blur"

    return {
        "mean_luma": round(mean_luma, 1),
        "glare_ratio": round(glare_ratio, 3),
        "blur_variance": round(blur_var, 1),
        "degraded": degraded,
        "reason": reason,
    }


def _nms(boxes: np.ndarray, scores: np.ndarray, iou_thr: float = 0.45) -> list[int]:
    order = scores.argsort()[::-1]
    keep: list[int] = []
    while order.size > 0:
        i = int(order[0])
        keep.append(i)
        if order.size == 1:
            break
        xx1 = np.maximum(boxes[i, 0], boxes[order[1:], 0])
        yy1 = np.maximum(boxes[i, 1], boxes[order[1:], 1])
        xx2 = np.minimum(boxes[i, 2], boxes[order[1:], 2])
        yy2 = np.minimum(boxes[i, 3], boxes[order[1:], 3])
        w = np.maximum(0.0, xx2 - xx1)
        h = np.maximum(0.0, yy2 - yy1)
        inter = w * h
        area_i = (boxes[i, 2] - boxes[i, 0]) * (boxes[i, 3] - boxes[i, 1])
        area_o = (boxes[order[1:], 2] - boxes[order[1:], 0]) * (boxes[order[1:], 3] - boxes[order[1:], 1])
        iou = inter / (area_i + area_o - inter + 1e-6)
        inds = np.where(iou <= iou_thr)[0]
        order = order[inds + 1]
    return keep


def _build_grid(size: int = INPUT_SIZE, strides: tuple[int, ...] = (8, 16, 32)) -> tuple[np.ndarray, np.ndarray]:
    grids = []
    expanded_strides = []
    for s in strides:
        h = w = size // s
        xv, yv = np.meshgrid(np.arange(w), np.arange(h))
        grid = np.stack((xv, yv), axis=2).reshape(1, -1, 2)
        grids.append(grid)
        expanded_strides.append(np.full((*grid.shape[:2], 1), s))
    return (
        np.concatenate(grids, axis=1).astype(np.float32),
        np.concatenate(expanded_strides, axis=1).astype(np.float32),
    )


class ForwardVisionDetector:
    """Lazy-loaded Apache-2.0 YOLOX-Nano ONNX runtime with Guideline 02 quality gating."""

    def __init__(self, model_path: Path) -> None:
        self.model_path = model_path
        self._session: ort.InferenceSession | None = None
        self._grids, self._strides = _build_grid(INPUT_SIZE)

    def _get_session(self) -> ort.InferenceSession:
        if self._session is None:
            if not self.model_path.exists():
                raise FileNotFoundError(f"ONNX model not found at {self.model_path}")
            self._session = ort.InferenceSession(
                str(self.model_path), providers=["CPUExecutionProvider"]
            )
        return self._session

    def _preprocess(self, img: Image.Image) -> tuple[np.ndarray, float]:
        w, h = img.size
        ratio = min(INPUT_SIZE / w, INPUT_SIZE / h)
        nw, nh = int(round(w * ratio)), int(round(h * ratio))
        resized = img.resize((nw, nh), Image.Resampling.BILINEAR)
        canvas = np.full((INPUT_SIZE, INPUT_SIZE, 3), 114, dtype=np.uint8)
        canvas[:nh, :nw, :] = np.asarray(resized, dtype=np.uint8)
        # Megvii YOLOX ONNX expects BGR float32 [1, 3, H, W] in 0..255
        bgr = canvas[:, :, ::-1].astype(np.float32)
        chw = np.transpose(bgr, (2, 0, 1))[None, ...]
        return chw, ratio

    def analyze_bytes(
        self,
        image_bytes: bytes,
        conf_thr: float = 0.30,
        bypass_quality_gate: bool = False,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        orig_w, orig_h = img.size
        rgb = np.asarray(img, dtype=np.uint8)
        quality = assess_frame_quality(rgb)

        if quality["degraded"] and not bypass_quality_gate:
            return {
                "model": "yolox_nano.onnx (Apache-2.0)",
                "image_size": {"width": orig_w, "height": orig_h},
                "quality": quality,
                "degraded": True,
                "degrade_reason": quality["reason"],
                "threat_level": "degraded",
                "advisory": f"Vision degraded ({quality['reason'].replace('_', ' ')}) — using map & crossing guard only.",
                "detections": [],
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            }

        session = self._get_session()
        blob, ratio = self._preprocess(img)
        raw_out = session.run(None, {"images": blob})[0]
        preds = raw_out[0].copy()
        preds[:, :2] = (preds[:, :2] + self._grids[0]) * self._strides[0]
        preds[:, 2:4] = np.exp(preds[:, 2:4]) * self._strides[0]

        cx = preds[:, 0]
        cy = preds[:, 1]
        bw = preds[:, 2]
        bh = preds[:, 3]
        x1 = (cx - bw * 0.5) / ratio
        y1 = (cy - bh * 0.5) / ratio
        x2 = (cx + bw * 0.5) / ratio
        y2 = (cy + bh * 0.5) / ratio
        boxes = np.stack([x1, y1, x2, y2], axis=1)

        obj_conf = preds[:, 4]
        cls_probs = preds[:, 5:]
        cls_ids = np.argmax(cls_probs, axis=1)
        scores = obj_conf * cls_probs[np.arange(len(cls_ids)), cls_ids]

        detections: list[dict[str, Any]] = []
        for cls_id, label in COCO_ROAD_CLASSES.items():
            mask = (cls_ids == cls_id) & (scores >= conf_thr)
            if not np.any(mask):
                continue
            cls_boxes = boxes[mask]
            cls_scores = scores[mask]
            for k in _nms(cls_boxes, cls_scores, iou_thr=0.45):
                bx1, by1, bx2, by2 = cls_boxes[k]
                bx1 = float(max(0.0, min(orig_w, bx1)))
                by1 = float(max(0.0, min(orig_h, by1)))
                bx2 = float(max(0.0, min(orig_w, bx2)))
                by2 = float(max(0.0, min(orig_h, by2)))
                center_x_norm = ((bx1 + bx2) * 0.5) / max(1.0, orig_w)
                bottom_y_norm = by2 / max(1.0, orig_h)
                in_corridor = (0.20 <= center_x_norm <= 0.80) and (bottom_y_norm >= 0.50)
                area_ratio = ((bx2 - bx1) * (by2 - by1)) / max(1.0, orig_w * orig_h)
                detections.append(
                    {
                        "label": label,
                        "confidence": round(float(cls_scores[k]), 3),
                        "bbox": [round(bx1, 1), round(by1, 1), round(bx2, 1), round(by2, 1)],
                        "in_path_corridor": bool(in_corridor),
                        "area_ratio": round(float(area_ratio), 3),
                    }
                )

        detections.sort(key=lambda d: (-int(d["in_path_corridor"]), -d["confidence"]))
        vehicle_in_path = [
            d for d in detections if d["label"] in VEHICLE_CLASSES and d["in_path_corridor"]
        ]
        animal_in_path = [
            d for d in detections if d["label"] in ANIMAL_CLASSES and d["in_path_corridor"]
        ]
        near_large_vehicle = any(d["area_ratio"] >= 0.08 for d in vehicle_in_path)

        if near_large_vehicle:
            threat = "danger"
            advisory = "Vehicle close in forward path — step back and check traffic."
        elif animal_in_path:
            names = ", ".join(sorted({d["label"] for d in animal_in_path}))
            threat = "caution"
            advisory = f"Animal ({names}) in forward path — watch your step and give space."
        elif vehicle_in_path:
            threat = "caution"
            advisory = f"{len(vehicle_in_path)} vehicle(s) detected in forward path."
        else:
            threat = "clear"
            advisory = "No close vehicle or animal detected in forward path."

        return {
            "model": "yolox_nano.onnx (Apache-2.0)",
            "image_size": {"width": orig_w, "height": orig_h},
            "quality": quality,
            "degraded": bool(quality["degraded"]),
            "degrade_reason": quality["reason"],
            "threat_level": threat,
            "advisory": advisory,
            "detections": detections,
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }
