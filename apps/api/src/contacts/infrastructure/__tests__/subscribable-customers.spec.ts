import { describe, expect, it } from 'vitest';
import { FROZEN_AT, officer } from '../../../../test/support/frozen-data.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { CompanyAdministrationPolicy } from '../../application/company-administration.policy.js';
import { ContactReadPolicy } from '../../application/contact-read.policy.js';
import type { CompanyReader, CompanyRow } from '../../application/ports/company.reader.js';
import type { ContactReader, ContactRow } from '../../application/ports/contact.reader.js';
import type { HelpDeskDirectory } from '../../application/ports/help-desk.directory.js';
import { ContactsSubscribableCustomers } from '../subscribable-customers.js';

const PRODUCT_A = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT_B = '00000000-0000-7000-8000-0000000000b1';
const ACME = '00000000-0000-7000-8000-00000000c101';
const JANE_IN_A = '00000000-0000-7000-8000-00000000c001';
const JOHN_IN_B = '00000000-0000-7000-8000-00000000c002';
const NO_COMPANY_IN_A = '00000000-0000-7000-8000-00000000c003';

const contacts: readonly ContactRow[] = [
  { id: JANE_IN_A, displayName: 'Jane Roe', email: 'jane@acme.example', companyId: ACME, knownInProductIds: [PRODUCT_A] },
  { id: JOHN_IN_B, displayName: 'John Doe', email: 'john@other.example', companyId: null, knownInProductIds: [PRODUCT_B] },
  { id: NO_COMPANY_IN_A, displayName: 'Ann Poe', email: 'ann@x.example', companyId: null, knownInProductIds: [PRODUCT_A] },
];
const companies: readonly CompanyRow[] = [{ id: ACME, name: 'ACME Ltda.', domains: ['acme.example'] }];

const contactReader: ContactReader = {
  page: () => Promise.reject(new Error('not used')),
  findById: (id): Promise<Option<ContactRow>> => Promise.resolve(Option(contacts.find((c) => c.id === id))),
  findByIds: () => Promise.reject(new Error('not used')),
  findByEmails: () => Promise.reject(new Error('not used')),
  findByName: () => Promise.reject(new Error('not used')),
  findFrozen: () => Promise.reject(new Error('not used')),
  namesInCompany: () => Promise.reject(new Error('not used')),
};
const companyReader: CompanyReader = {
  page: () => Promise.reject(new Error('not used')),
  findById: (id): Promise<Option<CompanyRow>> => Promise.resolve(Option(companies.find((c) => c.id === id))),
  idsByNamePrefix: () => Promise.reject(new Error('not used')),
  namesOf: (ids) => Promise.resolve(new Map(companies.filter((c) => ids.includes(c.id)).map((c) => [c.id, c.name]))),
};
const helpDesks: HelpDeskDirectory = { helpDeskTeamOf: () => Promise.resolve(None) };

function Option<T>(value: T | undefined): Option<T> {
  return value === undefined ? None : Some(value);
}

const adapter = new ContactsSubscribableCustomers({ contacts: contactReader, companies: companyReader, helpDesks, contactPolicy: new ContactReadPolicy(), companyPolicy: new CompanyAdministrationPolicy() });
type AgentActor = Extract<ActorRef, { type: 'AGENT' }>;
const agentIn = (productId: string): AgentActor => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad03', tenantAdmin: false, memberships: [{ productId, role: 'VIEWER' }], teamIds: [] });
/** No role anywhere: a plain agent whose roles were all removed, and an organization administrator (who reads companies, as `CompanyAdministrationPolicy` says, and no contact). */
const noRole: AgentActor = { ...agentIn(PRODUCT_A), memberships: [] };
const adminWithoutRole: AgentActor = { ...noRole, tenantAdmin: true };
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' };

