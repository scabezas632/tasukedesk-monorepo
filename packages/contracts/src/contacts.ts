import { z } from 'zod';
import { frozenMark } from './frozen-data.js';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();

/**
 * A contact as an agent reads it in the directory (ADR-0057). `email` is OPTIONAL on purpose: it travels only to the help desk of a product that knows the contact, and for
 * everybody else the field is absent, never empty (the use case's policy decides; this schema is an allowlist and strips anything else, the external identities included).
 */
export const contactSchema = z
  .object({ id, displayName: z.string(), companyId: id.nullable(), companyName: z.string().nullable(), email: z.string().optional(), ...frozenMark })
  .meta({ id: 'Contact' });
export type Contact = z.infer<typeof contactSchema>;

/**
 * The query of `GET /v1/contacts`: a listing WITHOUT free text. No personal data travels in a query string (decision of the product owner, 2026-10-15: proxies and access logs
 * keep URLs), so a search is `POST /v1/contacts/search`. `productId` narrows to one product of the agent and `companyId` to one company (any text up to a bound: what is not an
 * id of a company matches nothing). STRICT: a parameter nobody declared, `q` included, is refused, not ignored.
 */
export const listContactsQuerySchema = z.strictObject({
  productId: z.string().min(1).max(100).optional(),
  companyId: z.string().min(1).max(100).optional(),
  limit: pageLimitSchema,
  cursor: pageCursorSchema,
}); // no component of its own: the document expands the properties of a query schema into the parameters
export type ListContactsQuery = z.infer<typeof listContactsQuerySchema>;

/**
 * `POST /v1/contacts/search` (ADR-0057): a READ whose text travels in the body, never in the URL. `q` is a name, a company or (for the help desk only) an address, or the
 * beginning of one; the filters and the page are the listing's. It writes nothing and answers 200 with a page. STRICT.
 */
export const searchContactsRequestSchema = z
  .strictObject({
    q: z.string().trim().min(1).max(100),
    productId: z.string().min(1).max(100).optional(),
    companyId: z.string().min(1).max(100).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    cursor: pageCursorSchema,
  })
  .meta({ id: 'SearchContactsRequest' });
export type SearchContactsRequest = z.infer<typeof searchContactsRequestSchema>;

/** One page of `GET /v1/contacts` or of `POST /v1/contacts/search`: the contacts, newest first, and where the next page begins (`null` when this one was the last). */
export const contactListSchema = z.object({ items: z.array(contactSchema), nextCursor: z.string().nullable() }).meta({ id: 'ContactList' });
export type ContactList = z.infer<typeof contactListSchema>;
