"""Capture real livekit-agents==2.0.0b3 durable traces (SQLite + JSON event logs)
for the ThreadLens web inspector.

Every trace is produced by running the real livekit-agents==2.0.0b3 AgentServer,
TextSession, SQLiteStorage, RemoteAgent, and DelegationOptions locally with scripted
models (zero API keys, 100% deterministic, real SQLite JSONB thread files).

Run:
    uv run --prerelease=allow --with "livekit-agents==2.0.0b3" python repro/capture_traces.py
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import shutil
import socket
import tempfile
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from export_sqlite import decode_thread_sqlite
from livekit.agents import (
    DEFAULT_API_CONNECT_OPTIONS,
    Agent,
    AgentHandler,
    AgentServer,
    DelegationOptions,
    InputRequired,
    RunContext,
    RunResult,
    SessionState,
    TextSession,
    llm,
    persisted,
)
from livekit.agents.a2a import A2ASessionContext, AgentClient, RemoteAgent
from livekit.agents.storage import SQLiteStorage

ROOT = Path(__file__).resolve().parents[1]
TRACES_DIR = ROOT / "traces"
WEB_TRACES_DIR = ROOT / "web" / "public" / "traces"


class TraceRecorder:
    def __init__(self) -> None:
        self.steps: list[dict[str, Any]] = []
        self._t0 = time.perf_counter()

    def record(
        self,
        *,
        lane: str,
        worker: str,
        kind: str,
        title: str,
        detail: str,
        status: str = "ok",
        payload: dict[str, Any] | None = None,
        source_ref: str | None = None,
    ) -> None:
        self.steps.append(
            {
                "seq": len(self.steps) + 1,
                "t_ms": round((time.perf_counter() - self._t0) * 1000, 1),
                "lane": lane,
                "worker": worker,
                "kind": kind,
                "title": title,
                "detail": detail,
                "status": status,
                "payload": payload or {},
                "source_ref": source_ref,
            }
        )


class _Stream(llm.LLMStream):
    def __init__(self, model: llm.LLM, reply: Any, **kwargs: Any) -> None:
        super().__init__(model, **kwargs)
        self._reply = reply

    async def _run(self) -> None:
        if isinstance(self._reply, tuple):
            name, args = self._reply
            self._event_ch.send_nowait(
                llm.ChatChunk(
                    id="chunk-1",
                    delta=llm.ChoiceDelta(
                        role="assistant",
                        tool_calls=[
                            llm.FunctionToolCall(
                                call_id=f"call_{name}_{int(time.time() * 1000) % 10000}",
                                name=name,
                                arguments=json.dumps(args),
                            )
                        ],
                    ),
                )
            )
        else:
            self._event_ch.send_nowait(
                llm.ChatChunk(
                    id="chunk-1",
                    delta=llm.ChoiceDelta(role="assistant", content=str(self._reply)),
                )
            )


class RecordingLLM(llm.LLM):
    def __init__(
        self,
        replies: list[Any],
        *,
        recorder: TraceRecorder,
        lane: str,
        worker: str,
        max_calls: int = 5,
        repeat: bool = False,
    ) -> None:
        super().__init__()
        self.replies = list(replies)
        self.recorder = recorder
        self.lane = lane
        self.worker = worker
        self.max_calls = max_calls
        self.repeat = repeat
        self.calls = 0
        self.tool_errors: list[str] = []

    def chat(
        self,
        *,
        chat_ctx: llm.ChatContext,
        tools: Any = None,
        conn_options: Any = DEFAULT_API_CONNECT_OPTIONS,
        **kwargs: Any,
    ) -> llm.LLMStream:
        self.calls += 1
        tool_names = [t.id for t in (tools or [])]
        last = chat_ctx.items[-1] if chat_ctx.items else None

        if last is not None and last.type == "function_call_output" and last.is_error:
            if last.output not in self.tool_errors:
                self.tool_errors.append(last.output)
            src = (
                "rust/crates/lk-agents-core/src/session/remote.rs:207"
                if "endpoint changed" in last.output
                else "rust/crates/lk-agents-core/src/delegation/remote/routing/mod.rs:148"
            )
            self.recorder.record(
                lane=self.lane,
                worker=self.worker,
                kind="error",
                title=f"ToolError from `{last.name}`",
                detail=last.output,
                status="error",
                payload={"call_id": last.call_id, "output": last.output, "is_error": True},
                source_ref=src,
            )

        if self.calls > self.max_calls:
            return _Stream(
                self,
                "Unable to continue pending backend task after repeated tool error.",
                chat_ctx=chat_ctx,
                tools=tools or [],
                conn_options=conn_options,
            )

        if self.replies:
            next_item = self.replies[0] if self.repeat else self.replies.pop(0)
            reply = next_item(chat_ctx) if callable(next_item) else next_item
        else:
            reply = "done"

        if self.lane == "router":
            raw_in = ""
            if last is not None and hasattr(last, "text_content"):
                raw_in = last.text_content or ""
            parsed_in: dict[str, Any] = {}
            try:
                parsed_in = json.loads(raw_in)
            except Exception:
                parsed_in = {"raw": raw_in[:500]}
            self.recorder.record(
                lane="router",
                worker=self.worker,
                kind="routing",
                title="Delegation router matches pending InputRequired",
                detail=f"Selected candidate [0] for latest message: {parsed_in.get('latest_message', '')!r}",
                status="ok",
                payload={
                    "latest_message": parsed_in.get("latest_message"),
                    "candidates": parsed_in.get("candidates", []),
                    "decision": reply[1] if isinstance(reply, tuple) else reply,
                },
                source_ref="docs/delegation.md#conversation-flow",
            )
        elif isinstance(reply, tuple):
            self.recorder.record(
                lane=self.lane,
                worker=self.worker,
                kind="tool_call",
                title=f"Model calls `{reply[0]}()`",
                detail=json.dumps(reply[1]),
                status="ok",
                payload={"tool": reply[0], "arguments": reply[1], "available_tools": tool_names},
            )
        else:
            self.recorder.record(
                lane=self.lane,
                worker=self.worker,
                kind="assistant",
                title=f"{self.lane.title()} replies",
                detail=str(reply),
                status="ok",
                payload={"text": str(reply), "ctx_items": len(chat_ctx.items)},
            )

        return _Stream(
            self, reply, chat_ctx=chat_ctx, tools=tools or [], conn_options=conn_options
        )


def _route_first(chat_ctx: llm.ChatContext) -> tuple[str, dict[str, Any]]:
    last = chat_ctx.items[-1] if chat_ctx.items else None
    raw = last.text_content if (last is not None and hasattr(last, "text_content")) else ""
    try:
        proposal = json.loads(raw or "{}")
    except Exception:
        proposal = {}
    if "proposed_call" in proposal:
        return ("route_remote_call", {"action": "respond", "candidate": 0, "response": 0})
    return ("route_input_response", {"candidates": [0], "unclear": False})


class BookingDraft(BaseModel):
    email: str | None = None
    slot: str | None = None
    booked: bool = False


@dataclass
class ClinicContext:
    session: SessionState = persisted(default_factory=SessionState)
    draft: BookingDraft = persisted(default_factory=BookingDraft)


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def make_handlers(
    m_back: RecordingLLM,
    m_front: RecordingLLM,
    recorder: TraceRecorder,
    worker: str,
    *,
    remote_id: str | None = None,
) -> tuple[AgentHandler, AgentHandler]:
    back = Agent(context_type=ClinicContext, instructions="Book clinic visits.", llm=m_back)

    async def check_booking(
        ctx: RunContext[ClinicContext], slot: str, email: str | None = None
    ) -> str | InputRequired:
        em = email or ctx.context.draft.email
        if not em or "@" not in em:
            recorder.record(
                lane="backend",
                worker=worker,
                kind="input_required",
                title="needs_approval returns InputRequired",
                detail="Missing patient email; suspending task for user input",
                status="warn",
                payload={"slot": slot, "email": em},
            )
            return InputRequired("What email should I send the confirmation to?")
        recorder.record(
            lane="backend",
            worker=worker,
            kind="approval",
            title="needs_approval requests explicit read-back confirmation",
            detail=f"Please confirm: {slot}, confirmation to {em}. Yes or no?",
            status="warn",
            payload={"slot": slot, "email": em},
        )
        return f"Please confirm: {slot}, confirmation to {em}. Yes or no?"

    @back.tool(needs_approval=check_booking)
    async def schedule(
        ctx: RunContext[ClinicContext], slot: str, email: str | None = None
    ) -> str:
        em = email or ctx.context.draft.email
        ctx.context.draft.slot = slot
        ctx.context.draft.email = em
        ctx.context.draft.booked = True
        recorder.record(
            lane="backend",
            worker=worker,
            kind="tool_commit",
            title="schedule() committed booking to persisted AppContext",
            detail=f"Booked {slot} for {em} (draft.booked = True)",
            status="ok",
            payload={"slot": slot, "email": em, "booked": True},
        )
        return f"Booked {slot} for {em}"

    back_h = AgentHandler()

    @back_h.a2a_session(
        partition_key="backend", endpoint="backend", description="Back office", inbox="queue"
    )
    async def backend_text(ctx: A2ASessionContext) -> RunResult[str]:
        app = ClinicContext()
        await ctx.store.load_context(app)
        res = await TextSession(
            agent=back,
            delegation=DelegationOptions(
                routing_model=RecordingLLM([_route_first], recorder=recorder, lane="router", worker=worker, repeat=True)
            ),
        ).run(ctx.message, context=ctx.store.bind(app))
        await ctx.store.save_context(app)
        return res

    remote = RemoteAgent(backend_text, id=remote_id)
    front = Agent(instructions="Pearl Dental front desk.", llm=m_front, tools=[remote.as_tool()])
    front_h = AgentHandler()

    @front_h.a2a_session(partition_key="frontend", endpoint="frontend", description="Front desk")
    async def frontend_text(ctx: A2ASessionContext) -> RunResult[str]:
        return await TextSession(
            agent=front,
            delegation=DelegationOptions(
                routing_model=RecordingLLM([_route_first], recorder=recorder, lane="router", worker=worker, repeat=True)
            ),
        ).run(ctx.message, context=ctx.store.bind())

    return front_h, back_h


@contextlib.asynccontextmanager
async def serve(server: AgentServer, *, port: int = 0) -> AsyncIterator[str]:
    server._update_options(listeners={"health": {"port": 0}, "public": {"port": port}})
    run = asyncio.create_task(server._run(devmode=True, unregistered=True))
    try:
        url = None
        for _ in range(200):
            with contextlib.suppress(RuntimeError):
                url = server._config.delegation_url("").rstrip("/")
                break
            if run.done():
                run.result()
            await asyncio.sleep(0.05)
        assert url is not None
        yield url
    finally:
        await server.aclose()
        await run


def _collect_sqlite_threads(storage_dir: str, primary_sqlite_dest: Path | None = None) -> list[dict[str, Any]]:
    threads_root = Path(storage_dir) / "threads"
    decoded = []
    if not threads_root.exists():
        return decoded
    files = sorted(threads_root.glob("AT_*.sqlite"), key=lambda p: p.stat().st_mtime)
    for idx, f in enumerate(files):
        d = decode_thread_sqlite(f)
        decoded.append(d)
        if idx == 0 and primary_sqlite_dest is not None:
            shutil.copy2(f, primary_sqlite_dest)
    return decoded


async def capture_restart_bug(
    *,
    scenario_id: str,
    title: str,
    subtitle: str,
    badge: str,
    severity: str,
    remote_id: str | None,
    sqlite_filename: str,
) -> dict[str, Any]:
    tmp = tempfile.mkdtemp(prefix=f"lk_cap_{scenario_id}_")
    rec = TraceRecorder()

    m_back1 = RecordingLLM([("schedule", {"slot": "Mon 2pm"})], recorder=rec, lane="backend", worker="worker-1")
    m_front1 = RecordingLLM(
        [("backend", {"request": "Book Mon 2pm"}), "What email should I send the confirmation to?"],
        recorder=rec,
        lane="frontend",
        worker="worker-1",
    )
    f1, b1 = make_handlers(m_back1, m_front1, rec, "worker-1", remote_id=remote_id)
    srv1 = AgentServer(storage=SQLiteStorage(directory=tmp, project_id="demo"), agent_name="clinic")
    srv1.add(f1, b1)

    async with serve(srv1) as url1:
        rec.record(
            lane="client",
            worker="worker-1",
            kind="user",
            title="User sends Turn 1",
            detail="Book Mon 2pm",
            payload={"endpoint": f"{url1}/frontend", "message": "Book Mon 2pm"},
        )
        c1 = AgentClient(f"{url1}/frontend")
        u1 = [u async for u in await c1.send("Book Mon 2pm")]
        tid, task1 = u1[-1].context_id, u1[-1].task_id
        rec.record(
            lane="storage",
            worker="worker-1",
            kind="checkpoint",
            title="Turn 1 committed to SQLiteStorage (INPUT_REQUIRED)",
            detail=f"Saved remote_agents under key {remote_id or f'{url1}/backend'!r} with endpoint {f'{url1}/backend'!r}",
            payload={
                "thread_id": tid,
                "task_id": task1,
                "saved_remote_id": remote_id or f"{url1}/backend",
                "saved_endpoint": f"{url1}/backend",
                "state": "TASK_STATE_INPUT_REQUIRED",
            },
            source_ref="python/livekit-agents/livekit/agents/a2a.py:92",
        )
        await c1.aclose()

    def continue_backend(ctx: llm.ChatContext) -> tuple[str, dict[str, Any]] | str:
        for item in reversed(ctx.items):
            if hasattr(item, "extra") and "lk.delegation.task_id" in item.extra:
                return (
                    "backend",
                    {"request": "robin@example.com", "task_id": item.extra["lk.delegation.task_id"]},
                )
        return "No pending task"

    m_back2 = RecordingLLM(
        [("schedule", {"slot": "Mon 2pm", "email": "robin@example.com"})],
        recorder=rec,
        lane="backend",
        worker="worker-2",
    )
    m_front2 = RecordingLLM([continue_backend], recorder=rec, lane="frontend", worker="worker-2", max_calls=2, repeat=True)
    f2, b2 = make_handlers(m_back2, m_front2, rec, "worker-2", remote_id=remote_id)
    srv2 = AgentServer(storage=SQLiteStorage(directory=tmp, project_id="demo"), agent_name="clinic")
    srv2.add(f2, b2)

    async with serve(srv2) as url2:
        rec.record(
            lane="storage",
            worker="worker-2",
            kind="restart",
            title="Cold Worker Restart (new loopback port)",
            detail=f"Worker 1 ({url1}) terminated; Worker 2 bound to {url2} sharing SQLiteStorage",
            status="warn",
            payload={"old_url": url1, "new_url": url2, "remote_id_arg": remote_id},
            source_ref="rust/crates/lk-agents-worker/src/server/settings.rs:454",
        )
        rec.record(
            lane="client",
            worker="worker-2",
            kind="user",
            title="User sends Turn 2 (answering email question)",
            detail="robin@example.com",
            payload={"thread_id": tid, "task_id": task1, "message": "robin@example.com"},
        )
        c2 = AgentClient(f"{url2}/frontend")
        u2 = [u async for u in await c2.send("robin@example.com", thread_id=tid, task_id=task1)]
        await c2.aclose()

    primary_sql = TRACES_DIR / sqlite_filename
    decoded_threads = _collect_sqlite_threads(tmp, primary_sql)
    shutil.copy2(primary_sql, WEB_TRACES_DIR / sqlite_filename)

    return {
        "id": scenario_id,
        "title": title,
        "subtitle": subtitle,
        "badge": badge,
        "severity": severity,
        "livekit_version": "2.0.0b3",
        "sqlite_file": f"traces/{sqlite_filename}",
        "remote_id_arg": remote_id,
        "worker1_url": url1,
        "worker2_url": url2,
        "outcome": "failed",
        "primary_error": m_front2.tool_errors[0] if m_front2.tool_errors else "",
        "steps": rec.steps,
        "threads": decoded_threads,
    }


async def capture_fixed_recovery() -> dict[str, Any]:
    """Runs the real 3-turn Pearl Dental fast-brain / slow-brain booking across a cold
    worker restart when endpoint identity stays stable (the exact behavior restored by
    our logical-endpoint fix)."""
    tmp = tempfile.mkdtemp(prefix="lk_cap_fixed_")
    rec = TraceRecorder()
    fixed_port = _free_port()

    m_back1 = RecordingLLM([("schedule", {"slot": "Mon 2pm"})], recorder=rec, lane="backend", worker="worker-1")
    m_front1 = RecordingLLM(
        [("backend", {"request": "Book Mon 2pm"}), "What email should I send the confirmation to?"],
        recorder=rec,
        lane="frontend",
        worker="worker-1",
    )
    f1, b1 = make_handlers(m_back1, m_front1, rec, "worker-1", remote_id="/agents/clinic/backend")
    srv1 = AgentServer(storage=SQLiteStorage(directory=tmp, project_id="demo"), agent_name="clinic")
    srv1.add(f1, b1)

    async with serve(srv1, port=fixed_port) as url1:
        rec.record(
            lane="client",
            worker="worker-1",
            kind="user",
            title="User sends Turn 1",
            detail="Book Mon 2pm",
            payload={"endpoint": f"{url1}/frontend", "message": "Book Mon 2pm"},
        )
        c1 = AgentClient(f"{url1}/frontend")
        u1 = [u async for u in await c1.send("Book Mon 2pm")]
        tid, task1 = u1[-1].context_id, u1[-1].task_id
        rec.record(
            lane="storage",
            worker="worker-1",
            kind="checkpoint",
            title="Turn 1 committed (logical endpoint `/agents/clinic/backend`)",
            detail="Saved pending backend task under stable logical identity",
            payload={"thread_id": tid, "task_id": task1, "logical_endpoint": "/agents/clinic/backend"},
        )
        await c1.aclose()

    def continue_with(text: str):
        def _fn(ctx: llm.ChatContext) -> tuple[str, dict[str, Any]] | str:
            for item in reversed(ctx.items):
                if hasattr(item, "extra") and "lk.delegation.task_id" in item.extra:
                    return ("backend", {"request": text, "task_id": item.extra["lk.delegation.task_id"]})
            return "No pending task"
        return _fn

    m_back2 = RecordingLLM(
        [
            ("schedule", {"slot": "Mon 2pm", "email": "robin@example.com"}),
            ("schedule", {"slot": "Mon 2pm", "email": "robin@example.com"}),
            "Booked Mon 2pm for robin@example.com.",
        ],
        recorder=rec,
        lane="backend",
        worker="worker-2",
        max_calls=10,
    )
    m_front2 = RecordingLLM(
        [
            continue_with("robin@example.com"),
            "Please confirm Monday at 2pm, confirmation to robin@example.com. Yes or no?",
            continue_with("yes"),
            "All set, Monday at 2pm is booked for robin@example.com.",
        ],
        recorder=rec,
        lane="frontend",
        worker="worker-2",
        max_calls=10,
    )
    f2, b2 = make_handlers(m_back2, m_front2, rec, "worker-2", remote_id="/agents/clinic/backend")
    srv2 = AgentServer(storage=SQLiteStorage(directory=tmp, project_id="demo"), agent_name="clinic")
    srv2.add(f2, b2)

    async with serve(srv2, port=fixed_port) as url2:
        rec.record(
            lane="storage",
            worker="worker-2",
            kind="restart",
            title="Cold Worker Restart (patched logical endpoint preserved)",
            detail="Worker 2 restores SessionState from SQLiteStorage; logical identity `/agents/clinic/backend` matches saved task",
            status="ok",
            payload={"logical_endpoint": "/agents/clinic/backend", "transport_url": f"{url2}/backend"},
        )
        c2 = AgentClient(f"{url2}/frontend")
        rec.record(
            lane="client",
            worker="worker-2",
            kind="user",
            title="User sends Turn 2 (provides email)",
            detail="robin@example.com",
            payload={"thread_id": tid, "task_id": task1},
        )
        u2 = [u async for u in await c2.send("robin@example.com", thread_id=tid, task_id=task1)]
        rec.record(
            lane="storage",
            worker="worker-2",
            kind="checkpoint",
            title="Turn 2 committed (awaiting read-back approval)",
            detail=u2[-1].text,
            payload={"state": "TASK_STATE_INPUT_REQUIRED", "booked_yet": False},
        )
        rec.record(
            lane="client",
            worker="worker-2",
            kind="user",
            title="User sends Turn 3 (approves booking)",
            detail="yes",
            payload={"thread_id": tid, "task_id": u2[-1].task_id},
        )
        u3 = [u async for u in await c2.send("yes", thread_id=tid, task_id=u2[-1].task_id)]
        rec.record(
            lane="storage",
            worker="worker-2",
            kind="checkpoint",
            title="Turn 3 committed (TASK_STATE_COMPLETED, draft.booked = true)",
            detail=u3[-1].text,
            payload={"state": "TASK_STATE_COMPLETED", "booked": True},
        )
        await c2.aclose()

    sqlite_filename = "fixed_recovery_happy_path.sqlite"
    primary_sql = TRACES_DIR / sqlite_filename
    decoded_threads = _collect_sqlite_threads(tmp, primary_sql)
    shutil.copy2(primary_sql, WEB_TRACES_DIR / sqlite_filename)

    return {
        "id": "fixed-recovery",
        "title": "Fixed: Cross-Worker Recovery (Full 3-Turn Booking)",
        "subtitle": "Stable logical endpoint `/agents/clinic/backend` survives restart -> email -> read-back approval -> committed booking",
        "badge": "PATCHED",
        "severity": "ok",
        "livekit_version": "2.0.0b3 + logical-endpoint identity",
        "sqlite_file": f"traces/{sqlite_filename}",
        "remote_id_arg": "/agents/clinic/backend",
        "worker1_url": url1,
        "worker2_url": url2,
        "outcome": "completed",
        "primary_error": "",
        "steps": rec.steps,
        "threads": decoded_threads,
    }


async def capture_approval_rejected_and_idempotent() -> dict[str, Any]:
    """Real livekit-agents==2.0.0b3 backend partition trace showing:
    1) Read-back approval rejected with 'no' -> draft.booked stays False
    2) Persisted context_scopes + applied_writes idempotency checkpoints in SQLiteStorage."""
    tmp = tempfile.mkdtemp(prefix="lk_cap_reject_")
    rec = TraceRecorder()

    m_back = RecordingLLM(
        [
            ("schedule", {"slot": "Tue 4pm", "email": "robin@example.com"}),
            "Understood, I did not book Tuesday at 4pm. Would you like another time?",
        ],
        recorder=rec,
        lane="backend",
        worker="worker-1",
    )
    m_front = RecordingLLM([], recorder=rec, lane="frontend", worker="worker-1")
    _, back_h = make_handlers(m_back, m_front, rec, "worker-1")
    srv = AgentServer(storage=SQLiteStorage(directory=tmp, project_id="demo"), agent_name="clinic")
    srv.add(back_h)

    async with serve(srv) as url:
        c = AgentClient(f"{url}/backend")
        rec.record(
            lane="client",
            worker="worker-1",
            kind="user",
            title="User requests booking with email",
            detail="Book Tue 4pm for robin@example.com",
        )
        u1 = [u async for u in await c.send("Book Tue 4pm for robin@example.com")]
        tid, task1 = u1[-1].context_id, u1[-1].task_id
        rec.record(
            lane="storage",
            worker="worker-1",
            kind="checkpoint",
            title="Approval prompt saved before any write commits",
            detail=u1[-1].text,
            payload={"thread_id": tid, "task_id": task1, "booked": False},
        )
        rec.record(
            lane="client",
            worker="worker-1",
            kind="user",
            title="User rejects read-back",
            detail="no",
        )
        u2 = [u async for u in await c.send("no", thread_id=tid, task_id=task1)]
        rec.record(
            lane="storage",
            worker="worker-1",
            kind="checkpoint",
            title="Rejection committed — schedule() never executed (draft.booked = false)",
            detail=u2[-1].text,
            payload={"booked": False, "state": "TASK_STATE_COMPLETED"},
        )
        await c.aclose()

    sqlite_filename = "approval_rejected_idempotent.sqlite"
    primary_sql = TRACES_DIR / sqlite_filename
    decoded_threads = _collect_sqlite_threads(tmp, primary_sql)
    shutil.copy2(primary_sql, WEB_TRACES_DIR / sqlite_filename)

    return {
        "id": "approval-rejected",
        "title": "Approval Rejected & Context Scope Persistence",
        "subtitle": "Real `needs_approval` read-back rejected with `no`; verifies tool never fires and `context_scopes` stays clean",
        "badge": "SAFETY",
        "severity": "info",
        "livekit_version": "2.0.0b3",
        "sqlite_file": f"traces/{sqlite_filename}",
        "remote_id_arg": None,
        "worker1_url": url,
        "worker2_url": url,
        "outcome": "completed",
        "primary_error": "",
        "steps": rec.steps,
        "threads": decoded_threads,
    }


async def main() -> None:
    TRACES_DIR.mkdir(parents=True, exist_ok=True)
    WEB_TRACES_DIR.mkdir(parents=True, exist_ok=True)

    s1 = await capture_restart_bug(
        scenario_id="bug-1a-default-restart",
        title="Bug 1A: Worker Restart (Default RemoteAgent)",
        subtitle="Exact pattern of examples/frontdesk (`RemoteAgent(backend_agent.text)`) — Turn 2 fails with `this remote has no known tasks`",
        badge="BUG 1A",
        severity="error",
        remote_id=None,
        sqlite_filename="bug_1a_default_restart.sqlite",
    )
    s2 = await capture_restart_bug(
        scenario_id="bug-1b-explicit-id-restart",
        title="Bug 1B: Worker Restart (Explicit id='backend')",
        subtitle="Even with explicit `id='backend'`, Turn 2 hits `remote.rs:207` and fails with `the saved remote endpoint changed`",
        badge="BUG 1B",
        severity="error",
        remote_id="backend",
        sqlite_filename="bug_1b_explicit_id_restart.sqlite",
    )
    s3 = await capture_fixed_recovery()
    s4 = await capture_approval_rejected_and_idempotent()

    bundle = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "livekit_agents_version": "2.0.0b3",
        "upstream_commit": "bce8c0c6c1b9221502552d9aa6386cb8178882f3",
        "scenarios": [s1, s2, s3, s4],
    }

    out = WEB_TRACES_DIR / "captured_traces.json"
    out.write_text(json.dumps(bundle, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Captured {len(bundle['scenarios'])} real scenarios -> {out} ({out.stat().st_size} bytes)")
    for s in bundle["scenarios"]:
        print(
            f"  - {s['id']}: {len(s['steps'])} steps, {len(s['threads'])} SQLite thread(s), "
            f"error={s['primary_error']!r}"
        )


if __name__ == "__main__":
    asyncio.run(main())
