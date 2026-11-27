import { randomBytes } from 'node:crypto';
import { linearAuthorizationSchema, linearProductLinkStateSchema, linearProjectListSchema, linearTeamListSchema, linearWorkflowStateListSchema, problemDetailsSchema, statusCatalogSchema } from '@tasuke/contracts';
import type { ConfigureLinearProductLinkRequest } from '@tasuke/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { FAKE_LINEAR_TEAM, FakeLinear } from './fakes/fake-linear-server.js';
import type { TestAppOptions } from './support/app.js';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

const CLIENT = { clientId: 'tasuke-linear-client', clientSecret: 'tasuke-linear-secret' };
const TEAMS = '/v1/integrations/linear/teams';
const [TODO, IN_PROGRESS, DONE] = FAKE_LINEAR_TEAM.states.map((state) => state.id) as [string, string, string];
const PLATFORM = present(FAKE_LINEAR_TEAM.projects[0]?.id, 'the fake team has a project');

/** A fixture the test needs: a missing one fails here, by name, instead of turning into a misleading answer later. */
function present<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`Test setup: expected ${what}`);
  return value;
}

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
    linear.graphqlOverride = undefined;
    linear.graphqlRaw = undefined;
    linear.graphqlCutOff = false;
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

  it('answers no projects and no states, without asking Linear, for a team id the route takes but that is no Linear id', async () => {
    linear.graphqlRequests.length = 0;
    const longId = 'a'.repeat(65);

    expect(linearProjectListSchema.parse((await w.http.get(`${TEAMS}/${longId}/projects`).set(admin).expect(200)).body)).toEqual({ projects: [] });
    expect(linearWorkflowStateListSchema.parse((await w.http.get(`${TEAMS}/${longId}/states`).set(admin).expect(200)).body)).toEqual({ states: [] });
    expect(linear.graphqlRequests).toEqual([]);
  });

  /** The ids of product A's statuses by category: the status tables point at concrete statuses. */
  const statusesOfA = async (): Promise<{ readonly open: string; readonly solved: string }> => {
    const catalog = statusCatalogSchema.parse((await w.http.get(`/v1/products/${w.productA}/statuses`).set(admin).expect(200)).body);
    const of = (category: string): string => present(catalog.statuses.find((status) => status.category === category && !status.archived)?.id, `an active ${category} status of product A`);
    return { open: of('OPEN'), solved: of('SOLVED') };
  };
  const linkOf = (productId: string): string => `/v1/products/${productId}/linear`;

  it('links product A to a team, reads it, changes it and unlinks it, recording ids and switches only', async () => {
    const { open, solved } = await statusesOfA();
    expect(linearProductLinkStateSchema.parse((await w.http.get(linkOf(w.productA)).set(admin).expect(200)).body)).toEqual({ linked: false, link: null });
    const request: ConfigureLinearProductLinkRequest = {
      teamId: FAKE_LINEAR_TEAM.id,
      projectId: PLATFORM,
      commentMode: 'INTERNAL_NOTE',
      content: { publicMessages: false, internalNotes: false },
      statusesFromLinear: [{ linearStateId: IN_PROGRESS, statusId: open }, { linearStateId: DONE, statusId: solved }],
      statusesToLinear: [{ statusId: solved, linearStateId: DONE }],
    };

    const linked = linearProductLinkStateSchema.parse((await w.http.put(linkOf(w.productA)).set(admin).send(request).expect(200)).body);
    expect(linked.link).toMatchObject({ workspaceId: linear.workspace.id, workspaceMismatch: false, team: { id: FAKE_LINEAR_TEAM.id, name: 'Engineering', key: 'ENG' }, project: { id: PLATFORM, name: 'Platform' }, commentMode: 'INTERNAL_NOTE' });
    const read = await w.http.get(linkOf(w.productA)).set(admin).expect(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(linearProductLinkStateSchema.parse(read.body)).toEqual(linked);

    const changed = linearProductLinkStateSchema.parse(
      (await w.http.put(linkOf(w.productA)).set(admin).send({ ...request, projectId: null, commentMode: 'PUBLIC_REPLY', content: { publicMessages: true, internalNotes: false }, statusesToLinear: [{ statusId: open, linearStateId: TODO }] }).expect(200)).body,
    );
    expect(changed.link).toMatchObject({ project: null, commentMode: 'PUBLIC_REPLY', content: { publicMessages: true, internalNotes: false }, statusesToLinear: [{ statusId: open, linearStateId: TODO }] });
    expect(await w.connection.collection('linear_product_links').countDocuments()).toBe(1);

    await w.http.delete(linkOf(w.productA)).set(admin).expect(204);
    await w.http.delete(linkOf(w.productA)).set(admin).expect(204);
    expect(linearProductLinkStateSchema.parse((await w.http.get(linkOf(w.productA)).set(admin).expect(200)).body).linked).toBe(false);

    const events = await w.connection.collection('outbox').find({ type: /^linear\.product-/ }).sort({ occurredAt: 1, _id: 1 }).toArray();
    expect(events.map((event) => event['type'] as unknown)).toEqual(['linear.product-linked', 'linear.product-link-changed', 'linear.product-unlinked']);
    expect(events[1]?.['payload']).toEqual({
      linkId: expect.any(String) as unknown,
      productId: w.productA,
      workspaceId: linear.workspace.id,
      linearTeamId: FAKE_LINEAR_TEAM.id,
      linearProjectId: null,
      commentMode: 'PUBLIC_REPLY',
      publicMessages: true,
      internalNotes: false,
    });
    expect(JSON.stringify(events)).not.toMatch(/Engineering|Platform/);
  });

  const minimal: ConfigureLinearProductLinkRequest = { teamId: FAKE_LINEAR_TEAM.id, projectId: null, commentMode: 'INTERNAL_NOTE', content: { publicMessages: false, internalNotes: false }, statusesFromLinear: [], statusesToLinear: [] };

  it('writes nothing and records nothing when the same settings are sent again', async () => {
    const { solved } = await statusesOfA();
    const request: ConfigureLinearProductLinkRequest = { ...minimal, projectId: PLATFORM, statusesFromLinear: [{ linearStateId: DONE, statusId: solved }] };
    const first = linearProductLinkStateSchema.parse((await w.http.put(linkOf(w.productA)).set(admin).send(request).expect(200)).body);
    const stored = await w.connection.collection('linear_product_links').findOne({});

    const again = linearProductLinkStateSchema.parse((await w.http.put(linkOf(w.productA)).set(admin).send({ ...request, statusesFromLinear: [{ linearStateId: DONE, statusId: solved.toUpperCase() }] }).expect(200)).body);

    expect(again).toEqual(first);
    expect(await w.connection.collection('linear_product_links').findOne({})).toEqual(stored);
    expect(await w.connection.collection('outbox').countDocuments({ type: /^linear\.product-/ })).toBe(1);
  });

  it('answers a product the organization does not have as not found, writing nothing', async () => {
    const adminOfB = await world.productAdminOf(w.productB);
    await w.connection.collection('products').deleteOne({ _id: toBinary(w.productB) });

    expectProblem(await w.http.get(linkOf(w.productB)).set(adminOfB), 404, 'PRODUCT_NOT_FOUND');
    expectProblem(await w.http.put(linkOf(w.productB)).set(adminOfB).send(minimal), 404, 'PRODUCT_NOT_FOUND');
    expect(await w.connection.collection('linear_product_links').countDocuments()).toBe(0);
  });

  it('answers why the link cannot be checked against Linear, writing nothing', async () => {
    linear.graphqlOutage = { status: 503, headers: { 'retry-after': '30' } };
    expectProblem(await w.http.put(linkOf(w.productA)).set(admin).send(minimal), 503, 'LINEAR_UNAVAILABLE');

    linear.graphqlOutage = undefined;
    linear.graphqlOverride = { errors: [{ message: 'Cannot query field', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }] };
    expectProblem(await w.http.put(linkOf(w.productA)).set(admin).send(minimal), 502, 'LINEAR_UNEXPECTED_RESPONSE');

    linear.graphqlOverride = undefined;
    linear.revokeAllAccessTokens();
    expectProblem(await w.http.put(linkOf(w.productA)).set(admin).send(minimal), 409, 'LINEAR_CONNECTION_REVOKED');

    await w.http.delete('/v1/integrations/linear/connection').set(world.owner).expect(204);
    expectProblem(await w.http.put(linkOf(w.productA)).set(admin).send(minimal), 409, 'LINEAR_NOT_CONNECTED');
    expect(await w.connection.collection('linear_product_links').countDocuments()).toBe(0);
    expect(await w.connection.collection('outbox').countDocuments({ type: /^linear\.product-/ })).toBe(0);
  });

  it('refuses everybody who does not administer product A, writing nothing', async () => {
    const request: ConfigureLinearProductLinkRequest = { teamId: FAKE_LINEAR_TEAM.id, projectId: null, commentMode: 'INTERNAL_NOTE', content: { publicMessages: false, internalNotes: false }, statusesFromLinear: [], statusesToLinear: [] };

    const outsiders = await world.notAdminsOfA();
    expect(outsiders.length).toBeGreaterThan(0);
    for (const outsider of outsiders) {
      expectProblem(await w.http.get(linkOf(w.productA)).set(outsider), 403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expectProblem(await w.http.put(linkOf(w.productA)).set(outsider).send(request), 403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expectProblem(await w.http.delete(linkOf(w.productA)).set(outsider), 403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    }
    expect(await w.connection.collection('linear_product_links').countDocuments()).toBe(0);
  });

  it('refuses a workflow state of another team, a status of another product and a malformed body', async () => {
    const { solved } = await statusesOfA();
    linear.teams = [FAKE_LINEAR_TEAM, { id: '5d1e0c4a-1b2c-4d3e-8f4a-5b6c7d8e9f77', name: 'Design', key: 'DES', projects: [], states: [{ id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e77', name: 'Review', type: 'started', position: 1 }] }];
    const request: ConfigureLinearProductLinkRequest = { teamId: FAKE_LINEAR_TEAM.id, projectId: null, commentMode: 'INTERNAL_NOTE', content: { publicMessages: false, internalNotes: false }, statusesFromLinear: [], statusesToLinear: [] };

    const foreignState = await w.http.put(linkOf(w.productA)).set(admin).send({ ...request, statusesFromLinear: [{ linearStateId: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e77', statusId: solved }] });
    expectProblem(foreignState, 422, 'LINEAR_PRODUCT_LINK_INVALID');
    expect(problemDetailsSchema.parse(foreignState.body).detail).toContain('STATE_NOT_IN_TEAM');

    const otherCatalog = statusCatalogSchema.parse((await w.http.get(`/v1/products/${w.productB}/statuses`).set(await world.productAdminOf(w.productB)).expect(200)).body);
    const foreignStatus = await w.http.put(linkOf(w.productA)).set(admin).send({ ...request, statusesToLinear: [{ statusId: otherCatalog.defaultNewStatusId, linearStateId: TODO }] });
    expectProblem(foreignStatus, 422, 'LINEAR_PRODUCT_LINK_INVALID');

    expectProblem(await w.http.put(linkOf(w.productA)).set(admin).send({ ...request, commentMode: 'SHOUT' }), 422, 'VALIDATION_FAILED');
    expect(await w.connection.collection('linear_product_links').countDocuments()).toBe(0);
  });

  it('refuses a state or a status mapped twice in its table as a validation error, before asking Linear', async () => {
    const { open, solved } = await statusesOfA();
    const request: ConfigureLinearProductLinkRequest = { teamId: FAKE_LINEAR_TEAM.id, projectId: null, commentMode: 'INTERNAL_NOTE', content: { publicMessages: false, internalNotes: false }, statusesFromLinear: [], statusesToLinear: [] };
    linear.graphqlRequests.length = 0;

    expectProblem(await w.http.put(linkOf(w.productA)).set(admin).send({ ...request, statusesFromLinear: [{ linearStateId: DONE, statusId: open }, { linearStateId: DONE, statusId: solved }] }), 422, 'VALIDATION_FAILED');
    expectProblem(await w.http.put(linkOf(w.productA)).set(admin).send({ ...request, statusesToLinear: [{ statusId: open, linearStateId: TODO }, { statusId: open.toUpperCase(), linearStateId: DONE }] }), 422, 'VALIDATION_FAILED');
    expect(linear.graphqlRequests).toEqual([]);
    expect(await w.connection.collection('linear_product_links').countDocuments()).toBe(0);
  });

  it('answers a list of the workspace longer than one lookup reads as too large, and still links a team past it', async () => {
    const many = Array.from({ length: 5_000 }, (_, n) => ({ id: `0a0b0c0d-0000-4000-8000-${String(n).padStart(12, '0')}`, name: `Team ${n}`, key: `T${n}`, projects: [], states: [] }));
    linear.teams = [...many, FAKE_LINEAR_TEAM];

    expectProblem(await w.http.get(TEAMS).set(admin), 502, 'LINEAR_LOOKUP_TOO_LARGE');
    const request: ConfigureLinearProductLinkRequest = { teamId: FAKE_LINEAR_TEAM.id, projectId: PLATFORM, commentMode: 'INTERNAL_NOTE', content: { publicMessages: false, internalNotes: false }, statusesFromLinear: [], statusesToLinear: [] };
    expect(linearProductLinkStateSchema.parse((await w.http.put(linkOf(w.productA)).set(admin).send(request).expect(200)).body).link?.team.id).toBe(FAKE_LINEAR_TEAM.id);
  });

  it('flags a link to another workspace than the current connection, and saving it again moves it to the current one', async () => {
    const request: ConfigureLinearProductLinkRequest = { teamId: FAKE_LINEAR_TEAM.id, projectId: null, commentMode: 'INTERNAL_NOTE', content: { publicMessages: false, internalNotes: false }, statusesFromLinear: [], statusesToLinear: [] };
    await w.http.put(linkOf(w.productA)).set(admin).send(request).expect(200);
    const other = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e99';
    await w.connection.collection('linear_connections').updateMany({}, { $set: { 'workspace.id': other } });

    expect(linearProductLinkStateSchema.parse((await w.http.get(linkOf(w.productA)).set(admin).expect(200)).body).link).toMatchObject({ workspaceId: linear.workspace.id, workspaceMismatch: true });

    // The fake's tokens answer the workspace it was connected with; the stored connection now names the other one, so the saved link takes that id.
    const saved = linearProductLinkStateSchema.parse((await w.http.put(linkOf(w.productA)).set(admin).send(request).expect(200)).body);
    expect(saved.link).toMatchObject({ workspaceId: other, workspaceMismatch: false });
    expect(linearProductLinkStateSchema.parse((await w.http.get(linkOf(w.productA)).set(admin).expect(200)).body).link?.workspaceMismatch).toBe(false);
  });
});
