"""FloraPlot server (runs on the always-on Ryzen box).

Serves three things from one HTTPS origin (Tailscale Serve in front):
  /app/      the crew phone app
  /review/   the senior review page
  /api/v1/   the API (Bearer token on every call)

Run:  uvicorn server.app:app --host 127.0.0.1 --port 8765   (from the floraplot/ folder)
Route handlers are plain `def` on purpose: FastAPI runs them in a thread pool,
so a slow upload or PDF never blocks other requests.
"""
from __future__ import annotations

import json
import logging
import sqlite3
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Iterator, Optional

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from . import auth, catalog, db, imaging, report, service
from .config import Settings, load_settings
from .service import ServiceError

log = logging.getLogger("floraplot")
SETTINGS: Settings = load_settings()


def configure(settings: Settings) -> None:
    """Used by tests to point the app at a temporary data folder."""
    global SETTINGS
    SETTINGS = settings
    settings.ensure_dirs()
    db.init_db(settings.gpkg_path)
    conn = db.connect(settings.gpkg_path)
    try:
        if not conn.execute("SELECT 1 FROM species LIMIT 1").fetchone() and settings.catalog_seed.exists():
            with db.write_tx(conn):
                catalog.import_seed(conn, settings.catalog_seed)
        if not auth.any_users(conn):
            log.warning("No crew or senior users yet. Run: python scripts/manage.py add-user <name> --role sr")
    finally:
        conn.close()


@asynccontextmanager
async def lifespan(_: FastAPI):
    configure(SETTINGS)
    yield


