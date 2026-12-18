"""
Persistence (SQLite via the standard library).

All SQL lives in this module behind small functions, so moving to PostgreSQL
later means swapping the connection factory and placeholders here only.
"""
from __future__ import annotations

import json
import os
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path

DB_PATH = Path(os.environ.get("EVOS_DB", Path(__file__).resolve().parents[1] / "evos.db"))
_lock = threading.Lock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, created_at TEXT, config TEXT);
CREATE TABLE IF NOT EXISTS samples (run_id TEXT, t REAL, current REAL, voltage REAL, temperature REAL,
    vibration REAL, rpm REAL, operating_time REAL, PRIMARY KEY (run_id, t));
CREATE TABLE IF NOT EXISTS predictions (run_id TEXT, t REAL, model TEXT, condition TEXT, probabilities TEXT,
    source TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS events (run_id TEXT, t REAL, kind TEXT, message TEXT, created_at TEXT);
"""


def _conn() -> sqlite3.Connection:
    c = sqlite3.connect(DB_PATH, check_same_thread=False)
    c.row_factory = sqlite3.Row
    return c


def init() -> None:
    with _lock, _conn() as c:
        c.executescript(SCHEMA)


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def create_run(run_id: str, config: dict) -> None:
    with _lock, _conn() as c:
        c.execute("INSERT OR REPLACE INTO runs VALUES (?,?,?)", (run_id, now(), json.dumps(config)))


def add_sample(run_id: str, s: dict) -> None:
    with _lock, _conn() as c:
        c.execute(
            "INSERT OR REPLACE INTO samples VALUES (?,?,?,?,?,?,?,?)",
            (run_id, s["t"], s.get("current"), s.get("voltage"), s.get("temperature"), s.get("vibration"), s.get("rpm"), s.get("operating_time")),
        )


def add_prediction(run_id: str, t: float, model: str, condition: str, probs: dict, source: str) -> None:
    with _lock, _conn() as c:
        c.execute("INSERT INTO predictions VALUES (?,?,?,?,?,?,?)", (run_id, t, model, condition, json.dumps(probs), source, now()))


def add_event(run_id: str, t: float, kind: str, message: str) -> None:
    with _lock, _conn() as c:
        c.execute("INSERT INTO events VALUES (?,?,?,?,?)", (run_id, t, kind, message, now()))


def history(run_id: str, limit: int) -> dict:
    with _lock, _conn() as c:
        samples = [dict(r) for r in c.execute("SELECT * FROM samples WHERE run_id=? ORDER BY t DESC LIMIT ?", (run_id, limit))]
        preds = [dict(r) for r in c.execute("SELECT * FROM predictions WHERE run_id=? ORDER BY t DESC LIMIT ?", (run_id, limit))]
        events = [dict(r) for r in c.execute("SELECT * FROM events WHERE run_id=? ORDER BY t DESC", (run_id,))]
    for p in preds:
        p["probabilities"] = json.loads(p["probabilities"])
    return {"run_id": run_id, "samples": samples[::-1], "predictions": preds[::-1], "events": events[::-1]}
