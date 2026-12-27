/** What is read of a service of the monitoring to show it. */
export interface MonitoredServiceRow {
  readonly id: string;
  readonly name: string;
  /** As they were chosen: one may not be there any more. */
  readonly componentIds: readonly string[];
  /** The last alert that named it, and the connection it came by; `null` when none did. */
  readonly lastAlert: { readonly at: Date; readonly connectionId: string } | null;
}

export interface MonitoredServiceReader {
  /** All of them, by name: `MAX_MONITORED_SERVICES` bounds them. */
  list(): Promise<readonly MonitoredServiceRow[]>;
}
