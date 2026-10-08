import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { addCompanyDomainRequestSchema, companyCreatedSchema, companyListSchema, companySchema, createCompanyRequestSchema, linkContactCompanyRequestSchema, listCompaniesQuerySchema, renameCompanyRequestSchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';

const aCompany = { id: ID, name: 'Acme Construcciones', domains: ['acme.example.com', 'acme.cl'] };

describe('companySchema (what a platform admin reads of a company)', () => {
  it('accepts a company with its name and its domains, which may be none', () => {
    expect(companySchema.parse(aCompany)).toEqual(aCompany);
    expect(companySchema.parse({ ...aCompany, domains: [] }).domains).toEqual([]);
  });

  // A response schema is an allowlist (golden rule 7): bookkeeping never leaves, even if a use case handed it over by mistake.
  it('strips what it does not declare', () => {
    expect(JSON.stringify(companySchema.parse({ ...aCompany, version: 3, nameKey: 'acme' }))).not.toMatch(/version|nameKey/);
  });

  it.each([
    ['an id that is not a UUID', { id: 'company' }],
    ['domains that are not a list', { domains: 'acme.cl' }],
    ['no name', { name: undefined }],
  ])('refuses %s', (_, change) => {
    expect(companySchema.safeParse({ ...aCompany, ...change }).success).toBe(false);
  });

  it('declares named component ids for OpenAPI generation', () => {
    expect(z.globalRegistry.get(companySchema)?.id).toBe('Company');
    expect(z.globalRegistry.get(companyListSchema)?.id).toBe('CompanyList');
    expect(z.globalRegistry.get(companyCreatedSchema)?.id).toBe('CompanyCreated');
  });
});

describe('companyListSchema and listCompaniesQuerySchema (GET /v1/companies)', () => {
  it('is a page: the companies, and where the next one begins (null on the last)', () => {
    expect(companyListSchema.parse({ items: [aCompany], nextCursor: null })).toEqual({ items: [aCompany], nextCursor: null });
    expect(companyListSchema.safeParse({ items: [aCompany] }).success).toBe(false);
  });

  it('reads the page from the query string (text) and refuses what nobody declared', () => {
    expect(listCompaniesQuerySchema.parse({ limit: '10', cursor: 'abc' })).toEqual({ limit: 10, cursor: 'abc' });
    for (const query of [{ limit: '0' }, { limit: '101' }, { cursor: '' }, { name: 'acme' }]) expect(listCompaniesQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(false);
  });
});

describe('createCompanyRequestSchema (POST /v1/companies, ADR-0032)', () => {
  it('takes a name, trimmed and in one Unicode form as the domain keeps it', () => {
    expect(createCompanyRequestSchema.parse({ name: 'Acme' })).toEqual({ name: 'Acme' });
    expect(createCompanyRequestSchema.parse({ name: '  Construcción  ' }).name).toBe('Construcción');
    expect(createCompanyRequestSchema.parse({ name: 'Construcción' }).name).toBe('Construcción');
  });

  // STRICT: the domains are added one by one (each one is checked against the free providers and the other companies), so nothing else rides along.
  it.each([
    ['no name', {}],
    ['a blank name', { name: '   ' }],
    ['a name over 200 characters', { name: 'x'.repeat(201) }],
    ['domains in the body', { name: 'Acme', domains: ['acme.cl'] }],
    ['an id in the body', { name: 'Acme', id: ID }],
  ])('refuses %s', (_, request) => {
    expect(createCompanyRequestSchema.safeParse(request).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(createCompanyRequestSchema)?.id).toBe('CreateCompanyRequest');
  });
});

describe('addCompanyDomainRequestSchema (POST /v1/companies/:companyId/domains, ADR-0032)', () => {
  it('takes the text of a domain as an admin types it: what a domain IS (a plain DNS name, never a free mailbox provider) belongs to the domain layer', () => {
    for (const domain of ['acme.example.com', '@acme.example.com', '  ACME.example.com ', 'acme.com/path', 'ada@example.test']) {
      expect(addCompanyDomainRequestSchema.parse({ domain }).domain).toBe(domain);
    }
  });

  it.each([
    ['no domain', {}],
    ['an empty domain', { domain: '' }],
    ['a domain that is not text', { domain: 7 }],
    ['a domain over 512 characters', { domain: 'a'.repeat(513) }],
    ['a company in the body', { domain: 'acme.cl', companyId: ID }],
  ])('refuses %s', (_, request) => {
    expect(addCompanyDomainRequestSchema.safeParse(request).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(addCompanyDomainRequestSchema)?.id).toBe('AddCompanyDomainRequest');
  });
});

describe('linkContactCompanyRequestSchema (PUT /v1/products/:productId/contacts/:contactId/company, ADR-0032)', () => {
  it('takes the id of a company, in any letter case, or null to unlink', () => {
    expect(linkContactCompanyRequestSchema.parse({ companyId: ID })).toEqual({ companyId: ID });
    expect(linkContactCompanyRequestSchema.parse({ companyId: ID.toUpperCase() }).companyId).toBe(ID.toUpperCase());
    expect(linkContactCompanyRequestSchema.parse({ companyId: null })).toEqual({ companyId: null });
  });

  it.each([
    ['no company', {}],
    ['a company that is not a UUID', { companyId: 'acme' }],
    ['an undefined company', { companyId: undefined }],
    ['a contact in the body', { companyId: ID, contactId: ID }],
    ['an e-mail address in the body', { companyId: ID, email: 'ada@example.test' }],
  ])('refuses %s', (_, request) => {
    expect(linkContactCompanyRequestSchema.safeParse(request).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(linkContactCompanyRequestSchema)?.id).toBe('LinkContactCompanyRequest');
  });
});

describe('renameCompanyRequestSchema (PUT /v1/companies/:companyId/name)', () => {
  it('takes a name the way the creation does: trimmed and in one Unicode form', () => {
    expect(renameCompanyRequestSchema.parse({ name: '  Construcción  ' }).name).toBe('Construcción');
    expect(renameCompanyRequestSchema.parse({ name: 'Construccio\u0301n' }).name).toBe('Construcción');
  });

  it.each([
    ['no name', {}],
    ['a blank name', { name: '   ' }],
    ['a name over 200 characters', { name: 'x'.repeat(201) }],
    ['a name that is not text', { name: 7 }],
    ['anything next to it', { name: 'Acme', domains: ['acme.cl'] }],
  ])('refuses %s', (_, body) => {
    expect(renameCompanyRequestSchema.safeParse(body).success).toBe(false);
  });
});
