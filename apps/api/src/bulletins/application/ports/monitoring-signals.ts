import type { Option } from '../../../shared/kernel/result.js';
import type { MonitoringSignal, SignalOutcome } from '../../domain/monitoring-signal.js';

/** How long a signal is kept: enough to answer «it failed and nothing appeared, why?». */
export const MONITORING_SIGNAL_DAYS = 7;

/** The signals that arrived in the last `MONITORING_SIGNAL_DAYS` days (ADR-0173 §6). They are internal: nothing of them reaches a customer, an event or a log. */
export interface MonitoringSignals {
  /** Keeps it, and that its connection heard from its tool then. */
  record(signal: MonitoringSignal): Promise<void>;
  find(id: string): Promise<Option<MonitoringSignal>>;
  /** Keeps what it did. It joins the unit of work in progress, so of two workers with the same signal only one does it. */
  conclude(id: string, outcome: SignalOutcome): Promise<void>;
  /** The signals of a connection, or only its ignored ones, the newest first; with `after`, those that arrived before that one. */
  page(query: { readonly connectionId: string; readonly ignoredOnly: boolean; readonly limit: number; readonly after?: string }): Promise<readonly MonitoringSignal[]>;
  /** How many signals of each of those connections were ignored since `since`; one with none is left out. */
  ignoredSince(since: Date, connectionIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
}
