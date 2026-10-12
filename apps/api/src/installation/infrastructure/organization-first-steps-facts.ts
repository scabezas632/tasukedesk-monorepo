import type { SupportMailboxRepository } from '../../email/domain/support-mailbox.repository.js';
import { ownEmailDomainOf } from '../../identity/application/enable-just-in-time-for-own-domain.js';
import type { ListAgents } from '../../identity/application/list-agents.js';
import type { ListIdentityProviders } from '../../identity/application/list-identity-providers.js';
import type { TeamMembershipReader } from '../../identity/application/ports/team-membership.reader.js';
import type { AgentRow } from '../../identity/application/ports/agent.reader.js';
import type { AgentRepository } from '../../identity/domain/agent.repository.js';
import type { ListProducts } from '../../products/application/list-products.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { FirstStepsFacts, SignInProviderFact } from '../application/ports/first-steps.js';

/** The agents read for the steps about people: a few pages, plenty for an installation that is starting (a later page only matters when the earlier ones had nobody). */
const AGENT_PAGES = 5;
const PAGE_SIZE = 100;

export interface OrganizationFirstStepsPorts {
  readonly listProducts: ListProducts;
  readonly listAgents: ListAgents;
  readonly listProviders: ListIdentityProviders;
  readonly mailboxes: Pick<SupportMailboxRepository, 'list'>;
  readonly teams: TeamMembershipReader;
  readonly agents: Pick<AgentRepository, 'findById'>;
}

/**
 * `FirstStepsFacts` through the contexts that own each fact, read as the administrator who asks: their use cases (and so their policies) for products, agents and sign-in
 * providers, the mailboxes' repository for the status of each mailbox, the products context for team memberships. A read that is refused counts as "not done".
 */
export class OrganizationFirstStepsFacts implements FirstStepsFacts {
  constructor(private readonly ports: OrganizationFirstStepsPorts) {}

  async hasProduct(actor: ActorRef): Promise<boolean> {
    const page = await this.ports.listProducts.execute({ actor, limit: 1 });
    return page.isOk() && page.unwrap().items.length > 0;
  }

  async hasConnectedMailbox(): Promise<boolean> {
    return (await this.ports.mailboxes.list()).some((mailbox) => mailbox.status === 'CONNECTED');
  }

  async hasAgentWithTeam(actor: ActorRef): Promise<boolean> {
    return this.someAgent(actor, async (agent) => agent.active && (await this.ports.teams.teamIdsOf(agent.id)).length > 0);
  }

  async hasOtherAgentWithRole(actor: ActorRef): Promise<boolean> {
    const self = actor.type === 'AGENT' ? actor.agentId.toLowerCase() : undefined;
    return this.someAgent(actor, (agent) => Promise.resolve(agent.active && agent.id.toLowerCase() !== self && agent.memberships.length > 0));
  }

  async signInProviders(actor: ActorRef): Promise<readonly SignInProviderFact[]> {
    const rows = await this.ports.listProviders.execute({ actor });
    if (rows.isErr()) return [];
    return rows.unwrap().map((row) => ({
      id: row.id,
      slug: row.slug,
      displayName: row.displayName,
      kind: row.kind,
      managedBy: row.managedBy,
      enabled: row.enabled,
      allowedDomains: row.oidc?.allowedDomains ?? [],
      jit: { enabled: row.oidc?.jit.enabled ?? false, allowedDomains: row.oidc?.jit.allowedDomains ?? [] },
    }));
  }

  ownEmailDomain(actor: ActorRef): Promise<string | undefined> {
    return ownEmailDomainOf(this.ports.agents, actor);
  }

  private async someAgent(actor: ActorRef, test: (agent: AgentRow) => Promise<boolean>): Promise<boolean> {
    let cursor: string | undefined;
    for (let page = 0; page < AGENT_PAGES; page++) {
      const answer = await this.ports.listAgents.execute({ actor, limit: PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) });
      if (answer.isErr()) return false;
      const { items, nextCursor } = answer.unwrap();
      for (const agent of items) if (await test(agent)) return true;
      if (nextCursor === null) return false;
      cursor = nextCursor;
    }
    return false;
  }
}
