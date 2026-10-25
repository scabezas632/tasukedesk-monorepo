import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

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

const targetId = z.uuid();
/** The fixed categories of a status (ADR-0002), as in `statuses.ts`. */
const targetStatusCategory = z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);

/**
 * One product a mapping may name (ADR-0079 §3): one that takes tickets, with the addresses of its connected support mailbox, its teams and its active statuses (by id,
 * name and category). Configuration of the organization only: no member, no customer, no ticket.
 */
export const zendeskImportTargetProductSchema = z
  .strictObject({
    id: targetId,
    name: z.string(),
    prefix: z.string(),
    mailboxes: z.array(z.strictObject({ address: z.string() })),
    teams: z.array(z.strictObject({ id: targetId, name: z.string() })),
    statuses: z.array(z.strictObject({ id: targetId, name: z.string(), category: targetStatusCategory })),
  })
  .meta({ id: 'ZendeskImportTargetProduct' });

/**
 * `GET /v1/imports/zendesk/targets` (ADR-0079 §3): what the mapping editor maps brands, groups and custom statuses to, for the organization administrator (TENANT_ADMIN), who
 * may hold no role in any product (the product reads are its members', ADR-0038). Products sorted by name.
 */
export const zendeskImportTargetsSchema = z.strictObject({ products: z.array(zendeskImportTargetProductSchema) }).meta({ id: 'ZendeskImportTargets' });
export type ZendeskImportTargets = z.infer<typeof zendeskImportTargetsSchema>;

/** Why a run of the Zendesk import failed (ADR-0079 §4): a closed set of codes, never a provider message. The events say it too. */
export const ZENDESK_IMPORT_RUN_FAILURE_REASONS = [
  'ZENDESK_UNAUTHORIZED',
  'ZENDESK_FORBIDDEN',
  'ZENDESK_NOT_FOUND',
  'ZENDESK_REJECTED',
  'ZENDESK_MALFORMED',
  'ZENDESK_TOO_LARGE',
  'ZENDESK_UNAVAILABLE',
  'CONNECTION_UNAVAILABLE',
  'MAPPING_INVALID',
  'RETRIES_EXHAUSTED',
  'WRITE_REFUSED',
  'ABANDONED',
] as const;
export const zendeskImportRunFailureReasonSchema = z.enum(ZENDESK_IMPORT_RUN_FAILURE_REASONS);

/** The outcome of one item of a run (ADR-0078 §1): `pending` until the import phase reaches it. */
export const ZENDESK_IMPORT_ITEM_OUTCOMES = ['pending', 'imported', 'updated', 'skipped', 'rejected', 'left_out', 'failed', 'would_import', 'would_update'] as const;
const count = z.number().int().min(0);
/** Counts by a reason code (`already_imported`, `unmapped_brand`, ...). */
const countsByReason = z.record(z.string(), count);
const reasonCode = z.string().regex(/^[a-z][a-z0-9_]*$/).max(64);

/**
 * `POST /v1/imports/zendesk/runs` (ADR-0079 §4): «Vista previa» (`dryRun: true`) or «Importar». `includeClosed` is the advanced option «incluir cerrados», off
 * when left out. `createdSince` («Importar tickets creados desde», ADR-0079 «Actualización (2026-10-25)»): an ISO 8601 date-time; only tickets created at or
 * after it are imported. A cutover pass inherits the cutoff of the import it resumes: another one, or one in the future, is 422 `INVALID_ZENDESK_IMPORT_RUN`
 * (`field: 'createdSince'`, `reason`). Strict: a misspelt option is refused rather than ignored.
 */
export const startZendeskImportRunRequestSchema = z
  .strictObject({ dryRun: z.boolean(), includeClosed: z.boolean().optional(), createdSince: z.iso.datetime({ offset: true }).optional() })
  .meta({ id: 'StartZendeskImportRunRequest' });
export type StartZendeskImportRunRequest = z.infer<typeof startZendeskImportRunRequestSchema>;

/**
 * A run of the import as the panel follows it (ADR-0079 §5): its state and phase, its options, where it started (a time, or the saved cursor of an earlier
 * run, never the cursor itself), its created-since cutoff, who started it, whether a cancel was asked, its instants, why it failed and its counters
 * (`collected` every ticket of the export; `skipped`, `rejected` and `leftOut` by reason code: `unmapped_brand` and `created_before_start` are counted with
 * no item). Never a ticket, a subject or an address.
 */
