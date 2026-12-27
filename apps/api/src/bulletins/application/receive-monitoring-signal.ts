import { RateLimitedError } from '../../identity/domain/identity.errors.js';
import type { RateLimiter } from '../../shared/application/rate-limiter.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { DEFAULT_SERVICE_LABEL } from '../domain/monitoring-connection.js';
import { oversizedSignal, receivedSignal } from '../domain/monitoring-signal.js';
import { MonitoringSignalTooLargeError } from '../domain/monitoring.errors.js';
import { noteAlert } from './alerted-services.js';
import type { AlertedServices } from './alerted-services.js';
import type { MonitoringActorRef } from './authenticate-monitoring-key.js';
import type { MonitoringConnectionReader } from './ports/monitoring-connection.reader.js';
import type { MonitoringSignalReader } from './ports/monitoring-signal.reader.js';
import type { MonitoringSignals } from './ports/monitoring-signals.js';

/** How many signals a connection may send in a minute. A tool that groups its alerts sends far fewer, even when everything fails at once. */
export const MONITORING_SIGNALS_PER_MINUTE = 120;

export interface ReceiveMonitoringSignalDeps {
  readonly connections: Pick<MonitoringConnectionReader, 'find'>;
  readonly messages: MonitoringSignalReader;
  readonly signals: Pick<MonitoringSignals, 'record'>;
  readonly services: AlertedServices;
  readonly pace: RateLimiter;
  readonly contexts: DomainContextFactory;
}

/**
 * ADR-0173 §6: keeps what a monitoring tool sent, also when it does nothing, so its connection can say why. The tool learns none of that: whoever sends an alert cannot fix how it
 * is read. The services of an alert that fired are noted in their table (§7).
 */
export class ReceiveMonitoringSignal {
  constructor(private readonly deps: ReceiveMonitoringSignalDeps) {}

  /** `message`: `undefined` when it was over the limit. */
  async execute({ actor, message }: { readonly actor: MonitoringActorRef; readonly message: Uint8Array | undefined }): Promise<Result<void, RateLimitedError | MonitoringSignalTooLargeError>> {
    const { connections, contexts, messages, pace, services, signals } = this.deps;
    const turn = await pace.consume(actor.connectionId);
    if (!turn.allowed) return Err(new RateLimitedError(turn.retryAfterSeconds));
    if (message === undefined) {
      await signals.record(oversizedSignal(actor.connectionId, contexts.create({ actor })));
      return Err(new MonitoringSignalTooLargeError());
    }
    const { serviceLabel } = (await connections.find(actor.connectionId)).unwrap(); // the one whose key was just accepted; no connection is ever deleted
    const ctx = contexts.create({ actor });
    const signal = receivedSignal(actor.connectionId, messages.read(message, serviceLabel ?? DEFAULT_SERVICE_LABEL), ctx);
    await signals.record(signal);
    if (signal.kind === 'FIRED' && signal.ignored === null) await noteAlert(services, signal.content?.services ?? [], actor.connectionId, ctx);
    return Ok(undefined);
  }
}
