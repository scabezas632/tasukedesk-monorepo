import { z } from 'zod';

const instant = z.iso.datetime();
/** ADR-0079 §9: the requests per minute of the account's plan, 200 (Team) by default and at most 2500 (Enterprise Plus, High Volume). */
const requestsPerMinute = z.number().int().min(1).max(2500);

/**
 * `PUT /v1/imports/zendesk/connection` (ADR-0079 §2): an administrator of the organization connects its Zendesk account with the subdomain
 * (`<subdomain>.zendesk.com`), the address of a Zendesk administrator and their API token. The API tests them with a read-only call before keeping them, and
 * keeps the token SEALED: it is write-only and never returned. 409 `SECRET_SEALING_NOT_CONFIGURED` when the installation has no master key; 422
 * `ZENDESK_CONNECTION_REFUSED` (with `field` and `reason`) when Zendesk refuses them; 503 `ZENDESK_UNAVAILABLE` when it cannot be reached.
 */
export const connectZendeskRequestSchema = z
  .strictObject({
    /** A DNS label; the API answers 422 `INVALID_ZENDESK_CONNECTION` naming the field for anything else (a dot, a full host). */
    subdomain: z.string().trim().min(1).max(63),
    email: z.email().max(254),
    apiToken: z.string().min(1).max(512),
    /** Left out: 200. */
    requestsPerMinute: requestsPerMinute.optional(),
  })
  .meta({ id: 'ConnectZendeskRequest' });
export type ConnectZendeskRequest = z.infer<typeof connectZendeskRequestSchema>;

/** How the last test of the credentials went: a closed set, never a provider message. */
export const ZENDESK_CONNECTION_TEST_OUTCOMES = ['OK', 'UNAUTHORIZED', 'NOT_FOUND', 'NOT_ADMIN', 'UNAVAILABLE', 'UNEXPECTED_RESPONSE'] as const;
export const zendeskConnectionTestSchema = z.strictObject({ at: instant, outcome: z.enum(ZENDESK_CONNECTION_TEST_OUTCOMES) }).meta({ id: 'ZendeskConnectionTest' });

/** What the panel shows of the connection (ADR-0079 §2): never the token. */
export const zendeskConnectionSchema = z
  .strictObject({
    subdomain: z.string(),
    email: z.string(),
    requestsPerMinute,
    connectedAt: instant,
    lastTest: zendeskConnectionTestSchema.nullable(),
  })
  .meta({ id: 'ZendeskConnection' });
export type ZendeskConnectionView = z.infer<typeof zendeskConnectionSchema>;

/** `GET /v1/imports/zendesk/connection`: the connection, or `null` while the organization has none. */
export const zendeskConnectionStatusSchema = z.strictObject({ connection: zendeskConnectionSchema.nullable() }).meta({ id: 'ZendeskConnectionStatus' });
export type ZendeskConnectionStatus = z.infer<typeof zendeskConnectionStatusSchema>;

/** A Zendesk id, as the mapping file writes it: decimal digits. */
const zendeskId = z.string().regex(/^\d{1,20}$/);
const catalogEntry = z.strictObject({ id: zendeskId, name: z.string(), active: z.boolean().optional() });

/**
 * `GET /v1/imports/zendesk/catalog` (ADR-0079 §3): the brands, groups and custom statuses of the connected Zendesk account, for the mapping editor. Ids as
 * the mapping file writes them. `active` when Zendesk says it; a custom status also carries its Zendesk category (`new`, `open`, `pending`, `hold`, `solved`)
 * when Zendesk says it. 409 `ZENDESK_NOT_CONNECTED` without a connection.
 */
export const zendeskCatalogSchema = z
  .strictObject({
    brands: z.array(catalogEntry),
    groups: z.array(catalogEntry),
    customStatuses: z.array(catalogEntry.extend({ category: z.string().optional() })),
  })
  .meta({ id: 'ZendeskCatalog' });
export type ZendeskCatalog = z.infer<typeof zendeskCatalogSchema>;

/** The Zendesk priorities a mapping can name, and the fixed Tasuke priorities (ADR-0020) they map to. */
export const ZENDESK_MAPPING_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
const tasukePriority = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
const mappingZendeskId = z.string().regex(/^\d+$/, { error: 'zendesk_mapping.id.not_numeric' });
const mappingTasukeId = z.uuid({ error: 'zendesk_mapping.id.not_uuid' });

/**
 * The mapping of the Zendesk import (ADR-0078 §3, ADR-0079 §3) in EXACTLY the format of the `import zendesk` command's `--mapping` file, which reads it with
 * this schema too, so a file tried with the command and a run from the panel use the same thing. Strict, so a misspelt section is refused: each brand (by
 * Zendesk id, as a JSON key) → the product and its connected support mailbox; optionally each group → a team, each custom status → a status, and the
 * priorities that differ from the default. Messages are codes (`zendesk_mapping.*`), never a value.
 */
export const zendeskMappingSchema = z
  .strictObject({
    brands: z.record(mappingZendeskId, z.strictObject({ productId: mappingTasukeId, mailboxAddress: z.email({ error: 'zendesk_mapping.mailbox.not_email' }) })),
    groups: z.record(mappingZendeskId, mappingTasukeId).optional(),
    customStatuses: z.record(mappingZendeskId, mappingTasukeId).optional(),
    priorities: z.partialRecord(z.enum(ZENDESK_MAPPING_PRIORITIES), tasukePriority).optional(),
  })
  .meta({ id: 'ZendeskMapping' });
export type ZendeskMapping = z.infer<typeof zendeskMappingSchema>;

/**
 * `PUT /v1/imports/zendesk/setup` (ADR-0079 §3): the mapping of the editor. Tasuke checks what it names: 422 `ZENDESK_IMPORT_SETUP_REFUSED` (`field`: the
 * section, `reason`) for a product that takes no tickets, a mailbox not connected to that product, a team or status of none of the mapped products; 409
 * `ZENDESK_IMPORT_FINISHED` once the migration finished (until the organization connects again).
 */
export const saveZendeskImportSetupRequestSchema = z.strictObject({ mapping: zendeskMappingSchema }).meta({ id: 'SaveZendeskImportSetupRequest' });
export type SaveZendeskImportSetupRequest = z.infer<typeof saveZendeskImportSetupRequestSchema>;

/** The setup of the import: the mapping, when it was saved, when the migration finished (null while open), and whether a run can start from it (a brand). */
export const zendeskImportSetupSchema = z
  .strictObject({ mapping: zendeskMappingSchema, updatedAt: instant, finishedAt: instant.nullable(), complete: z.boolean() })
  .meta({ id: 'ZendeskImportSetup' });
export type ZendeskImportSetupView = z.infer<typeof zendeskImportSetupSchema>;

/** `GET /v1/imports/zendesk/setup`: the setup, or `null` while the organization saved none. */
export const zendeskImportSetupStatusSchema = z.strictObject({ setup: zendeskImportSetupSchema.nullable() }).meta({ id: 'ZendeskImportSetupStatus' });
export type ZendeskImportSetupStatus = z.infer<typeof zendeskImportSetupStatusSchema>;
