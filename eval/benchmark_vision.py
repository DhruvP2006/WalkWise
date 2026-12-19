"""Reproducible Guideline 02 Forward Vision benchmark (Day vs. Night vs. Glare vs. Rain Blur vs. Pocket)."""

from __future__ import annotations

import io
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from walkwise.vision.detector import ForwardVisionDetector


def _make_base_scene() -> Image.Image:
    """Create or load a real street test image for deterministic CI-safe benchmarking."""
    sample_path = ROOT / ".gemini" / "tmp" / "datasets" / "sample_street.jpg"
    if sample_path.exists():
        return Image.open(sample_path).convert("RGB")
    # Crisp synthetic fallback street scene so quality gate & ONNX pipeline always execute cleanly
    img = Image.new("RGB", (640, 480), (175, 198, 220))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 220, 640, 480], fill=(92, 96, 102))
    d.rectangle([0, 320, 640, 480], fill=(70, 72, 76))
    for x in range(40, 620, 90):
        d.polygon([(x, 480), (x + 42, 480), (x + 54, 410), (x + 18, 410)], fill=(235, 235, 230))
    d.rectangle([230, 260, 410, 360], fill=(195, 45, 45))
    d.rectangle([255, 230, 385, 265], fill=(170, 200, 220))
    d.ellipse([245, 345, 285, 385], fill=(20, 20, 20))
    d.ellipse([355, 345, 395, 385], fill=(20, 20, 20))
    return img


def _to_jpeg(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=92)
    return buf.getvalue()


def _conditions(base: Image.Image) -> list[tuple[str, bytes, bool]]:
    arr = np.asarray(base, dtype=np.float32)

    # 1. Daylight (normal)
    day = _to_jpeg(base)
    # 2. Night / unlit rural road (heavy underexposure)
    night_img = Image.fromarray(np.clip(arr * 0.18, 0, 255).astype(np.uint8))
    night = _to_jpeg(night_img)
    # 3. Headlight glare (clipped bright bloom across >35% of frame)
    glare_arr = arr.copy()
    glare_arr[120:380, 120:540, :] = 252.0
    glare = _to_jpeg(Image.fromarray(glare_arr.astype(np.uint8)))
    # 4. Monsoon rain / lens blur (heavy Gaussian blur)
    rain = _to_jpeg(base.filter(ImageFilter.GaussianBlur(radius=6.5)))
    # 5. Pocketed / covered lens
    pocket = _to_jpeg(Image.fromarray(np.full_like(arr, 4.0, dtype=np.uint8)))

    return [
        ("daylight", day, False),
        ("night_unlit", night, True),
        ("headlight_glare", glare, True),
        ("rain_blur", rain, True),
        ("pocket_blocked", pocket, True),
    ]


def main() -> None:
    model_path = ROOT / "data" / "models" / "yolox_nano.onnx"
    hazard_model_path = ROOT / "data" / "models" / "municipal_hazards.onnx"
    det = ForwardVisionDetector(model_path, hazard_model_path=hazard_model_path)
    base = _make_base_scene()
    cases = _conditions(base)

    # Warm up ONNX session once so latency reflects steady-state inference
    det.analyze_bytes(cases[0][1], bypass_quality_gate=True)

    print("=== WALKWISE GUIDELINE 02 VISION BENCHMARK (YOLOX-Nano ONNX) ===")
    results = []
    correct_gates = 0
    for name, raw, expect_degraded in cases:
        res = det.analyze_bytes(raw)
        ok = res["degraded"] == expect_degraded
        if ok:
            correct_gates += 1
        q = res["quality"]
        row = {
            "condition": name,
            "expected_degraded": expect_degraded,
            "actual_degraded": res["degraded"],
            "degrade_reason": res["degrade_reason"],
            "gate_match": ok,
            "threat_level": res["threat_level"],
            "detections": len(res["detections"]),
            "latency_ms": res["latency_ms"],
            "mean_luma": q["mean_luma"],
            "glare_ratio": q["glare_ratio"],
            "blur_var": q["blur_variance"],
        }
        results.append(row)
        print(
            f"[{name:15s}] degraded={str(row['actual_degraded']):5s} (reason={row['degrade_reason']}) | "
            f"threat={row['threat_level']:8s} | dets={row['detections']} | "
            f"latency={row['latency_ms']:6.2f}ms | luma={row['mean_luma']:5.1f} glare={row['glare_ratio']:.2f} blur={row['blur_var']:6.1f}"
        )

    print(f"\nQuality Gate Accuracy: {correct_gates}/{len(cases)} ({100*correct_gates/len(cases):.0f}%)")
    out_json = ROOT / ".gemini" / "tmp" / "vision_benchmark_results.json"
    out_json.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(f"Saved results to {out_json}")


if __name__ == "__main__":
    main()
