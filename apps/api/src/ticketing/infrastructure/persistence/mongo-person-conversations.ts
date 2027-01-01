import type { DisclosedContext, DisclosedFile, DisclosedMessage, DisclosedTicket, PersonConversations } from '../../../privacy/application/ports/person-data.js';
import type { PersonMarks } from '../../../privacy/domain/erasure-plan.js';
import type { ProductRepository } from '../../../products/domain/product.repository.js';
import type { TopicTreeRepository } from '../../../products/domain/topic-tree.repository.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import { DEFAULT_REPLY_SETTINGS } from '../../../shared/kernel/reply-settings.js';
import type { AttachmentStore } from '../../application/ports/attachment.store.js';
import type { ContactDirectory } from '../../application/ports/contact.directory.js';
import type { CustomFieldFormDirectory } from '../../application/ports/custom-field-form.directory.js';
import type { InternalSenderDirectory } from '../../application/ports/internal-sender.directory.js';
import type { ParticipantNames } from '../../application/ports/participant-contacts.directory.js';
import { AttachmentState } from '../../domain/attachment.js';
import type { Attachment } from '../../domain/attachment.js';
import type { AttachmentRepository } from '../../domain/attachment.repository.js';
import { isFileOfField } from '../../domain/custom-field-files.js';
import { DeliveryStatus } from '../../domain/message.js';
import type { Message } from '../../domain/message.js';
import type { MessageRepository } from '../../domain/message.repository.js';
import type { SystemContext } from '../../domain/system-context.js';
import { customerVisibleCustomFields, customFieldTextsOf, customFieldValuesAfter, isEmptyValue } from '../../domain/ticket-custom-fields.js';
import type { TicketCustomFieldValue } from '../../domain/ticket-custom-fields.js';
import { customerSubjectOf } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import type { TicketRepository } from '../../domain/ticket.repository.js';
import { MessageVisibility, TicketSource } from '../../domain/ticket-vocabulary.js';
import type { EmailConversationDoc } from './email-conversation.schema.js';
import type { MessageDoc } from './message.schema.js';
import type { TicketDoc } from './ticket.schema.js';

export interface FieldsOfTicket {
  readonly seen: readonly TicketCustomFieldValue[];
  readonly hidden: readonly TicketCustomFieldValue[];
  readonly labelOf: (value: TicketCustomFieldValue) => string;
}

/** The values a ticket has, split by what its customer reads of them: the same rule as their view of the ticket. Without a product there is no form, so none is theirs. */
export async function fieldsOfTicket(forms: Pick<CustomFieldFormDirectory, 'formOf'>, { productId, topicId, customFields }: TicketSnapshot): Promise<FieldsOfTicket> {
  const values = customFields.filter((value) => !isEmptyValue(value));
  if (productId === null || values.length === 0) return { seen: [], hidden: values, labelOf: ({ key }) => key };
  // LABELLED: a field whose options the product's token gives is shown to them too, and here no token says which.
  const form = await forms.formOf({ productId, topicId, values: customFieldValuesAfter(customFields, {}), hostOptions: 'LABELLED' });
  const seen = customerVisibleCustomFields(values, form);
  const theirs = new Set(seen.map(({ fieldId }) => fieldId));
  return { seen, hidden: values.filter(({ fieldId }) => !theirs.has(fieldId)), labelOf: ({ fieldId, key }) => form.fields.find((entry) => entry.fieldId === fieldId)?.definition?.label ?? key };
}

export const fieldTextOf = (value: TicketCustomFieldValue): string => customFieldTextsOf([value], () => true, DEFAULT_REPLY_SETTINGS.customerLanguage)[value.key] ?? '';

export const fileIdsOf = ({ type, value }: TicketCustomFieldValue): readonly string[] => (type === 'FILE' && Array.isArray(value) ? (value as readonly string[]) : []);

const isExpired = (file: Attachment): boolean => file.isExpired || file.toSnapshot().state === AttachmentState.EXPIRING;

function disclosedFileOf(file: Attachment): DisclosedFile {
  const { id, filename, size } = file.toSnapshot();
  return { id, name: filename, size, state: isExpired(file) ? 'EXPIRED' : file.isAvailable ? 'INCLUDED' : 'UNAVAILABLE' };
}