export const zendeskImportRunSchema = z
  .strictObject({
    id: z.uuid(),
    state: z.enum(['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED']),
    phase: z.enum(['COLLECTING', 'IMPORTING']),
    dryRun: z.boolean(),
    includeClosed: z.boolean(),
    start: z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('START_TIME'), startTime: instant }), z.strictObject({ kind: z.literal('CURSOR') })]),
    /** The created-since cutoff: tickets created before it are left out (`created_before_start`). Null: none. */
    createdSince: instant.nullable(),
    startedBy: z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('AGENT'), agentId: z.uuid() }), z.strictObject({ kind: z.literal('SYSTEM') })]),
    cancelRequested: z.boolean(),
    queuedAt: instant,
    startedAt: instant.nullable(),
    finishedAt: instant.nullable(),
    /** When it last moved (a page, an item, its end): a run that stops moving is ended by the sweep as `ABANDONED`. */
    lastProgressAt: instant,
    failureReason: zendeskImportRunFailureReasonSchema.nullable(),
    counters: z.strictObject({
      collected: count,
      imported: count,
      updated: count,
      skipped: countsByReason,
      rejected: countsByReason,
      leftOut: countsByReason,
      failed: count,
      wouldImport: count,
      wouldUpdate: count,
      attachmentsSkipped: count,
      sideConversations: count,
    }),
  })
  .meta({ id: 'ZendeskImportRun' });
export type ZendeskImportRunView = z.infer<typeof zendeskImportRunSchema>;

/**
 * The answer of a start: the run, and the run whose saved cursor it resumes from (the cutover pass of ADR-0079 §6: an import after a complete one), null
 * when it reads the export from the beginning (a first import, every preview).
 */
export const startedZendeskImportRunSchema = z.strictObject({ run: zendeskImportRunSchema, resumedFromRunId: z.uuid().nullable() }).meta({ id: 'StartedZendeskImportRun' });
export type StartedZendeskImportRun = z.infer<typeof startedZendeskImportRunSchema>;

/** `GET /v1/imports/zendesk/runs/current`: the active run, else the newest one, else null (ADR-0079 §5: the panel opens on it after a reload). */
export const currentZendeskImportRunSchema = z.strictObject({ run: zendeskImportRunSchema.nullable() }).meta({ id: 'CurrentZendeskImportRun' });
export type CurrentZendeskImportRun = z.infer<typeof currentZendeskImportRunSchema>;

/** `GET /v1/imports/zendesk/runs`: the runs of the organization, newest first. */
/** The query of `GET /v1/imports/zendesk/runs`: a page (1 to 100, 25 by default). */
export const listZendeskImportRunsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListZendeskImportRunsQuery = z.infer<typeof listZendeskImportRunsQuerySchema>;

export const zendeskImportRunListSchema = z.strictObject({ items: z.array(zendeskImportRunSchema), nextCursor: z.string().nullable() }).meta({ id: 'ZendeskImportRunList' });
export type ZendeskImportRunList = z.infer<typeof zendeskImportRunListSchema>;

/**
 * One item of a run, as the run's table shows it (ADR-0079 §5): the Zendesk id, the Tasuke number, the outcome with its reason (and the field of a
 * rejection, the code of a failure), the comments written and the files that were not imported, by name. Never a subject, a body or an address.
 */
export const zendeskImportItemSchema = z
  .strictObject({
    zendeskId: z.string().regex(/^\d{1,20}$/),
    outcome: z.enum(ZENDESK_IMPORT_ITEM_OUTCOMES),
    number: z.string().optional(),
    comments: count.optional(),
    reason: z.string().optional(),
    field: z.string().optional(),
    error: z.string().optional(),
    sideConversations: count.optional(),
    attachmentsSkipped: z.array(z.strictObject({ commentId: z.string(), fileName: z.string(), reason: z.string() })),
  })
  .meta({ id: 'ZendeskImportItem' });
export const zendeskImportItemListSchema = z.strictObject({ items: z.array(zendeskImportItemSchema), nextCursor: z.string().nullable() }).meta({ id: 'ZendeskImportItemList' });
export type ZendeskImportItemList = z.infer<typeof zendeskImportItemListSchema>;

/** The query of `GET /v1/imports/zendesk/runs/{id}/items`: a page (1 to 100, 25 by default), and optionally one outcome and one reason code within it. */
export const zendeskImportItemListQuerySchema = z.strictObject({
  limit: pageLimitSchema,
  cursor: pageCursorSchema,
  outcome: z.enum(ZENDESK_IMPORT_ITEM_OUTCOMES).optional(),
  reason: reasonCode.optional(),
});
export type ZendeskImportItemListQuery = z.infer<typeof zendeskImportItemListQuerySchema>;

/** The query of `GET /v1/imports/zendesk/runs/{id}/report`: JSON (the format of the command's `--report`, the default) or CSV. */
export const zendeskImportReportQuerySchema = z.strictObject({ format: z.enum(['json', 'csv']).optional() });
export type ZendeskImportReportQuery = z.infer<typeof zendeskImportReportQuerySchema>;
