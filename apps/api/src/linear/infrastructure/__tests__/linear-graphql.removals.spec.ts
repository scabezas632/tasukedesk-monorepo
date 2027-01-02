import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_LINEAR_TEAM, FakeLinear } from '../../../../test/fakes/fake-linear-server.js';
import { LINEAR_ENDPOINTS } from '../linear.config.js';
import { LinearGraphqlIssues } from '../linear-graphql.issues.js';

const NOW = new Date('2027-01-01T12:00:00.000Z');
const ISSUE_ID = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

/** ADR-0191 §7: what is removed from Linear, over its GraphQL API, against a fake of it. */
describe('LinearGraphqlIssues: removals', () => {
  const linear = new FakeLinear({ clientId: 'client', clientSecret: 'secret' });
  let base = '';
  let token = '';
  const client = () => new LinearGraphqlIssues({ endpoints: { ...LINEAR_ENDPOINTS, graphqlUrl: `${base}/graphql` } });

  beforeAll(async () => {
    base = await linear.start();
  });
  afterAll(async () => {
    await linear.stop();
  });
  beforeEach(async () => {
    linear.issues.length = 0;
    linear.comments.length = 0;
    linear.commentPage = 250;
    linear.forbidden.clear();
    linear.graphqlOutage = undefined;
    token = linear.issueAccessToken();
    await client().createIssue(token, { id: ISSUE_ID, teamId: FAKE_LINEAR_TEAM.id, projectId: null, title: 'TI-482 VPN', description: 'text' }, NOW);
  });

  it('reads the title, the description and whether the issue is in the trash; null for an issue Linear does not have', async () => {
    expect(await client().issueToRemove(token, ISSUE_ID, NOW)).toEqual({ kind: 'OK', value: { title: 'TI-482 VPN', description: 'text', trashed: false } });
    expect(await client().issueToRemove(token, '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b', NOW)).toEqual({ kind: 'OK', value: null });
  });

  it('empties the description with an empty text, and deletes the issue into the trash', async () => {
    expect(await client().blankIssue(token, ISSUE_ID, 'TI-482', NOW)).toEqual({ kind: 'OK', value: undefined });
    expect(await client().issueToRemove(token, ISSUE_ID, NOW)).toEqual({ kind: 'OK', value: { title: 'TI-482', description: null, trashed: false } });
    expect(await client().deleteIssue(token, ISSUE_ID, NOW)).toEqual({ kind: 'OK', value: undefined });
    expect(linear.issues[0]?.trashed).toBe(true);
  });

  it('reads the comments of the issue by page, with the comment each reply answers', async () => {
    linear.commentPage = 1;
    const root = linear.write(ISSUE_ID, 'one');
    linear.write(ISSUE_ID, 'two', root);

    const first = await client().commentsOf(token, ISSUE_ID, null, NOW);
    expect(first).toMatchObject({ kind: 'OK', value: { comments: [{ id: root, parentId: null, body: 'one' }] } });
    const next = first.kind === 'OK' ? first.value.next : null;
    expect(await client().commentsOf(token, ISSUE_ID, next, NOW)).toMatchObject({ kind: 'OK', value: { comments: [{ parentId: root, body: 'two' }], next: null } });
  });

  it('rewrites a comment, and deletes one with its replies', async () => {
    const root = linear.write(ISSUE_ID, 'one');
    linear.write(ISSUE_ID, 'two', root);

    expect(await client().rewriteComment(token, root, 'gone', NOW)).toEqual({ kind: 'OK', value: undefined });
    expect(linear.comments[0]?.body).toBe('gone');
    expect(await client().deleteComment(token, root, NOW)).toEqual({ kind: 'OK', value: undefined });
    expect(linear.comments).toEqual([]);
    expect(await client().deleteComment(token, root, NOW)).toEqual({ kind: 'UNEXPECTED' });
  });

  it('tells a permission that is missing apart from a refused token and from a wait', async () => {
    linear.forbidden.add('TasukeIssueDelete');
    expect(await client().deleteIssue(token, ISSUE_ID, NOW)).toEqual({ kind: 'FORBIDDEN' });
    linear.graphqlOutage = { status: 403, body: { errors: [{ extensions: { type: 'forbidden' } }] } };
    expect(await client().deleteIssue(token, ISSUE_ID, NOW)).toEqual({ kind: 'FORBIDDEN' });
    linear.graphqlOutage = { status: 429, headers: { 'retry-after': '30' } };
    expect(await client().deleteIssue(token, ISSUE_ID, NOW)).toEqual({ kind: 'RATE_LIMITED', retryAt: new Date(NOW.getTime() + 30_000) });
    linear.graphqlOutage = undefined;
    expect(await client().deleteIssue('another', ISSUE_ID, NOW)).toEqual({ kind: 'REJECTED' });
  });
});
