#!/usr/bin/env python3
"""
Process Nano Banana generated artwork for Project-Rouge:
- Removes flat magenta (#FF00FF) chroma backgrounds using border flood-fill + color-distance matting
- Applies gentle magenta despill on semi-transparent anti-aliased edges
- Trims transparent margins, adds uniform padding, and outputs crisp RGBA PNGs
- Copies key art to optimized JPEG in public/assets/art/
"""

from __future__ import annotations

import os
from collections import deque
from pathlib import Path
import numpy as np
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = REPO_ROOT / "scripts" / "raw_art"
SPRITES_OUT = REPO_ROOT / "public" / "assets" / "sprites"
PROPS_OUT = REPO_ROOT / "public" / "assets" / "props"
ART_OUT = REPO_ROOT / "public" / "assets" / "art"

SPRITE_FILES = [
    "hero_fighter",
    "hero_rogue",
    "hero_wizard",
    "enemy_skeleton",
    "enemy_goblin",
    "enemy_cultist",
    "enemy_golem",
    "boss_warden",
]

PROP_FILES = [
    "prop_pillar",
    "prop_brazier",
    "prop_shrine",
]

def remove_magenta_bg(img: Image.Image) -> Image.Image:
    rgba = np.array(img.convert("RGBA"), dtype=np.float32)
    r, g, b = rgba[..., 0], rgba[..., 1], rgba[..., 2]
    h, w, _ = rgba.shape

    # Detect background magenta score: high R & B, low G
    magenta_score = np.minimum(r, b) - g
    # Distance to pure magenta (255, 0, 255)
    dist = np.sqrt((r - 255.0) ** 2 + g ** 2 + (b - 255.0) ** 2)

    # Strong chroma mask for flood fill from image borders
    bg_candidate = (magenta_score > 65.0) & (dist < 170.0)

    # Flood-fill from all 4 border edges so interior highlights never punch holes
    visited = np.zeros((h, w), dtype=bool)
    queue: deque[tuple[int, int]] = deque()

    for x in range(w):
        if bg_candidate[0, x] and not visited[0, x]:
            visited[0, x] = True
            queue.append((0, x))
        if bg_candidate[h - 1, x] and not visited[h - 1, x]:
            visited[h - 1, x] = True
            queue.append((h - 1, x))
    for y in range(h):
        if bg_candidate[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            queue.append((y, 0))
        if bg_candidate[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            queue.append((y, w - 1))

    while queue:
        cy, cx = queue.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and bg_candidate[ny, nx]:
                visited[ny, nx] = True
                queue.append((ny, nx))

    alpha = np.where(visited, 0.0, 255.0)

    # Soften 1-2px fringe around background boundary & despilling magenta bleed
    # Detect inner fringe pixels adjacent to removed background
    fringe = np.zeros((h, w), dtype=bool)
    fringe[:-1, :] |= visited[1:, :]
    fringe[1:, :] |= visited[:-1, :]
    fringe[:, :-1] |= visited[:, 1:]
    fringe[:, 1:] |= visited[:, :-1]
    fringe &= ~visited

    # Second-ring anti-spill
    fringe2 = np.zeros((h, w), dtype=bool)
    fringe2[:-1, :] |= fringe[1:, :]
    fringe2[1:, :] |= fringe[:-1, :]
    fringe2[:, :-1] |= fringe[:, 1:]
    fringe2[:, 1:] |= fringe[:, :-1]
    fringe2 &= ~visited & ~fringe

    # Softly remove lingering magenta halo on fringe
    spill = fringe & (magenta_score > 30.0)
    alpha = np.where(spill, np.clip((115.0 - magenta_score) / 85.0, 0.0, 1.0) * 255.0, alpha)

    # Clamp magenta spill on both fringe rings (pull R and B down toward G when magenta-biased)
    despill_mask = (fringe | fringe2) & (magenta_score > 15.0)
    r_clean = np.where(despill_mask, np.minimum(r, g + np.maximum(0.0, r - b) * 0.5 + 12.0), r)
    b_clean = np.where(despill_mask, np.minimum(b, g + np.maximum(0.0, b - r) * 0.5 + 12.0), b)

    # Also clean enclosed bright-magenta holes (e.g., inside torn capes, bowstring, or chain gaps)
    inner_hole = (~visited) & (magenta_score > 75.0) & (dist < 175.0)
    alpha = np.where(inner_hole, 0.0, alpha)

    # Despill pixels bordering cleared inner holes as well
    hole_fringe = np.zeros((h, w), dtype=bool)
    hole_fringe[:-1, :] |= inner_hole[1:, :]
    hole_fringe[1:, :] |= inner_hole[:-1, :]
    hole_fringe[:, :-1] |= inner_hole[:, 1:]
    hole_fringe[:, 1:] |= inner_hole[:, :-1]
    hole_fringe &= ~visited & ~inner_hole
    despill_hole = hole_fringe & (magenta_score > 20.0)
    r_clean = np.where(despill_hole, np.minimum(r_clean, g + 14.0), r_clean)
    b_clean = np.where(despill_hole, np.minimum(b_clean, g + 14.0), b_clean)

    out = np.stack(
        [
            np.clip(r_clean, 0, 255),
            np.clip(g, 0, 255),
            np.clip(b_clean, 0, 255),
            np.clip(alpha, 0, 255),
        ],
        axis=-1,
    ).astype(np.uint8)
    return Image.fromarray(out, mode="RGBA")


def trim_and_resize(img: Image.Image, max_height: int, pad: int = 10) -> Image.Image:
    alpha = np.array(img)[..., 3]
    ys, xs = np.where(alpha > 16)
    if len(xs) == 0 or len(ys) == 0:
        return img
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    cropped = img.crop((x0, y0, x1, y1))

    cw, ch = cropped.size
    scale = min(max_height / max(ch, 1), max_height / max(cw, 1))
    nw, nh = max(1, int(round(cw * scale))), max(1, int(round(ch * scale)))
    resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (nw + pad * 2, nh + pad * 2), (0, 0, 0, 0))
    canvas.paste(resized, (pad, pad))
    return canvas


def main() -> None:
    SPRITES_OUT.mkdir(parents=True, exist_ok=True)
    PROPS_OUT.mkdir(parents=True, exist_ok=True)
    ART_OUT.mkdir(parents=True, exist_ok=True)

    for name in SPRITE_FILES:
        src = RAW_DIR / f"{name}.jpg"
        if not src.exists():
            print(f"[SKIP] Missing {src}")
            continue
        img = Image.open(src)
        cut = remove_magenta_bg(img)
        target_h = 340 if name.startswith("boss_") else 280
        final = trim_and_resize(cut, max_height=target_h, pad=8)
        dst = SPRITES_OUT / f"{name}.png"
        final.save(dst, optimize=True)
        print(f"[OK] {dst.relative_to(REPO_ROOT)} ({final.size[0]}x{final.size[1]})")

    for name in PROP_FILES:
        src = RAW_DIR / f"{name}.jpg"
        if not src.exists():
            print(f"[SKIP] Missing {src}")
            continue
        img = Image.open(src)
        cut = remove_magenta_bg(img)
        target_h = 300 if name == "prop_pillar" else 220
        final = trim_and_resize(cut, max_height=target_h, pad=6)
        dst = PROPS_OUT / f"{name}.png"
        final.save(dst, optimize=True)
        print(f"[OK] {dst.relative_to(REPO_ROOT)} ({final.size[0]}x{final.size[1]})")

    key_art_src = RAW_DIR / "title_key_art.jpg"
    if key_art_src.exists():
        img = Image.open(key_art_src).convert("RGB")
        dst = ART_OUT / "title_key_art.jpg"
        img.save(dst, quality=88, optimize=True)
        print(f"[OK] {dst.relative_to(REPO_ROOT)} ({img.size[0]}x{img.size[1]})")


if __name__ == "__main__":
    main()
