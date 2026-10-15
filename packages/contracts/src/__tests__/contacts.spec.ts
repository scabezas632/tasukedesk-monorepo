import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { contactListSchema, contactSchema, listContactsQuerySchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000c1';
const aContact = { id: ID, displayName: 'Jane Doe', companyId: null };

describe('contactSchema (ADR-0057: a contact as an agent reads it)', () => {
  it('accepts a contact with its address, for the help desk, and without it, for anybody else', () => {
    expect(contactSchema.parse({ ...aContact, email: 'jane@acme.example.com' }).email).toBe('jane@acme.example.com');
    const hidden = contactSchema.parse(aContact);
    expect(hidden).toEqual(aContact);
    expect(Object.keys(hidden)).not.toContain('email'); // absent, not empty
  });

  // A response schema is an allowlist (golden rule 7): the identities and the bookkeeping never leave, even if a use case handed them over by mistake.
  it('strips what it does not declare', () => {
    expect(JSON.stringify(contactSchema.parse({ ...aContact, identities: [{ externalUserId: 'u-7' }], knownInProductIds: [ID], version: 2 }))).not.toMatch(/identities|u-7|knownIn|version/);
  });

  it('declares named component ids for OpenAPI generation', () => {
    expect(z.globalRegistry.get(contactSchema)?.id).toBe('Contact');
    expect(z.globalRegistry.get(contactListSchema)?.id).toBe('ContactList');
  });
});

describe('listContactsQuerySchema', () => {
  it('takes a search, a company, a limit and a cursor, all optional; the search trimmed', () => {
    expect(listContactsQuerySchema.parse({})).toEqual({});
    expect(listContactsQuerySchema.parse({ q: '  ana  ', companyId: ID, limit: '10', cursor: 'abc' })).toEqual({ q: 'ana', companyId: ID, limit: 10, cursor: 'abc' });
  });

  it.each([
    ['an empty search', { q: '   ' }],
    ['a search over 100 characters', { q: 'a'.repeat(101) }],
    ['a parameter nobody declared', { email: 'jane@acme.example.com' }],
    ['a limit over 100', { limit: '101' }],
  ])('refuses %s', (_, query) => {
    expect(listContactsQuerySchema.safeParse(query).success).toBe(false);
  });
});
