import initSqlJs, { type Database, type QueryExecResult, type SqlJsStatic } from 'sql.js';
import type {
  AppliedWrite,
  DecodedItem,
  DecodedPartition,
  DecodedTask,
  DecodedThread,
  JsonObject,
  JsonValue,
} from '../types/trace';

let sqlPromise: Promise<SqlJsStatic> | null = null;

function getSql(wasmLocateUrl?: string): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    sqlPromise = (async () => {
      if (wasmLocateUrl) {
        return initSqlJs({ locateFile: () => wasmLocateUrl });
      }
      const wasmUrl = `${import.meta.env.BASE_URL}sql-wasm.wasm`;
      const res = await fetch(wasmUrl);
      if (!res.ok) {
        throw new Error(`Failed to fetch ${wasmUrl} (HTTP ${res.status})`);
      }
      const wasmBinary = await res.arrayBuffer();
      return initSqlJs({
        wasmBinary,
        locateFile: () => wasmUrl,
      });
    })();
  }
  return sqlPromise;
}

function parseMaybeJson(val: unknown): JsonValue {
  if (val === null || val === undefined) {
    return null;
  }
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as JsonValue;
    } catch {
      return val;
    }
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return val;
  }
  return String(val);
}

function asJsonObject(val: JsonValue): JsonObject | null {
  if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
    return val;
  }
  return null;
}

function rowsToObjects(result: QueryExecResult[]): Array<Record<string, unknown>> {
  if (result.length === 0) {
    return [];
  }
  const { columns, values } = result[0];
  return values.map((row) => {
    const obj: Record<string, unknown> = {};
    columns.forEach((col, i) => {
      obj[col] = row[i];
    });
    return obj;
  });
}

function readDynamicTable(db: Database, tableName: string): JsonObject[] {
  const pragma = rowsToObjects(db.exec(`PRAGMA table_info("${tableName}")`));
  const cols = pragma.map((r) => String(r.name));
  if (cols.length === 0) {
    return [];
  }
  const selectParts = cols.map(
    (c) => `CASE WHEN typeof("${c}")='blob' THEN json("${c}") ELSE "${c}" END AS "${c}"`,
  );
  const rows = rowsToObjects(db.exec(`SELECT ${selectParts.join(', ')} FROM "${tableName}"`));
  return rows.map((row) => {
    const out: JsonObject = {};
    for (const c of cols) {
      out[c] = parseMaybeJson(row[c]);
    }
    return out;
  });
}

export async function decodeSqliteBytes(
  bytes: Uint8Array,
  filename: string,
  wasmLocateUrl?: string,
): Promise<DecodedThread> {
  const SQL = await getSql(wasmLocateUrl);
  const db = new SQL.Database(bytes);

  try {
    const tableRows = rowsToObjects(
      db.exec("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"),
    );
    const tables = tableRows.map((r) => String(r.name));
    const tableSet = new Set(tables);

    let schemaVersion: number | null = null;
    if (tableSet.has('schema_version')) {
      const sv = rowsToObjects(db.exec('SELECT version FROM schema_version LIMIT 1'));
      if (sv.length > 0 && typeof sv[0].version === 'number') {
        schemaVersion = sv[0].version;
      }
    }

    const partitions: DecodedPartition[] = [];
    if (tableSet.has('partitions')) {
      const rows = rowsToObjects(
        db.exec(
          'SELECT partition_key, version, json(state) AS state_json, lease_holder, lease_token, lease_expires_at_ms, drained_id FROM partitions ORDER BY partition_key',
        ),
      );
      for (const r of rows) {
        partitions.push({
          partition_key: String(r.partition_key ?? ''),
          version: Number(r.version ?? 0),
          state: asJsonObject(parseMaybeJson(r.state_json)),
          lease_holder: r.lease_holder === null ? null : String(r.lease_holder),
          lease_token: r.lease_token === null ? null : String(r.lease_token),
          lease_expires_at_ms:
            r.lease_expires_at_ms === null ? null : Number(r.lease_expires_at_ms),
          drained_id: r.drained_id === null ? null : Number(r.drained_id),
        });
      }
    }

    const items: DecodedItem[] = [];
    if (tableSet.has('items')) {
      const rows = rowsToObjects(
        db.exec(
          'SELECT pos, id, partition_key, seq, message_id, json(payload) AS payload_json FROM items ORDER BY pos',
        ),
      );
      for (const r of rows) {
        items.push({
          pos: Number(r.pos ?? 0),
          id: String(r.id ?? ''),
          partition_key: String(r.partition_key ?? ''),
          seq: Number(r.seq ?? 0),
          message_id: r.message_id === null ? null : String(r.message_id),
          payload: asJsonObject(parseMaybeJson(r.payload_json)),
        });
      }
    }

    const tasks: DecodedTask[] = [];
    if (tableSet.has('tasks')) {
      const rows = rowsToObjects(
        db.exec(
          'SELECT pos, task_id, partition_key, endpoint, name, message_id, status, updated_at_ms, json(data) AS data_json, CASE WHEN internal IS NOT NULL THEN json(internal) ELSE NULL END AS internal_json FROM tasks ORDER BY pos',
        ),
      );
      for (const r of rows) {
        tasks.push({
          pos: Number(r.pos ?? 0),
          task_id: String(r.task_id ?? ''),
          partition_key: String(r.partition_key ?? ''),
          endpoint: r.endpoint === null ? null : String(r.endpoint),
          name: r.name === null ? null : String(r.name),
          message_id: r.message_id === null ? null : String(r.message_id),
          status: String(r.status ?? ''),
          updated_at_ms: r.updated_at_ms === null ? null : Number(r.updated_at_ms),
          data: asJsonObject(parseMaybeJson(r.data_json)),
          internal: asJsonObject(parseMaybeJson(r.internal_json)),
        });
      }
    }

    const events = tableSet.has('events') ? readDynamicTable(db, 'events') : [];
    const contextScopes = tableSet.has('context_scopes')
      ? readDynamicTable(db, 'context_scopes')
      : [];

    const appliedWrites: AppliedWrite[] = [];
    if (tableSet.has('applied_writes')) {
      const rows = rowsToObjects(
        db.exec('SELECT id, applied_at_ms FROM applied_writes ORDER BY applied_at_ms'),
      );
      for (const r of rows) {
        appliedWrites.push({
          id: String(r.id ?? ''),
          applied_at_ms: Number(r.applied_at_ms ?? 0),
        });
      }
    }

    const threadId = filename.replace(/\.sqlite$/i, '');

    return {
      file: filename,
      thread_id: threadId,
      file_size_bytes: bytes.byteLength,
      schema_version: schemaVersion,
      tables,
      partitions,
      items,
      tasks,
      events,
      context_scopes: contextScopes,
      applied_writes: appliedWrites,
    };
  } finally {
    db.close();
  }
}
