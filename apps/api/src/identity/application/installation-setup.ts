import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { Agent, truncateDisplayName } from '../domain/agent.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { formatSetupCode, normalizeSetupCode } from '../domain/setup-code.js';
import type { AdmittedAgent } from './admit-agent-identity.js';
import type { AgentOfIdentity } from './complete-oidc-sign-in.js';
import type { AgentByIdentityQuery } from './ports/agent-by-identity.query.js';
import type { SetupCodeSecrets, SetupCodeStore } from './ports/setup-codes.js';
import { displayNameOf } from './provision-agent-just-in-time.js';

/** ADR-0052 §4: how long a setup code stays valid after the boot that wrote it. */
export const SETUP_CODE_TTL_SECONDS = 86_400;
/** Who records the claim: the system, on behalf of the setup code (the person did not exist as an agent yet, and nobody grants themselves anything). */
export const INSTALLATION_SETUP_REASON = 'installation-setup';

/** Whether a self-hosted installation still waits for its first administrator. */
export type InstallationSetupState = 'UNCLAIMED' | 'CLAIMED';

/**
 * ADR-0052 §4, at boot (single mode, no `BOOTSTRAP_ADMIN_*`): while the organization has no active administrator, a fresh code is kept (its SHA-256 only, 24 hours) and
 * written to the log ONCE, at WARN, with what to do with it; the code itself never goes anywhere else. Once there is an administrator nothing is offered and the codes
 * left are forgotten. Runs inside the organization (the seeder enters it).
 */
export class OfferInstallationSetupCode {
  constructor(
    private readonly agents: Pick<AgentRepository, 'countActiveTenantAdmins'>,
    private readonly codes: SetupCodeStore,
    private readonly secrets: SetupCodeSecrets,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {}

  async execute(tenantId: TenantId): Promise<'OFFERED' | 'CLAIMED'> {
    if ((await this.agents.countActiveTenantAdmins()) > 0) {
      await this.codes.clear(tenantId);
      return 'CLAIMED';
    }
    const code = this.secrets.generate();
    const createdAt = this.clock.now();
    const expiresAt = new Date(createdAt.getTime() + SETUP_CODE_TTL_SECONDS * 1000);
    await this.codes.add({ hash: this.secrets.digestOf(code), tenantId, createdAt, expiresAt });
    // The one place the code is ever written: the operator reads it here (ADR-0052 §4). A field name the logger never redacts, and nothing personal.
    this.logger.warn('installation_setup_code', { setupCode: formatSetupCode(code), expiresAt: expiresAt.toISOString(), next: 'open <PUBLIC_URL>/setup and enter this code, then sign in' });
    return 'OFFERED';
  }
}

/** What the panel asks before it offers «Configurar Tasuke»: whether the organization has an active administrator. Runs inside the organization. */
export class InstallationSetupStatus {
  constructor(private readonly agents: Pick<AgentRepository, 'countActiveTenantAdmins'>) {}

  async execute(): Promise<InstallationSetupState> {
    return (await this.agents.countActiveTenantAdmins()) > 0 ? 'CLAIMED' : 'UNCLAIMED';
  }
}

/** The typed code at the start of a sign-in (ADR-0052 §4): the digest of a valid code of the organization, or nothing. Never logs or echoes what was typed. */
export class SetupCodeCheck {
  constructor(
    private readonly codes: Pick<SetupCodeStore, 'isValid'>,
    private readonly secrets: Pick<SetupCodeSecrets, 'digestOf'>,
    private readonly clock: Clock,
  ) {}

