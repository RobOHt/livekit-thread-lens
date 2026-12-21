import { useRef, useState } from 'react';
import { Database, Loader2, Upload } from 'lucide-react';
import { decodeSqliteBytes } from '../lib/sqliteDecoder';
import type { DecodedThread } from '../types/trace';

interface Props {
  onDecoded: (thread: DecodedThread) => void;
  sampleSqlitePath?: string;
}

export function SqliteDropzone({ onDecoded, sampleSqlitePath }: Props) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFile, setLastFile] = useState<string | null>(null);

  async function handleBytes(bytes: Uint8Array, name: string) {
    setBusy(true);
    setError(null);
    try {
      const decoded = await decodeSqliteBytes(bytes, name);
      setLastFile(`${name} (${decoded.items.length} items, ${decoded.partitions.length} partition)`);
      onDecoded(decoded);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to decode SQLite file');
    } finally {
      setBusy(false);
    }
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    const buf = await file.arrayBuffer();
    await handleBytes(new Uint8Array(buf), file.name);
  }

  async function handleBundledDemo() {
    const target = sampleSqlitePath ?? 'traces/bug_1a_default_restart.sqlite';
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}${target}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      const name = target.split('/').pop() ?? 'thread.sqlite';
      await handleBytes(new Uint8Array(buf), name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fetch bundled SQLite file');
      setBusy(false);
    }
  }

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void handleFile(e.dataTransfer.files[0]);
      }}
      className="rounded-xl border border-dashed border-cyan-500/40 bg-cyan-950/10 px-4 py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-2.5">
        <Database className="h-4 w-4 text-cyan-400 shrink-0 mt-0.5" />
        <div className="text-xs">
          <div className="font-semibold text-cyan-100">
            Client-Side SQLite JSONB Decoder (sql.js WebAssembly)
          </div>
          <div className="text-slate-400">
            Drop any real{' '}
            <code className="text-slate-300">~/.livekit/agent-threads/threads/AT_*.sqlite</code>{' '}
            file to decode <code className="text-slate-300">json(payload)</code> locally with zero upload.
          </div>
          {lastFile && (
            <div className="mt-1 font-mono text-[11px] text-emerald-300">
              Decoded in WASM: {lastFile}
            </div>
          )}
          {error && <div className="mt-1 font-mono text-[11px] text-rose-300">{error}</div>}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <input
          ref={inputRef}
          type="file"
          accept=".sqlite,.sqlite3,.db"
          className="hidden"
          onChange={(e) => void handleFile(e.target.files?.[0])}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleBundledDemo()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-mono text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Database className="h-3.5 w-3.5" />}
          Decode Real .sqlite in WASM
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090b10] px-3 py-1.5 text-xs font-mono text-slate-200 hover:border-slate-500 disabled:opacity-50"
        >
          <Upload className="h-3.5 w-3.5" />
          Open Local .sqlite
        </button>
      </div>
    </div>
  );
}
