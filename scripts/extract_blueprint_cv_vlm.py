#!/usr/bin/env python3
"""
TonePick Local VLM (Ollama qwen2.5vl) + OpenCV Hybrid Guitar Blueprint Extractor.

Generates docs/CONTRACT.md Section 3.5 (`mm_top_down_v2`, right-handed front-view:
body LEFT X=0 .. headstock RIGHT X=totalLength, bass/upper-horn TOP Y=0 ..
treble/knobs BOTTOM Y=bodyWidth) compliant `blueprintSpec` entries from publicly
accessible front-view guitar product images, with strict honest filtering.

Usage:
  PYTHONDONTWRITEBYTECODE=1 /Users/BDH/orca/.venv-tonepick-cv/bin/python \
      scripts/extract_blueprint_cv_vlm.py \
      --ids prs-se-custom24-quilt,yamaha-revstar-rss20 \
      --model qwen2.5vl:7b \
      --preview-dir /tmp/tonepick_bp_previews \
      --skip-report /tmp/tonepick_bp_batch_skip.json \
      --write
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import TYPE_CHECKING, Any, Dict, List, Optional, Tuple

if TYPE_CHECKING:
    import cv2
    import numpy as np
    from PIL import Image, ImageDraw

cv2: Any = None
np: Any = None
Image: Any = None
ImageDraw: Any = None

DEFAULT_VENV_PYTHON = "/Users/BDH/orca/.venv-tonepick-cv/bin/python"
REEXEC_GUARD_ENV = "_TONEPICK_CV_REEXEC"


def ensure_cv_runtime() -> None:
    """Lazy-import cv2/numpy/PIL; auto-reexec via external CV venv if missing."""
    global cv2, np, Image, ImageDraw
    if cv2 is not None and np is not None and Image is not None and ImageDraw is not None:
        return
    try:
        import cv2 as _cv2
        import numpy as _np
        from PIL import Image as _Image, ImageDraw as _ImageDraw

        cv2 = _cv2
        np = _np
        Image = _Image
        ImageDraw = _ImageDraw
        return
    except ImportError as exc:
        if os.environ.get(REEXEC_GUARD_ENV) != "1":
            candidates: List[str] = []
            env_py = os.environ.get("TONEPICK_CV_PYTHON", "").strip()
            if env_py:
                candidates.append(env_py)
            if DEFAULT_VENV_PYTHON not in candidates:
                candidates.append(DEFAULT_VENV_PYTHON)

            cur_abs = os.path.abspath(sys.executable)
            for cand in candidates:
                cand_abs = os.path.abspath(cand)
                if cand_abs == cur_abs:
                    continue
                if os.path.isfile(cand_abs) and os.access(cand_abs, os.X_OK):
                    print(
                        f"[tonepick] Missing CV/PIL dependency ({exc}) in {sys.executable}; "
                        f"re-executing via {cand_abs}",
                        file=sys.stderr,
                        flush=True,
                    )
                    os.environ[REEXEC_GUARD_ENV] = "1"
                    os.environ.setdefault("PYTHONDONTWRITEBYTECODE", "1")
                    os.execv(cand_abs, [cand_abs, *sys.argv])

        print(
            "[tonepick] ERROR: Required CV/image packages (cv2, numpy, Pillow) are not available.\n"
            f"  Current Python : {sys.executable}\n"
            f"  ImportError    : {exc}\n"
            f"  TONEPICK_CV_PYTHON : {os.environ.get('TONEPICK_CV_PYTHON') or '(unset)'}\n"
            f"  Default venv   : {DEFAULT_VENV_PYTHON}\n"
            "  Fix: set TONEPICK_CV_PYTHON=/path/to/venv/bin/python or install "
            "'opencv-python-headless numpy Pillow' into an external venv outside the repository.",
            file=sys.stderr,
            flush=True,
        )
        sys.exit(2)

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "backend" / "data"
BLUEPRINTS_PATH = DATA_DIR / "blueprints.official.json"

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)

VALID_HEADSTOCK_STYLES = {"6-in-line-stepped", "3+3-angled", "6-in-line-angled"}
VALID_BRIDGE_TYPES = {
    "2-point-tremolo",
    "vintage-tremolo",
    "tune-o-matic",
    "tele-ashtray",
    "jazzmaster-tremolo",
    "acoustic-saddle",
}

VLM_PROMPT = """You are an expert guitar luthier and computer-vision quality inspector.
Analyze this guitar product image and return ONLY a valid JSON object (no markdown, no explanation) with this exact schema:
{
  "isCleanFrontView": boolean,
  "rejectReason": string,
  "isFullGuitar": boolean,
  "hasHeadstock": boolean,
  "orientation": "horizontal_head_right" | "horizontal_head_left" | "vertical_head_top" | "vertical_head_bottom" | "diagonal",
  "stringCount": integer,
  "isLeftHanded": boolean,
  "guitarType": "electric" | "acoustic",
  "headstockStyle": "6-in-line-stepped" | "3+3-angled" | "6-in-line-angled",
  "pickupSlots": [
    {"slot": "neck" | "middle" | "bridge" | "soundhole", "type": "single" | "humbucker" | "p90" | "soundhole", "tilted": boolean}
  ],
  "hasPickguard": boolean,
  "bridgeType": "2-point-tremolo" | "vintage-tremolo" | "tune-o-matic" | "tele-ashtray" | "jazzmaster-tremolo" | "acoustic-saddle",
  "controlsEstimate": {
    "volumes": integer,
    "tones": integer,
    "switches": integer,
    "switchLocation": "lower_bout" | "upper_bout" | "none"
  },
  "hasCutaway": boolean,
  "confidence": number
}

Strict rules for isCleanFrontView:
- Set isCleanFrontView=true ONLY if the ENTIRE guitar (from headstock tip to body bottom) is photographed straight-on from the front (flat 2D orthographic-like front view), aligned cleanly horizontally or vertically (not diagonal), on a clean plain/transparent studio background, with no hands, no stand blocking the body, no dramatic 3/4 perspective angle, and no back-of-guitar view.
- Set isCleanFrontView=false if the image is a 3/4 angle shot, side view, back view, cropped body/close-up, diagonal (>15 deg), multiple guitars, lifestyle/cluttered background, or missing headstock. Explain briefly in rejectReason.
- Count pickups carefully: HH guitars have EXACTLY 2 pickupSlots (neck, bridge), NEVER invent a middle pickup. SSS/HSS/HSH guitars have 3 pickupSlots (neck, middle, bridge).
- Headstock style definitions:
  - "6-in-line-stepped": 6 tuning pegs on one side, rounded/stepped Fender Strat/Tele/Ibanez AZ/Suhr/Sire style.
  - "6-in-line-angled": 6 tuning pegs on one side, pointed/sharp angled Jackson/ESP/LTD/Ibanez RG/Charvel/Schecter style.
  - "3+3-angled": 3 tuning pegs on top and 3 on bottom (Gibson/Epiphone/PRS/Yamaha Revstar/Gretsch/Martin/Taylor/Guild/Orangewood/Cort acoustic/Furch/Lowden/Cordoba/classical).
