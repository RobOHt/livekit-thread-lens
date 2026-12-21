import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  GitBranch,
  Play,
  RefreshCw,
  Server,
  SkipBack,
  SkipForward,
  User,
  XCircle,
} from 'lucide-react';
import type { CapturedScenario, LaneId, TraceStep } from '../types/trace';

interface Props {
  scenario: CapturedScenario;
}

const LANES: Array<{ id: LaneId; label: string; short: string; color: string }> = [
  { id: 'client', label: 'A2A Client', short: 'Client', color: 'text-sky-300 border-sky-500/30 bg-sky-500/10' },
  { id: 'frontend', label: 'Frontend Partition', short: 'Frontend', color: 'text-cyan-300 border-cyan-500/30 bg-cyan-500/10' },
  { id: 'router', label: 'Delegation Router', short: 'F_ROUTE', color: 'text-violet-300 border-violet-500/30 bg-violet-500/10' },
  { id: 'backend', label: 'Backend Partition', short: 'Backend', color: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' },
  { id: 'storage', label: 'SQLite / AgentDB', short: 'Storage', color: 'text-amber-300 border-amber-500/30 bg-amber-500/10' },
];

function laneIcon(lane: LaneId) {
  switch (lane) {
    case 'client':
      return <User className="h-3.5 w-3.5" />;
    case 'frontend':
      return <Cpu className="h-3.5 w-3.5" />;
    case 'router':
      return <GitBranch className="h-3.5 w-3.5" />;
    case 'backend':
      return <Server className="h-3.5 w-3.5" />;
    case 'storage':
      return <Database className="h-3.5 w-3.5" />;
  }
}

function statusBadge(step: TraceStep) {
  if (step.status === 'error') {
    return <XCircle className="h-4 w-4 text-rose-400 shrink-0" />;
  }
  if (step.status === 'warn') {
    return <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />;
  }
  return <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />;
}

export function SwimlaneTimeline({ scenario }: Props) {
  const [selectedSeq, setSelectedSeq] = useState<number>(
    () => scenario.steps.find((s) => s.status === 'error')?.seq ?? scenario.steps[0]?.seq ?? 1,
  );
  const [visibleLimit, setVisibleLimit] = useState<number>(scenario.steps.length);

  const selected =
    scenario.steps.find((s) => s.seq === selectedSeq) ?? scenario.steps[0] ?? null;
  const visibleSteps = scenario.steps.slice(0, visibleLimit);

  return (
    <div className="space-y-4">
      {/* Scenario summary & timeline scrubber */}
      <div className="rounded-xl border border-slate-800 bg-[#0e121a] p-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-md px-2 py-0.5 text-xs font-mono font-semibold ${
                scenario.severity === 'error'
                  ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                  : scenario.severity === 'ok'
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
              }`}
            >
              {scenario.badge}
            </span>
            <h2 className="text-base font-semibold text-white">{scenario.title}</h2>
          </div>
          <p className="text-xs text-slate-400">{scenario.subtitle}</p>
        </div>

        {/* Scrubber controls */}
        <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-[#090b10] px-3 py-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              const next = Math.max(1, visibleLimit - 1);
              setVisibleLimit(next);
              setSelectedSeq(scenario.steps[next - 1]?.seq ?? 1);
            }}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Step back"
          >
            <SkipBack className="h-4 w-4" />
          </button>
          <input
            type="range"
            min={1}
            max={Math.max(1, scenario.steps.length)}
            value={visibleLimit}
            onChange={(e) => {
              const val = Number(e.target.value);
              setVisibleLimit(val);
              setSelectedSeq(scenario.steps[val - 1]?.seq ?? 1);
            }}
            aria-label="Timeline step scrubber"
            className="w-28 accent-cyan-400"
          />
          <button
            type="button"
            onClick={() => {
              const next = Math.min(scenario.steps.length, visibleLimit + 1);
              setVisibleLimit(next);
              setSelectedSeq(scenario.steps[next - 1]?.seq ?? 1);
            }}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Step forward"
          >
            <SkipForward className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setVisibleLimit(scenario.steps.length);
              setSelectedSeq(
                scenario.steps.find((s) => s.status === 'error')?.seq ??
                  scenario.steps[scenario.steps.length - 1]?.seq ??
                  1,
              );
            }}
            className="ml-1 flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-xs font-mono text-slate-200 hover:bg-slate-700"
          >
            <Play className="h-3 w-3" /> All ({visibleLimit}/{scenario.steps.length})
          </button>
        </div>
      </div>

      {/* Primary Error Callout when present */}
      {scenario.primary_error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-950/25 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <XCircle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-rose-300">
                Captured Runtime Error on livekit-agents=={scenario.livekit_version}
              </div>
              <div className="font-mono text-sm text-rose-100 mt-0.5">
                {scenario.primary_error}
              </div>
            </div>
          </div>
          <div className="text-xs font-mono text-slate-400 shrink-0">
            <div>W1: {scenario.worker1_url}</div>
            <div>W2: {scenario.worker2_url}</div>
          </div>
        </div>
      )}

      {/* Main split: Swimlane timeline + Event inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 rounded-xl border border-slate-800 bg-[#0e121a] overflow-hidden">
          {/* Lane header strip */}
          <div className="grid grid-cols-5 border-b border-slate-800 bg-[#0b0e15] px-3 py-2 text-[11px] font-mono uppercase tracking-wider text-slate-400">
            {LANES.map((l) => (
              <div key={l.id} className="flex items-center gap-1.5 truncate px-1">
                {laneIcon(l.id)}
                <span className="hidden sm:inline">{l.short}</span>
              </div>
            ))}
          </div>

          <div className="divide-y divide-slate-800/70 max-h-[560px] overflow-y-auto">
            {visibleSteps.map((step) => {
              const isSelected = selected?.seq === step.seq;
              const laneIdx = LANES.findIndex((l) => l.id === step.lane);
              const laneMeta = LANES[laneIdx] ?? LANES[0];

              if (step.kind === 'restart') {
                return (
                  <button
                    key={step.seq}
                    type="button"
                    onClick={() => setSelectedSeq(step.seq)}
                    className={`w-full text-left px-4 py-3 flex items-center gap-3 transition ${
                      isSelected
                        ? 'bg-amber-500/15 ring-1 ring-inset ring-amber-400/50'
                        : 'bg-amber-500/5 hover:bg-amber-500/10'
                    }`}
                  >
                    <RefreshCw className="h-4 w-4 text-amber-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono font-semibold text-amber-300">
                          #{step.seq} · {step.title}
                        </span>
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-mono text-amber-200">
                          {step.worker}
                        </span>
                      </div>
                      <p className="text-xs text-amber-100/80 truncate mt-0.5">{step.detail}</p>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">
                      +{step.t_ms}ms
                    </span>
                  </button>
                );
              }

              return (
                <button
                  key={step.seq}
                  type="button"
                  onClick={() => setSelectedSeq(step.seq)}
                  className={`w-full text-left px-3 py-2.5 transition ${
                    isSelected
                      ? 'bg-cyan-500/10 ring-1 ring-inset ring-cyan-400/40'
                      : 'hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                      <span className="w-6 text-right text-[11px] font-mono text-slate-500">
                        {step.seq}
                      </span>
                      {statusBadge(step)}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-mono ${laneMeta.color}`}
                        >
                          {laneIcon(step.lane)}
                          {laneMeta.short}
                        </span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-300">
                          {step.worker}
                        </span>
                        <span className="text-xs font-medium text-slate-100">{step.title}</span>
                      </div>
                      <p
                        className={`mt-1 text-xs font-mono truncate ${
                          step.status === 'error' ? 'text-rose-300' : 'text-slate-400'
                        }`}
                      >
                        {step.detail}
                      </p>
                    </div>

                    <span className="text-[11px] font-mono text-slate-500 shrink-0 pt-0.5">
                      +{step.t_ms}ms
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Step Detail Inspector */}
        <div className="xl:col-span-4 rounded-xl border border-slate-800 bg-[#0e121a] p-4 flex flex-col">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="text-xs font-mono uppercase tracking-wider text-slate-400">
              Event Inspector
            </h3>
            {selected && (
              <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-mono text-cyan-300">
                Step #{selected.seq} · {selected.worker}
              </span>
            )}
          </div>

          {selected ? (
            <div className="mt-3 space-y-3 flex-1 overflow-y-auto">
              <div>
                <div className="text-sm font-semibold text-white">{selected.title}</div>
                <div
                  className={`mt-1 rounded-lg border p-2.5 text-xs font-mono whitespace-pre-wrap break-words ${
                    selected.status === 'error'
                      ? 'border-rose-500/30 bg-rose-950/30 text-rose-200'
                      : 'border-slate-800 bg-[#090b10] text-slate-300'
                  }`}
                >
                  {selected.detail}
                </div>
              </div>

              {selected.source_ref && (
                <div>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 mb-1">
                    Upstream Source Reference
                  </div>
                  <div className="rounded-lg border border-cyan-500/20 bg-cyan-950/20 px-2.5 py-1.5 text-xs font-mono text-cyan-200 break-all">
                    livekit/agents@v2.0 · {selected.source_ref}
                  </div>
                </div>
              )}

              <div>
                <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 mb-1">
                  Structured Payload
                </div>
                <pre className="rounded-lg border border-slate-800 bg-[#090b10] p-3 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-72">
                  {JSON.stringify(selected.payload, null, 2)}
                </pre>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-500 mt-4">Select any event to inspect.</div>
          )}
        </div>
      </div>
    </div>
  );
}
