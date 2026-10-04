/**
 * Points a `mongodb://` URI at one database, keeping its options. Explicit about its input: a URI of another
 * shape throws instead of coming back unchanged (a silent no-op would run tests against the wrong database).
 */
export function uriForDatabase(baseUri: string, dbName: string): string {
  if (!/^[A-Za-z0-9_]+$/.test(dbName)) throw new Error('Invalid test database name');
  const match = /^(mongodb:\/\/[^/?]+)(?:\/[^?]*)?(\?.*)?$/.exec(baseUri);
  if (match === null) throw new Error('Unsupported test MongoDB URI (expected mongodb://host[:port][/db][?options])');
  return `${match[1]}/${dbName}${match[2] ?? ''}`;
}
