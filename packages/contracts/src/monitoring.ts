import { z } from 'zod';
import { bulletinPersonSchema } from './bulletins.js';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();
const instant = z.iso.datetime();
/** Trimmed and in one Unicode form, as the domain keeps it (`apps/api/src/bulletins/domain/monitoring-connection.ts` has the same limits). */
const text = z.string().trim().normalize('NFC').min(1).max(100);

/** ADR-0173 §6: the monitoring tools the panel has steps for, and any other that can call a web address. */
export const monitoringToolSchema = z.enum(['NEW_RELIC', 'DATADOG', 'GRAFANA', 'ALERTMANAGER', 'OTHER']);
export type MonitoringTool = z.infer<typeof monitoringToolSchema>;

/** `serviceLabel`: the label of an alert that names its service, only for Grafana and Alertmanager (422 for another tool); left out, `service`. */
export const createMonitoringConnectionRequestSchema = z.strictObject({ tool: monitoringToolSchema, name: text, serviceLabel: text.optional() }).meta({ id: 'CreateMonitoringConnectionRequest' });
export type CreateMonitoringConnectionRequest = z.infer<typeof createMonitoringConnectionRequestSchema>;

/** The tool does not change: another tool is another connection. A label left out stays as it is. */
export const changeMonitoringConnectionRequestSchema = z.strictObject({ name: text, serviceLabel: text.optional() }).meta({ id: 'ChangeMonitoringConnectionRequest' });
export type ChangeMonitoringConnectionRequest = z.infer<typeof changeMonitoringConnectionRequestSchema>;

/** The only answer with the key in full. `signalsUrl`: as in the connection, so that whoever connects a tool has both things to paste at once. */
export const monitoringConnectionCreatedSchema = z.object({ id, key: z.string(), signalsUrl: z.string().nullable() }).meta({ id: 'MonitoringConnectionCreated' });
export type MonitoringConnectionCreated = z.infer<typeof monitoringConnectionCreatedSchema>;

/** The current key as whoever asks sees it, named by the part of it that is no secret (`keyPrefix` of the connection): 409 `CONCURRENT_MODIFICATION` when somebody changed it already. */
const seenKey = z.strictObject({ keyPrefix: z.string().min(1).max(100) });
export const rotateMonitoringKeyRequestSchema = seenKey.meta({ id: 'RotateMonitoringKeyRequest' });
export type RotateMonitoringKeyRequest = z.infer<typeof rotateMonitoringKeyRequestSchema>;
/** `DELETE …/previous-key`: the key before this one stops working. */
export const dropPreviousMonitoringKeyQuerySchema = seenKey;
export type DropPreviousMonitoringKeyQuery = z.infer<typeof dropPreviousMonitoringKeyQuerySchema>;

/** The only answer with the new key in full, and until when the previous one still works. */
export const monitoringKeyRotatedSchema = z.object({ key: z.string(), previousKeyValidUntil: instant }).meta({ id: 'MonitoringKeyRotated' });
export type MonitoringKeyRotated = z.infer<typeof monitoringKeyRotatedSchema>;

/** `lastSignalAt`: when a signal last arrived, one that was ignored too. */
const connectionFields = {
  id,
  tool: monitoringToolSchema,
  name: z.string(),
  createdBy: bulletinPersonSchema,
  createdAt: instant,
  lastSignalAt: instant.nullable(),
  revokedAt: instant.nullable(),
};

/** `ignored`: how many of its signals were ignored since the moment that was asked. */
export const monitoringConnectionSummarySchema = z.object({ ...connectionFields, ignored: z.int() }).meta({ id: 'MonitoringConnectionSummary' });
export type MonitoringConnectionSummary = z.infer<typeof monitoringConnectionSummarySchema>;
/** `GET /v1/monitoring/connections`: the ones in use, then the last revoked ones; each part, the newest first. */
export const monitoringConnectionListSchema = z.object({ items: z.array(monitoringConnectionSummarySchema) }).meta({ id: 'MonitoringConnectionList' });
export type MonitoringConnectionList = z.infer<typeof monitoringConnectionListSchema>;
/** `ignoredSince`: from when the ignored signals are counted, which are kept 7 days; left out, the last 24 hours. */
export const listMonitoringConnectionsQuerySchema = z.strictObject({ ignoredSince: z.iso.datetime({ offset: true }).optional() });
export type ListMonitoringConnectionsQuery = z.infer<typeof listMonitoringConnectionsQuerySchema>;

/**
 * `keyPrefix`: the part of the key that is no secret, to tell which one a tool has. `previousKeyValidUntil`: `null` when no previous key works any more. `signalsUrl`: where the
 * tool sends its signals; `null` when the installation does not know its own public address. `ignored`: how many of the signals that are kept, those of 7 days, were ignored.
 */
export const monitoringConnectionSchema = z
  .object({
    ...connectionFields,
    serviceLabel: z.string().nullable(),
    keyPrefix: z.string(),
    keyCreatedAt: instant,
    previousKeyValidUntil: instant.nullable(),
    signalsUrl: z.string().nullable(),
    ignored: z.int(),
  })
  .meta({ id: 'MonitoringConnection' });
