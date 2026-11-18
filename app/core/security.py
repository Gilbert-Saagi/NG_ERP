import hashlib
import secrets
from datetime import UTC, datetime, timedelta

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError

from app.core.config import get_settings

password_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return password_hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError):
        return False


def new_token() -> tuple[str, str]:
    token = secrets.token_urlsafe(32)
    return token, hashlib.sha256(token.encode()).hexdigest()


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def expiry(days: int | None = None) -> datetime:
    lifetime = days if days is not None else get_settings().session_ttl_days
    return datetime.now(UTC) + timedelta(days=lifetime)


def csrf_for(session_token: str) -> str:
    secret = get_settings().secret_key.encode()
    return hashlib.sha256(secret + session_token.encode()).hexdigest()
