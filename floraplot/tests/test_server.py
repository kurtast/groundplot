"""End-to-end tests for the FloraPlot server. Run from floraplot/:  python -m pytest tests -q"""
from __future__ import annotations

import io
import json
import sqlite3
import threading
import uuid
from dataclasses import replace
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from server import app as appmod
from server import auth, db, geo
from server.config import load_settings

GP_LON, GP_LAT = -118.7945, 55.1708  # Grande Prairie


def jpeg(color=(40, 140, 60), size=(640, 480)) -> bytes:
    b = io.BytesIO()
    Image.new("RGB", size, color).save(b, "JPEG")
    return b.getvalue()


@pytest.fixture()
def env(tmp_path):
    s = replace(load_settings(), data_dir=tmp_path / "data")
    appmod.configure(s)
    conn = db.connect(s.gpkg_path)
    with db.write_tx(conn):
        tokens = {
            "crew": auth.add_user(conn, "tech1", "crew"),
            "crew2": auth.add_user(conn, "tech2", "crew"),
            "sr": auth.add_user(conn, "kurt", "sr"),
            "tagger": auth.add_user(conn, "gpu", "tagger"),
        }
    conn.close()
    client = TestClient(appmod.app)
    client.__enter__()  # runs lifespan
    appmod.configure(s)  # lifespan re-configured with module settings; point back at tmp
    yield client, s, tokens
    client.__exit__(None, None, None)


def H(tok):
    return {"Authorization": f"Bearer {tok}"}


def upload(client, tok, obs=None, photo=None, **meta):
    obs = obs or str(uuid.uuid4())
    photo = photo or str(uuid.uuid4())
    m = {"obs_uuid": obs, "photo_uuid": photo, "site_id": "25-00143 pad a", "lon": GP_LON, "lat": GP_LAT,
         "accuracy_m": 4.0, "phenology": "flowering", "patch_class": "single",
         "captured_at": "2026-07-01T17:00:00Z", **meta}
    r = client.post("/api/v1/photos", headers=H(tok), data={"metadata": json.dumps(m)},
                    files={"image": ("p.jpg", jpeg(), "image/jpeg")})
    return r, obs, photo


def tag(client, toks, photo_uuid, best, sim=0.33, others=0.20):
    cat = client.get("/api/v1/catalog", headers=H(toks["tagger"])).json()
    sims = {sp["latin"]: others for sp in cat["species"]}
    sims[best] = sim
    r = client.post(f"/api/v1/tagger/photos/{photo_uuid}/result", headers=H(toks["tagger"]),
                    json={"catalog_version": cat["catalog_version"], "similarities": sims,
                          "embedding": [0.1] * 32})
    assert r.status_code == 200, r.text
    return r.json()


def obs_row(s, obs):
    conn = db.connect(s.gpkg_path)
    try:
        return dict(conn.execute("SELECT * FROM observations WHERE obs_uuid = ?", (obs,)).fetchone())
    finally:
        conn.close()


# ------------------------------------------------------------------ auth

def test_auth_required_and_roles(env):
    client, s, t = env
    assert client.get("/api/v1/catalog").status_code == 401
    assert client.get("/api/v1/catalog", headers=H("x" * 43)).status_code == 401
    assert client.get("/api/v1/review/queue", headers=H(t["crew"])).status_code == 403
    assert client.post("/api/v1/tagger/claim", headers=H(t["crew"]), json={}).status_code == 403
    assert client.get("/api/v1/review/queue", headers=H(t["sr"])).status_code == 200
    conn = db.connect(s.gpkg_path)
    with db.write_tx(conn):
        auth.revoke(conn, "tech1")
    conn.close()
    assert client.get("/api/v1/me", headers=H(t["crew"])).status_code == 401


def test_tokens_are_stored_hashed(env):
    _, s, t = env
    raw = s.gpkg_path.read_bytes()
    assert t["crew"].encode() not in raw


# ------------------------------------------------------------------ uploads

