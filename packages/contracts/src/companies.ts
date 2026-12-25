import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();

/** What a platform admin reads of a company (ADR-0032): its name and its e-mail domains, normalized. Neither is personal data. A response schema is an allowlist: bookkeeping never leaves. */
export const companySchema = z.object({ id, name: z.string(), domains: z.array(z.string()) }).meta({ id: 'Company' });
export type Company = z.infer<typeof companySchema>;

/** The page of `GET /v1/companies`: the registry, newest first. STRICT: a parameter nobody declared is refused, not ignored. */
export const listCompaniesQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema }); // no component of its own: the document expands the properties of a query schema into the parameters
export type ListCompaniesQuery = z.infer<typeof listCompaniesQuerySchema>;

/** One page of `GET /v1/companies`: the companies, newest first, and where the next page begins (`null` when this one was the last). */
export const companyListSchema = z.object({ items: z.array(companySchema), nextCursor: z.string().nullable() }).meta({ id: 'CompanyList' });
export type CompanyList = z.infer<typeof companyListSchema>;

/**
 * `POST /v1/companies` (ADR-0032): a platform admin adds a company to the registry shared by every product. STRICT on purpose: the domains are added one by one (each one is
 * checked against the free mailbox providers and the other companies). The name is trimmed and kept in one Unicode form as the domain keeps it;
 * `apps/api/test/companies-contract-limits.spec.ts` ties its limit to the domain's.
 */
export const createCompanyRequestSchema = z.strictObject({ name: z.string().trim().normalize('NFC').min(1).max(200) }).meta({ id: 'CreateCompanyRequest' });
export type CreateCompanyRequest = z.infer<typeof createCompanyRequestSchema>;

/** What creating a company answers: its id. */
export const companyCreatedSchema = z.object({ id }).meta({ id: 'CompanyCreated' });
export type CompanyCreated = z.infer<typeof companyCreatedSchema>;

/**
 * `PUT /v1/companies/:companyId/name` (ADR-0032, updated): a platform admin renames a company. The same name rules as the creation (trimmed, one Unicode form, 1 to 200 characters;
 * `apps/api/test/companies-contract-limits.spec.ts` ties the limit to the domain's), and the same uniqueness: another company's name, however it is typed, is a 409. STRICT.
 */
export const renameCompanyRequestSchema = z.strictObject({ name: z.string().trim().normalize('NFC').min(1).max(200) }).meta({ id: 'RenameCompanyRequest' });
export type RenameCompanyRequest = z.infer<typeof renameCompanyRequestSchema>;

/**
 * `POST /v1/companies/:companyId/domains` (ADR-0032): a platform admin gives a company an e-mail domain, which is how an address finds its company. The wire only bounds the
 * text as the admin typed it (`@acme.example.com` and mixed case are fine): what a domain IS (a plain DNS name, never a free mailbox provider, never another company's) belongs
 * to the domain layer, which answers INVALID_COMPANY_DATA naming the field and never the value. STRICT.
 */
export const addCompanyDomainRequestSchema = z.strictObject({ domain: z.string().min(1).max(512) }).meta({ id: 'AddCompanyDomainRequest' });
export type AddCompanyDomainRequest = z.infer<typeof addCompanyDomainRequestSchema>;

/** `PUT /v1/products/:productId/contacts/:contactId/company` (ADR-0032): a PRODUCT_ADMIN of a product whose token identified the contact, or where they have a ticket, links it to a company, or unlinks it with `null`. The id is a UUID in any letter case. STRICT. */
export const linkContactCompanyRequestSchema = z.strictObject({ companyId: id.nullable() }).meta({ id: 'LinkContactCompanyRequest' });
export type LinkContactCompanyRequest = z.infer<typeof linkContactCompanyRequestSchema>;