export type MonitoringConnection = z.infer<typeof monitoringConnectionSchema>;

/**
 * What a signal did, never more than to a draft or to what the team sees: «a machine never publishes nor closes» (ADR-0173 §6). Its alert prepared a draft (`DRAFTED`), joined an
 * incident that was open (`JOINED`), repeated itself in the one it was of (`REPEATED`) or did nothing because the draft it was of was discarded (`SILENCED`); it recovered
 * (`RECOVERED`, with how many alerts of that incident were still active in `left`; `SUGGESTED_MONITORING` when it was the last one of a published incident, which may be watched
 * now) or there was no incident of it (`NOTHING`). `NO_ROOM`: too many drafts were waiting for a person. `bulletin`: that incident as it is called now, without a title while
 * nobody gave it one, and how many components it names, which may be none.
 */
export const monitoringSignalOutcomeSchema = z
  .object({
    did: z.enum(['DRAFTED', 'JOINED', 'REPEATED', 'SILENCED', 'RECOVERED', 'SUGGESTED_MONITORING', 'NOTHING', 'NO_ROOM']),
    bulletin: z.object({ id, title: z.string(), components: z.int() }).nullable(),
    left: z.int().nullable(),
  })
  .meta({ id: 'MonitoringSignalOutcome' });
export type MonitoringSignalOutcome = z.infer<typeof monitoringSignalOutcomeSchema>;

/**
 * What a tool sent (ADR-0173 §6). `word`: what happened, as the tool says it, and `kind` what it means here; both `null` when the message could not be read or was too large, and
 * `kind` alone when the word is unknown. `ignored`: why it did nothing, `null` when it was taken. `outcome`: what it did, `null` until its work is done, a moment after it
 * arrives, and always of an ignored one. All of it is somebody else's text: show it as plain text, to the team only.
 */
export const monitoringSignalSchema = z
  .object({
    id,
    receivedAt: instant,
    kind: z.enum(['FIRED', 'RECOVERED']).nullable(),
    word: z.string().nullable(),
    services: z.array(z.string()),
    ignored: z.enum(['UNKNOWN_WORD', 'NO_SERVICE', 'UNREADABLE', 'TOO_LARGE']).nullable(),
    outcome: monitoringSignalOutcomeSchema.nullable(),
  })
  .meta({ id: 'MonitoringSignal' });
export type MonitoringSignal = z.infer<typeof monitoringSignalSchema>;
/** `GET /v1/monitoring/connections/{id}/signals`: the signals of the last 7 days, the newest first. */
export const monitoringSignalPageSchema = z.object({ items: z.array(monitoringSignalSchema), nextCursor: z.string().nullable() }).meta({ id: 'MonitoringSignalPage' });
export type MonitoringSignalPage = z.infer<typeof monitoringSignalPageSchema>;
/** `ignored`: only the ones that did nothing. */
export const listMonitoringSignalsQuerySchema = z.strictObject({ ignored: z.stringbool().optional(), limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListMonitoringSignalsQuery = z.infer<typeof listMonitoringSignalsQuerySchema>;

/** As the monitoring tool writes it, with the same limit as in a signal. */
const serviceName = z.string().trim().normalize('NFC').min(1).max(200);

/** Services that affect the same components, added before their first alert. */
export const addMonitoredServicesRequestSchema = z
  .strictObject({ names: z.array(serviceName).min(1).max(100), componentIds: z.array(id).min(1).max(630) })
  .meta({ id: 'AddMonitoredServicesRequest' });
export type AddMonitoredServicesRequest = z.infer<typeof addMonitoredServicesRequestSchema>;

/** Every component the service affects; none leaves it without one. */
export const assignMonitoredServiceRequestSchema = z.strictObject({ componentIds: z.array(id).max(630) }).meta({ id: 'AssignMonitoredServiceRequest' });
export type AssignMonitoredServiceRequest = z.infer<typeof assignMonitoredServiceRequestSchema>;

/**
 * A service of the monitoring (ADR-0173 §7). `name`: as the tool writes it; it is internal, never for a customer. `components`: what a customer notices when it fails; empty while
 * nobody said it. `lastAlertAt` and `lastAlertBy`: the last alert that named it, `null` when none did; the connection is `null` too once it is no longer listed.
 */
export const monitoredServiceSchema = z
  .object({
    id,
    name: z.string(),
    components: z.array(z.object({ id, name: z.string(), groupName: z.string().nullable() })),
    lastAlertAt: instant.nullable(),
    lastAlertBy: z.object({ id, name: z.string(), tool: monitoringToolSchema }).nullable(),
  })
  .meta({ id: 'MonitoredService' });
export type MonitoredService = z.infer<typeof monitoredServiceSchema>;
/** `GET /v1/monitoring/services`: all of them, by name, at most 1000. */
export const monitoredServiceListSchema = z.object({ items: z.array(monitoredServiceSchema) }).meta({ id: 'MonitoredServiceList' });
export type MonitoredServiceList = z.infer<typeof monitoredServiceListSchema>;
