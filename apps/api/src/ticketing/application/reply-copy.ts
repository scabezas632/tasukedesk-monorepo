import { MAX_PARTICIPANTS, netCopyChange } from '../domain/email-conversation.js';
import type { EmailConversation } from '../domain/email-conversation.js';

const normalized = (address: string): string => address.trim().toLowerCase();

/**
 * ADR-0141 §3: the copy an e-mail reply leaves with. The copy of the ticket at delivery time (`current`, already without the contact), minus what the reply removes,
 * plus what it adds: the ones already in copy keep their order and the added ones come after them. Addresses are compared normalized; the ticket's contact is never
 * copied (it is the `To`); at most `room` addresses: what the ticket's copy can keep once the delivery is applied (`MAX_PARTICIPANTS`, one less when the
 * contact is one of its participants), so that everyone the e-mail went to stays in copy. Pure: the ticket's own copy changes when the delivery is applied, never here.
 */
export function copyOfReply(current: readonly string[], change: { readonly add: readonly string[]; readonly remove: readonly string[] }, contactAddress: string, room: number = MAX_PARTICIPANTS): string[] {
  const contact = normalized(contactAddress);
  const net = netCopyChange(change); // an address the reply both adds and removes stays as it was
  const removed = new Set(net.remove);
  const copy = current.map(normalized).filter((address) => address !== contact && !removed.has(address));
  const seen = new Set(copy);
  for (const address of net.add) {
    if (address !== contact && !seen.has(address)) {
      seen.add(address);
      copy.push(address);
    }
  }
  return copy.slice(0, room);
}

/** ADR-0141 §3: how many addresses the copy of a reply on `conversation` may have: what the ticket's copy can keep, the contact counting when it is a participant. */
export function copyRoomOf(conversation: Pick<EmailConversation, 'hasParticipant'>, contactAddress: string): number {
  return MAX_PARTICIPANTS - (conversation.hasParticipant(contactAddress) ? 1 : 0);
}
