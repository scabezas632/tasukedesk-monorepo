import { describe, expect, it } from 'vitest';
import { FROZEN_AT, officer } from '../../../../test/support/frozen-data.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { FROZEN_PERSON } from '../../../shared/kernel/frozen-data.js';
import { ContactReadPolicy } from '../contact-read.policy.js';
import type { ContactRow } from '../ports/contact.reader.js';

const A = '00000000-0000-7000-8000-0000000000aa';
const B = '00000000-0000-7000-8000-0000000000bb';
const HELP_DESK_A = '00000000-0000-7000-8000-0000000000d1';
const HELP_DESK_B = '00000000-0000-7000-8000-0000000000d2';
const BILLING_A = '00000000-0000-7000-8000-0000000000d3';
const HELP_DESKS = new Map([[A, HELP_DESK_A], [B, HELP_DESK_B]]);

const agent = (memberships: Array<[string, ProductRole]>, teamIds: string[], tenantAdmin = false): ActorRef => ({
  type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin, memberships: memberships.map(([productId, role]) => ({ productId, role })), teamIds,
});
const row = (knownInProductIds: string[]): ContactRow => ({ id: '00000000-0000-7000-8000-0000000000c1', displayName: 'Ana', email: 'ana@acme.example.com', companyId: null, knownInProductIds });

