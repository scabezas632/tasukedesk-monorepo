import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { NO_MCP_CONTENT } from '../../../shared/kernel/mcp-content.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import type { McpContentDelegation } from '../ports/mcp-content-delegation.js';
import { ConfigureProductMcpContent, GetProductMcpContent, ProductMcpContentSwitch } from '../product-mcp-content.js';
import { ProductMcpContentPolicy } from '../product-mcp-content.policy.js';

const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADA = '00000000-0000-7000-8000-00000000ad02';
const NOTES = { ...NO_MCP_CONTENT, internalNotes: true };

const member = (productId: string, role: ProductRole | null, tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds: [],
});

/** The organization's delegation flag (installation), as the products context reads it. */
class FakeDelegation implements McpContentDelegation {
  constructor(public on = false) {}
  productAdminsMayConfigure(): Promise<boolean> {
    return Promise.resolve(this.on);
  }
}

describe('the MCP content switches of a product (ADR-0104 §7): ConfigureProductMcpContent, GetProductMcpContent and the switch the MCP side reads', () => {
  let products: InMemoryProductRepository;
  let delegation: FakeDelegation;
  let configure: ConfigureProductMcpContent;
  let get: GetProductMcpContent;
  let productId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    delegation = new FakeDelegation();
    const policy = new ProductMcpContentPolicy();
    configure = new ConfigureProductMcpContent(products, policy, delegation, new InMemoryUnitOfWork(), contexts);
    get = new GetProductMcpContent(products, policy, delegation);
    const product = expectOk(Product.create({ name: 'TI', prefix: 'TI', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    products.outbox.length = 0;
  });

  it('is off, kind by kind, until somebody turns a kind on', async () => {
    expect(expectOk(await get.execute({ actor: member(productId, null, true), productId }))).toEqual({ ...NO_MCP_CONTENT, mayConfigure: true });
  });

  it('lets a TENANT_ADMIN turn the kinds on in any product, without a membership (the ADR-0026 exception of this policy only), recording the flags', async () => {
    expectOk(await configure.execute({ actor: member(productId, null, true), productId: productId.toUpperCase(), content: NOTES, correlationId: 'corr-1' }));

    expect((await products.findById(productId)).unwrap().mcpContent).toEqual(NOTES);
    expect(products.outbox.map((e) => [e.type, e.payload, e.correlationId])).toEqual([['products.mcp-content-configured', { productId, ...NOTES }, 'corr-1']]);
  });

  it('turns attachments (ADR-0157 §1) on with the same policy as the other kinds: a TENANT_ADMIN without a membership, a PRODUCT_ADMIN only while the single delegation is on', async () => {
    const attachments = { ...NO_MCP_CONTENT, attachments: true };
    expectErr(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, content: attachments }), ProductAdministrationNotAllowedError);
    expectOk(await configure.execute({ actor: member(productId, null, true), productId, content: attachments }));
    expect(await new ProductMcpContentSwitch(products).contentOf(productId)).toEqual(attachments);
    expect(products.outbox.map((e) => e.payload)).toEqual([{ productId, ...attachments }]);

    delegation.on = true;
    expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, content: NOTES }));
    expect(expectOk(await get.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId }))).toEqual({ ...NOTES, mayConfigure: true });
  });

  it('writes nothing when the flags do not change', async () => {
    expectOk(await configure.execute({ actor: member(productId, null, true), productId, content: NO_MCP_CONTENT }));
    expect(products.outbox).toEqual([]);
    expect((await products.findById(productId)).unwrap().version).toBe(1);
  });

  it('lets a PRODUCT_ADMIN of the product change them only while the organization delegates it', async () => {
    const admin = member(productId, 'PRODUCT_ADMIN');
    expect(expectErr(await configure.execute({ actor: admin, productId, content: NOTES }), ProductAdministrationNotAllowedError).required).toBe('TENANT_ADMIN');
    expect(expectOk(await get.execute({ actor: admin, productId })).mayConfigure).toBe(false);

    delegation.on = true;
    expectOk(await configure.execute({ actor: admin, productId, content: NOTES }));
    expect(expectOk(await get.execute({ actor: admin, productId }))).toEqual({ ...NOTES, mayConfigure: true });
  });

  it('leaves the switches a delegated PRODUCT_ADMIN turned on as they are when the delegation is withdrawn: only who may change them changes', async () => {
    delegation.on = true;
    expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, content: NOTES }));
    delegation.on = false;

    expect(expectOk(await get.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId }))).toEqual({ ...NOTES, mayConfigure: false });
    expectErr(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, content: NO_MCP_CONTENT }), ProductAdministrationNotAllowedError);
    expect((await products.findById(productId)).unwrap().mcpContent).toEqual(NOTES);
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
    expectErr(await configure.execute({ actor: actorOf(productId), productId, content: NOTES }), ProductAdministrationNotAllowedError);
    expectErr(await get.execute({ actor: actorOf(productId), productId }), ProductAdministrationNotAllowedError);
    expect(products.outbox).toEqual([]);
  });

  it('answers PRODUCT_NOT_FOUND to a TENANT_ADMIN for a product that does not exist, or an id that is not one', async () => {
    expectErr(await configure.execute({ actor: member(GHOST, null, true), productId: GHOST, content: NOTES }), ProductNotFoundError);
    expectErr(await get.execute({ actor: member(GHOST, null, true), productId: 'not-an-id' }), ProductNotFoundError);
  });

  it('tells the MCP side which kinds a product turned on, none for a product that does not exist', async () => {
    const switches = new ProductMcpContentSwitch(products);
    expect(await switches.contentOf(productId)).toEqual(NO_MCP_CONTENT);
    expectOk(await configure.execute({ actor: member(productId, null, true), productId, content: NOTES }));
    expect(await switches.contentOf(productId)).toEqual(NOTES);
    expect(await switches.contentOf(GHOST)).toEqual(NO_MCP_CONTENT);
  });
});
