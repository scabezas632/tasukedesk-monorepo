import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlaCompanyDirectory } from '../../../../test/fakes/fake-sla-company-directory.js';
import { InMemoryCompanySlaAssignments } from '../../../../test/in-memory/in-memory-company-sla-assignments.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import {
  DefaultSlaPolicyNotDeletableError,
  InvalidSlaPolicyNameError,
  ProductAdministrationNotAllowedError,
  ProductNotFoundError,
  SlaCompanyNotFoundError,
  SlaPolicyNameTakenError,
  SlaPolicyNotFoundError,
} from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { DEFAULT_CUSTOMER_SLA_TARGETS, DEFAULT_LEVEL_SLA_TARGETS } from '../../domain/product-sla.js';
import type { SlaPolicyTargets } from '../../domain/sla-policy.js';
import { AssignCompanySlaPolicy, GetCompanySlaPolicies, ListCompanySlaAssignments } from '../company-sla-policies.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductReadPolicy } from '../product-read.policy.js';
import { CreateSlaPolicy, DeleteSlaPolicy, ListSlaPolicies, SetDefaultSlaPolicy, UpdateSlaPolicy } from '../sla-policies.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const ACME = '00000000-0000-7000-8000-0000000000c1';
const GLOBEX = '00000000-0000-7000-8000-0000000000c2';
const INITECH = '00000000-0000-7000-8000-0000000000c3';
const GHOST = '00000000-0000-7000-8000-0000000000ee';

const agent = (memberships: readonly { productId: string; role: ProductRole }[], tenantAdmin = false): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin, memberships, teamIds: [] });
const member = (productId: string, role: ProductRole): ActorRef => agent([{ productId, role }]);
const DEFAULTS: SlaPolicyTargets = { customerTargets: DEFAULT_CUSTOMER_SLA_TARGETS, defaultLevelTargets: DEFAULT_LEVEL_SLA_TARGETS, levelTargets: [] };
const PREMIUM: SlaPolicyTargets = { ...DEFAULTS, customerTargets: { ...DEFAULT_CUSTOMER_SLA_TARGETS, URGENT: { firstResponseMinutes: 15, resolutionMinutes: 120 } } };

