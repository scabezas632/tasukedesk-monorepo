import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_LINEAR_TEAM, FakeLinear } from '../../../../test/fakes/fake-linear-server.js';
import type { FakeLinearTeam } from '../../../../test/fakes/fake-linear-server.js';
import { LINEAR_ENDPOINTS } from '../linear.config.js';
import { LinearGraphqlDirectory } from '../linear-graphql.directory.js';

const NOW = new Date('2026-11-26T12:00:00.000Z');
const teamOf = (n: number): FakeLinearTeam => ({ id: `5d1e0c4a-1b2c-4d3e-8f4a-5b6c7d8e9f${String(n).padStart(2, '0')}`, name: `Team ${n}`, key: `T${n}`, projects: [], states: [] });

/**
 * ADR-0124 §1, §6: the teams, projects and workflow states of the connected workspace, read over Linear's GraphQL API against a fake of it. Fields checked
 * against Linear's schema (github.com/linear/linear, packages/sdk/src/schema.graphql, 2026-11-26): `Query.teams`, `Query.projects` with
 * `ProjectFilter.accessibleTeams`, `Query.workflowStates` with `WorkflowStateFilter.team`, each a connection with `nodes` and
 * `pageInfo { hasNextPage endCursor }` paged by `first`/`after`; the lookups by id filter `TeamFilter.id`, `ProjectFilter.id` and `WorkflowStateFilter.id`\n * (`eq`/`in`, rechecked 2026-11-27 at master 2440c73cfd29).
 */
