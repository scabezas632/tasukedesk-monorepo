import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeLinear } from '../../../../test/fakes/fake-linear-server.js';
import { LINEAR_ENDPOINTS } from '../linear.config.js';
import { LinearGraphqlIssues } from '../linear-graphql.issues.js';

const NOW = new Date('2026-11-27T12:00:00.000Z');
const GRACE = '5c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';

/**
 * ADR-0124 §3: the author of a comment whose webhook carried no e-mail, read over Linear's GraphQL API, against a fake of it. Checked against Linear's schema
 * (github.com/linear/linear, packages/sdk/src/schema.graphql, master 2440c73cfd29, 2026-11-29): `Query.users(first, filter: UserFilter, includeDisabled)`,
 * `UserFilter.id: IDComparator` (`eq`), «includeDisabled: Include disabled and suspended accounts. Defaults to false»; `User { id: ID!, email: String!
 * («The user's email address»), app: Boolean! («Whether this account represents an installed application rather than a person») }`. `Query.user(id)` answers
 * `User!` and errors for an unknown id, which is why the connection is filtered.
 */
describe('LinearGraphqlIssues: users', () => {
  const linear = new FakeLinear({ clientId: 'client', clientSecret: 'secret' });
  let base = '';
  let token = '';
  const users = () => new LinearGraphqlIssues({ endpoints: { ...LINEAR_ENDPOINTS, graphqlUrl: `${base}/graphql` } });

  beforeAll(async () => {
    base = await linear.start();
  });
  afterAll(async () => {
    await linear.stop();
  });
  beforeEach(() => {
    linear.users = [{ id: GRACE, email: 'Grace@Acme.example.com', app: false, active: true }];
    linear.graphqlOverride = undefined;
    linear.graphqlRequests.length = 0;
    token = linear.issueAccessToken();
  });

  it('finds an active user of the workspace by id with the e-mail and whether it is an app, and answers null for one Linear does not have', async () => {
    expect(await users().findUser(token, GRACE, NOW)).toEqual({ kind: 'OK', value: { id: GRACE, email: 'Grace@Acme.example.com', app: false } });
    expect(linear.graphqlRequests[0]?.variables).toEqual({ id: GRACE });
    expect(await users().findUser(token, '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b', NOW)).toEqual({ kind: 'OK', value: null });
  });

  it('answers null for a suspended or disabled user: Linear leaves them out by default', async () => {
    linear.users = [{ id: GRACE, email: 'grace@acme.example.com', app: false, active: false }];

    expect(await users().findUser(token, GRACE, NOW)).toEqual({ kind: 'OK', value: null });
  });

  it('answers a refused token as rejected and an answer it does not read as unexpected', async () => {
    expect(await users().findUser('not-a-token', GRACE, NOW)).toEqual({ kind: 'REJECTED' });
    linear.graphqlOverride = { data: { users: { nodes: [{ id: GRACE, email: 42, app: false }] } } };
    expect(await users().findUser(token, GRACE, NOW)).toEqual({ kind: 'UNEXPECTED' });
  });
});
