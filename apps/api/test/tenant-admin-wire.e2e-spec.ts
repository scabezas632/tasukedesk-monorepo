import { beforeEach, describe, expect, it } from 'vitest';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { admin, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';
import { expectOk } from './support/result.js';

/**
 * The organization administrator is `tenantAdmin` inside Tasuke Desk (ADR-0030), but the wire keeps the name the clients already read: `platformAdmin`
 * (ADR-0017). Every read that says it — the agents list, an agent's detail and `GET /v1/me` — emits `platformAdmin` and never the internal name.
 */
describe('the tenant admin mark on the wire: platformAdmin, never tenantAdmin', () => {
  const w = ticketingWorld();
  let owner: Headers; // the world's `root`, marked as the tenant admin

  beforeEach(async () => {
    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));
    owner = w.agent(w.root);
  });

  const wireMark = (body: unknown): { platformAdmin: unknown; hasTenantAdmin: boolean } => {
    const record = body as Record<string, unknown>;
    return { platformAdmin: record['platformAdmin'], hasTenantAdmin: 'tenantAdmin' in record };
  };

  it.each([
    ['a tenant admin', () => w.root, true],
    ['a non-admin', () => w.ada, false],
  ] as const)('GET /v1/agents emits platformAdmin for %s', async (_, idOf, expected) => {
    const res = await w.as(w.http.get('/v1/agents'), owner).expect(200);
    const item = (res.body as { items: Array<{ id: string }> }).items.find((i) => i.id === idOf());
    expect(wireMark(item)).toEqual({ platformAdmin: expected, hasTenantAdmin: false });
  });

  it.each([
    ['a tenant admin', () => w.root, true],
    ['a non-admin', () => w.ada, false],
  ] as const)('GET /v1/agents/{id} emits platformAdmin for %s', async (_, idOf, expected) => {
    const res = await w.as(w.http.get(`/v1/agents/${idOf()}`), owner).expect(200);
    expect(wireMark(res.body)).toEqual({ platformAdmin: expected, hasTenantAdmin: false });
  });

  it.each([
    ['a tenant admin', () => w.root, true],
    ['a non-admin', () => w.ada, false],
  ] as const)('GET /v1/me emits platformAdmin for %s', async (_, idOf, expected) => {
    const res = await w.as(w.http.get('/v1/me'), w.agent(idOf())).expect(200);
    expect(wireMark(res.body)).toEqual({ platformAdmin: expected, hasTenantAdmin: false });
  });
});
