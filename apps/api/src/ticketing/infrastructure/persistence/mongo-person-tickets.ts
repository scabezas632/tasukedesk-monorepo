import type { ErasureTraces, Mention, PersonTicket, PersonTickets, TicketReference } from '../../../privacy/application/ports/person-tickets.js';
import type { PersonMarks } from '../../../privacy/domain/erasure-plan.js';
import type { ErasureReach } from '../../../privacy/domain/erasure-run.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { AttachmentState } from '../../domain/attachment.js';
import { MessageVisibility, TicketOriginKind, TicketStateType } from '../../domain/ticket-vocabulary.js';
import type { AttachmentDoc } from './attachment.schema.js';
import type { EmailConversationDoc } from './email-conversation.schema.js';
import type { MessageDoc } from './message.schema.js';
import type { TicketDependencyDoc } from './ticket-dependency.schema.js';
import type { TicketDoc } from './ticket.schema.js';

export interface PersonTicketCollections {
  readonly tickets: TenantScopedCollection<TicketDoc>;
  readonly messages: TenantScopedCollection<MessageDoc>;
  readonly attachments: TenantScopedCollection<AttachmentDoc>;
  readonly conversations: TenantScopedCollection<EmailConversationDoc>;
  readonly dependencies: TenantScopedCollection<TicketDependencyDoc>;
}

const PROJECTION = { number: 1, 'pii.subject': 1, createdAt: 1, state: 1, statusCategory: 1, erasedAt: 1 } as const;
const DONE: ReadonlySet<string | null> = new Set([StatusCategory.SOLVED, StatusCategory.CLOSED]);
/** The kinds of origin that repeat what the other ticket says. Asked one by one: each has a partial index of its own. */
const REPEATS = [TicketOriginKind.FOLLOW_UP, TicketOriginKind.SPLIT, TicketOriginKind.MOVE] as const;

/** Somebody still has to attend it: not solved, closed nor discarded. */
export const isOpenTicket = ({ state, statusCategory }: Pick<TicketDoc, 'state' | 'statusCategory'>): boolean => state === TicketStateType.PENDING_TRIAGE || (state === TicketStateType.PRODUCT && !DONE.has(statusCategory));
const ticketOf = (doc: TicketDoc): PersonTicket => ({ id: fromBinary(doc._id), number: doc.number, subject: doc.pii?.subject ?? null, openedAt: doc.createdAt, open: isOpenTicket(doc) });

/**
 * Implements the privacy port `PersonTickets` (ADR-0191 §4). `takenPartIn` walks every message and e-mail thread of the organization, because nobody else asks for the tickets by an
 * address in copy: an officer does it a few times for each person, and an index would cost every message that is written.
 */
export class MongoPersonTickets implements PersonTickets {
  constructor(private readonly stored: PersonTicketCollections) {}

  async countOf(contactIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const rows = await this.stored.tickets.driver.aggregate<{ _id: Binary; tickets: number }>({ contactId: { $in: contactIds.map(toBinary) } }, [{ $group: { _id: '$contactId', tickets: { $sum: 1 } } }]);
    return new Map(rows.map(({ _id, tickets }) => [fromBinary(_id), tickets]));
  }

