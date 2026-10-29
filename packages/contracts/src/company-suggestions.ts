import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

/**
 * ADR-0092 §3: a domain the organization admin may want to register as a company: not a free mailbox provider, owned by no company, with `contactCount` (at
 * least one) contacts of that exact domain and no company. Only the domain and the number: never the contacts, their names or addresses (ADR-0057 §2). A
 * response schema is an allowlist: the id the audit trail keeps never leaves.
 */
export const companySuggestionSchema = z.object({ domain: z.string(), contactCount: z.int().min(1), dismissed: z.boolean() }).meta({ id: 'CompanySuggestion' });
export type CompanySuggestion = z.infer<typeof companySuggestionSchema>;

/**
 * The page of `GET /v1/company-suggestions`: the dismissed suggestions only with `includeDismissed=true` (each one flagged). STRICT: a parameter nobody declared is
 * refused, not ignored.
 */
export const listCompanySuggestionsQuerySchema = z.strictObject({ includeDismissed: z.stringbool().optional(), limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListCompanySuggestionsQuery = z.infer<typeof listCompanySuggestionsQuerySchema>;

/**
 * One page of `GET /v1/company-suggestions`: the domains with the most contacts without company first, and where the next page begins (`null` when this one was
 * the last). A page may hold fewer rows than the limit while a next one exists: each row is counted again as it is read, and one that stopped being a suggestion
 * is left out.
 */
export const companySuggestionListSchema = z.object({ items: z.array(companySuggestionSchema), nextCursor: z.string().nullable() }).meta({ id: 'CompanySuggestionList' });
export type CompanySuggestionList = z.infer<typeof companySuggestionListSchema>;
