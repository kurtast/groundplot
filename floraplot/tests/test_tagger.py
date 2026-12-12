"""Tagger loop against the real server app, with a fake scorer instead of BioCLIP."""
from __future__ import annotations

import sys
from pathlib import Path

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tagger"))
import tagger as tagmod  # noqa: E402

from server import aggregate  # noqa: E402
from tests.test_server import GP_LAT, GP_LON, H, env, obs_row, upload  # noqa: E402,F401


class FakeScorer:
    def __init__(self):
        self.latins = []
        self.loaded = 0

    def set_catalog(self, species):
        self.latins = [s["latin"] for s in species]
        self.loaded += 1

    def score(self, image_bytes):
        assert image_bytes[:2] == b"\xff\xd8"  # the server hands back a JPEG
        sims = {lat: 0.20 for lat in self.latins}
        sims["Cirsium arvense"] = 0.31
        return sims, [0.01] * 64


def test_tagger_tags_everything_and_survives_catalog_change(env):
    client, s, t = env
    _, obs, p1 = upload(client, t["crew"])
    upload(client, t["crew"], obs=obs, angle_index=2)
    _, obs2, _ = upload(client, t["crew"])
    fake = FakeScorer()
    tc = TestClient(client.app, headers=H(t["tagger"]))
    tg = tagmod.Tagger(tc, lambda: fake, batch=2)
    total = 0
    while (n := tg.run_once()):
        total += n
    assert total == 3
    o = obs_row(s, obs)
    assert o["ai_species_latin"] == "Cirsium arvense" and o["ai_confidence"] == "High"
    assert o["review_status"] == "AI_ONLY"
    # senior adds a species -> catalog version changes -> photos re-tagged with the new list
    client.post("/api/v1/catalog/species", headers=H(t["sr"]), json={
        "latin": "Polygala paucifolia", "common": "Fringed Milkwort", "status": "Not regulated",
        "category": "native", "origin": "native"})
    total = 0
    while (n := tg.run_once()):
        total += n
    assert total == 3 and fake.loaded == 2
    assert "Polygala paucifolia" in fake.latins


def test_tagger_records_bad_photo_and_moves_on(env):
    client, s, t = env
    _, obs, p = upload(client, t["crew"])

    class Broken(FakeScorer):
        def score(self, image_bytes):
            raise RuntimeError("CUDA out of memory")

    tc = TestClient(client.app, headers=H(t["tagger"]))
    tg = tagmod.Tagger(tc, Broken, batch=4)
    assert tg.run_once() == 1
    import sqlite3
    conn = sqlite3.connect(s.gpkg_path)
    st, err = conn.execute("SELECT tag_status, tag_error FROM photos WHERE photo_uuid = ?", (p,)).fetchone()
    conn.close()
    assert st == "FAILED" and "CUDA" in err


def test_aggregate_labels():
    sp = {"A a": {"common": "A", "status": "Noxious"}, "B b": {"common": "B", "status": "Noxious"}}
    kw = dict(unknown_similarity=0.24, high_probability=0.7, medium_probability=0.4)
    hi = aggregate.aggregate([{"A a": 0.32, "B b": 0.20}], sp, **kw)
    assert hi["latin"] == "A a" and hi["confidence"] == "High"
    sp3 = {**sp, "C c": {"common": "C", "status": "Noxious"}}
    close = aggregate.aggregate([{"A a": 0.30, "B b": 0.299, "C c": 0.299}], sp3, **kw)
    assert close["confidence"] == "Low"  # three near-ties: ~36% each
    mid = aggregate.aggregate([{"A a": 0.30, "B b": 0.298}], sp, **kw)
    assert mid["confidence"] == "Medium"
    unk = aggregate.aggregate([{"A a": 0.20, "B b": 0.10}], sp, **kw)
    assert unk["confidence"] == "Unknown" and unk["is_unknown"]
    # averaging two angles: one strong, one weak
    avg = aggregate.aggregate([{"A a": 0.34, "B b": 0.2}, {"A a": 0.26, "B b": 0.25}], sp, **kw)
    assert avg["similarity"] == 0.3
    assert aggregate.aggregate([], sp, **kw) is None
