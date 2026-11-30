import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { ConcurrencyError, DomainError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { DetachLinearIssueCommand, DetachLinearIssueOutcome, PostLinearMoveNoticeCommand, PostLinearMoveNoticeError, PostLinearMoveNoticeOutcome } from '../../../application/end-linear-issue-sync.js';
import { LinearClientRejectedError, LinearConnectionRevokedError, LinearNotConnectedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../../domain/linear.errors.js';
import { LINEAR_RATE_LIMIT_WAIT_MAX_MS } from '../linear-ticket-issue.handlers.js';
import { LINEAR_MOVE_NOTICE_RETRY, LinearMoveNoticeTaskHandler, LinearTicketMovedHandler, POST_LINEAR_MOVE_NOTICE_TASK } from '../linear-ticket-move.handlers.js';

class SomethingNewError extends DomainError {
  readonly code = 'SOMETHING_NEW';
  constructor() {
    super('Something new');
  }
}

const FROM = '00000000-0000-7000-8000-0000000000c1';
const TO = '00000000-0000-7000-8000-0000000000c2';
const EVENT = '00000000-0000-7000-8000-0000000000ee';
const AT = new Date('2026-11-29T12:00:00.000Z');
const PAYLOAD = {
  fromTicketId: FROM,
  toTicketId: TO,
  fromProductId: '00000000-0000-7000-8000-0000000000a1',
  toProductId: '00000000-0000-7000-8000-0000000000a2',
  fromNoteId: '00000000-0000-7000-8000-0000000000f1',
  toNoteId: '00000000-0000-7000-8000-0000000000f2',
};
const envelope = (type = 'ticketing.ticket-moved-to-product', payload: Record<string, unknown> = PAYLOAD): EventEnvelope => ({
  id: EVENT, type, schemaVersion: 1, occurredAt: AT, aggregateType: 'Ticket', aggregateId: TO, aggregateVersion: 1,
  tenantId: TEST_TENANT_ID, productId: PAYLOAD.toProductId, actor: { type: 'AGENT', id: 'agent-1' }, correlationId: 'corr-1', causationId: 'cause-1', payload,
});

describe('LinearTicketMovedHandler (ADR-0124 §8)', () => {
  let scheduler: InMemoryScheduler;
  let answer: Result<DetachLinearIssueOutcome, ConcurrencyError>;
  let commands: DetachLinearIssueCommand[];
  const handler = () =>
    new LinearTicketMovedHandler({
      scheduler,
      detach: {
        execute: (command) => {
          commands.push(command);
          return Promise.resolve(answer);
        },
      },
    });

  beforeEach(() => {
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    answer = Ok({ kind: 'DETACHED', farewell: true });
    commands = [];
  });

  it('reacts to the move only, by a consumer of its own (its inbox key)', () => {
    expect(handler().eventTypes).toEqual(['ticketing.ticket-moved-to-product']);
    expect(handler().consumer).toBe('linear-ticket-moves');
  });

  it('ends the sync of the ticket that MOVED as the SYSTEM, in the causal chain of the move, and schedules its last comment once', async () => {
    await handler().handle(envelope());

    expect(commands).toEqual([{ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-ticket-moved' }, ticketId: FROM, correlationId: 'corr-1', causationId: EVENT }]);
    expect(scheduler.tasks).toEqual([expect.objectContaining({ type: POST_LINEAR_MOVE_NOTICE_TASK, payload: { ticketId: FROM }, runAt: AT, dedupeKey: `linear-move-notice:${FROM}` })]);
  });

  // The new ticket's own issue comes from `ticketing.ticket-opened`, like any new ticket of a linked product: this handler never creates one.
  it.each<[string, DetachLinearIssueOutcome]>([
    ['the link was pending (no issue known in Linear)', { kind: 'DETACHED', farewell: false }],
    ['the link had ended already (a redelivery)', { kind: 'ALREADY_DETACHED' }],
    ['the moved ticket had no issue', { kind: 'NO_ISSUE' }],
  ])('schedules nothing when %s', async (_, outcome) => {
    answer = Ok(outcome);

    await handler().handle(envelope());

    expect(scheduler.tasks).toEqual([]);
  });

  it('throws on a conflict, so the dispatcher delivers the event again', async () => {
    answer = Err(new ConcurrencyError('LinearTicketIssue', FROM));

    await expect(handler().handle(envelope())).rejects.toBeInstanceOf(ConcurrencyError);
    expect(scheduler.tasks).toEqual([]);
  });

  it('refuses for good a payload that breaks its contract, never echoing it', async () => {
    await expect(handler().handle(envelope(undefined, { ...PAYLOAD, fromTicketId: 'jane@example.com' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(commands).toEqual([]);
  });
});

describe('LinearMoveNoticeTaskHandler (ADR-0124 §8)', () => {
  let answer: Result<PostLinearMoveNoticeOutcome, PostLinearMoveNoticeError>;
  let commands: PostLinearMoveNoticeCommand[];
  let logger: FakeAppLogger;
  const handler = () =>
    new LinearMoveNoticeTaskHandler({
      notice: {
        execute: (command) => {
          commands.push(command);
          return Promise.resolve(answer);
        },
      },
      clock: new FakeClock(AT),
      logger,
    });
  const run = (over: Partial<ScheduledTaskRun> = {}): ScheduledTaskRun => ({ id: 'task-1', type: POST_LINEAR_MOVE_NOTICE_TASK, tenantId: TEST_TENANT_ID, payload: { ticketId: FROM }, attempt: 1, runAt: AT, ...over });

  beforeEach(() => {
    answer = Ok({ kind: 'POSTED' });
    commands = [];
    logger = new FakeAppLogger();
  });

  it('posts the last comment in the task\'s organization, logs it with ids, and is done', async () => {
    expect(await handler().handle(run())).toEqual({ kind: 'COMPLETED' });
    expect(commands).toEqual([{ tenantId: TEST_TENANT_ID, ticketId: FROM }]);
    expect(logger.infos).toEqual([{ event: 'linear_move_notice_posted', fields: { ticketId: FROM } }]);
  });

  it('declares a bounded retry policy', () => {
    expect(handler().type).toBe('linear.post-move-notice');
    expect(handler().retry).toBe(LINEAR_MOVE_NOTICE_RETRY);
    expect(LINEAR_MOVE_NOTICE_RETRY.maxAttempts).toBeGreaterThan(1);
  });

  it('is done when there was nothing to post, logging the closed reason', async () => {
    answer = Ok({ kind: 'SKIPPED', reason: 'WORKSPACE_MISMATCH' });

    expect(await handler().handle(run())).toEqual({ kind: 'COMPLETED' });
    expect(logger.infos).toEqual([{ event: 'linear_move_notice_skipped', fields: { ticketId: FROM, reason: 'WORKSPACE_MISMATCH' } }]);
  });

  it('retries while Linear is unavailable, and after an answer it did not mean', async () => {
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

    expect(await handler().handle(run({ deferredSince: new Date(AT.getTime() - LINEAR_RATE_LIMIT_WAIT_MAX_MS) }))).toEqual({ kind: 'RETRY', at });
    expect(logger.warnings).toEqual([{ event: 'linear_move_notice_rate_limited_too_long', fields: { ticketId: FROM, attempt: 1 } }]);
  });

  it.each([
    ['the organization disconnected', new LinearNotConnectedError()],
    ['the connection was revoked', new LinearConnectionRevokedError()],
    ['the OAuth client was refused', new LinearClientRejectedError()],
  ])('is done for good when %s: nothing to post to (logged by code)', async (_, failure) => {
    answer = Err(failure);

    expect(await handler().handle(run())).toEqual({ kind: 'COMPLETED' });
    expect(logger.infos).toEqual([{ event: 'linear_move_notice_skipped', fields: { ticketId: FROM, code: failure.code } }]);
  });

  it('retries an error it does not know, warning with its code', async () => {
    answer = Err(new SomethingNewError() as unknown as PostLinearMoveNoticeError);

    expect(await handler().handle(run())).toEqual({ kind: 'RETRY' });
    expect(logger.warnings).toEqual([{ event: 'linear_move_notice_failed', fields: { ticketId: FROM, code: 'SOMETHING_NEW', attempt: 1 } }]);
  });

  it('refuses for good a payload that is not a ticket id, never echoing it', async () => {
    await expect(handler().handle(run({ payload: { ticketId: 'jane@example.com' } }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
