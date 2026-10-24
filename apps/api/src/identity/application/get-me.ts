import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef, ProductMembership } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AuthenticationFailedError } from '../domain/identity.errors.js';
import type { AgentReader } from './ports/agent.reader.js';
import type { ContactProfileReader } from './ports/contact-profile.reader.js';
import type { TenantProfile, TenantProfileReader } from './ports/tenant-profile.reader.js';

export interface GetMeQuery {
  /** Whoever the guard authenticated: an agent or a customer. */
  readonly actor: ActorRef;
}

export type Me =
  | {
      readonly kind: 'AGENT';
      readonly id: string;
      readonly displayName: string;
      readonly tenantAdmin: boolean;
      readonly active: boolean;
      readonly memberships: readonly ProductMembership[];
      readonly teamIds: readonly string[];
      /** Q7 of ADR-0030: the organization of the agent. A customer is never told it. */
      readonly tenant: TenantProfile;
    }
  | { readonly kind: 'CONTACT'; readonly id: string; readonly displayName: string; readonly productId: string };

export type GetMeError = AuthenticationFailedError;

/**
 * "Who is calling" (`GET /v1/me`, ADR-0016): the identity of the actor the guard authenticated, as Tasuke Desk holds it. For an agent that is its name and activity (from the
 * agents' read model) and what the guard loaded for THIS request: the tenant admin mark, the roles and the teams of the `ActorRef`, which is the truth the policies use (golden rule
 * 9: never read from a token), and its organization (Q7: id, slug and name). For a customer it is their own name (asked of the contacts context) and the product of their token. No e-mail of either (golden rule 7).
 *
 * Anything that is not a person (a service, an automation, the system) or that no longer exists (an agent deactivated since the guard let them in, a contact that is gone) is the generic
 * authentication failure: the caller learns nothing more, as at the door.
 */
export class GetMe {
  constructor(
    private readonly agents: AgentReader,
    private readonly contacts: ContactProfileReader,
    private readonly tenants: TenantProfileReader,
  ) {}

  async execute(query: GetMeQuery): Promise<Result<Me, GetMeError>> {
    const { actor } = query;
    switch (actor.type) {
      case 'AGENT': {
        const row = await this.agents.findById(actor.agentId);
        if (row.isNone() || !row.unwrap().active) return Err(new AuthenticationFailedError('AGENT_UNAVAILABLE'));
        const tenant = await this.tenants.profileOf(actor.tenantId); // the actor's: what the guard resolved and stamped for this request
        if (tenant.isNone()) return Err(new AuthenticationFailedError('UNKNOWN_TENANT'));
        return Ok({
          kind: 'AGENT',
          id: actor.agentId,
          displayName: row.unwrap().displayName,
          tenantAdmin: isTenantAdmin(actor),
          active: true,
          memberships: actor.memberships,
          teamIds: actor.teamIds,
          tenant: tenant.unwrap(),
        });
      }
      case 'CONTACT': {
        const name = await this.contacts.displayNameOf(actor.contactId);
        if (name.isNone()) return Err(new AuthenticationFailedError('INVALID_TOKEN'));
        return Ok({ kind: 'CONTACT', id: actor.contactId, displayName: name.unwrap(), productId: actor.productId });
      }
      case 'SERVICE':
      case 'AUTOMATION':
      case 'SYSTEM':
        return Err(new AuthenticationFailedError('INVALID_TOKEN'));
    }
  }
}
