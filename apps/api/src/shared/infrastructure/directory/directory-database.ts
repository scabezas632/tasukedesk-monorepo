/** The database the driver uses when a connection string names none. */
const DRIVER_DEFAULT_DATABASE = 'test';

/** `mongodb://[user:pass@]host[,host...][/database][?options]`: the hosts never hold a raw `/` (credentials are percent-encoded). */
const MONGO_URI = /^mongodb(?:\+srv)?:\/\/[^/?]*(?:\/([^?]*))?(?:\?.*)?$/;

/**
 * The database of the global directory (ADR-0030 §3): a small database of its own, in the same cluster and on the same client as the data of the tenants,
 * named after the database of the connection string (`tasuke` → `tasuke_directory`). Deriving it keeps today's environment unchanged, and gives every
 * test database (and every browser-test stack) its own directory.
 */
export function directoryDatabaseOf(uri: string): string {
  const match = MONGO_URI.exec(uri);
  if (match === null) throw new Error('Not a MongoDB connection string'); // never the value: it can hold credentials
  const database = decodeURIComponent(match[1] ?? '');
  return `${database === '' ? DRIVER_DEFAULT_DATABASE : database}_directory`;
}
