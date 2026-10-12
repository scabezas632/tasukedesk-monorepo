import { Controller, Get, Header, Inject, NotFoundException, UseGuards } from '@nestjs/common';
import { installationSetupSchema } from '@tasuke/contracts';
import type { InstallationSetup } from '@tasuke/contracts';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import type { RequestTenant } from '../../../shared/infrastructure/tenancy/request-tenant.js';
import { REQUEST_TENANT } from '../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import { InstallationSetupStatus } from '../../application/installation-setup.js';
import { SignInOptionsAddressGuard } from './sign-in-options-address.guard.js';

/**
 * ADR-0052 §4: whether a self-hosted installation still waits for its first administrator, for the panel to offer «Configurar Tasuke». Public (nobody can sign in yet) and
 * never cached (it changes with the claim); counted by the lenient limit of the login page's reads. Hosted mode has no default organization and no setup: 404.
 */
@Controller({ path: 'installation', version: '1' })
export class InstallationController {
  constructor(
    @Inject(REQUEST_TENANT) private readonly tenant: RequestTenant,
    private readonly status: InstallationSetupStatus,
  ) {}

  @Get('setup')
  @UseGuards(SignInOptionsAddressGuard)
  @Header('Cache-Control', 'no-store')
  @ApiOk(installationSetupSchema, { description: 'UNCLAIMED while the organization has no active administrator (claim it with the setup code of the API log), else CLAIMED' })
  @ApiProblems(404, 500)
  @ApiRateLimited()
  async setup(): Promise<InstallationSetup> {
    if (this.tenant.stamp().isNone()) throw new NotFoundException();
    return { status: await this.status.execute() };
  }
}
