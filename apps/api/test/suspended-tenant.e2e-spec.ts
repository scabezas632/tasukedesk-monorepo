import { Logger } from '@nestjs/common';
import { problemDetailsSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DIRECTORY_COLLECTIONS } from '../src/shared/infrastructure/directory/directory.schema.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { twoTenantWorld } from './support/two-tenant-world.js';

/**
 * F17, Q4: a SUSPENDED organization keeps its data, and nobody works in it. Its agents, who proved who they are with a token Tasuke signed, learn why: 403
 * TENANT_SUSPENDED on every authenticated route. Its customers, its API keys and its monitoring tools get the generic 401 of any credential that does not work, so nobody
 * outside learns that the organization exists. A sign-in that names it is the generic 401 of an unknown organization (S9, Q17) and a refresh of one of its sessions the generic 401 of any
 * refused refresh: suspension is never told to anybody who has not proved to be its agent. The sessions are not revoked here: that is the operator's suspend action (S10).
 * B is suspended and then reactivated as the operator would (S10), straight in the directory; A, in the same cluster, never notices. Each test sets the status of B it
 * starts from, so none depends on what an earlier one left; B is ACTIVE again after every test, for the files that share the cluster.
 */
describe('a suspended organization (F17, Q4)', () => {
  const world = twoTenantWorld();
  const lines: string[] = [];

  const setStatusOfB = async (status: 'ACTIVE' | 'SUSPENDED'): Promise<void> => {
    await world.directory().collection(DIRECTORY_COLLECTIONS.tenants).updateOne({ _id: toBinary(world.b.tenantId) }, { $set: { status } });
  };
  const problemOf = (res: request.Response, status: number): Record<string, unknown> => {
    expect([res.status, res.headers['content-type']]).toEqual([status, expect.stringMatching(/^application\/problem\+json/)]);
    return problemDetailsSchema.parse(res.body);
  };

  beforeEach(() => {
    lines.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(record);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await setStatusOfB('ACTIVE');
  });

  it.each([
    ['GET', '/v1/me'],
    ['GET', '/v1/products'],
    ['GET', '/v1/agents'],
  ] as const)('answers its agents %s %s with 403 TENANT_SUSPENDED, no challenge, and reads nothing of it', async (method, path) => {
    await setStatusOfB('SUSPENDED');
    const before = await world.snapshotOf(world.b.tenantId);
    const res = await world.b.http[method === 'GET' ? 'get' : 'post'](path).set(world.b.boss);
    expect(problemOf(res, 403)).toMatchObject({ code: 'TENANT_SUSPENDED', title: 'Tenant suspended', type: expect.stringMatching(/\/tenant-suspended$/) });
    expect(res.headers['www-authenticate']).toBeUndefined();
    expect(lines).toContain('agent_auth_refused reason=TENANT_SUSPENDED');
    expect(await world.snapshotOf(world.b.tenantId)).toEqual(before);
  });

  it('answers its customers with the generic 401 of any customer credential that does not work', async () => {
    await setStatusOfB('SUSPENDED');
    const res = await world.b.http.get('/v1/me/tickets').set(await world.b.customer());
    const problem = problemOf(res, 401);
    expect(problem).toMatchObject({ code: 'CUSTOMER_AUTHENTICATION_FAILED' });
    expect(JSON.stringify(problem)).not.toMatch(/suspend/i);
  });

  it('answers its API keys with the generic 401 of any key that does not work', async () => {
    await setStatusOfB('SUSPENDED');
    const res = await world.b.http.post('/v1/tickets').set(world.b.service).send({ body: 'Beta body', requester: { email: 'beta@customer.example.com' } });
    const problem = problemOf(res, 401);
    expect(problem).toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(JSON.stringify(problem)).not.toMatch(/suspend/i);
  });

  it('answers its monitoring tools with the generic 401 of any key that does not work, and takes their signals again once it is ACTIVE', async () => {
    const send = () => world.b.http.post('/v1/monitoring/signals').set('X-Monitoring-Key', world.b.monitoringKey).send({ externalId: 'a', signal: 'fired', services: ['s'] });
    await setStatusOfB('SUSPENDED');
    const res = await send();
    const problem = problemOf(res, 401);
    expect(problem).toMatchObject({ code: 'AUTHENTICATION_FAILED', title: 'Authentication failed', detail: 'Authentication failed' });
    expect(res.headers['www-authenticate']).toBe('MonitoringKey');
    await setStatusOfB('ACTIVE');
    await send().expect(202);
    // The scheduler (every 2 s) tells the publishers of it: left to arrive later, it would land between the two snapshots of another test.
    await vi.waitFor(async () => expect((await world.snapshotOf(world.b.tenantId))['agent_notifications']).toHaveLength(1), { timeout: 20_000, interval: 100 });
  });

  it('refuses a refresh of one of its sessions with the generic 401, says why only in the log, and keeps the session', async () => {
    await setStatusOfB('SUSPENDED');
    const sessions = (): Promise<number> => world.directory().collection(DIRECTORY_COLLECTIONS.agentSessions).countDocuments({ tenantId: toBinary(world.b.tenantId), revokedAt: null });
    const open = await sessions();
    expect(problemOf(await world.b.http.post('/v1/auth/sessions/refresh').send({ refreshToken: world.b.refreshToken }), 401)).toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(lines).toContain('session_refresh_failed reason=TENANT_SUSPENDED');
    expect(await sessions()).toBe(open);
  });

  it('answers the widget preflight from an origin only its products allow without CORS headers, as for any origin nobody allows (F84)', async () => {
    const preflight = () =>
      world.b.http.options('/v1/me/tickets').set('Origin', 'https://app.b.example.com').set('Access-Control-Request-Method', 'GET').set('Access-Control-Request-Headers', 'authorization,product-key');
    await setStatusOfB('SUSPENDED');
    const refused = await preflight();
    expect([refused.headers['access-control-allow-origin'], refused.headers['access-control-allow-methods']]).toEqual([undefined, undefined]);
    expect(refused.headers['vary']).toMatch(/Origin/);
    await setStatusOfB('ACTIVE');
    expect((await preflight().expect(204)).headers['access-control-allow-origin']).toBe('https://app.b.example.com');
  });

  it('keeps every piece of its data, and lets its agents back in once it is ACTIVE again', async () => {
    await setStatusOfB('SUSPENDED');
    const before = await world.snapshotOf(world.b.tenantId);
    await world.b.http.get('/v1/me').set(world.b.boss).expect(403);
    await setStatusOfB('ACTIVE');
    await world.b.http.get('/v1/me').set(world.b.boss).expect(200);
    expect(await world.snapshotOf(world.b.tenantId)).toEqual(before);
  });

  it('changes nothing for another organization of the installation', async () => {
    await setStatusOfB('SUSPENDED');
    await world.a.http.get('/v1/me').set(world.a.boss).expect(200);
    await world.a.http.get('/v1/me/tickets').set(await world.a.customer()).expect(200);
  });
});