  async openedBy(contactIds: readonly string[]): Promise<readonly PersonTicket[]> {
    if (contactIds.length === 0) return [];
    const found = new Map<string, TicketDoc>();
    let latest = await this.stored.tickets.driver.find({ contactId: { $in: contactIds.map(toBinary) } }, { projection: PROJECTION });
    while (latest.length > 0) {
      for (const doc of latest) found.set(fromBinary(doc._id), doc);
      latest = (await this.repeating(latest.map(({ _id }) => _id))).filter(({ _id }) => !found.has(fromBinary(_id)));
    }
    return [...found.values()].filter(({ erasedAt }) => !(erasedAt instanceof Date)).map(ticketOf).sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime());
  }

  async takenPartIn({ contactIds, addresses }: PersonMarks, except: readonly string[]): Promise<readonly TicketReference[]> {
    const inCopy = { $in: [...addresses] };
    const wrote = contactIds.length === 0 ? [] : [{ 'author.type': 'CONTACT', 'author.id': { $in: contactIds.map(toBinary) } }];
    const copied = addresses.length === 0 ? [] : ['pii.copyAdd', 'pii.copyRemove', 'pii.deliveredCc'].map((path) => ({ [path]: inCopy }));
    const ofMessage = [...wrote, ...copied];
    const [messages, threads] = await Promise.all([
      ofMessage.length === 0 ? [] : this.stored.messages.driver.aggregate<{ _id: Binary }>({ $or: ofMessage }, [{ $group: { _id: '$ticketId' } }]),
      addresses.length === 0 ? [] : this.stored.conversations.driver.find({ $or: [{ 'pii.participants': inCopy }, { 'pii.awaitingFirstReply': inCopy }] }, { projection: { _id: 1 } }),
    ]);
    const left = new Set(except);
    const ids = [...new Set([...messages, ...threads].map(({ _id }) => fromBinary(_id)))].filter((id) => !left.has(id));
    if (ids.length === 0) return [];
    const docs = await this.stored.tickets.driver.find({ _id: { $in: ids.map(toBinary) } }, { projection: { number: 1 }, sort: { _id: -1 } });
    return docs.map(({ _id, number }) => ({ id: fromBinary(_id), number }));
  }

  async mentionsIn(ticketIds: readonly string[], contactIds: readonly string[], find: (text: string) => string | undefined): Promise<readonly Mention[]> {
    if (ticketIds.length === 0) return [];
    const _id = { $in: ticketIds.map(toBinary) };
    const tickets = await this.stored.tickets.driver.find({ _id }, { projection: { number: 1 } });
    const numbers = new Map(tickets.map((ticket) => [fromBinary(ticket._id), ticket.number]));
    const theirs = new Set(contactIds);
    const found: Mention[] = [];
    await this.stored.messages.driver.each({ ticketId: _id }, { projection: { ticketId: 1, author: 1, visibility: 1, createdAt: 1, 'pii.body': 1 }, sort: { createdAt: -1, _id: -1 } }, (doc) => {
      if (doc.author.type === 'CONTACT' && doc.author.id !== undefined && theirs.has(fromBinary(doc.author.id))) return;
      const around = find(doc.pii.body);
      if (around === undefined) return;
      const ticketId = fromBinary(doc.ticketId);
      found.push({ messageId: fromBinary(doc._id), ticketId, ticketNumber: numbers.get(ticketId) ?? '', writtenAt: doc.createdAt, internal: doc.visibility === MessageVisibility.INTERNAL, around });
    });
    return found;
  }

  async contentOf(ticketIds: readonly string[]): Promise<{ readonly messages: number; readonly files: number }> {
    if (ticketIds.length === 0) return { messages: 0, files: 0 };
    const ticketId = { $in: ticketIds.map(toBinary) };
    const [messages, files] = await Promise.all([this.stored.messages.driver.countDocuments({ ticketId }), this.stored.attachments.driver.countDocuments({ state: AttachmentState.LINKED, ticketId })]);
    return { messages, files };
  }

  async tracesOf({ contactIds, erased, inCopy }: Pick<ErasureReach, 'contactIds' | 'erased' | 'inCopy'>): Promise<ErasureTraces> {
    const whole = { $in: erased.map(toBinary) };
    const written = { ticketId: { $in: inCopy.map(toBinary) }, 'author.type': 'CONTACT', 'author.id': { $in: contactIds.map(toBinary) } };
    const imported = await this.stored.tickets.driver.find({ _id: whole, importedFrom: { $type: 'string' }, externalId: { $type: 'string' } }, { projection: { externalId: 1 } });
    const messages = await this.stored.messages.driver.find({ $or: [{ ticketId: whole }, written] }, { projection: { 'email.messageId': 1, knownMessageIds: 1 } });
    const mails = messages.flatMap(({ email, knownMessageIds }) => [...(typeof email?.messageId === 'string' ? [email.messageId] : []), ...(knownMessageIds ?? [])]);
    return { imports: imported.map(({ externalId }) => externalId as string), mails: [...new Set(mails)] };
  }

  async addressesIn(ticketIds: readonly string[]): Promise<readonly string[]> {
    if (ticketIds.length === 0) return [];
    const ids = { $in: ticketIds.map(toBinary) };
    const messages = await this.stored.messages.driver.find({ ticketId: ids }, { projection: { 'pii.copyAdd': 1, 'pii.copyRemove': 1, 'pii.deliveredCc': 1 } });
    const threads = await this.stored.conversations.driver.find({ _id: ids }, { projection: { 'pii.participants': 1, 'pii.awaitingFirstReply': 1 } });
    const inMessages = messages.flatMap(({ pii }) => [pii?.copyAdd, pii?.copyRemove, pii?.deliveredCc]);
    const inThreads = threads.flatMap(({ pii }) => [pii.participants, pii.awaitingFirstReply]);
    return [...new Set([...inMessages, ...inThreads].flatMap((addresses) => addresses ?? []))];
  }

  /** The tickets that were made from any of these: split, moved or following it, and the internal requests somebody opened from it. */
  private async repeating(ticketIds: readonly Binary[]): Promise<TicketDoc[]> {
    const from = { $in: [...ticketIds] };
    const [requests, ...copies] = await Promise.all([
      this.stored.dependencies.driver.find({ originTicketId: from }, { projection: { dependentTicketId: 1 } }),
      ...REPEATS.map((kind) => this.stored.tickets.driver.find({ 'origin.kind': kind, 'origin.ticketId': from }, { projection: PROJECTION })),
    ]);
    const asked = requests.length === 0 ? [] : await this.stored.tickets.driver.find({ _id: { $in: requests.map(({ dependentTicketId }) => dependentTicketId) } }, { projection: PROJECTION });
    return [...copies.flat(), ...asked];
  }
}