- For acoustic guitars, pickupSlots should be [{"slot":"soundhole","type":"soundhole","tilted":false}] and bridgeType="acoustic-saddle".
"""


def norm_key(s: Any) -> str:
    return re.sub(r"[^a-z0-9가-힣]+", "", str(s or "").lower())


def fret_distance_mm(scale_mm: float, fret_n: float) -> float:
    return scale_mm - scale_mm / (2.0 ** (fret_n / 12.0))


def inverse_fret_from_dist(scale_mm: float, dist_mm: float) -> float:
    if dist_mm <= 0 or dist_mm >= scale_mm * 0.95:
        return 16.0
    return -12.0 * math.log2(1.0 - dist_mm / scale_mm)


def load_catalog_records() -> List[Dict[str, Any]]:
    """Load guitars following Store.java priority (guitars.json > official > catalog)."""
    rank_map = {"": 0, "official": 1}
    all_recs: List[Dict[str, Any]] = []
    ordered_files = ["guitars.json"]
    official_files = sorted(
        f.name for f in DATA_DIR.iterdir() if f.is_file() and re.match(r"^guitars\.official.*\.json$", f.name)
    )
    ordered_files.extend(official_files)
    if (DATA_DIR / "guitars.catalog.json").exists():
        ordered_files.append("guitars.catalog.json")

    for fname in ordered_files:
        p = DATA_DIR / fname
        if not p.exists():
            continue
        arr = json.loads(p.read_text(encoding="utf-8"))
        for r in arr:
            if isinstance(r, dict) and r.get("id"):
                rec = dict(r)
                rec["__file"] = fname
                all_recs.append(rec)

    best: Dict[str, Dict[str, Any]] = {}
    for rec in all_recs:
        key = norm_key(rec.get("brand")) + "|" + norm_key(rec.get("model"))
        st = str(rec.get("dataStatus") or "")
        r_rank = rank_map.get(st, 2)
        cur = best.get(key)
        if cur is None or r_rank < rank_map.get(str(cur.get("dataStatus") or ""), 2):
            best[key] = rec
    return list(best.values())


def load_existing_blueprints() -> List[Dict[str, Any]]:
    if not BLUEPRINTS_PATH.exists():
        return []
    return json.loads(BLUEPRINTS_PATH.read_text(encoding="utf-8"))


def is_unsupported_variant(rec: Dict[str, Any]) -> Optional[str]:
    text = f"{rec.get('brand', '')} {rec.get('model', '')} {rec.get('bodyShape', '')}".lower()
    if re.search(r"\b(left[\s\-]?handed|lefty|lh|왼손)\b", text):
        return "unsupported_left_handed"
    if re.search(r"\b(7[\s\-]?string|8[\s\-]?string|12[\s\-]?string|9[\s\-]?string|baritone|bass|ukulele|mandolin|banjo)\b", text):
        return "unsupported_non_6_string"
    if re.search(r"\b(headless|boden|strandberg|multiscale|multi-scale|fanned)\b", text):
        return "unsupported_headless_or_multiscale"
    img = str(rec.get("imageUrl") or "").lower()
    if re.search(r"(_back_|_rl\.|back-view|side-new)", img):
        return "image_url_not_front_view"
    return None


def download_image(url: str, timeout: int = 18) -> Tuple[Optional[Image.Image], Optional[str]]:
    if not url or not url.startswith("https://"):
        return None, "invalid_https_url"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = getattr(resp, "status", 200)
            if status in (401, 403, 429):
                return None, f"download_blocked_http_{status}"
            if status < 200 or status >= 400:
                return None, f"download_http_{status}"
            ctype = (resp.headers.get("Content-Type") or "").lower()
            raw = resp.read(25 * 1024 * 1024)
            if not raw:
                return None, "download_empty_body"
            if ctype and not ctype.startswith("image/") and "octet-stream" not in ctype:
                return None, f"not_an_image:{ctype[:40]}"
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 429):
            return None, f"download_blocked_http_{e.code}"
        return None, f"download_http_{e.code}"
    except Exception as e:
        return None, f"download_error:{type(e).__name__}"

    try:
        im = Image.open(io.BytesIO(raw))
        im.load()
        if max(im.size) < 350 or min(im.size) < 120:
            return None, f"low_resolution:{im.size[0]}x{im.size[1]}"
        return im, None
    except Exception as e:
        return None, f"image_decode_error:{type(e).__name__}"


def prepare_vlm_image_b64(im: Image.Image, max_side: int = 896) -> str:
    rgba = im.convert("RGBA")
    bg = Image.new("RGBA", rgba.size, (214, 219, 226, 255))
    comp = Image.alpha_composite(bg, rgba).convert("RGB")
    w, h = comp.size
    if max(w, h) > max_side:
        scale = max_side / float(max(w, h))
        comp = comp.resize((max(1, int(round(w * scale))), max(1, int(round(h * scale)))), Image.LANCZOS)
    buf = io.BytesIO()
    comp.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def analyze_image_with_vlm(
    im: Image.Image,
    rec: Dict[str, Any],
    ollama_url: str,
    model_name: str,
    timeout: int = 120,
) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    b64 = prepare_vlm_image_b64(im)
    hint = (
        f"\nCatalog context (verify visually against image, do NOT override visual flaws): "
        f"brand={rec.get('brand', '')}, model={rec.get('model', '')}, "
        f"guitarType={rec.get('guitarType', '')}, bodyShape={rec.get('bodyShape', '')}, "
        f"pickupConfig={rec.get('pickupConfig', '')}, bridgeType={rec.get('bridgeType', '')}."
    )
    payload = {
        "model": model_name,
        "prompt": VLM_PROMPT + hint,
        "images": [b64],
        "format": "json",
        "stream": False,
        "options": {"temperature": 0.1, "num_predict": 512},
    }
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        f"{ollama_url.rstrip('/')}/api/generate",
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        return None, f"vlm_request_error:{type(e).__name__}:{e}"

    text = str(body.get("response") or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", text).strip()
    try:
        parsed = json.loads(text)
        if not isinstance(parsed, dict):
            return None, "vlm_non_object_json"
        return parsed, None
    except Exception as e:
        return None, f"vlm_json_parse_error:{e}"


# ---------------------------------------------------------------------------
# OpenCV Segmentation & Right-Handed mm_top_down_v2 Orientation (NO MIRRORING)
# ---------------------------------------------------------------------------

def keep_largest_component_filled(mask: np.ndarray) -> np.ndarray:
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    if num_labels <= 1:
        return mask
    largest_idx = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    clean = (labels == largest_idx).astype(np.uint8) * 255
    contours, _ = cv2.findContours(clean, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return clean
    filled = np.zeros_like(clean)
    cv2.drawContours(filled, [max(contours, key=cv2.contourArea)], -1, 255, thickness=cv2.FILLED)
    return filled


def extract_foreground_mask(im: Image.Image) -> Tuple[Optional[np.ndarray], Optional[np.ndarray], str, Optional[str]]:
    """
    Returns (rgb_np, mask_uint8_255, segmentation_mode, error_reason).
    Supports transparent alpha PNG/WEBP and uniform solid studio backgrounds.
    """
    rgba = np.array(im.convert("RGBA"))
    h, w = rgba.shape[:2]
    alpha = rgba[:, :, 3]

    corners_alpha = np.concatenate([
        alpha[:10, :10].ravel(),
        alpha[:10, -10:].ravel(),
        alpha[-10:, :10].ravel(),
        alpha[-10:, -10:].ravel(),
    ])
    if np.median(corners_alpha) < 200 and np.min(alpha) < 40:
        mask = (alpha > 32).astype(np.uint8) * 255
        fg_ratio = float(np.count_nonzero(mask)) / float(h * w)
        if 0.03 <= fg_ratio <= 0.92:
            a_f = alpha.astype(np.float32)[:, :, None] / 255.0
            rgb = (rgba[:, :, :3].astype(np.float32) * a_f + 255.0 * (1.0 - a_f)).astype(np.uint8)
            mask = keep_largest_component_filled(mask)
            return rgb, mask, "alpha", None

    rgb = rgba[:, :, :3].copy()
    ps = max(6, min(18, min(h, w) // 25))
    corner_patches = np.vstack([
        rgb[:ps, :ps].reshape(-1, 3),
        rgb[:ps, -ps:].reshape(-1, 3),
        rgb[-ps:, :ps].reshape(-1, 3),
        rgb[-ps:, -ps:].reshape(-1, 3),
    ])
    bg_rgb = np.median(corner_patches, axis=0)
    corner_std = float(np.mean(np.std(corner_patches, axis=0)))
    if corner_std > 24.0:
        return None, None, "solid", f"cv_non_uniform_background:std={corner_std:.1f}"

    border_pixels = np.vstack([rgb[0, :], rgb[-1, :], rgb[:, 0], rgb[:, -1]])
    border_dist = np.linalg.norm(border_pixels.astype(np.float32) - bg_rgb.astype(np.float32), axis=1)
    if float(np.percentile(border_dist, 75)) > 35.0:
        return None, None, "solid", "cv_cluttered_border"

    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    bg_lab = cv2.cvtColor(np.uint8([[bg_rgb]]), cv2.COLOR_RGB2LAB)[0, 0].astype(np.float32)
    diff_lab = np.linalg.norm(lab - bg_lab[None, None, :], axis=2)

    thresh = max(11.0, min(24.0, corner_std * 2.5 + 10.5))
    bg_candidate = (diff_lab < thresh).astype(np.uint8)

    ff_mask = np.zeros((h + 2, w + 2), np.uint8)
    visited = bg_candidate.copy()
    seeds = []
    for x in range(0, w, 2):
        if visited[0, x] == 1:
            seeds.append((x, 0))
        if visited[h - 1, x] == 1:
            seeds.append((x, h - 1))
    for y in range(0, h, 2):
        if visited[y, 0] == 1:
            seeds.append((0, y))
        if visited[y, w - 1] == 1:
            seeds.append((w - 1, y))

    for sx, sy in seeds:
        if visited[sy, sx] == 1:
            cv2.floodFill(visited, ff_mask, (sx, sy), 2)

    fg_mask = (visited != 2).astype(np.uint8) * 255
    fg_mask = keep_largest_component_filled(fg_mask)
    fg_ratio = float(np.count_nonzero(fg_mask)) / float(h * w)
    if fg_ratio < 0.03 or fg_ratio > 0.88:
        return None, None, "solid", f"cv_invalid_fg_ratio:{fg_ratio:.3f}"

    # Reject low-contrast solid-bg masks (e.g. white guitar on white JPG where flood-fill bleeds into horns)
    fg_pixels_lab = lab[fg_mask > 0]
    if len(fg_pixels_lab) > 0:
        fg_dist_med = float(np.median(np.linalg.norm(fg_pixels_lab - bg_lab[None, :], axis=1)))
        if fg_dist_med < 18.0:
            return None, None, "solid", f"cv_low_contrast_fg_bg:dE={fg_dist_med:.1f}"

    return rgb, fg_mask, "solid", None


def normalize_orientation_to_mm_top_down_v2(
    rgb: np.ndarray, mask: np.ndarray
) -> Tuple[Optional[np.ndarray], Optional[np.ndarray], Optional[str]]:
    """
    Normalizes any straight-on front photo of a right-handed guitar to mm_top_down_v2
    using RIGID ROTATION ONLY (NO cv2.flip / NO mirroring!):
      - Horizontal (Body=LEFT, Head=RIGHT, Bass=TOP, Treble=BOTTOM): keep as-is
      - Horizontal upside-down (Head=LEFT, Body=RIGHT): ROTATE_180
      - Vertical upright (Head=TOP, Body=BOTTOM, Bass=LEFT, Treble=RIGHT): ROTATE_90_CLOCKWISE
      - Vertical inverted (Body=TOP, Head=BOTTOM): ROTATE_90_COUNTERCLOCKWISE
    Result: Body LEFT (X=0), Headstock RIGHT (X=W), Bass/Upper Horn TOP (Y=0), Treble/Knobs BOTTOM (Y=H).
    """
    ys, xs = np.where(mask > 0)
    if len(xs) < 500:
        return None, None, "cv_empty_mask"

    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    bw, bh = x1 - x0, y1 - y0
    long_s, short_s = max(bw, bh), max(1, min(bw, bh))
    aspect = long_s / float(short_s)
    if aspect < 1.85 or aspect > 4.45:
        return None, None, f"cv_invalid_aspect_ratio:{aspect:.2f}"

    # Check for heavy edge cropping (flat cut along edge > 25% of short side)
    ih, iw = mask.shape[:2]
    top_touch = int(np.count_nonzero(mask[0, :]))
    bot_touch = int(np.count_nonzero(mask[ih - 1, :]))
    left_touch = int(np.count_nonzero(mask[:, 0]))
    right_touch = int(np.count_nonzero(mask[:, iw - 1]))
    if max(top_touch, bot_touch, left_touch, right_touch) > short_s * 0.25:
        return None, None, "cv_cropped_at_image_edge"

    pad = max(16, int(round(long_s * 0.04)))
    crop_rgb = cv2.copyMakeBorder(rgb[y0:y1, x0:x1], pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=(255, 255, 255))
    crop_mask = cv2.copyMakeBorder(mask[y0:y1, x0:x1], pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=0)

    # Step 1: Rotate vertical images 90° CLOCKWISE (if Head=TOP) or 90° CCW (if Head=BOTTOM)
    if bh > bw:
        ys_v, _ = np.where(crop_mask > 0)
        vy0, vy1 = int(ys_v.min()), int(ys_v.max())
        vspan = max(1, vy1 - vy0)
        top_area = int(np.count_nonzero(crop_mask[vy0 : vy0 + int(vspan * 0.32), :]))
        bot_area = int(np.count_nonzero(crop_mask[vy0 + int(vspan * 0.68) : vy1 + 1, :]))
        if bot_area >= top_area:
            # Standard upright: Head=TOP, Body=BOTTOM -> 90° CLOCKWISE puts Body=LEFT, Head=RIGHT, Bass=TOP
            crop_rgb = cv2.rotate(crop_rgb, cv2.ROTATE_90_CLOCKWISE)
            crop_mask = cv2.rotate(crop_mask, cv2.ROTATE_90_CLOCKWISE)
        else:
            # Inverted vertical: Body=TOP, Head=BOTTOM -> 90° CCW puts Body=LEFT, Head=RIGHT, Bass=TOP
            crop_rgb = cv2.rotate(crop_rgb, cv2.ROTATE_90_COUNTERCLOCKWISE)
            crop_mask = cv2.rotate(crop_mask, cv2.ROTATE_90_COUNTERCLOCKWISE)
    else:
        # Horizontal: ensure Body=LEFT, Head=RIGHT (rotate 180° only if Body is on RIGHT; NEVER mirror!)
        _, xs_h = np.where(crop_mask > 0)
        lx0, lx1 = int(xs_h.min()), int(xs_h.max())
        hspan = max(1, lx1 - lx0)
        left_area = int(np.count_nonzero(crop_mask[:, lx0 : lx0 + int(hspan * 0.32)]))
        right_area = int(np.count_nonzero(crop_mask[:, lx0 + int(hspan * 0.68) : lx1 + 1]))
        if right_area > left_area * 1.15:
            crop_rgb = cv2.rotate(crop_rgb, cv2.ROTATE_180)
            crop_mask = cv2.rotate(crop_mask, cv2.ROTATE_180)

    # Step 2: Fine deskew using the neck axis (now on the RIGHT half: 52%..78% of width)
    ys, xs = np.where(crop_mask > 0)
    lx0, lx1 = int(xs.min()), int(xs.max())
    ly0, ly1 = int(ys.min()), int(ys.max())
    gw = max(1, lx1 - lx0)
    gh = max(1, ly1 - ly0)

    neck_xs = []
    neck_mids = []
    for x in range(lx0 + int(gw * 0.52), lx0 + int(gw * 0.78)):
        col = np.where(crop_mask[:, x] > 0)[0]
        if len(col) == 0:
            continue
        col_span = int(col[-1] - col[0])
        if col_span < gh * 0.24:
            if (col[-1] - col[0] + 1) - len(col) <= 2:
                neck_xs.append(float(x))
                neck_mids.append(0.5 * (float(col[0]) + float(col[-1])))

    if len(neck_xs) < max(12, int(gw * 0.10)):
        return None, None, "cv_neck_not_detected"

    pts = np.column_stack([neck_xs, neck_mids]).astype(np.float32)
    vx, vy, _, _ = cv2.fitLine(pts, cv2.DIST_HUBER, 0, 0.01, 0.01)
    angle_deg = math.degrees(math.atan2(float(vy[0]), float(vx[0])))
    if abs(angle_deg) > 10.0:
        return None, None, f"cv_excessive_tilt:{angle_deg:.1f}deg"

    if abs(angle_deg) >= 0.25:
        ch, cw = crop_mask.shape[:2]
        M = cv2.getRotationMatrix2D((cw / 2.0, ch / 2.0), angle_deg, 1.0)
        crop_rgb = cv2.warpAffine(crop_rgb, M, (cw, ch), flags=cv2.INTER_LINEAR, borderValue=(255, 255, 255))
        crop_mask = cv2.warpAffine(crop_mask, M, (cw, ch), flags=cv2.INTER_NEAREST, borderValue=0)
        crop_mask = keep_largest_component_filled(crop_mask)

    ys, xs = np.where(crop_mask > 0)
    if len(xs) < 500:
        return None, None, "cv_empty_after_deskew"
    fx0, fx1 = int(xs.min()), int(xs.max()) + 1
    fy0, fy1 = int(ys.min()), int(ys.max()) + 1
    final_rgb = crop_rgb[fy0:fy1, fx0:fx1]
    final_mask = crop_mask[fy0:fy1, fx0:fx1]

    fw, fh = final_mask.shape[1], final_mask.shape[0]
    final_aspect = fw / float(max(1, fh))
    if final_aspect < 1.85 or final_aspect > 4.35:
        return None, None, f"cv_post_deskew_aspect:{final_aspect:.2f}"

    return final_rgb, final_mask, None


def parse_scale_mm(rec: Dict[str, Any], guitar_type: str) -> float:
    if isinstance(rec.get("scaleMm"), (int, float)) and 550 <= float(rec["scaleMm"]) <= 762:
        return float(rec["scaleMm"])
    s = str(rec.get("scaleLength") or "")
    m_mm = re.search(r"(\d{3}(?:\.\d+)?)\s*mm", s, re.I)
    if m_mm:
        val = float(m_mm.group(1))
        if 550 <= val <= 762:
            return round(val, 1)
    m_in = re.search(r"(2[2-7](?:\.\d+)?)\s*(?:\"|in)", s, re.I)
    if m_in:
        val = float(m_in.group(1)) * 25.4
        if 550 <= val <= 762:
            return round(val)
    brand_model = f"{rec.get('brand', '')} {rec.get('model', '')}".lower()
    if guitar_type == "acoustic":
        if rec.get("acousticSubtype") == "classical" or "classical" in brand_model or "cordoba" in brand_model:
            return 650.0
        if "gibson" in brand_model or "epiphone" in brand_model:
            return 629.0
        if "martin" in brand_model:
            if re.search(r"\b(0-|00-|000-)\b", brand_model):
                return 632.0
            return 645.0
        return 648.0
    if any(k in brand_model for k in ("gibson", "epiphone", "revstar", "les paul", "sg", "es-335", "ec-1000", "eclipse")):
        return 628.0
    if "prs" in brand_model and "silver sky" not in brand_model:
        return 635.0
    if "gretsch" in brand_model:
        return 625.0
    if "rickenbacker" in brand_model:
        return 629.0
    return 648.0


def parse_frets(rec: Dict[str, Any], guitar_type: str) -> int:
    s = str(rec.get("frets") or "")
    m = re.match(r"^\s*(\d+)", s)
    if m:
        v = int(m.group(1))
        if 12 <= v <= 30:
            return v
    if guitar_type == "acoustic":
        if rec.get("acousticSubtype") == "classical":
            return 19
        return 20
    brand_model = f"{rec.get('brand', '')} {rec.get('model', '')}".lower()
    if any(k in brand_model for k in ("24", "dinky", "horizon", "rg", "az24", "custom 24", "ec-1000", "hellraiser", "omen", "majesty", "dk24", "rhoads", "king v")):
        return 24
    return 22


def parse_nut_width(rec: Dict[str, Any], guitar_type: str) -> float:
    s = str(rec.get("nutWidth") or "")
    m_mm = re.search(r"(\d{2}(?:\.\d+)?)\s*mm", s, re.I)
    if m_mm:
        v = float(m_mm.group(1))
        if 38 <= v <= 60:
            return round(v, 1)
    if guitar_type == "acoustic":
        if rec.get("acousticSubtype") == "classical":
            return 52.0
        return 44.0
    brand_model = f"{rec.get('brand', '')} {rec.get('model', '')}".lower()
    if any(k in brand_model for k in ("gibson", "epiphone", "prs", "gretsch")):
        return 43.0
    if any(k in brand_model for k in ("ibanez", "esp", "ltd", "jackson", "charvel", "schecter")):
        return 42.0
    return 42.8


def estimate_body_thickness(rec: Dict[str, Any], guitar_type: str) -> float:
    text = f"{rec.get('brand', '')} {rec.get('model', '')} {rec.get('bodyShape', '')}".lower()
    if guitar_type == "acoustic":
        if rec.get("acousticSubtype") == "classical":
            return 98.0
        if any(k in text for k in ("parlor", "concert", "0-", "00-", "000-", "om")):
            return 102.0
        if any(k in text for k in ("grand auditorium", "ga", "cutaway", "ce", "110", "112", "214")):
            return 112.0
        return 116.0
    if any(k in text for k in ("hollow", "g5420", "g5422", "af55", "archtop")):
        return 70.0
    if any(k in text for k in ("semi-hollow", "es-335", "dg-335", "335", "thin-line")):
        return 44.5
    if any(k in text for k in ("les paul", "single cut", "ec-1000", "eclipse", "nlc")):
        return 50.8
    if any(k in text for k in ("sg", "s-series", "majesty", "sabre")):
        return 38.0
    return 44.5


def detect_landmarks_and_calibrate_v2(
    rgb: np.ndarray,
    mask: np.ndarray,
    rec: Dict[str, Any],
    vlm: Dict[str, Any],
    guitar_type: str,
) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """
    Detects neck centerline, nut X (on RIGHT), body bounds (on LEFT), neck heel,
    and calibrates mm_per_px in mm_top_down_v2.
    """
    h, w = mask.shape[:2]

    y_top = np.full(w, -1, dtype=np.int32)
    y_bot = np.full(w, -1, dtype=np.int32)
    span = np.zeros(w, dtype=np.int32)
    runs = np.zeros(w, dtype=np.int32)

    for x in range(w):
        col = mask[:, x]
        nz = np.where(col > 0)[0]
        if len(nz) == 0:
            continue
        y_top[x] = int(nz[0])
        y_bot[x] = int(nz[-1])
        span[x] = int(nz[-1] - nz[0] + 1)
        diffs = np.diff(nz)
        runs[x] = 1 + int(np.count_nonzero(diffs > 2))

    # Body region max vertical span (LEFT 50%)
    body_half_spans = span[: int(w * 0.50)]
    max_body_h_px = int(body_half_spans.max()) if len(body_half_spans) else h
    if max_body_h_px < h * 0.65:
        return None, "cv_body_height_anomaly"

    # Isolate neck columns in RIGHT-middle [0.51*W, 0.78*W]
    neck_cols = [
        x
        for x in range(int(w * 0.51), int(w * 0.78))
        if runs[x] == 1 and 0 < span[x] < max_body_h_px * 0.25
    ]
    if len(neck_cols) < max(10, int(w * 0.10)):
        return None, "cv_insufficient_neck_columns"

    neck_mids = np.array([0.5 * (y_top[x] + y_bot[x]) for x in neck_cols], dtype=np.float64)
    cy_px = float(np.median(neck_mids))

    # Linear fit to neck width w_neck(x) — tapers down slightly moving rightward toward nut
    neck_x_arr = np.array(neck_cols, dtype=np.float64)
    neck_w_arr = np.array([span[x] for x in neck_cols], dtype=np.float64)
    slope_w, _ = np.polyfit(neck_x_arr, neck_w_arr, 1)
    slope_w = max(-0.08, min(0.0, float(slope_w)))
    med_neck_x = float(np.median(neck_x_arr))
    med_neck_w = float(np.median(neck_w_arr))

    def neck_w_at_px(x_val: float) -> float:
        return max(med_neck_w * 0.72, med_neck_w + slope_w * (x_val - med_neck_x))

    # Detect nut X: scan RIGHTWARD from clean neck toward headstock [0.73*W .. 0.89*W]
    lo_nut = max(int(w * 0.73), min(neck_cols))
    hi_nut = int(w * 0.89)
    if hi_nut <= lo_nut + 4:
        return None, "cv_invalid_nut_window"

    ref_neck_w = float(np.percentile(neck_w_arr[-max(5, len(neck_w_arr) // 3) :], 25))
    x_nut_px = None
    for x in range(lo_nut, hi_nut):
        if span[x] > ref_neck_w * 1.18 or runs[x] > 1:
            x_nut_px = x - 1
            break
    if x_nut_px is None:
        sub = span[lo_nut:hi_nut]
        pos = np.where(sub > 0)[0]
        if len(pos) == 0:
            return None, "cv_nut_not_found"
        x_nut_px = lo_nut + int(pos[int(np.argmin(sub[pos]))])

    # Refine x_nut_px using vertical Sobel gradient slightly LEFT of silhouette widening (avoiding truss-rod plug in headstock)
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    nut_half_h = max(4, int(ref_neck_w * 0.42))
    ny0 = max(0, int(round(cy_px - nut_half_h)))
    ny1 = min(h, int(round(cy_px + nut_half_h)))
    win_l = max(lo_nut, x_nut_px - int(w * 0.028))
    win_r = min(hi_nut, x_nut_px + int(w * 0.006))
    if win_r > win_l + 4 and ny1 > ny0 + 3:
        strip = gray[ny0:ny1, win_l:win_r]
        gx = np.abs(cv2.Sobel(strip, cv2.CV_32F, 1, 0, ksize=3)).mean(axis=0)
        cand_xs = np.arange(win_l, win_r)
        target_x = x_nut_px - w * 0.005
        prior = np.exp(-0.5 * ((cand_xs - target_x) / max(3.0, w * 0.012)) ** 2)
        best_idx = int(np.argmax(gx * (0.40 + 0.60 * prior)))
        if gx[best_idx] > float(np.median(gx)) * 1.35:
            x_nut_px = int(cand_xs[best_idx])

    head_ratio = (w - x_nut_px) / float(w)
    if head_ratio < 0.10 or head_ratio > 0.255:
        return None, f"cv_head_ratio_out_of_range:{head_ratio:.3f}"

    # Body rightmost edge & neck pocket detection (scan LEFTWARD from 0.64*W down to 0.22*W)
    x_body_end_px = None
    for x in range(int(w * 0.64), int(w * 0.22), -1):
        if span[x] == 0:
            continue
        nw = neck_w_at_px(x)
        if (cy_px - y_top[x]) > nw * 0.5 + max_body_h_px * 0.055 or (y_bot[x] - cy_px) > nw * 0.5 + max_body_h_px * 0.055:
            x_body_end_px = x
            break
    if x_body_end_px is None:
        return None, "cv_body_end_not_found"

    # Find upper & lower cutaway pockets scanning LEFTWARD from x_body_end_px
    x_upper_pocket = x_body_end_px
    x_lower_pocket = x_body_end_px
    seen_upper_body = False
    seen_lower_body = False
    upper_shoulder_x = None
    lower_shoulder_x = None

    for x in range(x_body_end_px, int(w * 0.22), -1):
        nw = neck_w_at_px(x)
        y_nt = max(0, int(round(cy_px - nw * 0.52)))
        y_nb = min(h - 1, int(round(cy_px + nw * 0.52)))
        col = mask[:, x]
        has_above = np.any(col[: max(1, y_nt - 4)] > 0)
        has_below = np.any(col[min(h - 1, y_nb + 4) :] > 0)
        if has_above:
            if not seen_upper_body:
                seen_upper_body = True
                upper_shoulder_x = x
            above_nz = np.where(col[:y_nt] > 0)[0]
            if len(above_nz) > 0:
                gap_exists = np.any(col[above_nz[0] : y_nt] == 0)
                if gap_exists:
                    x_upper_pocket = x - 1
        if has_below:
            if not seen_lower_body:
                seen_lower_body = True
                lower_shoulder_x = x
            below_nz = np.where(col[y_nb:] > 0)[0]
            if len(below_nz) > 0:
                last_b = y_nb + int(below_nz[-1])
                gap_exists = np.any(col[y_nb : last_b + 1] == 0)
                if gap_exists:
                    x_lower_pocket = x - 1

    if upper_shoulder_x is None:
        upper_shoulder_x = x_body_end_px
    if lower_shoulder_x is None:
        lower_shoulder_x = x_body_end_px

    # Neck heel X where body closes around the neck
    x_upper_join = min(upper_shoulder_x, x_upper_pocket)
    x_lower_join = min(lower_shoulder_x, x_lower_pocket)
    if guitar_type == "acoustic":
        x_heel_px = upper_shoulder_x
    else:
        x_heel_px = max(x_upper_join, x_lower_join)
        if abs(x_upper_join - x_lower_join) > w * 0.04:
            x_heel_px = int(round(0.6 * max(x_upper_join, x_lower_join) + 0.4 * min(x_upper_join, x_lower_join)))

    # Body vertical bounds (strictly for x <= x_body_end_px)
    body_mask_zone = mask[:, : x_body_end_px + 1]
    bys, _ = np.where(body_mask_zone > 0)
    y_body_min_px = int(bys.min())
    y_body_max_px = int(bys.max())
    body_h_px = max(1, y_body_max_px - y_body_min_px)

    scale_mm = parse_scale_mm(rec, guitar_type)
    frets = parse_frets(rec, guitar_type)
    nut_width_mm = parse_nut_width(rec, guitar_type)
    neck_width_12f = round(nut_width_mm + (10.0 if guitar_type == "acoustic" else 9.6), 1)
    body_thickness = estimate_body_thickness(rec, guitar_type)

    has_cat_len = isinstance(rec.get("lengthMm"), (int, float)) and 600 <= float(rec["lengthMm"]) <= 1250
    has_cat_wid = isinstance(rec.get("widthMm"), (int, float)) and 200 <= float(rec["widthMm"]) <= 460

    if has_cat_len and has_cat_wid:
        total_length_mm = round(float(rec["lengthMm"]), 1)
        body_width_mm = round(float(rec["widthMm"]), 1)
        mm_per_px_x = total_length_mm / float(w)
        nut_x_mm = round(x_nut_px * mm_per_px_x, 1)
        bridge_x_mm = nut_x_mm - scale_mm
        if bridge_x_mm < 38.0 or not (total_length_mm - 320.0 <= nut_x_mm <= total_length_mm - 50.0):
            return None, f"cv_scale_fit_mismatch:nut={nut_x_mm},scale={scale_mm},len={total_length_mm}"
    else:
        w_nut_px = neck_w_at_px(x_nut_px)
        est_from_nut = nut_width_mm / max(4.0, w_nut_px)

        if guitar_type == "acoustic":
            expected_joint_fret = 12 if rec.get("acousticSubtype") == "classical" else 14
            dist_nut_to_joint_mm = fret_distance_mm(scale_mm, expected_joint_fret)
            dist_nut_to_joint_px = max(10.0, float(x_nut_px - x_heel_px))
            mm_per_px_x = dist_nut_to_joint_mm / dist_nut_to_joint_px
            if not (0.72 <= mm_per_px_x / est_from_nut <= 1.38):
                mm_per_px_x = 0.65 * mm_per_px_x + 0.35 * est_from_nut
        else:
            # Detect bridge vertical edges inside expected bridge band on LEFT [0.10*W, 0.24*W]
            b_lo = int(w * 0.10)
            b_hi = int(w * 0.24)
            by0 = max(0, int(cy_px - max_body_h_px * 0.14))
            by1 = min(h, int(cy_px + max_body_h_px * 0.14))
            b_strip = gray[by0:by1, b_lo:b_hi]
            if b_strip.size > 0:
                gx = np.abs(cv2.Sobel(b_strip, cv2.CV_32F, 1, 0, ksize=3)).mean(axis=0)
                gx_smooth = cv2.GaussianBlur(gx.reshape(1, -1), (1, 9), 0).ravel()
                est_bridge_from_nut = x_nut_px - scale_mm / est_from_nut
                cand_x = np.arange(b_lo, b_hi)
                prior = np.exp(-0.5 * ((cand_x - est_bridge_from_nut) / max(8.0, w * 0.045)) ** 2)
                best_b_idx = int(np.argmax(gx_smooth * (0.25 + 0.75 * prior)))
                x_bridge_px = int(cand_x[best_b_idx])
                mm_per_px_bridge = scale_mm / max(50.0, float(x_nut_px - x_bridge_px))
                if 0.82 <= mm_per_px_bridge / est_from_nut <= 1.22:
                    mm_per_px_x = mm_per_px_bridge
                else:
                    mm_per_px_x = est_from_nut
            else:
                mm_per_px_x = est_from_nut

        total_length_mm = float(round(w * mm_per_px_x))
        body_width_mm = float(round(body_h_px * mm_per_px_x))
        if not (840 <= total_length_mm <= 1190) or not (260 <= body_width_mm <= 465):
            return None, f"cv_calibrated_dims_out_of_range:L={total_length_mm},W={body_width_mm}"
        mm_per_px_x = total_length_mm / float(w)
        nut_x_mm = round(x_nut_px * mm_per_px_x, 1)
        bridge_x_mm = nut_x_mm - scale_mm
        if bridge_x_mm < 42.0 or not (total_length_mm - 320.0 <= nut_x_mm <= total_length_mm - 50.0):
            return None, f"cv_bridge_past_body:nut={nut_x_mm},scale={scale_mm},L={total_length_mm}"

    # Y mapping: map neck centerline cy_px -> body_width_mm / 2, strictly inside [0, body_width_mm]
    top_span_px = max(1.0, cy_px - float(y_body_min_px))
    bot_span_px = max(1.0, float(y_body_max_px) - cy_px)
    max_half_px = max(top_span_px, bot_span_px)
    mm_per_px_y = min((body_width_mm / 2.0) / max_half_px, body_width_mm / float(body_h_px))

    iso_ratio = mm_per_px_y / max(1e-6, mm_per_px_x)
    if iso_ratio < 0.78 or iso_ratio > 1.26:
        return None, f"cv_anisotropic_distortion:{iso_ratio:.2f}"

    # Verify headstock vertical bounds stay inside [0, body_width_mm]
    head_mask_zone = mask[:, min(w - 1, x_nut_px) :]
    hys, _ = np.where(head_mask_zone > 0)
    if len(hys) < 30:
        return None, "cv_headstock_mask_too_small"
    head_top_mm = body_width_mm / 2.0 + (float(hys.min()) - cy_px) * mm_per_px_y
    head_bot_mm = body_width_mm / 2.0 + (float(hys.max()) - cy_px) * mm_per_px_y
    if head_top_mm < 0 or head_bot_mm > body_width_mm:
        return None, "cv_headstock_exceeds_body_width"

    body_length_mm = round(x_body_end_px * mm_per_px_x)
    if body_length_mm < 280 or body_length_mm >= total_length_mm - 200:
        return None, f"cv_invalid_body_length:{body_length_mm}"

    heel_dist_mm = (x_nut_px - x_heel_px) * mm_per_px_x
    raw_joint_fret = inverse_fret_from_dist(scale_mm, heel_dist_mm)
    if guitar_type == "acoustic":
        default_jf = 12 if rec.get("acousticSubtype") == "classical" else 14
        neck_joint_fret = default_jf if abs(raw_joint_fret - default_jf) <= 2.5 else int(round(max(12, min(15, raw_joint_fret))))
    else:
        neck_joint_fret = int(round(max(14, min(min(frets, 21), raw_joint_fret))))

    return {
        "w": w,
        "h": h,
        "cy_px": cy_px,
        "x_nut_px": x_nut_px,
        "x_body_end_px": x_body_end_px,
        "x_heel_px": x_heel_px,
        "neck_w_at_px": neck_w_at_px,
        "mm_per_px_x": mm_per_px_x,
        "mm_per_px_y": mm_per_px_y,
        "iso_ratio": iso_ratio,
        "dimensionsMm": {
            "totalLength": int(round(total_length_mm)) if abs(total_length_mm - round(total_length_mm)) < 0.05 else round(total_length_mm, 1),
            "bodyLength": int(body_length_mm),
            "bodyWidth": int(round(body_width_mm)) if abs(body_width_mm - round(body_width_mm)) < 0.05 else round(body_width_mm, 1),
            "bodyThickness": body_thickness,
            "scaleLength": int(round(scale_mm)) if abs(scale_mm - round(scale_mm)) < 0.05 else round(scale_mm, 1),
            "nutXMm": round(nut_x_mm, 1),
            "nutWidth": nut_width_mm,
            "neckWidth12f": neck_width_12f,
            "frets": frets,
            "neckJointFret": neck_joint_fret,
        },
    }, None


def px_to_mm(x_px: float, y_px: float, cal: Dict[str, Any]) -> Tuple[float, float]:
    d = cal["dimensionsMm"]
    x_mm = x_px * cal["mm_per_px_x"]
    y_mm = d["bodyWidth"] / 2.0 + (y_px - cal["cy_px"]) * cal["mm_per_px_y"]
    return x_mm, y_mm


def mm_to_px(x_mm: float, y_mm: float, cal: Dict[str, Any]) -> Tuple[float, float]:
    d = cal["dimensionsMm"]
    x_px = x_mm / cal["mm_per_px_x"]
    y_px = cal["cy_px"] + (y_mm - d["bodyWidth"] / 2.0) / cal["mm_per_px_y"]
    return x_px, y_px


def smooth_closed_points(pts: np.ndarray, iterations: int = 2) -> np.ndarray:
    cur = pts.astype(np.float64).copy()
    n = len(cur)
    if n < 6:
        return cur
    for _ in range(iterations):
        nxt = cur.copy()
        for i in range(n):
            p_prev = cur[(i - 1) % n]
            p_curr = cur[i]
            p_next = cur[(i + 1) % n]
            v1 = p_curr - p_prev
            v2 = p_next - p_curr
            l1 = float(np.linalg.norm(v1))
            l2 = float(np.linalg.norm(v2))
            if l1 < 1e-6 or l2 < 1e-6:
                continue
            cos_a = float(np.clip(np.dot(v1, v2) / (l1 * l2), -1.0, 1.0))
            if math.degrees(math.acos(cos_a)) > 52.0:
                continue
            nxt[i] = 0.22 * p_prev + 0.56 * p_curr + 0.22 * p_next
        cur = nxt
    return cur


def contour_to_cubic_svg_path(
    pts_mm: np.ndarray,
    bounds: Dict[str, float],
    approx_eps_mm: float = 2.0,
    tension: float = 0.18,
) -> str:
    poly = pts_mm.reshape(-1, 1, 2).astype(np.float32)
    approx = cv2.approxPolyDP(poly, epsilon=approx_eps_mm, closed=True).reshape(-1, 2).astype(np.float64)
    if len(approx) < 6:
        approx = cv2.approxPolyDP(poly, epsilon=approx_eps_mm * 0.45, closed=True).reshape(-1, 2).astype(np.float64)
    if len(approx) < 4:
        approx = pts_mm[:: max(1, len(pts_mm) // 16)].astype(np.float64)

    approx = smooth_closed_points(approx, iterations=1)

    min_x, max_x = bounds["minX"], bounds["maxX"]
    min_y, max_y = bounds["minY"], bounds["maxY"]

    def clamp_pt(p: np.ndarray) -> Tuple[float, float]:
        return (
            float(np.clip(p[0], min_x, max_x)),
            float(np.clip(p[1], min_y, max_y)),
        )

    def fmt(v: float) -> str:
        r = round(v, 1)
        if abs(r - round(r)) < 1e-6:
            return str(int(round(r)))
        return f"{r:.1f}"

    n = len(approx)
    clamped = np.array([clamp_pt(p) for p in approx], dtype=np.float64)

    sharp = [False] * n
    for i in range(n):
        p0 = clamped[(i - 1) % n]
        p1 = clamped[i]
        p2 = clamped[(i + 1) % n]
        v1 = p1 - p0
        v2 = p2 - p1
        l1, l2 = float(np.linalg.norm(v1)), float(np.linalg.norm(v2))
        if l1 < 1e-6 or l2 < 1e-6:
            sharp[i] = True
            continue
        cos_a = float(np.clip(np.dot(v1, v2) / (l1 * l2), -1.0, 1.0))
        if math.degrees(math.acos(cos_a)) > 58.0:
            sharp[i] = True

    cmds = [f"M {fmt(clamped[0][0])} {fmt(clamped[0][1])}"]
    for i in range(n):
        p_prev = clamped[(i - 1) % n]
        p_cur = clamped[i]
        p_nxt = clamped[(i + 1) % n]
        p_nxt2 = clamped[(i + 2) % n]

        seg_len = float(np.linalg.norm(p_nxt - p_cur))
        if seg_len < 0.5:
            continue

        if sharp[i] and sharp[(i + 1) % n]:
            cmds.append(f"L {fmt(p_nxt[0])} {fmt(p_nxt[1])}")
            continue

        t1 = (p_nxt - p_prev) * tension if not sharp[i] else (p_nxt - p_cur) * 0.25
        t2 = (p_nxt2 - p_cur) * tension if not sharp[(i + 1) % n] else (p_nxt - p_cur) * 0.25

        for idx_t in (0, 1):
            tv = t1 if idx_t == 0 else t2
            tl = float(np.linalg.norm(tv))
            if tl > seg_len * 0.38:
                tv = tv * (seg_len * 0.38 / tl)
            if idx_t == 0:
                t1 = tv
            else:
                t2 = tv

        c1 = np.array(clamp_pt(p_cur + t1), dtype=np.float64)
        c2 = np.array(clamp_pt(p_nxt - t2), dtype=np.float64)
        cmds.append(
            f"C {fmt(c1[0])} {fmt(c1[1])} {fmt(c2[0])} {fmt(c2[1])} {fmt(p_nxt[0])} {fmt(p_nxt[1])}"
        )

    cmds.append("Z")
    return " ".join(cmds)


def extract_body_and_headstock_contours_v2(
    mask: np.ndarray, cal: Dict[str, Any], headstock_style: str
) -> Tuple[Optional[str], Optional[str], Optional[np.ndarray], Optional[np.ndarray], Optional[str]]:
    """
    Separates mask into bodyContourSvgPath (LEFT) and headstockContourSvgPath (RIGHT) in mm_top_down_v2.
    """
    h, w = mask.shape[:2]
    d = cal["dimensionsMm"]
    mm_px_x = cal["mm_per_px_x"]
    mm_px_y = cal["mm_per_px_y"]
    x_nut_px = cal["x_nut_px"]
    x_heel_px = cal["x_heel_px"]
    x_body_end_px = cal["x_body_end_px"]
    cy_px = cal["cy_px"]
    neck_w_at_px = cal["neck_w_at_px"]

    # --- 1) BODY MASK (LEFT: 0 .. x_body_end_px) ---
    body_mask = mask.copy()
    cut_right = min(w, x_body_end_px + 4)
    body_mask[:, cut_right:] = 0
    # Erase neck band strictly for x > x_heel_px (preserves upper & lower horns!)
    for x in range(max(0, x_heel_px + 1), cut_right):
        nw = neck_w_at_px(x)
        yt = max(0, int(round(cy_px - nw * 0.54)))
        yb = min(h, int(round(cy_px + nw * 0.54)))
        body_mask[yt:yb, x] = 0

    pin_mm = 3.0 if headstock_style == "6-in-line-angled" else 5.2
    pin_r = max(1, int(round(pin_mm / max(mm_px_x, mm_px_y))))
    if pin_r >= 2:
        k_pin = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * pin_r + 1, 2 * pin_r + 1))
        opened = cv2.morphologyEx(body_mask, cv2.MORPH_OPEN, k_pin)
        if np.count_nonzero(opened) > np.count_nonzero(body_mask) * 0.85:
            body_mask = opened

    body_mask = keep_largest_component_filled(body_mask)
    contours, _ = cv2.findContours(body_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return None, None, None, None, "cv_body_contour_missing"
    body_cnt = max(contours, key=cv2.contourArea).reshape(-1, 2)
    if len(body_cnt) < 20:
        return None, None, None, None, "cv_body_contour_too_small"

    body_pts_mm = np.array([px_to_mm(float(p[0]), float(p[1]), cal) for p in body_cnt], dtype=np.float64)
    body_bounds = {"minX": 0.0, "maxX": float(d["totalLength"]), "minY": 0.0, "maxY": float(d["bodyWidth"])}
    body_svg = contour_to_cubic_svg_path(body_pts_mm, body_bounds, approx_eps_mm=2.2, tension=0.18)

    # --- 2) HEADSTOCK MASK (RIGHT: x_nut_px .. W) ---
    head_mask = mask.copy()
    head_mask[:, :x_nut_px] = 0
    if headstock_style == "3+3-angled":
        tuner_shave_mm = 5.8
    elif headstock_style == "6-in-line-angled":
        tuner_shave_mm = 3.2
    else:
        tuner_shave_mm = 4.5
    tr = max(1, int(round(tuner_shave_mm / max(mm_px_x, mm_px_y))))
    if tr >= 2:
        k_t = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * tr + 1, 2 * tr + 1))
        h_open = cv2.morphologyEx(head_mask, cv2.MORPH_OPEN, k_t)
        if np.count_nonzero(h_open) > np.count_nonzero(head_mask) * 0.50:
            head_mask = h_open

    nut_half_px = max(3, int(round((d["nutWidth"] / 2.0) / mm_px_y)))
    ny0 = max(0, int(round(cy_px - nut_half_px)))
    ny1 = min(h, int(round(cy_px + nut_half_px)))
    head_mask[ny0:ny1, x_nut_px : min(w, x_nut_px + max(5, tr * 2))] = 255
    head_mask = keep_largest_component_filled(head_mask)

    h_contours, _ = cv2.findContours(head_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not h_contours:
        return None, None, None, None, "cv_headstock_contour_missing"
    head_cnt = max(h_contours, key=cv2.contourArea).reshape(-1, 2)
    if len(head_cnt) < 12:
        return None, None, None, None, "cv_headstock_contour_too_small"

    head_pts_mm = np.array([px_to_mm(float(p[0]), float(p[1]), cal) for p in head_cnt], dtype=np.float64)
    head_bounds = {"minX": float(d["nutXMm"]), "maxX": float(d["totalLength"]), "minY": 0.0, "maxY": float(d["bodyWidth"])}
    head_svg = contour_to_cubic_svg_path(head_pts_mm, head_bounds, approx_eps_mm=1.5, tension=0.16)

    return body_svg, head_svg, body_pts_mm, head_pts_mm, None


def get_poly_y_bounds_at_x(poly_mm: np.ndarray, target_x: float) -> Optional[Tuple[float, float]]:
    min_y = float("inf")
    max_y = float("-inf")
    n = len(poly_mm)
    for i in range(n):
        p1 = poly_mm[i]
        p2 = poly_mm[(i + 1) % n]
        x1, y1 = float(p1[0]), float(p1[1])
        x2, y2 = float(p2[0]), float(p2[1])
        if (x1 <= target_x <= x2) or (x2 <= target_x <= x1):
            dx = x2 - x1
            if abs(dx) < 1e-6:
                min_y = min(min_y, y1, y2)
                max_y = max(max_y, y1, y2)
            else:
                t = (target_x - x1) / dx
                if -1e-4 <= t <= 1.0 + 1e-4:
                    iy = y1 + t * (y2 - y1)
                    min_y = min(min_y, iy)
                    max_y = max(max_y, iy)
    if not (math.isfinite(min_y) and math.isfinite(max_y)):
        return None
    return min_y, max_y


def resolve_headstock_style_v2(
    vlm: Dict[str, Any], rec: Dict[str, Any], guitar_type: str, head_poly_mm: np.ndarray, cal: Dict[str, Any]
) -> str:
    raw = str(vlm.get("headstockStyle") or "").strip()
    brand_model = f"{rec.get('brand', '')} {rec.get('model', '')}".lower()
    d = cal["dimensionsMm"]
    cy = d["bodyWidth"] / 2.0
    nut_x = float(d["nutXMm"])
    total_len = float(d["totalLength"])
    mid_x = nut_x + (total_len - nut_x) * 0.55
    yb = get_poly_y_bounds_at_x(head_poly_mm, mid_x)
    sil_is_3x3 = False
    sil_is_asymmetric = False
    if yb is not None:
        top_ext = cy - yb[0]
        bot_ext = yb[1] - cy
        if top_ext > 16 and bot_ext > 16 and abs(top_ext - bot_ext) < 11:
            sil_is_3x3 = True
        if abs(top_ext - bot_ext) > 14:
            sil_is_asymmetric = True
    # Rightmost point is the headstock tip in mm_top_down_v2
    tip_idx = int(np.argmax(head_poly_mm[:, 0]))
    tip_y_offset = abs(float(head_poly_mm[tip_idx, 1]) - cy)
    if tip_y_offset > 18:
        sil_is_asymmetric = True

    if guitar_type == "acoustic":
        if any(k in brand_model for k in ("fender", "squier")) and sil_is_asymmetric and not sil_is_3x3:
            return "6-in-line-stepped"
        return "3+3-angled"

    if any(k in brand_model for k in ("jackson", "esp e-ii horizon", "esp horizon", "alexi", "ibanez rg", "ibanez s", "solar", "ormsby")):
        return "6-in-line-angled"
    if any(k in brand_model for k in ("ec-1000", "eclipse")):
        return "3+3-angled" if sil_is_3x3 else "6-in-line-angled"
    if any(k in brand_model for k in ("gibson", "epiphone", "prs", "revstar", "gretsch", "rickenbacker", "nlc", "guild", "cadillac", "schecter c-1", "schecter hellraiser", "schecter damien", "sire larry carlton l", "sire larry carlton h", "sire larry carlton q", "bacchus duke")):
        return "3+3-angled"
    if any(k in brand_model for k in ("fender", "squier", "suhr", "sire", "pacifica", "charvel", "cort g", "hex e", "fgn nte", "g&l", "bacchus")):
        return "3+3-angled" if sil_is_3x3 else "6-in-line-stepped"

    if raw in VALID_HEADSTOCK_STYLES:
        if raw == "3+3-angled" and sil_is_asymmetric and not sil_is_3x3:
            return "6-in-line-angled"
        return raw

    if sil_is_3x3:
        return "3+3-angled"
    return "6-in-line-angled" if sil_is_asymmetric else "6-in-line-stepped"


def build_tuners_v2(headstock_style: str, head_poly_mm: np.ndarray, cal: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Builds 6 tuners strictly inside [nutXMm, totalLength] x [0, bodyWidth] in mm_top_down_v2."""
    d = cal["dimensionsMm"]
    cy = float(d["bodyWidth"]) / 2.0
    nut_x = float(d["nutXMm"])
    total_len = float(d["totalLength"])
    max_x = min(total_len, float(head_poly_mm[:, 0].max())) if len(head_poly_mm) else total_len
    head_len = max(40.0, max_x - nut_x)
    tuners: List[Dict[str, Any]] = []

    if headstock_style == "3+3-angled":
        x_near = min(max_x - 46.0, nut_x + 44.0)
        x_far = min(max_x - 20.0, nut_x + 120.0)
        if x_far <= x_near + 20:
            x_near = nut_x + head_len * 0.26
            x_far = nut_x + head_len * 0.78
        xs = [x_near, 0.5 * (x_near + x_far), x_far]
        for x in xs:
            xc = float(np.clip(x, nut_x + 4.0, total_len - 4.0))
            yb = get_poly_y_bounds_at_x(head_poly_mm, xc)
            top_edge = yb[0] if yb else cy - 38.0
            top_y = min(cy - 12.0, max(top_edge + 11.5, 4.0))
            tuners.append({"xMm": round(xc, 1), "yMm": round(top_y, 1), "side": "top", "diameterMm": 14})
        for x in xs:
            xc = float(np.clip(x, nut_x + 4.0, total_len - 4.0))
            yb = get_poly_y_bounds_at_x(head_poly_mm, xc)
            bot_edge = yb[1] if yb else cy + 38.0
            bot_y = max(cy + 12.0, min(bot_edge - 11.5, d["bodyWidth"] - 4.0))
            tuners.append({"xMm": round(xc, 1), "yMm": round(bot_y, 1), "side": "bottom", "diameterMm": 14})
        return tuners

    # 6-in-line (stepped or angled): detect reverse (tip bends UP -> tuners on bottom)
    tip_idx = int(np.argmax(head_poly_mm[:, 0]))
    tip_y = float(head_poly_mm[tip_idx, 1])
    is_reverse = headstock_style == "6-in-line-angled" and (tip_y < cy - 10.0)
    tuner_side = "bottom" if is_reverse else "top"

    x_start = max(nut_x + 24.0, min(max_x - 65.0, nut_x + 36.0))
    x_end = min(max_x - 18.0, nut_x + 142.0)
    if x_end <= x_start + 35:
        x_start = nut_x + head_len * 0.18
        x_end = nut_x + head_len * 0.84

    b_start = get_poly_y_bounds_at_x(head_poly_mm, x_start)
    b_end = get_poly_y_bounds_at_x(head_poly_mm, x_end)
    if is_reverse:
        y_start = (b_start[1] if b_start else cy + 24.0) - 10.0
        y_end = (b_end[1] if b_end else cy - 8.0) - 8.0
    else:
        y_start = (b_start[0] if b_start else cy - 28.0) + 12.0
        y_end = (b_end[0] if b_end else cy - 16.0) + 12.0

    for k in range(6):
        t = k / 5.0
        x = float(np.clip(x_start + (x_end - x_start) * t, nut_x + 4.0, total_len - 4.0))
        y = y_start + (y_end - y_start) * t
        bk = get_poly_y_bounds_at_x(head_poly_mm, x)
        if bk:
            span_h = bk[1] - bk[0]
            inset = min(10.5, max(4.5, span_h * 0.28))
            y = max(bk[0] + inset, min(bk[1] - inset, y))
        y = float(np.clip(y, 4.0, d["bodyWidth"] - 4.0))
        tuners.append({"xMm": round(x, 1), "yMm": round(y, 1), "side": tuner_side, "diameterMm": 14})
    return tuners


