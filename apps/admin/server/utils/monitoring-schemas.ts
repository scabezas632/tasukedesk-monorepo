import { z } from 'zod';
import { uuid } from './schemas';

/** ADR-0173 §6: the shape of what the browser sends about the connections with a monitoring tool. Names, labels, limits and who may do what are the API's. */
const text = z.string().min(1).max(200);

export const monitoringConnectionParams = z.object({ id: uuid });
export const monitoringConnectionsQuery = z.object({ ignoredSince: z.iso.datetime({ offset: true }).optional() }).strict();
export const monitoringConnectionAddBody = z.object({ tool: z.enum(['NEW_RELIC', 'DATADOG', 'GRAFANA', 'ALERTMANAGER', 'OTHER']), name: text, serviceLabel: text.optional() }).strict();
export const monitoringConnectionChangeBody = z.object({ name: text, serviceLabel: text.optional() }).strict();
/** The key that the person saw when asking to change it, or to end the one before it. */
export const monitoringSeenKey = z.object({ keyPrefix: z.string().min(1).max(100) }).strict();
export const monitoringSignalsQuery = z
  .object({ ignored: z.enum(['true', 'false']).optional(), limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(1000).optional() })
  .strict();

/** ADR-0173 §7: the services of the monitoring. */
export const monitoredServiceParams = z.object({ id: uuid });
export const monitoredServicesAddBody = z.object({ names: z.array(text).min(1).max(100), componentIds: z.array(uuid).min(1).max(1000) }).strict();
export const monitoredServiceComponentsBody = z.object({ componentIds: z.array(uuid).max(1000) }).strict();
