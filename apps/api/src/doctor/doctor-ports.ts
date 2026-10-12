import type { MigrationTarget } from '../shared/infrastructure/migrations/migration.js';

/** What the server answered to `hello` and `buildInfo`, and when: the clock check compares `serverTime` with the local time at the middle of the round trip. */
export interface MongoServerInfo {
  readonly version: string;
  /** Absent: a standalone server (no transactions). */
  readonly replicaSetName?: string | undefined;
  readonly roundTripMs: number;
  readonly serverTime: Date;
  readonly localTime: Date;
  /** The connection string points at MongoDB Atlas (`*.mongodb.net`). */
  readonly atlas: boolean;
}

/** What one data location recorded as applied (`migrations` collection), the location named as the migration runner names it. */
export interface RecordedMigrations {
  readonly location: string;
  readonly target: MigrationTarget;
  readonly ids: readonly string[];
}

/** The support mailboxes of every organization database (ADR-0048), by status, and the messages whose intake keeps failing (the quarantine threshold). */
export interface MailboxCounts {
  readonly connected: number;
  readonly notConnected: number;
  readonly disconnected: number;
  /** Mailboxes in READ_ONLY mode, whatever their status. */
  readonly readOnly: number;
  /** Messages that failed their intake at least `MAX_INTAKE_ATTEMPTS` times in the last week: quarantined, or about to be. */
  readonly failingMessages: number;
}

/**
 * The database as `doctor` sees it: read-only but for its own probes, which it removes. Every method may throw a driver error; the checks classify it by name and
 * code, never by its message (it can echo the connection string).
 */
export interface DoctorDatabase {
  serverInfo(): Promise<MongoServerInfo>;
  /** Starts a transaction, writes a probe in it and aborts it. */
  tryTransaction(): Promise<void>;
  /** The directory database, the shared one, then every database of its own a tenant lives in. */
  databases(): Promise<string[]>;
  /** Writes, reads back and deletes a probe in `database`. */
  probeWrite(database: string): Promise<void>;
  recordedMigrations(): Promise<RecordedMigrations[]>;
  /** Counts only: never an address. */
  mailboxCounts(): Promise<MailboxCounts>;
  /** ADR-0052 §5: the id of the Gmail OAuth client saved from the panel (in the directory), never its secret; `undefined` when none was saved. */
  storedGmailClientId?(): Promise<string | undefined>;
}

/** The public address from where the API runs: name resolution, then a verified TLS handshake (chain and host name), as a browser would make it. */
export interface PublicUrlProbe {
  /** The addresses `host` resolves to; rejects with the resolver's error (`ENOTFOUND`). */
  resolve(host: string): Promise<string[]>;
  /** Rejects with the TLS or socket error (`ERR_TLS_CERT_ALTNAME_INVALID`, `CERT_HAS_EXPIRED`, `ECONNREFUSED`, `ETIMEDOUT`). */
  handshake(host: string, port: number): Promise<{ readonly validTo: Date }>;
}
