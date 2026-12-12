"""SQLite / GeoPackage storage.

floraplot.gpkg is a real GeoPackage, so QGIS opens it directly, but the server
talks to it as plain SQLite: one row inserted or updated per change, inside a
transaction. No whole-file rewrites, no table drops, so other layers are never
touched and QGIS can stay open (WAL mode lets readers and the writer coexist).

Layers QGIS will show:
  observations      points (one per plant / patch / clean-site record)
  patch_polygons    polygons (patch outlines walked by the crew)
  photos            table (one row per photo, several per observation)
  observation_reviews  table (audit history)
  species           table (the live catalog)
Internal tables (not registered as layers): users, applied_ops, embeddings, meta.
"""
from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from . import geo

GPKG_APPLICATION_ID = 0x47504B47  # "GPKG"
GPKG_USER_VERSION = 10300
SCHEMA_VERSION = 1


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def connect(path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(path, timeout=15, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 15000")
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


@contextmanager
def write_tx(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """BEGIN IMMEDIATE so two writers queue up instead of failing half way."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    else:
        conn.execute("COMMIT")


_SCHEMA = """
CREATE TABLE IF NOT EXISTS gpkg_spatial_ref_sys (
  srs_name TEXT NOT NULL, srs_id INTEGER PRIMARY KEY, organization TEXT NOT NULL,
  organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);
CREATE TABLE IF NOT EXISTS gpkg_contents (
  table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE,
  description TEXT DEFAULT '', last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER,
  CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id));
CREATE TABLE IF NOT EXISTS gpkg_geometry_columns (
  table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL,
  srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL,
  CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name),
  CONSTRAINT fk_gc_tn FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name),
  CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id));

