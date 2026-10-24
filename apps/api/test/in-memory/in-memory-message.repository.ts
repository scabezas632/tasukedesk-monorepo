import { Message } from '../../src/ticketing/domain/message.js';
import type { MessageSnapshot } from '../../src/ticketing/domain/message.js';
import type { MessageRepository } from '../../src/ticketing/domain/message.repository.js';
import type { MessageVisibility } from '../../src/ticketing/domain/ticket-vocabulary.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';
import { EmailAlreadyReceivedError } from '../../src/ticketing/domain/ticketing.errors.js';

/** Same contract as the Mongo repository: written once in the tenant of the context, read in the order they were written, narrowed by visibility at the query. */
export class InMemoryMessageRepository implements MessageRepository {
  private readonly rows = new TenantRows<MessageSnapshot>();
  readonly outbox: DomainEvent[] = [];

  save(message: Message): Promise<Result<void, ConcurrencyError>> {
    const snapshot = message.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Message', snapshot.id)));
    // The Mongo repository keeps the id as a BSON UUID, so any spelling of the ticket is the same ticket and the text it hands back is canonical.
    this.rows.set(snapshot.id, { ...snapshot, ticketId: canonicalUuid(snapshot.ticketId) ?? snapshot.ticketId, version: snapshot.version + 1 });
    this.outbox.push(...message.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  saveReceived(message: Message): Promise<Result<void, ConcurrencyError | EmailAlreadyReceivedError>> {
    const messageId = message.emailMessageId;
    if (messageId !== undefined && this.rows.values().some((row) => row.id !== message.id && row.email?.messageId === messageId)) return Promise.resolve(Err(new EmailAlreadyReceivedError()));
    return this.save(message);
  }

  findByEmailMessageId(messageIds: readonly string[]): Promise<Option<Message>> {
    for (const messageId of messageIds) {
      const row = this.rows.values().find((candidate) => candidate.email?.messageId === messageId || (candidate.knownMessageIds ?? []).includes(messageId));
      if (row !== undefined) return Promise.resolve(Some(Message.fromSnapshot(row)));
    }
    return Promise.resolve(None);
  }

  findById(messageId: string): Promise<Option<Message>> {
    const id = canonicalUuid(messageId);
    const row = id === undefined ? undefined : this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(Message.fromSnapshot(row)));
  }

  findByTicket(ticketId: string, options: { readonly visibility?: MessageVisibility } = {}): Promise<readonly Message[]> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return Promise.resolve([]);
    const found = [...this.rows.values()]
      .filter((row) => row.ticketId === id && (options.visibility === undefined || row.visibility === options.visibility))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return Promise.resolve(found.map((row) => Message.fromSnapshot(row)));
  }

  async findCustomerVisibleByTicket(ticketId: string): Promise<readonly Message[]> {
    const thread = await this.findByTicket(ticketId, { visibility: 'PUBLIC' });
    return thread.filter((message) => message.deliveryStatus === undefined || message.deliveryStatus === 'SENT');
  }

  hasPublicAgentMessage(ticketId: string): Promise<boolean> {
    const id = canonicalUuid(ticketId);
    return Promise.resolve(id !== undefined && [...this.rows.values()].some((row) => row.ticketId === id && row.visibility === 'PUBLIC' && (row.author.type === 'AGENT' || row.author.type === 'IMPORTED')));
  }

  /** The messages of the tenant of the context, as stored: what an in-memory reader over them (the ticket search) reads. */
  stored(): MessageSnapshot[] {
    return this.rows.values().map((row) => Message.fromSnapshot(row).toSnapshot());
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
