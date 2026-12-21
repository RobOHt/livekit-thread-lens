"""Standalone, zero-API-key reproduction of two durable A2A delegation bugs in
livekit-agents==2.0.0b3 when a worker restarts on a new port (or deploys a new
deployment slug on LiveKit Cloud):

  Case 1A: RemoteAgent(backend_text) (default used in all 4 official v2.0 examples)
           -> Turn 2 after restart fails with ToolError: "this remote has no known tasks"

  Case 1B: RemoteAgent(backend_text, id="backend") (explicit stable id)
           -> Turn 2 after restart fails with StorageError: "the saved remote endpoint changed"

Run:
    uv run --prerelease=allow --with "livekit-agents==2.0.0b3" python repro/repro_remote_restart_bug.py
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import tempfile
import time
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel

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


class _ScriptedStream(llm.LLMStream):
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


class ScriptedLLM(llm.LLM):
    def __init__(self, replies: list[Any], *, max_calls: int = 3) -> None:
        super().__init__()
        self.replies = list(replies)
        self.max_calls = max_calls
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
        for item in chat_ctx.items:
            if item.type == "function_call_output" and item.is_error:
                if item.output not in self.tool_errors:
                    self.tool_errors.append(item.output)
        if self.calls > self.max_calls:
            return _ScriptedStream(
                self,
                "Aborted after repeated tool error.",
                chat_ctx=chat_ctx,
                tools=tools or [],
                conn_options=conn_options,
            )
        if self.replies and callable(self.replies[0]):
            reply = self.replies[0](chat_ctx)
        else:
            reply = self.replies.pop(0) if self.replies else "done"
        return _ScriptedStream(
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


def build_handlers(
    m_back: ScriptedLLM,
    m_front: ScriptedLLM,
    *,
    remote_id: str | None = None,
) -> tuple[AgentHandler, AgentHandler]:
    back = Agent(context_type=ClinicContext, instructions="Book slots.", llm=m_back)

    async def check_booking(
        ctx: RunContext[ClinicContext], slot: str, email: str | None = None
    ) -> str | InputRequired:
        em = email or ctx.context.draft.email
        if not em or "@" not in em:
            return InputRequired("What email should I send the confirmation to?")
        return f"Please confirm: {slot} for {em}. Yes or no?"

    @back.tool(needs_approval=check_booking)
    async def schedule(
        ctx: RunContext[ClinicContext], slot: str, email: str | None = None
    ) -> str:
        em = email or ctx.context.draft.email
        ctx.context.draft.slot = slot
        ctx.context.draft.email = em
        ctx.context.draft.booked = True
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
            delegation=DelegationOptions(routing_model=ScriptedLLM([_route_first])),
        ).run(ctx.message, context=ctx.store.bind(app))
        await ctx.store.save_context(app)
        return res

    remote = RemoteAgent(backend_text, id=remote_id)
    front = Agent(instructions="Front desk.", llm=m_front, tools=[remote.as_tool()])
    front_h = AgentHandler()

    @front_h.a2a_session(partition_key="frontend", endpoint="frontend", description="Front desk")
    async def frontend_text(ctx: A2ASessionContext) -> RunResult[str]:
        return await TextSession(
            agent=front,
            delegation=DelegationOptions(routing_model=ScriptedLLM([_route_first])),
        ).run(ctx.message, context=ctx.store.bind())

    return front_h, back_h


@contextlib.asynccontextmanager
async def serve_local(server: AgentServer, *, port: int = 0) -> AsyncIterator[str]:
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
        assert url is not None, "listener failed to bind"
        yield url
    finally:
        await server.aclose()
        await run


async def run_restart_case(remote_id: str | None) -> dict[str, Any]:
    tmp = tempfile.mkdtemp(prefix="lk_repro_")
    m_back1 = ScriptedLLM([("schedule", {"slot": "Mon 2pm"})])
    m_front1 = ScriptedLLM(
        [("backend", {"request": "Book Mon 2pm"}), "What email should I send the confirmation to?"]
    )
    f1, b1 = build_handlers(m_back1, m_front1, remote_id=remote_id)
    srv1 = AgentServer(storage=SQLiteStorage(directory=tmp, project_id="demo"), agent_name="clinic")
    srv1.add(f1, b1)

    async with serve_local(srv1) as url1:
        c1 = AgentClient(f"{url1}/frontend")
        u1 = [u async for u in await c1.send("Book Mon 2pm")]
        tid, task1 = u1[-1].context_id, u1[-1].task_id
        t1_text = u1[-1].text
        await c1.aclose()

    def continue_backend_task(ctx: llm.ChatContext) -> tuple[str, dict[str, Any]] | str:
        for item in reversed(ctx.items):
            if hasattr(item, "extra") and "lk.delegation.task_id" in item.extra:
                return (
                    "backend",
                    {
                        "request": "robin@example.com",
                        "task_id": item.extra["lk.delegation.task_id"],
                    },
                )
        return "No pending task found"

    m_back2 = ScriptedLLM(
        [("schedule", {"slot": "Mon 2pm", "email": "robin@example.com"}), "Confirming."]
    )
    m_front2 = ScriptedLLM([continue_backend_task], max_calls=2)
    f2, b2 = build_handlers(m_back2, m_front2, remote_id=remote_id)
    srv2 = AgentServer(storage=SQLiteStorage(directory=tmp, project_id="demo"), agent_name="clinic")
    srv2.add(f2, b2)

    async with serve_local(srv2) as url2:
        c2 = AgentClient(f"{url2}/frontend")
        u2 = [u async for u in await c2.send("robin@example.com", thread_id=tid, task_id=task1)]
        await c2.aclose()

    return {
        "remote_id_arg": remote_id,
        "worker1_url": url1,
        "worker2_url": url2,
        "thread_id": tid,
        "turn1_reply": t1_text,
        "worker2_tool_errors": m_front2.tool_errors,
        "worker2_reply": u2[-1].text,
        "storage_dir": tmp,
    }


async def main() -> None:
    case_1a = await run_restart_case(remote_id=None)
    print("\n=== Case 1A: RemoteAgent(backend_text) [default in all 4 v2.0 examples] ===")
    print(f"  Worker 1 URL : {case_1a['worker1_url']}")
    print(f"  Worker 2 URL : {case_1a['worker2_url']}")
    print(f"  Thread ID    : {case_1a['thread_id']}")
    print(f"  Turn 1 Reply : {case_1a['turn1_reply']}")
    print(f"  Turn 2 Errors: {case_1a['worker2_tool_errors']}")

    case_1b = await run_restart_case(remote_id="backend")
    print("\n=== Case 1B: RemoteAgent(backend_text, id='backend') [explicit stable id] ===")
    print(f"  Worker 1 URL : {case_1b['worker1_url']}")
    print(f"  Worker 2 URL : {case_1b['worker2_url']}")
    print(f"  Thread ID    : {case_1b['thread_id']}")
    print(f"  Turn 1 Reply : {case_1b['turn1_reply']}")
    print(f"  Turn 2 Errors: {case_1b['worker2_tool_errors']}")


if __name__ == "__main__":
    asyncio.run(main())
