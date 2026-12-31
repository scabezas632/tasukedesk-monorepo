import { randomUUID } from 'node:crypto';
import { INSTALLATION_GMAIL_CLIENT_COLLECTION, INSTALLATION_GMAIL_CLIENT_ID } from '../email/infrastructure/persistence/installation-gmail-client.store.js';
import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import type { Clock } from '../shared/kernel/clock.js';
import { isTenantDatabaseName } from '../shared/kernel/tenant-database.js';
import { directoryDatabaseOf } from '../shared/infrastructure/directory/directory-database.js';
import { databaseLocationsIn } from '../shared/infrastructure/directory/mongo-global-directory.js';
import { MIGRATIONS_COLLECTION } from '../shared/infrastructure/migrations/migration-runner.js';
import { TX_OPTIONS } from '../shared/infrastructure/persistence/mongo.setup.js';
import { MAX_INTAKE_ATTEMPTS } from '../email/application/process-inbound-email.js';
import { EMAIL_INTAKE_FAILURES_COLLECTION } from '../email/infrastructure/persistence/mongo-intake-failure.store.js';
import { SUPPORT_MAILBOXES_COLLECTION } from '../email/infrastructure/persistence/support-mailbox.schema.js';
import type { DoctorDatabase, MailboxCounts, MongoServerInfo, RecordedMigrations } from './doctor-ports.js';

/** The one collection `doctor` writes to, in each database it probes; every probe document is deleted, and the collection dropped once empty. */
export const DOCTOR_PROBES_COLLECTION = 'doctor_probes';

interface ProbeDoc {
  _id: string;
  probe: 'transaction' | 'write';
  at: Date;
}

/** The hosts of a connection string, without its credentials. */
function hostsOf(uri: string): string[] {
  const authority = /^mongodb(?:\+srv)?:\/\/([^/?]*)/.exec(uri)?.[1] ?? '';
  return authority.slice(authority.lastIndexOf('@') + 1).split(',');
}

/** NamespaceNotFound: dropping a collection that another probe dropped first. */
const NAMESPACE_NOT_FOUND = 26;

/**
 * `DoctorDatabase` over its own Mongoose connection (no model, no index build, no migration: `doctor` changes nothing but its probes). The directory database is
 * derived as the API derives it (`directoryDatabaseOf`), and the tenants' own databases come from the directory as the migration runner reads them.
 */
export class MongoDoctorDatabase implements DoctorDatabase {
  private connection: Connection | undefined;

  constructor(
    private readonly uri: string,
    private readonly options: { readonly serverSelectionTimeoutMs: number; readonly clock: Clock },
  ) {}

  async serverInfo(): Promise<MongoServerInfo> {
    const admin = this.dbOf(await this.open()).admin();
    const started = this.options.clock.now().getTime();
    const hello = await admin.command({ hello: 1 });
    const finished = this.options.clock.now().getTime();
    const build = await admin.command({ buildInfo: 1 });
    const setName: unknown = hello['setName'];
    const serverTime: unknown = hello['localTime'];
    return {
      version: String(build['version']),
      replicaSetName: typeof setName === 'string' ? setName : undefined,
      roundTripMs: finished - started,
      serverTime: serverTime instanceof Date ? serverTime : new Date(finished),
      localTime: new Date(started + (finished - started) / 2),
      atlas: hostsOf(this.uri).some((host) => /\.mongodb\.net(?::\d+)?$/i.test(host)),
    };
  }

  async tryTransaction(): Promise<void> {
    const connection = await this.open();
    const session = await connection.startSession();
    try {
      session.startTransaction(TX_OPTIONS);
      await this.dbOf(connection)
        .collection<ProbeDoc>(DOCTOR_PROBES_COLLECTION)
        .insertOne({ _id: randomUUID(), probe: 'transaction', at: this.options.clock.now() }, { session });
      await session.abortTransaction();
    } finally {
      await session.endSession();
    }
  }

  async databases(): Promise<string[]> {
    const connection = await this.open();
    const directory = this.directoryOf(connection);
    const own = (await databaseLocationsIn(directory)).flatMap((location) => (location.kind === 'DATABASE' ? [location.database] : []));
    // The migration runner's rule: never a server database, the shared one or the directory.
    const tenants = [...new Set(own)].filter((name) => isTenantDatabaseName(name) && name !== connection.name && name !== directory.name).sort();
    return [directory.name, connection.name, ...tenants];
  }

