import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Contact } from '../contact.js';
import type { ContactSnapshot } from '../contact.js';
import { InvalidContactDataError } from '../contact.errors.js';
import { emailDomainOf, normalizeEmail } from '../email.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const COMPANY = '00000000-0000-7000-8000-0000000000dd';
const OTHER_COMPANY = '00000000-0000-7000-8000-0000000000de';
const JANE = 'jane.doe@acme.example.com';
const T0 = new FakeClock().now();
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const aContact = (input: Partial<Parameters<typeof Contact.create>[0]> = {}): Contact => expectOk(Contact.create({ email: JANE, displayName: 'Jane Doe', ...input }, ctx()));
const eventsOf = (contact: Contact) => contact.peekEvents().map((e) => [e.type, e.payload]);

describe('normalizeEmail (the one form an address is stored and matched in)', () => {
  it.each([
    ['jane.doe@acme.example.com', 'jane.doe@acme.example.com'],
    ['  Jane.DOE@Acme.Example.COM ', 'jane.doe@acme.example.com'],
    ['jane+billing@acme.example.com', 'jane+billing@acme.example.com'], // a plus tag is part of the address: it is not folded away
    ['jane@bücher.example', 'jane@xn--bcher-kva.example'],
  ])('turns %j into %j', (raw, expected) => {
    expect(normalizeEmail(raw)).toBe(expected);
  });

  it.each([
    ['an empty string', ''],
    ['no at sign', 'jane.acme.example.com'],
    ['two at signs', 'jane@@acme.example.com'],
    ['an empty local part', '@acme.example.com'],
    ['a host that is not a domain', 'jane@localhost'],
    ['an IP address host', 'jane@203.0.113.7'],
    ['a space inside', 'jane doe@acme.example.com'],
    ['a display name around it', 'Jane <jane@acme.example.com>'],
    ['a local part over 64 characters', `${'a'.repeat(65)}@acme.example.com`],
    ['an address over 254 characters', `a@${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.${'e'.repeat(60)}.example.com`],
  ])('refuses %s', (_, raw) => {
    expect(normalizeEmail(raw)).toBeUndefined();
  });

  // The limits are RFC 5321's: 64 octets of local part and 254 of address. The domain alone may be 253, so the address limit
  // is the one that binds for a long local part, and only a test at the edge shows that it is where it should be.
  describe('the length limits sit exactly at the edge', () => {
    /** A host name of exactly `length` characters made of valid labels (63 at most), ending in `.com`. */
    const host = (length: number): string => `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(length - 132)}.com`;
    const address = (localLength: number, hostLength: number): string => `${'l'.repeat(localLength)}@${host(hostLength)}`;

    it('accepts an address of exactly 254 characters and refuses one of 255', () => {
      expect(address(64, 189)).toHaveLength(254);
      expect(normalizeEmail(address(64, 189))).toBe(address(64, 189));
      expect(address(64, 190)).toHaveLength(255);
      expect(normalizeEmail(address(64, 190))).toBeUndefined();
    });

    it('accepts a local part of exactly 64 characters and refuses one of 65, whatever the length of the host', () => {
      expect(normalizeEmail(address(64, 150))).toBe(address(64, 150));
      expect(normalizeEmail(address(65, 150))).toBeUndefined();
    });
  });

  it('answers the domain of an address, normalized', () => {
    expect(emailDomainOf('jane@acme.example.com')).toBe('acme.example.com');
  });
});

