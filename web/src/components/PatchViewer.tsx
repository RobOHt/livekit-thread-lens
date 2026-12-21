import { useEffect, useState } from 'react';
import { Check, Copy, FileCode2, Terminal } from 'lucide-react';

const REPRO_CMD =
  'uv run --prerelease=allow --with "livekit-agents==2.0.0b3" python repro/repro_remote_restart_bug.py';

export function PatchViewer() {
  const [patchText, setPatchText] = useState<string>('Loading unified patch...');
  const [reproText, setReproText] = useState<string>('Loading reproduction script...');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activeFile, setActiveFile] = useState<'patch' | 'repro'>('patch');

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}artifacts/fix_remote_endpoint_identity.patch`)
      .then((r) => r.text())
      .then(setPatchText)
      .catch(() => setPatchText('Failed to load patch file.'));
    fetch(`${import.meta.env.BASE_URL}artifacts/repro_remote_restart_bug.py`)
      .then((r) => r.text())
      .then(setReproText)
      .catch(() => setReproText('Failed to load repro script.'));
  }, []);

  const copyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  return (
    <div className="space-y-4">
      {/* One-liner repro bar */}
      <div className="rounded-xl border border-slate-800 bg-[#0e121a] p-4 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-cyan-300">
            <Terminal className="h-4 w-4" />
            Run Zero-API-Key Repro on Stock livekit-agents==2.0.0b3
          </div>
          <button
            type="button"
            onClick={() => copyText('cmd', REPRO_CMD)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1 text-xs font-mono text-slate-200 hover:border-cyan-400"
          >
            {copiedKey === 'cmd' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedKey === 'cmd' ? 'Copied' : 'Copy Command'}
          </button>
        </div>
        <pre className="rounded-lg border border-slate-800 bg-[#090b10] px-3 py-2 text-xs font-mono text-emerald-300 overflow-x-auto">
          {REPRO_CMD}
        </pre>
      </div>

      {/* File switcher */}
      <div className="rounded-xl border border-slate-800 bg-[#0e121a] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#0b0e15] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveFile('patch')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-mono transition ${
                activeFile === 'patch'
                  ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              patch/fix_remote_endpoint_identity.patch
            </button>
            <button
              type="button"
              onClick={() => setActiveFile('repro')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-mono transition ${
                activeFile === 'repro'
                  ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              repro/repro_remote_restart_bug.py
            </button>
          </div>

          <button
            type="button"
            onClick={() => copyText('file', activeFile === 'patch' ? patchText : reproText)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1 text-xs font-mono text-slate-200 hover:border-cyan-400"
          >
            {copiedKey === 'file' ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            {copiedKey === 'file' ? 'Copied' : 'Copy File'}
          </button>
        </div>

        <div className="max-h-[520px] overflow-auto bg-[#090b10] p-4 text-[11px] font-mono leading-relaxed">
          {activeFile === 'patch' ? (
            patchText.split('\n').map((line, i) => {
              let cls = 'text-slate-300';
              if (line.startsWith('+') && !line.startsWith('+++')) {
                cls = 'bg-emerald-500/10 text-emerald-300';
              } else if (line.startsWith('-') && !line.startsWith('---')) {
                cls = 'bg-rose-500/10 text-rose-300';
              } else if (line.startsWith('@@') || line.startsWith('diff --git')) {
                cls = 'text-cyan-300 font-semibold';
              }
              return (
                <div key={i} className={`px-2 whitespace-pre ${cls}`}>
                  {line || ' '}
                </div>
              );
            })
          ) : (
            <pre className="text-slate-300 whitespace-pre">{reproText}</pre>
          )}
        </div>
      </div>
    </div>
  );
}
