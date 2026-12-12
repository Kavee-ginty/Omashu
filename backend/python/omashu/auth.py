import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from .db import Error, conflict
from .models import Login

DEMO_ACCOUNTS = (
    ("demo-worker", "OmashuDemoWorker2026!", "worker"),
    ("demo-supervisor", "OmashuDemoSupervisor2026!", "supervisor"),
)


def password_key(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt, n=32768, r=8, p=3, maxmem=64 * 1024**2, dklen=64)


def ensure_demo_accounts(db):
    """Keep the public test logins available with the roles shown in the UI."""
    ids = []
    for username, password, role in DEMO_ACCOUNTS:
        salt = secrets.token_bytes(16)
        stored = f"scrypt1:{salt.hex()}:{password_key(password, salt).hex()}"
        user = db.execute(
            "INSERT INTO app_users (id,username,role,password_hash) VALUES (%s,%s,%s,%s) "
            "ON CONFLICT (username) DO UPDATE SET role=EXCLUDED.role,password_hash=EXCLUDED.password_hash "
            "RETURNING id",
            (uuid4(), username, role, stored),
        ).fetchone()
        ids.append(user["id"])
    db.execute("DELETE FROM sessions WHERE user_id = ANY(%s)", (ids,))


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def provision(db, username, password, role):
    credentials = Login(username=username, password=password)
    if len(password) < 12 or role not in ("worker", "supervisor"):
        raise ValueError("Use a password of at least 12 characters and a worker or supervisor role.")
    salt = secrets.token_bytes(16)
    stored = f"scrypt1:{salt.hex()}:{password_key(password, salt).hex()}"
    user = db.execute("INSERT INTO app_users (id,username,role,password_hash) VALUES (%s,%s,%s,%s) "
                      "ON CONFLICT DO NOTHING RETURNING id,username,role",
                      (uuid4(), credentials.username, role, stored)).fetchone()
    if not user:
        conflict("USERNAME_EXISTS", "That username is already in use.")
    return user


def login(db, credentials):
    record = db.execute("SELECT id,username,role,password_hash FROM app_users WHERE username=%s",
                        (credentials.username,)).fetchone()
    encoded = re.fullmatch(r"scrypt1:([a-f0-9]{32}):([a-f0-9]{128})", record["password_hash"]) if record else None
    salt, expected = (bytes.fromhex(encoded[1]), bytes.fromhex(encoded[2])) if encoded else (bytes(16), bytes(64))
    valid = secrets.compare_digest(password_key(credentials.password, salt), expected)
    if not (valid and encoded):
        raise Error(401, "INVALID_CREDENTIALS", "The username or password is incorrect.")
    record.pop("password_hash")
    token = secrets.token_urlsafe(32)
    expiration = datetime.now(timezone.utc) + timedelta(hours=12)
    db.execute("DELETE FROM sessions WHERE expires_at <= now()")
    db.execute("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (%s,%s,%s)",
               (token_hash(token), record["id"], expiration))
    return {"token": token, "expiresAt": expiration, "user": record}


def authenticate(db, authorization):
    match = re.fullmatch(r"Bearer ([A-Za-z0-9_-]{43})", authorization or "", re.IGNORECASE)
    if match:
        digest = token_hash(match[1])
        user = db.execute("SELECT u.id,u.username,u.role FROM sessions s JOIN app_users u ON u.id=s.user_id "
                          "WHERE s.token_hash=%s AND s.expires_at>now()", (digest,)).fetchone()
        if user:
            return user, digest
    raise Error(401, "AUTH_REQUIRED", "Sign in to continue.")

