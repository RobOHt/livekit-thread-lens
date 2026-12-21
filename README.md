# ThreadLens for LiveKit Agents 2.0

Live demo: **https://roboht.github.io/livekit-thread-lens/**

ThreadLens is a client-side SQLite JSONB thread inspector and cross-worker A2A delegation recovery lab built after hands-on testing of `livekit-agents==2.0.0b3` (`v2.0` branch, commit `bce8c0c`).

![ThreadLens Live UAT](docs/uat/01-swimlanes-bug-1a.png)

## What I hit while using LiveKit Agents 2.0

When running a fast-brain / slow-brain application modeled on `examples/frontdesk/` (`frontend` delegating over A2A to `backend` with `SQLiteStorage`, `SessionState`, `InputRequired`, and `needs_approval`), two layers of the same bug break durable continuation across any worker restart (new ephemeral loopback port) or LiveKit Cloud deployment rollout (`<deployment>` path segment change):

1. **Case 1A — Default `RemoteAgent(backend_agent.text)`** (used in all four official v2.0 examples: `frontdesk`, `hotel-receptionist`, `airline-support`, and `delegation-voice`):
   - `RemoteAgent.id` (`a2a.py:87-90`) defaults to `target.delegation_url()`, which embeds the runtime host/port (`http://127.0.0.1:<port>/agents/<agent>/_/<endpoint>`) locally or `<deployment>` (`https://<project>.livekit.cloud/agents/<agent>/<deployment>/<endpoint>`) on Cloud.
   - After a worker restarts on a new port or rolls out a new deployment, Turn 2 fails with `ToolError: this remote has no known tasks` and orphans the waiting backend task.
2. **Case 1B — Explicit `RemoteAgent(backend_agent.text, id="backend")`**:
   - Even with an explicit stable `id`, `lk-agents-core/src/session/remote.rs:207` enforces `remote.endpoint == endpoint` against the runtime `delegation_url`, so Turn 2 fails with `StorageError::Invalid: the saved remote endpoint changed`.

### Proposed Fix (`patch/fix_remote_endpoint_identity.patch`)

Separate a same-app `A2AEndpoint`'s **durable logical identity** (`/agents/<agent>/<endpoint>`) from its **runtime transport URL** (`delegation_url`). External URL remotes (`RemoteAgent("https://...")`) continue to pin their full canonical URL verbatim so pointing an existing `id` at a different host is still refused with `"the saved remote endpoint changed"`.

## What the live app does

1. **Execution Swimlanes**: Step turn-by-turn across `A2A Client`, `Frontend Partition`, `Delegation Router (F_ROUTE)`, `Backend Partition`, and `SQLite / AgentDB` on four real traces captured directly from stock `livekit-agents==2.0.0b3` (`Bug 1A`, `Bug 1B`, `Fixed 3-Turn Recovery`, and `Approval Rejected`).
2. **Recovery Lab (Before / After)**: Toggle between stock `2.0.0b3` (default), stock `2.0.0b3` (explicit `id=`), and the logical-endpoint patch across local port restarts, LiveKit Cloud `v1 -> v2` rollouts, and an external URL hijack test.
3. **Client-Side SQLite JSONB X-Ray (`sql.js` WebAssembly)**: Drop any local `~/.livekit/agent-threads/threads/AT_*.sqlite` file (or click **Decode Real .sqlite in WASM** on the bundled captures) to decode SQLite 3.45+ JSONB `items`, `partitions`, `tasks`, `context_scopes`, and `applied_writes` 100% locally in the browser.
4. **Repro & PR Patch**: Inspect and copy the minimal unified diff and standalone zero-API-key reproduction script.

## Reproduce on stock `livekit-agents==2.0.0b3` (zero API keys)

```bash
uv run --prerelease=allow --with "livekit-agents==2.0.0b3" python repro/repro_remote_restart_bug.py
```

Expected output on stock `2.0.0b3`:

```text
=== Case 1A: RemoteAgent(backend_text) [default in all 4 v2.0 examples] ===
  Turn 2 Errors: ['this remote has no known tasks']

=== Case 1B: RemoteAgent(backend_text, id='backend') [explicit stable id] ===
  Turn 2 Errors: ['the saved remote endpoint changed']
```

## Testing & Verification

- **Python (`pytest`)**: `uv run --prerelease=allow --with "livekit-agents==2.0.0b3" --with pytest pytest -v` (3/3 passing: reproduces Bug 1A and Bug 1B live on `2.0.0b3` and verifies SQLite JSONB decoding across all captured `.sqlite` files).
- **TypeScript (`vitest` + `tsc --noEmit` strict zero-`any`)**: `cd web && npm test && npm run build` (6/6 passing: Bug 1A, Bug 1B, Cloud `v1 -> v2`, patched recovery, external URL hijack rejection, and real `sql.js` WASM JSONB decoding of `traces/bug_1a_default_restart.sqlite`).
- **Live Browser UAT**: End-to-end verification driven against the live GitHub Pages URL in headless Chromium across all 4 workspace views, scenario switching, Recovery Lab toggles, and live client-side WASM `.sqlite` decoding (screenshots in `docs/uat/`).
