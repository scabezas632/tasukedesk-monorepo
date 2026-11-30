import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_LINEAR_TEAM, FakeLinear } from '../../../../test/fakes/fake-linear-server.js';
import { LINEAR_ENDPOINTS } from '../linear.config.js';
import { LinearGraphqlIssues } from '../linear-graphql.issues.js';

const NOW = new Date('2026-11-27T12:00:00.000Z');
const ISSUE_ID = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const COMMENT_ID = '6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d';
const comment = { id: COMMENT_ID, issueId: ISSUE_ID, body: '**Nota interna**\n\n> The VPN drops every hour', createAsUser: 'Ada Lovelace' };

/**
 * ADR-0124 §4: comments posted over Linear's GraphQL API, against a fake of it. Checked against Linear's schema (github.com/linear/linear,
 * packages/sdk/src/schema.graphql, master 2440c73cfd29, 2026-11-27): `CommentCreateInput.id` is «the identifier in UUID v4 format; if none is provided, the
 * backend will generate one», `issueId`, `body` («the comment's message in Markdown»), `createAsUser` («display name credited with creating the comment.
 * Available only to OAuth applications using actor=app»); `commentCreate(input:)` answers `CommentPayload { success comment }`; `Query.comments` takes
 * `filter: CommentFilter` (`id: IDComparator`, `eq`) and `includeArchived`.
 */
describe('LinearGraphqlIssues: comments', () => {
  const linear = new FakeLinear({ clientId: 'client', clientSecret: 'secret' });
  let base = '';
  let token = '';
  const comments = () => new LinearGraphqlIssues({ endpoints: { ...LINEAR_ENDPOINTS, graphqlUrl: `${base}/graphql` } });

  beforeAll(async () => {
    base = await linear.start();
  });
  afterAll(async () => {
    await linear.stop();
  });
  beforeEach(async () => {
    linear.issues.length = 0;
    linear.comments.length = 0;
    linear.graphqlOutage = undefined;
    linear.graphqlOverride = undefined;
    linear.graphqlRequests.length = 0;
    linear.loseNextCommentCreateAnswer = undefined;
    token = linear.issueAccessToken();
    await comments().createIssue(token, { id: ISSUE_ID, teamId: FAKE_LINEAR_TEAM.id, projectId: null, title: 'TI-482', description: '' }, NOW);
    linear.graphqlRequests.length = 0;
  });

  it('creates the comment on the issue with the id Tasuke chose, credited to the author by name, never subscribing anybody', async () => {
    const answer = await comments().createComment(token, comment, NOW);

    expect(answer).toEqual({ kind: 'OK', value: { id: COMMENT_ID } });
    expect(linear.comments).toEqual([{ id: COMMENT_ID, issueId: ISSUE_ID, body: comment.body, createAsUser: 'Ada Lovelace' }]);
    expect(linear.graphqlRequests[0]?.variables).toEqual({ input: { id: COMMENT_ID, issueId: ISSUE_ID, body: comment.body, createAsUser: 'Ada Lovelace', doNotSubscribeToIssue: true } });
  });

  it('creates a comment of the app itself, credited to nobody, when no author is given (a notice of Tasuke, ADR-0124 §3)', async () => {
    const notice = { id: comment.id, issueId: comment.issueId, body: comment.body };

    expect(await comments().createComment(token, notice, NOW)).toEqual({ kind: 'OK', value: { id: COMMENT_ID } });
    expect(linear.graphqlRequests[0]?.variables).toEqual({ input: { id: COMMENT_ID, issueId: ISSUE_ID, body: comment.body, doNotSubscribeToIssue: true } });
    expect(linear.comments[0]?.createAsUser).toBeUndefined();
  });

  it('finds a comment by its id, and answers null for an id Linear does not have', async () => {
    await comments().createComment(token, comment, NOW);

    expect(await comments().findComment(token, COMMENT_ID, NOW)).toEqual({ kind: 'OK', value: { id: COMMENT_ID } });
    expect(await comments().findComment(token, '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b', NOW)).toEqual({ kind: 'OK', value: null });
  });

  it('answers a second create with the same id as unexpected, so the caller reads the comment back instead of trusting it', async () => {
    await comments().createComment(token, comment, NOW);

    expect(await comments().createComment(token, comment, NOW)).toEqual({ kind: 'UNEXPECTED' });
    expect(linear.comments).toHaveLength(1);
  });

  it('answers a lost answer as unavailable, and the comment Linear did create is found by its id', async () => {
    linear.loseNextCommentCreateAnswer = 502;

    expect(await comments().createComment(token, comment, NOW)).toEqual({ kind: 'UNAVAILABLE' });
    expect(await comments().findComment(token, COMMENT_ID, NOW)).toEqual({ kind: 'OK', value: { id: COMMENT_ID } });
  });

  it('tells a rate limit, with its Retry-After, from a refused token and from an answer it does not read', async () => {
    linear.graphqlOutage = { status: 429, headers: { 'retry-after': '30' } };
    expect(await comments().createComment(token, comment, NOW)).toEqual({ kind: 'RATE_LIMITED', retryAt: new Date(NOW.getTime() + 30_000) });
    linear.graphqlOutage = undefined;

    expect(await comments().createComment('not-a-token', comment, NOW)).toEqual({ kind: 'REJECTED' });
    linear.graphqlOverride = { data: { commentCreate: { success: false, comment: { id: COMMENT_ID } } } };
    expect(await comments().createComment(token, comment, NOW)).toEqual({ kind: 'UNEXPECTED' });
    linear.graphqlOverride = { data: { comments: { nodes: [{ id: 'not an id' }] } } };
    expect(await comments().findComment(token, COMMENT_ID, NOW)).toEqual({ kind: 'UNEXPECTED' });
  });
});