def resolve_bridge_v2(rec: Dict[str, Any], vlm: Dict[str, Any], guitar_type: str, cal: Dict[str, Any]) -> Dict[str, Any]:
    d = cal["dimensionsMm"]
    # Exact nutXMm - scaleLength per CONTRACT 3.5 & audit_catalog.js
    bridge_x = float(d["nutXMm"]) - float(d["scaleLength"])
    if abs(bridge_x - round(bridge_x, 1)) < 1e-9:
        bridge_x = round(bridge_x, 1)
    cy = round(float(d["bodyWidth"]) / 2.0, 2)

    if guitar_type == "acoustic":
        return {"type": "acoustic-saddle", "xMm": bridge_x, "yMm": cy, "widthMm": 35, "heightMm": 150}

    cat_br_only = str(rec.get("bridgeType") or "").lower()
    cat_br = f"{cat_br_only} {rec.get('bodyShape', '')} {rec.get('model', '')}".lower()
    vlm_br = str(vlm.get("bridgeType") or "").strip().lower()

    if re.search(r"\b(tele|ashtray)\b", cat_br):
        btype = "tele-ashtray"
    elif re.search(r"\b(jazzmaster|jaguar)\b", cat_br):
        btype = "jazzmaster-tremolo"
    elif re.search(r"(tune-o-matic|\btom\b|tailpiece|stopbar|wraparound|hardtail|fixed|bigsby)", cat_br_only):
        btype = "tune-o-matic"
    elif re.search(r"(vintage tremolo|6-saddle|6-screw)", cat_br_only):
        btype = "vintage-tremolo"
    elif re.search(r"(2-point|floyd|tremolo|floating|gotoh.*(?:510|trem)|edge|vibrato)", cat_br_only):
        btype = "2-point-tremolo"
    elif re.search(r"(tune-o-matic|\btom\b|stopbar|wraparound|hardtail|fixed|bigsby|les paul|\bsg\b|es-335|dg-335|revstar|ec-1000|eclipse)", cat_br):
        btype = "tune-o-matic"
    elif vlm_br in VALID_BRIDGE_TYPES and vlm_br != "acoustic-saddle":
        btype = vlm_br
    else:
        btype = "2-point-tremolo"

    dims_map = {
        "2-point-tremolo": (42, 82),
        "vintage-tremolo": (42, 83),
        "tune-o-matic": (46, 84),
        "tele-ashtray": (52, 76),
        "jazzmaster-tremolo": (36, 84),
    }
    bw, bh = dims_map.get(btype, (42, 82))
    return {"type": btype, "xMm": bridge_x, "yMm": cy, "widthMm": bw, "heightMm": bh}


