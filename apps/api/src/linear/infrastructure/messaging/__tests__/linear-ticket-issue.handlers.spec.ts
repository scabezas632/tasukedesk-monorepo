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
import { ConcurrencyError, DomainError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { TicketNotFoundError } from '../../../../ticketing/domain/ticketing.errors.js';
import type { OpenedLinearIssue, OpenLinearIssueCommand, OpenLinearIssueError } from '../../../application/open-linear-issue.js';
import { LinearConnection } from '../../../domain/linear-connection.js';
import { LinearProductLink } from '../../../domain/linear-product-link.js';
import { LinearClientRejectedError, LinearConnectionRevokedError, LinearNotConnectedError, LinearProductNotLinkedError, LinearTicketIssueInvalidError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../../domain/linear.errors.js';
import { CREATE_LINEAR_ISSUE_TASK, LINEAR_ISSUE_RETRY, LINEAR_RATE_LIMIT_WAIT_MAX_MS, LinearIssueTaskHandler, LinearTicketOpenedHandler } from '../linear-ticket-issue.handlers.js';

/** A failure the handler does not know: one a later change of `OpenLinearIssue` could add. */
class SomethingNewError extends DomainError {
  readonly code = 'SOMETHING_NEW';
  constructor() {
    super('Something new');
  }
}

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const AT = new Date('2026-11-27T12:00:00.000Z');
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' };

const opened = (productId: string | null = PRODUCT): Record<string, unknown> =>
  ticketingEventSchemas['ticketing.ticket-opened'].parse({
    ticketId: TICKET,
    productId,
    ownerTeamId: productId === null ? null : '00000000-0000-7000-8000-0000000000d1',
    statusId: productId === null ? null : '00000000-0000-7000-8000-0000000000b1',
    workflowVersion: productId === null ? null : 1,
    priority: 'NORMAL',
    source: 'EMAIL',
    contactId: '00000000-0000-7000-8000-0000000000f1',
    topicId: null,
    messageId: '00000000-0000-7000-8000-0000000000f2',
    originKind: null,
    originTicketId: null,
    originMessageId: null,
  });
const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: '00000000-0000-7000-8000-0000000000ee', type, schemaVersion: 1, occurredAt: AT, aggregateType: 'Ticket', aggregateId: TICKET, aggregateVersion: 1,
  tenantId: TEST_TENANT_ID, productId: PRODUCT, actor: { type: 'SYSTEM', id: 'test' }, correlationId: 'c', causationId: 'c', payload,
});

