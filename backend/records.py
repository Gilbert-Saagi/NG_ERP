"""Persistence functions for active B-records batches."""

from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
DB_PATH = Path(os.environ.get("B_RECORDS_DB", ROOT / "data" / "b_records.sqlite3"))
DATABASE_URL = os.environ.get("DATABASE_URL", "")


class PostgresConnection:
    """Small adapter that keeps the existing SQLite-style query code usable."""
    def __init__(self, connection):
        self.connection = connection

    def execute(self, query, params=()):
        cursor = self.connection.cursor()
        cursor.execute(query.replace("?", "%s"), params)
        return cursor

    def executemany(self, query, rows):
        cursor = self.connection.cursor()
        cursor.executemany(query.replace("?", "%s"), rows)
        return cursor

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        if exc_type:
            self.connection.rollback()
        else:
            self.connection.commit()
        self.connection.close()


def connect_db() -> sqlite3.Connection:
    if DATABASE_URL:
        import psycopg
        from psycopg.rows import dict_row

        raw = psycopg.connect(DATABASE_URL, row_factory=dict_row)
        return PostgresConnection(raw)
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH)
    db.row_factory = sqlite3.Row
    db.execute(
        """CREATE TABLE IF NOT EXISTS active_batch (
               id INTEGER PRIMARY KEY CHECK (id = 1),
               batch_type TEXT NOT NULL,
               state_json TEXT NOT NULL,
               updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
           )"""
    )
    db.execute(
        """CREATE TABLE IF NOT EXISTS app_storage (
               storage_key TEXT PRIMARY KEY,
               storage_value TEXT NOT NULL,
               updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
           )"""
    )
    return db


def initialize_database() -> None:
    with connect_db():
        pass


def get_active_batch() -> dict | None:
    with connect_db() as db:
        row = db.execute(
            "SELECT batch_type, state_json, updated_at FROM active_batch WHERE id = 1"
        ).fetchone()
    if row is None:
        return None
    return {
        "type": row["batch_type"],
        "state": json.loads(row["state_json"]),
        "updatedAt": str(row["updated_at"]),
    }


def save_active_batch(batch_type: str, state: dict) -> None:
    serialized = json.dumps(state, ensure_ascii=False, separators=(",", ":"))
    with connect_db() as db:
        db.execute(
            """INSERT INTO active_batch (id, batch_type, state_json, updated_at)
               VALUES (1, ?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(id) DO UPDATE SET
                   batch_type = excluded.batch_type,
                   state_json = excluded.state_json,
                   updated_at = CURRENT_TIMESTAMP""",
            (batch_type, serialized),
        )


def get_app_storage() -> dict[str, str]:
    with connect_db() as db:
        rows = db.execute("SELECT storage_key, storage_value FROM app_storage").fetchall()
    return {row["storage_key"]: row["storage_value"] for row in rows}


def save_app_storage(items: dict[str, str]) -> None:
    with connect_db() as db:
        db.executemany(
            """INSERT INTO app_storage (storage_key, storage_value, updated_at)
               VALUES (?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(storage_key) DO UPDATE SET
                   storage_value = excluded.storage_value,
                   updated_at = CURRENT_TIMESTAMP""",
            items.items(),
        )


def delete_app_storage(storage_key: str) -> None:
    with connect_db() as db:
        db.execute("DELETE FROM app_storage WHERE storage_key = ?", (storage_key,))
