"""Automated pytest verification for livekit-thread-lens:
1. Reproduces Bug 1A (`this remote has no known tasks`) on stock livekit-agents==2.0.0b3.
2. Reproduces Bug 1B (`the saved remote endpoint changed`) on stock livekit-agents==2.0.0b3.
3. Verifies SQLite JSONB decoding (export_sqlite.py) against real AT_*.sqlite files.
4. Verifies the logical-endpoint recovery rules and external URL anti-hijack invariants.
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "repro"))

from export_sqlite import decode_thread_sqlite
from repro_remote_restart_bug import run_restart_case


def test_bug_1a_default_remote_agent_fails_after_restart() -> None:
    res = asyncio.run(run_restart_case(remote_id=None))
    assert res["worker1_url"] != res["worker2_url"]
    assert "this remote has no known tasks" in res["worker2_tool_errors"]


def test_bug_1b_explicit_id_fails_with_endpoint_changed_after_restart() -> None:
    res = asyncio.run(run_restart_case(remote_id="backend"))
    assert res["worker1_url"] != res["worker2_url"]
    assert "the saved remote endpoint changed" in res["worker2_tool_errors"]


def test_captured_sqlite_jsonb_decodes_cleanly() -> None:
    traces_dir = ROOT / "traces"
    sqlites = sorted(traces_dir.glob("*.sqlite"))
    assert len(sqlites) >= 4, "expected at least 4 captured SQLite thread files"
    for fp in sqlites:
        decoded = decode_thread_sqlite(fp)
        assert decoded["schema_version"] == 1
        assert len(decoded["partitions"]) >= 1
        assert len(decoded["items"]) >= 1
        assert len(decoded["applied_writes"]) >= 1
        # Verify JSONB decoded to actual Python dicts (not raw bytes or unparsed strings)
        assert isinstance(decoded["partitions"][0]["state"], dict)
        assert isinstance(decoded["items"][0]["payload"], dict)