describe('LinearTicketOpenedHandler (ADR-0124 §2)', () => {
  const clock = new FakeClock(AT);
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  let links: InMemoryLinearProductLinkRepository;
  let connections: InMemoryLinearConnectionRepository;
  let scheduler: InMemoryScheduler;
  const handler = () => new LinearTicketOpenedHandler({ scheduler, links, connections });

  const connect = async (workspaceId = WORKSPACE): Promise<LinearConnection> => {
    const sealed = (value: string) => value as SealedSecret;
    const connection = expectOk(
      LinearConnection.connect({ workspace: { id: workspaceId, name: 'Acme', urlKey: 'acme' }, appActorId: 'app-user-1', tokens: { accessToken: sealed('a'), refreshToken: sealed('r'), accessExpiresAt: new Date('2026-11-28T12:00:00.000Z') } }, contexts.create({ actor: system })),
    );
    expectOk(await connections.save(connection));
    return (await connections.find()).unwrap();
  };
  const link = async (workspaceId = WORKSPACE): Promise<void> => {
    const settings = { workspaceId, team: { id: 'team-1', name: 'Engineering', key: 'ENG' }, project: null, commentMode: 'INTERNAL_NOTE' as const, content: { publicMessages: false, internalNotes: false }, statusesFromLinear: [], statusesToLinear: [] };
    expectOk(await links.save(expectOk(LinearProductLink.link(PRODUCT, settings, contexts.create({ actor: system })))));
  };

  beforeEach(() => {
    links = new InMemoryLinearProductLinkRepository();
    connections = new InMemoryLinearConnectionRepository();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
  });

  it('consumes only the opening of a ticket, never an imported one, under a name it keeps', () => {
    expect(handler().consumer).toBe('linear-ticket-issues');
    expect(handler().eventTypes).toEqual(['ticketing.ticket-opened']);
  });

  it('schedules the issue of a new ticket of a linked product, once per ticket, when it was opened', async () => {
    await connect();
    await link();

    await handler().handle(envelope('ticketing.ticket-opened', opened()));

    expect(scheduler.tasks).toEqual([expect.objectContaining({ type: CREATE_LINEAR_ISSUE_TASK, payload: { ticketId: TICKET }, runAt: AT, dedupeKey: `linear-ticket-issue:${TICKET}` })]);
  });

  it.each([
    ['a product without a link', async () => connect(), opened()],
    ['a ticket in triage', async () => { await connect(); await link(); }, opened(null)],
    ['a product of another link', async () => { await connect(); await link(); }, { ...opened(), productId: OTHER_PRODUCT }],
    ['an organization without a connection', async () => link(), opened()],
    ['a link of another workspace than the connection', async () => { await connect('8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e60'); await link(); }, opened()],
  ] as const)('schedules nothing for %s', async (_, arrange, payload) => {
    await arrange();

    await handler().handle(envelope('ticketing.ticket-opened', payload));

    expect(scheduler.tasks).toEqual([]);
  });

  it('schedules nothing while the connection is revoked', async () => {
    const connection = await connect();
    await link();
    connection.markRevoked(contexts.create({ actor: system }));
    expectOk(await connections.save(connection));

    await handler().handle(envelope('ticketing.ticket-opened', opened()));

    expect(scheduler.tasks).toEqual([]);
  });

  it('fails for good on a payload that breaks its contract, and never echoes it', async () => {
    await expect(handler().handle(envelope('ticketing.ticket-opened', { ticketId: 'secret@example.com' }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});

describe('LinearIssueTaskHandler (ADR-0124 §2)', () => {
  const clock = new FakeClock(AT);
  let answer: Result<OpenedLinearIssue, OpenLinearIssueError>;
  let commands: OpenLinearIssueCommand[];
  let logger: FakeAppLogger;
  const handler = () =>
    new LinearIssueTaskHandler({
      open: {
        execute: (command) => {
          commands.push(command);
          return Promise.resolve(answer);
        },
      },
      clock,
      logger,
    });
  const run = (payload: Record<string, unknown> = { ticketId: TICKET }): ScheduledTaskRun => ({ id: 'task-1', type: CREATE_LINEAR_ISSUE_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: AT });

  beforeEach(() => {
    answer = Ok({ created: true, issue: { identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' } });
    commands = [];
    logger = new FakeAppLogger();
  });

  it('opens the issue as the system of the task tenant, and is done', async () => {
    expect(await handler().handle(run())).toEqual({ kind: 'COMPLETED' });
    expect(commands).toEqual([{ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-ticket-issue' }, ticketId: TICKET }]);
  });

  it('declares a bounded retry policy of its own', () => {
    expect(handler().type).toBe('linear.create-ticket-issue');
    expect(handler().retry).toBe(LINEAR_ISSUE_RETRY);
    expect(LINEAR_ISSUE_RETRY.maxAttempts).toBeGreaterThan(1);
  });

  it('retries while Linear is unavailable, at the time Linear said when it said one', async () => {
    answer = Err(new LinearUnavailableError());
    expect(await handler().handle(run())).toEqual({ kind: 'RETRY' });

    const at = new Date(AT.getTime() + 120_000);
    answer = Err(new LinearUnavailableError(at));
    expect(await handler().handle(run())).toEqual({ kind: 'RETRY', at });
  });

  it('waits out a rate limit without spending an attempt, until its Retry-After or a minute', async () => {
    const at = new Date(AT.getTime() + 30_000);
    answer = Err(new LinearUnavailableError(at, true));
    expect(await handler().handle(run())).toEqual({ kind: 'DEFERRED', until: at });

    answer = Err(new LinearUnavailableError(undefined, true));
    expect(await handler().handle(run())).toEqual({ kind: 'DEFERRED', until: new Date(AT.getTime() + 60_000) });
  });

  it.each([
    ['an answer Linear did not mean', new LinearUnexpectedResponseError()],
    ['a lost race on the reservation', new ConcurrencyError('LinearTicketIssue', TICKET)],
  ])('retries after %s', async (_, failure) => {
    answer = Err(failure);
    expect(await handler().handle(run())).toEqual({ kind: 'RETRY' });
  });

  it.each([
    ['the connection was revoked', new LinearConnectionRevokedError()],
    ['the organization disconnected', new LinearNotConnectedError()],
    ['the product was unlinked', new LinearProductNotLinkedError('NOT_LINKED')],
    ['the link is of another workspace now', new LinearProductNotLinkedError('WORKSPACE_MISMATCH')],
    ['the ticket is gone', new TicketNotFoundError()],
    ['the OAuth client is refused', new LinearClientRejectedError()],
  ])('is done without a retry when %s, and logs why by code only', async (_, failure) => {
    answer = Err(failure);

    expect(await handler().handle(run())).toEqual({ kind: 'COMPLETED' });
    expect(logger.lines()).toEqual([expect.objectContaining({ event: 'linear_issue_skipped', fields: { ticketId: TICKET, code: failure.code } })]);
  });

  it('stops pausing for a rate limit that lasts past its bound: it spends an attempt, so a permanent 429 ends with the retry policy', async () => {
    answer = Err(new LinearUnavailableError(undefined, true));
    const paused = (minutes: number): ScheduledTaskRun => ({ ...run(), deferredSince: new Date(AT.getTime() - minutes * 60_000) });

    expect(await handler().handle(paused(LINEAR_RATE_LIMIT_WAIT_MAX_MS / 60_000 - 1))).toEqual({ kind: 'DEFERRED', until: new Date(AT.getTime() + 60_000) });
    expect(await handler().handle(paused(LINEAR_RATE_LIMIT_WAIT_MAX_MS / 60_000))).toEqual({ kind: 'RETRY' });
    expect(logger.warnings).toEqual([expect.objectContaining({ event: 'linear_issue_rate_limited_too_long', fields: { ticketId: TICKET, attempt: 1 } })]);
  });

  it.each([
    ['an error of no known kind', new SomethingNewError()],
    ['a reservation Tasuke could not keep', new LinearTicketIssueInvalidError('linearIssueId')],
  ])('retries, logging a warning, after %s: only a known permanent outcome ends the task', async (_, failure) => {
    answer = Err(failure as OpenLinearIssueError);

    expect(await handler().handle(run())).toEqual({ kind: 'RETRY' });
    expect(logger.warnings).toEqual([{ event: 'linear_issue_failed', fields: { ticketId: TICKET, code: failure.code, attempt: 1 } }]);
  });

  it('fails for good on a payload it never schedules, and never echoes it', async () => {
    await expect(handler().handle(run({ ticketId: 'secret@example.com' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(handler().handle(run({ ticketId: TICKET, body: 'text' }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
