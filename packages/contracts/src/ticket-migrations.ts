import { z } from 'zod';

const id = z.uuid();
const instant = z.iso.datetime();
const count = z.number().int().min(0);
/** The categories of a status (golden rule 5), as the other contracts spell them. */
const category = z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);

/** How many pairs a request may carry: a catalog never has as many statuses (ADR-0142 §8). */
export const MAX_TICKET_MIGRATION_MAPPING = 200;

/** ADR-0142 §5: why a ticket stayed on its version. A closed set the panel names, never a text. */
export const ticketMigrationRefusalCodeSchema = z.enum(['OPEN_ESCALATIONS', 'STATUS_MAPPING_MISSING', 'DESTINATION_UNAVAILABLE', 'CONCURRENT_MODIFICATION']).meta({ id: 'TicketMigrationRefusalCode' });
export type TicketMigrationRefusalCode = z.infer<typeof ticketMigrationRefusalCodeSchema>;

/** ADR-0142 §5: where a pass stands. `SUPERSEDED`: a newer version was published while it ran. */
export const ticketMigrationStateSchema = z.enum(['RUNNING', 'COMPLETED', 'SUPERSEDED']).meta({ id: 'TicketMigrationState' });
export type TicketMigrationState = z.infer<typeof ticketMigrationStateSchema>;

/**
 * `GET /v1/products/:productId/ticket-migrations/preview` (ADR-0142 §4, §8): for the CURRENT version of the workflow, how many tickets a pass would take to it and
 * the statuses that hold some and have no way out in it (archived ones included), each with its category and its tickets: the ones that need a destination.
 * `runningMigrationId` is the pass that is running in the product, if any (the panel offers no other while it runs); `latestMigrationId` the newest one of any state.
 */
export const ticketMigrationPreviewSchema = z
  .object({
    toVersion: z.number().int().min(1),
    ticketCount: count,
    statusesToMap: z.array(z.object({ statusId: id, category, archived: z.boolean(), ticketCount: count })),
    runningMigrationId: id.nullable(),
    latestMigrationId: id.nullable(),
  })
  .meta({ id: 'TicketMigrationPreview' });
export type TicketMigrationPreview = z.infer<typeof ticketMigrationPreviewSchema>;

/**
 * `POST /v1/products/:productId/ticket-migrations` (ADR-0142 §8): `toVersion` is the version the administrator saw as the current one (as `basedOnVersion` when
 * publishing: 409 `CONCURRENT_MODIFICATION` when it no longer is) and `statusMapping` a destination for each status that needs one. STRICT: a field nobody declared is refused.
 */
export const startTicketMigrationRequestSchema = z
  .strictObject({
    toVersion: z.number().int().min(1),
    statusMapping: z.array(z.strictObject({ fromStatusId: id, toStatusId: id })).max(MAX_TICKET_MIGRATION_MAPPING),
  })
  .meta({ id: 'StartTicketMigrationRequest' });
export type StartTicketMigrationRequest = z.infer<typeof startTicketMigrationRequestSchema>;

/** What starting a pass answers (202): its id, which `GET .../ticket-migrations/:migrationId` follows. */
export const startedTicketMigrationSchema = z.object({ id }).meta({ id: 'StartedTicketMigration' });
export type StartedTicketMigration = z.infer<typeof startedTicketMigrationSchema>;

/**
 * `GET /v1/products/:productId/ticket-migrations/:migrationId` (ADR-0142 §5, §8): a pass with its totals and the tickets that could not pass, each with its number
 * (the panel lists them with a link) and why. `refused` lists up to 100 of the `refusedCount` that could not. Counts and ids only (golden rule 7).
 */
export const ticketMigrationSchema = z
  .object({
    id,
    productId: id,
    toVersion: z.number().int().min(1),
    state: ticketMigrationStateSchema,
    ticketCount: count,
    passedCount: count,
    statusChangedCount: count,
    refusedCount: count,
    refused: z.array(z.object({ ticketId: id, number: z.string().min(1), code: ticketMigrationRefusalCodeSchema })).max(100),
    requestedAt: instant,
    finishedAt: instant.nullable(),
  })
  .meta({ id: 'TicketMigration' });
export type TicketMigration = z.infer<typeof ticketMigrationSchema>;
