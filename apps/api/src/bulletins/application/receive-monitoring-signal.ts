import { RateLimitedError } from '../../identity/domain/identity.errors.js';
import type { RateLimiter } from '../../shared/application/rate-limiter.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { DEFAULT_SERVICE_LABEL } from '../domain/monitoring-connection.js';
import { oversizedSignal, receivedSignal } from '../domain/monitoring-signal.js';
import type { MonitoringSignal } from '../domain/monitoring-signal.js';
import { MonitoringSignalTooLargeError } from '../domain/monitoring.errors.js';
import type { MonitoringActorRef } from './authenticate-monitoring-key.js';
import type { MonitoringConnectionReader } from './ports/monitoring-connection.reader.js';
import type { MonitoringSignalReader } from './ports/monitoring-signal.reader.js';
import type { MonitoringSignals } from './ports/monitoring-signals.js';
import { workOf } from './process-monitoring-signal.js';

/** How many signals a connection may send in a minute. A tool that groups its alerts sends far fewer, even when everything fails at once. */
export const MONITORING_SIGNALS_PER_MINUTE = 120;

export interface ReceiveMonitoringSignalDeps {
  readonly connections: Pick<MonitoringConnectionReader, 'find'>;
  readonly messages: MonitoringSignalReader;
  readonly signals: Pick<MonitoringSignals, 'record'>;
  readonly scheduler: Pick<Scheduler, 'schedule'>;
  readonly pace: RateLimiter;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/**
 * ADR-0173 §6: keeps what a monitoring tool sent, also when it does nothing, so its connection can say why. The tool learns none of that: whoever sends an alert cannot fix how it
 * is read. What a signal does is done apart, by its task (`ProcessMonitoringSignal`).
 */
export class ReceiveMonitoringSignal {
  constructor(private readonly deps: ReceiveMonitoringSignalDeps) {}

  /** `message`: `undefined` when it was over the limit. */
  async execute({ actor, message }: { readonly actor: MonitoringActorRef; readonly message: Uint8Array | undefined }): Promise<Result<void, RateLimitedError | MonitoringSignalTooLargeError>> {
    const { connections, contexts, messages, pace } = this.deps;
    const turn = await pace.consume(actor.connectionId);
    if (!turn.allowed) return Err(new RateLimitedError(turn.retryAfterSeconds));
    if (message === undefined) {
      await this.keep(oversizedSignal(actor.connectionId, contexts.create({ actor })));
      return Err(new MonitoringSignalTooLargeError());
    }
    const { serviceLabel } = (await connections.find(actor.connectionId)).unwrap(); // the one whose key was just accepted; no connection is ever deleted
    await this.keep(receivedSignal(actor.connectionId, messages.read(message, serviceLabel ?? DEFAULT_SERVICE_LABEL), contexts.create({ actor })));
    return Ok(undefined);
  }

  /** The signal and its work, or neither: a tool that is told of a fault sends it again. */
  private async keep(signal: MonitoringSignal): Promise<void> {
    await this.deps.unitOfWork.run(async () => {
      await this.deps.signals.record(signal);
      if (signal.kind === 'FIRED' && signal.ignored === null) await this.deps.scheduler.schedule(workOf(signal));
      return Ok(undefined);
    });
  }
}
