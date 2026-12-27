import type { ScheduleTask } from '../../shared/application/scheduler.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { MonitoringSignal } from '../domain/monitoring-signal.js';
import { noteAlert } from './alerted-services.js';
import type { AlertedServices } from './alerted-services.js';
import type { MonitoringSignals } from './ports/monitoring-signals.js';

/** The scheduled task that does what a signal asks for (ADR-0173 §6). */
export const PROCESS_MONITORING_SIGNAL_TASK = 'bulletins.process-monitoring-signal';

/** The work a signal leaves. The signals of an organization are worked one at a time and in the order they came: what one does depends on what those before it did. */
export const workOf = ({ id, receivedAt }: MonitoringSignal): ScheduleTask => ({
  type: PROCESS_MONITORING_SIGNAL_TASK,
  payload: { signalId: id },
  runAt: receivedAt,
  sequence: { key: PROCESS_MONITORING_SIGNAL_TASK, position: id },
});

export interface ProcessMonitoringSignalDeps {
  readonly signals: Pick<MonitoringSignals, 'find'>;
  readonly services: AlertedServices;
  readonly contexts: DomainContextFactory;
}

/** ADR-0173 §6: «La señal se guarda y se procesa aparte.» It may be done more than once, and the second time changes nothing. */
export class ProcessMonitoringSignal {
  constructor(private readonly deps: ProcessMonitoringSignalDeps) {}

  async execute({ tenantId, signalId }: { readonly tenantId: TenantId; readonly signalId: string }): Promise<void> {
    const found = await this.deps.signals.find(signalId);
    if (found.isNone()) return; // too old: nobody worked it in the days that signals are kept
    const { connectionId, content, receivedAt } = found.unwrap();
    const ctx = this.deps.contexts.create({ actor: { type: 'INTEGRATION', tenantId, integration: 'MONITORING', connectionId } });
    await noteAlert(this.deps.services, { names: content?.services ?? [], at: receivedAt, connectionId }, ctx);
  }
}
