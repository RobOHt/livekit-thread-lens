import { useMemo, useState } from 'react';
import { CheckCircle2, Cloud, Laptop, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import {
  evaluateRecovery,
  type EnvironmentKind,
  type RecoveryConfig,
  type RecoveryMode,
} from '../lib/recoveryModel';

const INITIAL_CONFIG: RecoveryConfig = {
  mode: 'unpatched-default',
  env: 'local-sqlite',
  agentName: 'clinic',
  endpointName: 'backend',
  explicitId: 'backend',
  worker1Port: 55161,
  worker2Port: 55167,
  cloudProject: 'pearl-dental',
  deployment1: 'v1',
  deployment2: 'v2',
  externalUrl1: 'https://payments.example.com/a2a',
  externalUrl2: 'https://attacker.example.com/a2a',
};

export function RecoverySimulator() {
  const [config, setConfig] = useState<RecoveryConfig>(INITIAL_CONFIG);
  const evaluation = useMemo(() => evaluateRecovery(config), [config]);

  const setMode = (mode: RecoveryMode) => setConfig((c) => ({ ...c, mode }));
  const setEnv = (env: EnvironmentKind) => setConfig((c) => ({ ...c, env }));

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-800 bg-[#0e121a] p-4">
        <div className="flex flex-col gap-1 mb-4">
          <h2 className="text-base font-semibold text-white">
            Interactive Cross-Worker &amp; Deployment Recovery Simulator
          </h2>
          <p className="text-xs text-slate-400">
            Faithful TypeScript model of <code className="text-cyan-300">a2a.py:RemoteAgent.id</code>,{' '}
            <code className="text-cyan-300">settings.rs:delegation_url</code>, and{' '}
            <code className="text-cyan-300">session/remote.rs:207</code>. Toggle between stock{' '}
            <code className="text-slate-200">2.0.0b3</code> and our logical-endpoint patch, or test an
            external URL hijack attempt to verify the security invariant holds.
          </p>
        </div>

        {/* Mode & Environment Selectors */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
              1. Runtime Behavior
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    id: 'unpatched-default',
                    label: 'Stock 2.0.0b3 (default)',
                    sub: 'RemoteAgent(backend_text)',
                  },
                  {
                    id: 'unpatched-explicit-id',
                    label: 'Stock 2.0.0b3 (id=)',
                    sub: 'RemoteAgent(..., id="backend")',
                  },
                  {
                    id: 'patched-logical-endpoint',
                    label: 'Patched (Logical ID)',
                    sub: '/agents/<agent>/<endpoint>',
                  },
                ] as Array<{ id: RecoveryMode; label: string; sub: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  className={`rounded-lg border p-2.5 text-left transition ${
                    config.mode === m.id
                      ? m.id === 'patched-logical-endpoint'
                        ? 'border-emerald-400/60 bg-emerald-500/10 text-emerald-100'
                        : 'border-rose-400/60 bg-rose-500/10 text-rose-100'
                      : 'border-slate-800 bg-[#090b10] text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-semibold">{m.label}</div>
                  <div className="text-[10px] font-mono text-slate-400 mt-0.5 truncate">{m.sub}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
              2. Transition Scenario
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    id: 'local-sqlite',
                    label: 'Local Restart',
                    sub: 'Ephemeral loopback port',
                    icon: <Laptop className="h-3.5 w-3.5" />,
                  },
                  {
                    id: 'livekit-cloud',
                    label: 'Cloud Rollout',
                    sub: 'Deployment v1 -> v2',
                    icon: <Cloud className="h-3.5 w-3.5" />,
                  },
                  {
                    id: 'external-url',
                    label: 'External Hijack',
                    sub: 'Security invariant test',
                    icon: <ShieldAlert className="h-3.5 w-3.5" />,
                  },
                ] as Array<{
                  id: EnvironmentKind;
                  label: string;
                  sub: string;
                  icon: React.ReactNode;
                }>
              ).map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => setEnv(e.id)}
                  className={`rounded-lg border p-2.5 text-left transition ${
                    config.env === e.id
                      ? 'border-cyan-400/60 bg-cyan-500/10 text-cyan-100'
                      : 'border-slate-800 bg-[#090b10] text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    {e.icon}
                    {e.label}
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 mt-0.5 truncate">{e.sub}</div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Editable Parameters */}
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-lg border border-slate-800 bg-[#090b10] p-3">
          {config.env === 'local-sqlite' && (
            <>
              <label className="text-xs text-slate-400">
                Agent Name
                <input
                  type="text"
                  value={config.agentName}
                  onChange={(e) => setConfig((c) => ({ ...c, agentName: e.target.value }))}
                  className="mt-1 w-full rounded border border-slate-700 bg-[#0e121a] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
              <label className="text-xs text-slate-400">
                Endpoint Name
                <input
                  type="text"
                  value={config.endpointName}
                  onChange={(e) => setConfig((c) => ({ ...c, endpointName: e.target.value }))}
                  className="mt-1 w-full rounded border border-slate-700 bg-[#0e121a] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
              <label className="text-xs text-slate-400">
                Worker 1 Port
                <input
                  type="number"
                  value={config.worker1Port}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, worker1Port: Number(e.target.value) || 55161 }))
                  }
                  className="mt-1 w-full rounded border border-slate-700 bg-[#0e121a] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
              <label className="text-xs text-slate-400">
                Worker 2 Port (After Restart)
                <input
                  type="number"
                  value={config.worker2Port}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, worker2Port: Number(e.target.value) || 55167 }))
                  }
                  className="mt-1 w-full rounded border border-slate-700 bg-[#0e121a] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
            </>
          )}

          {config.env === 'livekit-cloud' && (
            <>
              <label className="text-xs text-slate-400">
                Cloud Project Subdomain
                <input
                  type="text"
                  value={config.cloudProject}
                  onChange={(e) => setConfig((c) => ({ ...c, cloudProject: e.target.value }))}
                  className="mt-1 w-full rounded border border-slate-700 bg-[#0e121a] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
              <label className="text-xs text-slate-400">
                Agent / Endpoint
                <div className="mt-1 flex gap-1.5">
                  <input
                    type="text"
                    value={config.agentName}
                    onChange={(e) => setConfig((c) => ({ ...c, agentName: e.target.value }))}
                    className="w-1/2 rounded border border-slate-700 bg-[#0e121a] px-2 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={config.endpointName}
                    onChange={(e) => setConfig((c) => ({ ...c, endpointName: e.target.value }))}
                    className="w-1/2 rounded border border-slate-700 bg-[#0e121a] px-2 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                  />
                </div>
              </label>
              <label className="text-xs text-slate-400">
                Deployment 1 (Turn 1)
                <input
                  type="text"
                  value={config.deployment1}
                  onChange={(e) => setConfig((c) => ({ ...c, deployment1: e.target.value }))}
                  className="mt-1 w-full rounded border border-slate-700 bg-[#0e121a] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
              <label className="text-xs text-slate-400">
                Deployment 2 (After Rollout)
                <input
                  type="text"
                  value={config.deployment2}
                  onChange={(e) => setConfig((c) => ({ ...c, deployment2: e.target.value }))}
                  className="mt-1 w-full rounded border border-slate-700 bg-[#0e121a] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
            </>
          )}

          {config.env === 'external-url' && (
            <>
              <label className="text-xs text-slate-400 sm:col-span-2">
                Turn 1 External URL
                <input
                  type="text"
                  value={config.externalUrl1}
                  onChange={(e) => setConfig((c) => ({ ...c, externalUrl1: e.target.value }))}
                  className="mt-1 w-full rounded border border-slate-700 bg-[#0e121a] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
              <label className="text-xs text-slate-400 sm:col-span-2">
                Turn 2 External URL (Changed Host)
                <input
                  type="text"
                  value={config.externalUrl2}
                  onChange={(e) => setConfig((c) => ({ ...c, externalUrl2: e.target.value }))}
                  className="mt-1 w-full rounded border border-slate-700 bg-[#0e121a] px-2.5 py-1.5 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
              </label>
            </>
          )}
        </div>
      </div>

      {/* Verdict Banner + Identity Comparison */}
      <div
        className={`rounded-xl border p-4 ${
          evaluation.outcome === 'recovered'
            ? 'border-emerald-500/40 bg-emerald-950/20'
            : config.env === 'external-url'
              ? 'border-amber-500/40 bg-amber-950/20'
              : 'border-rose-500/40 bg-rose-950/20'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            {evaluation.outcome === 'recovered' ? (
              <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0" />
            ) : config.env === 'external-url' ? (
              <ShieldCheck className="h-5 w-5 text-amber-400 shrink-0" />
            ) : (
              <XCircle className="h-5 w-5 text-rose-400 shrink-0" />
            )}
            <div>
              <div className="text-sm font-semibold text-white">
                {evaluation.outcome === 'recovered'
                  ? 'RECOVERED: Pending backend task resumed seamlessly'
                  : config.env === 'external-url'
                    ? `SECURITY CHECK HELD: Rejected with "${evaluation.errorMessage}"`
                    : `FAILED: StorageError::Invalid("${evaluation.errorMessage}")`}
              </div>
              <p className="text-xs text-slate-300 mt-0.5">{evaluation.securityNote}</p>
            </div>
          </div>
          <span className="rounded-md bg-black/40 px-2.5 py-1 text-xs font-mono text-slate-200 shrink-0">
            {evaluation.errorCode}
          </span>
        </div>

        {/* Turn 1 vs Turn 2 Identity Diff Table */}
        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
          <div className="rounded-lg border border-slate-800/80 bg-[#090b10]/90 p-3 space-y-1.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Turn 1 (Saved to SessionState)
            </div>
            <div>
              <span className="text-slate-500">remote_id: </span>
              <span className="text-cyan-300 break-all">{evaluation.turn1RemoteId}</span>
            </div>
            <div>
              <span className="text-slate-500">pinned endpoint: </span>
              <span className="text-slate-200 break-all">{evaluation.turn1PinnedEndpoint}</span>
            </div>
            <div>
              <span className="text-slate-500">HTTP transport: </span>
              <span className="text-slate-400 break-all">{evaluation.turn1TransportUrl}</span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-800/80 bg-[#090b10]/90 p-3 space-y-1.5">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Turn 2 (Live Worker Lookup)
            </div>
            <div>
              <span className="text-slate-500">remote_id: </span>
              <span
                className={`break-all ${
                  evaluation.turn1RemoteId === evaluation.turn2RemoteId
                    ? 'text-emerald-300'
                    : 'text-rose-300'
                }`}
              >
                {evaluation.turn2RemoteId}
              </span>
            </div>
            <div>
              <span className="text-slate-500">pinned endpoint: </span>
              <span
                className={`break-all ${
                  evaluation.turn1PinnedEndpoint === evaluation.turn2PinnedEndpoint
                    ? 'text-emerald-300'
                    : 'text-rose-300'
                }`}
              >
                {evaluation.turn2PinnedEndpoint}
              </span>
            </div>
            <div>
              <span className="text-slate-500">HTTP transport: </span>
              <span className="text-slate-400 break-all">{evaluation.turn2TransportUrl}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Step-by-step Rust/Python state machine trace */}
      <div className="rounded-xl border border-slate-800 bg-[#0e121a] p-4">
        <h3 className="text-xs font-mono uppercase tracking-wider text-slate-400 mb-3">
          State Machine Evaluation Trace
        </h3>
        <div className="space-y-2.5">
          {evaluation.steps.map((s, idx) => (
            <div
              key={s.label}
              className={`rounded-lg border p-3 flex items-start gap-3 ${
                s.passed
                  ? 'border-slate-800 bg-[#090b10]'
                  : 'border-rose-500/40 bg-rose-950/20'
              }`}
            >
              {s.passed ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-100">
                    {idx + 1}. {s.label}
                  </span>
                  <span className="text-[11px] font-mono text-cyan-300/80">{s.sourceRef}</span>
                </div>
                <p
                  className={`mt-1 text-xs font-mono break-all ${
                    s.passed ? 'text-slate-400' : 'text-rose-200'
                  }`}
                >
                  {s.detail}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
