import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import { None, Some } from '../../../kernel/result.js';
import type { Option } from '../../../kernel/result.js';
import type { TenantId } from '../../../kernel/tenant-id.js';
import type { DirectoryOrganization, OrganizationDirectory } from '../../directory/global-directory.js';
import { OrganizationsBySlug } from '../organizations-by-slug.js';
import { TenantContext, TenantContextError } from '../tenant-context.js';

const ACME: DirectoryOrganization = { tenantId: OTHER_TENANT_ID, slug: 'acme', name: 'Acme Corp' };
/** What the directory holds as ACTIVE: `acme`, and `www`, a slug the installation reserved after the organization took it. */
const directory: OrganizationDirectory = {
  activeOrganizationOfSlug: (slug): Promise<Option<DirectoryOrganization>> =>
    Promise.resolve(slug === 'acme' ? Some(ACME) : slug === 'www' ? Some({ ...ACME, slug: 'www' }) : None),
};
const reserved = { has: (slug: string): boolean => slug === 'www' || slug === 'default' };

/** S9: the organization of a slug, for a sign-in and for the panel's lookup: reserved slugs and organizations that are not ACTIVE are never found. */
describe('OrganizationsBySlug (S9)', () => {
  const inRequest = async <T>(work: (organizations: OrganizationsBySlug) => Promise<T>): Promise<{ result: T; stamped: TenantId | undefined }> => {
    const tenants = new TenantContext();
    return tenants.open(async () => {
      const result = await work(new OrganizationsBySlug(tenants, directory, reserved));
      let stamped: TenantId | undefined;
      try {
        stamped = tenants.current();
      } catch (error) {
        if (!(error instanceof TenantContextError)) throw error;
      }
      return { result, stamped };
    });
  };

  it('finds an ACTIVE organization by its slug, with its name, and stamps nothing', async () => {
    const { result, stamped } = await inRequest((organizations) => organizations.find('acme'));
    expect(result.unwrap()).toEqual(ACME);
    expect(stamped).toBeUndefined();
  });

  it('stamps the tenant of an ACTIVE organization a sign-in names, and answers it', async () => {
    const { result, stamped } = await inRequest((organizations) => organizations.stamp('acme'));
    expect(result.unwrap()).toBe(OTHER_TENANT_ID);
    expect(stamped).toBe(OTHER_TENANT_ID);
  });

  it.each([
    ['a reserved slug, even one an organization holds', 'www'],
    ['the default tenant’s own slug', 'default'],
    ['a slug the directory holds no ACTIVE organization for (unknown or suspended)', 'globex'],
  ])('finds nothing and stamps nothing for %s', async (_, slug) => {
    const asks: Array<(o: OrganizationsBySlug) => Promise<Option<unknown>>> = [(o) => o.find(slug), (o) => o.stamp(slug)];
    for (const ask of asks) {
      const { result, stamped } = await inRequest(ask);
      expect(result.isNone()).toBe(true);
      expect(stamped).toBeUndefined();
    }
  });
});