  async validHashOf(typed: string, tenantId: TenantId): Promise<string | undefined> {
    const code = normalizeSetupCode(typed);
    if (code === undefined) return undefined;
    const hash = this.secrets.digestOf(code);
    return (await this.codes.isValid(hash, tenantId, this.clock.now())) ? hash : undefined;
  }
}

/** Why a claim was refused: a constant for the log, with the provider slug. Never the e-mail, the name or the subject. */
export type ClaimRefusal = 'ALREADY_CLAIMED' | 'CODE_INVALID' | 'IDENTITY_TAKEN' | 'INVALID_CLAIMS' | 'CONCURRENT_CLAIM';

/**
 * ADR-0052 §4: the sign-in that started with a valid setup code came back with a verified identity. In ONE unit of work, under the administration lock: the organization
 * must still have no active administrator, the code is burned (every code of the organization goes), and the person becomes its administrator: a new agent linked to the
 * identity, or the ACTIVE agent that already holds it. Recorded by the system (`installation-setup`). A deactivated agent holding the identity is never revived: refused.
 * Every refusal rolls back (the code stays) and answers `null`, the generic 401 of any refused sign-in. Golden rule 9: the mark comes from Tasuke, never from a claim.
 */
export class ClaimInstallation {
  constructor(
    private readonly agents: AgentRepository,
    private readonly identities: AgentByIdentityQuery,
    private readonly codes: Pick<SetupCodeStore, 'consume'>,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {}

  async execute(identity: Parameters<AgentOfIdentity>[0] & { readonly setupCodeHash: string }): Promise<AdmittedAgent | null> {
    const { provider, claims, tenantId, setupCodeHash } = identity;
    const ctx = this.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: INSTALLATION_SETUP_REASON } });
    const claimed = await this.unitOfWork.run(async (): Promise<Result<string, ClaimRefusal>> => {
      await this.agents.lockTenantAdministration();
      if ((await this.agents.countActiveTenantAdmins()) > 0) return Err('ALREADY_CLAIMED');
      // The admin is prepared first and the code burned only right before the write: a claim refused on the way never spends it, even in a store without a transaction.
      const holder = await this.identities.findActive(provider.slug, claims.subject);
      let agent: Agent;
      if (holder.isSome()) {
        const found = await this.agents.findById(holder.unwrap().agentId);
        if (found.isNone()) return Err('IDENTITY_TAKEN');
        agent = found.unwrap();
        agent.grantTenantAdmin(ctx);
      } else {
        const email = claims.emailVerified ? claims.email : undefined;
        const registered = Agent.register({ displayName: truncateDisplayName(displayNameOf(claims, provider.slug)), email, tenantAdmin: true }, ctx);
        if (registered.isErr()) return Err('INVALID_CLAIMS');
        agent = registered.unwrap();
        if (agent.linkIdentity({ provider: provider.slug, subject: claims.subject }, ctx).isErr()) return Err('INVALID_CLAIMS');
      }
      if (!(await this.codes.consume(setupCodeHash, tenantId, this.clock.now()))) return Err('CODE_INVALID');
      const saved = await this.agents.save(agent);
      if (saved.isErr()) {
        // Either refusal rolls the unit of work back, the code with it. A ConcurrencyError is another claim (or edit) that won the race; IdentityAlreadyLinked is a
        // deactivated agent that holds the identity (never revived).
        return Err(saved.unwrapErr() instanceof ConcurrencyError ? 'CONCURRENT_CLAIM' : 'IDENTITY_TAKEN');
      }
      return Ok(agent.id);
    });
    if (claimed.isErr()) {
      this.logger.warn('installation_claim_refused', { outcome: claimed.unwrapErr(), provider: provider.slug });
      return null;
    }
    const agentId = claimed.unwrap();
    this.logger.info('installation_claimed', { agentId, provider: provider.slug });
    return { agentId, tenantAdmin: true, memberships: [], provider: provider.slug, subject: claims.subject, release: async () => Promise.resolve() }; // the code flow spends nothing to give back
  }
}

/** A sign-in that started with a setup code claims the installation; any other goes the usual way (`fallback`: the linked agent, or JIT). */
export function claimingAgentOf(claim: ClaimInstallation, fallback: AgentOfIdentity): AgentOfIdentity {
  return async (identity) => {
    const { setupCodeHash } = identity;
    return setupCodeHash === undefined ? fallback(identity) : claim.execute({ ...identity, setupCodeHash });
  };
}
