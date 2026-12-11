import { LocalApprovalBroker, packetDigest } from '../src/broker.ts';
import { approvalBytes, digest, phases } from '../src/policy.ts';
import { createSupervisedHost } from '../src/supervised-host.ts';

// These factories are called by trusted deployment code. Never resolve a draft,
// signature, project path, issue number or worker from model arguments.
export function supervised({ project, stream, options, current, withDraftLock, decision }) {
  if (!(options.broker instanceof LocalApprovalBroker)) throw new Error('Use the packet-aware local broker');
  const host = createSupervisedHost(options);
  const lookup = (receipt) => options.broker.receiptState(project, stream, receipt);

  async function read() {
    const id = await current();
    const draft = await host.prepare(id);
    const { envelope, manifest, teamApproval } = draft;
    if (
      envelope.project !== project ||
      manifest.stream !== stream ||
      !phases.includes(envelope.phase) ||
      typeof envelope.candidateSha !== 'string' ||
      !/^[a-f0-9]{40}([a-f0-9]{24})?$/.test(envelope.candidateSha) ||
      typeof envelope.expiresAt !== 'string' ||
      !Number.isFinite(Date.parse(envelope.expiresAt))
    ) {
      throw new Error('Draft outside enrolled stream');
    }
    const receipt = digest(approvalBytes(envelope));
    const view = {
      mode: 'supervised',
      phase: envelope.phase,
      candidateSha: envelope.candidateSha,
      expiresAt: new Date(envelope.expiresAt).toISOString(),
      approval: teamApproval ? 'team' : 'owner',
      actionCount: manifest.actions.length,
      expected: packetDigest(envelope, teamApproval?.payloadDigest),
      receipt,
      execution: lookup(receipt) ?? null,
    };
    return { id, draft, view };
  }

  return Object.freeze({
    project,
    stream,
    mode: 'supervised',
    status: () => withDraftLock(async () => (await read()).view),
    receipt: (receipt) => ({ receipt, execution: lookup(receipt) ?? null }),
    apply: (expected) =>
      withDraftLock(async () => {
        const { id, draft, view } = await read();
        if (expected !== view.expected) return { status: 'stale-preview' };
        if (view.execution && (view.execution.revoked || view.execution.state !== 'staged')) {
          return { status: 'check-receipt', receipt: view.receipt, execution: view.execution };
        }
        // Only retrieve existing approval material. The host independently verifies it.
        const approval = await decision(draft);
        if (approval?.ready !== true) return { status: 'awaiting-approval' };
        // apply re-reads the draft. The broker rechecks the fingerprint under its
        // transaction before attestation or any effect, including for team approvals.
        const { receipt, outcome, next } = await host.apply(id, approval.signature, expected);
        if (receipt !== view.receipt) throw new Error('Receipt mismatch');
        return { status: 'completed', receipt, outcome, next };
      }),
  });
}

const stages = new Set(['new', 'review', 'armed', 'changes', 'executing', 'reconcile', 'blocked', 'closed']);
export function headless({ project, stream, issue, state, run, withControllerLock }) {
  if (!Number.isSafeInteger(issue) || issue < 1) throw new Error('Invalid enrolled issue');
  function status() {
    const s = state.load(issue);
    const story = JSON.stringify([project, stream]);
    if (
      (s.story && s.story !== story) ||
      !stages.has(s.stage) ||
      ![...phases, 'closed', 'blocked'].includes(s.phase) ||
      !Number.isSafeInteger(s.revision)
    ) {
      throw new Error('Invalid controller snapshot');
    }
    // Bind to the whole local checkpoint but exclude all untrusted comments,
    // outbox messages, URLs, private links and historical receipts from output.
    return {
      mode: 'headless',
      phase: s.phase,
      stage: s.stage,
      revision: s.revision,
      feedbackCount: s.feedback.length,
      findingCount: s.key ? (s.findings?.length ?? 0) : 0,
      expected: digest(JSON.stringify([story, issue, s])),
    };
  }
  return Object.freeze({
    project,
    stream,
    mode: 'headless',
    status: () => withControllerLock(status),
    sync: (expected) =>
      withControllerLock(async () => {
        if (expected !== status().expected) return { status: 'stale-preview' };
        // One turn of the original scheduler. Only GitHub and the signing service
        // can supply approval signals. A sync can publish or execute a gate.
        await run(issue);
        return status();
      }),
  });
}

// Create once per operator process, shared by every HTTP request. Roles are
// rechecked from the operator's map on every call, even on a long-lived session.
export function registry(bindings = new Map(), grants = new Map()) {
  const enrolled = new Map(bindings);
  const streams = new Set();
  for (const [name, gate] of enrolled) {
    const identity = JSON.stringify([gate.project, gate.stream]);
    if (
      typeof name !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name) ||
      ![gate.project, gate.stream].every((value) => typeof value === 'string' && value.trim()) ||
      streams.has(identity)
    )
      throw new Error('Invalid alias or duplicate stream');
    streams.add(identity);
  }
  return ({ subject, execute }) => {
    function access(name) {
      const permission = grants.get(subject)?.get(name);
      if (!['read', 'execute'].includes(permission)) return;
      return { workflow: name, mode: enrolled.get(name).mode, execute: execute === true && permission === 'execute' };
    }
    return {
      list: () => [...enrolled.keys()].map(access).filter(Boolean),
      async invoke(name, operation, argument) {
        const gate = enrolled.get(name);
        const write = ['apply', 'sync'].includes(operation);
        if (
          !gate ||
          !access(name) ||
          (write && !access(name).execute) ||
          !['status', 'receipt', 'apply', 'sync'].includes(operation) ||
          typeof gate[operation] !== 'function'
        ) {
          throw new Error('Operation unavailable');
        }
        return gate[operation](argument);
      },
    };
  };
}
