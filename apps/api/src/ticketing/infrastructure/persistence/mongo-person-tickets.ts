import type { ErasureTraces, Mention, PeopleWithTickets, PersonTicket, PersonTickets, TextsOfTicket, TicketReference } from '../../../privacy/application/ports/person-tickets.js';
import type { PersonMarks } from '../../../privacy/domain/erasure-plan.js';
import type { ErasureReach } from '../../../privacy/domain/erasure-run.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { AttachmentState } from '../../domain/attachment.js';
import { MessageVisibility, TicketOriginKind, TicketSource, TicketStateType } from '../../domain/ticket-vocabulary.js';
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

const PROJECTION = { number: 1, contactId: 1, source: 1, 'origin.ticketId': 1, 'pii.subject': 1, createdAt: 1, state: 1, statusCategory: 1, erasedAt: 1 } as const;
const DONE: ReadonlySet<string | null> = new Set([StatusCategory.SOLVED, StatusCategory.CLOSED]);
/** The kinds of origin that repeat what the other ticket says. Asked one by one: each has a partial index of its own. */
const REPEATS = [TicketOriginKind.FOLLOW_UP, TicketOriginKind.SPLIT, TicketOriginKind.MOVE] as const;
/** The copies a reply says it was sent with. */
export const COPIES = ['pii.copyAdd', 'pii.copyRemove', 'pii.deliveredCc'] as const;
export const TAKING_PART = ['pii.participants', 'pii.awaitingFirstReply'] as const;

/** What `isOpenTicket` says, as a filter. */
export const OPEN_TICKET = {
  $or: [{ state: TicketStateType.PENDING_TRIAGE }, { state: TicketStateType.PRODUCT, statusCategory: { $nin: [StatusCategory.SOLVED, StatusCategory.CLOSED] } }],
};
/** Somebody still has to attend it: not solved, closed nor discarded. */
export const isOpenTicket = ({ state, statusCategory }: Pick<TicketDoc, 'state' | 'statusCategory'>): boolean => state === TicketStateType.PENDING_TRIAGE || (state === TicketStateType.PRODUCT && !DONE.has(statusCategory));
const stillSays = ({ erasedAt }: Pick<TicketDoc, 'erasedAt'>): boolean => !(erasedAt instanceof Date);
const ticketOf = (doc: TicketDoc): PersonTicket => ({ id: fromBinary(doc._id), number: doc.number, subject: doc.pii?.subject ?? null, openedAt: doc.createdAt, open: isOpenTicket(doc) });

/**
 * Implements the privacy port `PersonTickets` (ADR-0191 §4). `takenPartIn` walks every message and e-mail thread of the organization, because nobody else asks for the tickets by an
 * address in copy: an officer does it a few times for each person, and an index would cost every message that is written.
 */
