import { EmailConversation } from '../../src/ticketing/domain/email-conversation.js';
import type { EmailConversationSnapshot } from '../../src/ticketing/domain/email-conversation.js';
import type { EmailConversationRepository } from '../../src/ticketing/domain/email-conversation.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: one conversation per ticket, in the tenant of the context, versioned. */
export class InMemoryEmailConversationRepository implements EmailConversationRepository {
  private readonly rows = new TenantRows<EmailConversationSnapshot>();

  findByTicket(ticketId: string): Promise<Option<EmailConversation>> {
    const id = canonicalUuid(ticketId);
    const row = id === undefined ? undefined : this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(EmailConversation.fromSnapshot(row)));
  }

  save(conversation: EmailConversation): Promise<Result<void, ConcurrencyError>> {
    const snapshot = conversation.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('EmailConversation', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    return Promise.resolve(Ok(undefined));
  }
}
