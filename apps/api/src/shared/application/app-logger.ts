/** What a log line may carry: ids, counts and closed codes. Never a name, an address, a body, a token or a free text (golden rule 7). */
export type LogFields = Readonly<Record<string, string | number | boolean>>;

/**
 * The minimal logging port of application code (observability-logging: logging is infrastructure, and application code only logs
 * through a port, rarely). A constant, event-style name in snake case and the data in the fields: no interpolation, so nothing
 * personal can slip into the message. The adapter writes it; a test records it.
 */
export interface AppLogger {
  /** Something that did not stop the work but that somebody should know happened: an anomaly or a rejected input. */
  warn(event: string, fields?: LogFields): void;
}
