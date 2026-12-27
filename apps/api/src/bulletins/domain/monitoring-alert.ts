import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { serviceKey } from './monitored-service.js';
import type { SignalContent } from './monitoring-signal.js';

/** Of an alert, and of all those of an incident: one that groups others may never stop naming services. */
export const MAX_ALERT_SERVICES = 200;
const SILENCE_MS = 24 * 60 * 60 * 1000;

/**
 * An alert of a tool in the incident it is of (ADR-0173 §6), from when it fired until it recovered, however many times it was repeated. Its identifier is good within its connection
 * and while the incident is open: after that, the same one is another alert. Internal, as the signals that say it.
 */
export interface MonitoringAlert {
  readonly id: string;
  readonly connectionId: string;
  readonly alert: SignalContent['alert'];
  readonly bulletinId: string;
  readonly services: readonly string[];
  readonly firstFiredAt: Date;
  readonly lastFiredAt: Date;
  readonly times: number;
  /** `null`: it is active. */
  readonly recoveredAt: Date | null;
}

/** What a signal says of an alert that fires. */
export interface Firing {
  readonly connectionId: string;
  readonly alert: SignalContent['alert'];
  readonly services: readonly string[];
  readonly at: Date;
}

/** The names that were there and those of `more` that were not, whatever their case, while there is room. */
export function withServices(names: readonly string[], more: readonly string[]): string[] {
  const byKey = new Map(names.map((name) => [serviceKey(name), name]));
  for (const name of more) if (!byKey.has(serviceKey(name))) byKey.set(serviceKey(name), name);
  return [...byKey.values()].slice(0, MAX_ALERT_SERVICES);
}

export const firstFired = ({ connectionId, alert, services, at }: Firing, bulletinId: string, ctx: DomainContext): MonitoringAlert => ({
  id: ctx.nextId(),
  connectionId,
  alert,
  bulletinId,
  services: withServices([], services),
  firstFiredAt: at,
  lastFiredAt: at,
  times: 1,
  recoveredAt: null,
});

/** A tool repeats it while it is active, or it recovered and fires again. */
export const firedAgain = (alert: MonitoringAlert, { services, at }: Firing): MonitoringAlert => ({ ...alert, services: withServices(alert.services, services), lastFiredAt: at, times: alert.times + 1, recoveredAt: null });

/** Whether the one of a draft that was discarded creates no other: until it recovers, or until 24 hours go by without repeating itself. */
export const isSilenced = ({ recoveredAt, lastFiredAt }: MonitoringAlert, at: Date): boolean => recoveredAt === null && at.getTime() - lastFiredAt.getTime() < SILENCE_MS;
