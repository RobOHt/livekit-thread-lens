export type RecoveryMode = 'unpatched-default' | 'unpatched-explicit-id' | 'patched-logical-endpoint';
export type EnvironmentKind = 'local-sqlite' | 'livekit-cloud' | 'external-url';

export interface RecoveryConfig {
  mode: RecoveryMode;
  env: EnvironmentKind;
  agentName: string;
  endpointName: string;
  explicitId: string;
  worker1Port: number;
  worker2Port: number;
  cloudProject: string;
  deployment1: string;
  deployment2: string;
  externalUrl1: string;
  externalUrl2: string;
}

export interface RecoveryCheckStep {
  label: string;
  detail: string;
  passed: boolean;
  sourceRef: string;
}

export interface RecoveryEvaluation {
  outcome: 'recovered' | 'failed';
  errorCode: 'NONE' | 'NO_KNOWN_TASKS' | 'ENDPOINT_CHANGED';
  errorMessage: string | null;
  turn1TransportUrl: string;
  turn2TransportUrl: string;
  turn1RemoteId: string;
  turn2RemoteId: string;
  turn1PinnedEndpoint: string;
  turn2PinnedEndpoint: string;
  steps: RecoveryCheckStep[];
  securityNote: string;
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.includes('?') ? trimmed : trimmed.replace(/\/+$/, '');
}

function computeIdentity(
  config: RecoveryConfig,
  turn: 1 | 2,
): { transportUrl: string; remoteId: string; pinnedEndpoint: string } {
  const isExternal = config.env === 'external-url';
  const transportUrl = isExternal
    ? normalizeUrl(turn === 1 ? config.externalUrl1 : config.externalUrl2)
    : config.env === 'local-sqlite'
      ? `http://127.0.0.1:${turn === 1 ? config.worker1Port : config.worker2Port}/agents/${config.agentName}/_/${config.endpointName}`
      : `https://${config.cloudProject}.livekit.cloud/agents/${config.agentName}/${turn === 1 ? config.deployment1 : config.deployment2}/${config.endpointName}`;

  const logicalEndpoint = `/agents/${config.agentName}/${config.endpointName}`;
  const explicit = config.explicitId.trim() || null;

  if (config.mode === 'unpatched-default') {
    return {
      transportUrl,
      remoteId: transportUrl,
      pinnedEndpoint: transportUrl,
    };
  }

  if (config.mode === 'unpatched-explicit-id') {
    return {
      transportUrl,
      remoteId: explicit ?? transportUrl,
      pinnedEndpoint: transportUrl,
    };
  }

  // Patched mode:
  // - Same-app A2AEndpoint pins its deployment- and port-independent logical path (`/agents/<agent>/<endpoint>`).
  // - External URL keeps strict URL pinning so pointing an existing `id` at a different host is still refused!
  const pinnedEndpoint = isExternal ? transportUrl : logicalEndpoint;
  const remoteId = explicit ?? pinnedEndpoint;
  return {
    transportUrl,
    remoteId,
    pinnedEndpoint,
  };
}

