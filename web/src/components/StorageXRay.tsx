import { useState } from 'react';
import { Database, Eye, KeyRound, Layers, ListChecks } from 'lucide-react';
import type { DecodedItem, DecodedThread, JsonObject } from '../types/trace';

interface Props {
  threads: DecodedThread[];
}

type XRayTab = 'history' | 'partitions' | 'context' | 'writes';

function extractItemSummary(item: DecodedItem): {
  kind: string;
  roleOrTool: string;
  text: string;
  isError: boolean;
  isPrivate: boolean;
} {
  const p = item.payload ?? {};
  if ('message' in p && p.message && typeof p.message === 'object' && !Array.isArray(p.message)) {
    const msg = p.message as JsonObject;
    const role = String(msg.role ?? 'unknown');
    const contentArr = Array.isArray(msg.content) ? msg.content : [];
    const text = contentArr
      .map((c) => {
        if (c && typeof c === 'object' && !Array.isArray(c) && 'text' in c) {
          return String((c as JsonObject).text ?? '');
        }
        return JSON.stringify(c);
      })
      .join(' ');
    return {
      kind: 'message',
      roleOrTool: role,
      text,
      isError: false,
      isPrivate: role.toUpperCase() === 'SYSTEM',
    };
  }
  if (
    'functionCall' in p &&
    p.functionCall &&
    typeof p.functionCall === 'object' &&
    !Array.isArray(p.functionCall)
  ) {
    const fc = p.functionCall as JsonObject;
    return {
      kind: 'functionCall',
      roleOrTool: String(fc.name ?? 'tool'),
      text: String(fc.arguments ?? ''),
      isError: false,
      isPrivate: true,
    };
  }
  if (
    'functionCallOutput' in p &&
    p.functionCallOutput &&
    typeof p.functionCallOutput === 'object' &&
    !Array.isArray(p.functionCallOutput)
  ) {
    const fco = p.functionCallOutput as JsonObject;
    return {
      kind: 'functionCallOutput',
      roleOrTool: String(fco.name ?? 'tool'),
      text: String(fco.output ?? ''),
      isError: Boolean(fco.isError),
      isPrivate: true,
    };
  }
  return {
    kind: Object.keys(p)[0] ?? 'item',
    roleOrTool: item.partition_key,
    text: JSON.stringify(p),
    isError: false,
    isPrivate: true,
  };
}

