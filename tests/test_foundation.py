from uuid import UUID

from app.core.ids import uuid7
from app.core.security import hash_password, new_token, token_digest, verify_password


def test_uuid7_ids_have_version_and_variant() -> None:
    first = uuid7()
    assert first.version == 7
    assert first.variant == UUID("00000000-0000-0000-8000-000000000000").variant


def test_password_hash_and_verification() -> None:
    password_hash = hash_password("uganda-farm-2026")
    assert password_hash != "uganda-farm-2026"
    assert verify_password(password_hash, "uganda-farm-2026")
    assert not verify_password(password_hash, "wrong-password")


def test_tokens_are_random_and_only_digest_is_persisted() -> None:
    token_a, digest_a = new_token()
    token_b, digest_b = new_token()
    assert token_a != token_b
    assert digest_a == token_digest(token_a)
    assert digest_b == token_digest(token_b)
    assert token_a != digest_a
