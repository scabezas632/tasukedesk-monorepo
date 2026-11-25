import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductCreationPolicy } from '../product-creation.policy.js';
import { ProductMemberReadPolicy } from '../product-member-read.policy.js';
import { ProductReadPolicy } from '../product-read.policy.js';
import { ProductRenamePolicy } from '../product-rename.policy.js';
import { TeamAdministrationPolicy } from '../team-administration.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const AGENT_ID = '00000000-0000-7000-8000-00000000a001';

const agent = (overrides: { tenantAdmin?: boolean; memberships?: Array<{ productId: string; role: ProductRole }> } = {}): ActorRef => ({
  type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT_ID, tenantAdmin: false, memberships: [], teamIds: [], ...overrides,
});
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: AGENT_ID, scopes: ['tickets:read'] };
const contact: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: AGENT_ID, productId: PRODUCT, companyScope: false };
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' };

describe('ProductCreationPolicy (ADR-0017: only PLATFORM_ADMIN creates products)', () => {
  const policy = new ProductCreationPolicy();

  it.each([
    ['a platform admin without any membership', agent({ tenantAdmin: true }), 'allowed'],
    ['a platform admin that is also a product admin', agent({ tenantAdmin: true, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] }), 'allowed'],
    ['a PRODUCT_ADMIN of some product', agent({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] }), 'denied'],
    ['a SUPERVISOR', agent({ memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] }), 'denied'],
    ['an AGENT', agent({ memberships: [{ productId: PRODUCT, role: 'AGENT' }] }), 'denied'],
    ['an agent without roles', agent(), 'denied'],
    ['a service, whatever its scopes', service, 'denied'],
    ['a contact', contact, 'denied'],
    ['the system', system, 'denied'],
  ])('%s is %s', (_, actor, expected) => {
    const result = policy.check(actor);
    if (expected === 'allowed') expectOk(result);
    else expect(expectErr(result, ProductAdministrationNotAllowedError).required).toBe('TENANT_ADMIN');
  });
});

// Product-owner decision (2026-10-16): the name of a product is the organization admin's, who created it, and also the PRODUCT_ADMIN's, who runs it.
describe('ProductRenamePolicy (the tenant admin or the PRODUCT_ADMIN of that product renames it)', () => {
  const policy = new ProductRenamePolicy();

  it.each([
    ['a platform admin without any membership', agent({ tenantAdmin: true }), 'allowed'],
    ['a PRODUCT_ADMIN of the product', agent({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] }), 'allowed'],
    ['a PRODUCT_ADMIN of another product only', agent({ memberships: [{ productId: OTHER_PRODUCT, role: 'PRODUCT_ADMIN' }] }), 'denied'],
    ['a SUPERVISOR of the product', agent({ memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] }), 'denied'],
    ['an AGENT of the product', agent({ memberships: [{ productId: PRODUCT, role: 'AGENT' }] }), 'denied'],
    ['a VIEWER of the product (ADR-0121)', agent({ memberships: [{ productId: PRODUCT, role: 'VIEWER' }] }), 'denied'],
    ['an agent without roles', agent(), 'denied'],
    ['a service, whatever its scopes', service, 'denied'],
    ['a contact', contact, 'denied'],
    ['the system', system, 'denied'],
  ])('%s is %s', (_, actor, expected) => {
    const result = policy.check(actor, PRODUCT);
    if (expected === 'allowed') expectOk(result);
    else expect(expectErr(result, ProductAdministrationNotAllowedError).required).toBe('PRODUCT_ADMIN');
  });

  it('compares product ids as text, so a case variant of the product id is another product', () => {
    expectErr(policy.check(agent({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] }), PRODUCT.toUpperCase()), ProductAdministrationNotAllowedError);
  });
});

