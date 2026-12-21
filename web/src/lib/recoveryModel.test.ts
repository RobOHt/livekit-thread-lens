import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateRecovery, type RecoveryConfig } from './recoveryModel';
import { decodeSqliteBytes } from './sqliteDecoder';

const BASE_CONFIG: RecoveryConfig = {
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
  externalUrl1: 'https://booking-a.example.com/a2a',
  externalUrl2: 'https://attacker.example.com/a2a',
};

describe('evaluateRecovery — Bug 1A, Bug 1B, Cloud Rollout & Patched Invariants', () => {
  it('reproduces Bug 1A: unpatched default RemoteAgent fails with no known tasks after port change', () => {
    const res = evaluateRecovery({ ...BASE_CONFIG, mode: 'unpatched-default', env: 'local-sqlite' });
    expect(res.outcome).toBe('failed');
    expect(res.errorCode).toBe('NO_KNOWN_TASKS');
    expect(res.errorMessage).toBe('this remote has no known tasks');
    expect(res.turn1RemoteId).toContain(':55161/');
    expect(res.turn2RemoteId).toContain(':55167/');
  });

  it('reproduces Bug 1B: unpatched explicit id fails with saved remote endpoint changed after port change', () => {
    const res = evaluateRecovery({
      ...BASE_CONFIG,
      mode: 'unpatched-explicit-id',
      env: 'local-sqlite',
    });
    expect(res.outcome).toBe('failed');
    expect(res.errorCode).toBe('ENDPOINT_CHANGED');
    expect(res.errorMessage).toBe('the saved remote endpoint changed');
    expect(res.turn1RemoteId).toBe('backend');
    expect(res.turn2RemoteId).toBe('backend');
  });

  it('reproduces Cloud deployment rollout failure (v1 -> v2) when unpatched', () => {
    const defaultCloud = evaluateRecovery({
      ...BASE_CONFIG,
      mode: 'unpatched-default',
      env: 'livekit-cloud',
    });
    expect(defaultCloud.errorCode).toBe('NO_KNOWN_TASKS');

    const explicitCloud = evaluateRecovery({
      ...BASE_CONFIG,
      mode: 'unpatched-explicit-id',
      env: 'livekit-cloud',
    });
    expect(explicitCloud.errorCode).toBe('ENDPOINT_CHANGED');
  });

  it('patched logical endpoint recovers seamlessly across both local port restarts and Cloud v1->v2 rollouts', () => {
    const localFixed = evaluateRecovery({
      ...BASE_CONFIG,
      mode: 'patched-logical-endpoint',
      env: 'local-sqlite',
      explicitId: '',
    });
    expect(localFixed.outcome).toBe('recovered');
    expect(localFixed.turn1PinnedEndpoint).toBe('/agents/clinic/backend');
    expect(localFixed.turn2PinnedEndpoint).toBe('/agents/clinic/backend');
    expect(localFixed.turn1TransportUrl).toContain(':55161/');
    expect(localFixed.turn2TransportUrl).toContain(':55167/');

    const cloudFixed = evaluateRecovery({
      ...BASE_CONFIG,
      mode: 'patched-logical-endpoint',
      env: 'livekit-cloud',
      explicitId: '',
    });
    expect(cloudFixed.outcome).toBe('recovered');
    expect(cloudFixed.turn1PinnedEndpoint).toBe('/agents/clinic/backend');
    expect(cloudFixed.turn2PinnedEndpoint).toBe('/agents/clinic/backend');
  });

  it('preserves security invariant: patched mode STILL rejects external URL hijack on the same id', () => {
    const hijack = evaluateRecovery({
      ...BASE_CONFIG,
      mode: 'patched-logical-endpoint',
      env: 'external-url',
      explicitId: 'payments',
      externalUrl1: 'https://payments.example.com/a2a',
      externalUrl2: 'https://attacker.example.com/a2a',
    });
    expect(hijack.outcome).toBe('failed');
    expect(hijack.errorCode).toBe('ENDPOINT_CHANGED');
    expect(hijack.errorMessage).toBe('the saved remote endpoint changed');
  });
});

describe('decodeSqliteBytes — real livekit-agents==2.0.0b3 AT_*.sqlite JSONB decoding', () => {
  it('decodes real captured bug_1a_default_restart.sqlite JSONB blobs via sql.js WASM', async () => {
    const sqlitePath = path.resolve(__dirname, '../../../traces/bug_1a_default_restart.sqlite');
    const wasmPath = path.resolve(__dirname, '../../public/sql-wasm.wasm');
    const bytes = new Uint8Array(fs.readFileSync(sqlitePath));
    const decoded = await decodeSqliteBytes(bytes, 'bug_1a_default_restart.sqlite', wasmPath);

    expect(decoded.schema_version).toBe(1);
    expect(decoded.partitions.length).toBeGreaterThanOrEqual(1);
    expect(decoded.items.length).toBeGreaterThanOrEqual(3);
    expect(decoded.applied_writes.length).toBeGreaterThanOrEqual(1);

    const frontendPart = decoded.partitions[0];
    expect(frontendPart.state).not.toBeNull();
    const innerState = frontendPart.state?.state as Record<string, unknown> | undefined;
    expect(innerState).toBeDefined();
    expect(innerState?.remote_agents).toBeDefined();
  });
});
