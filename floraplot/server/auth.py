"""Per-person tokens.

Tokens are long random strings handed out once by `manage.py add-user`. The
database stores only their SHA-256 hash, so a copied database or backup
doesn't leak working tokens. Lookup is by hash (an attacker can't steer the
hash, so the index lookup doesn't leak anything useful by timing), followed
by a constant-time compare.
"""
from __future__ import annotations

import hashlib
import hmac
import secrets
import sqlite3
from typing import Optional

from .db import now_iso

ROLES = ("crew", "sr", "tagger")


def new_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def lookup(conn: sqlite3.Connection, token: Optional[str]) -> Optional[dict]:
    if not token or len(token) < 20 or len(token) > 200:
        return None
    h = hash_token(token)
    row = conn.execute("SELECT user, role, token_hash, active FROM users WHERE token_hash = ?", (h,)).fetchone()
    if not row or not row["active"] or not hmac.compare_digest(row["token_hash"], h):
        return None
    # write at most every 5 minutes so reads don't queue behind uploads
    conn.execute("UPDATE users SET last_seen_at = ? WHERE user = ? AND (last_seen_at IS NULL"
                 " OR julianday('now') - julianday(last_seen_at) > 0.0035)", (now_iso(), row["user"]))
    return {"user": row["user"], "role": row["role"]}


def add_user(conn: sqlite3.Connection, user: str, role: str) -> str:
    """Create or re-issue a user. Returns the new token (shown once)."""
    if role not in ROLES:
        raise ValueError(f"role must be one of {ROLES}")
    clean = "".join(ch for ch in user.strip().lower() if ch.isalnum() or ch in "._-")[:40]
    if not clean:
        raise ValueError("user name must use letters, numbers, dot, dash or underscore")
    token = new_token()
    conn.execute(
        "INSERT INTO users (user, role, token_hash, active, created_at) VALUES (?,?,?,1,?)"
        " ON CONFLICT(user) DO UPDATE SET role = excluded.role, token_hash = excluded.token_hash, active = 1",
        (clean, role, hash_token(token), now_iso()))
    return token


def revoke(conn: sqlite3.Connection, user: str) -> bool:
    cur = conn.execute("UPDATE users SET active = 0 WHERE user = ?", (user.strip().lower(),))
    return cur.rowcount > 0


def any_users(conn: sqlite3.Connection) -> bool:
    return conn.execute("SELECT 1 FROM users WHERE active = 1 AND role IN ('crew','sr') LIMIT 1").fetchone() is not None