// Teams, statuses, the workflow and topics are all "configuring a product" (ADR-0017): one rule, two names.
describe.each([
  ['TeamAdministrationPolicy', new TeamAdministrationPolicy()],
  ['ProductConfigurationPolicy', new ProductConfigurationPolicy()],
])('%s (ADR-0017: PRODUCT_ADMIN of that product configures it)', (_, policy) => {

  it.each([
    ['a PRODUCT_ADMIN of the product', agent({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] }), 'allowed'],
    ['a PRODUCT_ADMIN of the product who is also a platform admin', agent({ tenantAdmin: true, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] }), 'allowed'],
    ['a PRODUCT_ADMIN of another product only', agent({ memberships: [{ productId: OTHER_PRODUCT, role: 'PRODUCT_ADMIN' }] }), 'denied'],
    ['a PRODUCT_ADMIN of another product and an AGENT here', agent({ memberships: [{ productId: OTHER_PRODUCT, role: 'PRODUCT_ADMIN' }, { productId: PRODUCT, role: 'AGENT' }] }), 'denied'],
    ['a SUPERVISOR of the product', agent({ memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] }), 'denied'],
    ['an AGENT of the product', agent({ memberships: [{ productId: PRODUCT, role: 'AGENT' }] }), 'denied'],
    ['a VIEWER of the product (ADR-0121: read only)', agent({ memberships: [{ productId: PRODUCT, role: 'VIEWER' }] }), 'denied'],
    ['a platform admin without a membership (least privilege: it creates products, it does not run them)', agent({ tenantAdmin: true }), 'denied'],
    ['an agent without roles', agent(), 'denied'],
    ['a service, whatever its scopes', service, 'denied'],
    ['a contact', contact, 'denied'],
    ['the system', system, 'denied'],
  ])('%s is %s', (_, actor, expected) => {
    const result = policy.check(actor, PRODUCT);
    if (expected === 'allowed') expectOk(result);
    else expect(expectErr(result, ProductAdministrationNotAllowedError).required).toBe('PRODUCT_ADMIN');
  });

  it('compares product ids as text, so a prefix or a case variant of the product id is another product', () => {
    const actor = agent({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] });
    expectErr(policy.check(actor, PRODUCT.toUpperCase()), ProductAdministrationNotAllowedError);
    expectErr(policy.check(actor, PRODUCT.slice(0, -1)), ProductAdministrationNotAllowedError);
  });
});

// ADR-0038: reading the configuration of a product is open to everybody who holds a role in it; changing it is not (above).
describe('ProductMemberReadPolicy (ADR-0038: any role in the product reads its configuration)', () => {
  const policy = new ProductMemberReadPolicy();

  it.each([
    ['an AGENT of the product', agent({ memberships: [{ productId: PRODUCT, role: 'AGENT' }] }), 'allowed'],
    ['a SUPERVISOR of the product', agent({ memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] }), 'allowed'],
    ['a PRODUCT_ADMIN of the product', agent({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] }), 'allowed'],
    ['a VIEWER of the product (ADR-0121 §2: it reads the configuration and the agents directory)', agent({ memberships: [{ productId: PRODUCT, role: 'VIEWER' }] }), 'allowed'],
    ['an AGENT of the product who is also a platform admin', agent({ tenantAdmin: true, memberships: [{ productId: PRODUCT, role: 'AGENT' }] }), 'allowed'],
    ['an AGENT of another product only', agent({ memberships: [{ productId: OTHER_PRODUCT, role: 'AGENT' }] }), 'denied'],
    ['a PRODUCT_ADMIN of another product only', agent({ memberships: [{ productId: OTHER_PRODUCT, role: 'PRODUCT_ADMIN' }] }), 'denied'],
    ['a platform admin without a membership (the mark gives no access to a product, ADR-0017)', agent({ tenantAdmin: true }), 'denied'],
    ['an agent without roles', agent(), 'denied'],
    ['a service, whatever its scopes', service, 'denied'],
    ['a contact', contact, 'denied'],
    ['the system', system, 'denied'],
  ])('%s is %s', (_, actor, expected) => {
    const result = policy.check(actor, PRODUCT);
    if (expected === 'allowed') expectOk(result);
    else expect(expectErr(result, ProductAdministrationNotAllowedError).required).toBe('PRODUCT_MEMBER');
  });

  it('compares product ids as text, so a prefix or a case variant of the product id is another product', () => {
    const actor = agent({ memberships: [{ productId: PRODUCT, role: 'AGENT' }] });
    expectErr(policy.check(actor, PRODUCT.toUpperCase()), ProductAdministrationNotAllowedError);
    expectErr(policy.check(actor, PRODUCT.slice(0, -1)), ProductAdministrationNotAllowedError);
  });
});

// ADR-0121 §2: a VIEWER reads its product (ADR-0038 §1) and not what ADR-0038 §2 keeps for the administrators (how the product verifies its customers).
describe('ProductReadPolicy and the VIEWER role (ADR-0121)', () => {
  const policy = new ProductReadPolicy();
  const viewer = agent({ memberships: [{ productId: PRODUCT, role: 'VIEWER' }] });

  it('reads and lists the product, and not its customer identity settings', () => {
    expectOk(policy.check(viewer, PRODUCT));
    expect(expectOk(policy.scopeOf(viewer))).toEqual({ all: false, productIds: [PRODUCT] });
    expect(policy.readsCustomerIdentity(viewer, PRODUCT)).toBe(false);
  });

  it('reads nothing of another product', () => {
    expect(expectErr(policy.check(viewer, OTHER_PRODUCT), ProductAdministrationNotAllowedError).required).toBe('PRODUCT_MEMBER');
  });
});
