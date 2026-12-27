import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { MAX_SERVICE_NAME, plainText } from './monitoring-signal.js';
import { InvalidMonitoredServiceDataError } from './monitoring.errors.js';

/** Of an organization. An alert that brings one more is kept all the same, only without its service in the table. */
export const MAX_MONITORED_SERVICES = 1000;

export interface MonitoredServiceSnapshot {
  readonly id: string;
  readonly version: number;
  /** As the monitoring tool writes it. It is internal (ADR-0173 §7): never in a customer's answer, an event or a log. */
  readonly name: string;
  /** What a customer notices when it fails, as far as somebody said; empty while nobody did. One of them may have been deleted meanwhile. */
  readonly componentIds: readonly string[];
  readonly createdAt: Date;
}

/** Whether a component can be named now: it exists and is not archived. */
export type KnownComponent = (componentId: string) => boolean;

/** What makes two names the same service: a person and a tool, or two tools, do not always agree on the case. */
export const serviceKey = (name: string): string => name.toLowerCase();

/** ADR-0173 §7: what some services affect, as the table says: each component with the names, as they were given, of the ones that bring it. */
export function broughtBy(names: readonly string[], table: readonly MonitoredServiceSnapshot[]): ReadonlyMap<string, readonly string[]> {
  const affectedBy = new Map(table.map(({ name, componentIds }) => [serviceKey(name), componentIds]));
  const brought = new Map<string, string[]>();
  for (const name of names) for (const id of affectedBy.get(serviceKey(name)) ?? []) brought.set(id, [...(brought.get(id) ?? []), name]);
  return brought;
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));

/**
 * ADR-0173 §7: which components a service of the monitoring affects. Tasuke does not guess it: somebody says so here. It suggests the components of a bulletin and decides nothing
 * more. Its events carry ids only.
 */
export class MonitoredService extends AggregateRoot<string> {
  private removed = false;

  private constructor(private state: MonitoredServiceSnapshot) {
    super(state.id, state.version);
  }

  /** Somebody adds it, with its components, before its first alert. */
  static add(input: { readonly name: string; readonly componentIds: readonly string[] }, known: KnownComponent, ctx: DomainContext): Result<MonitoredService, InvalidMonitoredServiceDataError> {
    const name = plainText(input.name, MAX_SERVICE_NAME);
    if (name === '') return Err(new InvalidMonitoredServiceDataError('names'));
    if (input.componentIds.length === 0 || !input.componentIds.every(known)) return Err(new InvalidMonitoredServiceDataError('componentIds'));
    const service = new MonitoredService({ id: ctx.nextId(), version: 0, name, componentIds: [...new Set(input.componentIds)], createdAt: ctx.now });
    service.emit('added', { componentIds: service.state.componentIds }, ctx);
    return Ok(service);
  }

  /** An alert names it for the first time. Nobody decided anything, so no event says it. */
  static arrived(name: string, ctx: DomainContext): MonitoredService {
    return new MonitoredService({ id: ctx.nextId(), version: 0, name, componentIds: [], createdAt: ctx.now });
  }

  static fromSnapshot(snapshot: MonitoredServiceSnapshot): MonitoredService {
    return new MonitoredService({ ...snapshot, componentIds: [...snapshot.componentIds] });
  }

  toSnapshot(): MonitoredServiceSnapshot {
    return { ...this.state, version: this.version, componentIds: [...this.state.componentIds] };
  }

  /** Whether there is something to save. */
  get hasChanges(): boolean {
    return this.version === 0 || this.peekEvents().length > 0;
  }

  /** Its repository deletes it instead of saving it. */
  get isRemoved(): boolean {
    return this.removed;
  }

  /** The components it affects from now on, in place of the ones it had; none leaves it as an alert brings it. */
  assign(componentIds: readonly string[], known: KnownComponent, ctx: DomainContext): Result<void, InvalidMonitoredServiceDataError> {
    if (!componentIds.every(known)) return Err(new InvalidMonitoredServiceDataError('componentIds'));
    const next = [...new Set(componentIds)];
    if (sameSet(next, this.state.componentIds)) return Ok(undefined);
    this.state = { ...this.state, componentIds: next };
    this.emit('assigned', { componentIds: next }, ctx);
    return Ok(undefined);
  }

  /** The ones it has that are still there, and these. */
  assignMore(componentIds: readonly string[], known: KnownComponent, ctx: DomainContext): Result<void, InvalidMonitoredServiceDataError> {
    return this.assign([...this.state.componentIds.filter(known), ...componentIds], known, ctx);
  }

  /** The next alert that names it brings it back, without a component. */
  remove(ctx: DomainContext): void {
    this.removed = true;
    this.emit('removed', {}, ctx);
  }

  private emit(what: 'added' | 'assigned' | 'removed', payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(`bulletins.monitored-service-${what}`, { type: 'MonitoredService', id: this.id, productId: null }, { monitoredServiceId: this.id, ...payload }, ctx));
  }
}
