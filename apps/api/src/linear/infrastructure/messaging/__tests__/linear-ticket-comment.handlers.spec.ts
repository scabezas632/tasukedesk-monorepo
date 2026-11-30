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
import type { PostLinearCommentCommand, PostLinearCommentError, PostLinearCommentOutcome } from '../../../application/post-linear-comment.js';
import { LinearConnection } from '../../../domain/linear-connection.js';
import { LinearProductLink } from '../../../domain/linear-product-link.js';
import type { LinearContentSwitches } from '../../../domain/linear-product-link.js';
import { LinearClientRejectedError, LinearCommentLinkInvalidError, LinearConnectionRevokedError, LinearNotConnectedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../../domain/linear.errors.js';
import { LINEAR_ISSUE_RETRY, LINEAR_RATE_LIMIT_WAIT_MAX_MS } from '../linear-ticket-issue.handlers.js';
import { LINEAR_COMMENT_ISSUE_WAIT_MAX_MS, LINEAR_COMMENT_RETRY, LINEAR_COMMENT_UNSEEN_ISSUE_WAIT_MAX_MS, LinearCommentTaskHandler, LinearMessageEventsHandler, POST_LINEAR_COMMENT_TASK } from '../linear-ticket-comment.handlers.js';

class SomethingNewError extends DomainError {
  readonly code = 'SOMETHING_NEW';
  constructor() {
    super('Something new');
  }
}

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const MESSAGE = '00000000-0000-7000-8000-0000000000f1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const EVENT_ID = '00000000-0000-7000-8000-0000000000ee';
const AT = new Date('2026-11-27T12:00:00.000Z');
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' };
const ON: LinearContentSwitches = { publicMessages: true, internalNotes: true };

const payloads = {
  'ticketing.customer-message-added': () => ticketingEventSchemas['ticketing.customer-message-added'].parse({ ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'PUBLIC' }),
  'ticketing.reply-delivered': () => ticketingEventSchemas['ticketing.reply-delivered'].parse({ ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, authorId: AGENT }),
  'ticketing.internal-note-added': () => ticketingEventSchemas['ticketing.internal-note-added'].parse({ ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'INTERNAL' }),
  'ticketing.reply-scheduled': () => ticketingEventSchemas['ticketing.reply-scheduled'].parse({ ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'PUBLIC' }),
} as const;
const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: EVENT_ID, type, schemaVersion: 1, occurredAt: AT, aggregateType: 'Message', aggregateId: MESSAGE, aggregateVersion: 1,
  tenantId: TEST_TENANT_ID, productId: PRODUCT, actor: { type: 'SYSTEM', id: 'test' }, correlationId: 'c', causationId: 'c', payload,
});

