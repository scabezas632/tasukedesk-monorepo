import type { Connection, Model, Schema } from 'mongoose';
import { isTenantDatabaseName } from '../../kernel/tenant-database.js';
import type { TenantId } from '../../kernel/tenant-id.js';
import type { TenantContext } from '../tenancy/tenant-context.js';

/**
 * Where the data of a tenant lives (ADR-0030 §2), as the directory keeps it: the shared database of the connection, or a database of its own on the same
 * cluster and the same client, with the same collections, indexes and `tenantId` field. A cluster of its own needs an ADR first.
 */
export type DataLocation = { readonly kind: 'SHARED' } | { readonly kind: 'DATABASE'; readonly database: string };

/** What the registry asks the global directory (ADR-0030 §3): where one tenant lives, and every database of its own any tenant lives in. */
export interface TenantLocationDirectory {
  /** `undefined` for a tenant the directory does not know. */
  locationOfTenant(tenantId: TenantId): Promise<DataLocation | undefined>;
  databaseLocations(): Promise<DataLocation[]>;
}

/** The unit of work, which pins the location its first tenant-scoped access resolved: one unit of work never spans two tenant locations. */
export interface LocationBinding {
  bindLocation(location: string): void;
}

/** A bug or a broken directory, never input: data of a tenant whose location is unknown, not loaded, or not one this code can serve. Fails closed. */
export class TenantLocationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantLocationError';
  }
}

/**
 * A location as it is stored (the `location` of a tenant's directory entry and of its `Tenant` document): the one reading of it. One this code cannot
 * serve is a fault, never a guess: the tenant's data would be looked for in the wrong place.
 */
export function storedLocationOf(stored: unknown): DataLocation {
  const { kind, database } = (stored ?? {}) as { kind?: unknown; database?: unknown };
  if (kind === 'SHARED') return { kind: 'SHARED' };
  if (kind === 'DATABASE' && typeof database === 'string') return { kind: 'DATABASE', database };
  throw new TenantLocationError('A tenant has a data location this code cannot serve');
}

export const locationKey = (location: DataLocation): string => (location.kind === 'SHARED' ? 'SHARED' : `DATABASE:${location.database}`);

/** How a located model says it can get ready: the chokepoint and the writers call it before they touch the model (`readyFor`). */
const READY = Symbol('TenantModels.ready');

/**
 * What the wiring asks of every provider value, outside any tenant: whether it is a promise (`await` of a factory's result) and which lifecycle hooks it has.
 * A located model is neither, so these answer `undefined` instead of resolving a tenant (its `constructor` and symbol keys come from the bare target).
 */
const WIRING_KEYS: ReadonlySet<PropertyKey> = new Set(['then', 'onModuleInit', 'onApplicationBootstrap', 'onModuleDestroy', 'beforeApplicationShutdown', 'onApplicationShutdown']);

/**
 * Before anything touches `model`: if it is a model of the registry, loads where the tenant in context lives (once per tenant) and prepares that location,
 * so the model resolves to it. A plain model needs nothing. Throws without a tenant, like the context.
 */
export async function readyFor(model: object): Promise<void> {
  const ready = (model as { [READY]?: () => Promise<void> })[READY];
  if (ready !== undefined) await ready();
}

/**
 * The models of the tenants' data, per location (ADR-0030 §2). A module registers a model here instead of on the connection and gets a `Model` that is
 * the model of the CURRENT tenant's location, resolved on every use through the ambient `TenantContext`. So the tenant chokepoint, every repository and
 * every reader keep their signatures: whatever they hold, they reach the database of the tenant they run in.
 *
 * - The shared location is the connection itself: its models are registered there, so the boot creates their indexes as before and a tenant of the shared
 *   location behaves exactly as without this registry.
 * - A database of its own is `useDb` on the same client: one transaction can still reach it, and the directory database joins it as before. Its collections
 *   and indexes are created the first time a tenant of it gets ready.
 * - Where a tenant lives is read from the directory once per process and kept: no code moves a tenant yet (S10).
 * - It fails closed: without a tenant, for a tenant the directory does not know, for one whose location was not loaded (`ready`), and for a location that is
 *   the shared or the directory database, or not a valid name.
 * - A unit of work pins the location of its first tenant-scoped access; reaching another one throws.
 */
export class TenantModels {
  private readonly schemas = new Map<string, Schema>();
  /** Where each tenant lives, once its location is prepared. */
  private readonly where = new Map<TenantId, DataLocation>();
  /** The connection of each location, once its models and indexes exist. */
  private readonly prepared = new Map<string, Promise<Connection>>();
  private readonly connections = new Map<string, Connection>();

  constructor(
    private readonly shared: Connection,
    private readonly directory: Connection,
    private readonly tenants: Pick<TenantContext, 'current'>,
    private readonly locationDirectory: TenantLocationDirectory,
    private readonly binding?: LocationBinding,
  ) {
    this.connections.set(locationKey({ kind: 'SHARED' }), shared);
    this.prepared.set(locationKey({ kind: 'SHARED' }), Promise.resolve(shared));
  }

