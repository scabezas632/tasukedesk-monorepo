import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import {
  FakeLinearAccessTokens,
  FakeLinearAgentDirectory,
  FakeLinearComments,
  FakeLinearTicketWriter,
  FakeLinearUsers,
  InMemoryLinearCommentLinkRepository,
  InMemoryLinearCommentRefusalRepository,
  InMemoryLinearProductLinkRepository,
  InMemoryLinearTicketIssueRepository,
} from '../../../../test/fakes/in-memory-linear.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import { LINEAR_COMMENT_IMPORTED, LinearCommentLink } from '../../domain/linear-comment-link.js';
import { LINEAR_COMMENT_REFUSED } from '../../domain/linear-comment-refusal.js';
import { LinearProductLink } from '../../domain/linear-product-link.js';
import type { LinearCommentMode } from '../../domain/linear-product-link.js';
import { LinearTicketIssue } from '../../domain/linear-ticket-issue.js';
import { LinearNotConnectedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../domain/linear.errors.js';
import { ImportLinearComment } from '../import-linear-comment.js';
import { LINEAR_COPY } from '../linear-copy.js';
import type { LinearCommentChange } from '../linear-webhook-events.js';
import type { LinearAgentActor } from '../ports/linear-ticket-writer.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const OTHER_WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e60';
const ISSUE = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
/** The comment, by the id Linear gave it: a UUID, not of version 4. */
const COMMENT = '018f3a2b-7c4d-7e5f-8a6b-1c2d3e4f5a6b';
const NOTICE = '6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d';
const GRACE = '5c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const GRACE_EMAIL = 'grace@acme.example.com';
const BODY = 'Fixed in **v2.3**, see [the runbook](https://wiki.example.com/vpn)';
const ada: LinearAgentActor = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [HELP_DESK] };

const comment = (override: Partial<LinearCommentChange> = {}): LinearCommentChange => ({ kind: 'COMMENT', action: 'create', commentId: COMMENT, issueId: ISSUE, body: BODY, userId: GRACE, userEmail: GRACE_EMAIL, ...override });

