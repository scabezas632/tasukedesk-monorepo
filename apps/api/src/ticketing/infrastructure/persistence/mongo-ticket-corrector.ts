import type { TicketCorrector } from '../../../privacy/application/ports/correctors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { EmailConversationDoc } from './email-conversation.schema.js';
import { TAKING_PART } from './mongo-person-tickets.js';
import type { TicketDoc } from './ticket.schema.js';

/**
 * Implements the privacy port `TicketCorrector` (ADR-0191 §5). It writes straight on the tickets: a CLOSED one takes no change through the domain. Each write raises the version, so
 * whoever had read the ticket before loses, and does not write the old copy back. Looking for who is in copy of somebody else walks every thread, as an erasure does
 * (`MongoPersonTickets`).
 */
export class MongoTicketCorrector implements TicketCorrector {
  constructor(
    private readonly tickets: TenantScopedCollection<TicketDoc>,
    private readonly conversations: TenantScopedCollection<EmailConversationDoc>,
  ) {}

  async correct(contactId: string, { displayName, email }: Parameters<TicketCorrector['correct']>[1]): Promise<number> {
    const theirs = { contactId: toBinary(contactId), erasedAt: null };
    const right = { ...(displayName !== undefined && { 'contact.pii.displayName': displayName }), ...(email !== undefined && { 'contact.pii.email': email.to }) };
    if (email !== undefined) await this.leaveThreads(await this.tickets.find(theirs, { projection: { 'contact.pii.email': 1 } }), email);
    const wrong = Object.entries(right).map(([path, value]) => ({ [path]: { $ne: value } }));
    return (await this.tickets.updateMany({ ...theirs, $or: wrong }, { $set: right, $inc: { version: 1 } })).matchedCount;
  }

  private async leaveThreads(tickets: readonly TicketDoc[], { from, to }: { readonly from: string; readonly to: string }): Promise<void> {
    const ids = tickets.map(({ _id }) => _id);
    const old = [...new Set([from, ...tickets.map(({ contact }) => contact.pii.email)])].filter((address) => address !== to);
    if (old.length === 0) return;
    const gone = { $in: old };
    await this.conversations.updateMany({ _id: { $in: ids }, $or: TAKING_PART.map((path) => ({ [path]: gone })) }, { $pull: Object.fromEntries(TAKING_PART.map((path) => [path, gone])), $inc: { version: 1 } });
    if (from === to) return;
    const replaced = (addresses: readonly string[]): readonly string[] => [...new Set(addresses.map((address) => (address === from ? to : address)))];
    const inCopy = await this.conversations.driver.find({ _id: { $nin: ids }, $or: TAKING_PART.map((path) => ({ [path]: from })) }, { projection: { _id: 1 } });
    for (const { _id } of inCopy) {
      const thread = await this.conversations.findOne({ _id });
      if (thread === null) continue;
      const { participants, awaitingFirstReply } = thread.pii;
      const pii = { 'pii.participants': replaced(participants), ...(awaitingFirstReply !== undefined && { 'pii.awaitingFirstReply': replaced(awaitingFirstReply) }) };
      await this.conversations.updateOne({ _id }, { $set: pii, $inc: { version: 1 } });
    }
  }
}
