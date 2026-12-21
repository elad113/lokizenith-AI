#!/usr/bin/env python3
"""Image-to-3D helper. Public names are Lokizen *; this script is internal."""
from __future__ import annotations
import json, os, shutil, sys, time
from pathlib import Path

def token() -> str:
    t = (os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or "").strip()
    if t:
        return t
    p = Path("/home/box/secrets/lz_hf_token")
    if p.exists():
        return p.read_text().strip()
    return ""

def collect(v, acc=None, n=0):
    if acc is None:
        acc = []
    if v is None or n > 6:
        return acc
    if isinstance(v, (list, tuple)):
        for x in v:
            collect(x, acc, n + 1)
    elif isinstance(v, dict):
        for k in ("path", "url", "name", "video"):
            if v.get(k):
                acc.append(str(v[k]))
        for x in v.values():
            if isinstance(x, (list, dict, tuple, str)):
                collect(x, acc, n + 1)
    elif isinstance(v, str) and len(v) < 800:
        acc.append(v)
    return acc


def cleanup_glb(path: str) -> None:
    try:
        from pathlib import Path as P
        import importlib.util
        script = P(__file__).resolve().parent / "glb-postprocess.py"
        spec = importlib.util.spec_from_file_location("glb_postprocess", script)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        info = mod.postprocess_glb(path, path)
        print("postprocess", json.dumps(info), flush=True)
    except Exception as e:
        print("postprocess skipped:", str(e)[:200], flush=True)

def copy_out(paths, outdir: Path) -> dict:
    result = {}
    for p in paths:
        if not p:
            continue
        src = Path(p)
        if not src.is_file():
            continue
        ext = src.suffix.lower() or ".bin"
        dest = outdir / f"model{ext}"
        shutil.copy(src, dest)
        result[ext.lstrip(".")] = str(dest)
        result.setdefault("bytes", dest.stat().st_size)
        if ext.lower() == ".glb":
            cleanup_glb(str(dest))
            result["bytes"] = dest.stat().st_size
    return result

def run_mesh(client, image: str, outdir: Path) -> dict:
    from gradio_client import handle_file
    pre = client.predict(handle_file(image), api_name="/preprocess_image")
    img = handle_file(pre) if isinstance(pre, str) else pre
    out = client.predict(img, [], 0, 7.5, 12, 3.0, 12, "stochastic", 0.95, 1024, api_name="/generate_and_extract_glb")
    files = copy_out(collect(out), outdir)
    if "glb" not in files:
        raise RuntimeError("mesh produced no GLB")
    return files

def run_solid(client, image: str, caption: str, outdir: Path) -> dict:
    from gradio_client import handle_file
    out = client.predict(
        caption or "",
        handle_file(image),
        None, None, None, None,
        30, 5.0, 1234, 256, True, 8000, True,
        api_name="/generation_all",
    )
    files = copy_out(collect(out), outdir)
    if "glb" not in files:
        raise RuntimeError("solid produced no GLB")
    return files

def run_fast(client, image: str, outdir: Path) -> dict:
    from gradio_client import handle_file
    pre = client.predict(handle_file(image), True, api_name="/preprocess")
    img = handle_file(pre) if isinstance(pre, str) else pre
    client.predict(img, 50, 42, api_name="/generate_mvs")
    out = client.predict(api_name="/make3d")
    files = copy_out(collect(out), outdir)
    if "glb" not in files and "obj" not in files:
        raise RuntimeError("fast produced no model file")
    return files

SPACES = {
    "lokizen-mesh": ("trellis-community/TRELLIS", run_mesh),
    "trellis1": ("trellis-community/TRELLIS", run_mesh),
    "lokizen-solid": ("tencent/Hunyuan3D-2", run_solid),
    "hunyuan2": ("tencent/Hunyuan3D-2", run_solid),
    "lokizen-fast": ("TencentARC/InstantMesh", run_fast),
    "instantmesh": ("TencentARC/InstantMesh", run_fast),
}

def main():
    if len(sys.argv) < 4:
        print(json.dumps({"ok": False, "error": "usage: hf-image-to-3d.py <provider> <image> <outdir> [caption]"}))
        return 2
    kind, image, outdir_s = sys.argv[1], sys.argv[2], sys.argv[3]
    caption = sys.argv[4] if len(sys.argv) > 4 else ""
    outdir = Path(outdir_s)
    outdir.mkdir(parents=True, exist_ok=True)
    tok = token()
    if not tok:
        print(json.dumps({"ok": False, "error": "missing token"}))
        return 3
    if kind not in SPACES:
        print(json.dumps({"ok": False, "error": "unknown provider"}))
        return 4
    space, fn = SPACES[kind]
    t0 = time.time()
    try:
        from gradio_client import Client
        client = Client(space, token=tok, verbose=False)
        if fn is run_solid:
            files = fn(client, image, caption, outdir)
        else:
            files = fn(client, image, outdir)
        print(json.dumps({"ok": True, "files": files, "ms": int((time.time() - t0) * 1000)}))
        return 0
    except Exception as e:
        msg = str(e)
        # keep quota / http info, no token
        if "quota" in msg.lower():
            code = "quota"
        elif "429" in msg:
            code = "429"
        else:
            code = "error"
        print(json.dumps({"ok": False, "error": msg[:400], "code": code, "ms": int((time.time() - t0) * 1000)}))
        return 1

if __name__ == "__main__":
    raise SystemExit(main())