describe('Contact (docs/03: the requester, identified by a product token, an e-mail address or both)', () => {
  describe('the last activity (ADR-0191 §6)', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const after = (ms: number): DomainContext => ({ ...ctx(), now: new Date(T0.getTime() + ms) });

    it('is noted at most once a day, without an event', () => {
      const contact = aContact();
      contact.acknowledgeEvents(contact.peekEvents());
      expect(contact.seen(after(DAY - 1))).toEqual({ changed: false });
      expect(contact.toSnapshot().lastActivityAt).toEqual(T0);
      expect(contact.seen(after(DAY))).toEqual({ changed: true });
      expect(contact.toSnapshot().lastActivityAt).toEqual(new Date(T0.getTime() + DAY));
      expect(contact.peekEvents()).toEqual([]);
    });

    it('is noted for one stored before it was kept', () => {
      const contact = Contact.fromSnapshot({ ...aContact().toSnapshot(), lastActivityAt: null });
      expect(contact.seen(ctx())).toEqual({ changed: true });
      expect(contact.toSnapshot().lastActivityAt).toEqual(T0);
    });
  });

  describe('frozen (ADR-0191 §5)', () => {
    it('is marked once and taken back once, with ids only', () => {
      const contact = aContact();
      contact.acknowledgeEvents(contact.peekEvents());
      expect(contact.frozen).toBe(false);
      expect(contact.unfreeze(ctx())).toEqual({ changed: false });
      expect(contact.freeze(ctx())).toEqual({ changed: true });
      expect(contact.frozen).toBe(true);
      expect(contact.toSnapshot().frozenAt).toEqual(T0);
      expect(contact.freeze({ ...ctx(), now: new Date(T0.getTime() + 1) })).toEqual({ changed: false });
      expect(contact.toSnapshot().frozenAt).toEqual(T0);
      expect(contact.unfreeze(ctx())).toEqual({ changed: true });
      expect(contact.toSnapshot().frozenAt).toBeNull();
      expect(contact.peekEvents().map(({ type, payload }) => ({ type, payload }))).toEqual([
        { type: 'contacts.contact-frozen', payload: { contactId: contact.id } },
        { type: 'contacts.contact-unfrozen', payload: { contactId: contact.id } },
      ]);
    });

    it('is not, when it was stored before it could be', () => {
      const before: Partial<ContactSnapshot> = aContact().toSnapshot();
      Reflect.deleteProperty(before, 'frozenAt');
      expect(Contact.fromSnapshot(before as Omit<ContactSnapshot, 'frozenAt'>).frozen).toBe(false);
    });
  });

  describe('create', () => {
    it('keeps the normalized address and the trimmed name, and records ids only', () => {
      const contact = aContact({ email: '  Jane.Doe@ACME.example.com ', displayName: '  Jane Doe ', companyId: COMPANY });
      expect(contact.toSnapshot()).toEqual({ id: contact.id, version: 0, email: JANE, displayName: 'Jane Doe', companyId: COMPANY, identities: [], groupIdentities: [], bouncedAddress: null, bounceClearedAt: null, lastActivityAt: T0, frozenAt: null });
      expect(eventsOf(contact)).toEqual([['contacts.contact-created', { contactId: contact.id, companyId: COMPANY }]]);
      expect(contact.peekEvents()[0]).toMatchObject({ aggregateType: 'Contact', aggregateId: contact.id, productId: null });
      expect(JSON.stringify(contact.peekEvents())).not.toMatch(/jane|Jane|acme/i);
    });

    it('can start without a company: step 4 of the chain, linkable later', () => {
      expect(aContact().toSnapshot().companyId).toBeNull();
      expect(eventsOf(aContact())[0]).toEqual(['contacts.contact-created', expect.objectContaining({ companyId: null })]);
    });

    it('starts with the external identity of a product token, and records that it was linked without the external user id', () => {
      const contact = aContact({ identity: { productId: PRODUCT, externalUserId: 'user-4711' } });
      expect(contact.toSnapshot().identities).toEqual([{ productId: PRODUCT, externalUserId: 'user-4711' }]);
      expect(eventsOf(contact).map(([type]) => type)).toEqual(['contacts.contact-created', 'contacts.contact-identity-linked']);
      expect(contact.peekEvents()[1]?.payload).toEqual({ contactId: contact.id, productId: PRODUCT });
      expect(JSON.stringify(contact.peekEvents())).not.toContain('user-4711');
    });

    it.each([
      ['an address that is not one', { email: 'jane' }, 'email'],
      ['a blank name', { displayName: '   ' }, 'displayName'],
      ['a name over 200 characters', { displayName: 'x'.repeat(201) }, 'displayName'],
      ['a name with a line break (it ends up in message headers)', { displayName: 'Jane\r\nBcc: victim@example.test' }, 'displayName'],
      // Not control characters (category Cc) but line breaks all the same: Unicode's line and paragraph separators.
      ['a name with a line separator (U+2028)', { displayName: 'Jane\u2028Doe' }, 'displayName'],
      ['a name with a paragraph separator (U+2029)', { displayName: 'Jane\u2029Doe' }, 'displayName'],
      ['a name with a next line (U+0085)', { displayName: 'Jane\u0085Doe' }, 'displayName'],
      ['an external user id with a line separator', { identity: { productId: PRODUCT, externalUserId: 'u\u2028' } }, 'identity'],
      ['a name over 200 characters written with combining accents', { displayName: 'é'.repeat(201) }, 'displayName'],
      ['a company id that is not a UUID', { companyId: 'acme' }, 'companyId'],
      ['an identity of a product that is not a UUID', { identity: { productId: 'ibu', externalUserId: 'u' } }, 'identity'],
      ['an identity without an external user id', { identity: { productId: PRODUCT, externalUserId: '' } }, 'identity'],
      ['an external user id over 255 characters', { identity: { productId: PRODUCT, externalUserId: 'u'.repeat(256) } }, 'identity'],
      ['an external user id with a control character', { identity: { productId: PRODUCT, externalUserId: 'u\u0000' } }, 'identity'],
    ])('rejects %s', (_, override, field) => {
      expect(expectErr(Contact.create({ email: JANE, displayName: 'Jane Doe', ...override }, ctx()), InvalidContactDataError).field).toBe(field);
    });
  });

  describe('linkIdentity', () => {
    it('adds the identity and records it', () => {
      const contact = aContact();
      contact.acknowledgeEvents(contact.peekEvents());
      expectOk(contact.linkIdentity({ productId: PRODUCT, externalUserId: 'u-1' }, ctx()));
      expect(contact.hasIdentity({ productId: PRODUCT, externalUserId: 'u-1' })).toBe(true);
      expect(contact.isKnownIn(PRODUCT)).toBe(true);
      expect(contact.isKnownIn(OTHER_PRODUCT)).toBe(false);
      expect(eventsOf(contact)).toEqual([['contacts.contact-identity-linked', { contactId: contact.id, productId: PRODUCT }]]);
    });

    it('is idempotent, and one person can hold several accounts of a product', () => {
      const contact = aContact({ identity: { productId: PRODUCT, externalUserId: 'u-1' } });
      contact.acknowledgeEvents(contact.peekEvents());
      expectOk(contact.linkIdentity({ productId: PRODUCT, externalUserId: 'u-1' }, ctx()));
      expect(contact.peekEvents()).toEqual([]);
      expectOk(contact.linkIdentity({ productId: PRODUCT, externalUserId: 'u-2' }, ctx()));
      expect(contact.toSnapshot().identities).toHaveLength(2);
    });

    it('holds at most 20 identities', () => {
      const contact = aContact();
      for (let i = 0; i < 20; i += 1) expectOk(contact.linkIdentity({ productId: PRODUCT, externalUserId: `u-${i}` }, ctx()));
      expect(expectErr(contact.linkIdentity({ productId: PRODUCT, externalUserId: 'u-20' }, ctx()), InvalidContactDataError).field).toBe('identity');
    });
  });

  // ADR-0116 §3: the external identity of a customer of a group's widget is (groupId, sub), next to the (productId, sub) of a product's widget.
  describe('group identities (ADR-0116 §3)', () => {
    const GROUP = '00000000-0000-7000-8000-0000000000ee';

    it('creates a contact with a group identity, kept apart from the product identities: the group is no product that knows it', () => {
      const contact = aContact({ groupIdentity: { groupId: GROUP, externalUserId: 'u-1' } });
      expect(contact.hasGroupIdentity({ groupId: GROUP, externalUserId: 'u-1' })).toBe(true);
      expect(contact.toSnapshot()).toMatchObject({ identities: [], groupIdentities: [{ groupId: GROUP, externalUserId: 'u-1' }] });
      expect(contact.isKnownIn(GROUP)).toBe(false);
      // The ids only, under an event of its own: `contacts.contact-identity-linked` names the products that know a contact (ADR-0057), and a group is none.
      expect(eventsOf(contact)).toEqual([
        ['contacts.contact-created', { contactId: contact.id, companyId: null }],
        ['contacts.contact-group-identity-linked', { contactId: contact.id, groupId: GROUP }],
      ]);
    });

    it('links a group identity once, and a product identity with the same sub stays another identity', () => {
      const contact = aContact({ identity: { productId: PRODUCT, externalUserId: 'u-1' } });
      contact.acknowledgeEvents(contact.peekEvents());
      expectOk(contact.linkGroupIdentity({ groupId: GROUP, externalUserId: 'u-1' }, ctx()));
      expectOk(contact.linkGroupIdentity({ groupId: GROUP, externalUserId: 'u-1' }, ctx()));
      expect(contact.toSnapshot().groupIdentities).toEqual([{ groupId: GROUP, externalUserId: 'u-1' }]);
      expect(eventsOf(contact)).toEqual([['contacts.contact-group-identity-linked', { contactId: contact.id, groupId: GROUP }]]); // once: the second link changed nothing
      expect(contact.hasIdentity({ productId: PRODUCT, externalUserId: 'u-1' })).toBe(true);
      expect(contact.hasGroupIdentity({ groupId: GROUP, externalUserId: 'u-2' })).toBe(false);
    });

    it.each([
      ['a group that is not a UUID', { groupId: 'portal', externalUserId: 'u' }],
      ['no external user id', { groupId: GROUP, externalUserId: '' }],
      ['an external user id with a control character', { groupId: GROUP, externalUserId: 'u\u0000' }],
    ])('refuses a group identity with %s', (_, groupIdentity) => {
      expect(expectErr(Contact.create({ email: JANE, displayName: 'Jane Doe', groupIdentity }, ctx()), InvalidContactDataError).field).toBe('identity');
      expect(expectErr(aContact().linkGroupIdentity(groupIdentity, ctx()), InvalidContactDataError).field).toBe('identity');
    });

    it('counts group and product identities together against the 20 a contact may hold', () => {
      const contact = aContact();
      for (let i = 0; i < 20; i += 1) expectOk(contact.linkIdentity({ productId: PRODUCT, externalUserId: `u-${i}` }, ctx()));
      expect(expectErr(contact.linkGroupIdentity({ groupId: GROUP, externalUserId: 'g-1' }, ctx()), InvalidContactDataError).field).toBe('identity');
    });

    it('reads a snapshot stored before groups as a contact with no group identity', () => {
      const before: Partial<ContactSnapshot> = aContact().toSnapshot();
      delete before.groupIdentities;
      expect(Contact.fromSnapshot(before as Omit<ContactSnapshot, 'groupIdentities'>).toSnapshot().groupIdentities).toEqual([]);
    });
  });

  describe('changeDetails', () => {
    it('changes the address and the name, recording only that the details changed', () => {
      const contact = aContact();
      contact.acknowledgeEvents(contact.peekEvents());
      expect(expectOk(contact.changeDetails({ email: 'JANE@new.example.org', displayName: 'Jane D.' }, ctx()))).toEqual({ changed: true });
      expect(contact.toSnapshot()).toMatchObject({ email: 'jane@new.example.org', displayName: 'Jane D.' });
      expect(eventsOf(contact)).toEqual([['contacts.contact-details-changed', { contactId: contact.id }]]);
      expect(JSON.stringify(contact.peekEvents())).not.toMatch(/jane|new\.example/i);
    });

    it('changes nothing and records nothing when the details are the same, however they are typed', () => {
      const contact = aContact();
      contact.acknowledgeEvents(contact.peekEvents());
      expect(expectOk(contact.changeDetails({ email: ` ${JANE.toUpperCase()} `, displayName: ' Jane Doe ' }, ctx()))).toEqual({ changed: false });
      expect(expectOk(contact.changeDetails({}, ctx()))).toEqual({ changed: false });
      expect(contact.peekEvents()).toEqual([]);
    });

    it('rejects an invalid address or name, changing neither', () => {
      const contact = aContact();
      expect(expectErr(contact.changeDetails({ email: 'nope', displayName: 'New' }, ctx()), InvalidContactDataError).field).toBe('email');
      expect(expectErr(contact.changeDetails({ displayName: ' ' }, ctx()), InvalidContactDataError).field).toBe('displayName');
      expect(contact.toSnapshot()).toMatchObject({ email: JANE, displayName: 'Jane Doe' });
    });
  });

  describe('changeCompany', () => {
    it('links the contact to a company and records the change of company by id, with the reason of its route (ADR-0092 §1)', () => {
      const contact = aContact();
      contact.acknowledgeEvents(contact.peekEvents());
      expectOk(contact.changeCompany(COMPANY, 'DOMAIN_ADDED', ctx()));
      expectOk(contact.changeCompany(OTHER_COMPANY, 'CONTACT_LINK', ctx()));
      expect(contact.companyId).toBe(OTHER_COMPANY);
      expect(eventsOf(contact)).toEqual([
        ['contacts.contact-company-changed', { contactId: contact.id, from: null, to: COMPANY, reason: 'DOMAIN_ADDED' }],
        ['contacts.contact-company-changed', { contactId: contact.id, from: COMPANY, to: OTHER_COMPANY, reason: 'CONTACT_LINK' }],
      ]);
    });

    it('writes the change of company as schemaVersion 2, the version that carries the reason', () => {
      const contact = aContact();
      contact.acknowledgeEvents(contact.peekEvents());
      expectOk(contact.changeCompany(COMPANY, 'TICKET_LINK', ctx()));
      expect(contact.peekEvents().map((e) => e.schemaVersion)).toEqual([2]);
    });

    it('is idempotent, and rejects an id that is not a UUID', () => {
      const contact = aContact({ companyId: COMPANY });
      contact.acknowledgeEvents(contact.peekEvents());
      expectOk(contact.changeCompany(COMPANY, 'EMAIL_DOMAIN', ctx()));
      expect(contact.peekEvents()).toEqual([]);
      expect(expectErr(contact.changeCompany('acme', 'CONTACT_LINK', ctx()), InvalidContactDataError).field).toBe('companyId');
    });
  });

  describe('emailDomain (ADR-0092 §1)', () => {
    it('is the normalized domain of the address, and follows a change of address', () => {
      const contact = aContact({ email: 'Jane@Sub.ACME.example.com' });
      expect(contact.emailDomain).toBe('sub.acme.example.com');
      expectOk(contact.changeDetails({ email: 'jane@bücher.example' }, ctx()));
      expect(contact.emailDomain).toBe('xn--bcher-kva.example');
    });
  });

  describe('bounced address (ADR-0061 §8)', () => {
    const T1 = new Date('2026-10-01T10:00:00.000Z');
    const T2 = new Date('2026-10-02T10:00:00.000Z');
    const T3 = new Date('2026-10-03T10:00:00.000Z');
    const ctxAt = (now: Date): DomainContext => new DefaultDomainContextFactory(new FakeClock(now), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const settled = (): Contact => {
      const contact = aContact();
      contact.acknowledgeEvents(contact.peekEvents());
      return contact;
    };

    it('flags the current address with the date and the code, recording the contact id and the code only', () => {
      const contact = settled();
      expect(contact.flagBouncedAddress({ email: JANE.toUpperCase(), code: 'UNKNOWN_RECIPIENT', at: T1 }, ctxAt(T2))).toEqual({ flagged: true });
      expect(contact.toSnapshot().bouncedAddress).toEqual({ email: JANE, code: 'UNKNOWN_RECIPIENT', at: T1 });
      expect(eventsOf(contact)).toEqual([['contacts.contact-address-bounced', { contactId: contact.id, reason: 'UNKNOWN_RECIPIENT' }]]);
      expect(JSON.stringify(contact.peekEvents())).not.toMatch(/jane/i);
    });

    it('never flags an address that is not the current one: a bounce of an old address does not mark the new one', () => {
      const contact = settled();
      expect(contact.flagBouncedAddress({ email: 'old@acme.example.com', code: 'MAILBOX_FULL', at: T1 }, ctxAt(T2))).toEqual({ flagged: false });
      expect(contact.toSnapshot().bouncedAddress).toBeNull();
      expect(contact.peekEvents()).toEqual([]);
    });

    it('a repeated or older bounce changes nothing; a newer one replaces the date and the code', () => {
      const contact = settled();
      contact.flagBouncedAddress({ email: JANE, code: 'MAILBOX_FULL', at: T2 }, ctxAt(T2));
      contact.acknowledgeEvents(contact.peekEvents());
      expect(contact.flagBouncedAddress({ email: JANE, code: 'MAILBOX_FULL', at: T2 }, ctxAt(T3))).toEqual({ flagged: false });
      expect(contact.flagBouncedAddress({ email: JANE, code: 'OTHER', at: T1 }, ctxAt(T3))).toEqual({ flagged: false });
      expect(contact.peekEvents()).toEqual([]);
      expect(contact.flagBouncedAddress({ email: JANE, code: 'REJECTED', at: T3 }, ctxAt(T3))).toEqual({ flagged: true });
      expect(contact.toSnapshot().bouncedAddress).toEqual({ email: JANE, code: 'REJECTED', at: T3 });
    });

    it('clears the flag once, recording the code it cleared, and never takes back a bounce from before the clearing', () => {
      const contact = settled();
      contact.clearBouncedAddress(ctxAt(T1));
      expect(contact.peekEvents()).toEqual([]); // nothing to clear
      contact.flagBouncedAddress({ email: JANE, code: 'MAILBOX_FULL', at: T1 }, ctxAt(T1));
      contact.acknowledgeEvents(contact.peekEvents());
      contact.clearBouncedAddress(ctxAt(T2));
      contact.clearBouncedAddress(ctxAt(T3));
      expect(contact.toSnapshot()).toMatchObject({ bouncedAddress: null, bounceClearedAt: T2 });
      expect(eventsOf(contact)).toEqual([['contacts.contact-address-bounce-cleared', { contactId: contact.id, reason: 'MAILBOX_FULL' }]]);
      expect(contact.flagBouncedAddress({ email: JANE, code: 'OTHER', at: T1 }, ctxAt(T3))).toEqual({ flagged: false }); // a late event of a bounce before the clearing
      expect(contact.flagBouncedAddress({ email: JANE, code: 'OTHER', at: T3 }, ctxAt(T3))).toEqual({ flagged: true });
    });

    it('an authenticated e-mail from the current address settles every bounce recorded up to then, even before any flag exists', () => {
      const contact = settled();
      expect(contact.confirmAddress(JANE.toUpperCase(), ctxAt(T2))).toEqual({ changed: true });
      expect(contact.toSnapshot()).toMatchObject({ bouncedAddress: null, bounceClearedAt: T2 });
      expect(contact.peekEvents()).toEqual([]); // no flag was cleared: nothing to audit
      expect(contact.flagBouncedAddress({ email: JANE, code: 'MAILBOX_FULL', at: T1 }, ctxAt(T3))).toEqual({ flagged: false }); // processed after the e-mail
      expect(contact.flagBouncedAddress({ email: JANE, code: 'MAILBOX_FULL', at: T2 }, ctxAt(T3))).toEqual({ flagged: false });
      expect(contact.flagBouncedAddress({ email: JANE, code: 'MAILBOX_FULL', at: T3 }, ctxAt(T3))).toEqual({ flagged: true });
    });

    it('confirming the address clears a flag once, and changes nothing for another address or at the same instant', () => {
      const contact = settled();
      expect(contact.confirmAddress('old@acme.example.com', ctxAt(T2))).toEqual({ changed: false });
      expect(contact.toSnapshot().bounceClearedAt).toBeNull();
      contact.flagBouncedAddress({ email: JANE, code: 'MAILBOX_FULL', at: T1 }, ctxAt(T1));
      contact.acknowledgeEvents(contact.peekEvents());
      expect(contact.confirmAddress(JANE, ctxAt(T2))).toEqual({ changed: true });
      expect(contact.confirmAddress(JANE, ctxAt(T2))).toEqual({ changed: false });
      expect(contact.toSnapshot()).toMatchObject({ bouncedAddress: null, bounceClearedAt: T2 });
      expect(eventsOf(contact)).toEqual([['contacts.contact-address-bounce-cleared', { contactId: contact.id, reason: 'MAILBOX_FULL' }]]);
    });

    it('a change of address clears the flag; a change of name alone keeps it', () => {
      const contact = settled();
      contact.flagBouncedAddress({ email: JANE, code: 'MAILBOX_FULL', at: T1 }, ctxAt(T1));
      expectOk(contact.changeDetails({ displayName: 'Jane D.' }, ctxAt(T2)));
      expect(contact.toSnapshot().bouncedAddress).not.toBeNull();
      contact.acknowledgeEvents(contact.peekEvents());
      expectOk(contact.changeDetails({ email: 'jane@new.example.org' }, ctxAt(T2)));
      expect(contact.toSnapshot()).toMatchObject({ bouncedAddress: null, bounceClearedAt: T2 });
      expect(eventsOf(contact)).toEqual([
        ['contacts.contact-details-changed', { contactId: contact.id }],
        ['contacts.contact-address-bounce-cleared', { contactId: contact.id, reason: 'MAILBOX_FULL' }],
      ]);
    });
  });

  it('round-trips through a snapshot without sharing state', () => {
    const contact = aContact({ identity: { productId: PRODUCT, externalUserId: 'u-1' } });
    const snapshot = { ...contact.toSnapshot(), version: 3 };
    const copy = Contact.fromSnapshot(snapshot);
    expect(copy.toSnapshot()).toEqual(snapshot);
    snapshot.identities.push({ productId: OTHER_PRODUCT, externalUserId: 'tampered' });
    expect(copy.toSnapshot().identities).toHaveLength(1);
    expect(copy.peekEvents()).toEqual([]);
  });
});
