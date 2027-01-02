import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FAKE_LINEAR_TEAM, FakeLinear } from '../../../../test/fakes/fake-linear-server.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryLinearCommentLinkRepository, InMemoryLinearCommentRefusalRepository, InMemoryLinearTicketIssueRepository, FakeLinearAccessTokens } from '../../../../test/fakes/in-memory-linear.js';
import { contextOfCurrentTenant, inTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import { LinearCommentLink } from '../../domain/linear-comment-link.js';
import { LinearCommentRefusal } from '../../domain/linear-comment-refusal.js';
import { LinearTicketIssue } from '../../domain/linear-ticket-issue.js';
import { LinearConnectionRevokedError, LinearNotConnectedError, LinearUnavailableError } from '../../domain/linear.errors.js';
import { LINEAR_ENDPOINTS } from '../linear.config.js';
import { LinearGraphqlIssues } from '../linear-graphql.issues.js';
import { LINEAR_COPY } from '../../application/linear-copy.js';
import { RemoveLinearCopy } from '../../application/remove-linear-copy.js';
import type { LinearCopyTrace } from '../../application/remove-linear-copy.js';

const NOW = new Date('2027-01-01T12:00:00.000Z');
const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const ISSUE = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const uuid = (n: number): string => `6a7b8c9d-0e1f-4a2b-8c3d-${String(n).padStart(12, '0')}`;
const message = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;

/** ADR-0191 §7: what Tasuke put in the issue of a ticket goes; what people wrote stays. The real GraphQL client against the fake of Linear. */
describe('RemoveLinearCopy', () => {
  const linear = new FakeLinear({ clientId: 'client', clientSecret: 'secret' });
  const clock = new FakeClock(NOW);
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear' } }));
  let graphql: LinearGraphqlIssues;
  let accessTokens: FakeLinearAccessTokens;
  let ticketIssues: InMemoryLinearTicketIssueRepository;
  let commentLinks: InMemoryLinearCommentLinkRepository;
  let refusals: InMemoryLinearCommentRefusalRepository;
  let remove: RemoveLinearCopy;

  const trace: LinearCopyTrace = { ticketId: TICKET, issueId: ISSUE, workspaceId: WORKSPACE, number: 'TI-482' };
  const run = (override: Partial<LinearCopyTrace> = {}, deleteIssue = false) => inTenant(TEST_TENANT_ID, () => remove.execute({ tenantId: TEST_TENANT_ID, trace: { ...trace, ...override }, deleteIssue }));
  const issue = () => linear.issues[0];
  const bodies = () => linear.comments.map((comment) => comment.body);
  const status = () => inTenant(TEST_TENANT_ID, async () => (await ticketIssues.findByTicket(TICKET)).unwrap().status);
  const links = () => inTenant(TEST_TENANT_ID, () => Promise.resolve(commentLinks.stored().length));

  /** A comment Tasuke posted of a message, with its link. */
  const posted = async (n: number): Promise<string> => {
    linear.comments.push({ id: uuid(n), issueId: ISSUE, body: `**Nota interna** ${n}`, createAsUser: 'Ada' });
    await inTenant(TEST_TENANT_ID, async () => {
      const link = expectOk(LinearCommentLink.reserve({ ticketId: TICKET, productId: PRODUCT, messageId: message(n), visibility: 'INTERNAL', linearIssueId: ISSUE, linearCommentId: uuid(n) }, ctx()));
      expectOk(await commentLinks.save(link));
    });
    return uuid(n);
  };

  beforeAll(async () => {
    const base = await linear.start();
    graphql = new LinearGraphqlIssues({ endpoints: { ...LINEAR_ENDPOINTS, graphqlUrl: `${base}/graphql` } });
  });
  afterAll(async () => {
    await linear.stop();
  });
  beforeEach(async () => {
    linear.issues.length = 0;
    linear.comments.length = 0;
    linear.graphqlRequests.length = 0;
    linear.graphqlOutage = undefined;
    linear.commentPage = 250;
    linear.forbidden.clear();
    const token = linear.issueAccessToken();
    linear.issues.push({ id: ISSUE, identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1', teamId: FAKE_LINEAR_TEAM.id, projectId: null, title: 'TI-482 VPN of Ada', description: '**Solicitante:** Ada' });
    accessTokens = new FakeLinearAccessTokens();
    accessTokens.answer = Ok({ accessToken: token, appActorId: 'app', workspaceId: WORKSPACE });
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    commentLinks = new InMemoryLinearCommentLinkRepository();
    refusals = new InMemoryLinearCommentRefusalRepository();
    await inTenant(TEST_TENANT_ID, async () => {
      const reserved = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE, target: { workspaceId: WORKSPACE, teamId: FAKE_LINEAR_TEAM.id, projectId: null } }, ctx()));
      expectOk(await ticketIssues.save(reserved));
    });
    remove = new RemoveLinearCopy({ accessTokens, ticketIssues, commentLinks, refusals, removals: graphql, comments: graphql, clock });
  });

  it('empties the issue: the title keeps the number only, the description goes, our comments are deleted and nothing of the ticket is kept', async () => {
    await posted(1);
    await posted(2);

    expect(await run()).toEqual({ kind: 'REMOVED', peopleWrote: false });
    expect(issue()).toMatchObject({ title: 'TI-482', description: '' });
    expect(issue()?.trashed).toBeUndefined();
    expect(linear.comments).toEqual([]);
    expect(await links()).toBe(0);
    expect(await status()).toBe('REMOVED');
  });

  it('leaves what people wrote and says it; a comment of ours they answered is emptied, not deleted', async () => {
    const answered = await posted(1);
    await posted(2);
    linear.write(ISSUE, 'I will look', answered);
    linear.write(ISSUE, 'Deployed');

    expect(await run()).toEqual({ kind: 'REMOVED', peopleWrote: true });
    expect(bodies()).toEqual([LINEAR_COPY.removedComment, 'I will look', 'Deployed']);
  });

  it('deletes the notices Tasuke left: of a refused comment, and the fixed ones', async () => {
    await inTenant(TEST_TENANT_ID, async () => {
      const refusal = expectOk(LinearCommentRefusal.refuse({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE, linearCommentId: uuid(90), noticeCommentId: uuid(91), reason: 'NOT_ALLOWED' }, ctx()));
      expectOk(await refusals.save(refusal));
    });
    linear.comments.push({ id: uuid(91), issueId: ISSUE, body: 'notice', createAsUser: undefined });
    const { refusedUnmapped, refusedNotAllowed, stateChangeUnmapped, stateChangeRefusedOpenEscalations, stateChangeRefusedNotAllowed, ticketMovedAway } = LINEAR_COPY;
    for (const words of [refusedUnmapped, refusedNotAllowed, stateChangeUnmapped, stateChangeRefusedOpenEscalations, stateChangeRefusedNotAllowed, ticketMovedAway]) linear.write(ISSUE, words);

    expect(await run()).toEqual({ kind: 'REMOVED', peopleWrote: false });
    expect(linear.comments).toEqual([]);
    expect(await inTenant(TEST_TENANT_ID, () => Promise.resolve(refusals.stored()))).toEqual([]);
  });

  it('is the same done twice, and an issue Linear does not have counts as removed', async () => {
    await posted(1);
    await run();

    expect(await run()).toEqual({ kind: 'REMOVED', peopleWrote: false });
    linear.issues.length = 0;
    expect(await run()).toEqual({ kind: 'REMOVED', peopleWrote: false });
  });

  it('never says that an issue is gone when Linear had it and shows none now: it may be in a team Tasuke does not see', async () => {
    await posted(1);
    linear.issues.length = 0;
    const stopped = { kind: 'STOPPED', reason: 'NOT_ALLOWED' };
    expect(await run({ created: 'YES' })).toEqual(stopped);
    expect(await run({ created: 'YES' }, true)).toEqual(stopped);
    expect(await run({ created: 'YES', commentIds: [uuid(1)] })).toEqual(stopped);
    expect(await status()).toBe('PENDING');
    expect(await links()).toBe(1);
  });

  it('deletes the whole issue when asked, into the trash, and does not ask again for one already there', async () => {
    await posted(1);
    linear.write(ISSUE, 'Deployed');

    expect(await run({}, true)).toEqual({ kind: 'REMOVED', peopleWrote: false });
    expect(issue()?.trashed).toBe(true);
    expect(await links()).toBe(0);
    linear.graphqlRequests.length = 0;
    expect(await run({}, true)).toEqual({ kind: 'REMOVED', peopleWrote: false });
    expect(linear.graphqlRequests).toHaveLength(1);
  });

  it('answers later after about forty calls and goes on from what is left, keeping the links until the end', async () => {
    linear.commentPage = 20;
    for (let n = 1; n <= 60; n += 1) await posted(n);

    expect(await run()).toEqual({ kind: 'LATER', at: new Date(NOW.getTime() + 60_000) });
    expect(linear.graphqlRequests.length).toBeLessThanOrEqual(40);
    expect(linear.comments.length).toBeGreaterThan(0);
    expect(await links()).toBe(60);
    expect(await status()).toBe('REMOVED'); // nothing is written there while it waits
    expect(await run()).toEqual({ kind: 'REMOVED', peopleWrote: false });
    expect(linear.comments).toEqual([]);
  });

  it('removes only the comments of some messages and never touches the issue', async () => {
    const one = await posted(1);
    const two = await posted(2);
    await posted(3);
    linear.write(ISSUE, 'I will look', two);

    expect(await run({ commentIds: [one, two] })).toEqual({ kind: 'REMOVED', peopleWrote: true });
    expect(bodies()).toEqual([LINEAR_COPY.removedComment, '**Nota interna** 3', 'I will look']);
    expect(issue()).toMatchObject({ title: 'TI-482 VPN of Ada', description: '**Solicitante:** Ada' });
    expect(await links()).toBe(1);
    expect(await status()).toBe('PENDING');
  });

  it('waits what Linear asks, and keeps everything meanwhile', async () => {
    await posted(1);
    linear.graphqlOutage = { status: 429, headers: { 'retry-after': '30' } };

    expect(await run()).toEqual({ kind: 'LATER', at: new Date(NOW.getTime() + 30_000) });
    expect(await links()).toBe(1);
    expect(await status()).toBe('PENDING');
  });

  it.each([
    ['there is no connection', new LinearNotConnectedError()],
    ['the token cannot be renewed', new LinearConnectionRevokedError()],
  ])('stops as disconnected when %s', async (_case, error) => {
    accessTokens.answer = Err(error);

    expect(await run()).toEqual({ kind: 'STOPPED', reason: 'DISCONNECTED' });
  });

  it('stops as disconnected for an issue of another workspace than the connected one, and when Linear refuses the token', async () => {
    expect(await run({ workspaceId: '11111111-1111-4111-8111-111111111111' })).toEqual({ kind: 'STOPPED', reason: 'DISCONNECTED' });
    linear.revokeAllAccessTokens();
    expect(await run()).toEqual({ kind: 'STOPPED', reason: 'DISCONNECTED' });
  });

  it.each(['TasukeIssueBlank', 'TasukeCommentDelete'])('stops as not allowed when Linear forbids %s', async (operation) => {
    await posted(1);
    linear.forbidden.add(operation);

    expect(await run()).toEqual({ kind: 'STOPPED', reason: 'NOT_ALLOWED' });
    expect(await links()).toBe(1);
  });

  it('throws codes only when Linear is down', async () => {
    const connected = accessTokens.answer;
    accessTokens.answer = Err(new LinearUnavailableError());
    await expect(run()).rejects.toThrow(LinearUnavailableError);
    accessTokens.answer = connected;
    linear.graphqlOutage = { status: 502 };
    await expect(run()).rejects.toThrow(LinearUnavailableError);
  });
});
