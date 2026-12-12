"""FloraPlot BioCLIP tagger (normally on the Ryzen's RTX 2080 Super, next to the server).

It asks the FloraPlot server for photos that need tagging, downloads each one,
scores it against every species in the current catalog, and posts back:
  - the raw image-to-text similarity for every species
  - the image embedding (for "have we seen this mystery plant before?")
The server averages photos of the same plant and decides the confidence label,
so the tagger holds no state and can be stopped or restarted any time.

Usage:
  set FLORAPLOT_URL=http://127.0.0.1:8765        (or the server's https://…ts.net address from another PC)
  set FLORAPLOT_TAGGER_TOKEN=...      (from: manage.py add-user gpu-tagger --role tagger)
  python tagger/tagger.py            (add --once to process what's waiting and exit)

Prompts: BioCLIP was trained on taxonomic names, so each species is scored with
a small ensemble: "a photo of <Latin name>." plus the catalog's plain-words
description. The two text embeddings are averaged.
"""
from __future__ import annotations

import argparse
import io
import logging
import os
import sys
import time
from typing import Callable, Optional, Protocol

import httpx

log = logging.getLogger("floraplot.tagger")
DEFAULT_MODEL = "hf-hub:imageomics/bioclip"


class Scorer(Protocol):
    def set_catalog(self, species: list[dict]) -> None: ...
    def score(self, image_bytes: bytes) -> tuple[dict[str, float], list[float]]: ...


class BioClipScorer:
    """Real model. Imported lazily so tests don't need torch."""

    def __init__(self, model_name: str = DEFAULT_MODEL, device: Optional[str] = None):
        import open_clip
        import torch

        self.torch = torch
        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        if self.device == "cpu":
            log.warning("No CUDA GPU found; tagging on CPU will be slow")
        self.model, _, self.preprocess = open_clip.create_model_and_transforms(model_name)
        self.tokenizer = open_clip.get_tokenizer(model_name)
        self.model = self.model.to(self.device).eval()
        self.latins: list[str] = []
        self.text_features = None

    def set_catalog(self, species: list[dict]) -> None:
        torch = self.torch
        prompts_a = [f"a photo of {s['latin']}." for s in species]
        prompts_b = [s.get("description") or f"a field photo of {s['common']}, {s['latin']}" for s in species]
        with torch.no_grad():
            fa = self.model.encode_text(self.tokenizer(prompts_a).to(self.device))
            fb = self.model.encode_text(self.tokenizer(prompts_b).to(self.device))
            fa = fa / fa.norm(dim=-1, keepdim=True)
            fb = fb / fb.norm(dim=-1, keepdim=True)
            f = fa + fb
            self.text_features = f / f.norm(dim=-1, keepdim=True)
        self.latins = [s["latin"] for s in species]

    def score(self, image_bytes: bytes) -> tuple[dict[str, float], list[float]]:
        from PIL import Image, ImageOps

        torch = self.torch
        with Image.open(io.BytesIO(image_bytes)) as im:
            img = ImageOps.exif_transpose(im).convert("RGB")
        x = self.preprocess(img).unsqueeze(0).to(self.device)
        with torch.no_grad():
            f = self.model.encode_image(x)
            f = f / f.norm(dim=-1, keepdim=True)
            sims = (f @ self.text_features.T)[0].float().cpu().tolist()
        emb = [round(v, 6) for v in f[0].float().cpu().tolist()]
        return {lat: round(s, 5) for lat, s in zip(self.latins, sims)}, emb


class Tagger:
    def __init__(self, client: httpx.Client, scorer_factory: Callable[[], Scorer], batch: int = 8):
        self.client = client
        self.scorer_factory = scorer_factory
        self.scorer: Optional[Scorer] = None
        self.catalog_version: Optional[str] = None
        self.batch = batch

    def _ensure_catalog(self, wanted: str) -> None:
        if self.scorer is not None and wanted == self.catalog_version:
            return
        cat = self.client.get("/api/v1/catalog").raise_for_status().json()
        if self.scorer is None:
            log.info("loading model…")
            self.scorer = self.scorer_factory()
        self.scorer.set_catalog(cat["species"])
        self.catalog_version = cat["catalog_version"]
        log.info("catalog %s loaded (%d species)", self.catalog_version, len(cat["species"]))

    def run_once(self) -> int:
        """Process one batch. Returns how many photos were handled."""
        claim = self.client.post("/api/v1/tagger/claim", json={"limit": self.batch}).raise_for_status().json()
        photos = claim["photos"]
        if not photos:
            return 0
        self._ensure_catalog(claim["catalog_version"])
        assert self.scorer is not None
        for pid in photos:
            try:
                img = self.client.get(f"/api/v1/photos/{pid}/image").raise_for_status().content
                sims, emb = self.scorer.score(img)
                body = {"catalog_version": self.catalog_version, "similarities": sims, "embedding": emb}
            except httpx.HTTPError:
                raise  # server trouble: let the loop back off and retry the whole batch later
            except Exception as exc:  # bad image, model hiccup: record it, move on
                log.exception("tagging %s failed", pid)
                body = {"error": f"{type(exc).__name__}: {exc}"[:300]}
            r = self.client.post(f"/api/v1/tagger/photos/{pid}/result", json=body).raise_for_status().json()
            if r.get("status") == "stale_catalog":
                self.catalog_version = None  # reload catalog next round
            log.info("%s -> %s", pid, r.get("status"))
        return len(photos)

    def run_forever(self, idle_sleep: float = 5.0) -> None:
        backoff = idle_sleep
        while True:
            try:
                n = self.run_once()
                backoff = idle_sleep
                if n == 0:
                    time.sleep(idle_sleep)
            except httpx.HTTPError as exc:
                log.warning("server not reachable (%s); retrying in %.0fs", exc, backoff)
                time.sleep(backoff)
                backoff = min(backoff * 2, 300)


def make_client(url: str, token: str, verify: bool | str = True) -> httpx.Client:
    return httpx.Client(base_url=url.rstrip("/"), headers={"Authorization": f"Bearer {token}"},
                        timeout=httpx.Timeout(60.0, connect=10.0), verify=verify)


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description="FloraPlot BioCLIP tagger")
    p.add_argument("--url", default=os.getenv("FLORAPLOT_URL", ""), help="server URL (https://…ts.net)")
    p.add_argument("--model", default=os.getenv("FLORAPLOT_MODEL", DEFAULT_MODEL))
    p.add_argument("--batch", type=int, default=8)
    p.add_argument("--once", action="store_true", help="tag what's waiting, then exit")
    a = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    token = os.getenv("FLORAPLOT_TAGGER_TOKEN", "").strip()
    if not a.url or not token:
        print("Set FLORAPLOT_URL and FLORAPLOT_TAGGER_TOKEN (see README).", file=sys.stderr)
        return 2
    with make_client(a.url, token) as client:
        me = client.get("/api/v1/me").raise_for_status().json()
        if me["role"] != "tagger":
            print("That token isn't a tagger account.", file=sys.stderr)
            return 2
        t = Tagger(client, lambda: BioClipScorer(a.model), batch=a.batch)
        if a.once:
            total = 0
            while (n := t.run_once()):
                total += n
            log.info("done: %d photo(s)", total)
        else:
            t.run_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