/** ADR-0057 §2-§3, §5: who sees a contact, with or without its address, and what a search may compare. Pure, table-driven. */
describe('ContactReadPolicy', () => {
  const policy = new ContactReadPolicy();

  it.each([
    ['a help desk AGENT of A', agent([[A, 'AGENT']], [HELP_DESK_A]), [A], [A]],
    ['a specialist of A (AGENT, another team)', agent([[A, 'AGENT']], [BILLING_A]), [A], []],
    ['a SUPERVISOR of A outside the help desk', agent([[A, 'SUPERVISOR']], []), [A], []],
    ['a PRODUCT_ADMIN of A outside the help desk', agent([[A, 'PRODUCT_ADMIN']], [BILLING_A]), [A], []],
    ['a PRODUCT_ADMIN of A inside the help desk', agent([[A, 'PRODUCT_ADMIN']], [HELP_DESK_A]), [A], [A]],
    ['the tenant admin without memberships', agent([], [], true), [], []],
    ['the tenant admin, help desk of B', agent([[B, 'AGENT']], [HELP_DESK_B], true), [B], [B]],
    ['help desk of A and specialist of B', agent([[A, 'AGENT'], [B, 'AGENT']], [HELP_DESK_A]), [A, B], [A]],
    ['a member of the help desk team of A without a role in A', agent([[B, 'AGENT']], [HELP_DESK_A]), [B], []],
    ['a VIEWER of A (ADR-0121 §4: never in a team)', agent([[A, 'VIEWER']], []), [A], []],
    // ADR-0121 §4: a membership left in the help desk while the downgrade cleanup runs never gives a VIEWER the address.
    ['a VIEWER of A still listed in its help desk team', agent([[A, 'VIEWER']], [HELP_DESK_A]), [A], []],
  ])('scope of %s: products %j, help desk in %j', (_, actor, productIds, helpDeskProductIds) => {
    expect(policy.scopeOf(actor, HELP_DESKS)).toEqual({ productIds, helpDeskProductIds, readsFrozen: false });
  });

  it('gives no scope to anybody who is not an agent', () => {
    for (const actor of [
      { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: A, productId: A, companyScope: false },
      { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: A, apiKeyId: A, scopes: ['tickets:read'] },
      { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' },
    ] as const satisfies readonly ActorRef[]) {
      expect(policy.scopeOf(actor, HELP_DESKS)).toEqual({ productIds: [], helpDeskProductIds: [], readsFrozen: false });
      expect(policy.productsOf(actor)).toEqual([]);
    }
  });

  // ADR-0191 §5
  it('shows a contact whose data are frozen without saying whose they are, and whole to the privacy officer, with the address where they already read it', () => {
    const frozen: ContactRow = { ...row([A]), companyId: B, frozenAt: FROZEN_AT };
    const [helpDesk, specialist] = [agent([[A, 'AGENT']], [HELP_DESK_A]), agent([[A, 'AGENT']], [BILLING_A])];
    for (const actor of [helpDesk, specialist]) {
      expect(policy.project(policy.scopeOf(actor, HELP_DESKS), frozen)).toEqual({ id: frozen.id, displayName: FROZEN_PERSON.displayName, companyId: null, frozenAt: FROZEN_AT, contentWithheld: true });
    }
    const whole = { id: frozen.id, displayName: 'Ana', companyId: B, frozenAt: FROZEN_AT };
    expect(policy.project(policy.scopeOf(officer(specialist), HELP_DESKS), frozen)).toEqual(whole);
    expect(policy.project(policy.scopeOf(officer(helpDesk), HELP_DESKS), frozen)).toEqual({ ...whole, email: 'ana@acme.example.com' });
  });

  it('asks for the help desks of the products the agent has a role in, once each', () => {
    expect(policy.productsOf(agent([[A, 'AGENT'], [B, 'SUPERVISOR']], []))).toEqual([A, B]);
  });

  it('lets a scope see a contact known in one of its products only', () => {
    const scope = policy.scopeOf(agent([[A, 'AGENT']], [BILLING_A]), HELP_DESKS);
    expect(policy.canSee(scope, row([A]))).toBe(true);
    expect(policy.canSee(scope, row([B, A]))).toBe(true);
    expect(policy.canSee(scope, row([B]))).toBe(false);
    expect(policy.canSee(scope, row([]))).toBe(false);
  });

  it('projects the address only to the help desk of a product that knows the contact; for anybody else the field is ABSENT, not empty', () => {
    const helpDesk = policy.scopeOf(agent([[A, 'AGENT']], [HELP_DESK_A]), HELP_DESKS);
    const specialist = policy.scopeOf(agent([[A, 'AGENT']], [BILLING_A]), HELP_DESKS);
    const mixed = policy.scopeOf(agent([[A, 'AGENT'], [B, 'AGENT']], [HELP_DESK_A]), HELP_DESKS);
    expect(policy.project(helpDesk, row([A]))).toEqual({ id: row([]).id, displayName: 'Ana', companyId: null, email: 'ana@acme.example.com' });
    const hidden = policy.project(specialist, row([A]));
    expect(hidden).toEqual({ id: row([]).id, displayName: 'Ana', companyId: null });
    expect(Object.keys(hidden)).not.toContain('email');
    expect(Object.keys(policy.project(mixed, row([B])))).not.toContain('email'); // known only where the agent is a specialist
    expect(policy.project(mixed, row([B, A])).email).toBe('ana@acme.example.com');
  });

  // ADR-0121 §2, §4: a VIEWER reads the contacts of its product with the projection without the address, and searches by name and company only.
  it('lets a VIEWER read the contact of its product without the address, and compare no address', () => {
    const viewer = policy.scopeOf(agent([[A, 'VIEWER']], []), HELP_DESKS);
    expect(policy.canSee(viewer, row([A]))).toBe(true);
    expect(policy.canSee(viewer, row([B]))).toBe(false);
    const view = policy.project(viewer, row([A]));
    expect(view).toEqual({ id: row([]).id, displayName: 'Ana', companyId: null });
    expect(Object.keys(view)).not.toContain('email');
    expect(policy.searchOf(viewer, 'ana@acme.example.com')).toBeUndefined();
    expect(policy.searchOf(viewer, 'Ana')).toEqual({ nameTerms: ['ana'], companyText: 'Ana' });
  });

  describe('what a search compares (§3: an address is never compared for a specialist, so the search is no oracle)', () => {
    const helpDesk = policy.scopeOf(agent([[A, 'AGENT']], [HELP_DESK_A]), HELP_DESKS);
    const specialist = policy.scopeOf(agent([[A, 'AGENT']], [BILLING_A]), HELP_DESKS);

    it('compares a name and a company for everybody, and the beginning of the address only for the help desk', () => {
      expect(policy.searchOf(specialist, '  José Pé ')).toEqual({ nameTerms: ['jose', 'pe'], companyText: 'José Pé' });
      expect(policy.searchOf(helpDesk, '  José Pé ')).toEqual({ nameTerms: ['jose', 'pe'], companyText: 'José Pé', emailPrefix: 'josé pé', emailProductIds: [A] });
    });

    it('compares a text with the shape of an address only with addresses, and only for the help desk; for anybody else it compares nothing', () => {
      expect(policy.searchOf(helpDesk, 'Ana.Perez@Acme')).toEqual({ nameTerms: [], emailPrefix: 'ana.perez@acme', emailProductIds: [A] });
      expect(policy.searchOf(specialist, 'ana.perez@acme.example.com')).toBeUndefined();
    });

    // R3 review: an agent who is help desk in A and specialist in B compares an address only among the contacts A knows, never those only B knows.
    it('for help desk in one product and specialist in another, compares an address only within the help desk products', () => {
      const mixed = policy.scopeOf(agent([[A, 'AGENT'], [B, 'AGENT']], [HELP_DESK_A]), HELP_DESKS);
      expect(policy.searchOf(mixed, 'only.b@beta.example.com')).toEqual({ nameTerms: [], emailPrefix: 'only.b@beta.example.com', emailProductIds: [A] });
      expect(policy.searchOf(mixed, 'ana')?.emailProductIds).toEqual([A]);
    });

    it('caps the words of a name compared', () => {
      expect(policy.searchOf(specialist, 'a b c d e f g')?.nameTerms).toEqual(['a', 'b', 'c', 'd', 'e']);
    });
  });
});
