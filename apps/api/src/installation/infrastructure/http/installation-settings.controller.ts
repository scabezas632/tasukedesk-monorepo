import { Controller, Get, Header, Inject, UseGuards } from '@nestjs/common';
import { installationStatusSchema } from '@tasuke/contracts';
import type { InstallationStatus } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import { GetInstallationStatus } from '../../application/get-installation-status.js';
import type { InstallationAddresses } from '../installation-addresses.js';
import { INSTALLATION_ADDRESSES } from '../../installation.tokens.js';
import { SingleModeGuard } from './single-mode.guard.js';

/**
 * ADR-0052 §5, the «Instalación» page of a self-hosted installation: the organization administrator's (TENANT_ADMIN, decided by the use case: golden rule 9). Single mode
 * only: hosted mode answers 404 to everyone. Never cached by a client: it changes with the installation.
 */
@Controller({ path: 'installation', version: '1' })
@UseGuards(SingleModeGuard, AgentAuthGuard)
export class InstallationSettingsController {
  constructor(
    private readonly getStatus: GetInstallationStatus,
    @Inject(INSTALLATION_ADDRESSES) private readonly addresses: InstallationAddresses,
  ) {}

  /** The checks of `doctor` run in the API (cached for 30 s), with the return addresses to copy into the OAuth clients. Never a secret. */
  @Get('status')
  @Header('Cache-Control', 'no-store')
  @ApiOk(installationStatusSchema, { description: 'The install diagnosis (the checks of doctor) and the addresses to authorize in the OAuth clients' })
  @ApiProblems(401, 403, 404, 500)
  @ApiRateLimited()
  async status(@CurrentActor() actor: AgentActorRef): Promise<InstallationStatus> {
    const result = await this.getStatus.execute({ actor });
    const refusal = result.isErr() ? result.unwrapErr() : undefined;
    if (refusal instanceof RateLimitedError) throw new DomainProblemException(refusal, { 'Retry-After': String(refusal.retryAfterSeconds) });
    const view = orProblem(result);
    return {
      checkedAt: view.checkedAt.toISOString(),
      summary: view.summary,
      findings: view.findings.map(({ cause, fix, ...item }) => ({ ...item, ...(cause === undefined ? {} : { cause }), ...(fix === undefined ? {} : { fix }), facts: { ...item.facts } as InstallationStatus['findings'][number]['facts'] })),
      ...this.addresses,
    };
  }
}