describe('LinearMessageEventsHandler (ADR-0124 §4)', () => {
  const clock = new FakeClock(AT);
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  let links: InMemoryLinearProductLinkRepository;
  let connections: InMemoryLinearConnectionRepository;
  let scheduler: InMemoryScheduler;
  const handler = () => new LinearMessageEventsHandler({ scheduler, links, connections });

  const connect = async (status: 'CONNECTED' | 'REVOKED' = 'CONNECTED'): Promise<void> => {
    const sealed = (value: string) => value as SealedSecret;
    const connection = expectOk(
      LinearConnection.connect({ workspace: { id: WORKSPACE, name: 'Acme', urlKey: 'acme' }, appActorId: 'app-user-1', tokens: { accessToken: sealed('a'), refreshToken: sealed('r'), accessExpiresAt: new Date('2026-11-28T12:00:00.000Z') } }, contexts.create({ actor: system })),
    );
    if (status === 'REVOKED') connection.markRevoked(contexts.create({ actor: system }));
    expectOk(await connections.save(connection));
  };
  const link = async (content: LinearContentSwitches = ON, workspaceId = WORKSPACE): Promise<void> => {
    const settings = { workspaceId, team: { id: 'team-1', name: 'Engineering', key: 'ENG' }, project: null, commentMode: 'INTERNAL_NOTE' as const, content, statusesFromLinear: [], statusesToLinear: [] };
    expectOk(await links.save(expectOk(LinearProductLink.link(PRODUCT, settings, contexts.create({ actor: system })))));
  };

  beforeEach(async () => {
    links = new InMemoryLinearProductLinkRepository();
    connections = new InMemoryLinearConnectionRepository();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    await connect();
    await link();
  });

  it('consumes the customer messages, the delivered replies and the internal notes, never a reply in its undo window, under a name it keeps', () => {
    expect(handler().consumer).toBe('linear-comments');
    expect(handler().eventTypes).toEqual(['ticketing.customer-message-added', 'ticketing.reply-delivered', 'ticketing.internal-note-added']);
  });

  it.each([
    ['ticketing.customer-message-added', 'PUBLIC'],
    ['ticketing.reply-delivered', 'PUBLIC'],
    ['ticketing.internal-note-added', 'INTERNAL'],
  ] as const)('schedules one comment task for %s, by ids, once per message, in the order of the ticket', async (type, visibility) => {
    await handler().handle(envelope(type, payloads[type]()));
    await handler().handle(envelope(type, payloads[type]()));

    expect(scheduler.tasks).toEqual([
      expect.objectContaining({
        type: POST_LINEAR_COMMENT_TASK,
        payload: { ticketId: TICKET, messageId: MESSAGE, visibility },
        runAt: AT,
        dedupeKey: `linear-comment:${MESSAGE}`,
        sequence: { key: `linear-comments:${TICKET}`, position: EVENT_ID },
      }),
    ]);
  });

  it.each([
    ['ticketing.customer-message-added', { publicMessages: false, internalNotes: true }],
    ['ticketing.reply-delivered', { publicMessages: false, internalNotes: true }],
    ['ticketing.internal-note-added', { publicMessages: true, internalNotes: false }],
  ] as const)('schedules nothing for %s while the product does not send that kind', async (type, content) => {
    links = new InMemoryLinearProductLinkRepository();
    await link(content);

    await handler().handle(envelope(type, payloads[type]()));

    expect(scheduler.tasks).toEqual([]);
  });

  it('schedules the task of a ticket that has no issue yet, nor a task to create one: the ticket-opened consumer may not have run yet', async () => {
    // No issue was ever saved in this suite: the comment task waits for it, bounded, instead of the message being dropped here.
    await handler().handle(envelope('ticketing.customer-message-added', payloads['ticketing.customer-message-added']()));

    expect(scheduler.tasks).toEqual([expect.objectContaining({ type: POST_LINEAR_COMMENT_TASK, payload: { ticketId: TICKET, messageId: MESSAGE, visibility: 'PUBLIC' } })]);
  });

  it('schedules nothing while the link is of another workspace than the one connected now', async () => {
    links = new InMemoryLinearProductLinkRepository();
    await link(ON, '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e60');

    await handler().handle(envelope('ticketing.customer-message-added', payloads['ticketing.customer-message-added']()));

    expect(scheduler.tasks).toEqual([]);
  });

  it('schedules nothing without a link or a connection that is CONNECTED', async () => {
    const event = envelope('ticketing.customer-message-added', payloads['ticketing.customer-message-added']());
    connections = new InMemoryLinearConnectionRepository();
    await connect('REVOKED');
    await handler().handle(event);
    links = new InMemoryLinearProductLinkRepository();
    connections = new InMemoryLinearConnectionRepository();
    await connect();
    await handler().handle(event);
    await handler().handle(envelope('ticketing.customer-message-added', ticketingEventSchemas['ticketing.customer-message-added'].parse({ ticketId: TICKET, productId: null, messageId: MESSAGE, visibility: 'PUBLIC' })));
    expect(scheduler.tasks).toEqual([]);
  });

  it('fails for good on a payload that breaks its contract, and never echoes it', async () => {
    const error = await handler()
      .handle(envelope('ticketing.internal-note-added', { ticketId: 'secret@example.com' }))
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PermanentHandlerError);
    expect(String((error as Error).message)).not.toContain('secret@example.com');
  });

  it('never consumes a scheduled reply: its side effects wait for ReplyDelivered (golden rule 4)', async () => {
    await expect(handler().handle(envelope('ticketing.reply-scheduled', payloads['ticketing.reply-scheduled']()))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(scheduler.tasks).toEqual([]);
  });
});