/** ADR-0140 §1: what an agent follows is what they read (ADR-0057 §2, ADR-0121 §2); the contacts context decides it with its own policies. */
describe('ContactsSubscribableCustomers', () => {
  describe('canRead', () => {
    it('reads a contact known in a product where the agent holds a role, and not one known only elsewhere', async () => {
      expect(await adapter.canRead(agentIn(PRODUCT_A), { target: 'CONTACT', targetId: JANE_IN_A })).toBe(true);
      expect(await adapter.canRead(agentIn(PRODUCT_A), { target: 'CONTACT', targetId: JOHN_IN_B })).toBe(false);
    });

    it('does not read a contact that does not exist, a company id as a contact, or a value that is not an id', async () => {
      expect(await adapter.canRead(agentIn(PRODUCT_A), { target: 'CONTACT', targetId: '00000000-0000-7000-8000-00000000c0ff' })).toBe(false);
      expect(await adapter.canRead(agentIn(PRODUCT_A), { target: 'CONTACT', targetId: ACME })).toBe(false);
      expect(await adapter.canRead(agentIn(PRODUCT_A), { target: 'CONTACT', targetId: 'nope' })).toBe(false);
    });

    it('reads a company when the agent holds a role in some product, and one that does not exist is not readable', async () => {
      expect(await adapter.canRead(agentIn(PRODUCT_B), { target: 'COMPANY', targetId: ACME })).toBe(true);
      expect(await adapter.canRead(agentIn(PRODUCT_B), { target: 'COMPANY', targetId: '00000000-0000-7000-8000-00000000c1ff' })).toBe(false);
      expect(await adapter.canRead(agentIn(PRODUCT_B), { target: 'COMPANY', targetId: JANE_IN_A })).toBe(false);
    });

    it('reads nothing without a role in any product, nor as the system; an organization administrator without one reads the company and not the contact', async () => {
      expect(await adapter.canRead(noRole, { target: 'CONTACT', targetId: JANE_IN_A })).toBe(false);
      expect(await adapter.canRead(noRole, { target: 'COMPANY', targetId: ACME })).toBe(false);
      expect(await adapter.canRead(system, { target: 'COMPANY', targetId: ACME })).toBe(false);
      expect(await adapter.canRead(adminWithoutRole, { target: 'COMPANY', targetId: ACME })).toBe(true);
      expect(await adapter.canRead(adminWithoutRole, { target: 'CONTACT', targetId: JANE_IN_A })).toBe(false);
    });
  });

  describe('namesOf', () => {
    it('names a contact with its company, a company, and a contact without one, for what the agent reads', async () => {
      const named = await adapter.namesOf(agentIn(PRODUCT_A), [
        { target: 'CONTACT', targetId: JANE_IN_A },
        { target: 'COMPANY', targetId: ACME },
        { target: 'CONTACT', targetId: NO_COMPANY_IN_A },
      ]);
      expect(named).toEqual([
        { target: 'CONTACT', targetId: JANE_IN_A, name: 'Jane Roe', companyName: 'ACME Ltda.' },
        { target: 'COMPANY', targetId: ACME, name: 'ACME Ltda.', companyName: null },
        { target: 'CONTACT', targetId: NO_COMPANY_IN_A, name: 'Ann Poe', companyName: null },
      ]);
    });

    it('leaves out what the agent cannot read, and never carries an address', async () => {
      const named = await adapter.namesOf(agentIn(PRODUCT_B), [{ target: 'CONTACT', targetId: JANE_IN_A }, { target: 'CONTACT', targetId: JOHN_IN_B }]);
      expect(named).toEqual([{ target: 'CONTACT', targetId: JOHN_IN_B, name: 'John Doe', companyName: null }]);
      expect(JSON.stringify(named)).not.toContain('@');
    });

    it('does not read a contact whose data are frozen, except for the privacy officer (ADR-0191 §5)', async () => {
      const frozen = contacts.map((contact) => ({ ...contact, frozenAt: FROZEN_AT }));
      const reading = new ContactsSubscribableCustomers({
        contacts: { ...contactReader, findById: (id) => Promise.resolve(Option(frozen.find((c) => c.id === id))) },
        companies: companyReader, helpDesks, contactPolicy: new ContactReadPolicy(), companyPolicy: new CompanyAdministrationPolicy(),
      });
      const jane = { target: 'CONTACT', targetId: JANE_IN_A } as const;
      expect([await reading.namesOf(agentIn(PRODUCT_A), [jane]), await reading.canRead(agentIn(PRODUCT_A), jane)]).toEqual([[], false]);
      expect(await reading.namesOf(officer(agentIn(PRODUCT_A)), [jane])).toEqual([{ ...jane, name: 'Jane Roe', companyName: 'ACME Ltda.' }]);
      expect(await reading.existingOf([jane])).toEqual([jane]);
    });

    it('names nothing for an agent with no role in any product', async () => {
      expect(await adapter.namesOf(noRole, [{ target: 'COMPANY', targetId: ACME }, { target: 'CONTACT', targetId: JANE_IN_A }])).toEqual([]);
    });
  });

  describe('existingOf (the system asks, whoever reads)', () => {
    it('answers the contacts and companies that exist, in the order asked, whatever the reader and without any name', async () => {
      const asked = [
        { target: 'COMPANY' as const, targetId: ACME },
        { target: 'CONTACT' as const, targetId: '00000000-0000-7000-8000-00000000c0ff' },
        { target: 'CONTACT' as const, targetId: JOHN_IN_B }, // known only in a product nobody here reads: it exists all the same
        { target: 'CONTACT' as const, targetId: ACME }, // a company id as a contact
        { target: 'COMPANY' as const, targetId: JANE_IN_A }, // a contact id as a company
        { target: 'COMPANY' as const, targetId: 'nope' },
      ];
      const existing = await adapter.existingOf(asked);
      expect(existing).toEqual([{ target: 'COMPANY', targetId: ACME }, { target: 'CONTACT', targetId: JOHN_IN_B }]);
      expect(await adapter.existingOf([])).toEqual([]);
    });
  });
});