CREATE TABLE IF NOT EXISTS observations (
  fid INTEGER PRIMARY KEY AUTOINCREMENT,
  geom POINT,
  obs_uuid TEXT NOT NULL UNIQUE,
  record_type TEXT NOT NULL DEFAULT 'OBSERVATION',      -- OBSERVATION | CLEAN_SITE
  source_type TEXT NOT NULL DEFAULT 'CREW_PHONE',
  site_id TEXT NOT NULL,
  crew_user TEXT NOT NULL,
  captured_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  lon REAL, lat REAL, easting REAL, northing REAL,
  gps_accuracy_m REAL, elev_m REAL,
  positioning_source TEXT NOT NULL DEFAULT 'PHONE_GPS',
  location_note TEXT NOT NULL DEFAULT '',
  phenology TEXT NOT NULL DEFAULT 'unknown',
  patch_class TEXT NOT NULL DEFAULT 'unknown',
  patch_area_m2 REAL NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  photo_count INTEGER NOT NULL DEFAULT 0,
  ai_status TEXT NOT NULL DEFAULT 'PENDING',             -- PENDING | DONE | SKIPPED
  ai_species_latin TEXT, ai_species_common TEXT,
  ai_top3 TEXT, ai_similarity REAL, ai_probability REAL,
  ai_confidence TEXT,                                    -- High | Medium | Low | Unknown
  ai_catalog_version TEXT,
  crew_screened INTEGER NOT NULL DEFAULT 0,
  crew_species_latin TEXT, crew_proposed_name TEXT,
  crew_flag_for_sr INTEGER NOT NULL DEFAULT 0,
  crew_screened_by TEXT, crew_screened_at TEXT,
  sr_reviewed INTEGER NOT NULL DEFAULT 0,
  sr_species_latin TEXT, sr_reviewed_by TEXT, sr_reviewed_at TEXT,
  species_latin TEXT, species_common TEXT,
  alberta_status TEXT,
  review_status TEXT NOT NULL,
  training_eligible INTEGER NOT NULL DEFAULT 0,
  priority_bonus INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_obs_site ON observations(site_id);
CREATE INDEX IF NOT EXISTS ix_obs_status ON observations(review_status);
CREATE INDEX IF NOT EXISTS ix_obs_crew ON observations(crew_user);

CREATE TABLE IF NOT EXISTS patch_polygons (
  fid INTEGER PRIMARY KEY AUTOINCREMENT,
  geom POLYGON,
  obs_uuid TEXT NOT NULL UNIQUE REFERENCES observations(obs_uuid),
  site_id TEXT NOT NULL,
  area_m2 REAL NOT NULL,
  vertex_count INTEGER NOT NULL,
  species_latin TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS photos (
  fid INTEGER PRIMARY KEY AUTOINCREMENT,
  photo_uuid TEXT NOT NULL UNIQUE,
  obs_uuid TEXT NOT NULL REFERENCES observations(obs_uuid),
  angle_index INTEGER NOT NULL DEFAULT 1,
  file_path TEXT NOT NULL,                               -- relative to the data folder
  width INTEGER, height INTEGER, bytes INTEGER,
  captured_at TEXT, heading_deg REAL, tilt_deg REAL,
  uploaded_at TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  tag_status TEXT NOT NULL DEFAULT 'PENDING',            -- PENDING | DONE | FAILED | SKIPPED
  tag_catalog_version TEXT, tag_sims TEXT, tagged_at TEXT,
  tag_claimed_at TEXT, tag_attempts INTEGER NOT NULL DEFAULT 0, tag_error TEXT
);
CREATE INDEX IF NOT EXISTS ix_photos_obs ON photos(obs_uuid);
CREATE INDEX IF NOT EXISTS ix_photos_tag ON photos(tag_status);

CREATE TABLE IF NOT EXISTS observation_reviews (
  fid INTEGER PRIMARY KEY AUTOINCREMENT,
  obs_uuid TEXT NOT NULL,
  stage TEXT NOT NULL,                                   -- CREATED | AI_TAG | CREW_SCREEN | SR_REVIEW | EDIT
  actor TEXT NOT NULL,
  old_species_latin TEXT, new_species_latin TEXT,
  review_status TEXT, comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_reviews_obs ON observation_reviews(obs_uuid);

CREATE TABLE IF NOT EXISTS species (
  fid INTEGER PRIMARY KEY AUTOINCREMENT,
  latin TEXT NOT NULL UNIQUE,
  common TEXT NOT NULL,
  status TEXT NOT NULL,                                  -- Prohibited Noxious | Noxious | Not regulated
  category TEXT NOT NULL,                                -- regulated | watch | lookalike | native | agronomic
  origin TEXT NOT NULL DEFAULT 'introduced',
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  added_by TEXT NOT NULL DEFAULT 'catalog',
  added_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  user TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('crew', 'sr', 'tagger')),
  token_hash TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE TABLE IF NOT EXISTS applied_ops (
  op_uuid TEXT PRIMARY KEY,
  user TEXT NOT NULL,
  kind TEXT NOT NULL,
  response TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS embeddings (
  photo_uuid TEXT PRIMARY KEY,
  dim INTEGER NOT NULL,
  vec BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""

_LAYERS = [
    # table, data_type, description, geometry type or None
    ("observations", "features", "FloraPlot plant and weed observations", "POINT"),
    ("patch_polygons", "features", "Weed patch outlines walked by crews", "POLYGON"),
    ("photos", "attributes", "Photos attached to observations", None),
    ("observation_reviews", "attributes", "Audit history of AI, crew and senior calls", None),
    ("species", "attributes", "Live species catalog", None),
]


def init_db(path: Path) -> None:
    """Create or upgrade the GeoPackage. Safe to run on every start."""
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = connect(path)
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute(f"PRAGMA application_id = {GPKG_APPLICATION_ID}")
        conn.execute(f"PRAGMA user_version = {GPKG_USER_VERSION}")
        conn.executescript(_SCHEMA)
        with write_tx(conn):
            srs_rows = [
                ("Undefined cartesian SRS", -1, "NONE", -1, "undefined", "undefined cartesian coordinate reference system"),
                ("Undefined geographic SRS", 0, "NONE", 0, "undefined", "undefined geographic coordinate reference system"),
                ("WGS 84 geodetic", 4326, "EPSG", 4326,
                 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],'
                 'PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]', "longitude/latitude WGS84"),
                ("NAD83(CSRS) / UTM zone 11N", geo.TARGET_EPSG, "EPSG", geo.TARGET_EPSG,
                 geo.target_crs_wkt(), "FloraPlot working CRS"),
            ]
            conn.executemany(
                "INSERT OR IGNORE INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)", srs_rows)
            for table, dtype, desc, gtype in _LAYERS:
                conn.execute(
                    "INSERT OR IGNORE INTO gpkg_contents (table_name, data_type, identifier, description, srs_id)"
                    " VALUES (?,?,?,?,?)",
                    (table, dtype, table, desc, geo.TARGET_EPSG if gtype else None))
                if gtype:
                    conn.execute(
                        "INSERT OR IGNORE INTO gpkg_geometry_columns VALUES (?,?,?,?,0,0)",
                        (table, "geom", gtype, geo.TARGET_EPSG))
            conn.execute("INSERT OR IGNORE INTO meta VALUES ('schema_version', ?)", (str(SCHEMA_VERSION),))
    finally:
        conn.close()


def touch_layer(conn: sqlite3.Connection, table: str) -> None:
    conn.execute(
        "UPDATE gpkg_contents SET last_change = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE table_name = ?",
        (table,))


def get_meta(conn: sqlite3.Connection, key: str, default: str = "") -> str:
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def set_meta(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute("INSERT INTO meta (key, value) VALUES (?, ?) "
                 "ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, value))


def backup_to(src: Path, dest: Path) -> None:
    """Consistent snapshot using SQLite's online backup API (safe while the server runs)."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    s = sqlite3.connect(src)
    d = sqlite3.connect(dest)
    try:
        s.backup(d)
    finally:
        d.close()
        s.close()