/** ADR-0124 §3, §5: a comment written in Linear on a ticket's issue enters the ticket once, as its author's (an agent of Tasuke), or is refused once. */
describe('ImportLinearComment', () => {
  const clock = new FakeClock(new Date('2026-11-29T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  let links: InMemoryLinearProductLinkRepository;
  let ticketIssues: InMemoryLinearTicketIssueRepository;
  let commentLinks: InMemoryLinearCommentLinkRepository;
  let refusals: InMemoryLinearCommentRefusalRepository;
  let tokens: FakeLinearAccessTokens;
  let users: FakeLinearUsers;
  let agents: FakeLinearAgentDirectory;
  let writer: FakeLinearTicketWriter;
  let comments: FakeLinearComments;
  let logger: FakeAppLogger;
  let noticeIds: string[];

  const useCase = () =>
    new ImportLinearComment({
      accessTokens: tokens,
      links,
      ticketIssues,
      commentLinks,
      refusals,
      users,
      agents,
      tickets: writer,
      comments,
      unitOfWork: new InMemoryUnitOfWork(),
      clock,
      contexts,
      newCommentId: () => noticeIds.shift() ?? 'no-more-ids',
      logger,
    });
  const receive = (change: LinearCommentChange = comment(), workspaceId = WORKSPACE) => useCase().execute({ tenantId: TEST_TENANT_ID, workspaceId, deliveryId: 'd-1', comment: change });
  const link = async (commentMode: LinearCommentMode = 'INTERNAL_NOTE', workspaceId = WORKSPACE): Promise<void> => {
    const settings = { workspaceId, team: { id: 'team-1', name: 'Engineering', key: 'ENG' }, project: null, commentMode, content: { publicMessages: true, internalNotes: true }, statusesFromLinear: [], statusesToLinear: [] };
    expectOk(await links.save(expectOk(LinearProductLink.link(PRODUCT, settings, system()))));
  };
  const issue = async (state: 'PENDING' | 'CREATED' | 'DETACHED' = 'CREATED', workspaceId = WORKSPACE): Promise<void> => {
    const reserved = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE, target: { workspaceId, teamId: 'team-1', projectId: null } }, system()));
    if (state !== 'PENDING') expectOk(reserved.markCreated({ id: ISSUE, identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }, system()));
    if (state === 'DETACHED') expectOk(reserved.detach(system()));
    expectOk(await ticketIssues.save(reserved));
  };

  beforeEach(async () => {
    links = new InMemoryLinearProductLinkRepository();
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    commentLinks = new InMemoryLinearCommentLinkRepository();
    refusals = new InMemoryLinearCommentRefusalRepository();
    tokens = new FakeLinearAccessTokens();
    users = new FakeLinearUsers();
    users.users.set(GRACE, { id: GRACE, email: GRACE_EMAIL, app: false });
    agents = new FakeLinearAgentDirectory().with(GRACE_EMAIL, ada);
    writer = new FakeLinearTicketWriter();
    comments = new FakeLinearComments();
    logger = new FakeAppLogger();
    noticeIds = [NOTICE];
    await link();
    await issue();
  });

  describe('an internal note (the default)', () => {
    it('adds the comment as an internal note of its author\'s agent, in the panel\'s format, and pairs it with the comment as imported', async () => {
      const outcome = expectOk(await receive());

      expect(outcome).toEqual({ kind: 'IMPORTED', messageId: expect.any(String), reason: 'NOTE' });
      expect(writer.notes).toEqual([{ actor: ada, ticketId: TICKET, body: expect.stringContaining('\\*\\*v2.3\\*\\*'), correlationId: 'd-1' }]);
      expect(writer.notes[0]?.body).toContain('[the runbook](https://wiki.example.com/vpn)');
      expect(writer.replies).toEqual([]);
      expect(commentLinks.stored()).toEqual([expect.objectContaining({ ticketId: TICKET, messageId: outcome.kind === 'IMPORTED' ? outcome.messageId : '', visibility: 'INTERNAL', origin: 'LINEAR', linearIssueId: ISSUE, linearCommentId: COMMENT, status: 'POSTED' })]);
      expect(commentLinks.outbox.map((event) => [event.type, event.payload['reason'], event.actor])).toEqual([[LINEAR_COMMENT_IMPORTED, 'NOTE', expect.objectContaining({ type: 'AGENT', id: ada.agentId })]]);
      expect(comments.calls).toEqual([]);
    });

    it('never imports a comment twice, whatever delivery brings it again', async () => {
      expectOk(await receive());

      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'ALREADY_IMPORTED' });
      expect(writer.notes).toHaveLength(1);
    });

    it('never imports a comment Tasuke posted itself (a message of the ticket, paired already)', async () => {
      const posted = expectOk(LinearCommentLink.reserve({ ticketId: TICKET, productId: PRODUCT, messageId: '00000000-0000-7000-8000-0000000000f1', visibility: 'INTERNAL', linearIssueId: ISSUE, linearCommentId: NOTICE }, system()));
      expectOk(await commentLinks.save(posted));

      expect(expectOk(await receive(comment({ commentId: NOTICE })))).toEqual({ kind: 'SKIPPED', reason: 'OWN_COMMENT' });
      expect(expectOk(await receive(comment({ userId: 'app-user-1' })))).toEqual({ kind: 'SKIPPED', reason: 'OWN_COMMENT' });
      expect(writer.notes).toEqual([]);
    });

    it('answers a conflict when the ticket changed meanwhile, for the task to try again, and pairs nothing', async () => {
      writer.refuse.note.push('CONFLICT');

      expectErr(await receive(), ConcurrencyError);
      expect(commentLinks.stored()).toEqual([]);
    });

    it('answers a conflict when another delivery imported the same comment first (the pair is unique per comment)', async () => {
      commentLinks.beforeNextWrite = async () => {
        const theirs = expectOk(LinearCommentLink.imported({ ticketId: TICKET, productId: PRODUCT, messageId: '00000000-0000-7000-8000-0000000000f2', visibility: 'INTERNAL', linearIssueId: ISSUE, linearCommentId: COMMENT, reason: 'NOTE' }, system()));
        expectOk(await commentLinks.save(theirs));
      };

      expectErr(await receive(), ConcurrencyError);
      expect(commentLinks.stored()).toHaveLength(1);
    });
  });

  describe('a public reply (the product\'s choice)', () => {
    beforeEach(async () => {
      links = new InMemoryLinearProductLinkRepository();
      await link('PUBLIC_REPLY');
    });

    it('answers the customer through ReplyToCustomer as the author\'s agent, and pairs the reply with the comment', async () => {
      const outcome = expectOk(await receive());

      expect(outcome).toEqual({ kind: 'IMPORTED', messageId: expect.any(String), reason: 'REPLY' });
      expect(writer.replies).toEqual([{ actor: ada, ticketId: TICKET, body: expect.any(String), correlationId: 'd-1' }]);
      expect(writer.notes).toEqual([]);
      expect(commentLinks.stored()).toEqual([expect.objectContaining({ visibility: 'PUBLIC', origin: 'LINEAR', linearCommentId: COMMENT })]);
    });

    it('enters as an internal note when ReplyToCustomer refuses the agent (not of the owning help desk): the comment is not lost, nor forced to the customer', async () => {
      writer.refuse.reply.push('NOT_ALLOWED');

      expect(expectOk(await receive())).toEqual({ kind: 'IMPORTED', messageId: expect.any(String), reason: 'NOTE_REPLY_REFUSED' });
      expect(writer.replies).toEqual([]);
      expect(writer.notes).toHaveLength(1);
      expect(commentLinks.stored()).toEqual([expect.objectContaining({ visibility: 'INTERNAL' })]);
      expect(commentLinks.outbox.map((event) => event.payload['reason'])).toEqual(['NOTE_REPLY_REFUSED']);
    });

    it('answers a conflict of the reply for the task to try again, never falling back to a note for it', async () => {
      writer.refuse.reply.push('CONFLICT');

      expectErr(await receive(), ConcurrencyError);
      expect(writer.notes).toEqual([]);
    });
  });

  describe('the author (golden rules 3 and 9)', () => {
    it('reads the author\'s e-mail from Linear when the webhook carried none, and maps it', async () => {
      users.users.set(GRACE, { id: GRACE, email: 'Grace@Acme.example.com', app: false });

      expect(expectOk(await receive(comment({ userEmail: null })))).toMatchObject({ kind: 'IMPORTED' });
      expect(users.calls).toBe(1);
      expect(agents.asked).toEqual(['Grace@Acme.example.com']);
    });

    it('asks Linear who the author is even when the webhook carried an e-mail, and maps the address Linear has now', async () => {
      users.users.set(GRACE, { id: GRACE, email: 'grace@acme.example.com', app: false });

      expect(expectOk(await receive(comment({ userEmail: 'old-grace@acme.example.com' })))).toMatchObject({ kind: 'IMPORTED' });
      expect(users.calls).toBe(1);
      expect(agents.asked).toEqual(['grace@acme.example.com']);
    });

    it('takes nothing in and answers nothing from an app of the workspace whose webhook carried an e-mail: a notice to another app could loop', async () => {
      users.users.set('bot-1', { id: 'bot-1', email: 'bot@apps.linear.app', app: true });

      expect(expectOk(await receive(comment({ userId: 'bot-1', userEmail: 'bot@apps.linear.app' })))).toEqual({ kind: 'SKIPPED', reason: 'NO_AUTHOR' });
      expect(agents.asked).toEqual([]);
      expect(comments.calls).toEqual([]);
      expect(refusals.stored()).toEqual([]);
    });

    it('answers Linear being unavailable while it reads the author, for the task to try again', async () => {
      users.forced = { kind: 'UNAVAILABLE' };

      expectErr(await receive(comment({ userEmail: null })), LinearUnavailableError);
      expect(writer.notes).toEqual([]);
    });

    it.each([
      ['no user (an integration or an external user)', comment({ userId: null, userEmail: null })],
      ['an app of the workspace', comment({ userId: 'bot-1', userEmail: null })],
    ])('takes nothing in and answers nothing from %s: a notice to another app could loop', async (_, change) => {
      users.users.set('bot-1', { id: 'bot-1', email: 'bot@apps.linear.app', app: true });

      expect(expectOk(await receive(change))).toEqual({ kind: 'SKIPPED', reason: 'NO_AUTHOR' });
      expect(writer.notes).toEqual([]);
      expect(comments.calls).toEqual([]);
      expect(refusals.stored()).toEqual([]);
    });

    it('refuses an author who is no active agent of the organization: nothing enters, one notice by the app, kept so it never loops', async () => {
      agents = new FakeLinearAgentDirectory();

      expect(expectOk(await receive())).toEqual({ kind: 'REFUSED', reason: 'AUTHOR_UNMAPPED' });

      expect(writer.notes).toEqual([]);
      expect(commentLinks.stored()).toEqual([]);
      expect(comments.comments).toEqual([{ id: NOTICE, issueId: ISSUE, body: LINEAR_COPY.refusedUnmapped }]);
      expect(refusals.stored()).toEqual([expect.objectContaining({ linearCommentId: COMMENT, noticeCommentId: NOTICE, reason: 'AUTHOR_UNMAPPED', status: 'POSTED' })]);
      expect(refusals.outbox.map((event) => event.type)).toEqual([LINEAR_COMMENT_REFUSED]);
    });

    it('refuses an unknown author once: a delivery of the same comment again posts no second notice, and the notice coming back is Tasuke\'s', async () => {
      agents = new FakeLinearAgentDirectory();
      expectOk(await receive());

      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'ALREADY_REFUSED' });
      expect(expectOk(await receive(comment({ commentId: NOTICE, userId: 'someone-else' })))).toEqual({ kind: 'SKIPPED', reason: 'OWN_NOTICE' });
      expect(comments.comments).toHaveLength(1);
    });

    it('keeps a refusal whose notice Linear did not take, and the next delivery posts that notice once, with the same id', async () => {
      agents = new FakeLinearAgentDirectory();
      comments.forced.create.push({ kind: 'UNAVAILABLE' });

      expectErr(await receive(), LinearUnavailableError);
      expect(refusals.stored()).toEqual([expect.objectContaining({ status: 'PENDING', noticeCommentId: NOTICE })]);

      expect(expectOk(await receive())).toEqual({ kind: 'REFUSED', reason: 'AUTHOR_UNMAPPED' });
      expect(comments.comments.map((posted) => posted.id)).toEqual([NOTICE]);
      expect(refusals.outbox).toHaveLength(1);
    });

    it('refuses, with its own notice, a mapped agent the ticketing context does not let write on the ticket', async () => {
      writer.refuse.note.push('NOT_ALLOWED');

      expect(expectOk(await receive())).toEqual({ kind: 'REFUSED', reason: 'NOT_ALLOWED' });
      expect(comments.comments).toEqual([{ id: NOTICE, issueId: ISSUE, body: LINEAR_COPY.refusedNotAllowed }]);
      expect(commentLinks.stored()).toEqual([]);
    });
  });

  describe('what it acts on (ADR-0124 §3, §5)', () => {
    it.each(['update', 'remove'] as const)('ignores a comment\'s %s: only its creation syncs', async (action) => {
      expect(expectOk(await receive(comment({ action })))).toEqual({ kind: 'SKIPPED', reason: 'NOT_CREATED' });
      expect(tokens.asked).toEqual([]);
    });

    // ADR-0124 §8: the issue of a ticket moved to another product is no longer synced, whoever writes on it.
    it('takes nothing in and answers nothing for a comment on the issue of a ticket moved to another product', async () => {
      ticketIssues = new InMemoryLinearTicketIssueRepository();
      await issue('DETACHED');

      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
      expect(writer.notes).toEqual([]);
      expect(comments.comments).toEqual([]);
    });

    it('does nothing for a comment of no issue, of an issue no ticket has, or of an issue still pending', async () => {
      expect(expectOk(await receive(comment({ issueId: null })))).toEqual({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
      expect(expectOk(await receive(comment({ issueId: '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b' })))).toEqual({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
      ticketIssues = new InMemoryLinearTicketIssueRepository();
      await issue('PENDING');
      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
      expect(writer.notes).toEqual([]);
    });

    it('does nothing when the issue, the link or the connection is of another workspace than the delivery\'s', async () => {
      expect(expectOk(await receive(comment(), OTHER_WORKSPACE))).toEqual({ kind: 'SKIPPED', reason: 'WORKSPACE_MISMATCH' });
      links = new InMemoryLinearProductLinkRepository();
      await link('INTERNAL_NOTE', OTHER_WORKSPACE);
      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'WORKSPACE_MISMATCH' });
      links = new InMemoryLinearProductLinkRepository();
      await link();
      tokens.answer = Ok({ accessToken: 'access-1', appActorId: 'app-user-1', workspaceId: OTHER_WORKSPACE });
      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'WORKSPACE_MISMATCH' });
      expect(writer.notes).toEqual([]);
    });

    it('does nothing for a product no longer linked', async () => {
      links = new InMemoryLinearProductLinkRepository();

      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'NOT_LINKED' });
      expect(writer.notes).toEqual([]);
    });

    it('answers the access error when the organization is no longer connected, taking nothing in', async () => {
      tokens.answer = Err(new LinearNotConnectedError());

      expectErr(await receive(), LinearNotConnectedError);
      expect(writer.notes).toEqual([]);
    });

    it('answers an answer of Linear it does not read while it posts a notice, after reading the notice back', async () => {
      agents = new FakeLinearAgentDirectory();
      comments.forced.create.push({ kind: 'UNEXPECTED' });

      expectErr(await receive(), LinearUnexpectedResponseError);
      expect(comments.calls).toEqual(['find', 'create', 'find']);
    });
  });

  it('logs ids and closed sets only: never the comment\'s text nor its author\'s address', async () => {
    expectOk(await receive());
    agents = new FakeLinearAgentDirectory();
    expectOk(await receive(comment({ commentId: '018f3a2b-7c4d-7e5f-8a6b-1c2d3e4f5a6c' })));

    const lines = JSON.stringify(logger.lines());
    expect(lines).not.toContain('runbook');
    expect(lines).not.toContain(GRACE_EMAIL);
    expect(logger.infos.map((line) => line.event)).toEqual(['linear_comment_imported', 'linear_comment_refused']);
  });
});
