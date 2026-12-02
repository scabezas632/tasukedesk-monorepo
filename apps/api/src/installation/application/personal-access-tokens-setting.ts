import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { isPersonalAccessTokenActor, isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { IntegrationSettings } from './ports/integration-settings.js';

export const PERSONAL_ACCESS_TOKENS_CONFIGURED = 'installation.personal-access-tokens-configured';

/** What the panel shows of the switch: its value and when it last changed (`null`: never set, so off). Never who changed it: the audit trail keeps that. */
export interface PersonalAccessTokensSettingView {
  readonly enabled: boolean;
  readonly updatedAt: Date | null;
}

/** ADR-0131 §4: the organization's administrator, and never through a personal access token (a token has no administration, §1, and cannot change what governs tokens). */
const mayAdminister = (actor: ActorRef): boolean => isTenantAdmin(actor) && !isPersonalAccessTokenActor(actor);

async function viewOf(settings: IntegrationSettings): Promise<PersonalAccessTokensSettingView> {
  const setting = await settings.personalAccessTokens();
  return setting === undefined ? { enabled: false, updatedAt: null } : { enabled: setting.enabled, updatedAt: setting.updatedAt };
}

/** ADR-0131 §4: whether the organization lets its agents create personal access tokens. Off while it was never set. */
export class GetPersonalAccessTokensSetting {
  constructor(private readonly settings: IntegrationSettings) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<PersonalAccessTokensSettingView, InsufficientRoleError>> {
    if (!mayAdminister(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(await viewOf(this.settings));
  }
}

export interface ConfigurePersonalAccessTokensSettingCommand {
  readonly actor: ActorRef;
  readonly enabled: boolean;
  readonly correlationId?: string;
}

/**
 * ADR-0131 §4: a TENANT_ADMIN turns the personal access tokens on or off for the whole organization (golden rule 9: decided here, not by a guard). A real change is kept
 * with its instant and author and recorded for the audit trail (`installation.personal-access-tokens-configured`, `{ enabled }`), in one unit of work; setting the value
 * it already has changes and records nothing. Turning it off stops every token at once (`PersonalAccessTokensSwitch` is read on each authenticated call) and creates no
 * new one; the tokens themselves stay as they were, so turning it on again revives those not revoked and not expired.
 */
export class ConfigurePersonalAccessTokensSetting {
  constructor(
    private readonly settings: IntegrationSettings,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigurePersonalAccessTokensSettingCommand): Promise<Result<PersonalAccessTokensSettingView, InsufficientRoleError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !mayAdminister(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<PersonalAccessTokensSettingView, InsufficientRoleError>> => {
      const current = await viewOf(this.settings);
      if (current.enabled === command.enabled) return Ok(current);
      await this.settings.configurePersonalAccessTokens(command.enabled, ctx.now, actor.agentId);
      await this.events.record([eventOf(PERSONAL_ACCESS_TOKENS_CONFIGURED, { type: 'IntegrationSettings', id: ctx.tenantId, productId: null }, { enabled: command.enabled }, ctx)]);
      return Ok({ enabled: command.enabled, updatedAt: ctx.now });
    });
  }
}

/**
 * ADR-0131 §4: whether personal access tokens are on, as the identity context reads it when it creates a token and the guard when it authenticates one (never cached:
 * turning it off cuts the next call). No actor: the system asks it for the organization of the work in progress.
 */
export class PersonalAccessTokensSwitch {
  constructor(private readonly settings: Pick<IntegrationSettings, 'personalAccessTokens'>) {}

  async isOn(): Promise<boolean> {
    return (await this.settings.personalAccessTokens())?.enabled === true;
  }
}