def test_upload_retry_is_idempotent_and_site_id_cleaned(env):
    client, s, t = env
    r, obs, photo = upload(client, t["crew"])
    assert r.status_code == 201, r.text
    r2, _, _ = upload(client, t["crew"], obs=obs, photo=photo)
    assert r2.json()["status"] == "already_synced"
    o = obs_row(s, obs)
    assert o["photo_count"] == 1
    assert o["site_id"] == "25-00143_PAD_A"
    assert o["review_status"] == "AI_PENDING"
    assert 380000 < o["easting"] < 390000 and 6110000 < o["northing"] < 6120000


def test_multi_angle_photos_make_one_observation(env):
    client, s, t = env
    _, obs, p1 = upload(client, t["crew"], angle_index=1)
    _, _, p2 = upload(client, t["crew"], obs=obs, angle_index=2)
    _, _, p3 = upload(client, t["crew"], obs=obs, angle_index=3)
    o = obs_row(s, obs)
    assert o["photo_count"] == 3
    conn = db.connect(s.gpkg_path)
    assert conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0] == 1
    conn.close()


def test_other_crew_cannot_add_to_my_observation(env):
    client, s, t = env
    _, obs, _ = upload(client, t["crew"])
    r, _, _ = upload(client, t["crew2"], obs=obs)
    assert r.status_code == 403


def test_bad_images_and_metadata_rejected(env):
    client, s, t = env
    m = {"obs_uuid": str(uuid.uuid4()), "photo_uuid": str(uuid.uuid4()), "site_id": "X", "lon": 1, "lat": 1}
    r = client.post("/api/v1/photos", headers=H(t["crew"]), data={"metadata": json.dumps(m)},
                    files={"image": ("p.jpg", b"not an image", "image/jpeg")})
    assert r.status_code == 400
    r, _, _ = upload(client, t["crew"], lon=999)
    assert r.status_code == 400
    r, _, _ = upload(client, t["crew"], obs="../../etc")
    assert r.status_code == 400
    r, _, _ = upload(client, t["crew"], crew_species_latin="Notareal species")
    assert r.status_code == 400


def test_no_gps_still_saves(env):
    client, s, t = env
    r, obs, _ = upload(client, t["crew"], lon=None, lat=None)
    assert r.status_code == 201
    o = obs_row(s, obs)
    assert o["geom"] is None and o["location_note"] == "no GPS fix"


def test_site_id_cannot_escape_data_folder(env):
    client, s, t = env
    r, obs, photo = upload(client, t["crew"], site_id="..\\..\\windows")
    assert r.status_code == 201
    files = list((s.data_dir / "photos").rglob("*.jpg"))
    assert len(files) == 1 and files[0].resolve().is_relative_to(s.data_dir.resolve())


# ------------------------------------------------------------------ geopackage

def test_geopackage_opens_in_gdal_and_keeps_all_layers(env):
    pyogrio = pytest.importorskip("pyogrio")
    client, s, t = env
    _, obs, _ = upload(client, t["crew"], patch_class="gt10", patch_coords_lonlat=[
        [GP_LON, GP_LAT], [GP_LON + 0.0001, GP_LAT], [GP_LON + 0.0001, GP_LAT + 0.0001], [GP_LON, GP_LAT + 0.0001]])
    for _ in range(3):
        upload(client, t["crew"])
    layers = {name for name, _ in pyogrio.list_layers(s.gpkg_path)}
    assert {"observations", "patch_polygons", "photos", "observation_reviews", "species"} <= layers
    info = pyogrio.read_info(s.gpkg_path, layer="observations")
    assert "2955" in info["crs"] and info["features"] == 4
    poly = pyogrio.read_info(s.gpkg_path, layer="patch_polygons")
    assert poly["features"] == 1 and poly["geometry_type"] == "Polygon"
    o = obs_row(s, obs)
    assert 60 < o["patch_area_m2"] < 90  # ~6.4 m x 11.1 m
    x, y = geo.gpkg_blob_xy(o["geom"])
    assert abs(x - o["easting"]) < 0.01


