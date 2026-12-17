import { mcpContentDelegationSchema, productMcpContentSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

const OFF = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false } as const;

/**
 * ADR-0104 §7 through the real app: the MCP content switches of a product (`/v1/products/:productId/mcp-content`), changed by a TENANT_ADMIN in any product
 * without a membership or by its PRODUCT_ADMIN while the organization delegates it (`/v1/mcp-content-delegation`), every change audited with flags only.
 */
describe('the MCP content of products: /v1/products/:productId/mcp-content and /v1/mcp-content-delegation', () => {
  const world = configurationWorld();
  const { w } = world;
  const read = (who: Headers, id: string) => w.as(w.http.get(`/v1/products/${id}/mcp-content`), who);
  const configure = (who: Headers, id: string, body: unknown) => w.as(w.http.put(`/v1/products/${id}/mcp-content`), who).send(body as object);
  const delegation = (who: Headers) => w.as(w.http.get('/v1/mcp-content-delegation'), who);
  const delegate = (who: Headers, productAdminsMayConfigure: unknown) => w.as(w.http.put('/v1/mcp-content-delegation'), who).send({ productAdminsMayConfigure });

  it('is off for a product until the TENANT_ADMIN, without a membership, turns a kind on; audited with the flags, once', async () => {
    const first = await read(world.owner, w.productA).expect(200);
    expect(productMcpContentSchema.parse(first.body)).toEqual({ ...OFF, mayConfigure: true });
    // `mayConfigure` depends on the caller: the answer is never kept by a cache for another agent.
    expect(first.headers['cache-control']).toBe('no-store');

    await configure(world.owner, w.productA, { ...OFF, internalNotes: true }).expect(204);
    await configure(world.owner, w.productA, { ...OFF, internalNotes: true }).expect(204); // the same flags write nothing

    expect((await read(world.owner, w.productA).expect(200)).body).toEqual({ ...OFF, internalNotes: true, mayConfigure: true });
    const stored = await w.connection.collection('products').findOne({ _id: toBinary(w.productA) });
    expect(stored?.['mcpContent']).toEqual({ ...OFF, internalNotes: true });
    // The outbox keeps the flags; the audit trail keeps the flags too (ADR-0104 §7, decided 2026-11-25), with the actor.
    const events = await w.connection.collection('outbox').find({ type: 'products.mcp-content-configured' }).toArray();
    expect(events.map((e) => e['payload'] as unknown)).toEqual([{ productId: w.productA, ...OFF, internalNotes: true }]);
    await w.dispatcher.drain();
    const entries = (await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType === 'products.mcp-content-configured');
    expect(entries.map((e) => e.facts)).toEqual([{ productId: w.productA, ...OFF, internalNotes: true }]);
  });

  it('is the PRODUCT_ADMIN\'s to change only while the organization delegates it; withdrawing it leaves the switches as they are', async () => {
    const admin = await world.productAdminOf(w.productA);
    expect((await read(admin, w.productA).expect(200)).body).toEqual({ ...OFF, mayConfigure: false });
    expect(w.problem(await configure(admin, w.productA, { ...OFF, conversation: true }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');

    expect(mcpContentDelegationSchema.parse((await delegation(admin).expect(200)).body)).toEqual({ productAdminsMayConfigure: false, updatedAt: null });
    expect(w.problem(await delegate(admin, true).expect(403)).code).toBe('INSUFFICIENT_ROLE');
    const on = mcpContentDelegationSchema.parse((await delegate(world.owner, true).expect(200)).body);
    expect(on.productAdminsMayConfigure).toBe(true);
    expect(on.updatedAt).not.toBeNull();
    expect(mcpContentDelegationSchema.parse((await delegation(admin).expect(200)).body)).toEqual(on); // read back with the same instant

    await configure(admin, w.productA, { ...OFF, conversation: true }).expect(204);
    expect((await read(admin, w.productA).expect(200)).body).toEqual({ ...OFF, conversation: true, mayConfigure: true });

    await delegate(world.owner, false).expect(200);
    expect((await read(admin, w.productA).expect(200)).body).toEqual({ ...OFF, conversation: true, mayConfigure: false });
    expect(w.problem(await configure(admin, w.productA, OFF).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');

    const stored = await w.connection.collection('integration_settings').findOne({});
    expect(Object.keys(stored?.['mcpContentByProductAdmins'] as object).sort()).toEqual(['updatedAt', 'updatedBy', 'value']);
    expect((stored?.['mcpContentByProductAdmins'] as { updatedAt: Date }).updatedAt.toISOString()).toBe(mcpContentDelegationSchema.parse((await delegation(admin).expect(200)).body).updatedAt);
    await w.dispatcher.drain();
    const events = await w.connection.collection('outbox').find({ type: 'installation.mcp-content-delegation-configured' }).toArray();
    expect(events.map((e) => e['payload'] as unknown)).toEqual([{ productAdminsMayConfigure: true }, { productAdminsMayConfigure: false }]);
  });

  it('refuses everybody else, even with the delegation on: nothing changes and they may not read it', async () => {
    await delegate(world.owner, true).expect(200);
    const before = await w.connection.collection('products').findOne({ _id: toBinary(w.productA) });
    const others = [w.agent(w.ada), w.agent(w.sam), w.agent(w.bob), await world.agentWithoutRole()];
    for (const who of others) {
      expect(w.problem(await configure(who, w.productA, { ...OFF, ticketData: true }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await read(who, w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    }
    const adminOfB = await world.productAdminOf(w.productB);
    expect(w.problem(await configure(adminOfB, w.productA, { ...OFF, ticketData: true }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    // The whole product as it was, its version included: a refusal writes nothing, and the switches stay exactly the four flags off.
    const stored = await w.connection.collection('products').findOne({ _id: toBinary(w.productA) });
    expect(stored).not.toBeNull();
    expect(stored).toStrictEqual(before);
    expect(stored?.['mcpContent']).toStrictEqual(OFF);
    expect(await w.connection.collection('outbox').countDocuments({ type: 'products.mcp-content-configured' })).toBe(0);
  });

  it('lets only the organization administrator and product administrators read the delegation flag', async () => {
    for (const who of [w.agent(w.ada), w.agent(w.sam), w.agent(w.bob), await world.agentWithoutRole()]) {
      expect(w.problem(await delegation(who).expect(403)).code).toBe('INSUFFICIENT_ROLE');
      expect(w.problem(await delegate(who, true).expect(403)).code).toBe('INSUFFICIENT_ROLE');
    }
    await delegation(await world.productAdminOf(w.productB)).expect(200);
    expect(await w.connection.collection('outbox').countDocuments({ type: 'installation.mcp-content-delegation-configured' })).toBe(0);
  });

  it.each([
    ['a flag that is not a boolean', { ...OFF, conversation: 'yes' }],
    ['a missing kind', { conversation: true }],
    ['a kind that does not exist', { ...OFF, ticketNotes: true }],
  ])('refuses %s (422 VALIDATION_FAILED)', async (_, body) => {
    expect(w.problem(await configure(world.owner, w.productA, body).expect(422)).code).toBe('VALIDATION_FAILED');
  });

  it('still takes a request of before ADR-0157, with the four kinds, and leaves attachments off', async () => {
    const four = { conversation: true, internalNotes: true, escalationDialogue: true, ticketData: true };
    await configure(world.owner, w.productA, four).expect(204);
    expect((await read(world.owner, w.productA).expect(200)).body).toEqual({ ...four, attachments: false, mayConfigure: true });
  });

  it('answers 404 PRODUCT_NOT_FOUND to the TENANT_ADMIN for a product that does not exist', async () => {
    expect(w.problem(await configure(world.owner, '00000000-0000-7000-8000-0000000000ee', OFF).expect(404)).code).toBe('PRODUCT_NOT_FOUND');
  });

  it('refuses a delegation flag that is not a boolean, a customer token and no credentials', async () => {
    expect(w.problem(await delegate(world.owner, 'yes').expect(422)).code).toBe('VALIDATION_FAILED');
    await read(await w.customer(), w.productA).expect(401);
    await w.http.put(`/v1/products/${w.productA}/mcp-content`).send(OFF).expect(401);
    await w.http.get('/v1/mcp-content-delegation').expect(401);
  });
});
