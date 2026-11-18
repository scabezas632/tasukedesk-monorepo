import { isGroupContact } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { TicketGroupMembershipDirectory } from './ports/ticket-group-membership.directory.js';

/** What a use case reads of a group to decide a customer's tickets (ADR-0116 §9). */
export type GroupMembers = Pick<TicketGroupMembershipDirectory, 'membersOf'>;

/**
 * ADR-0116 §9: the actor `TicketAccessPolicy` decides with. A customer of a group's widget carries the products that are members of the group NOW, read from
 * Tasuke on every request (never from the token, golden rule 9), so a product that left the group stops showing its tickets at once, except the ones that
 * entered through the group. Every other actor, and any actor of a use case wired without the directory, is answered as it came.
 */
export async function withGroupMembers(groups: GroupMembers | undefined, actor: ActorRef): Promise<ActorRef> {
  if (groups === undefined || actor.type !== 'CONTACT' || !isGroupContact(actor)) return actor;
  return { ...actor, memberProductIds: await groups.membersOf(actor.groupId) };
}
