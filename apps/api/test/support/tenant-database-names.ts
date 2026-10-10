/** The cases of the tenant database name rule (`isTenantDatabaseName`), shared by every caller's test so that they are all held to the same rule. */
export const VALID_TENANT_DATABASE_NAMES: readonly string[] = ['a', 'tenant_acme', 'acme-2', '9lives', 'x'.repeat(63)];

export const INVALID_TENANT_DATABASE_NAMES: ReadonlyArray<readonly [reason: string, database: string]> = [
  ['empty', ''],
  ['upper case (MongoDB refuses two names that differ only in case)', 'Tenant_acme'],
  ['a dot', 'tenant.acme'],
  ['a slash', 'tenant/acme'],
  ['a space', 'tenant acme'],
  ['a dollar sign', 'tenant$acme'],
  ['a leading hyphen', '-acme'],
  ['a leading underscore', '_acme'],
  ['more than 63 characters', 'x'.repeat(64)],
  ['a database of the server itself: admin', 'admin'],
  ['a database of the server itself: local', 'local'],
  ['a database of the server itself: config', 'config'],
];
