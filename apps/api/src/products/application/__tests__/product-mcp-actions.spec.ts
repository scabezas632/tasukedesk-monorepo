import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { MCP_ACTIONS, NO_MCP_ACTIONS, mcpActionsOf } from '../../../shared/kernel/mcp-actions.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import type { McpActionsDelegation } from '../ports/mcp-actions-delegation.js';
import { ConfigureProductMcpActions, GetProductMcpActions, ProductMcpActionsSwitch } from '../product-mcp-actions.js';
import { ProductMcpContentPolicy } from '../product-mcp-content.policy.js';

const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADA = '00000000-0000-7000-8000-00000000ad02';
const REPLY = mcpActionsOf({ reply: true });

const member = (productId: string, role: ProductRole | null, tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds: [],
});

/** The organization's delegation flag (installation), as the products context reads it. */
class FakeDelegation implements McpActionsDelegation {
  constructor(public on = false) {}
  productAdminsMayConfigure(): Promise<boolean> {
    return Promise.resolve(this.on);
  }
}

describe('the MCP actions switch of a product (ADR-0153 §5): ConfigureProductMcpActions, GetProductMcpActions and the switch the MCP side reads', () => {
  let products: InMemoryProductRepository;
  let delegation: FakeDelegation;
  let configure: ConfigureProductMcpActions;
  let get: GetProductMcpActions;
  let productId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    delegation = new FakeDelegation();
    const policy = new ProductMcpContentPolicy();
    configure = new ConfigureProductMcpActions(products, policy, delegation, new InMemoryUnitOfWork(), contexts);
    get = new GetProductMcpActions(products, policy, delegation);
    const product = expectOk(Product.create({ name: 'TI', prefix: 'TI', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    products.outbox.length = 0;
  });

  it('is off until somebody turns it on', async () => {
    expect(expectOk(await get.execute({ actor: member(productId, null, true), productId }))).toEqual({ ...NO_MCP_ACTIONS, mayConfigure: true });
  });

  it('lets a TENANT_ADMIN turn it on in any product, without a membership (the ADR-0026 exception of this policy only), recording the flags', async () => {
    expectOk(await configure.execute({ actor: member(productId, null, true), productId: productId.toUpperCase(), actions: REPLY, correlationId: 'corr-1' }));

    expect((await products.findById(productId)).unwrap().mcpActions).toEqual(REPLY);
    expect(products.outbox.map((e) => [e.type, e.payload, e.correlationId])).toEqual([['products.mcp-actions-configured', { productId, ...REPLY }, 'corr-1']]);
  });

  it('writes nothing when the flags do not change', async () => {
    expectOk(await configure.execute({ actor: member(productId, null, true), productId, actions: NO_MCP_ACTIONS }));
    expect(products.outbox).toEqual([]);
    expect((await products.findById(productId)).unwrap().version).toBe(1);
  });

  it('lets a PRODUCT_ADMIN of the product change them only while the organization delegates it', async () => {
    const admin = member(productId, 'PRODUCT_ADMIN');
    expect(expectErr(await configure.execute({ actor: admin, productId, actions: REPLY }), ProductAdministrationNotAllowedError).required).toBe('TENANT_ADMIN');
    expect(expectOk(await get.execute({ actor: admin, productId })).mayConfigure).toBe(false);

    delegation.on = true;
    expectOk(await configure.execute({ actor: admin, productId, actions: REPLY }));
    expect(expectOk(await get.execute({ actor: admin, productId }))).toEqual({ ...REPLY, mayConfigure: true });
  });

  it('leaves the switches a delegated PRODUCT_ADMIN turned on as they are when the delegation is withdrawn: only who may change them changes', async () => {
    delegation.on = true;
    expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, actions: REPLY }));
    delegation.on = false;

    expect(expectOk(await get.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId }))).toEqual({ ...REPLY, mayConfigure: false });
    expectErr(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, actions: NO_MCP_ACTIONS }), ProductAdministrationNotAllowedError);
    expect((await products.findById(productId)).unwrap().mcpActions).toEqual(REPLY);
  });

  it.each<[string, (productId: string) => ActorRef]>([
    ['a SUPERVISOR', (id) => member(id, 'SUPERVISOR')],
    ['an AGENT', (id) => member(id, 'AGENT')],
    ['a PRODUCT_ADMIN of another product', () => member(OTHER_PRODUCT, 'PRODUCT_ADMIN')],
    ['an agent without a role', (id) => member(id, null)],
    ['a contact', (id) => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, productId: id, contactId: '00000000-0000-7000-8000-00000000c001' }) as ActorRef],
    ['a service', (id) => ({ type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: id, apiKeyId: '00000000-0000-7000-8000-0000000000a1', scopes: ['tickets:read'] })],
  ])('refuses %s even with the delegation on: nothing changes and it may not read them', async (_, actorOf) => {
    delegation.on = true;
    expectErr(await configure.execute({ actor: actorOf(productId), productId, actions: REPLY }), ProductAdministrationNotAllowedError);
    expectErr(await get.execute({ actor: actorOf(productId), productId }), ProductAdministrationNotAllowedError);
    expect(products.outbox).toEqual([]);
  });

  it('answers PRODUCT_NOT_FOUND to a TENANT_ADMIN for a product that does not exist, or an id that is not one', async () => {
    expectErr(await configure.execute({ actor: member(GHOST, null, true), productId: GHOST, actions: REPLY }), ProductNotFoundError);
    expectErr(await get.execute({ actor: member(GHOST, null, true), productId: 'not-an-id' }), ProductNotFoundError);
  });

  it('tells the MCP side whether a product lets clients reply, never for a product that does not exist, and which of several products do', async () => {
    const switches = new ProductMcpActionsSwitch(products);
    expect(await switches.actionsOf(productId)).toEqual(NO_MCP_ACTIONS);
    expect(await switches.replyAllowed(productId)).toBe(false);
    expectOk(await configure.execute({ actor: member(productId, null, true), productId, actions: REPLY }));
    expect(await switches.actionsOf(productId)).toEqual(REPLY);
    expect(await switches.replyAllowed(productId)).toBe(true);
    expect(await switches.replyAllowed(GHOST)).toBe(false);
    expect(await switches.replyAllowed('not-an-id')).toBe(false);
    expect(await switches.productsAllowingReply([GHOST, productId])).toEqual([productId]);
  });

  it('turns each group of ADR-0156 §8 on with the same policy, recording the five switches, and reads them back', async () => {
    const all = mcpActionsOf({ reply: true, editTicket: true, internalNote: true, escalate: true, linearIssue: true });
    expectOk(await configure.execute({ actor: member(productId, null, true), productId, actions: mcpActionsOf({ editTicket: true, linearIssue: true }), correlationId: 'corr-2' }));
    expect(products.outbox.map((e) => [e.type, e.payload])).toEqual([['products.mcp-actions-configured', { productId, reply: false, editTicket: true, internalNote: false, escalate: false, linearIssue: true }]]);
    expect(expectOk(await get.execute({ actor: member(productId, null, true), productId }))).toEqual({ reply: false, editTicket: true, internalNote: false, escalate: false, linearIssue: true, mayConfigure: true });
    expectOk(await configure.execute({ actor: member(productId, null, true), productId, actions: all }));
    expect((await products.findById(productId)).unwrap().mcpActions).toEqual(all);
  });

  it('lets a delegated PRODUCT_ADMIN turn the four groups on, with the delegation of the actions and none other, and refuses them without it', async () => {
    const admin = member(productId, 'PRODUCT_ADMIN');
    const groups = mcpActionsOf({ editTicket: true, internalNote: true, escalate: true, linearIssue: true });
    expectErr(await configure.execute({ actor: admin, productId, actions: groups }), ProductAdministrationNotAllowedError);
    delegation.on = true;
    expectOk(await configure.execute({ actor: admin, productId, actions: groups }));
    expect((await products.findById(productId)).unwrap().mcpActions).toEqual(groups);
  });

  it.each(MCP_ACTIONS)('tells the MCP side whether a product lets clients do %s, apart from the others, never for a product that does not exist', async (action) => {
    const switches = new ProductMcpActionsSwitch(products);
    expect(await switches.allowed(productId, action)).toBe(false);
    expectOk(await configure.execute({ actor: member(productId, null, true), productId, actions: mcpActionsOf({ [action]: true }) }));
    expect(await switches.allowed(productId, action)).toBe(true);
    for (const other of MCP_ACTIONS.filter((candidate) => candidate !== action)) expect(await switches.allowed(productId, other)).toBe(false);
    expect(await switches.allowed(GHOST, action)).toBe(false);
    expect(await switches.allowed('not-an-id', action)).toBe(false);
    expect(await switches.productsAllowing(action, [GHOST, productId])).toEqual([productId]);
  });
});
