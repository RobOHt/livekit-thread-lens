import { useEffect, useState } from 'react';
import {
  Activity,
  Database,
  ExternalLink,
  FileCode2,
  FlaskConical,
  GitBranch,
  Layers,
} from 'lucide-react';
import { PatchViewer } from './components/PatchViewer';
import { RecoverySimulator } from './components/RecoverySimulator';
import { SqliteDropzone } from './components/SqliteDropzone';
import { StorageXRay } from './components/StorageXRay';
import { SwimlaneTimeline } from './components/SwimlaneTimeline';
import type { CapturedScenario, CapturedTraceBundle, DecodedThread } from './types/trace';

type MainTab = 'timeline' | 'simulator' | 'storage' | 'patch';

export function App() {
  const [bundle, setBundle] = useState<CapturedTraceBundle | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>('bug-1a-default-restart');
  const [activeTab, setActiveTab] = useState<MainTab>('timeline');
  const [customThread, setCustomThread] = useState<DecodedThread | null>(null);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}traces/captured_traces.json`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<CapturedTraceBundle>;
      })
      .then((data) => {
        setBundle(data);
        if (data.scenarios.length > 0) {
          setSelectedId(data.scenarios[0].id);
        }
      })
      .catch((err: unknown) => {
        setLoadError(err instanceof Error ? err.message : 'Failed to load captured traces');
      });
  }, []);

  const activeScenario: CapturedScenario | null =
    bundle?.scenarios.find((s) => s.id === selectedId) ?? bundle?.scenarios[0] ?? null;

  const storageThreads: DecodedThread[] = customThread
    ? [customThread, ...(activeScenario?.threads ?? [])]
    : (activeScenario?.threads ?? []);

  return (
    <div className="min-h-screen bg-[#090b10] text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-slate-800/90 bg-[#090b10]/90 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 rounded-lg bg-cyan-500/15 border border-cyan-400/40 flex items-center justify-center text-cyan-300">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold tracking-tight text-white">
                  ThreadLens for LiveKit Agents 2.0
                </h1>
                <span className="rounded bg-cyan-500/15 border border-cyan-500/30 px-1.5 py-0.5 text-[10px] font-mono text-cyan-200">
                  v2.0.0b3
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Durable thread SQLite JSONB X-ray + unreported cross-worker A2A delegation restart bug &amp; fix
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono">
            <a
              href="https://github.com/RobOHt/livekit-thread-lens"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0e121a] px-3 py-1.5 text-slate-200 hover:border-cyan-400 hover:text-white transition"
            >
              <GitBranch className="h-3.5 w-3.5" />
              RobOHt/livekit-thread-lens
              <ExternalLink className="h-3 w-3 text-slate-400" />
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl w-full px-4 py-5 space-y-5 flex-1">
        {/* Scenario Strip */}
        {bundle && (
          <section aria-label="Captured scenarios">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                Real Traces Captured from stock livekit-agents=={bundle.livekit_agents_version} (commit{' '}
                {bundle.upstream_commit.slice(0, 7)})
              </span>
              <span className="text-[11px] font-mono text-slate-500 hidden sm:inline">
                Zero mocked JSON — every trace backed by real SQLiteStorage DB
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {bundle.scenarios.map((sc) => {
                const active = sc.id === selectedId;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(sc.id);
                      setCustomThread(null);
                    }}
                    className={`rounded-xl border p-3 text-left transition ${
                      active
                        ? sc.severity === 'error'
                          ? 'border-rose-400/60 bg-rose-950/20'
                          : sc.severity === 'ok'
                            ? 'border-emerald-400/60 bg-emerald-950/20'
                            : 'border-cyan-400/60 bg-cyan-950/20'
                        : 'border-slate-800 bg-[#0e121a] hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-mono font-semibold ${
                          sc.severity === 'error'
                            ? 'bg-rose-500/20 text-rose-300'
                            : sc.severity === 'ok'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-sky-500/20 text-sky-300'
                        }`}
                      >
                        {sc.badge}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500">
                        {sc.steps.length} events
                      </span>
                    </div>
                    <div className="mt-1.5 text-xs font-semibold text-white line-clamp-1">
                      {sc.title}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400 line-clamp-2">
                      {sc.primary_error ? `Error: ${sc.primary_error}` : sc.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {loadError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 text-sm text-rose-200">
            Failed to load captured trace bundle: {loadError}
          </div>
        )}

        {/* Navigation Tabs */}
        <nav className="flex flex-wrap gap-2 border-b border-slate-800 pb-3" aria-label="Workspace views">
          {(
            [
              { id: 'timeline', label: 'Execution Swimlanes', icon: <Activity className="h-4 w-4" /> },
              { id: 'simulator', label: 'Recovery Lab (Before / After)', icon: <FlaskConical className="h-4 w-4" /> },
              { id: 'storage', label: 'SQLite Storage X-Ray', icon: <Database className="h-4 w-4" /> },
              { id: 'patch', label: 'Repro & PR Patch', icon: <FileCode2 className="h-4 w-4" /> },
            ] as Array<{ id: MainTab; label: string; icon: React.ReactNode }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition ${
                activeTab === t.id
                  ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-100'
                  : 'border-slate-800 bg-[#0e121a] text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>

        {/* Active View */}
        {activeTab === 'timeline' && activeScenario && (
          <SwimlaneTimeline key={activeScenario.id} scenario={activeScenario} />
        )}

        {activeTab === 'simulator' && <RecoverySimulator />}

        {activeTab === 'storage' && (
          <div className="space-y-4">
            <SqliteDropzone
              sampleSqlitePath={activeScenario?.sqlite_file}
              onDecoded={(thread) => setCustomThread(thread)}
            />
            <StorageXRay threads={storageThreads} />
          </div>
        )}

        {activeTab === 'patch' && <PatchViewer />}
      </main>

      <footer className="border-t border-slate-800/80 py-3 px-4 text-center text-[11px] font-mono text-slate-500">
        Built by Robin Zhong after hands-on testing of livekit/agents@v2.0 (2.0.0b3) · Zero-Any TypeScript · Client-side SQLite JSONB WASM
      </footer>
    </div>
  );
}

export default App;
