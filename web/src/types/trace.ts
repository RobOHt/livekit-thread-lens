export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export interface JsonObject {
  [key: string]: JsonValue;
}

export type LaneId = 'client' | 'frontend' | 'router' | 'backend' | 'storage';
export type StepStatus = 'ok' | 'warn' | 'error';

export interface TraceStep {
  seq: number;
  t_ms: number;
  lane: LaneId;
  worker: string;
  kind: string;
  title: string;
  detail: string;
  status: StepStatus;
  payload: JsonObject;
  source_ref: string | null;
}

export interface DecodedPartition {
  partition_key: string;
  version: number;
  state: JsonObject | null;
  lease_holder: string | null;
  lease_token: string | null;
  lease_expires_at_ms: number | null;
  drained_id: number | null;
}

export interface DecodedItem {
  pos: number;
  id: string;
  partition_key: string;
  seq: number;
  message_id: string | null;
  payload: JsonObject | null;
}

export interface DecodedTask {
  pos: number;
  task_id: string;
  partition_key: string;
  endpoint: string | null;
  name: string | null;
  message_id: string | null;
  status: string;
  updated_at_ms: number | null;
  data: JsonObject | null;
  internal: JsonObject | null;
}

export interface AppliedWrite {
  id: string;
  applied_at_ms: number;
}

export interface DecodedThread {
  file: string;
  thread_id: string;
  file_size_bytes: number;
  schema_version: number | null;
  tables: string[];
  partitions: DecodedPartition[];
  items: DecodedItem[];
  tasks: DecodedTask[];
  events: JsonObject[];
  context_scopes: JsonObject[];
  applied_writes: AppliedWrite[];
}

export interface CapturedScenario {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  severity: 'error' | 'ok' | 'info';
  livekit_version: string;
  sqlite_file: string;
  remote_id_arg: string | null;
  worker1_url: string;
  worker2_url: string;
  outcome: 'failed' | 'completed';
  primary_error: string;
  steps: TraceStep[];
  threads: DecodedThread[];
}

export interface CapturedTraceBundle {
  generated_at: string;
  livekit_agents_version: string;
  upstream_commit: string;
  scenarios: CapturedScenario[];
}
