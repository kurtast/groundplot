"""FloraPlot business rules. Every function takes an open connection.

Writes happen inside db.write_tx (BEGIN IMMEDIATE), one or a few rows at a time.
Callers (app.py, manage.py, tests) never touch SQL for observations directly.
"""
from __future__ import annotations

import json
import re
import sqlite3
import uuid
from array import array
from pathlib import Path
from typing import Any, Callable, Optional

from . import aggregate, catalog, geo, imaging
from .config import Settings
from .db import now_iso, touch_layer, write_tx

PHENOLOGY = ("rosette", "bolting", "flowering", "seed", "vegetative", "unknown", "n/a")
PATCH_CLASSES = ("single", "lt1", "1to10", "gt10", "unknown", "n/a")
PATCH_CLASS_LABEL = {"single": "Single plant", "lt1": "< 1 m²", "1to10": "1–10 m²", "gt10": "> 10 m²",
                     "unknown": "—", "n/a": "—"}
POSITIONING = ("PHONE_GPS", "RTK_GNSS", "MANUAL")
RECORD_TYPES = ("OBSERVATION", "CLEAN_SITE")
STATUS_PRIORITY = {"Prohibited Noxious": 0, "Noxious": 1, "Not regulated": 2}

# review_status values
AI_PENDING, AI_ONLY, CREW_SCREENED, NEEDS_SR_CHECK, SR_APPROVED, REJECTED = (
    "AI_PENDING", "AI_ONLY", "CREW_SCREENED", "NEEDS_SR_CHECK", "SR_APPROVED", "REJECTED")


class ServiceError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def bad(msg: str) -> ServiceError:
    return ServiceError(400, msg)


# ---------------------------------------------------------------- cleaning

def sanitize_site_id(raw: object) -> str:
    s = re.sub(r"[^A-Z0-9_-]+", "_", str(raw or "").strip().upper()).strip("_")
    return s[:64] or "UNASSIGNED"


def clean_uuid(raw: object, what: str = "id") -> str:
    try:
        return str(uuid.UUID(str(raw)))
    except (ValueError, TypeError, AttributeError):
        raise bad(f"invalid {what}")


def clean_text(raw: object, limit: int = 500) -> str:
    s = "" if raw is None else str(raw)
    s = "".join(ch for ch in s if ch == "\n" or ch >= " ")
    return s.strip()[:limit]


def clean_choice(raw: object, allowed: tuple[str, ...], default: str) -> str:
    s = str(raw or "").strip().lower() if default.islower() else str(raw or "").strip().upper()
    return s if s in allowed else default


def clean_float(raw: object, lo: float, hi: float) -> Optional[float]:
    try:
        v = float(raw)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    if v != v or not (lo <= v <= hi):
        return None
    return v


def clean_time(raw: object) -> Optional[str]:
    s = clean_text(raw, 40)
    return s if re.match(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}", s) else None


def latin_slug(latin: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]+", "_", latin.replace(" ", "_")).strip("_") or "unnamed"


def safe_child(root: Path, *parts: str) -> Path:
    p = root.joinpath(*parts).resolve()
    if not p.is_relative_to(root.resolve()):
        raise bad("invalid path")
    return p


# ---------------------------------------------------------------- idempotency

def run_op(conn: sqlite3.Connection, op_uuid: Optional[str], user: str, kind: str,
           fn: Callable[[], dict]) -> dict:
    """Run fn in one write transaction, once per op_uuid. Retries get the first answer back."""
    op = clean_uuid(op_uuid, "op id") if op_uuid else None
    with write_tx(conn):
        if op:
            row = conn.execute("SELECT response, user FROM applied_ops WHERE op_uuid = ?", (op,)).fetchone()
            if row:
                if row["user"] != user:
                    raise ServiceError(409, "that change id was already used by someone else")
                return {**json.loads(row["response"]), "replayed": True}
        result = fn()
        if op:
            conn.execute("INSERT INTO applied_ops VALUES (?,?,?,?,?)",
                         (op, user, kind, json.dumps(result), now_iso()))
        return result


# ---------------------------------------------------------------- helpers

def audit(conn: sqlite3.Connection, obs_uuid: str, stage: str, actor: str, old: Optional[str],
          new: Optional[str], status: str, comment: str = "") -> None:
    conn.execute(
        "INSERT INTO observation_reviews (obs_uuid, stage, actor, old_species_latin, new_species_latin,"
        " review_status, comment, created_at) VALUES (?,?,?,?,?,?,?,?)",
        (obs_uuid, stage, actor, old, new, status, comment[:500], now_iso()))
    touch_layer(conn, "observation_reviews")