describe('the SLA policies of a product (ADR-0060)', () => {
  let products: InMemoryProductRepository;
  let assignments: InMemoryCompanySlaAssignments;
  let companies: FakeSlaCompanyDirectory;
  let productId: string;
  let otherProductId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const uow = new InMemoryUnitOfWork();
  const config = new ProductConfigurationPolicy();
  const reads = new ProductReadPolicy();
  let admin: ActorRef;

  const create = () => new CreateSlaPolicy(products, config, uow, contexts);
  const update = () => new UpdateSlaPolicy(products, config, uow, contexts);
  const remove = () => new DeleteSlaPolicy(products, config, uow, contexts);
  const setDefault = () => new SetDefaultSlaPolicy(products, config, uow, contexts);
  const list = () => new ListSlaPolicies(products, reads);
  const assign = () => new AssignCompanySlaPolicy(products, assignments, companies, config, uow, contexts);
  const listAssignments = () => new ListCompanySlaAssignments(products, assignments, companies, reads);
  const ofCompany = () => new GetCompanySlaPolicies(products, assignments, companies);

  const seedProduct = async (prefix: string, name: string): Promise<string> => {
    const product = expectOk(Product.create({ name, prefix, timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    return product.id;
  };
  const premium = async (): Promise<string> => expectOk(await create().execute({ actor: admin, productId, name: 'Premium', targets: PREMIUM })).policyId;

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    assignments = new InMemoryCompanySlaAssignments();
    companies = new FakeSlaCompanyDirectory();
    companies.companies.set(ACME, 'Acme').set(GLOBEX, 'Globex').set(INITECH, 'Initech');
    productId = await seedProduct('IBU', 'iBuilder');
    otherProductId = await seedProduct('FIN', 'Finance');
    products.outbox.length = 0;
    admin = member(productId, 'PRODUCT_ADMIN');
  });

  describe('CreateSlaPolicy, UpdateSlaPolicy, SetDefaultSlaPolicy, DeleteSlaPolicy and ListSlaPolicies', () => {
    it('lets the PRODUCT_ADMIN create, rename, mark default and delete policies; every member of the product reads them', async () => {
      const id = expectOk(await create().execute({ actor: admin, productId: productId.toUpperCase(), name: 'Premium', targets: PREMIUM, correlationId: 'corr-1' })).policyId;
      expectOk(await update().execute({ actor: admin, productId, policyId: id.toUpperCase(), name: 'Gold', targets: PREMIUM }));
      expectOk(await setDefault().execute({ actor: admin, productId, policyId: id }));
      expect(expectOk(await list().execute({ actor: member(productId, 'AGENT'), productId }))).toEqual({
        defaultPolicyId: id,
        policies: [
          { id: productId, name: 'Estándar', ...DEFAULTS },
          { id, name: 'Gold', ...PREMIUM },
        ],
      });
      expectOk(await remove().execute({ actor: admin, productId, policyId: productId }));
      expect(expectOk(await list().execute({ actor: admin, productId })).policies.map((p) => p.name)).toEqual(['Gold']);
      expect(products.outbox.map((e) => e.type)).toEqual(['products.sla-policy-created', 'products.sla-policy-updated', 'products.default-sla-policy-changed', 'products.sla-policy-deleted']);
      expect(products.outbox[0]?.correlationId).toBe('corr-1');
    });

    it.each<[string, (product: string, other: string) => ActorRef]>([
      ['an AGENT of the product', (product) => member(product, 'AGENT')],
      ['a SUPERVISOR of the product', (product) => member(product, 'SUPERVISOR')],
      ['a PRODUCT_ADMIN of another product', (_, other) => member(other, 'PRODUCT_ADMIN')],
      ['the tenant admin without a membership', () => agent([], true)],
    ])('refuses every write to %s, writing nothing', async (_, actorOf) => {
      const who = actorOf(productId, otherProductId);
      const id = await premium();
      products.outbox.length = 0;
      expectErr(await create().execute({ actor: who, productId, name: 'Gold', targets: PREMIUM }), ProductAdministrationNotAllowedError);
      expectErr(await update().execute({ actor: who, productId, policyId: id, name: 'Gold', targets: PREMIUM }), ProductAdministrationNotAllowedError);
      expectErr(await setDefault().execute({ actor: who, productId, policyId: id }), ProductAdministrationNotAllowedError);
      expectErr(await remove().execute({ actor: who, productId, policyId: id }), ProductAdministrationNotAllowedError);
      expectErr(await assign().execute({ actor: who, productId, companyId: ACME, policyId: id }), ProductAdministrationNotAllowedError);
      expect(products.outbox).toEqual([]);
    });

    it('is read by the members of the product only (and the tenant admin, as the SLA is)', async () => {
      expectErr(await list().execute({ actor: member(otherProductId, 'PRODUCT_ADMIN'), productId }), ProductAdministrationNotAllowedError);
      expectOk(await list().execute({ actor: agent([], true), productId }));
      expectErr(await listAssignments().execute({ actor: member(otherProductId, 'AGENT'), productId }), ProductAdministrationNotAllowedError);
    });

    it('answers the rules of the product as errors, writing nothing', async () => {
      expectErr(await create().execute({ actor: admin, productId, name: ' ', targets: PREMIUM }), InvalidSlaPolicyNameError);
      expectErr(await create().execute({ actor: admin, productId, name: 'estándar', targets: PREMIUM }), SlaPolicyNameTakenError);
      expectErr(await update().execute({ actor: admin, productId, policyId: GHOST, name: 'Gold', targets: PREMIUM }), SlaPolicyNotFoundError);
      expectErr(await update().execute({ actor: admin, productId, policyId: 'not-an-id', name: 'Gold', targets: PREMIUM }), SlaPolicyNotFoundError);
      expectErr(await remove().execute({ actor: admin, productId, policyId: productId }), DefaultSlaPolicyNotDeletableError);
      expectErr(await setDefault().execute({ actor: admin, productId, policyId: GHOST }), SlaPolicyNotFoundError);
      expectErr(await list().execute({ actor: agent([], true), productId: GHOST }), ProductNotFoundError);
      expect(products.outbox).toEqual([]);
    });
  });

  describe('AssignCompanySlaPolicy and ListCompanySlaAssignments (the «Empresas» tab)', () => {
    it('assigns companies of the organization to policies, replaces and clears an assignment, recording ids only', async () => {
      const id = await premium();
      products.outbox.length = 0;
      expectOk(await assign().execute({ actor: admin, productId, companyId: ACME.toUpperCase(), policyId: id.toUpperCase() }));
      expectOk(await assign().execute({ actor: admin, productId, companyId: GLOBEX, policyId: productId }));
      expectOk(await assign().execute({ actor: admin, productId, companyId: INITECH, policyId: id }));
      expectOk(await assign().execute({ actor: admin, productId, companyId: INITECH, policyId: null }));
      expect(products.outbox.map((e) => e.payload)).toEqual([
        { productId, companyId: ACME, policyId: id },
        { productId, companyId: GLOBEX, policyId: productId },
        { productId, companyId: INITECH, policyId: id },
        { productId, companyId: INITECH, policyId: null },
      ]);
      expect(expectOk(await listAssignments().execute({ actor: member(productId, 'AGENT'), productId }))).toEqual({
        items: [
          { companyId: GLOBEX, companyName: 'Globex', policyId: productId, policyName: 'Estándar' },
          { companyId: ACME, companyName: 'Acme', policyId: id, policyName: 'Premium' },
        ],
        nextCursor: null,
      });
    });

    it('is idempotent: the assignment a company already has, or clearing none, writes nothing', async () => {
      const id = await premium();
      expectOk(await assign().execute({ actor: admin, productId, companyId: ACME, policyId: id }));
      products.outbox.length = 0;
      expectOk(await assign().execute({ actor: admin, productId, companyId: ACME, policyId: id }));
      expectOk(await assign().execute({ actor: admin, productId, companyId: GLOBEX, policyId: null }));
      expect(products.outbox).toEqual([]);
    });

    it('refuses a company that does not exist in the organization and a policy the product does not have', async () => {
      expectErr(await assign().execute({ actor: admin, productId, companyId: GHOST, policyId: productId }), SlaCompanyNotFoundError);
      expectErr(await assign().execute({ actor: admin, productId, companyId: 'acme', policyId: productId }), SlaCompanyNotFoundError);
      expectErr(await assign().execute({ actor: admin, productId, companyId: ACME, policyId: GHOST }), SlaPolicyNotFoundError);
      expectErr(await assign().execute({ actor: member(GHOST, 'PRODUCT_ADMIN'), productId: GHOST, companyId: ACME, policyId: null }), ProductNotFoundError);
      expect(products.outbox).toEqual([]);
      expect((await assignments.policyOf(productId, ACME)).isNone()).toBe(true);
    });

    it('moves the companies of a deleted policy to the default one (§8.2): they leave the list and resolve to the default', async () => {
      const id = await premium();
      expectOk(await assign().execute({ actor: admin, productId, companyId: ACME, policyId: id }));
      expectOk(await remove().execute({ actor: admin, productId, policyId: id }));
      expect(expectOk(await listAssignments().execute({ actor: admin, productId })).items).toEqual([]);
      expect(expectOk(await ofCompany().execute({ actor: admin, companyId: ACME })).items).toEqual([{ productId, productName: 'iBuilder', policyId: productId, policyName: 'Estándar', assigned: false }]);
      products.outbox.length = 0;
      expectOk(await assign().execute({ actor: admin, productId, companyId: ACME, policyId: null }));
      expect(products.outbox).toEqual([]); // it had no live assignment to clear
    });

    it('pages the assignments by company, newest first, and refuses a page that cannot exist', async () => {
      for (const company of [ACME, GLOBEX, INITECH]) expectOk(await assign().execute({ actor: admin, productId, companyId: company, policyId: productId }));
      const first = expectOk(await listAssignments().execute({ actor: admin, productId, limit: 2 }));
      expect(first.items.map((row) => row.companyId)).toEqual([INITECH, GLOBEX]);
      const second = expectOk(await listAssignments().execute({ actor: admin, productId, limit: 2, cursor: first.nextCursor ?? '' }));
      expect([second.items.map((row) => row.companyId), second.nextCursor]).toEqual([[ACME], null]);
      expectErr(await listAssignments().execute({ actor: admin, productId, limit: 0 }), InvalidListQueryError);
      expectErr(await listAssignments().execute({ actor: admin, productId, cursor: '%%%' }), InvalidListQueryError);
    });
  });

  describe('GetCompanySlaPolicies (the page of a company, §6)', () => {
    it('answers the policy the company has in each product the viewer is a member of: the assigned one, else the default', async () => {
      const id = await premium();
      expectOk(await assign().execute({ actor: admin, productId, companyId: ACME, policyId: id }));
      const viewer = agent([{ productId, role: 'AGENT' }, { productId: otherProductId, role: 'AGENT' }]);
      expect(expectOk(await ofCompany().execute({ actor: viewer, companyId: ACME.toUpperCase() }))).toEqual({
        items: [
          { productId: otherProductId, productName: 'Finance', policyId: otherProductId, policyName: 'Estándar', assigned: false },
          { productId, productName: 'iBuilder', policyId: id, policyName: 'Premium', assigned: true },
        ],
      });
    });

    it('shows nothing of the products the viewer is not a member of, and refuses a company that does not exist', async () => {
      expect(expectOk(await ofCompany().execute({ actor: agent([], true), companyId: ACME })).items).toEqual([]);
      expectErr(await ofCompany().execute({ actor: admin, companyId: GHOST }), SlaCompanyNotFoundError);
      expectErr(await ofCompany().execute({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' }, companyId: ACME }), ProductAdministrationNotAllowedError);
    });
  });
});
