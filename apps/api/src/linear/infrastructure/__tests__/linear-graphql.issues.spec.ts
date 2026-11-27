import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_LINEAR_TEAM, FakeLinear } from '../../../../test/fakes/fake-linear-server.js';
import { LINEAR_ENDPOINTS } from '../linear.config.js';
import { LinearGraphqlIssues } from '../linear-graphql.issues.js';

const NOW = new Date('2026-11-27T12:00:00.000Z');
const ISSUE_ID = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const PROJECT = FAKE_LINEAR_TEAM.projects[0]?.id ?? '';
const input = { id: ISSUE_ID, teamId: FAKE_LINEAR_TEAM.id, projectId: PROJECT, title: 'TI-482 The VPN does not connect', description: '**Ticket:** TI-482' };
const link = { issueId: ISSUE_ID, url: 'https://desk.example.com/inbox/t1', title: 'TI-482 en Tasuke Desk', subtitle: 'TI' };

/**
 * ADR-0124 §2: issues created and linked over Linear's GraphQL API, against a fake of it. Checked against Linear's schema (github.com/linear/linear,
 * packages/sdk/src/schema.graphql, master 2440c73cfd29, 2026-11-27): `IssueCreateInput.id` is «the identifier in UUID v4 format; if none is provided, the
 * backend will generate one», with `teamId: String!`, `projectId`, `title`, `description` (markdown); `issueCreate` answers `IssuePayload { success issue }`;
 * `Query.issues` takes `filter: IssueFilter` (`id: IssueIDComparator`, `eq`) and `includeArchived`; `attachmentCreate(input: AttachmentCreateInput!)`
 * «creates an attachment, or updates the existing attachment with the same URL on the same issue» (`issueId`, `url`, `title`, `subtitle`).
 */