  async probeWrite(database: string): Promise<void> {
    const db = this.dbOf((await this.open()).useDb(database, { useCache: true }));
    const probes = db.collection<ProbeDoc>(DOCTOR_PROBES_COLLECTION);
    const id = randomUUID();
    await probes.insertOne({ _id: id, probe: 'write', at: this.options.clock.now() });
    try {
      if ((await probes.findOne({ _id: id })) === null) throw new Error('The probe written was not read back');
    } finally {
      await probes.deleteOne({ _id: id });
    }
    if ((await probes.estimatedDocumentCount()) === 0) {
      await probes.drop().catch((error: unknown) => {
        if ((error as { code?: unknown }).code !== NAMESPACE_NOT_FOUND) throw error;
      });
    }
  }

  async recordedMigrations(): Promise<RecordedMigrations[]> {
    const connection = await this.open();
    const [directoryName, sharedName, ...tenants] = await this.databases();
    const locations: Array<{ location: string; target: RecordedMigrations['target']; database: string }> = [
      { location: 'DIRECTORY', target: 'directory', database: directoryName ?? '' },
      { location: 'SHARED', target: 'organization', database: sharedName ?? '' },
      ...tenants.map((database) => ({ location: `DATABASE:${database}`, target: 'organization' as const, database })),
    ];
    const records: RecordedMigrations[] = [];
    for (const { location, target, database } of locations) {
      const db = this.dbOf(connection.useDb(database, { useCache: true }));
      const ids = (await db.collection<{ _id: string }>(MIGRATIONS_COLLECTION).find({}, { projection: { _id: 1 } }).toArray()).map((record) => record._id);
      records.push({ location, target, ids: ids.sort() });
    }
    return records;
  }

  async mailboxCounts(): Promise<MailboxCounts> {
    const connection = await this.open();
    const [, ...organizations] = await this.databases();
    const counts = { connected: 0, notConnected: 0, disconnected: 0, readOnly: 0, failingMessages: 0 };
    const field = { CONNECTED: 'connected', NOT_CONNECTED: 'notConnected', DISCONNECTED: 'disconnected' } as const;
    for (const database of organizations) {
      const db = this.dbOf(connection.useDb(database, { useCache: true }));
      const groups = await db
        .collection(SUPPORT_MAILBOXES_COLLECTION)
        .aggregate<{ _id: { status: string; mode: string }; count: number }>([{ $group: { _id: { status: '$status', mode: '$mode' }, count: { $sum: 1 } } }])
        .toArray();
      for (const { _id, count } of groups) {
        const key = field[_id.status as keyof typeof field] as keyof MailboxCounts | undefined;
        if (key !== undefined) counts[key] += count;
        if (_id.mode === 'READ_ONLY') counts.readOnly += count;
      }
      counts.failingMessages += await db.collection(EMAIL_INTAKE_FAILURES_COLLECTION).countDocuments({ attempts: { $gte: MAX_INTAKE_ATTEMPTS } });
    }
    return counts;
  }

  async storedGmailClientId(): Promise<string | undefined> {
    const directory = this.dbOf(this.directoryOf(await this.open()));
    const saved = await directory.collection<{ _id: string; clientId?: unknown }>(INSTALLATION_GMAIL_CLIENT_COLLECTION).findOne({ _id: INSTALLATION_GMAIL_CLIENT_ID }, { projection: { clientId: 1 } });
    return typeof saved?.clientId === 'string' ? saved.clientId : undefined;
  }

  /** The connection to the shared database, opened: what the GridFS attachment store probes in. */
  sharedConnection(): Promise<Connection> {
    return this.open();
  }

  async directoryConnection(): Promise<Connection> {
    return this.directoryOf(await this.open());
  }

  async close(): Promise<void> {
    await this.connection?.close();
  }

  private async open(): Promise<Connection> {
    this.connection ??= mongoose.createConnection(this.uri, { serverSelectionTimeoutMS: this.options.serverSelectionTimeoutMs, autoIndex: false, autoCreate: false });
    return this.connection.asPromise();
  }

  private directoryOf(connection: Connection): Connection {
    return connection.useDb(directoryDatabaseOf(this.uri), { useCache: true });
  }

  private dbOf(connection: Connection): NonNullable<Connection['db']> {
    if (connection.db === undefined) throw new Error('MongoDB is not connected');
    return connection.db;
  }
}
