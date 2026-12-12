"""Species catalog: lives in the database's `species` table.

species_catalog.json is only the seed. Seniors can add species from the review
page; those go straight into the table. The catalog version is a hash of the
active rows, so phones and the tagger know when to refresh.
"""
from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from pathlib import Path

from .db import now_iso, set_meta

STATUSES = ("Prohibited Noxious", "Noxious", "Not regulated")
CATEGORIES = ("regulated", "watch", "lookalike", "native", "agronomic")
ORIGINS = ("native", "introduced")

# Pseudo-species that are never in the catalog
UNKNOWN = "UNKNOWN"
NONE_OBSERVED = "NONE_OBSERVED"

_LATIN_RE = re.compile(r"^[A-Z][a-z]+( [a-z\-]+\.?)?( (subsp|var)\. [a-z\-]+)?$")


def valid_latin(latin: str) -> bool:
    """'Cirsium arvense', 'Salix spp.', 'Genus' or with subsp./var."""
    return bool(_LATIN_RE.match(latin or ""))


def validate_species(d: dict) -> dict:
    latin = str(d.get("latin", "")).strip()
    common = str(d.get("common", "")).strip()
    status = str(d.get("status", "")).strip()
    category = str(d.get("category", "")).strip()
    origin = str(d.get("origin", "introduced")).strip()
    if not valid_latin(latin):
        raise ValueError(f"'{latin}' doesn't look like a Latin name (e.g. 'Cirsium arvense')")
    if not common or len(common) > 80:
        raise ValueError("common name is required (80 characters max)")
    if status not in STATUSES:
        raise ValueError(f"status must be one of: {', '.join(STATUSES)}")
    if category not in CATEGORIES:
        raise ValueError(f"category must be one of: {', '.join(CATEGORIES)}")
    if origin not in ORIGINS:
        raise ValueError("origin must be 'native' or 'introduced'")
    return {
        "latin": latin, "common": common, "status": status, "category": category, "origin": origin,
        "description": str(d.get("description", "")).strip()[:400],
        "notes": str(d.get("notes", "")).strip()[:400],
    }


def import_seed(conn: sqlite3.Connection, seed_path: Path, actor: str = "catalog") -> int:
    """Insert new species and refresh text/status of existing ones. Never deletes."""
    doc = json.loads(seed_path.read_text(encoding="utf-8"))
    rows = doc["species"] if isinstance(doc, dict) else doc
    n = 0
    for raw in rows:
        s = validate_species(raw)
        conn.execute(
            """INSERT INTO species (latin, common, status, category, origin, description, notes, added_by, added_at)
               VALUES (:latin, :common, :status, :category, :origin, :description, :notes, :by, :at)
               ON CONFLICT(latin) DO UPDATE SET common = excluded.common, status = excluded.status,
                 category = excluded.category, origin = excluded.origin,
                 description = excluded.description, notes = excluded.notes""",
            {**s, "by": actor, "at": now_iso()})
        n += 1
    if isinstance(doc, dict) and "regulation" in doc:
        set_meta(conn, "regulation", json.dumps(doc["regulation"]))
    refresh_version(conn)
    return n


def add_species(conn: sqlite3.Connection, d: dict, actor: str) -> dict:
    s = validate_species(d)
    if conn.execute("SELECT 1 FROM species WHERE latin = ?", (s["latin"],)).fetchone():
        raise ValueError(f"{s['latin']} is already in the catalog")
    conn.execute(
        """INSERT INTO species (latin, common, status, category, origin, description, notes, added_by, added_at)
           VALUES (:latin, :common, :status, :category, :origin, :description, :notes, :by, :at)""",
        {**s, "by": actor, "at": now_iso()})
    refresh_version(conn)
    return s


def active_species(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute(
        "SELECT latin, common, status, category, origin, description, notes FROM species "
        "WHERE active = 1 ORDER BY latin").fetchall()
    return [dict(r) for r in rows]


def by_latin(conn: sqlite3.Connection, latin: str) -> dict | None:
    r = conn.execute("SELECT latin, common, status, category, origin FROM species WHERE latin = ? AND active = 1",
                     (latin,)).fetchone()
    return dict(r) if r else None


def compute_version(species: list[dict]) -> str:
    h = hashlib.sha256()
    for s in sorted(species, key=lambda x: x["latin"]):
        h.update(json.dumps([s["latin"], s["common"], s["status"], s["description"]]).encode())
    return h.hexdigest()[:16]


def refresh_version(conn: sqlite3.Connection) -> str:
    v = compute_version(active_species(conn))
    set_meta(conn, "catalog_version", v)
    return v
