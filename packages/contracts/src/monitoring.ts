import { z } from 'zod';
import { bulletinPersonSchema } from './bulletins.js';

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

/** The only answer with the key in full. */
export const monitoringConnectionCreatedSchema = z.object({ id, key: z.string() }).meta({ id: 'MonitoringConnectionCreated' });
export type MonitoringConnectionCreated = z.infer<typeof monitoringConnectionCreatedSchema>;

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
 * tool sends its signals; `null` when the installation does not know its own public address.
 */
export const monitoringConnectionSchema = z
  .object({ ...connectionFields, serviceLabel: z.string().nullable(), keyPrefix: z.string(), keyCreatedAt: instant, previousKeyValidUntil: instant.nullable(), signalsUrl: z.string().nullable() })
  .meta({ id: 'MonitoringConnection' });
export type MonitoringConnection = z.infer<typeof monitoringConnectionSchema>;
