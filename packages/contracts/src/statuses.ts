import { z } from 'zod';

const id = z.uuid();
/** The fixed categories of a status (ADR-0002). Kept equal to the API's `STATUS_CATEGORIES` by a test there. */
const statusCategory = z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);
/** The statuses the system moves tickets into by itself (ADR-0020, ADR-0035, ADR-0125); found by role, never by name. Kept equal to the API's `SyncRole` by a test there. */
const syncRole = z.enum(['INTERNAL_REVIEW', 'PENDING_COMMUNICATION', 'REOPEN', 'INFORMATION_REQUESTED']);
/** A status name as the domain keeps it: trimmed, in one Unicode form (so 100 characters are 100 however the accents were typed). `apps/api/test/statuses-contract-limits.spec.ts` ties the limit to the domain's. */
const statusName = z.string().trim().normalize('NFC').min(1).max(100);

/** One status of a product: its category is fixed for its life (golden rule 5), an archived one is kept for the tickets and workflow versions that refer to it. */
export const statusSchema = z.object({ id, name: z.string(), category: statusCategory, archived: z.boolean(), syncRole: syncRole.nullable() }).meta({ id: 'Status' });
export type Status = z.infer<typeof statusSchema>;

/**
 * What a PRODUCT_ADMIN reads of the statuses of a product (ADR-0017, ADR-0027): all of them, archived included, and which active NEW status takes new tickets. A catalog is
 * small and one per product, so it is not paged. A response schema is an allowlist: bookkeeping (the version) never leaves.
 */
export const statusCatalogSchema = z.object({ productId: id, defaultNewStatusId: id, statuses: z.array(statusSchema) }).meta({ id: 'StatusCatalog' });
export type StatusCatalog = z.infer<typeof statusCatalogSchema>;

/**
 * `POST /v1/products/:productId/statuses` (ADR-0002, ADR-0017): a PRODUCT_ADMIN adds a status to one of the fixed categories. STRICT: the product is the path's and a status
 * is never born a default or a sync status (those are the system's and the default's own route).
 */
export const addStatusRequestSchema = z.strictObject({ name: statusName, category: statusCategory }).meta({ id: 'AddStatusRequest' });
export type AddStatusRequest = z.infer<typeof addStatusRequestSchema>;

/** What adding a status answers: its id. */
export const statusCreatedSchema = z.object({ id }).meta({ id: 'StatusCreated' });
export type StatusCreated = z.infer<typeof statusCreatedSchema>;

/** `PUT /v1/products/:productId/statuses/:statusId/name` (ADR-0017): only the name changes; the category and the sync role never do (golden rule 5). STRICT. */
export const renameStatusRequestSchema = z.strictObject({ name: statusName }).meta({ id: 'RenameStatusRequest' });
export type RenameStatusRequest = z.infer<typeof renameStatusRequestSchema>;

/** `PUT /v1/products/:productId/default-new-status` (ADR-0018, ADR-0020): which active NEW status takes new tickets. The id is a UUID in any letter case. STRICT. */
export const setDefaultNewStatusRequestSchema = z.strictObject({ statusId: id }).meta({ id: 'SetDefaultNewStatusRequest' });
export type SetDefaultNewStatusRequest = z.infer<typeof setDefaultNewStatusRequestSchema>;