export function StorageXRay({ threads }: Props) {
  const [threadIdx, setThreadIdx] = useState(0);
  const [tab, setTab] = useState<XRayTab>('history');

  const active = threads[threadIdx] ?? threads[0];
  if (!active) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#0e121a] p-6 text-sm text-slate-400">
        No decoded SQLite threads loaded.
      </div>
    );
  }

  const parsedItems = active.items.map((it) => ({ raw: it, view: extractItemSummary(it) }));
  const humanVisible = parsedItems.filter((x) => !x.view.isPrivate);

  return (
    <div className="space-y-4">
      {/* Thread Selector & Stats */}
      <div className="rounded-xl border border-slate-800 bg-[#0e121a] p-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Database className="h-4 w-4 text-cyan-400" />
          <span className="text-xs font-mono uppercase tracking-wider text-slate-400">
            SQLite Thread DB:
          </span>
          {threads.map((t, i) => {
            const pKeys = t.partitions.map((p) => p.partition_key).join(', ') || 'empty';
            return (
              <button
                key={`${t.thread_id}-${i}`}
                type="button"
                onClick={() => setThreadIdx(i)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-mono transition ${
                  i === threadIdx
                    ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-100'
                    : 'border-slate-700 bg-[#090b10] text-slate-400 hover:text-slate-200'
                }`}
              >
                {t.thread_id} ({pKeys})
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-400">
          <span>schema v{active.schema_version ?? '?'}</span>
          <span>·</span>
          <span>{(active.file_size_bytes / 1024).toFixed(1)} KB</span>
          <span>·</span>
          <span>{active.items.length} items</span>
          <span>·</span>
          <span>{active.tasks.length} tasks</span>
          <span>·</span>
          <span>{active.applied_writes.length} checkpoints</span>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'history', label: 'Human vs Private History', icon: <Eye className="h-3.5 w-3.5" /> },
            { id: 'partitions', label: 'Partitions & remote_agents', icon: <Layers className="h-3.5 w-3.5" /> },
            { id: 'context', label: `Context Scopes & Tasks (${active.context_scopes.length}/${active.tasks.length})`, icon: <KeyRound className="h-3.5 w-3.5" /> },
            { id: 'writes', label: `applied_writes (${active.applied_writes.length})`, icon: <ListChecks className="h-3.5 w-3.5" /> },
          ] as Array<{ id: XRayTab; label: string; icon: React.ReactNode }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              tab === t.id
                ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-100'
                : 'border-slate-800 bg-[#0e121a] text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Dual History View */}
      {tab === 'history' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-800 bg-[#0e121a] p-4">
            <div className="text-xs font-mono uppercase tracking-wider text-emerald-300 mb-3">
              Human-Perceived Dialogue ({humanVisible.length} messages)
            </div>
            <div className="space-y-2.5 max-h-[460px] overflow-y-auto">
              {humanVisible.map(({ raw, view }) => (
                <div
                  key={raw.pos}
                  className={`rounded-lg border p-3 text-xs ${
                    view.roleOrTool.toUpperCase() === 'USER'
                      ? 'border-sky-500/30 bg-sky-950/20'
                      : 'border-slate-700 bg-[#090b10]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 mb-1">
                    <span className="uppercase font-semibold text-slate-200">
                      {view.roleOrTool}
                    </span>
                    <span>
                      pos={raw.pos} · {raw.id}
                    </span>
                  </div>
                  <div className="text-slate-100 whitespace-pre-wrap break-words">{view.text}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0e121a] p-4">
            <div className="text-xs font-mono uppercase tracking-wider text-cyan-300 mb-3">
              Full Private Partition Items ({parsedItems.length} JSONB rows)
            </div>
            <div className="space-y-2 max-h-[460px] overflow-y-auto">
              {parsedItems.map(({ raw, view }) => (
                <div
                  key={raw.pos}
                  className={`rounded-lg border p-2.5 text-xs font-mono ${
                    view.isError
                      ? 'border-rose-500/40 bg-rose-950/25 text-rose-200'
                      : view.isPrivate
                        ? 'border-violet-500/25 bg-violet-950/15 text-slate-200'
                        : 'border-slate-800 bg-[#090b10] text-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
                    <span>
                      [{view.kind}] <strong className="text-slate-200">{view.roleOrTool}</strong>
                    </span>
                    <span>
                      part={raw.partition_key} · seq={raw.seq}
                    </span>
                  </div>
                  <div className="whitespace-pre-wrap break-words">{view.text}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Partitions & remote_agents */}
      {tab === 'partitions' && (
        <div className="space-y-3">
          {active.partitions.map((p) => (
            <div key={p.partition_key} className="rounded-xl border border-slate-800 bg-[#0e121a] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5 mb-3">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-cyan-500/15 px-2 py-0.5 text-xs font-mono font-semibold text-cyan-200">
                    partition: {p.partition_key}
                  </span>
                  <span className="text-xs font-mono text-slate-400">version={p.version}</span>
                </div>
                <span className="text-xs font-mono text-slate-500">
                  lease_holder={p.lease_holder ?? 'none'}
                </span>
              </div>
              <pre className="rounded-lg border border-slate-800 bg-[#090b10] p-3 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-[420px]">
                {JSON.stringify(p.state, null, 2)}
              </pre>
            </div>
          ))}
        </div>
      )}

      {/* Tab 3: Context Scopes & Tasks */}
      {tab === 'context' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-800 bg-[#0e121a] p-4">
            <h3 className="text-xs font-mono uppercase tracking-wider text-emerald-300 mb-3">
              Persisted Context Scopes (`persisted(...)` fields)
            </h3>
            {active.context_scopes.length === 0 ? (
              <p className="text-xs text-slate-400">
                No persisted application fields on this thread (frontend uses stateless{' '}
                <code>ctx.store.bind()</code>; switch to the backend thread above to inspect{' '}
                <code>ClinicContext.draft</code>).
              </p>
            ) : (
              <pre className="rounded-lg border border-slate-800 bg-[#090b10] p-3 text-[11px] font-mono text-emerald-200 overflow-x-auto max-h-[400px]">
                {JSON.stringify(active.context_scopes, null, 2)}
              </pre>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0e121a] p-4">
            <h3 className="text-xs font-mono uppercase tracking-wider text-cyan-300 mb-3">
              A2A Tasks Table ({active.tasks.length})
            </h3>
            <div className="space-y-2 max-h-[400px] overflow-y-auto">
              {active.tasks.map((t) => (
                <div
                  key={t.task_id}
                  className="rounded-lg border border-slate-800 bg-[#090b10] p-2.5 text-xs font-mono"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-cyan-300 font-semibold">{t.task_id}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        t.status === 'completed'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    partition={t.partition_key} · endpoint={t.endpoint ?? 'none'} · msg={t.message_id ?? 'none'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: applied_writes */}
      {tab === 'writes' && (
        <div className="rounded-xl border border-slate-800 bg-[#0e121a] p-4">
          <h3 className="text-xs font-mono uppercase tracking-wider text-amber-300 mb-3">
            Idempotency Checkpoints (`applied_writes` table)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-[420px] overflow-y-auto">
            {active.applied_writes.map((w, idx) => (
              <div
                key={`${w.id}-${idx}`}
                className="rounded-lg border border-slate-800 bg-[#090b10] px-3 py-2 text-xs font-mono flex items-center justify-between"
              >
                <span className="text-slate-200 truncate">{w.id}</span>
                <span className="text-[10px] text-slate-500 ml-2 shrink-0">#{idx + 1}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
