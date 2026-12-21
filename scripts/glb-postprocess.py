#!/usr/bin/env python3
"""Clean a textured or vertex-colored GLB: drop floating debris, weld, ground, lift dark colors."""
from __future__ import annotations
import argparse, json, sys
from pathlib import Path
import numpy as np
import trimesh
from PIL import Image, ImageEnhance, ImageOps

def _axis_up(mesh: trimesh.Trimesh) -> int:
    """Guess up axis as the one with smallest extent (houses are usually wider than tall)
    only if clearly flatter; otherwise Y (1), the glTF convention."""
    ext = mesh.extents
    # prefer Y-up unless Z extent is clearly the smallest (already Z-up short house)
    # For a house, height is often mid. Use the axis whose min is lowest relative? 
    # Safer: Y-up (glTF).
    return 1

def _connected(mesh: trimesh.Trimesh) -> list[trimesh.Trimesh]:
    parts = mesh.split(only_watertight=False)
    if not parts:
        return [mesh]
    return list(parts)

def _min_dist_bounds(a, b) -> float:
    # Distance between two AABBs (0 if they overlap or touch)
    gap = np.maximum(0.0, np.maximum(a[0] - b[1], b[0] - a[1]))
    return float(np.linalg.norm(gap))

def _is_grounded(p: trimesh.Trimesh, main: trimesh.Trimesh) -> bool:
    main_h = float(main.extents[1]) or 1.0
    return float(p.bounds[0][1]) <= float(main.bounds[0][1]) + 0.12 * main_h

def _is_tall(p: trimesh.Trimesh, main: trimesh.Trimesh, diag: float) -> bool:
    e = p.extents
    footprint = max(float(e[0]), float(e[2]), 1e-6)
    h = float(e[1])
    main_h = float(main.extents[1]) or 1.0
    return h >= 2.0 * footprint or (h >= 0.25 * main_h and footprint < 0.2 * diag)

def _keep_parts(parts: list[trimesh.Trimesh]) -> list[trimesh.Trimesh]:
    if not parts:
        return parts
    areas = np.array([max(float(p.area), 1e-12) for p in parts], dtype=np.float64)
    main = int(np.argmax(areas))
    max_area = areas[main]
    kept_idx = {i for i, a in enumerate(areas) if i == main or a >= 0.05 * max_area}
    diag = float(np.linalg.norm(parts[main].extents)) or 1.0
    pad = 0.15 * diag
    # Keep modest nearby pieces that rest on the ground (steps, shrubs, pole base)
    # or that are tall/skinny (a flagpole). Mid-air roof flakes stay out.
    changed = True
    while changed:
        changed = False
        for i, p in enumerate(parts):
            if i in kept_idx or areas[i] < 0.0015 * max_area:
                continue
            dmin = min(_min_dist_bounds(p.bounds, parts[j].bounds) for j in kept_idx)
            if dmin <= pad and (_is_grounded(p, parts[main]) or _is_tall(p, parts[main], diag)):
                kept_idx.add(i)
                changed = True
    # A flag can sit mid-air, but only if it is next to an already-kept tall pole
    anchors = [j for j in kept_idx if j != main and _is_tall(parts[j], parts[main], diag)]
    changed = True
    while changed and anchors:
        changed = False
        for i, p in enumerate(parts):
            if i in kept_idx or areas[i] < 0.0015 * max_area:
                continue
            dmin = min(_min_dist_bounds(p.bounds, parts[j].bounds) for j in anchors)
            if dmin <= pad:
                kept_idx.add(i)
                changed = True
    return [parts[i] for i in sorted(kept_idx)] or [parts[main]]