def test_concurrent_uploads_do_not_lose_rows(env):
    client, s, t = env
    errors = []

    def worker():
        try:
            for _ in range(5):
                r, _, _ = upload(client, t["crew"])
                if r.status_code != 201:
                    errors.append(r.text)
        except Exception as exc:  # pragma: no cover
            errors.append(repr(exc))

    threads = [threading.Thread(target=worker) for _ in range(4)]
    for th in threads:
        th.start()
    for th in threads:
        th.join()
    assert not errors
    conn = db.connect(s.gpkg_path)
    assert conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0] == 20
    assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    conn.close()


# ------------------------------------------------------------------ tagging + review chain

def test_full_review_chain(env):
    client, s, t = env
    _, obs, p1 = upload(client, t["crew"])
    _, _, p2 = upload(client, t["crew"], obs=obs, angle_index=2)
    claim = client.post("/api/v1/tagger/claim", headers=H(t["tagger"]), json={"limit": 10}).json()
    assert set(claim["photos"]) == {p1, p2}
    # photos can be fetched by the tagger
    assert client.get(f"/api/v1/photos/{p1}/image", headers=H(t["tagger"])).status_code == 200
    tag(client, t, p1, "Tripleurospermum inodorum")
    res = tag(client, t, p2, "Tripleurospermum inodorum")
    assert res["ai"]["confidence"] == "High"
    assert obs_row(s, obs)["review_status"] == "AI_ONLY"
    # crew agrees
    r = client.post(f"/api/v1/observations/{obs}/crew-screen", headers=H(t["crew"]),
                    json={"species_latin": "Tripleurospermum inodorum", "op_uuid": str(uuid.uuid4())})
    assert r.json()["review_status"] == "CREW_SCREENED"
    # shows as a bulk-approve candidate, then senior approves
    cands = client.get("/api/v1/review/bulk-candidates", headers=H(t["sr"])).json()["observations"]
    assert [c["obs_uuid"] for c in cands] == [obs]
    r = client.post("/api/v1/review/bulk-approve", headers=H(t["sr"]), json={"obs_uuids": [obs]})
    assert r.json()["approved"] == [obs]
    o = obs_row(s, obs)
    assert o["review_status"] == "SR_APPROVED" and o["training_eligible"] == 1
    assert len(list((s.training_dir / "Tripleurospermum_inodorum").glob("*.jpg"))) == 2
    # crew can no longer overwrite the senior's species
    r = client.post(f"/api/v1/observations/{obs}/crew-screen", headers=H(t["crew"]),
                    json={"species_latin": "Leucanthemum vulgare"})
    assert r.json()["status"] == "locked"
    o = obs_row(s, obs)
    assert o["species_latin"] == "Tripleurospermum inodorum" and o["review_status"] == "SR_APPROVED"
    # details edits are locked too
    r = client.post(f"/api/v1/observations/{obs}/details", headers=H(t["crew"]), json={"notes": "x"})
    assert r.json()["status"] == "locked"
    # audit history has every step
    d = client.get(f"/api/v1/observations/{obs}", headers=H(t["sr"])).json()
    stages = [h["stage"] for h in d["history"]]
    assert stages[0] == "CREATED" and "AI_TAG" in stages and "CREW_SCREEN" in stages and "SR_REVIEW" in stages


def test_disagreement_and_send_back_stay_in_senior_queue(env):
    client, s, t = env
    _, obs, p = upload(client, t["crew"])
    tag(client, t, p, "Tripleurospermum inodorum")
    client.post(f"/api/v1/observations/{obs}/crew-screen", headers=H(t["crew"]),
                json={"species_latin": "Matricaria discoidea"})
    assert obs_row(s, obs)["review_status"] == "NEEDS_SR_CHECK"
    client.post(f"/api/v1/observations/{obs}/sr-review", headers=H(t["sr"]),
                json={"decision": "approve", "species_latin": "Matricaria discoidea"})
    o = obs_row(s, obs)
    assert o["review_status"] == "SR_APPROVED" and o["species_common"] == "Pineappleweed"
    client.post(f"/api/v1/observations/{obs}/sr-review", headers=H(t["sr"]), json={"decision": "send_back"})
    assert obs_row(s, obs)["review_status"] == "NEEDS_SR_CHECK"
    assert not list(s.training_dir.rglob("*.jpg"))  # training copy removed
    # a later AI re-tag doesn't drop it out of the senior queue
    tag(client, t, p, "Matricaria discoidea")
    assert obs_row(s, obs)["review_status"] == "NEEDS_SR_CHECK"