const contextOf = (context: SystemContext | null): DisclosedContext | null =>
  context === null
    ? null
    : {
        pageUrl: context.sourcePage?.url ?? null,
        pageTitle: context.sourcePage?.title ?? null,
        browser: context.browser,
        system: context.os,
        screen: context.viewport === null ? null : `${context.viewport.width}x${context.viewport.height}`,
        language: context.language,
      };

const customerReads = (message: Message): boolean => message.visibility === MessageVisibility.PUBLIC && (message.deliveryStatus === undefined || message.deliveryStatus === DeliveryStatus.SENT);

const normal = (text: string): string => text.trim().toLowerCase();

export interface PersonConversationSources {
  readonly tickets: TenantScopedCollection<TicketDoc>;
  readonly messages: TenantScopedCollection<MessageDoc>;
  readonly conversations: TenantScopedCollection<EmailConversationDoc>;
  readonly ticketRepository: Pick<TicketRepository, 'findById'>;
  readonly messageRepository: Pick<MessageRepository, 'findById' | 'findCustomerVisibleByTicket'>;
  readonly attachments: Pick<AttachmentRepository, 'findById' | 'findByIds' | 'findByMessages'>;
  readonly store: Pick<AttachmentStore, 'open'>;
  readonly tenants: TenantContext;
  readonly forms: Pick<CustomFieldFormDirectory, 'formOf'>;
  readonly products: Pick<ProductRepository, 'findById'>;
  readonly topics: Pick<TopicTreeRepository, 'findByProduct'>;
  readonly contacts: Pick<ContactDirectory, 'snapshotOf'>;
  readonly participants: ParticipantNames;
  readonly agents: Pick<InternalSenderDirectory, 'activeAgentByEmail'>;
}

type Of = DisclosedTicket['of'];

/**
 * Implements the privacy port `PersonConversations` (ADR-0191 §3). What leaves is decided by the rules of the customer's own view, never by new ones (golden rule 2). Only the
 * ids of the person's tickets are held at once: each ticket is read when it is asked for.
 */
export class MongoPersonConversations implements PersonConversations {
  constructor(private readonly sources: PersonConversationSources) {}

  async *ofPerson(marks: PersonMarks): AsyncIterable<DisclosedTicket> {
    const found = await this.ticketsOf(marks.contactIds);
    if (found.length === 0) return;
    const own = await this.namesOf(marks.contactIds);
    for (const address of marks.addresses) own.add(normal(address));
    for (const { id, of } of found) {
      const disclosed = await this.disclose(id, of, new Set(marks.contactIds), own);
      if (disclosed !== undefined) yield disclosed;
    }
  }

  async openFile(fileId: string): Promise<AsyncIterable<Uint8Array> | undefined> {
    const found = await this.sources.attachments.findById(fileId);
    if (found.isNone()) return undefined;
    const file = found.unwrap();
    if (file.isDerived || isExpired(file) || !file.isAvailable || !(await this.isOfCustomer(file))) return undefined;
    const content = await this.sources.store.open({ tenantId: this.sources.tenants.current(), attachmentId: file.id });
    return content.isSome() ? content.unwrap() : undefined;
  }

  /** As `OpenAttachment` answers the customer of the ticket: in a message they read, or in a field they see. */
  private async isOfCustomer(file: Attachment): Promise<boolean> {
    const { ticketId, messageId, state } = file.toSnapshot();
    if (state !== AttachmentState.LINKED || ticketId === null) return false;
    const ticket = await this.sources.ticketRepository.findById(ticketId);
    if (ticket.isNone() || ticket.unwrap().source === TicketSource.INTERNAL) return false;
    if (messageId !== null) {
      const message = await this.sources.messageRepository.findById(messageId);
      if (message.isSome() && message.unwrap().ticketId === ticketId && customerReads(message.unwrap())) return true;
    }
    const { seen } = await fieldsOfTicket(this.sources.forms, ticket.unwrap().toSnapshot());
    return seen.some((value) => value.fieldId === file.customFieldId && fileIdsOf(value).includes(file.id));
  }

