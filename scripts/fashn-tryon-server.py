"""HTTP inference server for FASHN VTON v1.5 (compatible with Huawei Cloud ModelArts custom inference)."""
import argparse
import base64
import io
import json
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from time import perf_counter


def decode_image(value):
    from PIL import Image, ImageOps

    if not isinstance(value, str) or not value.strip():
        raise ValueError("Missing base64 image string.")
    raw = value.strip()
    if raw.startswith("data:image/"):
        _, _, raw = raw.partition(",")
    data = base64.b64decode(raw)
    with Image.open(io.BytesIO(data)) as img:
        img = ImageOps.exif_transpose(img)
        if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
            bg = Image.new("RGB", img.size, (255, 255, 255))
            rgba = img.convert("RGBA")
            bg.paste(rgba, mask=rgba.split()[-1])
            return bg
        return img.convert("RGB")


def fit_person_image(img, max_height=1024):
    from PIL import Image

    w, h = img.size
    if h > max_height:
        scale = max_height / float(h)
        w = max(256, int(round(w * scale)))
        h = max_height
        img = img.resize((w, h), Image.Resampling.LANCZOS)
    return img


def fit_garment_image(img, max_edge=1024):
    from PIL import Image

    w, h = img.size
    longest = max(w, h)
    if longest > max_edge:
        scale = max_edge / float(longest)
        img = img.resize((max(128, int(round(w * scale))), max(128, int(round(h * scale)))), Image.Resampling.LANCZOS)
    return img


def normalize_category(raw):
    value = str(raw or "tops").strip().lower()
    if value in ("bottom", "bottoms", "pants", "jeans", "skirt"):
        return "bottoms"
    if value in ("dress", "dresses", "one-piece", "one-pieces", "onepiece"):
        return "one-pieces"
    return "tops"


def normalize_photo_type(raw, garment_img=None):
    value = str(raw or "auto").strip().lower()
    if value in ("flat-lay", "flatlay", "flat"):
        return "flat-lay"
    if value in ("model", "on-model"):
        return "model"
    # Heuristic auto-detection: uniform bright border indicates a flat-lay product shot.
    if garment_img is not None:
        small = garment_img.resize((32, 32))
        px = small.load()
        border = []
        for i in range(32):
            border.extend([px[i, 0], px[i, 31], px[0, i], px[31, i]])
        bright = sum(1 for r, g, b in border if r > 225 and g > 225 and b > 225)
        if bright / len(border) >= 0.72:
            return "flat-lay"
    return "model"