describe('LinearGraphqlDirectory', () => {
  const linear = new FakeLinear({ clientId: 'client', clientSecret: 'secret' });
  let base = '';
  let token = '';
  const directory = (options: { pageSize?: number; maxPages?: number } = {}) => new LinearGraphqlDirectory({ endpoints: { ...LINEAR_ENDPOINTS, graphqlUrl: `${base}/graphql` } }, fetch, options);

  beforeAll(async () => {
    base = await linear.start();
  });
  afterAll(async () => {
    await linear.stop();
  });
  beforeEach(() => {
    linear.teams = [FAKE_LINEAR_TEAM];
    linear.graphqlOutage = undefined;
    linear.graphqlOverride = undefined;
    linear.graphqlRaw = undefined;
    linear.graphqlCutOff = false;
    linear.graphqlRequests.length = 0;
    token = linear.issueAccessToken();
  });

  it('reads the teams of the workspace page by page, following the end cursor', async () => {
    linear.teams = [teamOf(1), teamOf(2), teamOf(3)];

    const answer = await directory({ pageSize: 2 }).teams(token, NOW);

    expect(answer).toEqual({ kind: 'OK', items: [1, 2, 3].map((n) => ({ id: teamOf(n).id, name: `Team ${n}`, key: `T${n}` })) });
    expect(linear.graphqlRequests.map((request) => request.variables)).toEqual([
      { first: 2, after: null },
      { first: 2, after: Buffer.from('2', 'utf8').toString('base64url') },
    ]);
  });

  it('stops at its page cap and says the list is too long, instead of answering part of it as the whole', async () => {
    linear.teams = [1, 2, 3, 4, 5].map(teamOf);

    expect(await directory({ pageSize: 2, maxPages: 2 }).teams(token, NOW)).toEqual({ kind: 'TOO_MANY' });
    expect(linear.graphqlRequests).toHaveLength(2);
  });

  it('answers a list that ends exactly on its last page in full', async () => {
    linear.teams = [1, 2, 3, 4].map(teamOf);

    const answer = await directory({ pageSize: 2, maxPages: 2 }).teams(token, NOW);

    expect(answer.kind === 'OK' && answer.items.map((team) => team.key)).toEqual(['T1', 'T2', 'T3', 'T4']);
  });

  it('asks Linear for the largest page by default', async () => {
    await directory().teams(token, NOW);

    expect(linear.graphqlRequests[0]?.variables?.first).toBe(250);
  });

  it('finds one team, one project of a team and some states of a team by their ids, however long the lists are', async () => {
    linear.teams = [...[2, 3, 4, 5, 6].map(teamOf), FAKE_LINEAR_TEAM];
    const [project] = FAKE_LINEAR_TEAM.projects;
    const [todo, , done] = FAKE_LINEAR_TEAM.states;
    const capped = directory({ pageSize: 2, maxPages: 1 });

    expect(await capped.findTeam(token, FAKE_LINEAR_TEAM.id, NOW)).toEqual({ kind: 'OK', items: [{ id: FAKE_LINEAR_TEAM.id, name: 'Engineering', key: 'ENG' }] });
    expect(await capped.findProject(token, FAKE_LINEAR_TEAM.id, project?.id ?? '', NOW)).toEqual({ kind: 'OK', items: [project] });
    expect(await capped.findStates(token, FAKE_LINEAR_TEAM.id, [todo?.id ?? '', done?.id ?? ''], NOW)).toEqual({ kind: 'OK', items: [todo, done] });
    expect(linear.graphqlRequests.map((request) => request.variables)).toEqual([
      { teamId: FAKE_LINEAR_TEAM.id, first: 2, after: null },
      { teamId: FAKE_LINEAR_TEAM.id, projectId: project?.id, first: 2, after: null },
      { teamId: FAKE_LINEAR_TEAM.id, stateIds: [todo?.id, done?.id], first: 2, after: null },
    ]);
  });

  it('finds nothing for ids Linear does not have', async () => {
    const unknown = '00000000-0000-4000-8000-000000000000';

    expect(await directory().findTeam(token, unknown, NOW)).toEqual({ kind: 'OK', items: [] });
    expect(await directory().findProject(token, FAKE_LINEAR_TEAM.id, unknown, NOW)).toEqual({ kind: 'OK', items: [] });
    expect(await directory().findStates(token, FAKE_LINEAR_TEAM.id, [unknown], NOW)).toEqual({ kind: 'OK', items: [] });
  });

  it("reads a team's projects and workflow states by the team's id", async () => {
    const projects = await directory().projectsOf(token, FAKE_LINEAR_TEAM.id, NOW);
    const states = await directory().statesOf(token, FAKE_LINEAR_TEAM.id, NOW);

    expect(projects).toEqual({ kind: 'OK', items: FAKE_LINEAR_TEAM.projects });
    expect(states).toEqual({ kind: 'OK', items: FAKE_LINEAR_TEAM.states });
    expect(linear.graphqlRequests.map((request) => request.variables?.teamId)).toEqual([FAKE_LINEAR_TEAM.id, FAKE_LINEAR_TEAM.id]);
  });

  it('answers no projects and no states for a team Linear does not know', async () => {
    expect(await directory().projectsOf(token, '00000000-0000-4000-8000-000000000000', NOW)).toEqual({ kind: 'OK', items: [] });
    expect(await directory().statesOf(token, '00000000-0000-4000-8000-000000000000', NOW)).toEqual({ kind: 'OK', items: [] });
  });

  it('answers a rate limit (429 with Retry-After) as unavailable until when Linear said', async () => {
    linear.graphqlOutage = { status: 429, body: { errors: [{ message: 'Rate limit exceeded', extensions: { code: 'RATELIMITED' } }] }, headers: { 'retry-after': '30' } };

    expect(await directory().teams(token, NOW)).toEqual({ kind: 'UNAVAILABLE', retryAt: new Date(NOW.getTime() + 30_000) });
  });

  it("answers Linear's RATELIMITED error under another status as unavailable", async () => {
    linear.graphqlOutage = { status: 400, body: { errors: [{ message: 'Rate limit exceeded', extensions: { code: 'RATELIMITED' } }] } };

    expect(await directory().statesOf(token, FAKE_LINEAR_TEAM.id, NOW)).toEqual({ kind: 'UNAVAILABLE' });
  });

  it('answers a failure of Linear (5xx) or no answer at all as unavailable', async () => {
    linear.graphqlOutage = { status: 502 };
    expect(await directory().teams(token, NOW)).toEqual({ kind: 'UNAVAILABLE' });

    const unreachable = new LinearGraphqlDirectory({ endpoints: { ...LINEAR_ENDPOINTS, graphqlUrl: 'http://127.0.0.1:1/graphql' } });
    expect(await unreachable.teams(token, NOW)).toEqual({ kind: 'UNAVAILABLE' });
  });

  it('answers a failure of Linear (5xx) with Retry-After as unavailable until when Linear said', async () => {
    linear.graphqlOutage = { status: 503, headers: { 'retry-after': '120' } };

    expect(await directory().teams(token, NOW)).toEqual({ kind: 'UNAVAILABLE', retryAt: new Date(NOW.getTime() + 120_000) });
  });

  it('answers a token Linear refuses (a revoked grant) as rejected', async () => {
    linear.revokeAllAccessTokens();

    expect(await directory().projectsOf(token, FAKE_LINEAR_TEAM.id, NOW)).toEqual({ kind: 'REJECTED' });
  });

  it('answers a 403 as rejected, whatever its body', async () => {
    linear.graphqlOutage = { status: 403, body: { errors: [{ message: 'Forbidden' }] } };
    expect(await directory().teams(token, NOW)).toEqual({ kind: 'REJECTED' });

    linear.graphqlOutage = undefined;
    linear.graphqlRaw = { status: 403, text: '<html>Forbidden</html>' };
    expect(await directory().teams(token, NOW)).toEqual({ kind: 'REJECTED' });
  });

  it('answers a body it cannot read (no JSON, or cut off after the headers) as unavailable, not as an answer it does not expect', async () => {
    linear.graphqlRaw = { status: 200, text: '{"data":{"teams":' };
    expect(await directory().teams(token, NOW)).toEqual({ kind: 'UNAVAILABLE' });

    linear.graphqlRaw = { status: 200, text: '<html>Bad gateway</html>' };
    expect(await directory().teams(token, NOW)).toEqual({ kind: 'UNAVAILABLE' });

    linear.graphqlRaw = undefined;
    linear.graphqlCutOff = true;
    expect(await directory().teams(token, NOW)).toEqual({ kind: 'UNAVAILABLE' });
  });

  it('answers a partial result (data with GraphQL errors) as unexpected, not as the whole list', async () => {
    linear.graphqlOverride = { data: { teams: { nodes: [{ id: 'team-1', name: 'One', key: 'ONE' }], pageInfo: { hasNextPage: false, endCursor: null } } }, errors: [{ message: 'Field error', path: ['teams', 'nodes', 1] }] };

    expect(await directory().teams(token, NOW)).toEqual({ kind: 'UNEXPECTED' });
  });

  it('answers a GraphQL error or a shape it does not read as unexpected', async () => {
    linear.graphqlOverride = { errors: [{ message: 'Cannot query field', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }] };
    expect(await directory().teams(token, NOW)).toEqual({ kind: 'UNEXPECTED' });

    linear.graphqlOverride = { data: { teams: { nodes: [{ id: 'team-1' }], pageInfo: { hasNextPage: false, endCursor: null } } } };
    expect(await directory().teams(token, NOW)).toEqual({ kind: 'UNEXPECTED' });
  });

  it('refuses a page that says there is more but gives no cursor, instead of reading the first page again', async () => {
    linear.graphqlOverride = { data: { teams: { nodes: [{ id: 'team-1', name: 'One', key: 'ONE' }], pageInfo: { hasNextPage: true, endCursor: null } } } };

    expect(await directory().teams(token, NOW)).toEqual({ kind: 'UNEXPECTED' });
  });
});