def get_obs(conn: sqlite3.Connection, obs_uuid: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM observations WHERE obs_uuid = ?", (obs_uuid,)).fetchone()
    if not row:
        raise ServiceError(404, "observation not found")
    return row


def species_map(conn: sqlite3.Connection) -> dict[str, dict]:
    return {s["latin"]: s for s in catalog.active_species(conn)}


def current_species(o: dict, smap: dict[str, dict]) -> tuple[Optional[str], Optional[str], Optional[str]]:
    """The answer reports use: senior > crew > AI."""
    if o["record_type"] == "CLEAN_SITE":
        return catalog.NONE_OBSERVED, "No regulated weeds observed", "Clean site"
    for key in ("sr_species_latin", "crew_species_latin", "ai_species_latin"):
        if key == "sr_species_latin" and not o["sr_reviewed"]:
            continue
        if key == "crew_species_latin" and not o["crew_screened"]:
            continue
        latin = o.get(key)
        if not latin:
            continue
        if latin == catalog.UNKNOWN:
            name = o.get("crew_proposed_name") or "Unknown / not listed"
            return catalog.UNKNOWN, name, "Review required"
        s = smap.get(latin)
        if s:
            return latin, s["common"], s["status"]
    if o["ai_status"] == "DONE" and o.get("ai_confidence") == "Unknown":
        return catalog.UNKNOWN, "Unknown / not listed", "Review required"
    return None, None, None


def derive_status(o: dict, smap: dict[str, dict]) -> str:
    if o["review_status"] in (SR_APPROVED, REJECTED) and o["sr_reviewed"]:
        return o["review_status"]
    if o["record_type"] == "CLEAN_SITE":
        return CREW_SCREENED
    if not o["sr_reviewed"] and o.get("sr_reviewed_by"):
        return NEEDS_SR_CHECK  # a senior sent it back; it stays in their queue
    ai_done = o["ai_status"] == "DONE"
    ai_unknown = ai_done and o.get("ai_confidence") == "Unknown"
    latin, _, status = current_species(o, smap)
    prohibited = status == "Prohibited Noxious"
    if o["crew_screened"]:
        crew = o.get("crew_species_latin")
        disagree = ai_done and not ai_unknown and crew != o.get("ai_species_latin")
        if crew == catalog.UNKNOWN or o["crew_flag_for_sr"] or disagree or prohibited:
            return NEEDS_SR_CHECK
        if ai_unknown:
            # crew picked a catalog species but the AI thought it was nothing it knows
            return NEEDS_SR_CHECK
        return CREW_SCREENED
    if not ai_done:
        return AI_PENDING
    if ai_unknown or prohibited:
        return NEEDS_SR_CHECK
    return AI_ONLY


def refresh_obs(conn: sqlite3.Connection, obs_uuid: str) -> dict:
    """Recompute the current species and review_status after any change."""
    o = dict(get_obs(conn, obs_uuid))
    smap = species_map(conn)
    latin, common, status = current_species(o, smap)
    o["species_latin"], o["species_common"], o["alberta_status"] = latin, common, status
    o["review_status"] = derive_status(o, smap)
    conn.execute(
        "UPDATE observations SET species_latin = ?, species_common = ?, alberta_status = ?,"
        " review_status = ?, updated_at = ? WHERE obs_uuid = ?",
        (latin, common, status, o["review_status"], now_iso(), obs_uuid))
    if latin:
        conn.execute("UPDATE patch_polygons SET species_latin = ? WHERE obs_uuid = ?", (latin, obs_uuid))
    touch_layer(conn, "observations")
    return o


# ---------------------------------------------------------------- uploads

def parse_upload_meta(meta: dict) -> dict:
    if not isinstance(meta, dict):
        raise bad("metadata must be a JSON object")
    out: dict[str, Any] = {
        "obs_uuid": clean_uuid(meta.get("obs_uuid"), "observation id"),
        "photo_uuid": clean_uuid(meta.get("photo_uuid"), "photo id"),
        "record_type": str(meta.get("record_type") or "OBSERVATION").upper(),
        "site_id": sanitize_site_id(meta.get("site_id")),
        "captured_at": clean_time(meta.get("captured_at")),
        "angle_index": int(clean_float(meta.get("angle_index"), 1, 50) or 1),
        "phenology": clean_choice(meta.get("phenology"), PHENOLOGY, "unknown"),
        "patch_class": clean_choice(meta.get("patch_class"), PATCH_CLASSES, "unknown"),
        "positioning_source": clean_choice(meta.get("positioning_source"), POSITIONING, "PHONE_GPS"),
        "notes": clean_text(meta.get("notes")),
        "accuracy_m": clean_float(meta.get("accuracy_m"), 0, 10000),
        "elev_m": clean_float(meta.get("elevation_m"), -500, 9000),
        "heading_deg": clean_float(meta.get("heading_deg"), 0, 360),
        "tilt_deg": clean_float(meta.get("tilt_deg"), -180, 180),
        "crew_species_latin": clean_text(meta.get("crew_species_latin"), 80) or None,
        "crew_proposed_name": clean_text(meta.get("crew_proposed_name"), 80) or None,
        "patch_coords_lonlat": meta.get("patch_coords_lonlat"),
    }
    if out["record_type"] not in RECORD_TYPES:
        raise bad("record_type must be OBSERVATION or CLEAN_SITE")
    out["lonlat"] = geo.valid_lonlat(meta.get("lon"), meta.get("lat"))
    if (meta.get("lon") not in (None, "") or meta.get("lat") not in (None, "")) and out["lonlat"] is None:
        raise bad("lat/lon are not valid coordinates")
    if out["record_type"] == "CLEAN_SITE":
        out["phenology"], out["patch_class"] = "n/a", "n/a"
    return out


def add_photo(conn: sqlite3.Connection, s: Settings, user: str, meta_raw: dict, image: bytes) -> dict:
    """Store one photo; creates the observation on its first photo. Safe to retry."""
    m = parse_upload_meta(meta_raw)
    try:
        jpeg, w, h = imaging.clean_jpeg(image, max_bytes=s.max_upload_bytes, max_side=s.max_image_side)
    except imaging.BadImage as exc:
        raise bad(str(exc))
    poly = None
    if m["patch_coords_lonlat"]:
        try:
            poly = geo.patch_polygon(m["patch_coords_lonlat"])
        except ValueError as exc:
            raise bad(str(exc))
    def do() -> dict:
        existing = conn.execute("SELECT obs_uuid FROM photos WHERE photo_uuid = ?", (m["photo_uuid"],)).fetchone()
        if existing:
            if existing["obs_uuid"] != m["obs_uuid"]:
                raise ServiceError(409, "photo id already belongs to another observation")
            o = dict(get_obs(conn, m["obs_uuid"]))
            return {"status": "already_synced", "obs_uuid": m["obs_uuid"], "photo_uuid": m["photo_uuid"],
                    "review_status": o["review_status"]}
        row = conn.execute("SELECT * FROM observations WHERE obs_uuid = ?", (m["obs_uuid"],)).fetchone()
        now = now_iso()
        if row is None:
            _insert_observation(conn, user, m, poly, now)
            created = True
        else:
            if row["crew_user"] != user:
                raise ServiceError(403, "this observation belongs to another crew member")
            if row["record_type"] != m["record_type"]:
                raise bad("photo record type doesn't match its observation")
            created = False
        rel = Path("photos") / m["site_id"] / m["obs_uuid"] / f"{m['photo_uuid']}.jpg"
        dest = safe_child(s.data_dir, *rel.parts)
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_suffix(".part")
        tmp.write_bytes(jpeg)
        tmp.replace(dest)
        tag_status = "SKIPPED" if m["record_type"] == "CLEAN_SITE" else "PENDING"
        conn.execute(
            "INSERT INTO photos (photo_uuid, obs_uuid, angle_index, file_path, width, height, bytes, captured_at,"
            " heading_deg, tilt_deg, uploaded_at, uploaded_by, tag_status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (m["photo_uuid"], m["obs_uuid"], m["angle_index"], rel.as_posix(), w, h, len(jpeg),
             m["captured_at"], m["heading_deg"], m["tilt_deg"], now, user, tag_status))
        conn.execute("UPDATE observations SET photo_count = photo_count + 1, updated_at = ?"
                     + (", ai_status = 'PENDING'" if tag_status == "PENDING" else "")
                     + " WHERE obs_uuid = ?", (now, m["obs_uuid"]))
        touch_layer(conn, "photos")
        o = refresh_obs(conn, m["obs_uuid"])
        if created:
            audit(conn, m["obs_uuid"], "CREATED", user, None, o.get("crew_species_latin"), o["review_status"],
                  "clean site" if m["record_type"] == "CLEAN_SITE" else "")
        return {"status": "created" if created else "photo_added", "obs_uuid": m["obs_uuid"],
                "photo_uuid": m["photo_uuid"], "review_status": o["review_status"],
                "location_note": o["location_note"]}

    try:
        return run_op(conn, None, user, "photo", do)
    except Exception:
        # if the transaction rolled back, don't leave an orphaned file behind
        rel = Path("photos") / m["site_id"] / m["obs_uuid"] / f"{m['photo_uuid']}.jpg"
        p = s.data_dir / rel
        if p.exists() and not conn.execute("SELECT 1 FROM photos WHERE photo_uuid = ?",
                                           (m["photo_uuid"],)).fetchone():
            p.unlink(missing_ok=True)
        raise


