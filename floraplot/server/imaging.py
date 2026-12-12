"""Image checks and re-encoding.

Every upload is decoded with Pillow, rotated upright from EXIF, converted to
RGB and saved as a fresh JPEG. That drops EXIF (including the phone's GPS tags,
which we already have in the metadata) and anything that isn't really an image.
"""
from __future__ import annotations

import io
import warnings
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

Image.MAX_IMAGE_PIXELS = 80_000_000  # ~ 80 MP; anything bigger is refused


class BadImage(ValueError):
    pass


def clean_jpeg(data: bytes, *, max_bytes: int, max_side: int, quality: int = 90) -> tuple[bytes, int, int]:
    if not data:
        raise BadImage("empty image")
    if len(data) > max_bytes:
        raise BadImage(f"image is larger than {max_bytes // (1024 * 1024)} MB")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as probe:
                if probe.format not in ("JPEG", "PNG", "WEBP", "HEIF", "MPO"):
                    raise BadImage(f"unsupported image type {probe.format}")
                probe.verify()
            with Image.open(io.BytesIO(data)) as im:
                im = ImageOps.exif_transpose(im)
                im = im.convert("RGB")
                if max(im.size) > max_side:
                    im.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
                out = io.BytesIO()
                im.save(out, "JPEG", quality=quality, optimize=False)
                return out.getvalue(), im.width, im.height
    except BadImage:
        raise
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError,
            Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise BadImage("that file isn't a readable photo") from exc


def make_thumb(src: Path, dest: Path, side: int = 480) -> Path:
    if dest.exists() and dest.stat().st_mtime >= src.stat().st_mtime:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src) as im:
        im = im.convert("RGB")
        im.thumbnail((side, side), Image.Resampling.LANCZOS)
        tmp = dest.with_suffix(".tmp")
        im.save(tmp, "JPEG", quality=82)
    tmp.replace(dest)
    return dest


def training_copy(src: Path, dest: Path, side: int = 1024) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src) as im:
        im = im.convert("RGB")
        im.thumbnail((side, side), Image.Resampling.LANCZOS)
        tmp = dest.with_suffix(".tmp")
        im.save(tmp, "JPEG", quality=92)
    tmp.replace(dest)
