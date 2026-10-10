import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { Agent, LinkedIdentity } from '../domain/agent.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import { LastSigningInTenantAdminError, LastTenantAdminError } from '../domain/identity.errors.js';

/**
 * ADR-0026: taking the mark from, or deactivating, the only ACTIVE tenant admin is rejected. Call it inside the
 * unit of work, before changing `agent`, so the count and the write see the same data; it first locks the admin set, so concurrent changes cannot both pass (write skew). An agent that is not an
 * active tenant admin never reduces the count, so it is never restricted.
 */
export async function ensureNotLastTenantAdmin(agents: AgentRepository, agent: Agent): Promise<Result<void, LastTenantAdminError>> {
  const { active, tenantAdmin } = agent.toSnapshot();
  if (!active || !tenantAdmin) return Ok(undefined);
  await agents.lockTenantAdministration();
  return (await agents.countActiveTenantAdmins()) > 1 ? Ok(undefined) : Err(new LastTenantAdminError());
}

/**
 * ADR-0046 §11, the agent side of the lockout guard: a change of an active tenant admin (deactivating it, taking its mark: `remaining` is then empty; unlinking an identity:
 * `remaining` is what it keeps) is refused when, before it, an active admin could sign in through an enabled provider and, after it, none could. A change that takes no way
 * in away (an admin who signs in through nothing enabled) is never refused. Call it inside the unit of work, before changing `agent`: it locks the admin set first, the
 * same sentinel the provider side and the count use, so concurrent changes of admins and providers cannot both pass.
 */
export async function ensureAdminsCanStillSignIn(
  agents: AgentRepository,
  providers: Pick<AgentIdentityProviderRepository, 'findEnabled'>,
  agent: Agent,
  remaining: readonly LinkedIdentity[],
): Promise<Result<void, LastSigningInTenantAdminError>> {
  const { active, tenantAdmin, identities } = agent.toSnapshot();
  if (!active || !tenantAdmin) return Ok(undefined);
  await agents.lockTenantAdministration();
  const enabled = new Set((await providers.findEnabled()).map((provider) => provider.slug));
  const waysIn = (list: readonly LinkedIdentity[]): boolean => list.some((identity) => enabled.has(identity.provider));
  if (!waysIn(identities)) return Ok(undefined); // this admin is no way in now: the change takes nothing away
  if (waysIn(remaining)) return Ok(undefined);
  const others = await agents.signInProvidersOfActiveTenantAdmins(agent.id);
  return others.some((slug) => enabled.has(slug)) ? Ok(undefined) : Err(new LastSigningInTenantAdminError());
}
