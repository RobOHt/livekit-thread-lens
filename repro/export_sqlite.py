"""Decode any LiveKit Agents 2.0 SQLite thread database (AT_*.sqlite) into structured JSON.

LiveKit Agents 2.0 stores structured payloads (items, tasks, partitions, events,
context_scopes) in SQLite 3.45+ binary JSONB columns. This helper uses SQLite's
native json(...) function to extract clean JSON for inspection or loading into ThreadLens.

Usage:
    python repro/export_sqlite.py path/to/AT_xxxx.sqlite [--out decoded.json]
"""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
from pathlib import Path
from typing import Any


def _maybe_json(val: Any) -> Any:
    if val is None:
        return None
    if isinstance(val, str):
        try:
            return json.loads(val)
        except json.JSONDecodeError:
            return val
    return val


def decode_thread_sqlite(db_path: str | Path) -> dict[str, Any]:
    path = Path(db_path)
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    try:
        tables = {
            r["name"]
            for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }

        schema_version = None
        if "schema_version" in tables:
            row = con.execute("SELECT version FROM schema_version LIMIT 1").fetchone()
            schema_version = row["version"] if row else None

        partitions = []
        if "partitions" in tables:
            for r in con.execute(
                "SELECT partition_key, version, json(state) AS state_json, "
                "lease_holder, lease_token, lease_expires_at_ms, drained_id "
                "FROM partitions ORDER BY partition_key"
            ):
                partitions.append(
                    {
                        "partition_key": r["partition_key"],
                        "version": r["version"],
                        "state": _maybe_json(r["state_json"]),
                        "lease_holder": r["lease_holder"],
                        "lease_token": r["lease_token"],
                        "lease_expires_at_ms": r["lease_expires_at_ms"],
                        "drained_id": r["drained_id"],
                    }
                )

        items = []
        if "items" in tables:
            for r in con.execute(
                "SELECT pos, id, partition_key, seq, message_id, json(payload) AS payload_json "
                "FROM items ORDER BY pos"
            ):
                items.append(
                    {
                        "pos": r["pos"],
                        "id": r["id"],
                        "partition_key": r["partition_key"],
                        "seq": r["seq"],
                        "message_id": r["message_id"],
                        "payload": _maybe_json(r["payload_json"]),
                    }
                )

        tasks = []
        if "tasks" in tables:
            for r in con.execute(
                "SELECT pos, task_id, partition_key, endpoint, name, message_id, status, "
                "updated_at_ms, json(data) AS data_json, "
                "CASE WHEN internal IS NOT NULL THEN json(internal) ELSE NULL END AS internal_json "
                "FROM tasks ORDER BY pos"
            ):
                tasks.append(
                    {
                        "pos": r["pos"],
                        "task_id": r["task_id"],
                        "partition_key": r["partition_key"],
                        "endpoint": r["endpoint"],
                        "name": r["name"],
                        "message_id": r["message_id"],
                        "status": r["status"],
                        "updated_at_ms": r["updated_at_ms"],
                        "data": _maybe_json(r["data_json"]),
                        "internal": _maybe_json(r["internal_json"]),
                    }
                )

        events = []
        if "events" in tables:
            cols = [c["name"] for c in con.execute("PRAGMA table_info(events)").fetchall()]
            select_parts = [
                f"CASE WHEN typeof({c})='blob' THEN json({c}) ELSE {c} END AS {c}"
                for c in cols
            ]
            for r in con.execute(f"SELECT {', '.join(select_parts)} FROM events"):
                events.append({c: _maybe_json(r[c]) for c in cols})

        context_scopes = []
        if "context_scopes" in tables:
            cols = [c["name"] for c in con.execute("PRAGMA table_info(context_scopes)").fetchall()]
            select_parts = [
                f"CASE WHEN typeof({c})='blob' THEN json({c}) ELSE {c} END AS {c}"
                for c in cols
            ]
            for r in con.execute(f"SELECT {', '.join(select_parts)} FROM context_scopes"):
                context_scopes.append({c: _maybe_json(r[c]) for c in cols})

        applied_writes = []
        if "applied_writes" in tables:
            for r in con.execute(
                "SELECT id, applied_at_ms FROM applied_writes ORDER BY applied_at_ms"
            ):
                applied_writes.append({"id": r["id"], "applied_at_ms": r["applied_at_ms"]})

        return {
            "file": path.name,
            "thread_id": path.stem,
            "file_size_bytes": os.path.getsize(path),
            "schema_version": schema_version,
            "tables": sorted(tables),
            "partitions": partitions,
            "items": items,
            "tasks": tasks,
            "events": events,
            "context_scopes": context_scopes,
            "applied_writes": applied_writes,
        }
    finally:
        con.close()


def main() -> None:
    ap = argparse.ArgumentParser(description="Decode a LiveKit Agents 2.0 AT_*.sqlite thread file")
    ap.add_argument("sqlite_path", help="Path to AT_*.sqlite")
    ap.add_argument("--out", help="Write decoded JSON to file instead of stdout")
    args = ap.parse_args()
    decoded = decode_thread_sqlite(args.sqlite_path)
    text = json.dumps(decoded, indent=2, ensure_ascii=False)
    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
        print(f"Wrote {args.out} ({len(text)} bytes)")
    else:
        print(text)


if __name__ == "__main__":
    main()
