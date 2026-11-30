import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeLinearAccessTokens, FakeLinearComments, InMemoryLinearTicketIssueRepository } from '../../../../test/fakes/in-memory-linear.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import { LINEAR_ISSUE_DETACHED, LinearTicketIssue } from '../../domain/linear-ticket-issue.js';
import { LinearConnectionRevokedError, LinearNotConnectedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../domain/linear.errors.js';
import { DetachLinearIssue, PostLinearMoveNotice } from '../end-linear-issue-sync.js';
import { LINEAR_COPY } from '../linear-copy.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const OTHER_WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e60';
const ISSUE = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const created = { id: ISSUE, identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' };

/** ADR-0124 §8: a ticket moved to another product ends the sync with its issue, which gets one last comment and keeps its state. */
describe('ending the sync of a moved ticket with its Linear issue', () => {
  const clock = new FakeClock(new Date('2026-11-29T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const system = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-ticket-moved' } as const;
  let ticketIssues: InMemoryLinearTicketIssueRepository;

  const issue = async (state: 'PENDING' | 'CREATED' = 'CREATED', workspaceId = WORKSPACE): Promise<LinearTicketIssue> => {
    const reserved = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE, target: { workspaceId, teamId: 'team-1', projectId: null } }, contexts.create({ actor: system })));
    if (state === 'CREATED') expectOk(reserved.markCreated(created, contexts.create({ actor: system })));
    expectOk(await ticketIssues.save(reserved));
    ticketIssues.outbox.length = 0;
    return reserved;
  };

  beforeEach(() => {
    ticketIssues = new InMemoryLinearTicketIssueRepository();
  });

  describe('DetachLinearIssue', () => {
    const detach = () => new DetachLinearIssue({ ticketIssues, contexts, unitOfWork: new InMemoryUnitOfWork() }).execute({ actor: system, ticketId: TICKET, correlationId: 'move-1' });

    it('detaches the created issue of the moved ticket, once, and says it has an issue to say goodbye on', async () => {
      await issue();

      expect(expectOk(await detach())).toEqual({ kind: 'DETACHED', farewell: true });
      expect(expectOk(await detach())).toEqual({ kind: 'ALREADY_DETACHED' });

      expect(ticketIssues.stored()).toEqual([expect.objectContaining({ status: 'DETACHED', detachedAt: clock.now(), identifier: 'ENG-1' })]);
      expect(ticketIssues.outbox.map((event) => [event.type, event.correlationId, event.actor])).toEqual([[LINEAR_ISSUE_DETACHED, 'move-1', { type: 'SYSTEM', id: 'linear-ticket-moved' }]]);
    });

    it('detaches a pending reservation too, with nothing to say goodbye on: the creation task then finds it ended', async () => {
      await issue('PENDING');

      expect(expectOk(await detach())).toEqual({ kind: 'DETACHED', farewell: false });
      expect(ticketIssues.stored()).toEqual([expect.objectContaining({ status: 'DETACHED' })]);
    });

    it('does nothing for a moved ticket that had no issue (its product was not linked)', async () => {
      expect(expectOk(await detach())).toEqual({ kind: 'NO_ISSUE' });
      expect(ticketIssues.outbox).toEqual([]);
    });

    it('answers a conflict when the link changed meanwhile, for the handler to try again', async () => {
      const stored = await issue('PENDING');
      ticketIssues.beforeNextWrite = () => {
        // the creation task marks it created first
        const theirs = LinearTicketIssue.fromSnapshot({ ...stored.toSnapshot(), version: 1 });
        expectOk(theirs.markCreated(created, contexts.create({ actor: system })));
        void ticketIssues.save(theirs);
      };

      expectErr(await detach(), ConcurrencyError);
      expect(ticketIssues.stored()).toEqual([expect.objectContaining({ status: 'CREATED' })]);
    });
  });

  describe('PostLinearMoveNotice', () => {
    let tokens: FakeLinearAccessTokens;
    let comments: FakeLinearComments;
    const notice = () =>
      new PostLinearMoveNotice({ accessTokens: tokens, ticketIssues, comments, clock, derivedId: (purpose, key) => `${purpose}:${key}` }).execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET });
    const detached = async (state: 'PENDING' | 'CREATED' = 'CREATED', workspaceId = WORKSPACE): Promise<string> => {
      const stored = await issue(state, workspaceId);
      const reloaded = (await ticketIssues.findByTicket(TICKET)).unwrap();
      expectOk(reloaded.detach(contexts.create({ actor: system })));
      expectOk(await ticketIssues.save(reloaded));
      return stored.id;
    };

    beforeEach(() => {
      tokens = new FakeLinearAccessTokens();
      comments = new FakeLinearComments();
    });

    it('leaves one comment by the app on the old issue, never naming the product the ticket went to, and never touches its state', async () => {
      const id = await detached();

      expect(expectOk(await notice())).toEqual({ kind: 'POSTED' });
      expect(expectOk(await notice())).toEqual({ kind: 'POSTED' }); // a retry finds it by its derived id

      expect(comments.comments).toEqual([{ id: `MOVE_NOTICE:${id}`, issueId: ISSUE, body: LINEAR_COPY.ticketMovedAway }]);
      expect(comments.calls).toEqual(['find', 'create', 'find']);
      expect(LINEAR_COPY.ticketMovedAway).not.toMatch(/\{|\}/); // fixed words: no placeholder for a product's name
    });

    it('reads the comment back when Linear answers its create unexpectedly, and posts no second', async () => {
      await detached();
      comments.forced.create.push({ kind: 'UNEXPECTED' });

      expectErr(await notice(), LinearUnexpectedResponseError);
      expect(comments.calls).toEqual(['find', 'create', 'find']);
    });

    it.each([
      ['the link goes on (the ticket did not move)', async (): Promise<void> => void (await issue())],
      ['the ticket had no issue', (): Promise<void> => Promise.resolve()],
      ['the link was detached still pending: no issue is known to say goodbye on', async (): Promise<void> => void (await detached('PENDING'))],
    ])('posts nothing when %s', async (_, arrange) => {
      await arrange();

      expect(expectOk(await notice())).toEqual({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
      expect(comments.calls).toEqual([]);
    });

    it('posts nothing when the organization is connected to another workspace now: the old issue is out of its reach', async () => {
      await detached('CREATED', OTHER_WORKSPACE);

      expect(expectOk(await notice())).toEqual({ kind: 'SKIPPED', reason: 'WORKSPACE_MISMATCH' });
      expect(comments.calls).toEqual([]);
    });

    it.each([
      ['no connection', Err(new LinearNotConnectedError()), LinearNotConnectedError],
      ['a revoked connection', Err(new LinearConnectionRevokedError()), LinearConnectionRevokedError],
    ] as const)('answers %s as the access error, posting nothing', async (_, answer, expected) => {
      await detached();
      tokens.answer = answer;

      const answered = await notice();
      expect(answered.isErr() && answered.unwrapErr()).toBeInstanceOf(expected);
      expect(comments.calls).toEqual([]);
    });

    it('answers Linear unavailable for the task to try again', async () => {
      await detached();
      comments.forced.find.push({ kind: 'UNAVAILABLE' });

      expectErr(await notice(), LinearUnavailableError);
      tokens.answer = Ok({ accessToken: 'access-1', appActorId: 'app-user-1', workspaceId: WORKSPACE });
      expect(expectOk(await notice())).toEqual({ kind: 'POSTED' });
    });
  });
});