def _insert_observation(conn: sqlite3.Connection, user: str, m: dict, poly, now: str) -> None:
    geom = e = n = None
    note = ""
    lon = lat = None
    if m["lonlat"]:
        lon, lat = m["lonlat"]
        e, n = geo.to_utm(lon, lat)
        geom = geo.point_blob(e, n)
        if geo.outside_zone_11(lon):
            note = "outside UTM zone 11"
    else:
        note = "no GPS fix"
    clean = m["record_type"] == "CLEAN_SITE"
    crew_latin = m["crew_species_latin"]
    crew_screened = 0
    if clean:
        crew_latin, crew_screened = catalog.NONE_OBSERVED, 1
    elif crew_latin:
        if crew_latin != catalog.UNKNOWN and not catalog.by_latin(conn, crew_latin):
            raise bad("that species isn't in the catalog; pick 'Not listed' instead")
        crew_screened = 1
    conn.execute(
        """INSERT INTO observations (geom, obs_uuid, record_type, site_id, crew_user, captured_at, created_at,
             updated_at, lon, lat, easting, northing, gps_accuracy_m, elev_m, positioning_source, location_note,
             phenology, patch_class, patch_area_m2, notes, ai_status, crew_screened, crew_species_latin,
             crew_proposed_name, crew_screened_by, crew_screened_at, review_status)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (geom, m["obs_uuid"], m["record_type"], m["site_id"], user, m["captured_at"], now, now,
         lon, lat, e, n, m["accuracy_m"], m["elev_m"], m["positioning_source"], note,
         m["phenology"], m["patch_class"], geo.area_m2(poly), m["notes"],
         "SKIPPED" if clean else "PENDING", crew_screened, crew_latin,
         m["crew_proposed_name"] if crew_latin == catalog.UNKNOWN else None,
         user if crew_screened else None, now if crew_screened else None,
         CREW_SCREENED if clean else AI_PENDING))
    if poly is not None:
        _upsert_patch(conn, m["obs_uuid"], m["site_id"], poly, now)


def _upsert_patch(conn: sqlite3.Connection, obs_uuid: str, site_id: str, poly, now: str) -> None:
    conn.execute(
        """INSERT INTO patch_polygons (geom, obs_uuid, site_id, area_m2, vertex_count, updated_at)
           VALUES (?,?,?,?,?,?) ON CONFLICT(obs_uuid) DO UPDATE SET geom = excluded.geom,
           area_m2 = excluded.area_m2, vertex_count = excluded.vertex_count, updated_at = excluded.updated_at""",
        (geo.gpkg_blob(poly), obs_uuid, site_id, geo.area_m2(poly), len(poly.exterior.coords) - 1, now))
    conn.execute("UPDATE observations SET patch_area_m2 = ? WHERE obs_uuid = ?", (geo.area_m2(poly), obs_uuid))
    touch_layer(conn, "patch_polygons")


# ---------------------------------------------------------------- crew actions

def _own_obs(conn: sqlite3.Connection, user: str, role: str, obs_uuid: str) -> dict:
    o = dict(get_obs(conn, obs_uuid))
    if role != "sr" and o["crew_user"] != user:
        raise ServiceError(403, "this observation belongs to another crew member")
    return o


def update_details(conn: sqlite3.Connection, user: str, role: str, obs_uuid: str, body: dict,
                   op_uuid: Optional[str]) -> dict:
    """Crew can fix growth stage, patch size, notes and the patch outline until a senior signs off."""
    obs_uuid = clean_uuid(obs_uuid, "observation id")
    poly = None
    has_poly = "patch_coords_lonlat" in body
    if has_poly and body["patch_coords_lonlat"]:
        try:
            poly = geo.patch_polygon(body["patch_coords_lonlat"])
        except ValueError as exc:
            raise bad(str(exc))

    def do() -> dict:
        o = _own_obs(conn, user, role, obs_uuid)
        if o["sr_reviewed"]:
            audit(conn, obs_uuid, "EDIT", user, None, None, o["review_status"], "ignored: already senior-reviewed")
            return {"status": "locked", "obs_uuid": obs_uuid, "review_status": o["review_status"]}
        sets, vals = [], []
        if "phenology" in body:
            sets.append("phenology = ?"); vals.append(clean_choice(body["phenology"], PHENOLOGY, "unknown"))
        if "patch_class" in body:
            sets.append("patch_class = ?"); vals.append(clean_choice(body["patch_class"], PATCH_CLASSES, "unknown"))
        if "notes" in body:
            sets.append("notes = ?"); vals.append(clean_text(body["notes"]))
        if sets:
            conn.execute(f"UPDATE observations SET {', '.join(sets)} WHERE obs_uuid = ?", (*vals, obs_uuid))
        if has_poly:
            if poly is not None:
                _upsert_patch(conn, obs_uuid, o["site_id"], poly, now_iso())
            else:
                conn.execute("DELETE FROM patch_polygons WHERE obs_uuid = ?", (obs_uuid,))
                conn.execute("UPDATE observations SET patch_area_m2 = 0 WHERE obs_uuid = ?", (obs_uuid,))
        o2 = refresh_obs(conn, obs_uuid)
        audit(conn, obs_uuid, "EDIT", user, None, None, o2["review_status"],
              "details updated" + (f", patch {geo.area_m2(poly)} m²" if poly is not None else ""))
        return {"status": "updated", "obs_uuid": obs_uuid, "review_status": o2["review_status"],
                "patch_area_m2": o2["patch_area_m2"]}

    return run_op(conn, op_uuid, user, "details", do)


def crew_screen(conn: sqlite3.Connection, user: str, role: str, obs_uuid: str, body: dict,
                op_uuid: Optional[str]) -> dict:
    obs_uuid = clean_uuid(obs_uuid, "observation id")
    latin = clean_text(body.get("species_latin"), 80)
    proposed = clean_text(body.get("proposed_name"), 80) or None
    flag = bool(body.get("flag_for_sr"))
    comment = clean_text(body.get("comment"))
    if not latin:
        raise bad("pick a species or 'Not listed'")

    def do() -> dict:
        o = _own_obs(conn, user, role, obs_uuid)
        if o["record_type"] == "CLEAN_SITE":
            raise bad("clean-site records don't take a species")
        if latin != catalog.UNKNOWN and not catalog.by_latin(conn, latin):
            raise bad("that species isn't in the catalog; pick 'Not listed' and type a name")
        if o["sr_reviewed"]:
            # the senior's call stands; keep the crew's opinion in the history only
            audit(conn, obs_uuid, "CREW_SCREEN", user, o["species_latin"], latin, o["review_status"],
                  "after senior review (not applied)" + (f": {comment}" if comment else ""))
            return {"status": "locked", "obs_uuid": obs_uuid, "review_status": o["review_status"]}
        conn.execute(
            "UPDATE observations SET crew_screened = 1, crew_species_latin = ?, crew_proposed_name = ?,"
            " crew_flag_for_sr = ?, crew_screened_by = ?, crew_screened_at = ?,"
            " notes = CASE WHEN ? = '' THEN notes ELSE ? END WHERE obs_uuid = ?",
            (latin, proposed if latin == catalog.UNKNOWN else None, int(flag), user, now_iso(),
             comment, comment, obs_uuid))
        o2 = refresh_obs(conn, obs_uuid)
        audit(conn, obs_uuid, "CREW_SCREEN", user, o["species_latin"], latin, o2["review_status"],
              ("flagged for senior. " if flag else "") + (f"proposed: {proposed}. " if proposed else "") + comment)
        return {"status": "crew_screened", "obs_uuid": obs_uuid, "review_status": o2["review_status"]}

    return run_op(conn, op_uuid, user, "crew_screen", do)


# ---------------------------------------------------------------- tagger

def claim_photos(conn: sqlite3.Connection, s: Settings, tagger: str, limit: int = 8) -> dict:
    """Hand the tagger photos that need (re)tagging for the current catalog version."""
    from .db import get_meta
    limit = max(1, min(int(limit), 32))
    with write_tx(conn):
        version = get_meta(conn, "catalog_version")
        rows = conn.execute(
            """SELECT p.photo_uuid FROM photos p JOIN observations o ON o.obs_uuid = p.obs_uuid
               WHERE p.tag_status != 'SKIPPED' AND p.tag_attempts < 5
                 AND (p.tag_status = 'PENDING' OR p.tag_status = 'FAILED'
                      OR (p.tag_status = 'DONE' AND IFNULL(p.tag_catalog_version, '') != ?))
                 AND (p.tag_claimed_at IS NULL
                      OR (julianday('now') - julianday(p.tag_claimed_at)) * 86400 > ?)
               ORDER BY CASE p.tag_status WHEN 'PENDING' THEN 0 WHEN 'FAILED' THEN 1 ELSE 2 END, p.fid
               LIMIT ?""",
            (version, s.tag_claim_seconds, limit)).fetchall()
        ids = [r["photo_uuid"] for r in rows]
        now = now_iso()
        for pid in ids:
            conn.execute("UPDATE photos SET tag_claimed_at = ?, tag_attempts = tag_attempts + 1 WHERE photo_uuid = ?",
                         (now, pid))
    return {"catalog_version": version, "photos": ids}


def tag_result(conn: sqlite3.Connection, s: Settings, tagger: str, photo_uuid: str, body: dict) -> dict:
    photo_uuid = clean_uuid(photo_uuid, "photo id")
    from .db import get_meta
    with write_tx(conn):
        p = conn.execute("SELECT * FROM photos WHERE photo_uuid = ?", (photo_uuid,)).fetchone()
        if not p:
            raise ServiceError(404, "photo not found")
        if body.get("error"):
            conn.execute("UPDATE photos SET tag_status = 'FAILED', tag_error = ?, tag_claimed_at = NULL"
                         " WHERE photo_uuid = ?", (clean_text(body["error"], 300), photo_uuid))
            return {"status": "failed_recorded"}
        version = str(body.get("catalog_version", ""))
        if version != get_meta(conn, "catalog_version"):
            # catalog changed while the tagger worked; it'll be handed out again
            conn.execute("UPDATE photos SET tag_claimed_at = NULL WHERE photo_uuid = ?", (photo_uuid,))
            return {"status": "stale_catalog"}
        sims = body.get("similarities")
        if not isinstance(sims, dict) or not sims:
            raise bad("similarities must be an object of latin -> score")
        clean_sims = {}
        for k, v in sims.items():
            fv = clean_float(v, -1.0, 1.0)
            if fv is not None:
                clean_sims[str(k)[:80]] = round(fv, 5)
        emb = body.get("embedding")
        conn.execute(
            "UPDATE photos SET tag_status = 'DONE', tag_catalog_version = ?, tag_sims = ?, tagged_at = ?,"
            " tag_claimed_at = NULL, tag_error = NULL WHERE photo_uuid = ?",
            (version, json.dumps(clean_sims), now_iso(), photo_uuid))
        if isinstance(emb, list) and 16 <= len(emb) <= 4096:
            vec = array("f", [float(x) for x in emb])
            conn.execute("INSERT INTO embeddings VALUES (?,?,?) ON CONFLICT(photo_uuid) DO UPDATE SET"
                         " dim = excluded.dim, vec = excluded.vec", (photo_uuid, len(vec), vec.tobytes()))
        result = _reaggregate(conn, s, p["obs_uuid"], version)
    return {"status": "tagged", **result}


def _reaggregate(conn: sqlite3.Connection, s: Settings, obs_uuid: str, version: str) -> dict:
    rows = conn.execute("SELECT tag_sims FROM photos WHERE obs_uuid = ? AND tag_status = 'DONE'"
                        " AND tag_catalog_version = ?", (obs_uuid, version)).fetchall()
    smap = species_map(conn)
    agg = aggregate.aggregate([json.loads(r["tag_sims"]) for r in rows], smap,
                              unknown_similarity=s.unknown_similarity, high_probability=s.high_probability,
                              medium_probability=s.medium_probability)
    o = dict(get_obs(conn, obs_uuid))
    if agg is None:
        return {"obs_uuid": obs_uuid, "review_status": o["review_status"]}
    latin = catalog.UNKNOWN if agg["is_unknown"] else agg["latin"]
    # DONE as soon as one photo is tagged so crews see a suggestion quickly; later angles refine it
    conn.execute(
        "UPDATE observations SET ai_status = ?, ai_species_latin = ?, ai_species_common = ?, ai_top3 = ?,"
        " ai_similarity = ?, ai_probability = ?, ai_confidence = ?, ai_catalog_version = ? WHERE obs_uuid = ?",
        ("DONE", latin,
         "Unknown / not listed" if agg["is_unknown"] else agg["common"], json.dumps(agg["top3"]),
         agg["similarity"], agg["probability"], agg["confidence"], version, obs_uuid))
    o2 = refresh_obs(conn, obs_uuid)
    if o.get("ai_species_latin") != latin:
        audit(conn, obs_uuid, "AI_TAG", "bioclip", o.get("ai_species_latin"), latin, o2["review_status"],
              f"{agg['confidence']} (p={agg['probability']}, sim={agg['similarity']}, photos={len(rows)})")
    return {"obs_uuid": obs_uuid, "review_status": o2["review_status"], "ai": agg}


# ---------------------------------------------------------------- senior review

def sr_review(conn: sqlite3.Connection, s: Settings, user: str, obs_uuid: str, body: dict,
              op_uuid: Optional[str]) -> dict:
    obs_uuid = clean_uuid(obs_uuid, "observation id")
    decision = str(body.get("decision", "")).strip()
    latin = clean_text(body.get("species_latin"), 80)
    comment = clean_text(body.get("comment"))
    if decision not in ("approve", "send_back", "reject"):
        raise bad("decision must be approve, send_back or reject")

    def do() -> dict:
        o = dict(get_obs(conn, obs_uuid))
        clean = o["record_type"] == "CLEAN_SITE"
        old = o["species_latin"]
        if decision == "approve":
            if clean:
                final_latin = catalog.NONE_OBSERVED
            else:
                if not latin or latin == catalog.UNKNOWN or not catalog.by_latin(conn, latin):
                    raise bad("approve needs a catalog species; add it to the catalog first if it's new")
                final_latin = latin
            readiness_now = {r["latin"]: r for r in readiness(conn, s)} if not clean else {}
            prio = 1 if (not clean and readiness_now.get(final_latin, {}).get("priority", "").startswith("HIGH")) else 0
            conn.execute(
                "UPDATE observations SET sr_reviewed = 1, sr_species_latin = ?, sr_reviewed_by = ?, sr_reviewed_at = ?,"
                " review_status = ?, training_eligible = ?, priority_bonus = ? WHERE obs_uuid = ?",
                (final_latin, user, now_iso(), SR_APPROVED, 0 if clean else 1, prio, obs_uuid))
        elif decision == "send_back":
            conn.execute(
                "UPDATE observations SET sr_reviewed = 0, sr_species_latin = NULL, sr_reviewed_by = ?, sr_reviewed_at = ?,"
                " review_status = ?, training_eligible = 0 WHERE obs_uuid = ?",
                (user, now_iso(), NEEDS_SR_CHECK, obs_uuid))
        else:  # reject: unusable record (blurry, wrong site, duplicate)
            conn.execute(
                "UPDATE observations SET sr_reviewed = 1, sr_species_latin = NULL, sr_reviewed_by = ?,"
                " sr_reviewed_at = ?, review_status = ?, training_eligible = 0 WHERE obs_uuid = ?",
                (user, now_iso(), REJECTED, obs_uuid))
        o2 = refresh_obs(conn, obs_uuid)
        sync_training(conn, s, obs_uuid)
        audit(conn, obs_uuid, "SR_REVIEW", user, old, o2["species_latin"], o2["review_status"],
              f"{decision}" + (f": {comment}" if comment else ""))
        return {"status": decision, "obs_uuid": obs_uuid, "review_status": o2["review_status"],
                "species_latin": o2["species_latin"]}

    return run_op(conn, op_uuid, user, "sr_review", do)


def sync_training(conn: sqlite3.Connection, s: Settings, obs_uuid: str) -> None:
    """Training folder mirrors the database: only SR-approved observation photos, under their species."""
    o = dict(get_obs(conn, obs_uuid))
    photos = conn.execute("SELECT photo_uuid, file_path FROM photos WHERE obs_uuid = ?", (obs_uuid,)).fetchall()
    keep_dir = None
    if o["training_eligible"] and o["review_status"] == SR_APPROVED and o["species_latin"] not in (
            None, catalog.UNKNOWN, catalog.NONE_OBSERVED):
        keep_dir = safe_child(s.training_dir, latin_slug(o["species_latin"]))
    for p in photos:
        name = f"{p['photo_uuid']}.jpg"
        for existing in s.training_dir.glob(f"*/{name}"):
            if keep_dir is None or existing.parent.resolve() != keep_dir:
                existing.unlink(missing_ok=True)
        if keep_dir is not None:
            src = s.data_dir / p["file_path"]
            if src.exists() and not (keep_dir / name).exists():
                imaging.training_copy(src, keep_dir / name)


def bulk_approve_candidates(conn: sqlite3.Connection, site_id: Optional[str] = None) -> list[dict]:
    """Crew agreed with a High-confidence AI call, not prohibited: safe to approve after a spot check."""
    q = ("SELECT obs_uuid, site_id, species_latin, species_common, crew_user, ai_confidence FROM observations"
         " WHERE review_status = 'CREW_SCREENED' AND record_type = 'OBSERVATION' AND crew_screened = 1"
         " AND crew_species_latin = ai_species_latin AND ai_confidence = 'High' AND crew_flag_for_sr = 0"
         " AND IFNULL(alberta_status,'') != 'Prohibited Noxious'")
    args: list[Any] = []
    if site_id:
        q += " AND site_id = ?"
        args.append(sanitize_site_id(site_id))
    return [dict(r) for r in conn.execute(q + " ORDER BY site_id, species_latin LIMIT 500", args).fetchall()]


# ---------------------------------------------------------------- reads

QUEUE_FILTERS = {
    "senior": ("NEEDS_SR_CHECK", "CREW_SCREENED"),
    "needs_check": ("NEEDS_SR_CHECK",),
    "crew_screened": ("CREW_SCREENED",),
    "ai_only": ("AI_ONLY",),
    "pending_ai": ("AI_PENDING",),
    "approved": ("SR_APPROVED",),
    "rejected": ("REJECTED",),
}


def obs_public(o: sqlite3.Row | dict, photos: Optional[list] = None) -> dict:
    d = dict(o)
    d.pop("geom", None)
    d["ai_top3"] = json.loads(d["ai_top3"]) if d.get("ai_top3") else []
    if photos is not None:
        d["photos"] = photos
    return d


def list_queue(conn: sqlite3.Connection, which: str, site_id: Optional[str], limit: int = 200) -> list[dict]:
    statuses = QUEUE_FILTERS.get(which)
    q = "SELECT * FROM observations WHERE 1=1"
    args: list[Any] = []
    if statuses:
        q += f" AND review_status IN ({','.join('?' * len(statuses))})"
        args += list(statuses)
    if site_id:
        q += " AND site_id = ?"
        args.append(sanitize_site_id(site_id))
    # senior queue: needs-check first, prohibited first, oldest first
    q += (" ORDER BY CASE review_status WHEN 'NEEDS_SR_CHECK' THEN 0 ELSE 1 END,"
          " CASE alberta_status WHEN 'Prohibited Noxious' THEN 0 ELSE 1 END, created_at LIMIT ?")
    args.append(max(1, min(limit, 1000)))
    return [obs_public(r) for r in conn.execute(q, args).fetchall()]


def obs_detail(conn: sqlite3.Connection, obs_uuid: str) -> dict:
    obs_uuid = clean_uuid(obs_uuid, "observation id")
    o = get_obs(conn, obs_uuid)
    photos = [dict(p) for p in conn.execute(
        "SELECT photo_uuid, angle_index, width, height, tag_status, heading_deg FROM photos WHERE obs_uuid = ?"
        " ORDER BY angle_index, fid", (obs_uuid,)).fetchall()]
    history = [dict(r) for r in conn.execute(
        "SELECT stage, actor, old_species_latin, new_species_latin, review_status, comment, created_at"
        " FROM observation_reviews WHERE obs_uuid = ? ORDER BY fid", (obs_uuid,)).fetchall()]
    d = obs_public(o, photos)
    d["history"] = history
    poly = conn.execute("SELECT area_m2, vertex_count FROM patch_polygons WHERE obs_uuid = ?", (obs_uuid,)).fetchone()
    d["patch"] = dict(poly) if poly else None
    return d


def my_observations(conn: sqlite3.Connection, user: str, since: Optional[str], limit: int = 300) -> list[dict]:
    q = ("SELECT obs_uuid, site_id, record_type, captured_at, review_status, ai_status, ai_top3, ai_confidence,"
         " ai_species_latin, crew_screened, crew_species_latin, crew_proposed_name, sr_reviewed, species_latin,"
         " species_common, alberta_status, photo_count, patch_area_m2, updated_at"
         " FROM observations WHERE crew_user = ?")
    args: list[Any] = [user]
    t = clean_time(since) if since else None
    if t:
        q += " AND updated_at >= ?"
        args.append(t)
    q += " ORDER BY updated_at DESC LIMIT ?"
    args.append(max(1, min(limit, 1000)))
    return [obs_public(r) for r in conn.execute(q, args).fetchall()]


def readiness(conn: sqlite3.Connection, s: Settings) -> list[dict]:
    out = []
    for sp in catalog.active_species(conn):
        r = conn.execute(
            "SELECT COUNT(*) n, COUNT(DISTINCT site_id) sites,"
            " COUNT(DISTINCT CASE WHEN phenology NOT IN ('unknown','n/a') THEN phenology END) stages"
            " FROM observations WHERE review_status = 'SR_APPROVED' AND training_eligible = 1 AND species_latin = ?",
            (sp["latin"],)).fetchone()
        pending = conn.execute(
            "SELECT COUNT(*) FROM observations WHERE review_status NOT IN ('SR_APPROVED','REJECTED')"
            " AND species_latin = ?", (sp["latin"],)).fetchone()[0]
        stages_list = [x[0] for x in conn.execute(
            "SELECT DISTINCT phenology FROM observations WHERE review_status = 'SR_APPROVED' AND species_latin = ?"
            " AND phenology NOT IN ('unknown','n/a') ORDER BY 1", (sp["latin"],)).fetchall()]
        n, sites, stages = r["n"], r["sites"], r["stages"]
        if n == 0:
            prio = "HIGH: no verified samples yet"
        elif n < s.target_per_species // 3 or stages < s.target_stages:
            prio = "HIGH: need more plants and growth stages"
        elif n < s.target_per_species or sites < s.target_sites:
            prio = "MEDIUM: keep collecting, try new sites"
        else:
            prio = "READY: only log big patches or new stages"
        out.append({"latin": sp["latin"], "common": sp["common"], "status": sp["status"],
                    "category": sp["category"], "verified": n, "sites": sites, "stages": stages_list,
                    "pending_review": pending,
                    "percent": min(100, round(100 * n / max(1, s.target_per_species))), "priority": prio})
    out.sort(key=lambda d: (not d["priority"].startswith("HIGH"), STATUS_PRIORITY.get(d["status"], 9),
                            d["verified"], d["common"]))
    return out


RANKS = [(1500, "Botanical Ranger"), (750, "Noxious Hunter"), (300, "Weed Wrangler"), (100, "Field Spotter"),
         (0, "Seedling")]


def observation_points(o: dict) -> int:
    """Points for one observation (not per photo). Quality earns points; volume alone doesn't."""
    if o["review_status"] == REJECTED:
        return 0
    if o["record_type"] == "CLEAN_SITE":
        return 20
    pts = 10
    pts += min(o["photo_count"], 4) * 5            # distinct angles, capped
    if o["gps_accuracy_m"] is not None and 0 < o["gps_accuracy_m"] <= 5:
        pts += 5
    if o["patch_area_m2"] and o["patch_area_m2"] > 0:
        pts += 15
    if o["phenology"] not in ("unknown", "n/a"):
        pts += 3
    if o["review_status"] == SR_APPROVED:
        status = o["alberta_status"]
        pts += 40 if status == "Prohibited Noxious" else 10 if status == "Noxious" else 0
        if o["crew_screened"] and o["crew_species_latin"] == o["sr_species_latin"]:
            pts += 20                                # crew called it right
        if o["priority_bonus"]:
            pts *= 2                                 # helped a species we needed
    return pts


def leaderboard(conn: sqlite3.Connection, days: Optional[int] = None) -> list[dict]:
    q = "SELECT * FROM observations"
    args: list[Any] = []
    if days:
        q += " WHERE julianday('now') - julianday(created_at) <= ?"
        args.append(int(days))
    scores: dict[str, dict] = {}
    for r in conn.execute(q, args).fetchall():
        o = dict(r)
        sc = scores.setdefault(o["crew_user"], {"user": o["crew_user"], "points": 0, "observations": 0,
                                                "approved": 0, "crew_correct": 0, "patches": 0, "clean_sites": 0})
        sc["points"] += observation_points(o)
        sc["observations"] += 1
        if o["review_status"] == SR_APPROVED:
            sc["approved"] += 1
            if o["crew_screened"] and o["crew_species_latin"] == o["sr_species_latin"]:
                sc["crew_correct"] += 1
        if o["patch_area_m2"]:
            sc["patches"] += 1
        if o["record_type"] == "CLEAN_SITE":
            sc["clean_sites"] += 1
    board = sorted(scores.values(), key=lambda d: d["points"], reverse=True)
    for d in board:
        d["rank"] = next(name for floor, name in RANKS if d["points"] >= floor)
    return board


def similar_unknowns(conn: sqlite3.Connection, obs_uuid: str, min_cos: float = 0.85, limit: int = 12) -> list[dict]:
    """Other unknown / not-listed plants that look like this one (mean BioCLIP embedding)."""
    import numpy as np

    obs_uuid = clean_uuid(obs_uuid, "observation id")

    def mean_vec(oid: str):
        rows = conn.execute("SELECT e.vec FROM embeddings e JOIN photos p ON p.photo_uuid = e.photo_uuid"
                            " WHERE p.obs_uuid = ?", (oid,)).fetchall()
        if not rows:
            return None
        v = np.mean([np.frombuffer(r["vec"], dtype=np.float32) for r in rows], axis=0)
        n = np.linalg.norm(v)
        return v / n if n else None

    target = mean_vec(obs_uuid)
    if target is None:
        return []
    out = []
    for r in conn.execute("SELECT obs_uuid, site_id, crew_proposed_name, review_status, created_at FROM observations"
                          " WHERE obs_uuid != ? AND species_latin = ? AND review_status != 'REJECTED'",
                          (obs_uuid, catalog.UNKNOWN)).fetchall():
        v = mean_vec(r["obs_uuid"])
        if v is None or v.shape != target.shape:
            continue
        cos = float(np.dot(target, v))
        if cos >= min_cos:
            out.append({**dict(r), "similarity": round(cos, 3)})
    out.sort(key=lambda d: d["similarity"], reverse=True)
    return out[:limit]


def sites(conn: sqlite3.Connection) -> list[dict]:
    return [dict(r) for r in conn.execute(
        "SELECT site_id, COUNT(*) observations, MAX(created_at) last_visit,"
        " SUM(CASE WHEN review_status = 'SR_APPROVED' THEN 1 ELSE 0 END) approved"
        " FROM observations GROUP BY site_id ORDER BY last_visit DESC").fetchall()]