def create_server(weights_dir, host, port, num_timesteps):
    import onnxruntime
    import torch
    from fashn_vton import pipeline as fashn_pipeline

    if hasattr(onnxruntime, "preload_dlls"):
        onnxruntime.preload_dlls()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    gpu_name = torch.cuda.get_device_name(0) if device == "cuda" else "cpu"
    print(f"[fashn-vton] Loading weights from {weights_dir} on {gpu_name}...", flush=True)
    started = perf_counter()
    pipe = fashn_pipeline.TryOnPipeline(weights_dir=str(weights_dir), device=device)
    if device == "cuda":
        torch.cuda.synchronize()
    load_seconds = round(perf_counter() - started, 2)
    print(f"[fashn-vton] Ready in {load_seconds}s on {gpu_name} (listening on http://{host}:{port})", flush=True)

    gpu_lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            print(f"[fashn-vton] {self.address_string()} - {fmt % args}", flush=True)

        def send_json(self, status, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/health":
                self.send_json(200, {
                    "ok": True,
                    "model": "fashn-ai/fashn-vton-1.5",
                    "device": gpu_name,
                    "load_seconds": load_seconds,
                    "num_timesteps": num_timesteps,
                })
                return
            self.send_json(404, {"error": "Not found"})

        def do_POST(self):
            if self.path == "/v1/segment-person":
                request_id = str(uuid.uuid4())
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                    if length <= 0 or length > 30 * 1024 * 1024:
                        self.send_json(400, {"error": "Invalid payload size", "request_id": request_id})
                        return
                    body = json.loads(self.rfile.read(length).decode("utf-8"))
                    img = decode_image(body.get("image"))
                    import numpy as np
                    from PIL import Image

                    parser = getattr(pipe, "hp_model", None) or getattr(pipe, "human_parser", None)
                    if parser is None:
                        raise RuntimeError("FashnHumanParser attribute unavailable on pipeline")
                    with gpu_lock:
                        t0 = perf_counter()
                        seg = parser.predict(np.array(img))
                        if device == "cuda":
                            torch.cuda.synchronize()
                        elapsed = round(perf_counter() - t0, 2)
                    # Class 0 is background; all non-zero classes represent person + apparel
                    fg = (np.asarray(seg) > 0).astype(np.uint8) * 255
                    mask_img = Image.fromarray(fg, mode="L")
                    if mask_img.size != img.size:
                        mask_img = mask_img.resize(img.size, Image.Resampling.BILINEAR)
                    buf = io.BytesIO()
                    mask_img.save(buf, format="PNG")
                    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
                    self.send_json(200, {
                        "request_id": request_id,
                        "engine": "FashnHumanParser",
                        "elapsed_seconds": elapsed,
                        "mask_base64": b64,
                    })
                except Exception as exc:
                    print(f"[fashn-vton] SEGMENT ERROR request={request_id}: {exc}", flush=True)
                    self.send_json(500, {"error": str(exc), "request_id": request_id})
                return

            if self.path not in ("/v1/tryon", "/tryon", "/"):
                self.send_json(404, {"error": "Not found"})
                return
            request_id = str(uuid.uuid4())
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or length > 30 * 1024 * 1024:
                    self.send_json(400, {"error": "Invalid payload size", "request_id": request_id})
                    return
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                person_img = fit_person_image(decode_image(body.get("person_image")))
                garment_img = fit_garment_image(decode_image(body.get("garment_image")))
                category = normalize_category(body.get("category"))
                photo_type = normalize_photo_type(body.get("garment_photo_type"), garment_img)
                steps = int(body.get("num_timesteps") or num_timesteps)
                steps = max(15, min(50, steps))
                seed = int(body.get("seed") if body.get("seed") is not None else 44)
                guidance_scale = float(body.get("guidance_scale") or 1.5)
            except Exception as exc:
                self.send_json(400, {"error": f"Invalid input: {exc}", "request_id": request_id})
                return

            try:
                with gpu_lock:
                    t0 = perf_counter()
                    kwargs = {
                        "person_image": person_img,
                        "garment_image": garment_img,
                        "category": category,
                        "garment_photo_type": photo_type,
                        "num_timesteps": steps,
                        "guidance_scale": guidance_scale,
                        "seed": seed,
                    }
                    try:
                        output = pipe(**kwargs)
                    except TypeError:
                        # Older signature fallback if guidance_scale is unsupported
                        kwargs.pop("guidance_scale", None)
                        output = pipe(**kwargs)
                    if device == "cuda":
                        torch.cuda.synchronize()
                    elapsed = round(perf_counter() - t0, 2)
                result_img = output.images[0]
                buf = io.BytesIO()
                result_img.save(buf, format="PNG")
                b64 = base64.b64encode(buf.getvalue()).decode("ascii")
                print(
                    f"[fashn-vton] request={request_id} cat={category} type={photo_type} "
                    f"size={result_img.size} elapsed={elapsed}s",
                    flush=True,
                )
                self.send_json(200, {
                    "request_id": request_id,
                    "model": "fashn-ai/fashn-vton-1.5",
                    "category": category,
                    "garment_photo_type": photo_type,
                    "width": result_img.size[0],
                    "height": result_img.size[1],
                    "elapsed_seconds": elapsed,
                    "image_base64": b64,
                })
            except Exception as exc:
                print(f"[fashn-vton] ERROR request={request_id}: {exc}", flush=True)
                self.send_json(500, {"error": str(exc), "error_code": "VTON_INFERENCE_FAILED", "request_id": request_id})

    return ThreadingHTTPServer((host, port), Handler)


def main():
    root = Path(__file__).resolve().parent.parent
    default_weights = root / "data" / "outfit-assistant" / "fashn-vton-eval" / "weights"
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--weights", type=Path, default=default_weights)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8188)
    parser.add_argument("--steps", type=int, default=30)
    args = parser.parse_args()
    server = create_server(args.weights, args.host, args.port, args.steps)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
