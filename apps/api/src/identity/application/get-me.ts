import { isGroupContact, isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef, KnowledgeMembership, ProductMembership } from '../../shared/kernel/actor-ref.js';
import type { TasuCategory } from '../../shared/kernel/widget-appearance.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AuthenticationFailedError } from '../domain/identity.errors.js';
import type { AgentAvatar } from '../domain/agent-avatar.js';
import type { AgentPreferences } from '../domain/agent-preferences.js';
import type { AgentRepository } from '../domain/agent.repository.js';
import type { ContactProfileReader } from './ports/contact-profile.reader.js';
import type { OrganizationTasuReader } from './ports/organization-tasu.reader.js';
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
      /** ADR-0170 §9: their role in Dojo in each product. */
      readonly knowledgeMemberships: readonly KnowledgeMembership[];
      /** ADR-0173 §9: the role Publicador of Shirase. */
      readonly bulletinPublisher: boolean;
      /** ADR-0191 §2: the permission «Responsable de privacidad». */
      readonly privacyOfficer: boolean;
      readonly teamIds: readonly string[];
      /** Q7 of ADR-0030: the organization of the agent, with the Tasu of its panel (ADR-0185 §3). A customer is never told it. */
      readonly tenant: TenantProfile & { readonly tasuCategory: TasuCategory };
      /** ADR-0102 §8: the agent's own image (`null`: the initials) and preferences, so the panel paints with them from the first request. */
      readonly avatar: AgentAvatar | null;
      readonly preferences: AgentPreferences;
    }
  | { readonly kind: 'CONTACT'; readonly id: string; readonly displayName: string; readonly productId: string }
  /** ADR-0116 §9: a customer of a group's widget, which names no product: the group of their token instead. */
  | { readonly kind: 'CONTACT'; readonly id: string; readonly displayName: string; readonly groupId: string };

export type GetMeError = AuthenticationFailedError;

/**
 * "Who is calling" (`GET /v1/me`, ADR-0016): the identity of the actor the guard authenticated, as Tasuke Desk holds it. For an agent that is its name, activity, avatar and preferences (from the
 * agent itself) and what the guard loaded for THIS request: the tenant admin mark, the roles and the teams of the `ActorRef`, which is the truth the policies use (golden rule
 * 9: never read from a token), and its organization (Q7: id, slug and name). For a customer it is their own name (asked of the contacts context) and the product of their token (the group, for a group's widget: ADR-0116 §9). No e-mail of either (golden rule 7).
 *
 * Anything that is not a person (a service, an automation, the system) or that no longer exists (an agent deactivated since the guard let them in, a contact that is gone) is the generic
 * authentication failure: the caller learns nothing more, as at the door.
 */
export class GetMe {
  constructor(
    private readonly agents: Pick<AgentRepository, 'findById'>,
    private readonly contacts: ContactProfileReader,
    private readonly tenants: TenantProfileReader,
    private readonly tasu: OrganizationTasuReader,
  ) {}

  async execute(query: GetMeQuery): Promise<Result<Me, GetMeError>> {
    const { actor } = query;
    switch (actor.type) {
      case 'AGENT': {
        const found = await this.agents.findById(actor.agentId);
        const agent = found.isSome() ? found.unwrap().toSnapshot() : undefined;
        if (agent === undefined || !agent.active) return Err(new AuthenticationFailedError('AGENT_UNAVAILABLE'));
        const tenant = await this.tenants.profileOf(actor.tenantId); // the actor's: what the guard resolved and stamped for this request
        if (tenant.isNone()) return Err(new AuthenticationFailedError('UNKNOWN_TENANT'));
        return Ok({
          kind: 'AGENT',
          id: actor.agentId,
          displayName: agent.displayName,
          tenantAdmin: isTenantAdmin(actor),
          active: true,
          memberships: actor.memberships,
          knowledgeMemberships: actor.knowledgeMemberships ?? [],
          bulletinPublisher: actor.bulletinPublisher === true,
          privacyOfficer: actor.privacyOfficer === true,
          teamIds: actor.teamIds,
          tenant: { ...tenant.unwrap(), tasuCategory: await this.tasu.category() },
          avatar: agent.avatar,
          preferences: agent.preferences,
        });
      }
      case 'CONTACT': {
        const name = await this.contacts.displayNameOf(actor.contactId);
        if (name.isNone()) return Err(new AuthenticationFailedError('INVALID_TOKEN'));
        const person = { kind: 'CONTACT', id: actor.contactId, displayName: name.unwrap() } as const;
        // ADR-0116 §9: a group's widget names no product, so its customer is told the group of their token, never a product of it.
        return Ok(isGroupContact(actor) ? { ...person, groupId: actor.groupId } : { ...person, productId: actor.productId });
      }
      case 'SERVICE':
      case 'AUTOMATION':
      case 'INTEGRATION': // ADR-0126, ADR-0173 §6: never a person, and no token of this door carries it
      case 'SYSTEM':
        return Err(new AuthenticationFailedError('INVALID_TOKEN'));
    }
  }
}
