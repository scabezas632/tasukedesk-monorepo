import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { configurePersonalAccessTokensSettingRequestSchema, personalAccessTokensSettingSchema } from '@tasuke/contracts';
import type { ConfigurePersonalAccessTokensSettingRequest, PersonalAccessTokensSetting } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ConfigurePersonalAccessTokensSetting, GetPersonalAccessTokensSetting } from '../../application/personal-access-tokens-setting.js';
import type { PersonalAccessTokensSettingView } from '../../application/personal-access-tokens-setting.js';

/**
 * ADR-0131 §4: whether the organization lets its agents create personal access tokens: the organization administrator's alone (TENANT_ADMIN, decided by the use cases: golden
 * rule 9) and never through a personal access token. A setting of the organization in both install modes. Never cached by a client.
 */
@Controller({ path: 'personal-access-tokens-setting', version: '1' })
@UseGuards(AgentAuthGuard)
export class PersonalAccessTokensSettingController {
  constructor(
    private readonly getSetting: GetPersonalAccessTokensSetting,
    private readonly configureSetting: ConfigurePersonalAccessTokensSetting,
  ) {}

  /** The switch, off while the organization never set it. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(personalAccessTokensSettingSchema, { description: 'Whether the organization lets its agents create personal access tokens: off while it was never set' })
  @ApiProblems(401, 403, 500)
  async read(@CurrentActor() actor: AgentActorRef): Promise<PersonalAccessTokensSetting> {
    return settingOf(orProblem(await this.getSetting.execute({ actor })));
  }

  /**
   * Turns the tokens on or off for the whole organization (TENANT_ADMIN only, audited). Idempotent. Turning it off stops every token at once and creates no new one; the tokens
   * stay as they were, so turning it on again revives those not revoked and not expired.
   */
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOk(personalAccessTokensSettingSchema, { description: 'The switch as it is now' })
  @ApiProblems(401, 403, 422, 500)
  async configure(@Body({ schema: configurePersonalAccessTokensSettingRequestSchema }) body: ConfigurePersonalAccessTokensSettingRequest, @CurrentActor() actor: AgentActorRef): Promise<PersonalAccessTokensSetting> {
    return settingOf(orProblem(await this.configureSetting.execute({ actor, enabled: body.enabled })));
  }
}

const settingOf = (view: PersonalAccessTokensSettingView): PersonalAccessTokensSetting => ({ enabled: view.enabled, updatedAt: view.updatedAt === null ? null : view.updatedAt.toISOString() });