def detect_acoustic_soundhole_x_v2(rgb: np.ndarray, cal: Dict[str, Any]) -> Tuple[float, float]:
    """
    Detects dark circular soundhole center X and diameter on acoustic top in mm_top_down_v2.
    Guarantees fretboardEndX > soundhole.xMm + soundhole.widthMm / 2.
    """
    d = cal["dimensionsMm"]
    fretboard_end_x = float(d["nutXMm"]) - fret_distance_mm(float(d["scaleLength"]), float(d["frets"]))
    bridge_x = float(d["nutXMm"]) - float(d["scaleLength"])
    default_dia = 90.0 if d["bodyWidth"] < 365 else 98.0

    # Soundhole sits between bridge_x (LEFT) and fretboard_end_x (RIGHT)
    min_center_x = bridge_x + default_dia / 2.0 + 38.0
    max_center_x = fretboard_end_x - default_dia / 2.0 - 4.0
    fallback_x = min(max_center_x - 4.0, max(min_center_x, fretboard_end_x - default_dia / 2.0 - 16.0))

    if max_center_x <= min_center_x + 4:
        dia = max(72.0, min(default_dia, (fretboard_end_x - bridge_x - 30.0) * 0.9))
        cx = fretboard_end_x - dia / 2.0 - 4.0
        return round(cx, 1), round(dia)

    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    h, w = gray.shape
    x0_px, _ = mm_to_px(min_center_x, d["bodyWidth"] / 2.0, cal)
    x1_px, _ = mm_to_px(max_center_x, d["bodyWidth"] / 2.0, cal)
    y0_px = max(0, int(round(cal["cy_px"] - 22.0 / cal["mm_per_px_y"])))
    y1_px = min(h, int(round(cal["cy_px"] + 22.0 / cal["mm_per_px_y"])))
    xi0 = max(0, int(round(x0_px)))
    xi1 = min(w, int(round(x1_px)))
    if xi1 > xi0 + 6 and y1_px > y0_px + 4:
        profile = gray[y0_px:y1_px, xi0:xi1].mean(axis=0)
        k = max(5, int(round((default_dia * 0.6) / cal["mm_per_px_x"])) | 1)
        prof_s = cv2.GaussianBlur(profile.reshape(1, -1), (1, min(k, max(5, len(profile) // 2 * 2 + 1))), 0).ravel()
        dark_idx = int(np.argmin(prof_s))
        if prof_s[dark_idx] < float(np.percentile(profile, 75)) * 0.72:
            det_x_mm = (xi0 + dark_idx) * cal["mm_per_px_x"]
            det_x_mm = max(min_center_x, min(max_center_x - 2.0, det_x_mm))
            return round(det_x_mm, 1), round(default_dia)

    return round(fallback_x, 1), round(default_dia)


def resolve_pickups_v2(
    rec: Dict[str, Any], vlm: Dict[str, Any], guitar_type: str, bridge: Dict[str, Any], rgb: np.ndarray, cal: Dict[str, Any]
) -> List[Dict[str, Any]]:
    """
    Strictly matches pickup count & types against catalog pickupConfig and VLM pickupSlots.
    NEVER fabricates a phantom middle pickup on 2-pickup (HH/SS/HS/SH/P90) guitars!
    In mm_top_down_v2: bridge is LEFT (smaller X), neck pickup is RIGHT (larger X, near fretboardEndX),
    and tilted single-coil bridge pickups have POSITIVE tiltDeg (+10 / +12).
    """
    d = cal["dimensionsMm"]
    cy = round(float(d["bodyWidth"]) / 2.0, 2)

    if guitar_type == "acoustic":
        sh_x, sh_dia = detect_acoustic_soundhole_x_v2(rgb, cal)
        return [
            {
                "slot": "soundhole",
                "type": "soundhole",
                "xMm": sh_x,
                "yMm": cy,
                "widthMm": sh_dia,
                "heightMm": sh_dia,
                "tiltDeg": 0,
            }
        ]

    cfg_raw = str(rec.get("pickupConfig") or "").upper()
    vlm_slots = vlm.get("pickupSlots") if isinstance(vlm.get("pickupSlots"), list) else []

    # Strictly parse catalog pickupConfig first (exact count enforcement)
    parsed_slots: List[Tuple[str, str, int]] = []
    if re.search(r"\bHSH\b", cfg_raw):
        parsed_slots = [("neck", "humbucker", 0), ("middle", "single", 0), ("bridge", "humbucker", 0)]
    elif re.search(r"\bHSS\b", cfg_raw):
        parsed_slots = [("neck", "single", 0), ("middle", "single", 0), ("bridge", "humbucker", 0)]
    elif re.search(r"\bSSS\b", cfg_raw):
        parsed_slots = [("neck", "single", 0), ("middle", "single", 0), ("bridge", "single", 10)]
    elif re.search(r"\bHH\b", cfg_raw) or ("HUMBUCKER" in cfg_raw and "SINGLE" not in cfg_raw and "MIDDLE" not in cfg_raw):
        parsed_slots = [("neck", "humbucker", 0), ("bridge", "humbucker", 0)]
    elif re.search(r"\bHS\b", cfg_raw):
        parsed_slots = [("neck", "humbucker", 0), ("bridge", "single", 10 if bridge["type"] == "tele-ashtray" else 0)]
    elif re.search(r"\bSH\b", cfg_raw):
        parsed_slots = [("neck", "single", 0), ("bridge", "humbucker", 0)]
    elif re.search(r"\bSS\b", cfg_raw):
        parsed_slots = [("neck", "single", 0), ("bridge", "single", 12 if bridge["type"] == "tele-ashtray" else 0)]
    elif "P-90" in cfg_raw or "P90" in cfg_raw:
        parsed_slots = [("neck", "p90", 0), ("bridge", "p90", 0)]
    elif re.search(r"\b1\b.*HUMBUCKER|SINGLE HUMBUCKER|\bH\b", cfg_raw):
        parsed_slots = [("bridge", "humbucker", 0)]
    elif vlm_slots:
        for item in vlm_slots:
            if not isinstance(item, dict):
                continue
            sl = str(item.get("slot") or "").lower()
            tp = str(item.get("type") or "").lower()
            if sl in ("neck", "middle", "bridge") and tp in ("single", "humbucker", "p90"):
                tilt = 10 if (item.get("tilted") and tp == "single") else 0
                parsed_slots.append((sl, tp, tilt))
        # Guard: if VLM accidentally added a middle slot on a known 2-pickup single-cut/V/semi-hollow/offset without middle, keep only valid slots
        bm_low = f"{rec.get('brand', '')} {rec.get('model', '')} {rec.get('bodyShape', '')}".lower()
        if any(k in bm_low for k in ("les paul", "es-335", "dg-335", "revstar", "ec-1000", "eclipse", "rhoads", "king v", "telecaster", "t7", "nte", "nlc", "g5420", "custom 24", "horizon", "jaguar", "jazzmaster", "mustang", "cadillac", "ormsby", "starcaster", "starfire", "gretsch")):
            parsed_slots = [x for x in parsed_slots if x[0] != "middle"]

    if not parsed_slots:
        if bridge["type"] == "tele-ashtray":
            parsed_slots = [("neck", "single", 0), ("bridge", "single", 12)]
        else:
            parsed_slots = [("neck", "humbucker", 0), ("bridge", "humbucker", 0)]

    slot_order = {"neck": 0, "middle": 1, "bridge": 2}
    seen_s = set()
    clean_slots = []
    for sl, tp, tilt in sorted(parsed_slots, key=lambda x: slot_order.get(x[0], 9)):
        if sl not in seen_s:
            seen_s.add(sl)
            clean_slots.append((sl, tp, tilt))

    # In mm_top_down_v2: fretboard ends at nutXMm - lastFretDist - 6 (RIGHT side of pickup zone)
    # Bridge right edge is bridge.xMm + bridge.widthMm / 2 (LEFT side of pickup zone)
    fretboard_end_x = float(d["nutXMm"]) - fret_distance_mm(float(d["scaleLength"]), float(d["frets"])) - 6.0
    bridge_right_x = float(bridge["xMm"]) + float(bridge["widthMm"]) / 2.0

    def p_dims(slot: str, ptype: str) -> Tuple[int, int]:
        if ptype == "humbucker":
            return (38, 70)
        if ptype == "p90":
            return (34, 85)
        if bridge["type"] == "tele-ashtray":
            return (16, 66) if slot == "neck" else (18, 72)
        if bridge["type"] == "jazzmaster-tremolo":
            return (42, 92)
        return (18, 84)

    avail = max(70.0, fretboard_end_x - bridge_right_x)
    # Ratios measured LEFTWARD from fretboard_end_x toward bridge_right_x
    if len(clean_slots) == 3:
        ratios = [0.20, 0.55, 0.87]
    elif len(clean_slots) == 2:
        ratios = [0.16, 0.78] if int(d["frets"]) >= 24 else [0.24, 0.80]
    else:
        ratios = [0.78]

    out: List[Dict[str, Any]] = []
    for (sl, tp, tilt), r in zip(clean_slots, ratios):
        pw, ph = p_dims(sl, tp)
        px = fretboard_end_x - avail * r
        px = min(fretboard_end_x - pw / 2.0 - 3.0, max(bridge_right_x + pw / 2.0 + 4.0, px))
        out.append(
            {
                "slot": sl,
                "type": tp,
                "xMm": round(px, 1),
                "yMm": cy,
                "widthMm": pw,
                "heightMm": ph,
                "tiltDeg": tilt,
            }
        )
    return out


def clamp_point_inside_body(x_mm: float, y_mm: float, body_poly_mm: np.ndarray, margin_mm: float = 15.0) -> Tuple[float, float]:
    cnt = body_poly_mm.reshape(-1, 1, 2).astype(np.float32)
    dist = float(cv2.pointPolygonTest(cnt, (float(x_mm), float(y_mm)), True))
    if dist >= margin_mm:
        return round(x_mm, 1), round(y_mm, 1)
    cx = float(np.mean(body_poly_mm[:, 0]))
    cy = float(np.mean(body_poly_mm[:, 1]))
    for alpha in np.linspace(0.08, 0.85, 16):
        nx = x_mm * (1.0 - alpha) + cx * alpha
        ny = y_mm * (1.0 - alpha) + cy * alpha
        if float(cv2.pointPolygonTest(cnt, (float(nx), float(ny)), True)) >= margin_mm:
            return round(nx, 1), round(ny, 1)
    return round(cx, 1), round(cy, 1)


def build_controls_v2(
    rec: Dict[str, Any], vlm: Dict[str, Any], guitar_type: str, bridge: Dict[str, Any], body_poly_mm: np.ndarray, cal: Dict[str, Any]
) -> List[Dict[str, Any]]:
    """Builds controls strictly inside body_poly_mm in mm_top_down_v2 (body LEFT, bridge on LEFT)."""
    d = cal["dimensionsMm"]
    cy = float(d["bodyWidth"]) / 2.0
    bx = float(bridge["xMm"])

    if guitar_type == "acoustic":
        is_electro = rec.get("acousticSubtype") == "electro" or bool(
            re.search(r"(ce\b|e\b|live|electro|es2|fishman|pickup|preamp)", f"{rec.get('model','')} {rec.get('pickupConfig','')}", re.I)
        )
        if not is_electro:
            return []
        # Acoustic endpin jack sits at body LEFT tail (x ~ 10mm)
        end_x = max(8.0, float(body_poly_mm[:, 0].min()) + 8.0)
        return [{"type": "jack", "xMm": round(end_x, 1), "yMm": round(cy, 1), "diameterMm": 12}]

    est = vlm.get("controlsEstimate") if isinstance(vlm.get("controlsEstimate"), dict) else {}
    n_vol = int(np.clip(int(est.get("volumes", 1) or 1), 1, 2))
    n_tone = int(np.clip(int(est.get("tones", 1) or 1), 0, 2))
    n_sw = int(np.clip(int(est.get("switches", 1) or 1), 0, 2))
    sw_loc = str(est.get("switchLocation") or "lower_bout").lower()

    btype = bridge["type"]
    if btype == "tele-ashtray":
        raw = [
            ("switch", bx + 40, cy + 92, 14),
            ("volume", bx, cy + 92, 19),
            ("tone", bx - 56, cy + 92, 19),
            ("jack", bx - 98, cy + 116, 14),
        ]
    elif btype == "tune-o-matic" and (n_vol == 2 or n_tone == 2):
        raw = []
        if n_sw >= 1:
            if sw_loc == "upper_bout":
                raw.append(("switch", bx + 155, cy - 78, 16))
            else:
                raw.append(("switch", bx - 95, cy + 68, 16))
        raw.extend([
            ("volume", bx - 16, cy + 72, 22),
            ("volume", bx - 56, cy + 56, 22),
            ("tone", bx - 48, cy + 112, 22),
            ("tone", bx - 88, cy + 96, 22),
            ("jack", bx - 122, cy + 112, 14),
        ])
    elif n_vol == 1 and n_tone >= 2:
        raw = [
            ("volume", bx + 34, cy + 56, 22),
            ("tone", bx + 12, cy + 96, 22),
            ("tone", bx - 18, cy + 126, 22),
            ("switch", bx + 56, cy + 98, 14),
            ("jack", bx - 58, cy + 98, 18),
        ]
    else:
        raw = [
            ("volume", bx + 26, cy + 68, 22),
            ("tone", bx - 26, cy + 106, 22),
        ]
        if n_sw >= 1:
            raw.append(("switch", bx + 46, cy + 102, 14))
        raw.append(("jack", bx - 68, cy + 114, 14))

    controls: List[Dict[str, Any]] = []
    for ctype, cx_t, cy_t, dia in raw:
        px, py = clamp_point_inside_body(cx_t, cy_t, body_poly_mm, margin_mm=16.0)
        if abs(px - bx) < bridge["widthMm"] * 0.65 + 10 and abs(py - cy) < bridge["heightMm"] * 0.55 + 8:
            alt_y = cy + bridge["heightMm"] * 0.65 + 18.0
            px, py = clamp_point_inside_body(bx + 10.0, alt_y, body_poly_mm, margin_mm=14.0)
            if abs(px - bx) < bridge["widthMm"] * 0.55 and abs(py - cy) < bridge["heightMm"] * 0.55:
                continue
        controls.append({"type": ctype, "xMm": px, "yMm": py, "diameterMm": dia})
    return controls


# ---------------------------------------------------------------------------
# Verification Preview Renderer (Overlay + CAD Sheet for mm_top_down_v2)
# ---------------------------------------------------------------------------

def sample_svg_path_mm(path_str: str, steps: int = 12) -> List[Tuple[float, float]]:
    tokens = re.findall(r"[MLCZ]|-?(?:\d+\.?\d*|\.\d+)", path_str)
    pts: List[Tuple[float, float]] = []
    i = 0
    cmd = ""
    cx = cy = sx = sy = 0.0
    while i < len(tokens):
        if re.match(r"^[A-Z]$", tokens[i]):
            cmd = tokens[i]
            i += 1
            if cmd == "Z":
                pts.append((sx, sy))
                cx, cy = sx, sy
                continue
        if cmd == "M":
            cx, cy = float(tokens[i]), float(tokens[i + 1])
            i += 2
            sx, sy = cx, cy
            pts.append((cx, cy))
            cmd = "L"
        elif cmd == "L":
            cx, cy = float(tokens[i]), float(tokens[i + 1])
            i += 2
            pts.append((cx, cy))
        elif cmd == "C":
            x1, y1, x2, y2, x3, y3 = [float(tokens[i + k]) for k in range(6)]
            i += 6
            for st in range(1, steps + 1):
                t = st / float(steps)
                mt = 1.0 - t
                px = mt**3 * cx + 3 * mt**2 * t * x1 + 3 * mt * t**2 * x2 + t**3 * x3
                py = mt**3 * cy + 3 * mt**2 * t * y1 + 3 * mt * t**2 * y2 + t**3 * y3
                pts.append((px, py))
            cx, cy = x3, y3
        else:
            i += 1
    return pts


def render_verification_preview_v2(
    rgb: np.ndarray,
    cal: Dict[str, Any],
    entry: Dict[str, Any],
    out_path: Path,
) -> None:
    """
    Renders a 2-panel verification PNG in mm_top_down_v2 (Body LEFT, Headstock RIGHT):
      Top: Original normalized right-handed photo (unmirrored!) with extracted contours/parts overlaid.
      Bottom: Clean dark-blueprint CAD sheet with distinct pickup vs bridge styling & labels.
    """
    spec = entry["blueprintSpec"]
    d = spec["dimensionsMm"]
    W_out, H_panel = 1500, 480
    canvas = Image.new("RGB", (W_out, H_panel * 2 + 20), (14, 22, 36))

    pad_x, pad_y = 60, 48
    scale = min((W_out - 2 * pad_x) / float(d["totalLength"]), (H_panel - 2 * pad_y) / float(d["bodyWidth"]))
    ox = pad_x + ((W_out - 2 * pad_x) - d["totalLength"] * scale) / 2.0
    oy = pad_y + ((H_panel - 2 * pad_y) - d["bodyWidth"] * scale) / 2.0

    def to_pt(x_mm: float, y_mm: float) -> Tuple[float, float]:
        return ox + x_mm * scale, oy + y_mm * scale

    img_w_mm = cal["w"] * cal["mm_per_px_x"]
    img_h_mm = cal["h"] * cal["mm_per_px_y"]
    img_y0_mm = d["bodyWidth"] / 2.0 - cal["cy_px"] * cal["mm_per_px_y"]
    px_x0, px_y0 = to_pt(0.0, img_y0_mm)
    px_w = max(1, int(round(img_w_mm * scale)))
    px_h = max(1, int(round(img_h_mm * scale)))
    pil_photo = Image.fromarray(rgb).resize((px_w, px_h), Image.LANCZOS)

    top_panel = Image.new("RGB", (W_out, H_panel), (242, 245, 249))
    top_panel.paste(pil_photo, (int(round(px_x0)), int(round(px_y0))))
    draw_t = ImageDraw.Draw(top_panel)

    body_pts = sample_svg_path_mm(spec["bodyContourSvgPath"])
    head_pts = sample_svg_path_mm(spec["headstockContourSvgPath"])

    if len(body_pts) >= 3:
        draw_t.line([to_pt(x, y) for x, y in body_pts], fill=(0, 190, 255), width=3)
    if len(head_pts) >= 3:
        draw_t.line([to_pt(x, y) for x, y in head_pts], fill=(16, 185, 129), width=3)

    # Fretboard overlay (runs LEFTWARD from nutXMm)
    cy = d["bodyWidth"] / 2.0
    last_f_dist = fret_distance_mm(d["scaleLength"], d["frets"])
    fb_end = d["nutXMm"] - last_f_dist - 6.0
    slope = (d["neckWidth12f"] - d["nutWidth"]) / (d["scaleLength"] / 2.0)
    w_end = d["nutWidth"] + slope * (last_f_dist + 6.0)
    fb_poly = [
        to_pt(d["nutXMm"], cy - d["nutWidth"] / 2.0),
        to_pt(fb_end, cy - w_end / 2.0),
        to_pt(fb_end, cy + w_end / 2.0),
        to_pt(d["nutXMm"], cy + d["nutWidth"] / 2.0),
    ]
    draw_t.polygon(fb_poly, outline=(245, 158, 11))

    for p in spec["pickups"]:
        px, py = to_pt(p["xMm"], p["yMm"])
        rw, rh = p["widthMm"] * scale / 2.0, p["heightMm"] * scale / 2.0
        if p["type"] == "soundhole":
            draw_t.ellipse([px - rw, py - rh, px + rw, py + rh], outline=(236, 72, 153), width=3)
        else:
            draw_t.rectangle([px - rw, py - rh, px + rw, py + rh], outline=(236, 72, 153), width=3)
            draw_t.text((px - 10, py - rh - 14), p["slot"][:1].upper(), fill=(236, 72, 153))

    br = spec["bridge"]
    bx, by = to_pt(br["xMm"], br["yMm"])
    brw, brh = br["widthMm"] * scale / 2.0, br["heightMm"] * scale / 2.0
    draw_t.rectangle([bx - brw, by - brh, bx + brw, by + brh], outline=(239, 68, 68), width=3)
    draw_t.line([bx, by - brh - 14, bx, by + brh + 14], fill=(239, 68, 68), width=2)
    draw_t.text((bx - 12, by - brh - 26), "BR", fill=(239, 68, 68))

    for t in spec.get("tuners", []):
        tx, ty = to_pt(t["xMm"], t["yMm"])
        r = max(3.5, t["diameterMm"] * scale / 2.0)
        draw_t.ellipse([tx - r, ty - r, tx + r, ty + r], outline=(249, 115, 22), width=2)

    for c in spec.get("controls", []):
        cx_c, cy_c = to_pt(c["xMm"], c["yMm"])
        r = max(4.0, c["diameterMm"] * scale / 2.0)
        draw_t.ellipse([cx_c - r, cy_c - r, cx_c + r, cy_c + r], outline=(59, 130, 246), width=2)

    pk_desc = "+".join(f"{p['slot']}({p['type']})" for p in spec["pickups"])
    header = (
        f"[v2 OVERLAY] {entry['guitarId']} | {entry['brand']} {entry['model']} | "
        f"head={spec.get('headstockStyle')} | pk=[{pk_desc}] | br={br['type']} | "
        f"L={d['totalLength']} W={d['bodyWidth']} S={d['scaleLength']} nutX={d['nutXMm']} F={d['frets']}/{d.get('neckJointFret')}"
    )
    draw_t.rectangle([0, 0, W_out, 30], fill=(15, 23, 42))
    draw_t.text((14, 8), header, fill=(248, 250, 252))

    # --- Bottom panel: clean CAD sheet ---
    bot_panel = Image.new("RGB", (W_out, H_panel), (11, 22, 42))
    draw_b = ImageDraw.Draw(bot_panel)
    for gx in range(0, W_out, 40):
        draw_b.line([(gx, 0), (gx, H_panel)], fill=(20, 36, 64), width=1)
    for gy in range(0, H_panel, 40):
        draw_b.line([(0, gy), (W_out, gy)], fill=(20, 36, 64), width=1)
    _, cy_scr = to_pt(0, cy)
    draw_b.line([(pad_x - 20, cy_scr), (W_out - pad_x + 20, cy_scr)], fill=(56, 189, 248), width=1)

    if len(body_pts) >= 3:
        draw_b.polygon([to_pt(x, y) for x, y in body_pts], fill=(22, 46, 82), outline=(125, 211, 252))
    if len(head_pts) >= 3:
        draw_b.polygon([to_pt(x, y) for x, y in head_pts], fill=(24, 52, 92), outline=(125, 211, 252))
    draw_b.polygon(fb_poly, fill=(30, 41, 59), outline=(226, 232, 240))
    for fn in range(1, d["frets"] + 1):
        fd = fret_distance_mm(d["scaleLength"], fn)
        fx = d["nutXMm"] - fd
        fw = (d["nutWidth"] + slope * fd) / 2.0
        draw_b.line([to_pt(fx, cy - fw), to_pt(fx, cy + fw)], fill=(148, 163, 184), width=1)

    # Pickups (distinct cyan-tinted fill with pole-piece dots)
    for p in spec["pickups"]:
        px, py = to_pt(p["xMm"], p["yMm"])
        rw, rh = p["widthMm"] * scale / 2.0, p["heightMm"] * scale / 2.0
        if p["type"] == "soundhole":
            draw_b.ellipse([px - rw, py - rh, px + rw, py + rh], fill=(9, 15, 28), outline=(186, 230, 253), width=2)
        else:
            draw_b.rectangle([px - rw, py - rh, px + rw, py + rh], fill=(30, 58, 95), outline=(125, 211, 252), width=2)
            cols = [px - rw * 0.42, px + rw * 0.42] if p["type"] == "humbucker" else [px]
            for cx_p in cols:
                for si in range(6):
                    py_s = py - rh * 0.65 + (rh * 1.3 * si) / 5.0
                    draw_b.ellipse([cx_p - 2, py_s - 2, cx_p + 2, py_s + 2], outline=(186, 230, 253), width=1)

    # Bridge (distinct amber-bordered saddle line so never confused with a pickup)
    draw_b.rectangle([bx - brw, by - brh, bx + brw, by + brh], fill=(51, 35, 30), outline=(251, 191, 36), width=2)
    draw_b.line([bx, by - brh - 10, bx, by + brh + 10], fill=(251, 191, 36), width=2)

    for t in spec.get("tuners", []):
        tx, ty = to_pt(t["xMm"], t["yMm"])
        r = max(3.0, t["diameterMm"] * scale / 2.0)
        draw_b.ellipse([tx - r, ty - r, tx + r, ty + r], fill=(56, 189, 248), outline=(224, 242, 254), width=1)
    for c in spec.get("controls", []):
        cx_c, cy_c = to_pt(c["xMm"], c["yMm"])
        r = max(3.5, c["diameterMm"] * scale / 2.0)
        draw_b.ellipse([cx_c - r, cy_c - r, cx_c + r, cy_c + r], fill=(30, 64, 115), outline=(186, 230, 253), width=2)
    draw_b.text((14, 10), f"[CAD mm_top_down_v2] {entry['brand']} {entry['model']} ({spec['accuracySource']}, conf={spec['confidence']})", fill=(186, 230, 253))

    canvas.paste(top_panel, (0, 0))
    canvas.paste(bot_panel, (0, H_panel + 20))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path, format="PNG")


# ---------------------------------------------------------------------------
# End-to-end Single Guitar Processor
# ---------------------------------------------------------------------------

def process_guitar(
    rec: Dict[str, Any],
    ollama_url: str,
    model_name: str,
    preview_dir: Optional[Path],
) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    gid = str(rec.get("id") or "")
    brand = str(rec.get("brand") or "")
    model = str(rec.get("model") or "")
    img_url = str(rec.get("imageUrl") or "")

    def make_skip(stage: str, reason: str, extra: Optional[Dict[str, Any]] = None) -> Tuple[None, Dict[str, Any]]:
        info = {
            "guitarId": gid,
            "brand": brand,
            "model": model,
            "imageUrl": img_url,
            "stage": stage,
            "reason": reason,
        }
        if extra:
            info.update(extra)
        return None, info

    unsupported = is_unsupported_variant(rec)
    if unsupported:
        return make_skip("precheck", unsupported)

    im, dl_err = download_image(img_url)
    if dl_err or im is None:
        return make_skip("download", dl_err or "download_failed")

    # Stage 1: Local Ollama VLM Front-View & Component Classification
    vlm, vlm_err = analyze_image_with_vlm(im, rec, ollama_url, model_name)
    if vlm_err or vlm is None:
        return make_skip("vlm", vlm_err or "vlm_failed")

    if not vlm.get("isCleanFrontView", False):
        return make_skip("vlm", "vlm_not_clean_front_view", {"vlmRejectReason": str(vlm.get("rejectReason") or "")})
    if not vlm.get("isFullGuitar", True):
        return make_skip("vlm", "vlm_not_full_guitar", {"vlmRejectReason": str(vlm.get("rejectReason") or "")})
    if not vlm.get("hasHeadstock", True):
        return make_skip("vlm", "vlm_no_headstock")
    if vlm.get("isLeftHanded", False):
        return make_skip("vlm", "vlm_left_handed")
    sc = vlm.get("stringCount", 6)
    if isinstance(sc, (int, float)) and int(sc) != 6:
        return make_skip("vlm", f"vlm_string_count_{int(sc)}")
    if str(vlm.get("orientation") or "").lower() == "diagonal":
        return make_skip("vlm", "vlm_diagonal_orientation")

    guitar_type = str(rec.get("guitarType") or vlm.get("guitarType") or "electric").lower()
    if guitar_type not in ("electric", "acoustic"):
        guitar_type = "electric"
    vlm_gtype = str(vlm.get("guitarType") or "").lower()
    if rec.get("guitarType") in ("electric", "acoustic") and vlm_gtype in ("electric", "acoustic") and vlm_gtype != rec["guitarType"]:
        return make_skip("cross_check", f"guitar_type_mismatch:cat={rec['guitarType']},vlm={vlm_gtype}")

    # Stage 2: OpenCV Foreground Mask & Right-Handed mm_top_down_v2 Orientation (NO FLIP)
    rgb, mask, seg_mode, seg_err = extract_foreground_mask(im)
    if seg_err or rgb is None or mask is None:
        return make_skip("cv_mask", seg_err or "cv_mask_failed")

    norm_rgb, norm_mask, norm_err = normalize_orientation_to_mm_top_down_v2(rgb, mask)
    if norm_err or norm_rgb is None or norm_mask is None:
        return make_skip("cv_orient", norm_err or "cv_orient_failed")

    cal, cal_err = detect_landmarks_and_calibrate_v2(norm_rgb, norm_mask, rec, vlm, guitar_type)
    if cal_err or cal is None:
        return make_skip("cv_calibrate", cal_err or "cv_calibrate_failed")

    prelim_style = "3+3-angled" if guitar_type == "acoustic" else str(vlm.get("headstockStyle") or "6-in-line-stepped")
    bm_low = f"{brand} {model}".lower()
    if any(k in bm_low for k in ("jackson", "esp", "ltd", "ibanez rg", "ibanez s", "solar")):
        prelim_style = "6-in-line-angled"

    body_svg, head_svg, body_poly_mm, head_poly_mm, cnt_err = extract_body_and_headstock_contours_v2(
        norm_mask, cal, prelim_style
    )
    if cnt_err or body_svg is None or head_svg is None or body_poly_mm is None or head_poly_mm is None:
        return make_skip("cv_contour", cnt_err or "cv_contour_failed")

    headstock_style = resolve_headstock_style_v2(vlm, rec, guitar_type, head_poly_mm, cal)
    tuners = build_tuners_v2(headstock_style, head_poly_mm, cal)
    bridge = resolve_bridge_v2(rec, vlm, guitar_type, cal)
    pickups = resolve_pickups_v2(rec, vlm, guitar_type, bridge, norm_rgb, cal)
    controls = build_controls_v2(rec, vlm, guitar_type, bridge, body_poly_mm, cal)

    # Final strict cross-check: acoustic soundhole must never overlap fretboard in mm_top_down_v2
    d = cal["dimensionsMm"]
    fretboard_end = float(d["nutXMm"]) - fret_distance_mm(float(d["scaleLength"]), float(d["frets"]))
    for p in pickups:
        if p["slot"] == "soundhole" or p["type"] == "soundhole":
            if fretboard_end <= float(p["xMm"]) + float(p["widthMm"]) / 2.0:
                return make_skip("cross_check", "soundhole_fretboard_overlap")

    source_urls: List[str] = []
    for u in (rec.get("officialUrl"), rec.get("imageUrl")):
        if isinstance(u, str) and u.startswith("https://") and u not in source_urls:
            source_urls.append(u)
    if not source_urls:
        return make_skip("cross_check", "missing_https_source_urls")

    vlm_conf = float(vlm.get("confidence", 0.85) or 0.85)
    vlm_conf = max(0.70, min(0.98, vlm_conf))
    seg_bonus = 0.04 if seg_mode == "alpha" else 0.0
    iso_penalty = min(0.08, abs(cal["iso_ratio"] - 1.0) * 0.35)
    confidence = round(max(0.78, min(0.95, 0.55 * vlm_conf + 0.38 + seg_bonus - iso_penalty)), 2)

    entry = {
        "guitarId": gid,
        "brand": brand,
        "model": model,
        "blueprintSpec": {
            "accuracySource": "image_estimated",
            "confidence": confidence,
            "coordinateSpace": "mm_top_down_v2",
            "dimensionsMm": d,
            "headstockStyle": headstock_style,
            "bodyContourSvgPath": body_svg,
            "headstockContourSvgPath": head_svg,
            "tuners": tuners,
            "pickups": pickups,
            "controls": controls,
            "bridge": bridge,
            "sourceUrls": source_urls,
        },
    }

    if preview_dir is not None:
        safe_id = re.sub(r"[^a-zA-Z0-9._-]+", "_", gid)
        render_verification_preview_v2(norm_rgb, cal, entry, preview_dir / f"{safe_id}.png")

    return entry, None


def main() -> int:
    parser = argparse.ArgumentParser(description="TonePick VLM + OpenCV Blueprint Extractor (mm_top_down_v2)")
    parser.add_argument("--ids", type=str, default="", help="Comma-separated guitar IDs to process")
    parser.add_argument("--ids-file", type=str, default="", help="JSON array file of guitar IDs to process")
    parser.add_argument("--target-count", type=int, default=20, help="Stop after N successful new blueprints")
    parser.add_argument("--max-attempts", type=int, default=80, help="Max candidates to attempt")
    parser.add_argument("--model", type=str, default="qwen2.5vl:7b", help="Ollama VLM model name")
    parser.add_argument("--ollama-url", type=str, default="http://127.0.0.1:11434", help="Ollama base URL")
    parser.add_argument("--preview-dir", type=str, default="", help="Directory to save overlay + CAD preview PNGs")
    parser.add_argument("--skip-report", type=str, default="/tmp/tonepick_bp_batch_skip.json", help="Skip report JSON path")
    parser.add_argument("--write", action="store_true", help="Append accepted blueprints to backend/data/blueprints.official.json")
    args = parser.parse_args()
    ensure_cv_runtime()
    print(f"[tonepick] Runtime Python: {sys.executable}", flush=True)

    existing = load_existing_blueprints()
    existing_snapshot = json.dumps(existing, ensure_ascii=False, sort_keys=True)
    existing_ids = {str(e.get("guitarId") or "") for e in existing}
    existing_keys = {norm_key(e.get("brand")) + "|" + norm_key(e.get("model")) for e in existing}

    catalog = load_catalog_records()
    by_id = {str(r["id"]): r for r in catalog}

    candidates: List[Dict[str, Any]] = []
    if args.ids_file:
        wanted = json.loads(Path(args.ids_file).read_text(encoding="utf-8"))
        for gid in wanted:
            if gid in by_id and gid not in existing_ids:
                candidates.append(by_id[gid])
    elif args.ids:
        for gid in [s.strip() for s in args.ids.split(",") if s.strip()]:
            if gid in by_id and gid not in existing_ids:
                candidates.append(by_id[gid])
    else:
        for r in catalog:
            gid = str(r.get("id") or "")
            k = norm_key(r.get("brand")) + "|" + norm_key(r.get("model"))
            if gid in existing_ids or k in existing_keys:
                continue
            if not str(r.get("imageUrl") or "").startswith("https://"):
                continue
            candidates.append(r)

    preview_dir = Path(args.preview_dir) if args.preview_dir else None
    accepted: List[Dict[str, Any]] = []
    skips: List[Dict[str, Any]] = []
    attempts = 0
    t0 = time.time()

    for rec in candidates:
        if len(accepted) >= args.target_count or attempts >= args.max_attempts:
            break
        gid = str(rec.get("id") or "")
        k = norm_key(rec.get("brand")) + "|" + norm_key(rec.get("model"))
        if gid in existing_ids or k in existing_keys:
            continue

        attempts += 1
        print(f"[{attempts}/{min(len(candidates), args.max_attempts)}] Processing {gid} ({rec.get('brand')} {rec.get('model')}) ...", flush=True)
        entry, skip = process_guitar(rec, args.ollama_url, args.model, preview_dir)
        if entry is not None:
            accepted.append(entry)
            existing_ids.add(gid)
            existing_keys.add(k)
            spec = entry["blueprintSpec"]
            d = spec["dimensionsMm"]
            pk_cnt = len(spec["pickups"])
            print(
                f"  -> OK [{len(accepted)}/{args.target_count}] "
                f"style={spec['headstockStyle']} pk={pk_cnt} bridge={spec['bridge']['type']} "
                f"L={d['totalLength']} W={d['bodyWidth']} S={d['scaleLength']} nutX={d['nutXMm']} F={d['frets']}/{d['neckJointFret']} conf={spec['confidence']}",
                flush=True,
            )
        else:
            skips.append(skip)
            print(f"  -> SKIP [{skip['stage']}] {skip['reason']} {skip.get('vlmRejectReason', '')}", flush=True)

    stage_counts: Dict[str, int] = {}
    for sk in skips:
        st = sk["stage"]
        stage_counts[st] = stage_counts.get(st, 0) + 1

    report = {
        "coordinateSpace": "mm_top_down_v2",
        "model": args.model,
        "elapsedSeconds": round(time.time() - t0, 1),
        "attempts": attempts,
        "acceptedCount": len(accepted),
        "skippedCount": len(skips),
        "skippedByStage": stage_counts,
        "acceptedIds": [e["guitarId"] for e in accepted],
        "skips": skips,
    }
    if args.skip_report:
        Path(args.skip_report).parent.mkdir(parents=True, exist_ok=True)
        Path(args.skip_report).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    if args.write and accepted:
        merged = existing + accepted
        assert json.dumps(merged[: len(existing)], ensure_ascii=False, sort_keys=True) == existing_snapshot, (
            "Existing blueprints were unexpectedly modified!"
        )
        BLUEPRINTS_PATH.write_text(json.dumps(merged, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"\nWrote {len(accepted)} new blueprints (total: {len(merged)}) to {BLUEPRINTS_PATH}", flush=True)

    print("\n=== BATCH SUMMARY ===")
    print(json.dumps({k: v for k, v in report.items() if k != "skips"}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
