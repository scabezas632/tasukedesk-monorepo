import { Controller, Get, Header, Inject, Param, UseGuards } from '@nestjs/common';
import { publicTenantSchema } from '@tasuke/contracts';
import type { PublicTenant } from '@tasuke/contracts';
import { z } from 'zod';
import { ORGANIZATIONS_BY_SLUG } from '../../../shared/infrastructure/directory/directory.tokens.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import type { OrganizationsBySlug } from '../../../shared/infrastructure/tenancy/organizations-by-slug.js';
import { TENANT_SLUG_MAX_LENGTH } from '../../../shared/kernel/default-tenant.js';
import { Err } from '../../../shared/kernel/result.js';
import { TenantNotFoundError } from '../../domain/tenant.errors.js';
import { TenantLookupAddressGuard } from './tenant-lookup-address.guard.js';

/** How long a browser or a proxy (and the panel's own cache) may keep an organization found by its slug. */
const TENANT_LOOKUP_MAX_AGE_SECONDS = 60;

const bySlugPath = z.object({ slug: z.string().min(1).max(TENANT_SLUG_MAX_LENGTH) });
type BySlugPath = z.infer<typeof bySlugPath>;

/**
 * S9: the organization a panel subdomain names, for the panel to decide whether to show its sign-in page. Public (nobody is signed in yet) and briefly cacheable; the slug and
 * the name only. A reserved slug (`default` included), an unknown one and one of an organization that is not ACTIVE get the same 404 `TENANT_NOT_FOUND`, so the answer
 * never says which organizations are suspended. Counted per address by a lenient limit of its own (`TENANT_LOOKUP_RATE_LIMIT`).
 */
@Controller({ path: 'tenants', version: '1' })
export class TenantsController {
  constructor(@Inject(ORGANIZATIONS_BY_SLUG) private readonly organizations: Pick<OrganizationsBySlug, 'find'>) {}

  @Get('by-slug/:slug')
  @UseGuards(TenantLookupAddressGuard)
  @Header('Cache-Control', `public, max-age=${TENANT_LOOKUP_MAX_AGE_SECONDS}`)
  @ApiOk(publicTenantSchema, { description: 'The ACTIVE organization of the slug: its slug and its name' })
  @ApiProblems(404, 422, 500)
  @ApiRateLimited()
  async bySlug(@Param({ schema: bySlugPath }) path: BySlugPath): Promise<PublicTenant> {
    const found = await this.organizations.find(path.slug);
    if (found.isNone()) return orProblem(Err(new TenantNotFoundError()));
    const { slug, name } = found.unwrap();
    return { slug, name };
  }
}