describe('LinearCommentTaskHandler (ADR-0124 §4)', () => {
  const clock = new FakeClock(AT);
  let answer: Result<PostLinearCommentOutcome, PostLinearCommentError>;
  let commands: PostLinearCommentCommand[];
  let logger: FakeAppLogger;
  const handler = () =>
    new LinearCommentTaskHandler({
      post: {
        execute: (command: PostLinearCommentCommand) => {
          commands.push(command);
          return Promise.resolve(answer);
        },
      },
      clock,
      logger,
    });
  const run = (payload: Record<string, unknown> = { ticketId: TICKET, messageId: MESSAGE, visibility: 'INTERNAL' }, extra: Partial<ScheduledTaskRun> = {}): ScheduledTaskRun => ({
    id: 'task-1', type: POST_LINEAR_COMMENT_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: AT, ...extra,
  });

  beforeEach(() => {
    answer = Ok({ kind: 'POSTED', linearCommentId: '6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d' });
    commands = [];
    logger = new FakeAppLogger();
  });

  it('posts the message as the system of the task tenant, and is done', async () => {
    expect(await handler().handle(run())).toEqual({ kind: 'COMPLETED' });
    expect(commands).toEqual([{ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-comment' }, ticketId: TICKET, messageId: MESSAGE, visibility: 'INTERNAL' }]);
    expect(handler().type).toBe('linear.post-ticket-comment');
    expect(handler().retry).toBe(LINEAR_COMMENT_RETRY);
  });

  it('is done without posting when the state at run time says so, logging the reason only', async () => {
    answer = Ok({ kind: 'SKIPPED', reason: 'SWITCHED_OFF' });

    expect(await handler().handle(run())).toEqual({ kind: 'COMPLETED' });
    expect(logger.infos).toEqual([{ event: 'linear_comment_skipped', fields: { ticketId: TICKET, messageId: MESSAGE, reason: 'SWITCHED_OFF' } }]);
  });

  /** A wait measured from `minutes` ago (the moment the use case says the issue was due from), whatever the deferral streak of the task. */
  const waitingSince = (minutes: number) => new Date(AT.getTime() - minutes * 60_000);
  const at = (ms: number) => new Date(AT.getTime() + ms);

  it('waits for an issue on its way without spending an attempt, sooner at first and every 15 minutes at most', async () => {
    answer = Ok({ kind: 'WAITING_FOR_ISSUE', issue: 'ON_ITS_WAY', since: AT });
    expect(await handler().handle(run())).toEqual({ kind: 'DEFERRED', until: at(30_000) });
    answer = Ok({ kind: 'WAITING_FOR_ISSUE', issue: 'ON_ITS_WAY', since: waitingSince(4) });
    expect(await handler().handle(run())).toEqual({ kind: 'DEFERRED', until: at(4 * 60_000) });
    answer = Ok({ kind: 'WAITING_FOR_ISSUE', issue: 'ON_ITS_WAY', since: waitingSince(10 * 60) });
    expect(await handler().handle(run())).toEqual({ kind: 'DEFERRED', until: at(15 * 60_000) });
    expect(logger.lines()).toEqual([]);
  });

  it.each([
    ['an issue on its way', 'ON_ITS_WAY', LINEAR_COMMENT_ISSUE_WAIT_MAX_MS],
    ['an issue nothing has asked for yet', 'NOT_SEEN', LINEAR_COMMENT_UNSEEN_ISSUE_WAIT_MAX_MS],
  ] as const)('stops waiting for %s at its bound, measured from when the issue was due, and is done logging why', async (_, issue, bound) => {
    answer = Ok({ kind: 'WAITING_FOR_ISSUE', issue, since: waitingSince(bound / 60_000 - 1) });
    expect(await handler().handle(run())).toMatchObject({ kind: 'DEFERRED' });
    answer = Ok({ kind: 'WAITING_FOR_ISSUE', issue, since: waitingSince(bound / 60_000) });
    expect(await handler().handle(run())).toEqual({ kind: 'COMPLETED' });
    expect(logger.warnings).toEqual([{ event: 'linear_comment_issue_wait_over', fields: { ticketId: TICKET, messageId: MESSAGE, issue } }]);
  });

  it('never lets a deferral streak of rate limits eat the wait for the issue: the bound is measured from the issue, not from the streak', async () => {
    // The task has been pausing for 23 hours (rate limits, then the issue): the issue itself was due only ten minutes ago.
    answer = Ok({ kind: 'WAITING_FOR_ISSUE', issue: 'NOT_SEEN', since: waitingSince(10) });

    expect(await handler().handle(run(undefined, { deferredSince: waitingSince(23 * 60) }))).toEqual({ kind: 'DEFERRED', until: at(10 * 60_000) });
    expect(logger.lines()).toEqual([]);
  });

  it('waits longer for an issue on its way than its own task can take, rate limits included, and for an unseen one longer than the opening event takes', () => {
    const issueTries = LINEAR_ISSUE_RETRY.delaysMs.slice(0, LINEAR_ISSUE_RETRY.maxAttempts - 1).reduce((sum, delay) => sum + delay, 0);
    // Each attempt of the issue task may follow a full run of rate-limit pauses.
    expect(LINEAR_COMMENT_ISSUE_WAIT_MAX_MS).toBeGreaterThan(issueTries + LINEAR_ISSUE_RETRY.maxAttempts * LINEAR_RATE_LIMIT_WAIT_MAX_MS);
    expect(LINEAR_COMMENT_UNSEEN_ISSUE_WAIT_MAX_MS).toBeGreaterThanOrEqual(60 * 60_000);
    expect(LINEAR_COMMENT_UNSEEN_ISSUE_WAIT_MAX_MS).toBeLessThan(LINEAR_COMMENT_ISSUE_WAIT_MAX_MS);
  });

  it('retries while Linear is unavailable, at the time Linear said when it said one, and on an answer it does not read or a lost race', async () => {
    const at = new Date('2026-11-27T12:05:00.000Z');
    answer = Err(new LinearUnavailableError(at));
    expect(await handler().handle(run())).toEqual({ kind: 'RETRY', at });
    answer = Err(new LinearUnexpectedResponseError());
    expect(await handler().handle(run())).toEqual({ kind: 'RETRY' });
    answer = Err(new ConcurrencyError('LinearCommentLink', MESSAGE));
    expect(await handler().handle(run())).toEqual({ kind: 'RETRY' });
  });

  it('waits out a rate limit without spending an attempt, up to its bound, then spends one', async () => {
    answer = Err(new LinearUnavailableError(undefined, true));

    expect(await handler().handle(run())).toEqual({ kind: 'DEFERRED', until: new Date(AT.getTime() + 60_000) });
    const paused = (minutes: number) => run(undefined, { deferredSince: new Date(AT.getTime() - minutes * 60_000) });
    expect(await handler().handle(paused(LINEAR_RATE_LIMIT_WAIT_MAX_MS / 60_000 - 1))).toEqual({ kind: 'DEFERRED', until: new Date(AT.getTime() + 60_000) });
    expect(await handler().handle(paused(LINEAR_RATE_LIMIT_WAIT_MAX_MS / 60_000))).toEqual({ kind: 'RETRY' });
    expect(logger.warnings.map((line) => line.event)).toEqual(['linear_comment_rate_limited_too_long']);
  });

  it.each([
    ['no connection', new LinearNotConnectedError()],
    ['a revoked connection', new LinearConnectionRevokedError()],
    ['an OAuth client Linear refuses', new LinearClientRejectedError()],
  ])('is done for good with %s: nothing is left to post to', async (_, error) => {
    answer = Err(error);

    expect(await handler().handle(run())).toEqual({ kind: 'COMPLETED' });
    expect(logger.infos).toEqual([{ event: 'linear_comment_skipped', fields: { ticketId: TICKET, messageId: MESSAGE, code: error.code } }]);
  });

  it('retries any other failure, a new one too, logging its code', async () => {
    answer = Err(new SomethingNewError() as unknown as LinearCommentLinkInvalidError);
    expect(await handler().handle(run())).toEqual({ kind: 'RETRY' });
    answer = Err(new LinearCommentLinkInvalidError('messageId'));
    expect(await handler().handle(run())).toEqual({ kind: 'RETRY' });

    expect(logger.warnings.map((line) => line.fields['code'])).toEqual(['SOMETHING_NEW', 'LINEAR_COMMENT_LINK_INVALID']);
  });

  it('fails for good on a payload it never schedules, and never echoes it', async () => {
    await expect(handler().handle(run({ ticketId: TICKET, messageId: 'secret@example.com', visibility: 'PUBLIC' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(handler().handle(run({ ticketId: TICKET, messageId: MESSAGE, visibility: 'PUBLIC', body: 'text' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(handler().handle(run({ ticketId: TICKET, messageId: MESSAGE, visibility: 'ESCALATION' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(commands).toEqual([]);
  });
});
