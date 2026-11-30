import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_LINEAR_TEAM, FakeLinear } from '../../../../test/fakes/fake-linear-server.js';
import { LINEAR_ENDPOINTS } from '../linear.config.js';
import { LinearGraphqlIssues } from '../linear-graphql.issues.js';

const NOW = new Date('2026-11-29T12:00:00.000Z');
const ISSUE = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const [TODO, , DONE] = FAKE_LINEAR_TEAM.states.map((state) => state.id);

/**
 * ADR-0124 §6: the state of a ticket's issue, read and changed over Linear's GraphQL API, against a fake of it. Checked against Linear's schema
 * (github.com/linear/linear, packages/sdk/src/schema.graphql, master 2440c73cfd29, 2026-11-29): `Issue.state: WorkflowState!` («The issue's current status in
 * its team's workflow»); `Mutation.issueUpdate(id: String!, input: IssueUpdateInput!): IssuePayload!`, `IssueUpdateInput.stateId: String` («UUID of a status
 * in the issue's team»), `IssuePayload { success: Boolean! }`.
 */
describe('LinearGraphqlIssues: issue states', () => {
  const linear = new FakeLinear({ clientId: 'client', clientSecret: 'secret' });
  let base = '';
  let token = '';
  const states = () => new LinearGraphqlIssues({ endpoints: { ...LINEAR_ENDPOINTS, graphqlUrl: `${base}/graphql` } });

  beforeAll(async () => {
    base = await linear.start();
  });
  afterAll(async () => {
    await linear.stop();
  });
  beforeEach(async () => {
    linear.issues.length = 0;
    linear.issueStates.clear();
    linear.stateUpdates.length = 0;
    linear.graphqlOverride = undefined;
    linear.graphqlRequests.length = 0;
    token = linear.issueAccessToken();
    await states().createIssue(token, { id: ISSUE, teamId: FAKE_LINEAR_TEAM.id, projectId: null, title: 'VPN', description: '' }, NOW);
    linear.graphqlRequests.length = 0;
  });

  it('reads the state an issue is in, and answers null for an issue Linear does not have', async () => {
    expect(await states().stateOf(token, ISSUE, NOW)).toEqual({ kind: 'OK', value: { stateId: TODO } });
    expect(linear.graphqlRequests[0]?.variables).toEqual({ id: ISSUE });
    expect(await states().stateOf(token, '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b', NOW)).toEqual({ kind: 'OK', value: null });
  });

  it('moves the issue to a state of its team with issueUpdate, and the state reads back', async () => {
    expect(await states().moveIssue(token, ISSUE, DONE ?? '', NOW)).toEqual({ kind: 'OK', value: undefined });

    expect(linear.graphqlRequests[0]?.variables).toEqual({ id: ISSUE, input: { stateId: DONE } });
    expect(linear.stateUpdates).toEqual([{ issueId: ISSUE, stateId: DONE }]);
    expect(await states().stateOf(token, ISSUE, NOW)).toEqual({ kind: 'OK', value: { stateId: DONE } });
  });

  it('answers a state of no team of the issue, a refused token and an answer it does not read as Linear would have them', async () => {
    expect(await states().moveIssue(token, ISSUE, '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', NOW)).toEqual({ kind: 'UNEXPECTED' });
    expect(await states().stateOf('not-a-token', ISSUE, NOW)).toEqual({ kind: 'REJECTED' });
    linear.graphqlOverride = { data: { issueUpdate: { success: false } } };
    expect(await states().moveIssue(token, ISSUE, DONE ?? '', NOW)).toEqual({ kind: 'UNEXPECTED' });
    linear.graphqlOverride = { data: { issues: { nodes: [{ id: ISSUE, state: null }] } } };
    expect(await states().stateOf(token, ISSUE, NOW)).toEqual({ kind: 'UNEXPECTED' });
    expect(linear.stateUpdates).toEqual([]);
  });
});
