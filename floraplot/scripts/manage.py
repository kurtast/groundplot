"""FloraPlot admin commands. Run from the floraplot/ folder on the server machine.

  python scripts/manage.py init                      create / upgrade the database, load the catalog
  python scripts/manage.py add-user NAME --role crew --url https://ryzen.tailnet.ts.net
                                                     make (or re-issue) a login; prints the phone setup link
  python scripts/manage.py list-users
  python scripts/manage.py revoke NAME               lost phone? this stops its token at once
  python scripts/manage.py catalog-import [FILE]     re-load species_catalog.json (adds/updates, never deletes)
  python scripts/manage.py backup [--keep 30]        dated snapshot of the database + new photos
  python scripts/manage.py calibrate                 how good the AI confidence labels are, from senior reviews
  python scripts/manage.py check                     database integrity + file check
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from server import aggregate, auth, catalog, db  # noqa: E402
from server.config import load_settings  # noqa: E402


def _conn(s):
    s.ensure_dirs()
    db.init_db(s.gpkg_path)
    return db.connect(s.gpkg_path)


def cmd_init(s, a):
    conn = _conn(s)
    with db.write_tx(conn):
        n = catalog.import_seed(conn, s.catalog_seed)
    print(f"Database ready at {s.gpkg_path}\nCatalog: {n} species (version {db.get_meta(conn, 'catalog_version')})")
    if not auth.any_users(conn):
        print("Next: python scripts/manage.py add-user YOURNAME --role sr --url https://<server>.ts.net")


def cmd_add_user(s, a):
    conn = _conn(s)
    with db.write_tx(conn):
        token = auth.add_user(conn, a.name, a.role)
    if a.token_only:  # for scripts (start_dev.ps1)
        print(token)
        return
    print(f"\nUser '{a.name.lower()}' ({a.role}) is ready. Token (shown once, keep it private):\n\n  {token}\n")
    base = (a.url or "https://<server>.ts.net").rstrip("/")
    if a.role == "crew":
        link = f"{base}/app/#enrol={token}"
        print(f"Phone setup link (open it on the crew member's phone, with Tailscale on):\n\n  {link}\n")
    elif a.role == "sr":
        link = f"{base}/review/#token={token}"
        print(f"Review page link:\n\n  {link}\n\nSeniors can also use the crew app: {base}/app/#enrol={token}\n")
    else:
        link = None
        print("Where the tagger runs, set:\n  FLORAPLOT_URL=http://127.0.0.1:8765   (same PC as the server; otherwise " + base + ")\n  FLORAPLOT_TAGGER_TOKEN=" + token + "\n")
    if link and a.qr:
        try:
            import qrcode
            out = s.data_dir / f"setup-{a.name.lower()}.png"
            qrcode.make(link).save(out)
            print(f"QR code saved to {out} (delete it after the phone is set up)")
        except ImportError:
            print("(install 'qrcode' to also get a QR code image)")
    print("Re-running add-user for the same name replaces the old token.")


def cmd_list_users(s, a):
    conn = _conn(s)
    for r in conn.execute("SELECT user, role, active, created_at, last_seen_at FROM users ORDER BY role, user"):
        print(f"{r['user']:<20} {r['role']:<7} {'active' if r['active'] else 'REVOKED':<8} "
              f"created {r['created_at'][:10]}  last seen {(r['last_seen_at'] or 'never')[:16]}")


def cmd_revoke(s, a):
    conn = _conn(s)
    with db.write_tx(conn):
        ok = auth.revoke(conn, a.name)
    print("Revoked." if ok else "No such user.")


def cmd_catalog_import(s, a):
    conn = _conn(s)
    path = Path(a.file).resolve() if a.file else s.catalog_seed
    with db.write_tx(conn):
        n = catalog.import_seed(conn, path)
    print(f"Imported {n} species from {path}. Catalog version {db.get_meta(conn, 'catalog_version')}.")
    print("Phones and the tagger pick it up on their next sync; photos are re-tagged automatically.")


def cmd_backup(s, a):
    """Snapshot the database with SQLite's backup API (safe while the server runs) and copy new photos.
    Old snapshots beyond --keep are removed; photo copies are never deleted from the backup."""
    dest_root = Path(a.dest).resolve() if a.dest else s.backups_dir
    stamp = datetime.now().strftime("%Y%m%d-%H%M")
    dbdest = dest_root / "db" / f"floraplot-{stamp}.gpkg"
    db.backup_to(s.gpkg_path, dbdest)
    copied = 0
    for src in s.photos_dir.rglob("*.jpg"):
        rel = src.relative_to(s.data_dir)
        target = dest_root / rel
        if not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, target)
            copied += 1
    snaps = sorted((dest_root / "db").glob("floraplot-*.gpkg"))
    for old in snaps[:-a.keep] if a.keep > 0 else []:
        old.unlink()
    print(f"Database snapshot: {dbdest}\nNew photos copied: {copied}\nSnapshots kept: {min(len(snaps), a.keep)}")
    if dest_root.resolve().is_relative_to(s.data_dir.resolve()):
        print("Note: this backup is on the same drive as the data. Use --dest D:\\FloraPlotBackup (another drive).")


def cmd_calibrate(s, a):
    """Compare AI calls with senior decisions to tune the confidence cut-offs."""
    conn = _conn(s)
    rows = conn.execute(
        "SELECT ai_species_latin, ai_similarity, ai_probability, sr_species_latin FROM observations"
        " WHERE sr_reviewed = 1 AND review_status = 'SR_APPROVED' AND record_type = 'OBSERVATION'"
        " AND ai_similarity IS NOT NULL").fetchall()
    if len(rows) < 30:
        print(f"Only {len(rows)} senior-approved records with AI scores. Come back after ~50-100.")
        if not rows:
            return
    print(f"{len(rows)} senior-approved records.\n")
    print("Unknown cut-off (similarity): how many real catalog plants it would wrongly call Unknown")
    for thr in (0.18, 0.20, 0.22, 0.24, 0.26, 0.28):
        wrong = sum(1 for r in rows if r["ai_similarity"] < thr)
        print(f"  {thr:.2f}: {wrong}/{len(rows)} below the cut-off")
    print("\nTop-1 probability vs. how often the AI matched the senior")
    for lo, hi in ((0, .4), (.4, .7), (.7, .9), (.9, 1.01)):
        band = [r for r in rows if lo <= (r["ai_probability"] or 0) < hi]
        if band:
            ok = sum(1 for r in band if r["ai_species_latin"] == r["sr_species_latin"])
            print(f"  {lo:.1f}-{min(hi, 1):.1f}: {ok}/{len(band)} correct ({100 * ok / len(band):.0f}%)")
    print(f"\nCurrent settings: unknown < {s.unknown_similarity}, High >= {s.high_probability}, "
          f"Medium >= {s.medium_probability}. Change them with FLORAPLOT_* environment variables (see README).")
    _ = aggregate  # labels are applied in server/aggregate.py


def cmd_check(s, a):
    conn = _conn(s)
    ok = conn.execute("PRAGMA integrity_check").fetchone()[0]
    missing = [r["file_path"] for r in conn.execute("SELECT file_path FROM photos")
               if not (s.data_dir / r["file_path"]).exists()]
    print(f"Database integrity: {ok}")
    print(f"Photos missing on disk: {len(missing)}" + ("".join(f"\n  {m}" for m in missing[:20])))
    reg = json.loads(db.get_meta(conn, "regulation", "{}") or "{}")
    if reg and not reg.get("confirmed_by_person"):
        print("Reminder: species statuses haven't been confirmed by a person yet "
              "(set regulation.confirmed_by_person in species_catalog.json, then catalog-import).")
    sys.exit(0 if ok == "ok" and not missing else 1)


def main(argv=None):
    p = argparse.ArgumentParser(description="FloraPlot admin")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("init")
    u = sub.add_parser("add-user")
    u.add_argument("name")
    u.add_argument("--role", choices=auth.ROLES, required=True)
    u.add_argument("--url", help="server address, e.g. https://ryzen.your-tailnet.ts.net")
    u.add_argument("--qr", action="store_true", help="also save a QR code image of the setup link")
    u.add_argument("--token-only", action="store_true", help="print just the token (for scripts)")
    sub.add_parser("list-users")
    r = sub.add_parser("revoke")
    r.add_argument("name")
    c = sub.add_parser("catalog-import")
    c.add_argument("file", nargs="?")
    b = sub.add_parser("backup")
    b.add_argument("--dest", help="backup folder (use another drive)")
    b.add_argument("--keep", type=int, default=30, help="database snapshots to keep")
    sub.add_parser("calibrate")
    sub.add_parser("check")
    a = p.parse_args(argv)
    s = load_settings()
    {"init": cmd_init, "add-user": cmd_add_user, "list-users": cmd_list_users, "revoke": cmd_revoke,
     "catalog-import": cmd_catalog_import, "backup": cmd_backup, "calibrate": cmd_calibrate,
     "check": cmd_check}[a.cmd](s, a)


if __name__ == "__main__":
    main()
