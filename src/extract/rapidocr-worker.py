"""Isolated offline RapidOCR (PP-OCRv6 Small ONNX) JSON-lines worker for PDF Decompiler MCP."""
import json
import os
import sys
from pathlib import Path


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=True) + "\n")
    sys.stdout.flush()


def find_bundled_models(pkg_root: Path):
    det = next(pkg_root.rglob("PP-OCRv6_det_small.onnx"), None)
    rec = next(pkg_root.rglob("PP-OCRv6_rec_small.onnx"), None)
    cls = next(pkg_root.rglob("ch_ppocr_mobile_v2.0_cls_mobile.onnx"), None)
    return det, rec, cls


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="strict")
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
    os.environ.setdefault("OMP_NUM_THREADS", "1")
    os.environ.setdefault("MKL_NUM_THREADS", "1")
    threads = 2
    if len(sys.argv) > 1:
        try:
            threads = max(1, min(4, int(sys.argv[1])))
        except ValueError:
            threads = 2

    try:
        import rapidocr
        from rapidocr import RapidOCR
    except Exception as exc:
        emit({"ready": False, "error": f"rapidocr_import_failed: {type(exc).__name__}"})
        return 1

    pkg_root = Path(rapidocr.__file__).parent
    det, rec, cls = find_bundled_models(pkg_root)
    if not det or not rec or not cls:
        emit({"ready": False, "error": "rapidocr_bundled_models_missing"})
        return 1

    try:
        engine = RapidOCR(params={
            "Global.text_score": 0.5,
            "Global.use_det": True,
            "Global.use_cls": True,
            "Global.use_rec": True,
            "EngineConfig.onnxruntime.intra_op_num_threads": threads,
            "EngineConfig.onnxruntime.inter_op_num_threads": 1,
            "Det.model_path": str(det),
            "Det.limit_side_len": 1800,
            "Rec.model_path": str(rec),
            "Cls.model_path": str(cls),
        })
    except Exception as exc:
        emit({"ready": False, "error": f"rapidocr_init_failed: {type(exc).__name__}"})
        return 1

    emit({
        "ready": True,
        "engine": "rapidocr",
        "models": [det.name, rec.name, cls.name],
    })

    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            png_path = req["pngPath"]
            pw = float(req["pageWidth"])
            ph = float(req["pageHeight"])
            pxw = max(1.0, float(req["pixelWidth"]))
            pxh = max(1.0, float(req["pixelHeight"]))
            ox = float(req.get("x", 0.0))
            oy = float(req.get("y", 0.0))
            res = engine(png_path)
            sx = pw / pxw
            sy = ph / pxh
            out_lines = []
            if res and getattr(res, "boxes", None) is not None and getattr(res, "txts", None) is not None:
                boxes = res.boxes
                txts = res.txts
                scores = res.scores if getattr(res, "scores", None) is not None else [1.0] * len(txts)
                for box, txt, sc in zip(boxes, txts, scores):
                    text = str(txt or "").strip()
                    if not text:
                        continue
                    xs = [ox + float(pt[0]) * sx for pt in box]
                    ys = [oy + float(pt[1]) * sy for pt in box]
                    out_lines.append({
                        "text": text,
                        "confidence": float(sc),
                        "bbox": [min(xs), min(ys), max(xs), max(ys)],
                    })
            emit({"ok": True, "lines": out_lines})
        except Exception as exc:
            emit({"ok": False, "error": f"rapidocr_inference_failed: {type(exc).__name__}"})

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
