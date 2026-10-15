import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { ContactReadPolicy, ContactReadScope } from './contact-read.policy.js';
import type { HelpDeskDirectory } from './ports/help-desk.directory.js';

/** The read scope of an agent (ADR-0057): the help desk of each product it holds a role in is asked of the products context, then the policy decides. */
export async function contactReadScopeOf(actor: ActorRef, policy: ContactReadPolicy, helpDesks: HelpDeskDirectory): Promise<ContactReadScope> {
  const teams = new Map<string, string>();
  for (const productId of policy.productsOf(actor)) {
    const team = await helpDesks.helpDeskTeamOf(productId);
    if (team.isSome()) teams.set(productId, team.unwrap());
  }
  return policy.scopeOf(actor, teams);
}
