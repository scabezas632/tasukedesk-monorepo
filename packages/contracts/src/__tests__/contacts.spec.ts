import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { contactListSchema, contactSchema, listContactsQuerySchema, searchContactsRequestSchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000c1';
const aContact = { id: ID, displayName: 'Jane Doe', companyId: null, companyName: null };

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

describe('contactSchema: the company', () => {
  it('carries the name of the company with its id, or null for both', () => {
    expect(contactSchema.parse({ ...aContact, companyId: ID, companyName: 'Acme' })).toMatchObject({ companyId: ID, companyName: 'Acme' });
    expect(contactSchema.safeParse({ ...aContact, companyName: undefined }).success).toBe(false);
  });
});

// The product decided that no personal data travels in a query string (proxies and access logs keep URLs): the free text goes in the body of a search.
describe('listContactsQuerySchema (GET: a listing without free text)', () => {
  it('takes a product, a company, a limit and a cursor, all optional', () => {
    expect(listContactsQuerySchema.parse({})).toEqual({});
    expect(listContactsQuerySchema.parse({ productId: ID, companyId: ID, limit: '10', cursor: 'abc' })).toEqual({ productId: ID, companyId: ID, limit: 10, cursor: 'abc' });
  });

  it.each([
    ['a free text search', { q: 'ana' }],
    ['a parameter nobody declared', { email: 'jane@acme.example.com' }],
    ['a limit over 100', { limit: '101' }],
  ])('refuses %s', (_, query) => {
    expect(listContactsQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('searchContactsRequestSchema (POST /v1/contacts/search: a read whose text travels in the body)', () => {
  it('takes the text, trimmed, and the filters and page of the listing', () => {
    expect(searchContactsRequestSchema.parse({ q: '  ana  ' })).toEqual({ q: 'ana' });
    expect(searchContactsRequestSchema.parse({ q: 'ana', productId: ID, companyId: ID, limit: 10, cursor: 'abc' })).toEqual({ q: 'ana', productId: ID, companyId: ID, limit: 10, cursor: 'abc' });
  });

  it.each([
    ['no text', {}],
    ['an empty text', { q: '   ' }],
    ['a text over 100 characters', { q: 'a'.repeat(101) }],
    ['a limit that is text', { q: 'ana', limit: '10' }],
    ['a limit of zero', { q: 'ana', limit: 0 }],
    ['a field nobody declared', { q: 'ana', email: 'jane@acme.example.com' }],
  ])('refuses %s', (_, body) => {
    expect(searchContactsRequestSchema.safeParse(body).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(searchContactsRequestSchema)?.id).toBe('SearchContactsRequest');
  });
});
