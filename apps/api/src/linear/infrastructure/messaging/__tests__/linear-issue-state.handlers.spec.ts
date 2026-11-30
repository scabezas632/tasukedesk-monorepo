import { ticketingEventSchemas } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryLinearConnectionRepository, InMemoryLinearProductLinkRepository } from '../../../../../test/fakes/in-memory-linear.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import type { SealedSecret } from '../../../../shared/application/secret-sealer.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { DomainError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { PushLinearIssueStateCommand, PushLinearIssueStateError, PushLinearIssueStateOutcome } from '../../../application/push-linear-issue-state.js';
import { LinearConnection } from '../../../domain/linear-connection.js';
import { LinearProductLink } from '../../../domain/linear-product-link.js';
import { LinearClientRejectedError, LinearConnectionRevokedError, LinearNotConnectedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../../domain/linear.errors.js';
import { LINEAR_RATE_LIMIT_WAIT_MAX_MS } from '../linear-ticket-issue.handlers.js';
import { LINEAR_ISSUE_STATE_RETRY, LinearIssueStateTaskHandler, LinearTicketStatusEventsHandler, PUSH_LINEAR_ISSUE_STATE_TASK } from '../linear-issue-state.handlers.js';

class SomethingNewError extends DomainError {
  readonly code = 'SOMETHING_NEW';
  constructor() {
    super('Something new');
  }
}

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const OPEN = '00000000-0000-7000-8000-0000000000b1';
const SOLVED = '00000000-0000-7000-8000-0000000000b2';
const EVENT = '00000000-0000-7000-8000-0000000000ee';
const AT = new Date('2026-11-29T12:00:00.000Z');
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' };

const PAYLOADS = {
  'ticketing.ticket-status-changed': { ticketId: TICKET, productId: PRODUCT, fromStatusId: OPEN, toStatusId: SOLVED, from: 'OPEN', to: 'SOLVED', workflowVersion: 1 },
  'ticketing.ticket-reopened': { ticketId: TICKET, productId: PRODUCT, fromStatusId: SOLVED, toStatusId: OPEN, from: 'SOLVED', to: 'OPEN', workflowVersion: 1, messageId: '00000000-0000-7000-8000-0000000000f1', resolutionCycle: 1 },
  'ticketing.ticket-restored': { ticketId: TICKET, productId: PRODUCT, statusId: OPEN, workflowVersion: 1 },
} as const;
const envelope = (type: keyof typeof PAYLOADS, payload: Record<string, unknown> = ticketingEventSchemas[type].parse(PAYLOADS[type])): EventEnvelope => ({
  id: EVENT, type, schemaVersion: 1, occurredAt: AT, aggregateType: 'Ticket', aggregateId: TICKET, aggregateVersion: 2,
  tenantId: TEST_TENANT_ID, productId: PRODUCT, actor: { type: 'AGENT', id: 'agent-1' }, correlationId: 'c', causationId: 'c', payload,
});

describe('LinearTicketStatusEventsHandler (ADR-0124 §6)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(AT), new FakeIdGenerator());
  let links: InMemoryLinearProductLinkRepository;
  let connections: InMemoryLinearConnectionRepository;
  let scheduler: InMemoryScheduler;
  const handler = () => new LinearTicketStatusEventsHandler({ scheduler, links, connections });
  const connect = async (workspaceId = WORKSPACE): Promise<LinearConnection> => {
    const sealed = (value: string) => value as SealedSecret;
    const connection = expectOk(
      LinearConnection.connect({ workspace: { id: workspaceId, name: 'Acme', urlKey: 'acme' }, appActorId: 'app-user-1', tokens: { accessToken: sealed('a'), refreshToken: sealed('r'), accessExpiresAt: new Date('2026-11-30T12:00:00.000Z') } }, contexts.create({ actor: system })),
    );
    expectOk(await connections.save(connection));
    return (await connections.find()).unwrap();
  };
  const link = async (): Promise<void> => {
    const settings = { workspaceId: WORKSPACE, team: { id: 'team-1', name: 'Engineering', key: 'ENG' }, project: null, commentMode: 'INTERNAL_NOTE' as const, content: { publicMessages: false, internalNotes: false }, statusesFromLinear: [], statusesToLinear: [] };
    expectOk(await links.save(expectOk(LinearProductLink.link(PRODUCT, settings, contexts.create({ actor: system })))));
  };

  beforeEach(() => {
    links = new InMemoryLinearProductLinkRepository();
    connections = new InMemoryLinearConnectionRepository();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
  });

  it('consumes every move of a ticket\'s status (by hand, a customer\'s reopening, a restore) under a name it keeps', () => {
    expect(handler().consumer).toBe('linear-issue-states');
    expect(handler().eventTypes).toEqual(['ticketing.ticket-status-changed', 'ticketing.ticket-reopened', 'ticketing.ticket-restored']);
  });

  it.each(Object.keys(PAYLOADS) as Array<keyof typeof PAYLOADS>)('schedules one push of the ticket\'s state for %s of a linked product, in the ticket\'s order', async (type) => {
    await connect();
    await link();

    await handler().handle(envelope(type));

    expect(scheduler.tasks).toEqual([
      expect.objectContaining({ type: PUSH_LINEAR_ISSUE_STATE_TASK, payload: { ticketId: TICKET }, runAt: AT, dedupeKey: `linear-issue-state:${EVENT}`, sequence: { key: `linear-issue-states:${TICKET}`, position: EVENT } }),
    ]);
  });

  it.each([
    ['a product without a link', async (): Promise<void> => void (await connect())],
    ['an organization not connected', link],
    [
      'a connection revoked',
      async (): Promise<void> => {
        await link();
        const connection = await connect();
        connection.markRevoked(contexts.create({ actor: system }));
        expectOk(await connections.save(connection));
      },
    ],
    [
      'a connection of another workspace than the link',
      async (): Promise<void> => {
        await link();
        await connect('8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e60');
      },
    ],
  ])('schedules nothing for %s', async (_, arrange) => {
    await arrange();

    await handler().handle(envelope('ticketing.ticket-status-changed'));

    expect(scheduler.tasks).toEqual([]);
  });

  it('fails for good on a payload that breaks its contract, or an event it does not follow, never echoing it', async () => {
    await expect(handler().handle(envelope('ticketing.ticket-status-changed', { ticketId: 'secret@example.com' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(handler().handle({ ...envelope('ticketing.ticket-status-changed'), type: 'ticketing.ticket-opened' })).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});

describe('LinearIssueStateTaskHandler (ADR-0124 §6)', () => {
  const clock = new FakeClock(AT);
  let answer: Result<PushLinearIssueStateOutcome, PushLinearIssueStateError>;
  let commands: PushLinearIssueStateCommand[];
  let logger: FakeAppLogger;
  const handler = () =>
    new LinearIssueStateTaskHandler({
      push: {
        execute: (command) => {
          commands.push(command);
          return Promise.resolve(answer);
        },
      },
      clock,
      logger,
    });
  const run = (over: Partial<ScheduledTaskRun> = {}): ScheduledTaskRun => ({ id: 'task-1', type: PUSH_LINEAR_ISSUE_STATE_TASK, tenantId: TEST_TENANT_ID, payload: { ticketId: TICKET }, attempt: 1, runAt: AT, ...over });

  beforeEach(() => {
    answer = Ok({ kind: 'MOVED', linearStateId: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e03' });
    commands = [];
    logger = new FakeAppLogger();
  });

  it('pushes the ticket\'s state in the task\'s organization, logs the move with ids, and is done', async () => {
    expect(await handler().handle(run())).toEqual({ kind: 'COMPLETED' });
    expect(commands).toEqual([{ tenantId: TEST_TENANT_ID, ticketId: TICKET }]);
    expect(logger.infos).toEqual([{ event: 'linear_issue_state_pushed', fields: { ticketId: TICKET, linearStateId: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e03' } }]);
  });

  it('declares a bounded retry policy', () => {
    expect(handler().type).toBe('linear.push-issue-state');
    expect(handler().retry).toBe(LINEAR_ISSUE_STATE_RETRY);
    expect(LINEAR_ISSUE_STATE_RETRY.maxAttempts).toBeGreaterThan(1);
  });

  it('is done when there was nothing to push, logging the closed reason', async () => {
    answer = Ok({ kind: 'SKIPPED', reason: 'ISSUE_AGREES' });

    expect(await handler().handle(run())).toEqual({ kind: 'COMPLETED' });
    expect(logger.infos).toEqual([{ event: 'linear_issue_state_skipped', fields: { ticketId: TICKET, reason: 'ISSUE_AGREES' } }]);
  });

  it('retries while Linear is unavailable, at the time it said, and after an answer it did not mean', async () => {
    const at = new Date(AT.getTime() + 120_000);
    answer = Err(new LinearUnavailableError(at));
    expect(await handler().handle(run())).toEqual({ kind: 'RETRY', at });
    answer = Err(new LinearUnexpectedResponseError());
    expect(await handler().handle(run())).toEqual({ kind: 'RETRY' });
  });

  it('waits out a rate limit without spending an attempt, for a bounded run of pauses only', async () => {
    const at = new Date(AT.getTime() + 30_000);
    answer = Err(new LinearUnavailableError(at, true));
    expect(await handler().handle(run())).toEqual({ kind: 'DEFERRED', until: at });

    const since = new Date(AT.getTime() - LINEAR_RATE_LIMIT_WAIT_MAX_MS);
    expect(await handler().handle(run({ deferredSince: since }))).toEqual({ kind: 'RETRY', at });
    expect(logger.warnings).toEqual([{ event: 'linear_issue_state_rate_limited_too_long', fields: { ticketId: TICKET, attempt: 1 } }]);
  });

  it.each([
    ['the organization disconnected', new LinearNotConnectedError()],
    ['the connection was revoked', new LinearConnectionRevokedError()],
    ['the OAuth client was refused', new LinearClientRejectedError()],
  ])('is done for good when %s: nothing to push to (logged by code)', async (_, failure) => {
    answer = Err(failure);

    expect(await handler().handle(run())).toEqual({ kind: 'COMPLETED' });
    expect(logger.infos).toEqual([{ event: 'linear_issue_state_skipped', fields: { ticketId: TICKET, code: failure.code } }]);
  });

  it('retries an error it does not know, warning with its code: a move is never dropped because nobody listed its error', async () => {
    answer = Err(new SomethingNewError() as unknown as PushLinearIssueStateError);

    expect(await handler().handle(run({ attempt: 3 }))).toEqual({ kind: 'RETRY' });
    expect(logger.warnings).toEqual([{ event: 'linear_issue_state_failed', fields: { ticketId: TICKET, code: 'SOMETHING_NEW', attempt: 3 } }]);
  });

  it('fails for good on an invalid payload, never echoing it', async () => {
    await expect(handler().handle(run({ payload: { ticketId: 'secret@example.com' } }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
