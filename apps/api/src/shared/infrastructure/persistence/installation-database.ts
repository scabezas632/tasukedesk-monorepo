import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import { TenantId } from '../../kernel/tenant-id.js';
import { isCanonicalUuid } from '../../kernel/uuid.js';
import { directoryDatabaseOf } from '../directory/directory-database.js';
import { DIRECTORY_COLLECTIONS } from '../directory/directory.schema.js';
import { databaseLocationsIn } from '../directory/mongo-global-directory.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { MongoTransactionRunner } from './mongo-transaction-runner.js';
import { storedLocationOf, TenantModels } from './tenant-models.js';
import type { DataLocation, TenantLocationDirectory } from './tenant-models.js';
import { fromBinary, toBinary } from './uuid-binary.js';
import type { Binary } from './uuid-binary.js';

/** A connection of its own for a command: no indexes, no empty collections, no migrations. The command changes only what it is for. */
export async function openInstallationConnections(uri: string, serverSelectionTimeoutMs: number): Promise<{ readonly shared: Connection; readonly directory: Connection }> {
  const shared = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: serverSelectionTimeoutMs, autoIndex: false, autoCreate: false }).asPromise();
  return { shared, directory: shared.useDb(directoryDatabaseOf(uri), { useCache: true }) };
}

/**
 * The whole installation, for a command that serves every organization (`attachments copy-store`, `privacy reapply`) without the application: nothing is dispatched, scheduled or
 * served. It finds the database of each organization the way the API does.
 */
export class InstallationDatabase implements TenantLocationDirectory {
  /** The organization whose work is in progress. */
  readonly tenants = new TenantContext();
  readonly unitOfWork: MongoTransactionRunner;
  protected readonly models: TenantModels;

  constructor(
    protected readonly shared: Connection,
    readonly directory: Connection,
  ) {
    this.unitOfWork = new MongoTransactionRunner(shared);
    this.models = new TenantModels(shared, directory, this.tenants, this, this.unitOfWork);
  }

  /** The registry of the tenants' locations over this connection. */
  tenantModels(): TenantModels {
    return this.models;
  }

  async organizations(): Promise<readonly TenantId[]> {
    const tenants = await this.directory.collection(DIRECTORY_COLLECTIONS.tenants).find({}, { projection: { _id: 1 } }).sort({ _id: 1 }).toArray();
    return tenants.map((tenant) => TenantId(fromBinary(tenant._id as unknown as Binary)));
  }

  async locationOfTenant(tenantId: TenantId): Promise<DataLocation | undefined> {
    if (!isCanonicalUuid(tenantId)) return undefined;
    const doc = await this.directory.collection(DIRECTORY_COLLECTIONS.tenants).findOne({ _id: toBinary(tenantId) } as never, { projection: { location: 1 } });
    return doc === null ? undefined : storedLocationOf(doc['location']);
  }

  databaseLocations(): Promise<DataLocation[]> {
    return databaseLocationsIn(this.directory);
  }

  async close(): Promise<void> {
    await this.shared.close();
  }
}

/** The installation over a connection of its own, which `close` ends. The caller never holds a raw handle. */
export async function openInstallation(uri: string, serverSelectionTimeoutMs: number): Promise<InstallationDatabase> {
  const { shared, directory } = await openInstallationConnections(uri, serverSelectionTimeoutMs);
  return new InstallationDatabase(shared, directory);
}