  /**
   * The ids of the tickets the person opened or wrote in, the oldest first, without the erased ones. An internal request repeats what the customer wrote, and no customer knows
   * that it exists (ADR-0110 §2): what it says is an internal text of the ticket it was born from.
   */
  private async ticketsOf(contactIds: readonly string[]): Promise<ReadonlyArray<{ readonly id: string; readonly of: Of }>> {
    if (contactIds.length === 0) return [];
    const theirs = { $in: contactIds.map(toBinary) };
    const projection = { createdAt: 1, erasedAt: 1, source: 1 } as const;
    const opened = await this.sources.tickets.driver.find({ contactId: theirs }, { projection });
    const wrote = await this.sources.messages.driver.aggregate<{ _id: Binary }>({ 'author.type': 'CONTACT', 'author.id': theirs }, [{ $group: { _id: '$ticketId' } }]);
    const mine = new Set(opened.map(({ _id }) => fromBinary(_id)));
    const others = wrote.map(({ _id }) => fromBinary(_id)).filter((id) => !mine.has(id));
    const taken = others.length === 0 ? [] : await this.sources.tickets.driver.find({ _id: { $in: others.map(toBinary) } }, { projection });
    return [...opened, ...taken]
      .filter(({ erasedAt, source }) => !(erasedAt instanceof Date) && source !== TicketSource.INTERNAL)
      .map(({ _id, createdAt }) => ({ id: fromBinary(_id), createdAt, of: mine.has(fromBinary(_id)) ? ('OPENED' as const) : ('TAKEN_PART' as const) }))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  }

  private async namesOf(contactIds: readonly string[]): Promise<Set<string>> {
    const names = new Set<string>();
    for (const contactId of contactIds) {
      const contact = await this.sources.contacts.snapshotOf(contactId);
      if (contact.isSome()) [contact.unwrap().displayName, contact.unwrap().email].forEach((name) => names.add(normal(name)));
    }
    return names;
  }

  private async disclose(id: string, of: Of, marks: ReadonlySet<string>, own: ReadonlySet<string>): Promise<DisclosedTicket | undefined> {
    const found = await this.sources.ticketRepository.findById(id);
    if (found.isNone()) return undefined;
    const ticket = found.unwrap().toSnapshot();
    const opened = of === 'OPENED';
    const visible = await this.sources.messageRepository.findCustomerVisibleByTicket(id);
    const theirs = opened ? visible : visible.filter((message) => isOneOf(message, marks));
    if (!opened && theirs.length === 0) return undefined;
    const [productName, topicName, messages, fields, others] = await Promise.all([
      this.productNameOf(ticket.productId),
      this.topicNameOf(ticket.productId, ticket.topicId),
      this.messagesOf(id, theirs, marks, of),
      opened ? this.fieldsOf(ticket) : [],
      // The name the ticket was opened with is the person's too, though their contact may be called otherwise now.
      this.othersOf(ticket, marks, opened ? new Set([...own, normal(ticket.contact.displayName), normal(ticket.contact.email)]) : own),
    ]);
    return {
      id,
      number: ticket.number,
      of,
      productName,
      topicName,
      subject: opened ? customerSubjectOf(ticket) || null : null,
      openedAt: ticket.createdAt,
      solvedAt: ticket.solvedAt,
      context: opened ? contextOf(ticket.systemContext) : null,
      fields,
      messages,
      others,
    };
  }

  /** In a ticket of somebody else an e-mail of theirs goes without what it quotes, which others wrote; in their own one they read it whole. */
  private async messagesOf(ticketId: string, thread: readonly Message[], marks: ReadonlySet<string>, of: Of): Promise<readonly DisclosedMessage[]> {
    const withFiles = thread.filter((message) => message.attachmentIds.length > 0);
    const rows = withFiles.length === 0 ? [] : await this.sources.attachments.findByMessages(withFiles.map((message) => message.id));
    const byId = new Map(rows.map((row) => [row.id, row]));
    return thread.map((message) => {
      const { id, author, createdAt } = message.toSnapshot();
      return {
        writtenAt: createdAt,
        author: author.type !== 'CONTACT' ? ('SUPPORT' as const) : marks.has(author.id) ? ('PERSON' as const) : ('OTHER_PERSON' as const),
        text: of === 'OPENED' ? message.plainTextForCustomer() : message.plainTextOfAuthor(),
        files: message.attachmentIds.flatMap((fileId) => {
          const file = byId.get(fileId);
          // A derived file is the agents' only: the customer never learns it exists (ADR-0048 §6).
          return file === undefined || file.isDerived || file.toSnapshot().messageId !== id || file.toSnapshot().ticketId !== ticketId ? [] : [disclosedFileOf(file)];
        }),
      };
    });
  }

