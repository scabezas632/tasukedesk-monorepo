import { describe, expect, it } from 'vitest';
import { contactCompanyChangeReasonSchema, contactsEventSchemas, contactsEventSchemasV2 } from '../index.js';

const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const COMPANY = '00000000-0000-7000-8000-0000000000dd';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const GROUP = '00000000-0000-7000-8000-0000000000ab';
const SUGGESTION = '00000000-0000-7000-8000-0000000000ee';

const valid = {
  'contacts.company-created': { companyId: COMPANY },
  'contacts.company-renamed': { companyId: COMPANY },
  'contacts.company-domain-added': { companyId: COMPANY, domain: 'acme.example.com' },
  'contacts.company-domain-removed': { companyId: COMPANY, domain: 'acme.example.com' },
  'contacts.contact-created': { contactId: CONTACT, companyId: COMPANY },
  'contacts.contact-identity-linked': { contactId: CONTACT, productId: PRODUCT },
  'contacts.contact-group-identity-linked': { contactId: CONTACT, groupId: GROUP },
  'contacts.contact-details-changed': { contactId: CONTACT },
  'contacts.contact-company-changed': { contactId: CONTACT, from: null, to: COMPANY, reason: 'DOMAIN_ADDED' },
  'contacts.contact-address-bounced': { contactId: CONTACT, reason: 'UNKNOWN_RECIPIENT' },
  'contacts.contact-address-bounce-cleared': { contactId: CONTACT, reason: 'MAILBOX_FULL' },
  'contacts.contact-frozen': { contactId: CONTACT },
  'contacts.contact-unfrozen': { contactId: CONTACT },
  'contacts.company-suggestion-dismissed': { suggestionId: SUGGESTION },
  'contacts.company-suggestion-restored': { suggestionId: SUGGESTION },
} as const;
const types = Object.keys(valid) as Array<keyof typeof valid>;

describe('contactsEventSchemas (outbox payload contracts, ADR-0021)', () => {
  it('declares exactly the events the contacts context records', () => {
    expect(Object.keys(contactsEventSchemas).sort()).toEqual([...types].sort());
  });

  it.each(types)('accepts a well-formed %s', (type) => {
    expect(contactsEventSchemas[type].safeParse(valid[type]).success).toBe(true);
  });

  it('accepts a contact without a company and a company that appears or disappears', () => {
    expect(contactsEventSchemas['contacts.contact-created'].safeParse({ contactId: CONTACT, companyId: null }).success).toBe(true);
    expect(contactsEventSchemas['contacts.contact-company-changed'].safeParse({ contactId: CONTACT, from: COMPANY, to: null }).success).toBe(true);
  });

  it('keeps the code of a bounce in a closed set: never the text of the report (ADR-0061 §6)', () => {
    expect(contactsEventSchemas['contacts.contact-address-bounced'].safeParse({ contactId: CONTACT, reason: '550 5.1.1 jane@acme.example.com: user unknown' }).success).toBe(false);
  });

  // Strict on purpose (golden rule 7): personal data refuses the event instead of leaking into the outbox and the audit trail.
  it.each(types.flatMap((type) => ['email', 'displayName', 'name', 'externalUserId', 'phone'].map((key) => [type, key] as const)))(
    'refuses a %s that carries %s, a key it does not declare',
    (type, key) => {
      expect(contactsEventSchemas[type].safeParse({ ...valid[type], [key]: 'jane@example.test' }).success).toBe(false);
    },
  );

  it.each(types)('refuses a %s with a missing key or an id that is not a UUID', (type) => {
    expect(contactsEventSchemas[type].safeParse({}).success).toBe(false);
    const [firstKey] = Object.keys(valid[type]);
    expect(contactsEventSchemas[type].safeParse({ ...valid[type], [firstKey!]: 'acme' }).success).toBe(false);
  });

  it.each([
    ['free text', 'Jane Doe <jane@example.test>'],
    ['an e-mail address', 'jane@example.test'],
    ['a single label', 'localhost'],
    ['a URL', 'https://acme.example.com'],
    ['upper case', 'ACME.example.com'],
    ['an empty string', ''],
    ['a trailing dot', 'acme.example.com.'],
    ['a label of 64 characters', `${'a'.repeat(64)}.example.com`],
  ])('refuses a company domain that is %s', (_, domain) => {
    expect(contactsEventSchemas['contacts.company-domain-added'].safeParse({ companyId: COMPANY, domain }).success).toBe(false);
    expect(contactsEventSchemas['contacts.company-domain-removed'].safeParse({ companyId: COMPANY, domain }).success).toBe(false);
  });

  it('accepts a punycode domain, the form every internationalized domain is stored in', () => {
    expect(contactsEventSchemas['contacts.company-domain-added'].safeParse({ companyId: COMPANY, domain: 'xn--aa-ela.example.com' }).success).toBe(true);
  });

  // ADR-0092 §1: why the company of a contact changed, as a code. schemaVersion 1 rows (retained, ADR-0021) have no reason, so the contract of the type
  // keeps it optional; the schemaVersion 2 contract, what the contact writes now, requires it.
  // ADR-0092 §3, §4: a suggested domain is not a company's yet and may be personal, so the decision travels by the id of the suggestion alone.
  it.each(['contacts.company-suggestion-dismissed', 'contacts.company-suggestion-restored'] as const)('names a suggestion by its id only in %s, never by its domain', (type) => {
    expect(contactsEventSchemas[type].safeParse({ suggestionId: SUGGESTION, domain: 'juanperez.example.com' }).success).toBe(false);
    expect(contactsEventSchemas[type].safeParse({ suggestionId: 'juanperez.example.com' }).success).toBe(false);
  });

  describe('the reason of contacts.contact-company-changed (ADR-0092 §1)', () => {
    const changed = { contactId: CONTACT, from: null, to: COMPANY };

    it('names the route of every change in a closed set', () => {
      expect(contactCompanyChangeReasonSchema.options).toEqual(['COMPANY_CLAIM', 'EMAIL_DOMAIN', 'CONTACT_LINK', 'TICKET_LINK', 'DOMAIN_ADDED']);
    });

    it('still parses a schemaVersion 1 row without a reason, and refuses a reason outside the set', () => {
      expect(contactsEventSchemas['contacts.contact-company-changed'].safeParse(changed).success).toBe(true);
      expect(contactsEventSchemas['contacts.contact-company-changed'].safeParse({ ...changed, reason: 'acme.example.com' }).success).toBe(false);
    });

    it('requires the reason in the schemaVersion 2 contract, which declares nothing else', () => {
      expect(Object.keys(contactsEventSchemasV2)).toEqual(['contacts.contact-company-changed']);
      const v2 = contactsEventSchemasV2['contacts.contact-company-changed'];
      expect(v2.safeParse(changed).success).toBe(false);
      for (const reason of contactCompanyChangeReasonSchema.options) expect(v2.safeParse({ ...changed, reason }).success).toBe(true);
      expect(v2.safeParse({ ...changed, reason: 'DOMAIN_ADDED', email: 'jane@example.test' }).success).toBe(false);
    });
  });
});