export function evaluateRecovery(config: RecoveryConfig): RecoveryEvaluation {
  const t1 = computeIdentity(config, 1);
  const t2 = computeIdentity(config, 2);

  const steps: RecoveryCheckStep[] = [
    {
      label: 'Turn 1: Save pending backend task in SessionState',
      detail: `remote_agents[${JSON.stringify(t1.remoteId)}].endpoint = ${JSON.stringify(t1.pinnedEndpoint)} (transport: ${t1.transportUrl})`,
      passed: true,
      sourceRef: 'python/livekit-agents/livekit/agents/a2a.py:92',
    },
    {
      label: 'Turn 2: Delegation router matches saved InputRequired',
      detail: `F_ROUTE selects pending task AST_backend_01 belonging to saved remote ${JSON.stringify(t1.remoteId)}`,
      passed: true,
      sourceRef: 'rust/crates/lk-agents-core/src/delegation/remote/routing/mod.rs:141',
    },
  ];

  // Step 3: snapshot.remote_agents.get(remote_id)
  if (t1.remoteId !== t2.remoteId) {
    steps.push({
      label: 'Turn 2: Look up snapshot.remote_agents.get(remote_id)',
      detail: `Lookup key ${JSON.stringify(t2.remoteId)} not found in saved keys [${JSON.stringify(t1.remoteId)}] -> returns None`,
      passed: false,
      sourceRef: 'rust/crates/lk-agents-core/src/session/remote.rs:206',
    });
    steps.push({
      label: 'Turn 2: Validate selected task_id on remote',
      detail: 'StorageError::Invalid("this remote has no known tasks") — pending backend task is permanently orphaned',
      passed: false,
      sourceRef: 'rust/crates/lk-agents-core/src/delegation/remote/routing/mod.rs:148',
    });

    return {
      outcome: 'failed',
      errorCode: 'NO_KNOWN_TASKS',
      errorMessage: 'this remote has no known tasks',
      turn1TransportUrl: t1.transportUrl,
      turn2TransportUrl: t2.transportUrl,
      turn1RemoteId: t1.remoteId,
      turn2RemoteId: t2.remoteId,
      turn1PinnedEndpoint: t1.pinnedEndpoint,
      turn2PinnedEndpoint: t2.pinnedEndpoint,
      steps,
      securityNote:
        config.env === 'external-url'
          ? 'Without a shared id, each distinct external URL creates a separate remote entry.'
          : 'Default RemoteAgent(backend_text) derives id from ephemeral delegation_url, breaking every restart or Cloud rollout.',
    };
  }

  steps.push({
    label: 'Turn 2: Look up snapshot.remote_agents.get(remote_id)',
    detail: `Matched saved remote_agents[${JSON.stringify(t2.remoteId)}]`,
    passed: true,
    sourceRef: 'rust/crates/lk-agents-core/src/session/remote.rs:206',
  });

  // Step 4: if remote.endpoint != endpoint
  if (t1.pinnedEndpoint !== t2.pinnedEndpoint) {
    steps.push({
      label: 'Turn 2: Check endpoint pinning (remote.endpoint == endpoint)',
      detail: `Mismatch: saved ${JSON.stringify(t1.pinnedEndpoint)} != live ${JSON.stringify(t2.pinnedEndpoint)} -> StorageError::Invalid("the saved remote endpoint changed")`,
      passed: false,
      sourceRef: 'rust/crates/lk-agents-core/src/session/remote.rs:207',
    });

    return {
      outcome: 'failed',
      errorCode: 'ENDPOINT_CHANGED',
      errorMessage: 'the saved remote endpoint changed',
      turn1TransportUrl: t1.transportUrl,
      turn2TransportUrl: t2.transportUrl,
      turn1RemoteId: t1.remoteId,
      turn2RemoteId: t2.remoteId,
      turn1PinnedEndpoint: t1.pinnedEndpoint,
      turn2PinnedEndpoint: t2.pinnedEndpoint,
      steps,
      securityNote:
        config.env === 'external-url'
          ? 'Expected security rejection: reusing an explicit id against a different external URL is still refused.'
          : 'Even with explicit id="backend", unpatched remote.rs:207 rejects the new worker port or Cloud deployment URL.',
    };
  }

  steps.push({
    label: 'Turn 2: Check endpoint pinning (remote.endpoint == endpoint)',
    detail: `Pinned identity ${JSON.stringify(t2.pinnedEndpoint)} matches; HTTP dispatches to live transport ${t2.transportUrl}`,
    passed: true,
    sourceRef: 'rust/crates/lk-agents-runtime/src/delegation/remote/mod.rs:95',
  });
  steps.push({
    label: 'Turn 2: Continue pending backend task & commit checkpoint',
    detail: 'Answer delivered to AST_backend_01 -> approval read-back -> booking committed once.',
    passed: true,
    sourceRef: 'rust/crates/lk-agents-core/src/session/remote.rs:43',
  });

  return {
    outcome: 'recovered',
    errorCode: 'NONE',
    errorMessage: null,
    turn1TransportUrl: t1.transportUrl,
    turn2TransportUrl: t2.transportUrl,
    turn1RemoteId: t1.remoteId,
    turn2RemoteId: t2.remoteId,
    turn1PinnedEndpoint: t1.pinnedEndpoint,
    turn2PinnedEndpoint: t2.pinnedEndpoint,
    steps,
    securityNote:
      config.env === 'external-url'
        ? 'Same external URL on the same id continues cleanly.'
        : 'Same-app logical identity survives worker restarts and Cloud deployment rollouts while keeping external URLs strictly pinned.',
  };
}