export class MongoPersonTickets implements PersonTickets, PeopleWithTickets {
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
      const owners = new Map(latest.map(({ _id, contactId }) => [fromBinary(_id), fromBinary(contactId)]));
      const { requests, copies } = await this.madeFrom(latest.map(({ _id }) => _id));
      const theirs = copies.filter(({ contactId, origin }) => origin !== null && owners.get(fromBinary(origin.ticketId)) === fromBinary(contactId)); // with another customer, it is of that one
      latest = [...theirs, ...requests].filter(({ _id }) => !found.has(fromBinary(_id)));
    }
    return [...found.values()].filter(stillSays).map(ticketOf).sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime());
  }

  async ownedBy(contactIds: readonly string[]): Promise<readonly PersonTicket[]> {
    if (contactIds.length === 0) return [];
    const found = await this.stored.tickets.driver.find({ contactId: { $in: contactIds.map(toBinary) }, source: { $ne: TicketSource.INTERNAL } }, { projection: PROJECTION });
    return found.filter(stillSays).map(ticketOf).sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime());
  }

  async wroteIn(contactIds: readonly string[]): Promise<readonly TicketReference[]> {
    if (contactIds.length === 0) return [];
    const theirs = contactIds.map(toBinary);
    const wrote = await this.stored.messages.driver.aggregate<{ _id: Binary }>({ 'author.type': 'CONTACT', 'author.id': { $in: theirs } }, [{ $group: { _id: '$ticketId' } }]);
    if (wrote.length === 0) return [];
    const found = await this.stored.tickets.driver.find({ _id: { $in: wrote.map(({ _id }) => _id) }, contactId: { $nin: theirs }, source: { $ne: TicketSource.INTERNAL } }, { projection: { number: 1, erasedAt: 1 }, sort: { _id: -1 } });
    return found.filter(stillSays).map(({ _id, number }) => ({ id: fromBinary(_id), number }));
  }

  async requestsFrom(ticketIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
    const bornFrom = new Map(ticketIds.map((id) => [id, id]));
    const found = new Map<string, string[]>();
    let latest = ticketIds.map(toBinary);
    while (latest.length > 0) {
      const { requests, copies, origins } = await this.madeFrom(latest);
      const next = [...requests, ...copies.filter(({ source }) => source === TicketSource.INTERNAL)].filter(({ _id }) => !bornFrom.has(fromBinary(_id)));
      for (const doc of next) {
        const [id, from] = [fromBinary(doc._id), origins.get(fromBinary(doc._id))];
        const root = from === undefined ? undefined : bornFrom.get(from);
        if (root === undefined || bornFrom.has(id)) continue; // one may be tied to it in two ways
        bornFrom.set(id, root);
        if (stillSays(doc)) found.set(root, [...(found.get(root) ?? []), id]);
      }
      latest = next.map(({ _id }) => _id);
    }
    return found;
  }

  async continuedByOthers(ticketIds: readonly string[]): Promise<readonly TicketReference[]> {
    const theirs = new Set(ticketIds);
    const found = new Map<string, TicketDoc>();
    let latest = ticketIds.map(toBinary);
    while (latest.length > 0) {
      const { requests, copies } = await this.madeFrom(latest);
      const others = new Map([...copies, ...requests].map((doc) => [fromBinary(doc._id), doc] as const).filter(([id]) => !theirs.has(id) && !found.has(id)));
      for (const [id, doc] of others) found.set(id, doc);
      latest = [...others.values()].map(({ _id }) => _id);
    }
    return [...found].filter(([, doc]) => stillSays(doc)).map(([id, { number }]) => ({ id, number }));
  }

  async takenPartIn({ contactIds, addresses }: PersonMarks, except: readonly string[]): Promise<readonly TicketReference[]> {
    const inCopy = { $in: [...addresses] };
    const wrote = contactIds.length === 0 ? [] : [{ 'author.type': 'CONTACT', 'author.id': { $in: contactIds.map(toBinary) } }];
    const copied = addresses.length === 0 ? [] : COPIES.map((path) => ({ [path]: inCopy }));
    const ofMessage = [...wrote, ...copied];
    const [messages, threads] = await Promise.all([
      ofMessage.length === 0 ? [] : this.stored.messages.driver.aggregate<{ _id: Binary }>({ $or: ofMessage }, [{ $group: { _id: '$ticketId' } }]),
      addresses.length === 0 ? [] : this.stored.conversations.driver.find({ $or: TAKING_PART.map((path) => ({ [path]: inCopy })) }, { projection: { _id: 1 } }),
    ]);
    const left = new Set(except);
    const ids = [...new Set([...messages, ...threads].map(({ _id }) => fromBinary(_id)))].filter((id) => !left.has(id));
    if (ids.length === 0) return [];
    const docs = await this.stored.tickets.driver.find({ _id: { $in: ids.map(toBinary) } }, { projection: { number: 1 }, sort: { _id: -1 } });
    return docs.map(({ _id, number }) => ({ id: fromBinary(_id), number }));
  }

  /** An erased ticket is of nobody, and so are its messages. Only who has none of their own costs a walk over the messages, like `takenPartIn`. */
  async whoHasTickets(people: ReadonlyArray<{ readonly contactId: string; readonly address: string }>): Promise<readonly string[]> {
    const owners = await this.countOf(people.map(({ contactId }) => contactId));
    const others = people.filter(({ contactId }) => !owners.has(contactId));
    if (others.length === 0) return [...owners.keys()];
    const ids = { $in: others.map(({ contactId }) => toBinary(contactId)) };
    const addresses = { $in: others.map(({ address }) => address) };
    const among = (filter: Record<string, unknown>, paths: readonly string[], values: Record<string, unknown>) => ({
      filter,
      stages: [{ $project: { who: { $concatArrays: paths.map((path) => ({ $ifNull: [`$${path}`, []] })) } } }, { $unwind: '$who' }, { $match: { who: values } }, { $group: { _id: '$who' } }],
    });
    const copies = among({ $or: COPIES.map((path) => ({ [path]: addresses })) }, COPIES, addresses);
    const threads = among({ $or: TAKING_PART.map((path) => ({ [path]: addresses })) }, TAKING_PART, addresses);
    const [wrote, copied, inThread] = await Promise.all([
      this.stored.messages.driver.aggregate<{ _id: Binary }>({ 'author.type': 'CONTACT', 'author.id': ids }, [{ $group: { _id: '$author.id' } }]),
      this.stored.messages.driver.aggregate<{ _id: string }>(copies.filter, copies.stages),
      this.stored.conversations.driver.aggregate<{ _id: string }>(threads.filter, threads.stages),
    ]);
    const found = new Set<string>([...wrote.map(({ _id }) => fromBinary(_id)), ...[...copied, ...inThread].map(({ _id }) => _id)]);
    return [...owners.keys(), ...others.filter(({ contactId, address }) => found.has(contactId) || found.has(address)).map(({ contactId }) => contactId)];
  }

  async mentionsIn(ticketIds: readonly string[], contactIds: readonly string[], find: (text: string) => string | undefined): Promise<readonly Mention[]> {
    if (ticketIds.length === 0) return [];
    const _id = { $in: ticketIds.map(toBinary) };
    const tickets = await this.stored.tickets.driver.find({ _id }, { projection: { number: 1, createdAt: 1, 'pii.subject': 1, 'pii.originalSubject': 1 } });
    const numbers = new Map(tickets.map((ticket) => [fromBinary(ticket._id), ticket.number]));
    const theirs = new Set(contactIds);
    const found: Mention[] = [];
    await this.stored.messages.driver.each({ ticketId: _id }, { projection: { ticketId: 1, author: 1, visibility: 1, createdAt: 1, 'pii.body': 1, 'pii.authorName': 1 }, sort: { createdAt: -1, _id: -1 } }, (doc) => {
      if (doc.author.type === 'CONTACT' && doc.author.id !== undefined && theirs.has(fromBinary(doc.author.id))) return;
      const around = find(doc.pii.body) ?? find(doc.pii.authorName ?? '');
      if (around === undefined) return;
      const ticketId = fromBinary(doc.ticketId);
      found.push({ textId: fromBinary(doc._id), kind: doc.visibility === MessageVisibility.INTERNAL ? 'NOTE' : 'MESSAGE', ticketId, ticketNumber: numbers.get(ticketId) ?? '', writtenAt: doc.createdAt, around });
    });
    for (const { _id: ticket, number, createdAt, pii } of tickets) {
      const around = find(pii?.subject ?? '') ?? find(pii?.originalSubject ?? '');
      const ticketId = fromBinary(ticket);
      if (around !== undefined) found.push({ textId: ticketId, kind: 'SUBJECT', ticketId, ticketNumber: number, writtenAt: createdAt, around });
    }
    return found.sort((a, b) => b.writtenAt.getTime() - a.writtenAt.getTime());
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

  async textsToErase(ticketIds: readonly string[], contactIds: readonly string[], texts: readonly string[]): Promise<ReadonlyMap<string, TextsOfTicket>> {
    if (ticketIds.length === 0) return new Map();
    const { messages } = this.stored;
    const ticketId = { $in: ticketIds.map(toBinary) };
    const going = { ticketId, $or: [{ 'author.type': 'CONTACT', 'author.id': { $in: contactIds.map(toBinary) } }, { _id: { $in: texts.map(toBinary) } }] };
    const found = await messages.driver.find(going, { projection: { ticketId: 1 } });
    const chosen = new Set(texts);
    const entries = ticketIds.map(async (id) => {
      const messageIds = found.filter((message) => fromBinary(message.ticketId) === id).map(({ _id }) => fromBinary(_id));
      const [first] = messageIds.length === 0 ? [] : await messages.driver.find({ ticketId: toBinary(id), visibility: MessageVisibility.PUBLIC }, { projection: { _id: 1 }, sort: { createdAt: 1, _id: 1 }, limit: 1 });
      return [id, { messageIds, describes: chosen.has(id) || (first !== undefined && messageIds.includes(fromBinary(first._id))) }] as const;
    });
    return new Map(await Promise.all(entries));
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

  /**
   * The tickets that were made from any of these: the copies, split, moved or following it, and the internal requests somebody of the team opened from it. `origins`: from which
   * one each was made.
   */
  private async madeFrom(ticketIds: readonly Binary[]): Promise<{ readonly copies: readonly TicketDoc[]; readonly requests: readonly TicketDoc[]; readonly origins: ReadonlyMap<string, string> }> {
    const from = { $in: [...ticketIds] };
    const [requests, ...copies] = await Promise.all([
      this.stored.dependencies.driver.find({ originTicketId: from }, { projection: { dependentTicketId: 1, originTicketId: 1 } }),
      ...REPEATS.map((kind) => this.stored.tickets.driver.find({ 'origin.kind': kind, 'origin.ticketId': from }, { projection: PROJECTION })),
    ]);
    const asked = requests.length === 0 ? [] : await this.stored.tickets.driver.find({ _id: { $in: requests.map(({ dependentTicketId }) => dependentTicketId) } }, { projection: PROJECTION });
    const origins = new Map(copies.flat().flatMap(({ _id, origin }) => (origin === null ? [] : [[fromBinary(_id), fromBinary(origin.ticketId)] as const])));
    for (const { dependentTicketId, originTicketId } of requests) origins.set(fromBinary(dependentTicketId), fromBinary(originTicketId));
    return { copies: copies.flat(), requests: asked, origins };
  }
}
