import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TenantContext } from '../../../../shared/infrastructure/tenancy/tenant-context.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import { InstallationOrganizationFacts } from '../installation-organization-facts.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const facts = ({ zone = undefined as string | undefined, configured = true, known = true } = {}) => {
  const tenants = new TenantContext();
  const reader = new InstallationOrganizationFacts(
    { findById: (id) => Promise.resolve(known && id === TEST_TENANT_ID ? Some({ name: 'Acme Desk' }) : None) },
    { timeZoneOf: () => Promise.resolve(zone === undefined ? None : Some(zone)) },
    { current: () => Promise.resolve({ days: 365, configured }) },
    tenants,
  );
  return tenants.run(TEST_TENANT_ID, () => reader.factsFor(ADA));
};

describe('what the file says of the organization (ADR-0191 §3)', () => {
  it('is its name, the zone of who asked for the file, and how long files are kept', async () => {
    expect(await facts({ zone: 'America/Santiago' })).toEqual({ name: 'Acme Desk', timeZone: 'America/Santiago', filesKeptDays: 365 });
  });

  it('has no limit while nobody set one, and the zone is UTC for who chose none', async () => {
    expect(await facts({ configured: false })).toEqual({ name: 'Acme Desk', timeZone: 'UTC', filesKeptDays: null });
  });

  it('never says a name that is not known', async () => {
    await expect(facts({ known: false })).rejects.toThrow('The organization of the request is not there');
  });
});
