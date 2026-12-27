/** The signals that arrived in the last days (ADR-0173 §6). They are internal: nothing of them reaches a customer, an event or a log. */
export interface MonitoringSignals {
  /** How many signals of each connection were ignored since `since`; a connection with none is left out. */
  ignoredSince(since: Date): Promise<ReadonlyMap<string, number>>;
}