describe('LinearGraphqlIssues', () => {
  const linear = new FakeLinear({ clientId: 'client', clientSecret: 'secret' });
  let base = '';
  let token = '';
  const issues = () => new LinearGraphqlIssues({ endpoints: { ...LINEAR_ENDPOINTS, graphqlUrl: `${base}/graphql` } });

  beforeAll(async () => {
    base = await linear.start();
  });
  afterAll(async () => {
    await linear.stop();
  });
  beforeEach(() => {
    linear.issues.length = 0;
    linear.attachments.length = 0;
    linear.graphqlOutage = undefined;
    linear.graphqlOverride = undefined;
    linear.graphqlRaw = undefined;
    linear.graphqlRequests.length = 0;
    linear.loseNextIssueCreateAnswer = undefined;
    token = linear.issueAccessToken();
  });

  it('creates the issue with the id Tasuke chose, in the team and project, as the app (no createAsUser)', async () => {
    const answer = await issues().createIssue(token, input, NOW);

    expect(answer).toEqual({ kind: 'OK', value: { id: ISSUE_ID, identifier: 'ENG-1', url: `https://linear.app/acme/issue/ENG-1` } });
    expect(linear.issues).toEqual([expect.objectContaining({ id: ISSUE_ID, teamId: FAKE_LINEAR_TEAM.id, projectId: PROJECT, title: input.title, description: input.description })]);
    expect(JSON.stringify(linear.graphqlRequests)).not.toContain('createAsUser');
  });

  it('leaves the project out for a link without one', async () => {
    await issues().createIssue(token, { ...input, projectId: null }, NOW);

    expect(linear.graphqlRequests[0]?.variables).toEqual({ input: { id: ISSUE_ID, teamId: FAKE_LINEAR_TEAM.id, title: input.title, description: input.description } });
  });

  it('finds an issue by its id, and answers null for an id Linear does not have', async () => {
    await issues().createIssue(token, input, NOW);

    expect(await issues().findIssue(token, ISSUE_ID, NOW)).toEqual({ kind: 'OK', value: { id: ISSUE_ID, identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' } });
    expect(await issues().findIssue(token, '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b', NOW)).toEqual({ kind: 'OK', value: null });
  });

  it('answers a second create with the same id as unexpected, so the caller reads the issue back instead of trusting it', async () => {
    await issues().createIssue(token, input, NOW);

    expect(await issues().createIssue(token, input, NOW)).toEqual({ kind: 'UNEXPECTED' });
    expect(linear.issues).toHaveLength(1);
  });

  it('links the ticket to the issue once per URL: linking again updates the same attachment', async () => {
    await issues().createIssue(token, input, NOW);

    expect(await issues().linkUrl(token, link, NOW)).toEqual({ kind: 'OK', value: undefined });
    expect(await issues().linkUrl(token, { ...link, subtitle: 'TI, again' }, NOW)).toEqual({ kind: 'OK', value: undefined });
    expect(linear.attachments).toEqual([{ issueId: ISSUE_ID, url: link.url, title: link.title, subtitle: 'TI, again' }]);
  });

  it('tells a rate limit, with its Retry-After, from an outage', async () => {
    linear.graphqlOutage = { status: 429, headers: { 'retry-after': '30' } };
    expect(await issues().createIssue(token, input, NOW)).toEqual({ kind: 'RATE_LIMITED', retryAt: new Date(NOW.getTime() + 30_000) });

    linear.graphqlOutage = { status: 400, body: { errors: [{ message: 'Rate limit exceeded', extensions: { code: 'RATELIMITED' } }] } };
    expect(await issues().findIssue(token, ISSUE_ID, NOW)).toEqual({ kind: 'RATE_LIMITED' });

    linear.graphqlOutage = { status: 503 };
    expect(await issues().linkUrl(token, link, NOW)).toEqual({ kind: 'UNAVAILABLE' });
  });

  it('is rejected when Linear refuses the token', async () => {
    linear.revokeAllAccessTokens();

    expect(await issues().createIssue(token, input, NOW)).toEqual({ kind: 'REJECTED' });
  });

  /*
   * Linear's SDK (github.com/linear/linear, packages/sdk/src/error.ts) reads the kind of a GraphQL error from `extensions.type`, where an authentication
   * failure is «authentication error», whatever the HTTP status; Linear's answers also carry `extensions.code: 'AUTHENTICATION_ERROR'`.
   */
  it.each([
    ['a 400 with an authentication error type', 400, { errors: [{ message: 'Authentication required, not authenticated', extensions: { type: 'authentication error', userError: true } }] }],
    ['a 200 with an authentication error code', 200, { data: null, errors: [{ message: 'Authentication required', extensions: { code: 'AUTHENTICATION_ERROR' } }] }],
  ])('is rejected for %s, as a revoked grant', async (_, status, body) => {
    linear.graphqlOutage = { status, body };

    expect(await issues().findIssue(token, ISSUE_ID, NOW)).toEqual({ kind: 'REJECTED' });
  });

  it('stays unexpected for a GraphQL error of another kind, such as a forbidden team', async () => {
    linear.graphqlOutage = { status: 400, body: { errors: [{ message: 'Forbidden', extensions: { type: 'forbidden', code: 'FORBIDDEN' } }] } };

    expect(await issues().createIssue(token, input, NOW)).toEqual({ kind: 'UNEXPECTED' });
  });

  it('finds the issue whose create answer was lost, by the id Tasuke chose, so nothing is created twice', async () => {
    linear.loseNextIssueCreateAnswer = 502;

    expect(await issues().createIssue(token, input, NOW)).toEqual({ kind: 'UNAVAILABLE' });
    expect(await issues().findIssue(token, ISSUE_ID, NOW)).toEqual({ kind: 'OK', value: { id: ISSUE_ID, identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' } });
    expect(linear.issues).toHaveLength(1);
  });

  it('answers unexpected for an answer it does not read, a refused payload, or an error beside data', async () => {
    linear.graphqlOverride = { data: { issueCreate: { success: false, issue: null } } };
    expect(await issues().createIssue(token, input, NOW)).toEqual({ kind: 'UNEXPECTED' });

    linear.graphqlOverride = { data: { attachmentCreate: { success: true } }, errors: [{ message: 'partial' }] };
    expect(await issues().linkUrl(token, link, NOW)).toEqual({ kind: 'UNEXPECTED' });

    linear.graphqlOverride = { data: { issues: { nodes: [{ id: ISSUE_ID }] } } };
    expect(await issues().findIssue(token, ISSUE_ID, NOW)).toEqual({ kind: 'UNEXPECTED' });
  });

  it('answers unavailable for a 200 whose body cannot be read', async () => {
    linear.graphqlRaw = { status: 200, text: '{"data":' };

    expect(await issues().createIssue(token, input, NOW)).toEqual({ kind: 'UNAVAILABLE' });
  });
});