  /** Registers `name` (on the shared connection too) and answers the model of the location of the tenant in context, whichever that is at each use. */
  model<TDoc>(name: string, schema: Schema<TDoc>): Model<TDoc> {
    if (!this.schemas.has(name)) this.schemas.set(name, schema as Schema);
    if (this.shared.models[name] === undefined) this.shared.model<TDoc>(name, schema);
    const resolve = (): Model<TDoc> => this.resolve<TDoc>(name);
    const ready = (): Promise<void> => this.ready();
    // The target is a bare function, not the shared model: the proxy answers for another model on every access, which the invariants of a
    // non-configurable property of the target would forbid.
    return new Proxy(function located() {}, {
      get(target, key) {
        if (key === READY) return ready;
        if (WIRING_KEYS.has(key)) return undefined;
        if (typeof key === 'symbol' || key === 'constructor') return Reflect.get(target, key) as unknown; // the wiring's discovery, `util.inspect` and the like: never a query
        const model = resolve();
        const value: unknown = Reflect.get(model, key, model);
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(model) : value;
      },
      construct(_target, args: unknown[]) {
        return new (resolve() as unknown as new (...a: unknown[]) => object)(...args);
      },
    }) as unknown as Model<TDoc>;
  }

  /** Loads where the tenant in context lives (asking the directory once per tenant) and prepares that location. Throws without a tenant. */
  async ready(): Promise<void> {
    const tenantId = this.tenants.current();
    if (this.where.has(tenantId)) return;
    const location = await this.locationOf(tenantId);
    await this.prepare(location);
    this.where.set(tenantId, location);
  }

  /** Where `tenantId` lives, from the directory. Throws for a tenant it does not know. */
  async locationOf(tenantId: TenantId): Promise<DataLocation> {
    const known = this.where.get(tenantId);
    if (known !== undefined) return known;
    const location = await this.locationDirectory.locationOfTenant(tenantId);
    if (location === undefined) throw new TenantLocationError('The tenant in context has no data location in the directory');
    return location;
  }

  /** Every location, for the work that serves all tenants one location at a time (the dispatcher): the shared one first, then each database once. */
  async locations(): Promise<DataLocation[]> {
    const unique = new Map<string, DataLocation>([[locationKey({ kind: 'SHARED' }), { kind: 'SHARED' }]]);
    for (const location of await this.locationDirectory.databaseLocations()) unique.set(locationKey(location), location);
    return [...unique.values()];
  }

  /** The model `name` of `location`, prepared: for work that runs in no tenant (the dispatcher claims the outbox of each location). */
  async modelAt<TDoc>(location: DataLocation, name: string): Promise<Model<TDoc>> {
    const connection = await this.prepare(location);
    return this.registered<TDoc>(connection, name);
  }

  /**
   * The connection of `location`, prepared: for a store that keeps collections of its own there and scopes every access to the tenant itself (the GridFS
   * content of the attachments, ADR-0049 §1, a listed exception of the chokepoint).
   */
  connectionAt(location: DataLocation): Promise<Connection> {
    return this.prepare(location);
  }

  private resolve<TDoc>(name: string): Model<TDoc> {
    const location = this.where.get(this.tenants.current());
    if (location === undefined) throw new TenantLocationError('The data location of the tenant in context is not loaded');
    const key = locationKey(location);
    this.binding?.bindLocation(key);
    const connection = this.connections.get(key);
    if (connection === undefined) throw new TenantLocationError('The data location of the tenant in context is not prepared');
    return this.registered<TDoc>(connection, name);
  }

  /** The model on `connection`, registered there on first use (a model registered after the location was prepared gets its indexes from Mongoose). */
  private registered<TDoc>(connection: Connection, name: string): Model<TDoc> {
    const existing = connection.models[name] as Model<TDoc> | undefined;
    if (existing !== undefined) return existing;
    const schema = this.schemas.get(name);
    if (schema === undefined) throw new TenantLocationError(`No tenant model is registered as ${name}`);
    return connection.model<TDoc>(name, schema as Schema<TDoc>);
  }

  /** The connection of `location`, with every registered model and its indexes; once per location, shared by concurrent callers. */
  private prepare(location: DataLocation): Promise<Connection> {
    const key = locationKey(location);
    const known = this.prepared.get(key);
    if (known !== undefined) return known;
    if (location.kind !== 'DATABASE') return Promise.reject(new TenantLocationError('A data location this code cannot serve'));
    const database = location.database;
    if (!isTenantDatabaseName(database) || database === this.shared.name || database === this.directory.name) {
      return Promise.reject(new TenantLocationError('A tenant database must be a valid database of its own, apart from the shared and the directory databases'));
    }
    const preparing = (async () => {
      const connection = this.shared.useDb(database, { useCache: true });
      const models = [...this.schemas.keys()].map((name) => this.registered(connection, name));
      await Promise.all(models.map((model) => model.init()));
      this.connections.set(key, connection);
      return connection;
    })();
    preparing.catch(() => this.prepared.delete(key)); // a failed preparation (the database is down) is tried again by the next caller
    this.prepared.set(key, preparing);
    return preparing;
  }
}
