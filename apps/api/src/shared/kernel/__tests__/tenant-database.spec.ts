import { describe, expect, it } from 'vitest';
import { INVALID_TENANT_DATABASE_NAMES, VALID_TENANT_DATABASE_NAMES } from '../../../../test/support/tenant-database-names.js';
import { isTenantDatabaseName } from '../tenant-database.js';

describe('isTenantDatabaseName: the one rule for a database of its own (ADR-0030 §2)', () => {
  it.each(VALID_TENANT_DATABASE_NAMES)('takes %s', (database) => {
    expect(isTenantDatabaseName(database)).toBe(true);
  });

  it.each(INVALID_TENANT_DATABASE_NAMES)('refuses a name with %s', (_, database) => {
    expect(isTenantDatabaseName(database)).toBe(false);
  });
});
