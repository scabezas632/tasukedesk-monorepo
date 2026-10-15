import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();

/**
 * A contact as an agent reads it in the directory (ADR-0057). `email` is OPTIONAL on purpose: it travels only to the help desk of a product that knows the contact, and for
 * everybody else the field is absent, never empty (the use case's policy decides; this schema is an allowlist and strips anything else, the external identities included).
 */
export const contactSchema = z
  .object({ id, displayName: z.string(), companyId: id.nullable(), email: z.string().optional() })
  .meta({ id: 'Contact' });
export type Contact = z.infer<typeof contactSchema>;

/**
 * The query of `GET /v1/contacts`. `q` is a name, a company or (for the help desk only) an address, or the beginning of one; `companyId` keeps the contacts of one company
 * (any text up to a bound: what is not a company's id matches nothing). STRICT: a parameter nobody declared is refused, not ignored.
 */
export const listContactsQuerySchema = z.strictObject({
  q: z.string().trim().min(1).max(100).optional(),
  companyId: z.string().min(1).max(100).optional(),
  limit: pageLimitSchema,
  cursor: pageCursorSchema,
}); // no component of its own: the document expands the properties of a query schema into the parameters
export type ListContactsQuery = z.infer<typeof listContactsQuerySchema>;

/** One page of `GET /v1/contacts`: the contacts, newest first, and where the next page begins (`null` when this one was the last). */
export const contactListSchema = z.object({ items: z.array(contactSchema), nextCursor: z.string().nullable() }).meta({ id: 'ContactList' });
export type ContactList = z.infer<typeof contactListSchema>;
