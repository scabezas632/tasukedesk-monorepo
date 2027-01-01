import { describe, expect, it } from 'vitest';
import { None, Some } from '../../../shared/kernel/result.js';
import { CompanyAdministrationPolicy } from '../../application/company-administration.policy.js';
import { ContactReadPolicy } from '../../application/contact-read.policy.js';
import { ContactsSubscribableCustomers } from '../subscribable-customers.js';

const C1 = '00000000-0000-7000-8000-00000000c001';
const CO1 = '00000000-0000-7000-8000-00000000c101';
const adapter = new ContactsSubscribableCustomers({
  contacts: { page: () => Promise.reject(new Error()), findByEmails: () => Promise.reject(new Error()), findByName: () => Promise.reject(new Error()), findFrozen: () => Promise.reject(new Error()), findByIds: () => Promise.reject(new Error()), namesInCompany: () => Promise.reject(new Error()), findById: (i: string) => Promise.resolve(i === C1 ? Some({ id: C1, displayName: 'x', email: 'e@x', companyId: null, knownInProductIds: [] }) : None) },
  companies: { page: () => Promise.reject(new Error()), idsByNamePrefix: () => Promise.reject(new Error()), namesOf: () => Promise.reject(new Error()), findById: (i: string) => Promise.resolve(i === CO1 ? Some({ id: CO1, name: 'A', domains: [] }) : None) },
  helpDesks: { helpDeskTeamOf: () => Promise.resolve(None) },
  contactPolicy: new ContactReadPolicy(), companyPolicy: new CompanyAdministrationPolicy(),
});
/** ADR-0140 §1, from the independent verification of the pruning: existence answers for nobody's read rights. */
describe('ContactsSubscribableCustomers.existingOf', () => {
  it('keeps a contact nobody can read, drops a contact id asked as a company (and back) and what is not an id, and reads an id in any letter case', async () => {
    const asked = [
      { target: 'CONTACT', targetId: C1 }, // exists but knownInProducts empty: unreadable for anyone
      { target: 'COMPANY', targetId: C1 }, { target: 'CONTACT', targetId: CO1 },
      { target: 'COMPANY', targetId: CO1 }, { target: 'COMPANY', targetId: 'nope' }, { target: 'CONTACT', targetId: '' },
      { target: 'CONTACT', targetId: C1.toUpperCase() },
    ] as const;
    const out = await adapter.existingOf(asked);
    expect(out).toEqual([asked[0], asked[3], asked[6]]);
  });
});
