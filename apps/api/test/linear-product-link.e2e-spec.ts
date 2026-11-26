import { randomBytes } from 'node:crypto';
import { linearAuthorizationSchema, linearProjectListSchema, linearTeamListSchema, linearWorkflowStateListSchema, problemDetailsSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_LINEAR_TEAM, FakeLinear } from './fakes/fake-linear-server.js';
import type { TestAppOptions } from './support/app.js';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

const CLIENT = { clientId: 'tasuke-linear-client', clientSecret: 'tasuke-linear-secret' };
const TEAMS = '/v1/integrations/linear/teams';

function expectProblem(res: request.Response, status: number, code: string): void {
  expect(res.status).toBe(status);
  expect(res.headers['content-type']).toContain('application/problem+json');
  expect(problemDetailsSchema.parse(res.body).code).toBe(code);
}

/**
 * ADR-0124 §1, §6 through the real app and a fake of Linear: a product administrator looks up the connected workspace (teams, a team's projects and workflow
 * states) and links the product to a team, with its comment mode, content switches and status tables.
 */
describe('linking a product to Linear', () => {
  const linear = new FakeLinear(CLIENT);
  let base = '';
  beforeAll(async () => {
    base = await linear.start();
  });
  afterAll(async () => {
    await linear.stop();
  });
  // The configuration world takes the options it knows by name and hands every option to the test app; `linear` reads the fake's address once it listens.
  const options: Parameters<typeof configurationWorld>[0] & Pick<TestAppOptions, 'linear'> = {
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    linear: {
      oauth: { ...CLIENT, redirectUri: 'http://localhost:3001/integrations/linear/callback' },
      get endpoints() {
        return { authorizationUrl: `${base}/oauth/authorize`, tokenUrl: `${base}/oauth/token`, revokeUrl: `${base}/oauth/revoke`, graphqlUrl: `${base}/graphql` };
      },
    },
  };
  const world = configurationWorld(options);
  const { w } = world;
  let admin: Headers;

  /** The organization administrator connects the workspace through the fake's consent screen. */
  const connect = async (): Promise<void> => {
    const started = linearAuthorizationSchema.parse((await w.http.post('/v1/integrations/linear/connection-attempts').set(world.owner).expect(201)).body);
    await w.http.post('/v1/integrations/linear/connection').set(world.owner).send(linear.consent(started.authorizationUrl)).expect(200);
  };

  beforeEach(async () => {
    linear.teams = [FAKE_LINEAR_TEAM];
    linear.graphqlOutage = undefined;
    await Promise.all(['linear_connections', 'linear_connection_attempts', 'linear_product_links'].map((name) => w.connection.collection(name).deleteMany({})));
    await connect();
    admin = await world.productAdminOf(w.productA);
  });

  it("looks up the workspace's teams, a team's projects and its workflow states, never cached", async () => {
    const teams = await w.http.get(TEAMS).set(admin).expect(200);
    expect(teams.headers['cache-control']).toBe('no-store');
    expect(linearTeamListSchema.parse(teams.body)).toEqual({ teams: [{ id: FAKE_LINEAR_TEAM.id, name: 'Engineering', key: 'ENG' }] });

    const projects = linearProjectListSchema.parse((await w.http.get(`${TEAMS}/${FAKE_LINEAR_TEAM.id}/projects`).set(admin).expect(200)).body);
    expect(projects.projects.map((project) => project.name)).toEqual(['Billing', 'Platform']);
    const states = linearWorkflowStateListSchema.parse((await w.http.get(`${TEAMS}/${FAKE_LINEAR_TEAM.id}/states`).set(admin).expect(200)).body);
    expect(states.states).toEqual(FAKE_LINEAR_TEAM.states);
  });

  it('refuses the lookups to an agent who administers no product', async () => {
    expectProblem(await w.http.get(TEAMS).set(w.agent(w.ada)), 403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expectProblem(await w.http.get(`${TEAMS}/${FAKE_LINEAR_TEAM.id}/states`).set(w.agent(w.ada)), 403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED');
  });

  it('answers a rate limit of Linear as unavailable, and a missing connection as a conflict', async () => {
    linear.graphqlOutage = { status: 429, body: { errors: [{ message: 'Rate limit exceeded', extensions: { code: 'RATELIMITED' } }] }, headers: { 'retry-after': '30' } };
    expectProblem(await w.http.get(TEAMS).set(admin), 503, 'LINEAR_UNAVAILABLE');

    await w.http.delete('/v1/integrations/linear/connection').set(world.owner).expect(204);
    expectProblem(await w.http.get(TEAMS).set(admin), 409, 'LINEAR_NOT_CONNECTED');
  });
});