  private async fieldsOf(ticket: TicketSnapshot): Promise<DisclosedTicket['fields']> {
    const { seen, labelOf } = await fieldsOfTicket(this.sources.forms, ticket);
    const ids = seen.flatMap(fileIdsOf);
    const byId = new Map((ids.length === 0 ? [] : await this.sources.attachments.findByIds(ids)).map((row) => [row.id, row]));
    return seen.map((value) => {
      if (value.type !== 'FILE') return { label: labelOf(value), text: fieldTextOf(value), files: [] };
      const files = fileIdsOf(value).flatMap((fileId) => {
        const file = byId.get(fileId);
        return file === undefined || file.isDerived || !isFileOfField(file, ticket.id, value.fieldId) ? [] : [disclosedFileOf(file)];
      });
      return { label: labelOf(value), text: '', files };
    });
  }

  /**
   * The names and addresses of the other people of the ticket, read from every message, since a copy of any of them may be quoted in what the person reads. Somebody who was only
   * in copy has no name here: their contact has it. An author that an import brought counts too, though some were agents of the help desk before.
   */
  private async othersOf(ticket: TicketSnapshot, marks: ReadonlySet<string>, own: ReadonlySet<string>): Promise<readonly string[]> {
    const ticketId = toBinary(ticket.id);
    const rows = await this.sources.messages.driver.find({ ticketId }, { projection: { author: 1, 'pii.authorName': 1, 'pii.copyAdd': 1, 'pii.copyRemove': 1, 'pii.deliveredCc': 1 } });
    const thread = await this.sources.conversations.driver.find({ _id: ticketId }, { projection: { 'pii.participants': 1, 'pii.awaitingFirstReply': 1 } });
    const writers = new Set(rows.flatMap(({ author }) => (author.type === 'CONTACT' && author.id !== undefined ? [fromBinary(author.id)] : [])));
    writers.add(ticket.contactId);
    const names = rows.flatMap(({ pii }) => (pii.authorName === undefined ? [] : [pii.authorName]));
    const addresses = [
      ...rows.flatMap(({ pii }) => [...(pii.copyAdd ?? []), ...(pii.copyRemove ?? []), ...(pii.deliveredCc ?? [])]),
      ...thread.flatMap(({ pii }) => [...pii.participants, ...(pii.awaitingFirstReply ?? [])]),
    ];
    for (const writer of writers) {
      if (marks.has(writer)) continue;
      const contact = await this.sources.contacts.snapshotOf(writer);
      if (contact.isSome()) names.push(contact.unwrap().displayName, contact.unwrap().email);
      if (writer === ticket.contactId) names.push(ticket.contact.displayName, ticket.contact.email);
    }
    const outside: string[] = [];
    for (const address of new Set(addresses)) {
      if (!own.has(normal(address)) && (await this.sources.agents.activeAgentByEmail(address)).isNone()) outside.push(address);
    }
    names.push(...outside, ...(await this.sources.participants.namesOf(outside)).values());
    return [...new Set(names)].filter((name) => name.trim() !== '' && !own.has(normal(name)));
  }

  private async productNameOf(productId: string | null): Promise<string | null> {
    if (productId === null) return null;
    const found = await this.sources.products.findById(productId);
    return found.isSome() ? found.unwrap().toSnapshot().name : null;
  }

  private async topicNameOf(productId: string | null, topicId: string | null): Promise<string | null> {
    if (productId === null || topicId === null) return null;
    const tree = await this.sources.topics.findByProduct(productId);
    return tree.isSome() ? (tree.unwrap().toSnapshot().topics.find((topic) => topic.id === topicId)?.name ?? null) : null;
  }
}

const isOneOf = (message: Message, marks: ReadonlySet<string>): boolean => {
  const { author } = message.toSnapshot();
  return author.type === 'CONTACT' && marks.has(author.id);
};