def test_unknown_plant_flow_with_new_species(env):
    client, s, t = env
    _, obs, p = upload(client, t["crew"])
    tag(client, t, p, "Cirsium arvense", sim=0.18, others=0.17)  # below cut-off
    o = obs_row(s, obs)
    assert o["ai_confidence"] == "Unknown" and o["review_status"] == "NEEDS_SR_CHECK"
    r = client.post(f"/api/v1/observations/{obs}/crew-screen", headers=H(t["crew"]),
                    json={"species_latin": "UNKNOWN", "proposed_name": "fringed milkwort?"})
    assert r.status_code == 200
    o = obs_row(s, obs)
    assert o["species_common"] == "fringed milkwort?" and o["review_status"] == "NEEDS_SR_CHECK"
    # senior can't approve as UNKNOWN; adds the species, then approves
    r = client.post(f"/api/v1/observations/{obs}/sr-review", headers=H(t["sr"]),
                    json={"decision": "approve", "species_latin": "UNKNOWN"})
    assert r.status_code == 400
    old_v = client.get("/api/v1/catalog", headers=H(t["sr"])).json()["catalog_version"]
    r = client.post("/api/v1/catalog/species", headers=H(t["sr"]), json={
        "latin": "Polygala paucifolia", "common": "Fringed Milkwort", "status": "Not regulated",
        "category": "native", "origin": "native"})
    assert r.status_code == 201
    assert r.json()["catalog_version"] != old_v
    r = client.post(f"/api/v1/observations/{obs}/sr-review", headers=H(t["sr"]),
                    json={"decision": "approve", "species_latin": "Polygala paucifolia"})
    assert r.json()["review_status"] == "SR_APPROVED"
    # catalog change means photos get handed to the tagger again
    claim = client.post("/api/v1/tagger/claim", headers=H(t["tagger"]), json={}).json()
    assert p in claim["photos"]


def test_prohibited_always_goes_to_senior(env):
    client, s, t = env
    _, obs, p = upload(client, t["crew"])
    tag(client, t, p, "Lythrum salicaria")
    client.post(f"/api/v1/observations/{obs}/crew-screen", headers=H(t["crew"]),
                json={"species_latin": "Lythrum salicaria"})
    assert obs_row(s, obs)["review_status"] == "NEEDS_SR_CHECK"


def test_stale_catalog_result_is_ignored(env):
    client, s, t = env
    _, obs, p = upload(client, t["crew"])
    r = client.post(f"/api/v1/tagger/photos/{p}/result", headers=H(t["tagger"]),
                    json={"catalog_version": "old", "similarities": {"Cirsium arvense": 0.3}})
    assert r.json()["status"] == "stale_catalog"
    assert obs_row(s, obs)["ai_status"] == "PENDING"


def test_clean_site_record(env):
    client, s, t = env
    r, obs, p = upload(client, t["crew"], record_type="CLEAN_SITE", notes="walked pad and lease edge")
    assert r.status_code == 201
    o = obs_row(s, obs)
    assert o["review_status"] == "CREW_SCREENED" and o["species_latin"] == "NONE_OBSERVED"
    assert o["alberta_status"] == "Clean site" and o["ai_status"] == "SKIPPED"
    claim = client.post("/api/v1/tagger/claim", headers=H(t["tagger"]), json={}).json()
    assert p not in claim["photos"]
    client.post(f"/api/v1/observations/{obs}/sr-review", headers=H(t["sr"]), json={"decision": "approve"})
    o = obs_row(s, obs)
    assert o["review_status"] == "SR_APPROVED" and o["training_eligible"] == 0
    assert not list(s.training_dir.rglob("*.jpg"))


