import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { MAX_MONITORED_SERVICES, MonitoredService, serviceKey } from '../domain/monitored-service.js';
import type { MonitoredServiceRepository } from '../domain/monitored-service.repository.js';

export type AlertedServices = Pick<MonitoredServiceRepository, 'findByNames' | 'count' | 'keepArrived' | 'recordAlert'>;

/**
 * ADR-0173 §7: what an alert does to the table of services. One it names for the first time joins it without a component, for somebody to say which one it is, while there is room: a
 * full table never costs the alert. Every one it names knows when it did, and through which connection.
 */
export async function noteAlert(table: AlertedServices, { names, at, connectionId }: { readonly names: readonly string[]; readonly at: Date; readonly connectionId: string }, ctx: DomainContext): Promise<void> {
  const known = new Set((await table.findByNames(names)).map((service) => serviceKey(service.toSnapshot().name)));
  const arrived = new Map(names.filter((name) => !known.has(serviceKey(name))).map((name) => [serviceKey(name), name])); // two spellings of one take one place
  const room = arrived.size === 0 ? 0 : Math.max(0, MAX_MONITORED_SERVICES - (await table.count())); // somebody who adds others at that moment may leave a few over
  for (const name of [...arrived.values()].slice(0, room)) await table.keepArrived(MonitoredService.arrived(name, ctx));
  await table.recordAlert(names, { at, connectionId });
}
