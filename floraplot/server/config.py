"""FloraPlot server settings.

Everything comes from environment variables so nothing machine-specific or
secret lives in the repo. Defaults suit a single Windows or Linux box.
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent  # the floraplot/ folder


def _env_path(name: str, default: Path) -> Path:
    raw = os.getenv(name, "").strip()
    return Path(raw).expanduser().resolve() if raw else default.resolve()


def _env_float(name: str, default: float) -> float:
    raw = os.getenv(name, "").strip()
    return float(raw) if raw else default


def _env_int(name: str, default: int) -> int:
    raw = os.getenv(name, "").strip()
    return int(raw) if raw else default


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    catalog_seed: Path
    host: str
    port: int
    max_upload_bytes: int
    max_image_side: int
    # AI confidence: raw image-to-text similarity below this = "Unknown"
    unknown_similarity: float
    # top-1 probability needed for a "High" / "Medium" label
    high_probability: float
    medium_probability: float
    # dataset readiness targets per species
    target_per_species: int
    target_stages: int
    target_sites: int
    tag_claim_seconds: int
    app_dir: Path = field(default=ROOT / "app")
    review_dir: Path = field(default=ROOT / "review")

    @property
    def gpkg_path(self) -> Path:
        return self.data_dir / "floraplot.gpkg"

    @property
    def photos_dir(self) -> Path:
        return self.data_dir / "photos"

    @property
    def thumbs_dir(self) -> Path:
        return self.data_dir / "thumbs"

    @property
    def training_dir(self) -> Path:
        return self.data_dir / "training"

    @property
    def reports_dir(self) -> Path:
        return self.data_dir / "reports"

    @property
    def backups_dir(self) -> Path:
        return self.data_dir / "backups"

    def ensure_dirs(self) -> None:
        for d in (self.data_dir, self.photos_dir, self.thumbs_dir, self.training_dir,
                  self.reports_dir, self.backups_dir):
            d.mkdir(parents=True, exist_ok=True)


def load_settings() -> Settings:
    return Settings(
        data_dir=_env_path("FLORAPLOT_DATA_DIR", ROOT / "floraplot_data"),
        catalog_seed=_env_path("FLORAPLOT_CATALOG", ROOT / "species_catalog.json"),
        # 127.0.0.1 on purpose: Tailscale Serve puts HTTPS in front of it.
        host=os.getenv("FLORAPLOT_HOST", "127.0.0.1"),
        port=_env_int("FLORAPLOT_PORT", 8765),
        max_upload_bytes=_env_int("FLORAPLOT_MAX_UPLOAD_BYTES", 25 * 1024 * 1024),
        max_image_side=_env_int("FLORAPLOT_MAX_IMAGE_SIDE", 4000),
        unknown_similarity=_env_float("FLORAPLOT_UNKNOWN_SIMILARITY", 0.24),
        high_probability=_env_float("FLORAPLOT_HIGH_PROBABILITY", 0.70),
        medium_probability=_env_float("FLORAPLOT_MEDIUM_PROBABILITY", 0.40),
        target_per_species=_env_int("FLORAPLOT_TARGET_PER_SPECIES", 40),
        target_stages=_env_int("FLORAPLOT_TARGET_STAGES", 2),
        target_sites=_env_int("FLORAPLOT_TARGET_SITES", 3),
        tag_claim_seconds=_env_int("FLORAPLOT_TAG_CLAIM_SECONDS", 300),
    )