def test_idempotent_ops_replay(env):
    client, s, t = env
    _, obs, p = upload(client, t["crew"])
    op = str(uuid.uuid4())
    body = {"species_latin": "Cirsium arvense", "op_uuid": op}
    a = client.post(f"/api/v1/observations/{obs}/crew-screen", headers=H(t["crew"]), json=body).json()
    b = client.post(f"/api/v1/observations/{obs}/crew-screen", headers=H(t["crew"]), json=body).json()
    assert b.get("replayed") and a["review_status"] == b["review_status"]
    conn = db.connect(s.gpkg_path)
    n = conn.execute("SELECT COUNT(*) FROM observation_reviews WHERE stage = 'CREW_SCREEN'").fetchone()[0]
    conn.close()
    assert n == 1


def test_crew_cannot_see_others_photos(env):
    client, s, t = env
    _, obs, p = upload(client, t["crew"])
    assert client.get(f"/api/v1/photos/{p}/image?size=thumb", headers=H(t["crew2"])).status_code == 403
    assert client.get(f"/api/v1/photos/{p}/image?size=thumb", headers=H(t["crew"])).status_code == 200
    assert client.get(f"/api/v1/observations/{obs}", headers=H(t["crew2"])).status_code == 403


# ------------------------------------------------------------------ readiness, leaderboard, report

def test_readiness_leaderboard_and_report(env):
    client, s, t = env
    # tech1: approved scentless chamomile with 4 angles + a patch; tech2: a clean site
    _, obs, p = upload(client, t["crew"], patch_class="gt10", patch_coords_lonlat=[
        [GP_LON, GP_LAT], [GP_LON + 0.0002, GP_LAT], [GP_LON + 0.0002, GP_LAT + 0.0002]])
    for i in range(2, 5):
        upload(client, t["crew"], obs=obs, angle_index=i)
    tag(client, t, p, "Tripleurospermum inodorum")
    client.post(f"/api/v1/observations/{obs}/crew-screen", headers=H(t["crew"]),
                json={"species_latin": "Tripleurospermum inodorum"})
    client.post(f"/api/v1/observations/{obs}/sr-review", headers=H(t["sr"]),
                json={"decision": "approve", "species_latin": "Tripleurospermum inodorum"})
    upload(client, t["crew2"], record_type="CLEAN_SITE", site_id="SW-14-071-06W6")

    ready = client.get("/api/v1/readiness", headers=H(t["crew"])).json()["species"]
    sc = next(r for r in ready if r["latin"] == "Tripleurospermum inodorum")
    assert sc["verified"] == 1 and sc["stages"] == ["flowering"]

    board = client.get("/api/v1/leaderboard", headers=H(t["crew"])).json()["leaderboard"]
    assert [b["user"] for b in board] == ["tech1", "tech2"]
    # one observation counted once, not four times
    assert board[0]["observations"] == 1 and board[0]["patches"] == 1 and board[0]["crew_correct"] == 1

    r = client.get("/api/v1/sites/25-00143_PAD_A/report.pdf", headers=H(t["crew"]))
    assert r.status_code == 200 and r.content[:4] == b"%PDF"
    r = client.get("/api/v1/sites/SW-14-071-06W6/report.pdf", headers=H(t["sr"]))
    assert r.status_code == 200  # clean-site-only report works
    r = client.get("/api/v1/sites/..%5C..%5Cx/report.pdf", headers=H(t["sr"]))
    assert r.status_code == 404
    assert all(p.resolve().is_relative_to(s.reports_dir.resolve()) for p in s.reports_dir.iterdir())


def test_health_is_public_and_static_pages_served(env):
    client, s, t = env
    h = client.get("/health").json()
    assert h["status"] == "ok" and h["species"] >= 30
    assert client.get("/app/").status_code == 200
    assert client.get("/review/").status_code == 200
