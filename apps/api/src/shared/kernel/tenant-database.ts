/** The databases of the server itself: no tenant's data may live in them. */
const SERVER_DATABASES: ReadonlySet<string> = new Set(['admin', 'local', 'config']);

/**
 * A database name every MongoDB deployment accepts: 1 to 63 of a-z, 0-9, `_` and `-`, starting with a letter or a digit. Lowercase only, because MongoDB
 * refuses two databases whose names differ only in case.
 */
const DATABASE_NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/;

/**
 * Whether `database` can hold the data of a tenant of its own (ADR-0030 §2): a valid name, none of the server's own. One rule, here: the `Tenant` aggregate
 * refuses any other name, and the data-location registry refuses to serve one. Which name a tenant gets is the operator's decision; this only refuses one
 * that cannot work.
 */
export const isTenantDatabaseName = (database: string): boolean => DATABASE_NAME.test(database) && !SERVER_DATABASES.has(database);
