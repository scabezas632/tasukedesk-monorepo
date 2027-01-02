import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import {
  FakeLinearAccessTokens,
  FakeLinearComments,
  FakeLinearMessageSource,
  FakeLinearPanelLinks,
  InMemoryLinearCommentLinkRepository,
  InMemoryLinearProductLinkRepository,
  InMemoryLinearTicketIssueRepository,
} from '../../../../test/fakes/in-memory-linear.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None } from '../../../shared/kernel/result.js';
import { LINEAR_COMMENT_POSTED, LinearCommentLink } from '../../domain/linear-comment-link.js';
import { LinearProductLink } from '../../domain/linear-product-link.js';
import type { LinearContentSwitches } from '../../domain/linear-product-link.js';
import { LinearTicketIssue } from '../../domain/linear-ticket-issue.js';
import { LinearCommentLinkInvalidError, LinearNotConnectedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../domain/linear.errors.js';
import type { LinearTicketMessage } from '../ports/linear-ticket-source.js';
import { PostLinearComment } from '../post-linear-comment.js';
import type { PostLinearCommentCommand } from '../post-linear-comment.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const MESSAGE = '00000000-0000-7000-8000-0000000000f1';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const OTHER_WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e60';
const ISSUE = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const OLD_ISSUE = '4a3c2d1e-6f70-4b8c-9d0e-1f2a3b4c5d6e';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const STALE_COMMENT = '8c9d0e1f-2a3b-4c4d-8e5f-6a7b8c9d0e1f';
const COMMENT_IDS = ['6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d', '7b8c9d0e-1f2a-4b3c-9d4e-5f6a7b8c9d0e'];
const EMAIL = 'ana.perez@cliente.example';
const TEXT = 'The VPN still drops every hour';
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-comment' };
const PANEL_URL = `https://desk.example.com/inbox/${TICKET}?product=${PRODUCT}`;
const ON: LinearContentSwitches = { publicMessages: true, internalNotes: true };
/** When the ticket opened: after its product was linked (the clock of the test, at which the link is made), unless a test says otherwise. */
const OPENED_AT = new Date('2026-11-27T12:00:00.000Z');

const customerMessage = (override: Partial<LinearTicketMessage> = {}): Omit<LinearTicketMessage, 'redact'> & { readonly redacted: readonly string[] } => ({
  ticketId: TICKET,
  messageId: MESSAGE,
  productId: PRODUCT,
  visibility: 'PUBLIC',
  author: 'CUSTOMER',
  authorName: 'Ana Pérez',
  delivered: true,
  openedTicket: false,
  copied: false,
  text: `${TEXT}, write to ${EMAIL}`,
  truncated: false,
  attachmentNames: ['log.txt'],
  ticketOpenedAt: OPENED_AT,
  redacted: [EMAIL],
  ...override,
});

/** ADR-0124 §4, §5: a message of a ticket with an issue becomes one comment of it, posted once, only of the kinds its product sends. */
describe('PostLinearComment', () => {
  const clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  let links: InMemoryLinearProductLinkRepository;
  let ticketIssues: InMemoryLinearTicketIssueRepository;
  let commentLinks: InMemoryLinearCommentLinkRepository;
  let messages: FakeLinearMessageSource;
  let tokens: FakeLinearAccessTokens;
  let comments: FakeLinearComments;
  let ids: string[];
  let issueInProgress: boolean;
  let logger: FakeAppLogger;

  const useCase = () =>
    new PostLinearComment({
      accessTokens: tokens,
      links,
      ticketIssues,
      commentLinks,
      messages,
      panel: new FakeLinearPanelLinks(),
      comments,
      issueInProgress: () => Promise.resolve(issueInProgress),
      clock,
      contexts,
      newCommentId: () => ids.shift() ?? 'no-more-ids',
      logger,
    });
  const post = (override: Partial<PostLinearCommentCommand> = {}) => useCase().execute({ actor: system, ticketId: TICKET, messageId: MESSAGE, visibility: 'PUBLIC', ...override });
  const link = async (content: LinearContentSwitches = ON, workspaceId = WORKSPACE): Promise<void> => {
    const settings = { workspaceId, team: { id: 'team-1', name: 'Engineering', key: 'ENG' }, project: null, commentMode: 'INTERNAL_NOTE' as const, content, statusesFromLinear: [], statusesToLinear: [] };
    expectOk(await links.save(expectOk(LinearProductLink.link(PRODUCT, settings, contexts.create({ actor: system })))));
  };
  const issue = async (state: 'PENDING' | 'CREATED' | 'DETACHED' = 'CREATED', workspaceId = WORKSPACE): Promise<void> => {
    const reserved = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE, target: { workspaceId, teamId: 'team-1', projectId: null } }, contexts.create({ actor: system })));
    if (state !== 'PENDING') expectOk(reserved.markCreated({ id: ISSUE, identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }, contexts.create({ actor: system })));
    if (state === 'DETACHED') expectOk(reserved.detach(contexts.create({ actor: system })));
    expectOk(await ticketIssues.save(reserved));
  };

  beforeEach(async () => {
    links = new InMemoryLinearProductLinkRepository();
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    commentLinks = new InMemoryLinearCommentLinkRepository();
    messages = new FakeLinearMessageSource().with(customerMessage());
    tokens = new FakeLinearAccessTokens();
    comments = new FakeLinearComments();
    ids = [...COMMENT_IDS];
    issueInProgress = false;
    logger = new FakeAppLogger();
    await link();
    await issue();
  });

  it('posts a customer message on the issue in the name of its author, redacted, and keeps the pair with `linear.comment-posted`', async () => {
    expect(expectOk(await post())).toEqual({ kind: 'POSTED', linearCommentId: COMMENT_IDS[0] });

    expect(comments.comments).toEqual([{ id: COMMENT_IDS[0], issueId: ISSUE, createAsUser: 'Ana Pérez', body: expect.stringContaining('**Mensaje del cliente**') as unknown }]);
    const body = comments.comments[0]?.body ?? '';
    expect(body).toContain(TEXT);
    expect(body).toContain(`[log.txt](${PANEL_URL})`);
    expect(body).not.toContain(EMAIL);
    expect(commentLinks.stored()).toEqual([expect.objectContaining({ messageId: MESSAGE, linearCommentId: COMMENT_IDS[0], linearIssueId: ISSUE, visibility: 'PUBLIC', status: 'POSTED' })]);
    expect(commentLinks.outbox.map((event) => event.type)).toEqual([LINEAR_COMMENT_POSTED]);
    expect(logger.infos).toEqual([{ event: 'linear_comment_posted', fields: { ticketId: TICKET, messageId: MESSAGE, linearCommentId: COMMENT_IDS[0] } }]);
  });

  it('posts an internal note of an agent marked as internal', async () => {
    messages.with(customerMessage({ visibility: 'INTERNAL', author: 'AGENT', authorName: 'Ada Lovelace', text: 'Check the billing log' }));

    expectOk(await post({ visibility: 'INTERNAL' }));

    expect(comments.comments[0]).toMatchObject({ createAsUser: 'Ada Lovelace', body: expect.stringMatching(/^\*\*Nota interna\*\*/) as unknown });
  });

  it.each([
    ['a public message while the product sends no public messages', {}, { publicMessages: false, internalNotes: true }, 'PUBLIC', 'SWITCHED_OFF'],
    ['an internal note while the product sends no internal notes', { visibility: 'INTERNAL', author: 'AGENT' }, { publicMessages: true, internalNotes: false }, 'INTERNAL', 'SWITCHED_OFF'],
    ['a reply still in its undo window, or never delivered (golden rule 4)', { author: 'AGENT', delivered: false }, ON, 'PUBLIC', 'NOT_SYNCED'],
    ['a note of an automation rule', { visibility: 'INTERNAL', author: 'OTHER' }, ON, 'INTERNAL', 'NOT_SYNCED'],
    ['a public message of anybody else (an automation rule, an imported author)', { author: 'OTHER', authorName: '' }, ON, 'PUBLIC', 'NOT_SYNCED'],
    ['a message copied from another ticket or imported', { copied: true }, ON, 'PUBLIC', 'NOT_SYNCED'],
    ['the message that opened the ticket (the issue description carries it)', { openedTicket: true }, ON, 'PUBLIC', 'NOT_SYNCED'],
    ['a message whose visibility is not the event\'s', { visibility: 'INTERNAL', author: 'AGENT' }, ON, 'PUBLIC', 'NOT_SYNCED'],
    ['a message of a ticket in triage', { productId: null }, ON, 'PUBLIC', 'NOT_LINKED'],
  ] as const)('posts nothing for %s', async (_, override, content, visibility, reason) => {
    links = new InMemoryLinearProductLinkRepository();
    await link(content);
    messages.with(customerMessage(override));

    expect(expectOk(await post({ visibility }))).toEqual({ kind: 'SKIPPED', reason });
    expect(comments.calls).toEqual([]);
    expect(commentLinks.stored()).toEqual([]);
  });

  it('posts nothing for a message it cannot find or a product without a link', async () => {
    expect(expectOk(await post({ messageId: '00000000-0000-7000-8000-0000000000f9' }))).toEqual({ kind: 'SKIPPED', reason: 'NO_MESSAGE' });
    expect(expectOk(await post({ messageId: 'not-an-id' }))).toEqual({ kind: 'SKIPPED', reason: 'NO_MESSAGE' });
    links = new InMemoryLinearProductLinkRepository();
    expect(expectOk(await post())).toEqual({ kind: 'SKIPPED', reason: 'NOT_LINKED' });
    expect(comments.calls).toEqual([]);
  });

  it('waits for the issue while it is pending (from when it was asked for), or while the task that creates it is still to run (from the opening)', async () => {
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    issueInProgress = true;
    expect(expectOk(await post())).toEqual({ kind: 'WAITING_FOR_ISSUE', issue: 'ON_ITS_WAY', since: OPENED_AT });
    const askedAt = new Date(OPENED_AT.getTime() + 5 * 60_000);
    const asked = new DefaultDomainContextFactory(new FakeClock(askedAt), new FakeIdGenerator()).create({ actor: system });
    expectOk(await ticketIssues.save(expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE, target: { workspaceId: WORKSPACE, teamId: 'team-1', projectId: null } }, asked))));
    expect(expectOk(await post())).toEqual({ kind: 'WAITING_FOR_ISSUE', issue: 'ON_ITS_WAY', since: askedAt });

    expect(comments.calls).toEqual([]);
    expect(commentLinks.stored()).toEqual([]);
  });

  it('waits too for an issue nothing has asked for yet (the ticket-opened consumer may lag behind this one), from the opening, for the task to bound the wait', async () => {
    ticketIssues = new InMemoryLinearTicketIssueRepository();

    expect(expectOk(await post())).toEqual({ kind: 'WAITING_FOR_ISSUE', issue: 'NOT_SEEN', since: OPENED_AT });
    expect(comments.calls).toEqual([]);
    expect(commentLinks.stored()).toEqual([]);
  });

  it('skips at once a message of a ticket opened before its product was linked that nobody asked an issue for: it will never get one', async () => {
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    messages = new FakeLinearMessageSource().with(customerMessage({ ticketOpenedAt: new Date(OPENED_AT.getTime() - 1) }));

    expect(expectOk(await post())).toEqual({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
    issueInProgress = true; // somebody asked for it after all: its task is on its way
    expect(expectOk(await post())).toMatchObject({ kind: 'WAITING_FOR_ISSUE', issue: 'ON_ITS_WAY' });
    expect(comments.calls).toEqual([]);
  });

  it('counts the wait for an issue asked for a ticket older than its link from the link, never from the opening: its task was asked no sooner', async () => {
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    const openedLongAgo = new Date(OPENED_AT.getTime() - 30 * 24 * 60 * 60_000);
    messages = new FakeLinearMessageSource().with(customerMessage({ ticketOpenedAt: openedLongAgo }));
    issueInProgress = true;
    const { linkedAt } = (await links.findByProduct(PRODUCT)).unwrap();

    expect(linkedAt.getTime()).toBeGreaterThan(openedLongAgo.getTime());
    expect(expectOk(await post())).toEqual({ kind: 'WAITING_FOR_ISSUE', issue: 'ON_ITS_WAY', since: linkedAt });
  });

  it.each(['CREATED', 'PENDING'] as const)('posts nothing, and waits for nothing, on the issue of a ticket moved to another product (detached while %s, ADR-0124 §8)', async (state) => {
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    await issue(state);
    const stored = (await ticketIssues.findByTicket(TICKET)).unwrap();
    expectOk(stored.detach(contexts.create({ actor: system })));
    expectOk(await ticketIssues.save(stored));
    issueInProgress = true; // a creation task still scheduled for it changes nothing

    expect(expectOk(await post())).toEqual({ kind: 'SKIPPED', reason: 'ISSUE_DETACHED' });
    expect(comments.calls).toEqual([]);
    expect(commentLinks.stored()).toEqual([]);
  });

  it('posts nothing, and waits for nothing, on an issue that was removed (ADR-0191 §7)', async () => {
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    await issue('CREATED');
    const stored = (await ticketIssues.findByTicket(TICKET)).unwrap();
    stored.markRemoved();
    expectOk(await ticketIssues.save(stored));
    issueInProgress = true;

    expect(expectOk(await post())).toEqual({ kind: 'SKIPPED', reason: 'ISSUE_REMOVED' });
    expect(comments.calls).toEqual([]);
    expect(commentLinks.stored()).toEqual([]);
  });

  it('posts nothing on an issue of another product than the message\'s: it is in that product\'s team (ADR-0124 §8)', async () => {
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    const reserved = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: OTHER_PRODUCT, linearIssueId: ISSUE, target: { workspaceId: WORKSPACE, teamId: 'team-2', projectId: null } }, contexts.create({ actor: system })));
    expectOk(reserved.markCreated({ id: ISSUE, identifier: 'OPS-1', url: 'https://linear.app/acme/issue/OPS-1' }, contexts.create({ actor: system })));
    expectOk(await ticketIssues.save(reserved));

    expect(expectOk(await post())).toEqual({ kind: 'SKIPPED', reason: 'NOT_LINKED' });
    expect(comments.calls).toEqual([]);
    expect(commentLinks.stored()).toEqual([]);
  });

  it.each([
    ['another issue than the ticket\'s of now', { linearIssueId: OLD_ISSUE }],
    ['another visibility than the event\'s', { visibility: 'INTERNAL' as const }],
  ])('reserves again a pending pair kept for %s, with a new comment id, and posts on the ticket\'s issue', async (_, stale) => {
    const theirs = expectOk(LinearCommentLink.reserve({ ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'PUBLIC', linearIssueId: ISSUE, linearCommentId: STALE_COMMENT, ...stale }, contexts.create({ actor: system })));
    expectOk(await commentLinks.save(theirs));

    expect(expectOk(await post())).toEqual({ kind: 'POSTED', linearCommentId: COMMENT_IDS[0] });
    expect(comments.comments).toEqual([expect.objectContaining({ id: COMMENT_IDS[0], issueId: ISSUE })]);
    expect(commentLinks.stored()).toEqual([expect.objectContaining({ linearIssueId: ISSUE, visibility: 'PUBLIC', linearCommentId: COMMENT_IDS[0], status: 'POSTED' })]);
  });

  it('posts nothing when the link or the issue is of another workspace than the one connected now', async () => {
    links = new InMemoryLinearProductLinkRepository();
    await link(ON, OTHER_WORKSPACE);
    expect(expectOk(await post())).toEqual({ kind: 'SKIPPED', reason: 'WORKSPACE_MISMATCH' });
    links = new InMemoryLinearProductLinkRepository();
    await link();
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    await issue('CREATED', OTHER_WORKSPACE);
    expect(expectOk(await post())).toEqual({ kind: 'SKIPPED', reason: 'WORKSPACE_MISMATCH' });

    expect(comments.calls).toEqual([]);
  });

  it('answers the access error when the organization has no usable connection, reserving nothing', async () => {
    tokens.answer = Err(new LinearNotConnectedError());

    expectErr(await post(), LinearNotConnectedError);
    expect(commentLinks.stored()).toEqual([]);
  });

  it('never posts a message twice: a second run, or a message already paired with a comment, asks Linear nothing', async () => {
    expectOk(await post());
    expect(expectOk(await post())).toEqual({ kind: 'SKIPPED', reason: 'ALREADY_POSTED' });

    expect(comments.comments).toHaveLength(1);
    expect(comments.calls).toEqual(['find', 'create']);
    expect(commentLinks.outbox).toHaveLength(1);
  });

  it('finds the comment an earlier run posted when Linear\'s answer was lost, instead of posting it again', async () => {
    comments.loseNextCreateAnswer = true;
    expectErr(await post(), LinearUnavailableError);
    expect(commentLinks.stored()).toEqual([expect.objectContaining({ status: 'PENDING', linearCommentId: COMMENT_IDS[0] })]);

    expect(expectOk(await post())).toEqual({ kind: 'POSTED', linearCommentId: COMMENT_IDS[0] });
    expect(comments.comments).toHaveLength(1);
    expect(comments.calls).toEqual(['find', 'create', 'find']);
  });

  it('reads a refused create back before it believes it, and stays pending when Linear has no such comment', async () => {
    comments.forced.create.push({ kind: 'UNEXPECTED' });

    expectErr(await post(), LinearUnexpectedResponseError);
    expect(comments.calls).toEqual(['find', 'create', 'find']);
    expect(commentLinks.stored()).toEqual([expect.objectContaining({ status: 'PENDING' })]);
  });

  it('answers a rate limit of Linear with its wait, for the task to pause', async () => {
    const retryAt = new Date('2026-11-27T12:01:00.000Z');
    comments.forced.create.push({ kind: 'RATE_LIMITED', retryAt });

    const error = expectErr(await post(), LinearUnavailableError);
    expect(error).toMatchObject({ rateLimited: true, retryAt });
  });

  it('goes on with the reservation of a run that reserved the message first, so both ask Linear for one comment', async () => {
    commentLinks.beforeNextWrite = () => {
      const theirs = expectOk(LinearCommentLink.reserve({ ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'PUBLIC', linearIssueId: ISSUE, linearCommentId: COMMENT_IDS[1] ?? '' }, contexts.create({ actor: system })));
      return commentLinks.save(theirs).then(() => undefined);
    };

    expect(expectOk(await post())).toEqual({ kind: 'POSTED', linearCommentId: COMMENT_IDS[1] });
    expect(comments.comments.map((comment) => comment.id)).toEqual([COMMENT_IDS[1]]);
  });

  it('logs a pair it could not mark posted after Linear took the comment, and the next run finds that comment by its id, never posting a second', async () => {
    commentLinks.beforeNextWrite = () => {
      // The reservation goes through; a concurrent write lands just before the pair is marked posted.
      commentLinks.beforeNextWrite = async () => {
        expectOk(await commentLinks.save((await commentLinks.findByMessage(MESSAGE)).unwrap()));
      };
    };

    expectErr(await post(), ConcurrencyError);
    expect(logger.warnings).toEqual([{ event: 'linear_comment_not_posted', fields: { ticketId: TICKET, messageId: MESSAGE, code: 'CONCURRENT_MODIFICATION' } }]);
    expect(commentLinks.stored()).toEqual([expect.objectContaining({ status: 'PENDING', linearCommentId: COMMENT_IDS[0] })]);

    expect(expectOk(await post())).toEqual({ kind: 'POSTED', linearCommentId: COMMENT_IDS[0] });
    expect(comments.comments).toHaveLength(1);
    expect(comments.calls).toEqual(['find', 'create', 'find']);
    expect(commentLinks.outbox.map((event) => event.type)).toEqual([LINEAR_COMMENT_POSTED]);
  });

  describe('a pending pair of another issue, reserved again', () => {
    const stale = async (): Promise<void> => {
      const pair = expectOk(LinearCommentLink.reserve({ ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'PUBLIC', linearIssueId: OLD_ISSUE, linearCommentId: STALE_COMMENT }, contexts.create({ actor: system })));
      expectOk(await commentLinks.save(pair));
    };

    it('answers the invalid reservation when the new comment id is no UUID v4, asking Linear nothing', async () => {
      await stale();
      ids = ['not-a-uuid'];

      expect(expectErr(await post(), LinearCommentLinkInvalidError).code).toBe('LINEAR_COMMENT_LINK_INVALID');
      expect(comments.calls).toEqual([]);
      expect(commentLinks.stored()).toEqual([expect.objectContaining({ linearIssueId: OLD_ISSUE, linearCommentId: STALE_COMMENT })]);
    });

    it('answers the conflict when another run changed the pair first, for the retry to read it again, asking Linear nothing', async () => {
      await stale();
      commentLinks.beforeNextWrite = async () => {
        expectOk(await commentLinks.save((await commentLinks.findByMessage(MESSAGE)).unwrap()));
      };

      expectErr(await post(), ConcurrencyError);
      expect(comments.calls).toEqual([]);
    });

    it('answers a conflict when the pair is gone right after it was reserved again, asking Linear nothing', async () => {
      await stale();
      const reads = commentLinks.findByMessage.bind(commentLinks);
      let calls = 0;
      commentLinks.findByMessage = (messageId: string) => (++calls === 2 ? Promise.resolve(None) : reads(messageId));

      expectErr(await post(), ConcurrencyError);
      expect(comments.calls).toEqual([]);
    });
  });

  it('logs ids and closed sets only, never a text, a name or a file name (golden rule 7)', async () => {
    comments.forced.create.push({ kind: 'UNAVAILABLE' });
    await post();
    await post();

    const logged = JSON.stringify(logger.lines());
    for (const secret of [TEXT, 'Ana Pérez', 'log.txt', EMAIL]) expect(logged).not.toContain(secret);
  });
});