app = FastAPI(title="FloraPlot", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    resp = await call_next(request)
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "no-referrer"
    resp.headers["X-Frame-Options"] = "DENY"
    if request.url.path.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-store"
    else:
        resp.headers["Content-Security-Policy"] = (
            "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; "
            "script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'")
    return resp


@app.exception_handler(ServiceError)
def service_error(_: Request, exc: ServiceError):
    return JSONResponse({"detail": exc.message}, status_code=exc.status)


# ---------------------------------------------------------------- plumbing

def get_conn() -> Iterator[sqlite3.Connection]:
    conn = db.connect(SETTINGS.gpkg_path)
    try:
        yield conn
    finally:
        conn.close()


def current_user(authorization: Optional[str] = Header(None),
                 conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    token = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    who = auth.lookup(conn, token)
    if not who:
        raise HTTPException(401, "Sign-in needed: this phone or browser isn't enrolled (or its token was revoked).")
    return who


def need(*roles: str):
    def dep(who: dict = Depends(current_user)) -> dict:
        if who["role"] not in roles:
            raise HTTPException(403, "Your account can't do that.")
        return who
    return dep


FIELD = need("crew", "sr")
SENIOR = need("sr")
TAGGER = need("tagger")


async def json_body(request: Request) -> dict:
    try:
        body = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(400, "body must be JSON")
    if not isinstance(body, dict):
        raise HTTPException(400, "body must be a JSON object")
    return body


# ---------------------------------------------------------------- static pages

@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse("/app/")


@app.get("/review", include_in_schema=False)
def review_redirect():
    return RedirectResponse("/review/")


@app.get("/app", include_in_schema=False)
def app_redirect():
    return RedirectResponse("/app/")


app.mount("/app", StaticFiles(directory=SETTINGS.app_dir, html=True), name="crew-app")
app.mount("/review", StaticFiles(directory=SETTINGS.review_dir, html=True), name="review")


@app.get("/health")
def health(conn: sqlite3.Connection = Depends(get_conn)):
    """No secrets here: start scripts and uptime checks call it without a token."""
    pending = conn.execute("SELECT COUNT(*) FROM photos WHERE tag_status IN ('PENDING','FAILED')").fetchone()[0]
    tagger = conn.execute("SELECT MAX(last_seen_at) FROM users WHERE role = 'tagger'").fetchone()[0]
    return {
        "status": "ok",
        "catalog_version": db.get_meta(conn, "catalog_version"),
        "species": conn.execute("SELECT COUNT(*) FROM species WHERE active = 1").fetchone()[0],
        "photos_waiting_for_tagger": pending,
        "tagger_last_seen": tagger,
        "users_enrolled": auth.any_users(conn),
    }


# ---------------------------------------------------------------- shared

@app.get("/api/v1/me")
def me(who: dict = Depends(current_user)):
    return who


@app.get("/api/v1/catalog")
def get_catalog(who: dict = Depends(current_user), conn: sqlite3.Connection = Depends(get_conn)):
    return {"catalog_version": db.get_meta(conn, "catalog_version"),
            "regulation": json.loads(db.get_meta(conn, "regulation", "{}") or "{}"),
            "species": catalog.active_species(conn)}


@app.get("/api/v1/photos/{photo_uuid}/image")
def photo_image(photo_uuid: str, size: str = "full", who: dict = Depends(current_user),
                conn: sqlite3.Connection = Depends(get_conn)):
    pid = service.clean_uuid(photo_uuid, "photo id")
    row = conn.execute("SELECT p.file_path, o.crew_user FROM photos p JOIN observations o ON o.obs_uuid = p.obs_uuid"
                       " WHERE p.photo_uuid = ?", (pid,)).fetchone()
    if not row:
        raise HTTPException(404, "photo not found")
    if who["role"] == "crew" and row["crew_user"] != who["user"]:
        raise HTTPException(403, "not your photo")
    src = service.safe_child(SETTINGS.data_dir, *Path(row["file_path"]).parts)
    if not src.exists():
        raise HTTPException(404, "photo file missing on the server")
    if size == "thumb":
        src = imaging.make_thumb(src, SETTINGS.thumbs_dir / f"{pid}.jpg")
    return FileResponse(src, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


@app.get("/api/v1/readiness")
def get_readiness(who: dict = Depends(current_user), conn: sqlite3.Connection = Depends(get_conn)):
    return {"target_per_species": SETTINGS.target_per_species, "species": service.readiness(conn, SETTINGS)}


@app.get("/api/v1/leaderboard")
def get_leaderboard(days: Optional[int] = Query(None, ge=1, le=3650), who: dict = Depends(FIELD),
                    conn: sqlite3.Connection = Depends(get_conn)):
    return {"days": days, "leaderboard": service.leaderboard(conn, days)}


@app.get("/api/v1/sites")
def get_sites(who: dict = Depends(FIELD), conn: sqlite3.Connection = Depends(get_conn)):
    return {"sites": service.sites(conn)}


@app.get("/api/v1/sites/{site_id}/report.pdf")
def site_report(site_id: str, scope: str = "weeds", who: dict = Depends(FIELD),
                conn: sqlite3.Connection = Depends(get_conn)):
    pdf = report.build_site_pdf(conn, SETTINGS, site_id, scope)
    return FileResponse(pdf, media_type="application/pdf", filename=pdf.name)


# ---------------------------------------------------------------- crew

@app.post("/api/v1/photos", status_code=201)
def upload_photo(metadata: str = Form(...), image: UploadFile = File(...), who: dict = Depends(FIELD),
                 conn: sqlite3.Connection = Depends(get_conn)):
    if image.size is not None and image.size > SETTINGS.max_upload_bytes:
        raise HTTPException(413, "photo is too large")
    try:
        meta = json.loads(metadata)
    except json.JSONDecodeError:
        raise HTTPException(400, "metadata must be JSON")
    data = image.file.read(SETTINGS.max_upload_bytes + 1)
    return service.add_photo(conn, SETTINGS, who["user"], meta, data)


@app.get("/api/v1/my/observations")
def my_observations(since: Optional[str] = None, who: dict = Depends(FIELD),
                    conn: sqlite3.Connection = Depends(get_conn)):
    return {"observations": service.my_observations(conn, who["user"], since)}


@app.get("/api/v1/observations/{obs_uuid}")
def observation(obs_uuid: str, who: dict = Depends(FIELD), conn: sqlite3.Connection = Depends(get_conn)):
    d = service.obs_detail(conn, obs_uuid)
    if who["role"] != "sr" and d["crew_user"] != who["user"]:
        raise HTTPException(403, "not your observation")
    return d


@app.post("/api/v1/observations/{obs_uuid}/details")
def observation_details(obs_uuid: str, body: dict = Depends(json_body), who: dict = Depends(FIELD),
                        conn: sqlite3.Connection = Depends(get_conn)):
    return service.update_details(conn, who["user"], who["role"], obs_uuid, body, body.get("op_uuid"))


@app.post("/api/v1/observations/{obs_uuid}/crew-screen")
def observation_crew_screen(obs_uuid: str, body: dict = Depends(json_body), who: dict = Depends(FIELD),
                            conn: sqlite3.Connection = Depends(get_conn)):
    return service.crew_screen(conn, who["user"], who["role"], obs_uuid, body, body.get("op_uuid"))


# ---------------------------------------------------------------- senior

@app.get("/api/v1/review/queue")
def review_queue(which: str = "senior", site: Optional[str] = None, limit: int = Query(200, ge=1, le=1000),
                 who: dict = Depends(SENIOR), conn: sqlite3.Connection = Depends(get_conn)):
    return {"observations": service.list_queue(conn, which, site, limit)}


@app.post("/api/v1/observations/{obs_uuid}/sr-review")
def observation_sr_review(obs_uuid: str, body: dict = Depends(json_body), who: dict = Depends(SENIOR),
                          conn: sqlite3.Connection = Depends(get_conn)):
    return service.sr_review(conn, SETTINGS, who["user"], obs_uuid, body, body.get("op_uuid"))


@app.get("/api/v1/observations/{obs_uuid}/similar")
def observation_similar(obs_uuid: str, who: dict = Depends(SENIOR), conn: sqlite3.Connection = Depends(get_conn)):
    return {"similar": service.similar_unknowns(conn, obs_uuid)}


@app.get("/api/v1/review/bulk-candidates")
def bulk_candidates(site: Optional[str] = None, who: dict = Depends(SENIOR),
                    conn: sqlite3.Connection = Depends(get_conn)):
    return {"observations": service.bulk_approve_candidates(conn, site)}


@app.post("/api/v1/review/bulk-approve")
def bulk_approve(body: dict = Depends(json_body), who: dict = Depends(SENIOR),
                 conn: sqlite3.Connection = Depends(get_conn)):
    ids = body.get("obs_uuids")
    if not isinstance(ids, list) or not ids or len(ids) > 500:
        raise HTTPException(400, "obs_uuids must be a list of 1-500 ids")
    allowed = {c["obs_uuid"]: c for c in service.bulk_approve_candidates(conn)}
    done, skipped = [], []
    for oid in ids:
        c = allowed.get(str(oid))
        if not c:
            skipped.append(oid)
            continue
        service.sr_review(conn, SETTINGS, who["user"], c["obs_uuid"],
                          {"decision": "approve", "species_latin": c["species_latin"], "comment": "bulk approve"},
                          None)
        done.append(c["obs_uuid"])
    return {"approved": done, "skipped": skipped}


@app.post("/api/v1/catalog/species", status_code=201)
def add_species(body: dict = Depends(json_body), who: dict = Depends(SENIOR),
                conn: sqlite3.Connection = Depends(get_conn)):
    try:
        with db.write_tx(conn):
            s = catalog.add_species(conn, body, who["user"])
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return {"added": s, "catalog_version": db.get_meta(conn, "catalog_version")}


# ---------------------------------------------------------------- tagger (GPU worker)

@app.post("/api/v1/tagger/claim")
def tagger_claim(body: dict = Depends(json_body), who: dict = Depends(TAGGER),
                 conn: sqlite3.Connection = Depends(get_conn)):
    return service.claim_photos(conn, SETTINGS, who["user"], int(body.get("limit", 8)))


@app.post("/api/v1/tagger/photos/{photo_uuid}/result")
def tagger_result(photo_uuid: str, body: dict = Depends(json_body), who: dict = Depends(TAGGER),
                  conn: sqlite3.Connection = Depends(get_conn)):
    return service.tag_result(conn, SETTINGS, who["user"], photo_uuid, body)