def _weld(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
    # Merge vertices that are essentially the same point
    try:
        mesh.merge_vertices(merge_tex=True, merge_norm=True)
    except TypeError:
        mesh.merge_vertices()
    try:
        mesh.remove_unreferenced_vertices()
        mesh.remove_duplicate_faces()
        mesh.remove_degenerate_faces()
    except Exception:
        pass
    return mesh

def _ground(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
    up = 1  # glTF Y-up
    bounds = mesh.bounds
    mid = (bounds[0] + bounds[1]) * 0.5
    mesh.apply_translation([-mid[0], -bounds[0][up], -mid[2]])
    return mesh

def _lift_image(img: Image.Image) -> Image.Image:
    im = img.convert("RGBA") if img.mode in ("RGBA", "LA") else img.convert("RGB")
    a = np.asarray(im).astype(np.float32)
    rgb = a[..., :3]
    lum = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]
    # ignore near-white backdrop for stats
    usable = lum < 245
    if usable.sum() < 16:
        usable = np.ones(lum.shape, dtype=bool)
    lo, hi = np.percentile(lum[usable], [3, 98])
    if hi <= lo + 8:
        return im
    # stretch midtones, lift shadows, don't blow highlights
    scale = 210.0 / max(hi - lo, 1e-3)
    # slight extra shadow lift
    out = (rgb - lo) * scale + 18.0
    out = np.clip(out, 0, 255)
    a[..., :3] = out
    res = Image.fromarray(a.astype(np.uint8), mode=im.mode)
    res = ImageEnhance.Contrast(res).enhance(1.08)
    res = ImageEnhance.Brightness(res).enhance(1.05)
    return res

def _lift_vertex_colors(mesh: trimesh.Trimesh) -> None:
    if mesh.visual is None or mesh.visual.kind != "vertex":
        return
    cols = np.array(mesh.visual.vertex_colors, dtype=np.float32)
    if cols.size == 0:
        return
    rgb = cols[:, :3]
    lum = 0.2126 * rgb[:, 0] + 0.7152 * rgb[:, 1] + 0.0722 * rgb[:, 2]
    lo, med, hi = np.percentile(lum, [5, 50, 96])
    # Target a brighter midtone (~160) without clipping the high end too hard
    if med < 1:
        med = 1
    # Skip a second global lift if midtones are already bright (idempotent).
    if med >= 150:
        lifted = rgb.copy()
        dark = lum < 70
        if dark.any():
            lifted[dark] = np.clip(lifted[dark] * (80.0 / np.maximum(lum[dark], 1.0))[:, None], 0, 255)
        cols[:, :3] = np.clip(lifted, 0, 255)
        if cols.shape[1] == 4:
            cols[:, 3] = 255
        mesh.visual.vertex_colors = cols.astype(np.uint8)
        return
    mid_scale = min(1.85, 160.0 / med)
    # Also stretch the range a little
    span = max(hi - lo, 8.0)
    stretch = min(1.35, 200.0 / span)
    lifted = (rgb - lo) * stretch * 0.55 + rgb * mid_scale * 0.45 + 12.0
    # Per-vertex extra lift on very dark verts (muddy back faces)
    dark = lum < 80
    if dark.any():
        lifted[dark] = lifted[dark] * 0.35 + (lifted[dark] * (85.0 / np.maximum(lum[dark], 1.0))[:, None]) * 0.65
    lifted = np.clip(lifted, 0, 255)
    cols[:, :3] = lifted
    if cols.shape[1] == 4:
        cols[:, 3] = 255
    mesh.visual.vertex_colors = cols.astype(np.uint8)

def _lift_textures(mesh: trimesh.Trimesh) -> None:
    vis = mesh.visual
    if vis is None or vis.kind != "texture":
        return
    mat = vis.material
    for attr in ("image", "baseColorTexture", "baseColorImage"):
        img = getattr(mat, attr, None)
        if isinstance(img, Image.Image):
            setattr(mat, attr, _lift_image(img))
            return
        if isinstance(img, np.ndarray):
            setattr(mat, attr, _lift_image(Image.fromarray(img)))
            return
    # PBRMaterial.baseColorTexture can be a TextureVisuals / SimpleMaterial nest
    tex = getattr(mat, "baseColorTexture", None)
    if tex is not None and hasattr(tex, "image") and isinstance(tex.image, Image.Image):
        tex.image = _lift_image(tex.image)

def postprocess_glb(src: str | Path, dest: str | Path | None = None) -> dict:
    src = Path(src)
    dest = Path(dest) if dest else src
    loaded = trimesh.load(src, force="scene")
    if isinstance(loaded, trimesh.Scene):
        geoms = list(loaded.geometry.values())
        mesh = trimesh.util.concatenate(geoms) if len(geoms) > 1 else geoms[0]
    elif isinstance(loaded, trimesh.Trimesh):
        mesh = loaded
    else:
        raise RuntimeError(f"unsupported glb type {type(loaded)}")

    before_v, before_f = len(mesh.vertices), len(mesh.faces)
    parts = _connected(mesh)
    n_parts = len(parts)
    kept = _keep_parts(parts)
    if len(kept) == 1:
        mesh = kept[0]
    else:
        mesh = trimesh.util.concatenate(kept)
    mesh = _weld(mesh)
    mesh = _ground(mesh)
    _lift_vertex_colors(mesh)
    _lift_textures(mesh)

    # Export as a single-mesh GLB
    scene = trimesh.Scene(geometry={"model": mesh})
    dest.parent.mkdir(parents=True, exist_ok=True)
    scene.export(dest, file_type="glb")
    return {
        "ok": True,
        "src": str(src),
        "dest": str(dest),
        "components_in": n_parts,
        "components_kept": len(kept),
        "vertices_in": before_v,
        "faces_in": before_f,
        "vertices_out": int(len(mesh.vertices)),
        "faces_out": int(len(mesh.faces)),
        "bounds": mesh.bounds.tolist(),
        "bytes": dest.stat().st_size,
    }

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("dest", nargs="?")
    args = ap.parse_args()
    try:
        info = postprocess_glb(args.src, args.dest)
        print(json.dumps(info))
        return 0
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)[:300]}))
        return 1

if __name__ == "__main__":
    raise SystemExit(main())
